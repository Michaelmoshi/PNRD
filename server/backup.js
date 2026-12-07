// Sauvegardes : base PostgreSQL + photos envoyees, dans une archive datee (pnrd-AAAA-MM-JJ_HHMMSS-auto|manuel.tar.gz)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const run = promisify(execFile);
const ROOT = path.join(__dirname, '..');
const UPLOADS = path.join(ROOT, 'assets', 'uploads');
const VIDEOS = path.join(UPLOADS, 'videos');
const KEEP = { auto: 14, manuel: 10 };
const MAX_DAYS = 90;                                   // donnees personnelles : aucune copie plus ancienne
const NAME = /^pnrd-(\d{4}-\d{2}-\d{2})_(\d{6})-(auto|manuel)\.tar\.gz$/;
const dir = () => path.resolve(process.env.BACKUP_DIR || path.join(ROOT, '..', 'PNRD-sauvegardes'));

// outils PostgreSQL : PG_BIN, sinon l'installation Windows la plus recente, sinon le PATH
function pgTool(tool) {
  const exe = process.platform === 'win32' ? `${tool}.exe` : tool;
  if (process.env.PG_BIN) return path.join(process.env.PG_BIN, exe);
  const base = 'C:\\Program Files\\PostgreSQL';
  if (process.platform === 'win32' && fs.existsSync(base)) {
    const found = fs.readdirSync(base).sort((a, b) => Number(b) - Number(a)).map((v) => path.join(base, v, 'bin', exe)).find((p) => fs.existsSync(p));
    if (found) return found;
  }
  return exe;
}

// le mot de passe passe par l'environnement, jamais dans la ligne de commande
function pgEnv(url = process.env.DATABASE_URL) {
  const u = new URL(url);
  return { ...process.env, PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: u.pathname.slice(1) };
}

const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

function list() {
  if (!fs.existsSync(dir())) return [];
  return fs.readdirSync(dir()).map((name) => {
    const m = name.match(NAME);
    if (!m) return null;
    const t = m[2];
    return { name, kind: m[3], created_at: `${m[1]} ${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4)}`, size: fs.statSync(path.join(dir(), name)).size };
  }).filter(Boolean).sort((a, b) => b.name.localeCompare(a.name));
}

const fileOf = (name) => (NAME.test(name) && fs.existsSync(path.join(dir(), name)) ? path.join(dir(), name) : null);

function purge() {
  const limit = Date.now() - MAX_DAYS * 864e5;
  for (const old of list().slice(1)) {                  // on garde toujours la plus recente
    if (new Date(old.created_at.replace(' ', 'T')).getTime() < limit) fs.rmSync(path.join(dir(), old.name), { force: true });
  }
  for (const [kind, keep] of Object.entries(KEEP)) {
    for (const old of list().filter((b) => b.kind === kind).slice(keep)) fs.rmSync(path.join(dir(), old.name), { force: true });
  }
}

let running = null;
let lastError = '';

async function build(kind) {
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  const name = `pnrd-${stamp}-${kind}.tar.gz`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pnrd-sauvegarde-'));
  try {
    const dump = path.join(tmp, 'base.dump');
    // les sessions et liens de mot de passe en cours ne sont pas sauvegardes
    await run(pgTool('pg_dump'), ['-Fc', '--exclude-table-data=sessions', '--exclude-table-data=password_resets', '-f', dump], { env: pgEnv() });
    await run(pgTool('pg_restore'), ['-l', dump]);                      // la sauvegarde doit etre lisible
    // les photos vont dans chaque archive ; les videos, lourdes, sont copiees une seule fois a cote
    if (fs.existsSync(UPLOADS)) fs.cpSync(UPLOADS, path.join(tmp, 'uploads'), { recursive: true, filter: (src) => !src.startsWith(VIDEOS) });
    copyVideos();
    fs.mkdirSync(dir(), { recursive: true });
    const partial = path.join(dir(), `${name}.partiel`);
    await run(tar, ['-czf', partial, '-C', tmp, '.']);
    fs.renameSync(partial, path.join(dir(), name));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  purge();
  return list().find((b) => b.name === name);
}

// copie les videos absentes du dossier de sauvegarde (jamais de suppression automatique)
function copyVideos() {
  if (!fs.existsSync(VIDEOS)) return;
  const target = path.join(dir(), 'videos');
  fs.mkdirSync(target, { recursive: true });
  for (const f of fs.readdirSync(VIDEOS).filter((n) => n.endsWith('.mp4'))) {
    if (!fs.existsSync(path.join(target, f))) fs.copyFileSync(path.join(VIDEOS, f), path.join(target, f));
  }
}

// une seule sauvegarde a la fois
function create(kind = 'manuel') {
  if (!running) {
    running = build(kind).then((r) => { lastError = ''; return r; }, (e) => { lastError = e.message; throw e; }).finally(() => { running = null; });
  }
  return running;
}

// sauvegarde automatique : une par jour tant que le serveur tourne (verifie au demarrage puis chaque heure)
function schedule() {
  const check = () => {
    const last = list().find((b) => b.kind === 'auto');
    if (last && Date.now() - new Date(last.created_at.replace(' ', 'T')).getTime() < 24 * 3600e3) return;
    create('auto').then((b) => console.log('Sauvegarde automatique :', b.name), (e) => console.error('Sauvegarde automatique impossible :', e.message));
  };
  check();
  setInterval(check, 3600e3).unref();
}

module.exports = { create, list, fileOf, purge, schedule, dir, pgTool, pgEnv, tar, KEEP, lastError: () => lastError };
