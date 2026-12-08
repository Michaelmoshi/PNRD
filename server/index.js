// API PNRD :  npm run server   (http://localhost:3000)
//   /api/v1/public/*  formulaires du site (adhesion, contact)
//   /api/v1/admin/*   console d'administration (connexion par cookie requise)
const express = require('express');
const db = require('./db');
const auth = require('./auth');
const crud = require('./crud');
const media = require('./media');
const video = require('./video');
const publish = require('./publish');
const password = require('./password');
const access = require('./access');
const system = require('./system');
const backup = require('./backup');
const agenda = require('./agenda');
const adhesionMail = require('./adhesion-mail');
const { sameLayout } = require('./layout');
const path = require('path');
const { NOW } = require('../tools/horloge');

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_ORIGINS = (process.env.PUBLIC_ORIGINS || 'http://localhost:8080,http://127.0.0.1:8080').split(',');
const ADMIN_ORIGINS = (process.env.ADMIN_ORIGINS || 'http://localhost:3000,http://localhost:3001').split(',')
  .concat(process.env.ADMIN_URL ? [new URL(process.env.ADMIN_URL).origin] : []);
const PROD = process.env.NODE_ENV === 'production';

app.disable('x-powered-by');
// derriere un serveur frontal (HTTPS) seulement : sinon un visiteur pourrait falsifier son adresse et contourner les limites
app.set('trust proxy', process.env.TRUST_PROXY ? 1 : false);
app.use(express.json({ limit: '100kb' }));   // ignore les envois d'images (type non JSON)
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Cache-Control': 'no-store', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()' });
  if (PROD) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});
app.use((req, _res, next) => {                       // lecture minimale du cookie
  req.cookies = Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
  next();
});

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const bad = (res, msg) => res.status(400).json({ error: msg });

