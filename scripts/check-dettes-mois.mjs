// Vérifie que la dette de chacun = nombre de mois × 500 F (serveur local port 3010) : node scripts/check-dettes-mois.mjs
import { createRequire } from 'module';
const require = createRequire(process.cwd() + '/package.json');
process.loadEnvFile('.env');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const t = await prisma.member.findFirst({ where: { roles: { some: { role: { code: 'TRESORIER' } } } } });
const token = jwt.sign({ sub: t.id, username: 'x', roles: ['TRESORIER'] }, process.env.JWT_SECRET);
const rows = await (await fetch('http://localhost:3010/api/finance/members', { headers: { Authorization: `Bearer ${token}` } })).json();
let bad = 0;
for (const r of rows) { if (r.totalDebt !== r.monthsLate * 500) bad++; console.log(`${r.firstName.padEnd(14)} ${String(r.monthsLate).padStart(3)} mois  ${r.totalDebt} F`); }
console.log(bad ? `ÉCHEC : ${bad} membre(s) désalignés` : 'OK : montant = mois × 500 pour tout le monde');
await prisma.$disconnect();
