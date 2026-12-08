// Publication du site : genere les pages depuis la base, garde les versions, permet de revenir en arriere.
//   published/v<id>/   pages generees d'une version (pages HTML et data/evenements.json)
//   la version "live" est celle servie a la racine du serveur ; css, js et images viennent du depot (assets/)
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');
const auth = require('./auth');
const { generate } = require('../tools/build-db');
const snapshot = require('./snapshot');

const ROOT = path.join(__dirname, '..');
const PUB = process.env.PUBLISH_DIR || path.join(ROOT, 'published');
const SITE = { selfHosted: true };                       // le formulaire d'adhesion du site publie envoie a ce serveur
const KEEP = 10;                                           // versions conservees sur disque

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const dirOf = (id) => path.join(PUB, `v${id}`);
const hashOf = (map) => {
  const h = crypto.createHash('sha256');
  for (const k of [...map.keys()].sort()) h.update(k + '\0' + map.get(k) + '\0');
  return h.digest('hex');
};

// Le navigateur n'execute que les scripts du site lui-meme : meme un contenu piege ne pourrait rien lancer
const CSP = ["default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com",
  "font-src 'self' data: https://fonts.gstatic.com https://cdnjs.cloudflare.com", "img-src 'self' data: https:", "media-src 'self' https:",
  'frame-src https://maps.google.com https://www.google.com', "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"].join('; ');

// ---------------------------------------------------------------- version en ligne (gardee en memoire)
let liveStatic = null;
let liveId = null;
const cacheHeaders = (res) => { res.setHeader('Cache-Control', 'public, max-age=60'); res.setHeader('Content-Security-Policy', CSP); };

async function refreshLive() {
  const { rows } = await db.query('SELECT id FROM publications WHERE live AND NOT purged');
  liveId = rows[0]?.id ?? null;
  liveStatic = liveId && fs.existsSync(dirOf(liveId)) ? express.static(dirOf(liveId), { setHeaders: cacheHeaders }) : null;
}

// Sert le site publie a la racine ; passe la main s'il n'y a rien de publie
const publicSite = (req, res, next) => (liveStatic ? liveStatic(req, res, next) : next());

