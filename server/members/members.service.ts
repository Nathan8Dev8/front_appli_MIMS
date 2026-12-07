import { BadRequestException, Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';
import { randomBytes, randomUUID } from 'crypto';
import { PrismaService } from '../database/prisma.service';
import { StorageService } from '../common/storage/storage.service';
import { AuditService } from '../common/audit/audit.service';
import { CreateMemberDto } from './dto/create-member.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { OnboardingService } from '../onboarding/onboarding.service';
import { DuesService } from '../dues/dues.service';
import { PaymentsService } from '../payments/payments.service';

const MAX_AVATAR_SIZE_BYTES = 10 * 1024 * 1024; // 10 Mo — marge confortable pour une photo de smartphone

function slugify(value: string) {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '');
}

@Injectable()
export class MembersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly onboarding: OnboardingService,
    private readonly dues: DuesService,
    private readonly payments: PaymentsService,
  ) {}

  async list(search?: string, status?: string) {
    return this.prisma.member.findMany({
      where: {
        AND: [
          status ? { status: status as any } : {},
          search
            ? {
                OR: [
                  { firstName: { contains: search, mode: 'insensitive' } },
                  { lastName: { contains: search, mode: 'insensitive' } },
                  { phone: { contains: search } },
                  { memberCode: { contains: search, mode: 'insensitive' } },
                ],
              }
            : {},
        ],
      },
      include: {
        roles: { include: { role: true }, where: { actif: true } },
        onboarding: { select: { status: true, completedAt: true } },
        account: { select: { id: true } },
        payments: { where: { nature: 'INSCRIPTION', status: 'VALIDE', amount: { gt: 0 } }, select: { amount: true }, take: 1 },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    }).then((members) =>
      members.map(({ payments, account, ...m }) => ({
        ...m,
        hasAccount: !!account,
        // 0 = payée avant l'appli (registre papier), hors caisse.
        inscriptionPaid: payments[0]?.amount ?? (m.inscriptionAvantAppli ? 0 : null),
      })),
    );
  }

  /** Identifiant unique + mot de passe provisoire, à changer à la première connexion. */
  private async newAccount(firstName: string, lastName: string) {
    const baseUsername = slugify(`${firstName}.${lastName}`) || `membre${randomBytes(2).toString('hex')}`;
    let username = baseUsername;
    let suffix = 1;
    while (await this.prisma.userAccount.findUnique({ where: { username } })) {
      username = `${baseUsername}${suffix++}`;
    }
    // 12 caractères aléatoires (≈ 72 bits).
    const temporaryPassword = randomBytes(9).toString('base64url');
    return { username, temporaryPassword, passwordHash: await argon2.hash(temporaryPassword) };
  }

  async create(dto: CreateMemberDto, actorId?: string) {
    const year = new Date().getFullYear();
    // Plus grand numéro de l'année + 1 (pas un count : des membres ont pu être supprimés).
    const last = await this.prisma.member.findFirst({
      where: { memberCode: { startsWith: `JM-${year}-` } },
      orderBy: { memberCode: 'desc' },
      select: { memberCode: true },
    });
    const next = (last ? Number(last.memberCode.slice(-4)) : 0) + 1;
    const memberCode = `JM-${year}-${String(next).padStart(4, '0')}`;
    const withAccount = dto.withAccount !== false;
    const access = withAccount ? await this.newAccount(dto.firstName, dto.lastName) : null;

    const memberRole = await this.prisma.role.upsert({
      where: { code: 'MEMBRE' },
      update: {},
      create: { code: 'MEMBRE', label: 'Membre' },
    });

    const roleIdsToAssign = [memberRole.id];
    if (dto.role && dto.role !== 'MEMBRE') {
      const additionalRole = await this.prisma.role.findUniqueOrThrow({ where: { code: dto.role } });
      roleIdsToAssign.push(additionalRole.id);
    }

    const member = await this.prisma.member.create({
      data: {
        memberCode,
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone ?? '',
        email: dto.email,
        address: dto.address,
        birthDate: dto.birthDate ? new Date(dto.birthDate) : undefined,
        ...(access
          ? {
              account: { create: { username: access.username, passwordHash: access.passwordHash, mustChangePassword: true } },
              onboarding: { create: {} },
            }
          : {}),
        roles: { create: roleIdsToAssign.map((roleId) => ({ roleId })) },
      },
      include: { account: true },
    });

    await this.audit.log({
      actorId,
      action: 'CREATE_MEMBER',
      entityType: 'Member',
      entityId: member.id,
      after: { memberCode, firstName: dto.firstName, lastName: dto.lastName, role: dto.role ?? 'MEMBRE' },
    });

    // Arrivé avant le 2e dimanche du mois : il doit déjà la cotisation de ce mois
    // (sinon le job du 1er créera sa première échéance le mois prochain).
    await this.dues.generateForMonth(member.joinedAt, member.id);
    // Le mot de bienvenue et le règlement l'attendront dans ses notifications dès sa première connexion.
    if (access) await this.onboarding.start(member.id);

    // Inscription payée sur place : elle entre en caisse tout de suite, avec son reçu.
    if (dto.inscriptionAmount && actorId) {
      await this.payments.create(
        { memberId: member.id, amount: dto.inscriptionAmount, method: dto.inscriptionMethod ?? 'CASH', nature: 'INSCRIPTION' },
        actorId,
      );
    }

    return { ...member, temporaryPassword: access?.temporaryPassword ?? null, username: access?.username ?? null };
  }

  /** Membre enregistré sans compte qui s'inscrit enfin : il garde sa fiche et tout son historique. */
  async createAccess(memberId: string, actorId: string, inscriptionDejaPayee?: boolean) {
    const member = await this.prisma.member.findUniqueOrThrow({ where: { id: memberId }, include: { account: true } });
    if (member.account) throw new BadRequestException('Ce membre a déjà un compte. Utilise « Réinitialiser le mot de passe ».');
    const { username, temporaryPassword, passwordHash } = await this.newAccount(member.firstName, member.lastName);
    const account = await this.prisma.userAccount.create({
      data: { memberId, username, passwordHash, mustChangePassword: true },
    });
    if (inscriptionDejaPayee) await this.prisma.member.update({ where: { id: memberId }, data: { inscriptionAvantAppli: true } });
    await this.onboarding.start(memberId);
    await this.audit.log({ actorId, action: 'CREATE_ACCESS', entityType: 'UserAccount', entityId: account.id });
    return { username, temporaryPassword };
  }

  async resetPassword(memberId: string, actorId: string) {
    const account = await this.prisma.userAccount.findUniqueOrThrow({ where: { memberId } });
    const temporaryPassword = randomBytes(9).toString('base64url');
    await this.prisma.userAccount.update({
      where: { id: account.id },
      data: { passwordHash: await argon2.hash(temporaryPassword), mustChangePassword: true },
    });
    await this.audit.log({ actorId, action: 'RESET_PASSWORD', entityType: 'UserAccount', entityId: account.id });
    return { username: account.username, temporaryPassword };
  }

  async updateProfile(memberId: string, dto: UpdateProfileDto) {
    const birthDate = dto.birthDate ? new Date(`${dto.birthDate}T00:00:00Z`) : undefined;
    if (birthDate && (Number.isNaN(birthDate.getTime()) || birthDate > new Date() || birthDate.getUTCFullYear() < 1920)) {
      throw new BadRequestException('Date de naissance invalide.');
    }
    const before = await this.prisma.member.findUniqueOrThrow({ where: { id: memberId } });
    const member = await this.prisma.member.update({
      where: { id: memberId },
      data: {
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone,
        email: dto.email,
        address: dto.address,
        birthDate,
      },
    });
    await this.audit.log({
      actorId: memberId,
      action: 'UPDATE_PROFILE',
      entityType: 'Member',
      entityId: memberId,
      before,
      after: member,
    });
    return member;
  }

  async updateAvatar(memberId: string, file: Express.Multer.File) {
    if (!file) throw new BadRequestException('Aucun fichier reçu.');
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.mimetype)) {
      throw new BadRequestException(
        `Format non pris en charge (${file.mimetype || 'inconnu'}). Utilise une photo JPEG, PNG ou WEBP. Si elle vient d'un iPhone au format HEIC, choisis « Le plus compatible » dans les réglages de l'appareil photo, ou exporte-la en JPEG avant de l'envoyer.`,
      );
    }
    if (file.size > MAX_AVATAR_SIZE_BYTES) {
      throw new BadRequestException(
        `La photo pèse ${(file.size / (1024 * 1024)).toFixed(1)} Mo, ce qui dépasse la limite de 10 Mo. Réduis-la ou choisis-en une autre.`,
      );
    }

    const ext = file.mimetype === 'image/png' ? 'png' : file.mimetype === 'image/webp' ? 'webp' : 'jpg';
    const key = `avatars/${memberId}/${randomUUID()}.${ext}`;
    const { url } = await this.storage.put(key, file.buffer, file.mimetype);

    const member = await this.prisma.member.update({
      where: { id: memberId },
      data: { avatarUrl: url },
    });

    await this.audit.log({
      actorId: memberId,
      action: 'UPDATE_AVATAR',
      entityType: 'Member',
      entityId: memberId,
      after: { avatarUrl: member.avatarUrl },
    });

    return member;
  }

  async setStatus(memberId: string, status: string, actorId?: string) {
    const before = await this.prisma.member.findUniqueOrThrow({ where: { id: memberId } });
    const member = await this.prisma.member.update({
      where: { id: memberId },
      data: { status: status as any },
    });
    await this.audit.log({
      actorId,
      action: 'UPDATE_MEMBER_STATUS',
      entityType: 'Member',
      entityId: memberId,
      before: { status: before.status },
      after: { status: member.status },
    });
    return member;
  }

  /**
   * Supprime définitivement un membre et tout ce qui n'appartient qu'à lui (compte,
   * échéances, votes, réponses, notifications…). Refusé s'il a de l'historique que
   * d'autres utilisent : l'argent de la caisse ou ce qu'il a publié. Dans ce cas,
   * « N'est plus membre » garde l'historique intact.
   */
  async remove(memberId: string, actorId: string) {
    if (memberId === actorId) throw new BadRequestException('Tu ne peux pas supprimer ton propre compte.');
    const member = await this.prisma.member.findUniqueOrThrow({ where: { id: memberId } });
    const [payments, expenses, announcements, events, series, collectes] = await Promise.all([
      this.prisma.payment.count({ where: { OR: [{ memberId }, { enteredById: memberId }] } }),
      this.prisma.expense.count({ where: { enteredById: memberId } }),
      this.prisma.announcement.count({ where: { publishedById: memberId } }),
      this.prisma.event.count({ where: { createdById: memberId } }),
      this.prisma.eventSeries.count({ where: { createdById: memberId } }),
      this.prisma.collecte.count({ where: { createdById: memberId } }),
    ]);
    const blocking = [
      payments && `${payments} paiement(s) en caisse`,
      expenses && `${expenses} sortie(s) de caisse saisie(s)`,
      announcements && `${announcements} annonce(s)`,
      events + series && `${events + series} événement(s) créé(s)`,
      collectes && `${collectes} collecte(s)`,
    ].filter(Boolean);
    if (blocking.length) {
      throw new BadRequestException(
        `Impossible de supprimer ${member.firstName} : il y a ${blocking.join(', ')}. Choisis plutôt « N'est plus membre », l'historique reste juste.`,
      );
    }
    await this.prisma.member.delete({ where: { id: memberId } }); // le reste part en cascade
    await this.audit.log({
      actorId,
      action: 'DELETE_MEMBER',
      entityType: 'Member',
      entityId: memberId,
      before: { name: `${member.firstName} ${member.lastName}`.trim(), memberCode: member.memberCode },
    });
    return { deleted: true };
  }

  bureau() {
    return this.prisma.member.findMany({
      where: { bureauPost: { not: null }, status: { not: 'DEMISSIONNAIRE' } },
      select: { id: true, firstName: true, lastName: true, avatarUrl: true, bureauPost: true },
      orderBy: { firstName: 'asc' },
    });
  }

  /** Poste au bureau (titre affiché) ; vide = ne fait plus partie du bureau. Les droits restent ceux des rôles. */
  async setBureauPost(memberId: string, post: string | null | undefined, actorId: string) {
    const value = typeof post === 'string' ? post.trim().replace(/\s+/g, ' ') : '';
    if (value.length > 60) throw new BadRequestException('Le poste fait 60 caractères au plus.');
    const before = await this.prisma.member.findUniqueOrThrow({ where: { id: memberId }, select: { bureauPost: true } });
    const member = await this.prisma.member.update({ where: { id: memberId }, data: { bureauPost: value || null } });
    await this.audit.log({ actorId, action: 'SET_BUREAU_POST', entityType: 'Member', entityId: memberId, before, after: { bureauPost: member.bureauPost } });
    return member;
  }
}
