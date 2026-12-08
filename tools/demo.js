// Démonstration du tableau de bord : une COPIE de la base (pnrd_demo), des demandes et messages inventés
// qui arrivent toutes les quelques secondes. Les vraies données ne sont jamais touchées.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn, exec } = require('child_process');
const ROOT = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true });
const { Client } = require('pg');

const PORT = '3100';
const ADDRESS = `http://127.0.0.1:${PORT}`;      // pas « localhost » : la connexion à la vraie console reste ouverte
const MINUTES = 30;                              // la démonstration s'arrête seule
const url = new URL(process.env.DATABASE_URL);
url.pathname = '/pnrd_demo';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pnrd-demo-'));
const env = { ...process.env, DATABASE_URL: url.toString(), PORT, ADMIN_ORIGINS: ADDRESS, SMTP_URL: '', DEMO: '1', PUBLISH_DIR: tmp(), TRASH_DIR: tmp(), BACKUP_DIR: tmp() };

const NOMS = ['Mbala', 'Ilunga', 'Kabeya', 'Mutombo', 'Nsimba', 'Kalala', 'Lukusa', 'Mavungu'];
const PRENOMS = ['Grace', 'Patrick', 'Sarah', 'David', 'Rachel', 'Joël', 'Merveille', 'Christian'];
const pick = (list) => list[Math.floor(Math.random() * list.length)];

async function application(db, monthsAgo, status) {
  await db.query(`INSERT INTO applications (nom, prenom, telephone, email, consent_at, created_at, status)
    VALUES ($1,$2,'+243000000000','demo@exemple.invalid', now(),
      CASE WHEN $3 = 0 THEN now() ELSE date_trunc('month', now()) - make_interval(months => $3) + interval '3 days' END, $4)`, [pick(NOMS), pick(PRENOMS), monthsAgo, status]);
}
async function message(db, monthsAgo) {
  await db.query(`INSERT INTO contact_messages (name, email, message, handled, created_at)
    VALUES ($1,'demo@exemple.invalid','Message d’exemple.', $2 > 0,
      CASE WHEN $2 = 0 THEN now() ELSE date_trunc('month', now()) - make_interval(months => $2) + interval '4 days' END)`, [`${pick(PRENOMS)} ${pick(NOMS)}`, monthsAgo]);
}

(async () => {
  console.log('Préparation de la démonstration (copie de la base)…');
  execFileSync(process.execPath, ['db/test-db.js', 'pnrd_demo'], { cwd: ROOT, stdio: 'inherit' });
  const db = new Client({ connectionString: env.DATABASE_URL });
  await db.connect();
  if (db.database !== 'pnrd_demo') throw new Error('Refus : ce n’est pas la base de démonstration.');
  await db.query('DELETE FROM applications; DELETE FROM contact_messages; DELETE FROM sessions');
  for (const [monthsAgo, n] of [[5, 2], [4, 3], [3, 6], [2, 4], [1, 9], [0, 1]]) {
    for (let i = 0; i < n; i += 1) await application(db, monthsAgo, monthsAgo ? 'acceptee' : 'recue');
    for (let i = 0; i < Math.round(n / 2); i += 1) await message(db, monthsAgo);
  }
  await db.query(`INSERT INTO agenda (starts_at, title, location, published) VALUES
    (date_trunc('day', now()) + interval '5 days 10 hours', 'Meeting à Lemba (exemple)', 'Salle Saint-Augustin', true),
    (date_trunc('day', now()) + interval '12 days 9 hours', 'Formation des jeunes (exemple)', 'UNIKIN', true)`);

  const server = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, stdio: 'inherit' });
  const stop = () => { server.kill(); process.exit(0); };
  process.on('SIGINT', stop);
  server.on('exit', () => process.exit(0));
  setTimeout(stop, MINUTES * 60000);
  setTimeout(() => {
    console.log(`\nDémonstration : ${ADDRESS}/admin/\nMême e-mail et même mot de passe que d’habitude. Fermez cette fenêtre pour arrêter.\n`);
    if (!process.argv.includes('--sans-navigateur')) exec(`start "" "${ADDRESS}/admin/"`);
  }, 3000);

  let n = 0;
  setInterval(async () => {
    n += 1;
    if (n > 40) return;
    await application(db, 0, 'recue');
    if (n % 3 === 0) await message(db, 0);
    console.log(`+1 demande d’adhésion${n % 3 === 0 ? ' et +1 message' : ''}`);
  }, 6000);
})().catch((e) => { console.error(e.message); process.exit(1); });