// ---------------------------------------------------------------- ecriture d'une version
function writeVersion(id, map) {
  const tmp = path.join(PUB, `.tmp-${id}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const [file, content] of map) {
    fs.mkdirSync(path.dirname(path.join(tmp, file)), { recursive: true });
    fs.writeFileSync(path.join(tmp, file), content, 'utf8');
  }
  fs.renameSync(tmp, dirOf(id));
}

// au-dela des dernieres versions : dossier et copie du contenu supprimes, la ligne d'historique reste
async function purgeOld() {
  for (const kind of ['publication', 'copie']) {
    const { rows } = await db.query('SELECT id FROM publications WHERE kind = $1 AND NOT purged AND NOT live ORDER BY id DESC OFFSET $2', [kind, KEEP - 1]);
    for (const r of rows) {
      fs.rmSync(dirOf(r.id), { recursive: true, force: true });
      await db.query('UPDATE publications SET purged = true, snapshot = NULL WHERE id = $1', [r.id]);
    }
  }
  await snapshot.purgeTrash(db);
}

async function status() {
  const map = await generate(db, SITE);
  const hash = hashOf(map);
  const { rows } = await db.query(
    `SELECT p.id, p.created_at, p.note, p.content_hash, u.full_name AS user_name FROM publications p
       LEFT JOIN users u ON u.id = p.user_id WHERE p.live`);
  const live = rows[0] || null;
  return { published: !!live, upToDate: !!live && live.content_hash === hash,
    live: live && { id: live.id, created_at: live.created_at, note: live.note, user_name: live.user_name } };
}

// ---------------------------------------------------------------- agenda seul
// Remet l'agenda a jour dans la version en ligne, sans publier les autres changements en attente.
// Le site est reconstruit depuis la copie de cette version, chargee dans des tables TEMPORAIRES qui masquent
// les vraies le temps de la transaction (annulee a la fin) : le contenu de la console n'est jamais reecrit.
// Renvoie 'ok', ou 'jamais' si le site n'a pas encore ete publie.
async function refreshAgenda() {
  const client = await db.connect();
  let version;
  let map;
  try {
    await client.query('BEGIN');
    version = (await client.query('SELECT id, snapshot, content_hash FROM publications WHERE live AND NOT purged')).rows[0];
    if (!version?.snapshot || !fs.existsSync(dirOf(version.id))) { await client.query('ROLLBACK'); return 'jamais'; }
    await snapshot.shadow(client, version.snapshot, ['agenda']);
    map = await generate(client, SITE);
    await client.query('ROLLBACK');
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }

  const hash = hashOf(map);
  if (hash === version.content_hash) return 'ok';
  for (const [file, content] of map) {
    const target = path.join(dirOf(version.id), file);
    if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') === content) continue;
    fs.writeFileSync(`${target}.tmp`, content, 'utf8');
    fs.renameSync(`${target}.tmp`, target);                  // le visiteur voit l'ancienne page ou la nouvelle, jamais une moitie
  }
  // la copie du contenu suit : revenir plus tard a cette version redonne le meme agenda
  await db.query(
    `UPDATE publications SET content_hash = $2, snapshot = jsonb_set(snapshot, '{agenda}', (SELECT COALESCE(jsonb_agg(to_jsonb(a)), '[]'::jsonb) FROM agenda a))
      WHERE id = $1`, [version.id, hash]);
  return 'ok';
}

// ---------------------------------------------------------------- routes admin
const admin = express.Router();

admin.get('/publish/status', auth.require('contenu.lire'), wrap(async (_req, res) => { res.json(await status()); }));

admin.get('/publish/history', auth.require('contenu.lire'), wrap(async (_req, res) => {
  res.json((await db.query(
    `SELECT p.id, p.created_at, p.note, p.live, p.purged, p.kind, p.snapshot IS NOT NULL AS has_content, u.full_name AS user_name FROM publications p
       LEFT JOIN users u ON u.id = p.user_id ORDER BY p.id DESC LIMIT 50`)).rows);
}));

admin.post('/publish', auth.require('publier'), wrap(async (req, res) => {
  const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 300) : '';
  const map = await generate(db, SITE);
  const hash = hashOf(map);
  const cur = await db.query('SELECT 1 FROM publications WHERE live AND content_hash = $1', [hash]);
  if (cur.rowCount) return res.json({ unchanged: true });               // rien de nouveau depuis la derniere publication

  fs.mkdirSync(PUB, { recursive: true });
  const client = await db.connect();
  let id;
  try {
    await client.query('BEGIN');
    const copy = await snapshot.take(client);
    id = (await client.query('INSERT INTO publications (user_id, note, content_hash, snapshot) VALUES ($1,$2,$3,$4) RETURNING id', [req.user.id, note, hash, copy])).rows[0].id;
    writeVersion(id, map);                                                // si l'ecriture echoue, tout est annule
    await client.query('UPDATE publications SET live = false WHERE live');
    await client.query('UPDATE publications SET live = true WHERE id = $1', [id]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    fs.rmSync(dirOf(id || 0), { recursive: true, force: true });
    throw e;
  } finally { client.release(); }

  await refreshLive();
  await purgeOld();
  await auth.audit(req, 'publier', 'site', id, { note });
  res.status(201).json({ id });
}));

// Revenir en arriere. scope « site » : seul le site en ligne change. scope « tout » : la console aussi.
admin.post('/publish/:id/restore', auth.require('publier'), wrap(async (req, res) => {
  const everything = req.body?.scope === 'tout';
  if (everything && !auth.can(req.user, 'contenu.ecrire')) return res.status(403).json({ error: 'Votre compte ne permet pas de modifier le contenu' });
  const { rows } = await db.query('SELECT id, kind, purged, snapshot FROM publications WHERE id = $1', [req.params.id]);
  const version = rows[0];
  if (!version) return res.status(404).json({ error: 'Version introuvable' });
  const online = version.kind === 'publication';
  const gone = version.purged || (online && !fs.existsSync(dirOf(version.id)));
  if (gone) return res.status(410).json({ error: 'Cette version est trop ancienne et n’est plus conservee' });
  if (everything && !version.snapshot) return res.status(409).json({ error: 'Cette version ne contient pas de copie du contenu' });
  if (!everything && !online) return res.status(400).json({ error: 'Cette copie ne concerne que la console' });

  let missing = 0;
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    if (everything) {
      // copie de l'etat actuel avant de le remplacer : on peut changer d'avis
      await client.query("INSERT INTO publications (user_id, note, content_hash, snapshot, kind) VALUES ($1,$2,'',$3,'copie')",
        [req.user.id, 'Copie faite avant un retour en arrière', await snapshot.take(client)]);
      await snapshot.restore(client, version.snapshot);
      missing = snapshot.recover(version.snapshot);
    }
    if (online) {
      await client.query('UPDATE publications SET live = false WHERE live');
      await client.query('UPDATE publications SET live = true WHERE id = $1', [version.id]);
    }
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
  await refreshLive();
  await purgeOld();
  await auth.audit(req, 'restaurer', everything ? 'contenu' : 'site', version.id);
  res.json({ ok: true, missing });
}));

// ---------------------------------------------------------------- apercu : pages generees a la volee, sans publier
const previewPages = wrap(async (req, res, next) => {
  await new Promise((ok) => auth.loadUser(req, res, ok));
  if (!auth.can(req.user, 'contenu.lire')) return res.status(401).type('text/plain').send('Connexion requise : ouvrez la console puis cliquez sur « Aperçu ».');
  let p = decodeURIComponent(req.path).replace(/^\/+/, '');
  if (!p || p.endsWith('/')) p += 'index.html';
  const map = await generate(db, SITE);
  if (!map.has(p)) return next();
  res.set({ 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP });
  // « cadre » : l'aperçu en direct de la console affiche la page dans un cadre, uniquement depuis ce même serveur
  let page = map.get(p);
  if (req.query.cadre) {
    res.set({ 'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': CSP.replace("frame-ancestors 'none'", "frame-ancestors 'self'") });
    page = String(page).replace(/<script\b[\s\S]*?<\/script>/gi, '');        // le cadre n'exécute rien : autant ne rien envoyer
  }
  res.type(path.extname(p)).send(page);
});

module.exports = { admin, publicSite, previewPages, refreshLive, refreshAgenda, status };