// ================================================================ PUBLIC
const pub = express.Router();
pub.use((req, res, next) => {                        // CORS : seulement les sites autorises
  const o = req.headers.origin;
  if (o && PUBLIC_ORIGINS.includes(o)) res.set({ 'Access-Control-Allow-Origin': o, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' });
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

const hits = new Map();                              // limite simple : N requetes / 15 min / IP
app.locals.resetRateLimits = () => hits.clear();     // utilise par les tests
const WINDOW = 15 * 60e3;
const recent = (key) => (hits.get(key) || []).filter((t) => Date.now() - t < WINDOW);
const TOO_MANY = { error: 'Trop de tentatives. Réessayez dans un quart d’heure.' };
function limit(max) {
  return (req, res, next) => {
    const key = `${req.baseUrl}${req.route.path}|${req.ip}`;   // la route, pas l'adresse tapee (majuscules, barre finale)
    const list = recent(key);
    if (list.length >= max) return res.status(429).json(TOO_MANY);
    list.push(Date.now());
    hits.set(key, list);
    next();
  };
}
setInterval(() => { for (const k of hits.keys()) if (!recent(k).length) hits.delete(k); }, WINDOW).unref();
const DUMMY_HASH = auth.hashPassword('compte-inexistant');      // meme duree de reponse que le compte existe ou non

pub.post('/adhesion', limit(10), wrap(async (req, res) => {
  const b = req.body || {};
  if (str(b.site, 200)) return res.status(201).json({ ok: true });      // champ piege rempli : robot, on fait semblant
  const d = { nom: str(b.nom, 100), postnom: str(b.postnom, 100), prenom: str(b.prenom, 100), telephone: str(b.telephone, 30), email: str(b.email, 200),
    piece: str(b.piece, 100), sexe: str(b.sexe, 20), profession: str(b.profession, 150), ville: str(b.ville, 100), adresse: str(b.adresse, 300) };
  if (!d.nom || !d.prenom || !d.telephone) return bad(res, 'Nom, prenom et telephone sont obligatoires');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) return bad(res, 'Adresse e-mail invalide');
  if (b.consent !== true) return bad(res, 'Le consentement est obligatoire');
  const { rows } = await db.query(
    `INSERT INTO applications (nom, postnom, prenom, telephone, email, piece, sexe, profession, ville, adresse, consent_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now()) RETURNING id`,
    [d.nom, d.postnom, d.prenom, d.telephone, d.email, d.piece, d.sexe, d.profession, d.ville, d.adresse]);
  // sans attendre : le visiteur n'est pas bloque et une panne d'e-mail ne perd pas la demande
  app.locals.lastNotification = adhesionMail.notify({ id: rows[0].id, email: d.email, prenom: d.prenom }).catch((e) => console.error('E-mail d’adhesion :', e.message));
  res.status(201).json({ ok: true, confirmation: !!process.env.SMTP_URL });
}));

pub.post('/contact', limit(10), wrap(async (req, res) => {
  const b = req.body || {};
  const d = { name: str(b.name, 100), email: str(b.email, 200), message: str(b.message, 5000) };
  if (!d.name || !d.message) return bad(res, 'Nom et message obligatoires');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) return bad(res, 'Adresse e-mail invalide');
  await db.query('INSERT INTO contact_messages (name, email, message) VALUES ($1,$2,$3)', [d.name, d.email, d.message]);
  res.status(201).json({ ok: true });
}));

app.use('/api/v1/public', pub);

// ================================================================ ADMIN
const admin = express.Router();
admin.use((req, res, next) => {                      // anti-CSRF : origine connue pour toute ecriture
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const o = req.headers.origin;
    if (o && !ADMIN_ORIGINS.includes(o)) return res.status(403).json({ error: 'Origine refusee' });
    // demonstration (tools/demo.js) : les photos sont partagees avec la vraie console, on n'ecrit rien d'autre que le courrier d'exemple
    if (process.env.DEMO && !/^\/(auth|applications|messages)(\/|$)/i.test(req.path)) return res.status(403).json({ error: 'Démonstration : rien n’est enregistré ici.' });
    const isUpload = (req.path === '/media' || req.path === '/media/video') && req.method === 'POST';
    if (!isUpload && !req.is('application/json') && Number(req.headers['content-length'])) return res.status(415).json({ error: 'JSON requis' });
  }
  next();
});
admin.use(wrap(auth.loadUser));
admin.use(password(limit));                           // mot de passe oublie (sans connexion)
admin.use(access(limit));                             // profil, mode Admin, utilisateurs, roles

admin.post('/auth/login', limit(10), wrap(async (req, res) => {
  const email = str(req.body?.email, 200);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const account = `compte|${email.toLowerCase()}`;
  if (recent(account).length >= 20) return res.status(429).json(TOO_MANY);   // essais depuis plusieurs adresses
  const { rows } = await db.query(
    `SELECT u.id, u.password_hash, u.active FROM users u WHERE u.email = $1`, [email]);
  const u = rows[0];
  const matches = auth.verifyPassword(password, u ? u.password_hash : DUMMY_HASH);
  const ok = u && u.active && matches;
  if (!ok) {
    hits.set(account, [...recent(account), Date.now()]);
    await db.query("INSERT INTO audit_log (action, entity, details, ip) VALUES ('connexion_echec','auth',$1,$2)", [{ email }, req.ip]);
    return res.status(401).json({ error: 'Adresse e-mail ou mot de passe incorrect' });
  }
  await auth.createSession(res, u.id);
  await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [u.id]);
  req.user = { id: u.id };
  await auth.audit(req, 'connexion', 'auth', u.id);
  res.json({ ok: true });
}));

admin.post('/auth/logout', wrap(async (req, res) => {
  if (req.user) await auth.audit(req, 'deconnexion', 'auth', req.user.id);
  await auth.destroySession(req, res);
  res.json({ ok: true });
}));

admin.use(crud());
admin.post('/media/video', video);
admin.use('/media', media);
admin.use(publish.admin);

