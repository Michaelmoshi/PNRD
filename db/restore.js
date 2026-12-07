// Restaurer une sauvegarde (efface le contenu actuel de la base et le remplace) :
//   npm run restore -- <fichier.tar.gz> --oui
// Arretez d'abord le serveur. Une sauvegarde de l'etat actuel est faite avant toute restauration.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const backup = require('../server/backup');

const run = promisify(execFile);

(async () => {
  const args = process.argv.slice(2);
  const given = args.find((a) => !a.startsWith('--'));
  if (!given) {
    console.log('Usage : npm run restore -- <fichier> --oui\nSauvegardes disponibles :');
    for (const b of backup.list()) console.log('  ' + b.name);
    return;
  }
  const file = fs.existsSync(given) ? path.resolve(given) : backup.fileOf(given);
  if (!file) throw new Error('Fichier de sauvegarde introuvable.');
  const target = new URL(process.env.DATABASE_URL).pathname.slice(1);
  if (!args.includes('--oui')) throw new Error(`Cette commande REMPLACE le contenu de la base « ${target} ». Ajoutez --oui pour confirmer.`);

  if (!args.includes('--sans-sauvegarde')) console.log('Sauvegarde de securite :', (await backup.create('manuel')).name);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pnrd-restauration-'));
  try {
    await run(backup.tar, ['-xzf', file, '-C', tmp]);
    await run(backup.pgTool('pg_restore'), ['--clean', '--if-exists', '--no-owner', '--single-transaction', '--exit-on-error', '-d', target, path.join(tmp, 'base.dump')], { env: backup.pgEnv() });
    const photos = path.join(tmp, 'uploads');
    if (fs.existsSync(photos) && !args.includes('--sans-photos')) fs.cpSync(photos, path.join(__dirname, '..', 'assets', 'uploads'), { recursive: true });
    const videos = path.join(path.dirname(file), 'videos');                 // copiees a cote des archives
    if (fs.existsSync(videos) && !args.includes('--sans-photos')) fs.cpSync(videos, path.join(__dirname, '..', 'assets', 'uploads', 'videos'), { recursive: true, force: false });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log(`Base « ${target} » restauree. Redemarrez le serveur (npm run server).`);
})().catch((e) => { console.error(e.message); process.exit(1); });
