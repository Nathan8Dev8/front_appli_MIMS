// Bureau : tout membre voit la liste, seul le Président change un poste (base LOCALE, port 3010) : node scripts/check-bureau.mjs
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
const plain = await prisma.member.findFirst({ where: { bureauPost: null, status: 'ACTIF' } });
const tok = (m, roles) => jwt.sign({ sub: m.id, username: 'x', roles }, process.env.JWT_SECRET);
const call = (method, path, token, body) =>
  fetch(`http://localhost:3010/api${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });

let r = await call('GET', '/members/bureau', tok(plain, ['MEMBRE']));
assert(r.ok, `liste membre : ${r.status}`);
r = await call('PATCH', `/members/${plain.id}/bureau`, tok(treso, ['TRESORIER']), { post: 'Conseiller' });
assert(r.status === 403, `trésorier : attendu 403, reçu ${r.status}`);
r = await call('PATCH', `/members/${plain.id}/bureau`, tok(admin, ['PRESIDENT_ADMIN']), { post: '  Vice-président ' });
assert(r.ok && (await r.json()).bureauPost === 'Vice-président', 'poste non enregistré');
r = await call('GET', '/members/bureau', tok(plain, ['MEMBRE']));
assert((await r.json()).some((m) => m.id === plain.id && m.bureauPost === 'Vice-président'), 'absent de la liste');
r = await call('PATCH', `/members/${plain.id}/bureau`, tok(admin, ['PRESIDENT_ADMIN']), { post: '' });
assert(r.ok && (await r.json()).bureauPost === null, 'retrait du bureau raté');
await prisma.auditLog.deleteMany({ where: { entityId: plain.id, action: 'SET_BUREAU_POST' } });
console.log('OK : bureau visible par tous, poste modifiable par le Président seulement');
await prisma.$disconnect();
