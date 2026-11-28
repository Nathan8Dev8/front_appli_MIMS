// Suppression définitive d'un membre (base LOCALE, serveur local port 3010) : node scripts/check-delete-member.mjs
import { createRequire } from 'module';
const require = createRequire(process.cwd() + '/package.json');
process.loadEnvFile('.env');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const assert = (c, m) => { if (!c) { console.error('ÉCHEC:', m); process.exit(1); } };
const byRole = (code) => prisma.member.findFirst({ where: { roles: { some: { role: { code } } } } });
const admin = await byRole('PRESIDENT_ADMIN');
const treso = await byRole('TRESORIER');
const tok = (m, roles) => jwt.sign({ sub: m.id, username: 'x', roles }, process.env.JWT_SECRET);
const del = (id, token) => fetch(`http://localhost:3010/api/members/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });

const tmp = await prisma.member.create({
  data: {
    memberCode: `TEST-${Date.now()}`, firstName: 'Testdel', lastName: '', phone: '',
    dues: { create: { dueMonth: new Date('2026-11-01'), dueDate: new Date('2026-11-08'), amountDue: 500, balance: 500 } },
  },
});
try {
  let r = await del(tmp.id, tok(treso, ['TRESORIER']));
  assert(r.status === 403, `trésorier : attendu 403, reçu ${r.status}`);
  r = await del(admin.id, tok(admin, ['PRESIDENT_ADMIN']));
  assert(r.status === 400, `soi-même : attendu 400, reçu ${r.status}`);
  const payer = await prisma.member.findFirst({ where: { payments: { some: {} }, id: { not: admin.id } } });
  r = await del(payer.id, tok(admin, ['PRESIDENT_ADMIN']));
  const msg = (await r.json()).message;
  assert(r.status === 400 && /paiement/.test(msg), `avec paiements : ${r.status} ${msg}`);
  r = await del(tmp.id, tok(admin, ['PRESIDENT_ADMIN']));
  assert(r.status === 200, `suppression : ${r.status} ${await r.text()}`);
  assert(!(await prisma.member.findUnique({ where: { id: tmp.id } })), 'membre toujours là');
  assert((await prisma.monthlyDue.count({ where: { memberId: tmp.id } })) === 0, 'échéances restées');
  console.log('OK —', msg);
} finally {
  await prisma.member.deleteMany({ where: { id: tmp.id } });
  await prisma.auditLog.deleteMany({ where: { entityId: tmp.id } });
  await prisma.$disconnect();
}