// ---- blocs de texte : /content/:page/:key
admin.get('/content', auth.require('contenu.lire'), wrap(async (_req, res) => {
  res.json((await db.query('SELECT page, key, title, updated_at FROM content_blocks ORDER BY page, key')).rows);
}));
admin.get('/content/:page/:key', auth.require('contenu.lire'), wrap(async (req, res) => {
  const { rows } = await db.query('SELECT * FROM content_blocks WHERE page = $1 AND key = $2', [req.params.page, req.params.key]);
  rows[0] ? res.json(rows[0]) : res.status(404).json({ error: 'Introuvable' });
}));
admin.put('/content/:page/:key', auth.require('contenu.ecrire'), wrap(async (req, res) => {
  const { title, body } = req.body || {};
  if (typeof body !== 'string') return bad(res, 'body (texte) obligatoire');
  // seul l'administrateur peut changer la mise en page (et donc le code) d'une zone
  if (!auth.can(req.user, '*')) {
    const current = await db.query('SELECT body FROM content_blocks WHERE page = $1 AND key = $2', [req.params.page, req.params.key]);
    if (current.rows[0] && !sameLayout(current.rows[0].body, body)) return bad(res, 'Seuls les textes et les photos de cette zone peuvent être modifiés.');
  }
  const { rows } = await db.query(
    `UPDATE content_blocks SET title = COALESCE($3, title), body = $4, updated_by = $5, updated_at = now()
      WHERE page = $1 AND key = $2 RETURNING page, key, title, updated_at`,
    [req.params.page, req.params.key, typeof title === 'string' ? title.trim() : null, body, req.user.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Introuvable' });
  await auth.audit(req, 'modifier', 'content', `${req.params.page}/${req.params.key}`);
  res.json(rows[0]);
}));

// ---- parametres
admin.get('/settings', auth.require('contenu.lire'), wrap(async (_req, res) => {
  res.json(Object.fromEntries((await db.query('SELECT key, value FROM settings ORDER BY key')).rows.map((r) => [r.key, r.value])));
}));
admin.put('/settings', auth.require('contenu.ecrire'), wrap(async (req, res) => {
  const entries = Object.entries(req.body || {});
  if (!entries.length || entries.some(([k, v]) => typeof v !== 'string' || k.length > 100)) return bad(res, 'Objet { cle: "valeur" } attendu');
  // les reglages techniques (adresse du serveur recevant les adhesions...) sont reserves a l'administrateur
  if (!auth.can(req.user, '*') && entries.some(([k]) => k.startsWith('site.') || k.startsWith('adhesion.'))) return res.status(403).json({ error: 'Réglage réservé à l’administrateur' });
  const wrong = entries.find(([k, v]) => v.trim() && (
    ((k.startsWith('social.') || k.startsWith('site.')) && !/^https?:\/\/[^\s"'<>]+$/i.test(v.trim()))
    || (k === 'contact.telephone' && !/^\+?\d[\d ]{5,20}$/.test(v.trim()))
    || (k === 'contact.email' && !adhesionMail.validAddress(v.trim()))
    || (/^stats\.\d+\.nombre$/.test(k) && !/^\d{1,9}$/.test(v.trim()))));
  if (wrong) return bad(res, 'Valeur non valide : vérifiez l’adresse (https://…), le numéro ou le nombre saisi');
  const alerts = entries.find(([k]) => k === 'adhesion.alertes');
  if (alerts) {
    const list = adhesionMail.addresses(alerts[1]);
    if (list.length > 10 || !list.every(adhesionMail.validAddress)) return bad(res, 'Adresses à prévenir : 10 adresses e-mail complètes au maximum, séparées par des virgules');
    alerts[1] = list.join(', ');
  }
  for (const [k, v] of entries) {
    await db.query(`INSERT INTO settings (key, value) VALUES ($1,$2)
                    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [k, v.slice(0, 5000)]);
  }
  await auth.audit(req, 'modifier', 'settings', null, { cles: entries.map(([k]) => k) });
  res.json({ ok: true });
}));

// ---- adhesions
const STATUSES = ['recue', 'en_etude', 'acceptee', 'declinee'];
admin.get('/applications', auth.require('adhesions.lire'), wrap(async (req, res) => {
  const st = STATUSES.includes(req.query.status) ? req.query.status : null;
  res.json((await db.query(
    `SELECT a.*, u.full_name AS assigned_name, (a.status = 'declinee' AND a.status_changed_at < now() - interval '12 months') AS expired
       FROM applications a LEFT JOIN users u ON u.id = a.assigned_to
      WHERE ($1::application_status IS NULL OR a.status = $1) ORDER BY a.created_at DESC`, [st])).rows);
}));
admin.get('/applications/:id', auth.require('adhesions.lire'), wrap(async (req, res) => {
  const { rows } = await db.query('SELECT * FROM applications WHERE id = $1', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Introuvable' });
  const notes = (await db.query(
    `SELECT n.id, n.note, n.created_at, u.full_name AS author FROM application_notes n
       LEFT JOIN users u ON u.id = n.author_id WHERE n.application_id = $1 ORDER BY n.created_at`, [req.params.id])).rows;
  await auth.audit(req, 'consulter', 'applications', req.params.id);
  res.json({ ...rows[0], notes });
}));
admin.patch('/applications/:id', auth.require('adhesions.ecrire'), wrap(async (req, res) => {
  const { status, assigned_to } = req.body || {};
  if (status !== undefined && !STATUSES.includes(status)) return bad(res, 'Statut invalide');
  if (assigned_to !== undefined && assigned_to !== null && !Number.isInteger(assigned_to)) return bad(res, 'assigned_to invalide');
  const { rows } = await db.query(
    `UPDATE applications SET status = COALESCE($2::application_status, status),
            status_changed_at = CASE WHEN $2::application_status IS DISTINCT FROM status AND $2 IS NOT NULL THEN now() ELSE status_changed_at END,
            assigned_to = CASE WHEN $3::boolean THEN $4::integer ELSE assigned_to END, updated_at = now()
      WHERE id = $1 RETURNING id, status, assigned_to`,
    [req.params.id, status ?? null, assigned_to !== undefined, assigned_to ?? null]);
  if (!rows[0]) return res.status(404).json({ error: 'Introuvable' });
  await auth.audit(req, 'modifier', 'applications', rows[0].id, { status, assigned_to });
  res.json(rows[0]);
}));
// droit a l'effacement : suppression definitive du dossier et de ses notes (administrateur)
admin.delete('/applications/:id', auth.require('*'), wrap(async (req, res) => {
  const { rowCount } = await db.query('DELETE FROM applications WHERE id = $1', [req.params.id]);
  if (!rowCount) return res.status(404).json({ error: 'Introuvable' });
  await auth.audit(req, 'supprimer', 'applications', req.params.id);        // aucun nom ni coordonnee dans l'historique
  res.status(204).end();
}));
admin.post('/applications/:id/notes', auth.require('adhesions.ecrire'), wrap(async (req, res) => {
  const note = str(req.body?.note, 5000);
  if (!note) return bad(res, 'Note vide');
  const { rows } = await db.query(
    `INSERT INTO application_notes (application_id, author_id, note)
     SELECT id, $2, $3 FROM applications WHERE id = $1 RETURNING id, note, created_at`, [req.params.id, req.user.id, note]);
  if (!rows[0]) return res.status(404).json({ error: 'Introuvable' });
  await auth.audit(req, 'noter', 'applications', req.params.id);
  res.status(201).json(rows[0]);
}));

// ---- messages de contact
admin.get('/messages', auth.require('messages.lire'), wrap(async (_req, res) => {
  res.json((await db.query('SELECT * FROM contact_messages ORDER BY created_at DESC')).rows);
}));
admin.patch('/messages/:id', auth.require('messages.lire'), wrap(async (req, res) => {
  const { rows } = await db.query('UPDATE contact_messages SET handled = $2 WHERE id = $1 RETURNING id, handled', [req.params.id, req.body?.handled === true]);
  rows[0] ? res.json(rows[0]) : res.status(404).json({ error: 'Introuvable' });
}));

// ---- collaborateurs (pour assigner une adhesion)
admin.get('/staff', auth.require('adhesions.lire'), wrap(async (_req, res) => {
  res.json((await db.query('SELECT id, full_name FROM users WHERE active ORDER BY full_name')).rows);
}));

// ---- systeme : historique, sauvegardes, configuration (administrateur)
admin.use(system(limit));

admin.get('/dashboard', auth.require(), wrap(async (req, res) => {
  const q = async (sql) => (await db.query(sql)).rows;
  const out = { user: { full_name: req.user.full_name, role: req.user.role_label }, demo: !!process.env.DEMO };
  if (auth.can(req.user, 'adhesions.lire')) {
    out.applications = Object.fromEntries((await q('SELECT status, count(*)::int AS n FROM applications GROUP BY status')).map((r) => [r.status, r.n]));
    out.recentApplications = await q('SELECT id, nom, prenom, status, created_at FROM applications ORDER BY created_at DESC LIMIT 5');
    out.expiredApplications = (await q("SELECT count(*)::int AS n FROM applications WHERE status = 'declinee' AND status_changed_at < now() - interval '12 months'"))[0].n;
  }
  if (auth.can(req.user, 'messages.lire')) out.messagesToHandle = (await q('SELECT count(*)::int AS n FROM contact_messages WHERE NOT handled'))[0].n;
  if (auth.can(req.user, 'contenu.lire')) {
    out.content = (await q(`SELECT (SELECT count(*) FROM programmes WHERE published)::int AS programmes,
      (SELECT count(*) FROM members WHERE published)::int AS members, (SELECT count(*) FROM partners WHERE published)::int AS partners`))[0];
    // brouillons de l'agenda et elements masques : ce qui attend avant d'apparaitre sur le site
    out.drafts = await q(`SELECT type, id, title, scheduled FROM (
        SELECT 1 AS rang, 'agenda' AS type, id, title, publish_at IS NOT NULL AS scheduled FROM agenda WHERE NOT published
        UNION ALL SELECT 2, 'events', id, title, false FROM events WHERE NOT published
        UNION ALL SELECT 3, 'programmes', id, title, false FROM programmes WHERE NOT published
        UNION ALL SELECT 4, 'slides', id, title, false FROM slides WHERE NOT published
        UNION ALL SELECT 5, 'members', id, full_name, false FROM members WHERE NOT published
        UNION ALL SELECT 6, 'partners', id, name, false FROM partners WHERE NOT published) d ORDER BY rang, id DESC`);
    out.upcoming = await q(`SELECT id, title, starts_at FROM agenda WHERE published AND starts_at >= ${NOW} ORDER BY starts_at LIMIT 4`);
    out.photosWithoutText = (await q("SELECT count(*)::int AS n FROM media WHERE alt = ''"))[0].n;
  }
  // recus par mois, six derniers mois : chaque serie seulement si le compte a le droit de la voir
  const months = async (table) => (await q(`SELECT to_char(m, 'YYYY-MM') AS month, count(t.id)::int AS n
    FROM generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()), interval '1 month') m
    LEFT JOIN ${table} t ON date_trunc('month', t.created_at) = m GROUP BY m ORDER BY m`));
  if (auth.can(req.user, 'adhesions.lire')) out.applicationsByMonth = await months('applications');
  if (auth.can(req.user, 'messages.lire')) out.messagesByMonth = await months('contact_messages');
  if (auth.can(req.user, 'contenu.lire')) out.publication = await publish.status();
  if (auth.can(req.user, '*')) {
    out.recentActivity = await q(`SELECT a.action, a.entity, a.created_at, u.full_name AS user_name FROM audit_log a
                                  LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 8`);
  }
  res.json(out);
}));

app.use('/api/v1/admin', admin);

// ---- console (fichiers statiques) et images envoyees
const ROOT = path.join(__dirname, '..');
app.use('/admin', (_req, res, next) => {
  res.set('Content-Security-Policy', "default-src 'self'; img-src 'self' https: data:; media-src 'self' https:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  next();
}, express.static(path.join(ROOT, 'admin'), { index: 'index.html' }));
// css, scripts et images viennent du depot ; les pages viennent de la derniere version publiee
const assets = express.Router();
for (const d of ['css', 'js']) assets.use('/' + d, express.static(path.join(ROOT, d), { maxAge: '5m' }));
assets.use('/assets', express.static(path.join(ROOT, 'assets'), { maxAge: '1h' }));
app.use('/apercu', publish.previewPages, assets);   // apercu des modifications non publiees (connexion requise)
app.use(assets);
app.use(publish.publicSite);                        // le site public, a la racine
publish.refreshLive().catch((e) => console.error('Publication :', e.message));

app.get('/api/v1/health', (_req, res) => res.json({ ok: true }));
app.use('/api', (_req, res) => res.status(404).json({ error: 'Route inconnue' }));
app.use((err, _req, res, _next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Fichier trop lourd (10 Mo au maximum)' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON invalide' });
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
  if (err.code === '23505') return res.status(409).json({ error: 'Cette valeur est déjà utilisée' });
  if (err.code === '23503') return res.status(409).json({ error: 'Impossible : cet élément est utilisé ailleurs' });
  if (err.code === '22P02' || err.code === '22007') return res.status(400).json({ error: 'Valeur invalide' });
  console.error(err);
  res.status(500).json({ error: 'Erreur serveur' });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`API PNRD : http://localhost:${PORT}/api/v1/health`);
    backup.schedule();                              // sauvegarde automatique quotidienne
    agenda.schedule();                              // mises en ligne programmees de l'agenda
    const clean = () => Promise.all([
      db.query('DELETE FROM sessions WHERE expires_at < now()'),
      db.query("DELETE FROM password_resets WHERE created_at < now() - interval '7 days'"),
    ]).catch((e) => console.error('Nettoyage :', e.message));
    clean();
    setInterval(clean, 6 * 3600e3).unref();
  });
}
module.exports = app;
