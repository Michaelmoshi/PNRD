// Test de bout en bout de l'API sur la base locale :  npm test
// Cree deux comptes temporaires (admin, editeur), verifie droits, CRUD, adhesions, audit, puis nettoie.
const test = require('node:test');
// Les tests travaillent sur une COPIE de la base (pnrd_test) et des dossiers temporaires : jamais sur les vraies donnees
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
require('child_process').execFileSync(process.execPath, [require('path').join(__dirname, '..', 'db', 'test-db.js')]);
process.env.DATABASE_URL = Object.assign(new URL(process.env.DATABASE_URL), { pathname: '/pnrd_test' }).toString();
for (const k of ['PUBLISH_DIR', 'TRASH_DIR']) process.env[k] = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'pnrd-test-'));
const assert = require('node:assert/strict');
const crypto = require('crypto');
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');
const db = require('./db');
const auth = require('./auth');
const app = require('./index');
const os = require('os');
delete process.env.SMTP_URL;                      // les tests n'envoient JAMAIS de vrais e-mails
delete process.env.NODE_ENV;
process.env.BACKUP_DIR = require('fs').mkdtempSync(require('path').join(os.tmpdir(), 'pnrd-test-sauvegardes-'));
const { generate } = require('../tools/build-db');

let base;
let server;
const PW = 'test-' + crypto.randomBytes(8).toString('hex');
const ADMIN = `t-admin-${Date.now()}@test.local`;
const EDIT = `t-edit-${Date.now()}@test.local`;

function client() {
  let cookie = '';
  return async (method, url, body, headers = {}) => {
    const res = await fetch(base + url, {
      method, headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, setCookie: set };
  };
}
const A = '/api/v1/admin';
const lastApplication = async () => (await db.query('SELECT max(id) AS id FROM applications')).rows[0].id;

test.before(async () => {
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  // role limite au contenu, pour verifier que les droits sont respectes
  await db.query(`INSERT INTO roles (code, label, permissions) VALUES ('test-contenu', 'Test contenu', ARRAY['contenu.lire','contenu.ecrire','medias.ecrire','publier'])
                  ON CONFLICT (code) DO NOTHING`);
  for (const [email, role] of [[ADMIN, 'admin'], [EDIT, 'test-contenu']]) {
    await db.query('INSERT INTO users (email, full_name, password_hash, role_id) VALUES ($1,$2,$3,(SELECT id FROM roles WHERE code=$4))',
      [email, 'Test ' + role, auth.hashPassword(PW), role]);
  }
});

test.after(async () => {
  await db.query('DELETE FROM users WHERE email = ANY($1) OR email LIKE $2', [[ADMIN, EDIT], 't-rbac-%@test.local']);
  await db.query("DELETE FROM roles WHERE code IN ('test-contenu', 'role-de-test')");
  await db.query("DELETE FROM applications WHERE email = 'candidat@test.local'");
  await db.query("DELETE FROM contact_messages WHERE email = 'candidat@test.local'");
  await db.query("DELETE FROM programmes WHERE slug = 'test-prog'");
  const outbox = require('./mail').OUTBOX;                       // e-mails de test ecrits localement
  if (fs.existsSync(outbox)) for (const f of fs.readdirSync(outbox).filter((x) => x.includes('test.local'))) fs.rmSync(path.join(outbox, f));
  server.close();
  await db.end();
});

test('sans connexion : acces refuse', async () => {
  const c = client();
  assert.equal((await c('GET', `${A}/programmes`)).status, 401);
  assert.equal((await c('GET', `${A}/auth/me`)).status, 401);
});

test('connexion : mauvais mot de passe refuse, bon mot de passe pose un cookie HttpOnly', async () => {
  const c = client();
  assert.equal((await c('POST', `${A}/auth/login`, { email: EDIT, password: 'faux' })).status, 401);
  const ok = await c('POST', `${A}/auth/login`, { email: EDIT, password: PW });
  assert.equal(ok.status, 200);
  assert.match(ok.setCookie, /HttpOnly/i);
  assert.match(ok.setCookie, /SameSite=Lax/i);
  const me = await c('GET', `${A}/auth/me`);
  assert.equal(me.body.role, 'test-contenu');
});

test('editeur : CRUD contenu autorise, mais pas utilisateurs ni audit ni adhesions', async () => {
  const c = client();
  await c('POST', `${A}/auth/login`, { email: EDIT, password: PW });
  const list = await c('GET', `${A}/programmes`);
  assert.equal(list.status, 200);
  assert.equal(list.body.length >= 4, true);

  const created = await c('POST', `${A}/programmes`, { slug: 'test-prog', title: 'Test' });
  assert.equal(created.status, 201);
  const id = created.body.id;
  assert.equal((await c('PATCH', `${A}/programmes/${id}`, { title: 'Modifie' })).body.title, 'Modifie');
  assert.equal((await c('POST', `${A}/programmes`, { slug: 'test-prog', title: 'Doublon' })).status, 409);
  assert.equal((await c('POST', `${A}/programmes`, { slug: '' })).status, 400);
  assert.equal((await c('DELETE', `${A}/programmes/${id}`)).status, 204);

  assert.equal((await c('GET', `${A}/users`)).status, 403);
  assert.equal((await c('GET', `${A}/audit`)).status, 403);
  assert.equal((await c('GET', `${A}/applications`)).status, 403);
});

test('origine inconnue refusee sur ecriture (anti-CSRF)', async () => {
  const c = client();
  await c('POST', `${A}/auth/login`, { email: EDIT, password: PW });
  const r = await c('POST', `${A}/programmes`, { slug: 'x', title: 'x' }, { Origin: 'https://evil.example' });
  assert.equal(r.status, 403);
});

test('adhesion publique, puis traitement par un administrateur, audit', async () => {
  const pub = client();
  assert.equal((await pub('POST', '/api/v1/public/adhesion', { nom: 'A', prenom: 'B', telephone: '1', email: 'pas-un-mail', consent: true })).status, 400);
  assert.equal((await pub('POST', '/api/v1/public/adhesion', { nom: 'A', prenom: 'B', telephone: '1', email: 'candidat@test.local' })).status, 400);
  const sent = await pub('POST', '/api/v1/public/adhesion', { nom: 'Dupont', prenom: 'Jean', telephone: '+243000', email: 'candidat@test.local', consent: true });
  assert.equal(sent.status, 201);

  const c = client();
  await c('POST', `${A}/auth/login`, { email: ADMIN, password: PW });
  const id = await lastApplication();
  assert.equal((await c('PATCH', `${A}/applications/${id}`, { status: 'inconnu' })).status, 400);
  assert.equal((await c('PATCH', `${A}/applications/${id}`, { status: 'en_etude' })).body.status, 'en_etude');
  assert.equal((await c('POST', `${A}/applications/${id}/notes`, { note: 'Dossier complet' })).status, 201);
  const detail = await c('GET', `${A}/applications/${id}`);
  assert.equal(detail.body.notes.length, 1);

  const log = await c('GET', `${A}/audit?limit=20`);
  assert.equal(log.status, 200);
  assert.equal(log.body.rows.some((l) => l.entity === 'applications' && l.action === 'modifier'), true);
});

test('deconnexion invalide la session', async () => {
  const c = client();
  await c('POST', `${A}/auth/login`, { email: EDIT, password: PW });
  await c('POST', `${A}/auth/logout`, {});
  assert.equal((await c('GET', `${A}/auth/me`)).status, 401);
});

test('images : envoi converti en WebP reduit, service statique, suppression', async () => {
  const c = client();
  await c('POST', `${A}/auth/login`, { email: EDIT, password: PW });
  const png = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#336699' } }).png().toBuffer();
  const up = await fetch(`${base}${A}/media?name=Photo%20d%27%C3%A9t%C3%A9.png&alt=Essai`, {
    method: 'POST', headers: { 'Content-Type': 'image/png', Cookie: (await (async () => { const r = await fetch(`${base}${A}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: EDIT, password: PW }) }); return r.headers.get('set-cookie').split(';')[0]; })()) },
    body: png,
  });
  assert.equal(up.status, 201);
  const m = await up.json();
  assert.match(m.path, /^assets\/uploads\/\d{4}\/photo-d-ete-[0-9a-f]{6}\.webp$/);
  assert.equal(m.width, 1600);
  assert.equal((await fetch(`${base}/${m.path}`)).status, 200);

  const bad = await fetch(`${base}${A}/media`, { method: 'POST', headers: { 'Content-Type': 'text/plain', Cookie: (await (async () => { const r = await fetch(`${base}${A}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: EDIT, password: PW }) }); return r.headers.get('set-cookie').split(';')[0]; })()) }, body: 'pas une image' });
  assert.equal(bad.status, 415);

  assert.equal((await c('DELETE', `${A}/media/${m.id}`)).status, 204);
  assert.equal(fs.existsSync(path.join(__dirname, '..', m.path)), false);
});

test('console : page servie avec une politique CSP stricte', async () => {
  const res = await fetch(`${base}/admin/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
});

test('dates : renvoyees telles quelles, sans decalage de fuseau', async () => {
  const c = client();
  await c('POST', `${A}/auth/login`, { email: EDIT, password: PW });
  const ev = (await c('GET', `${A}/events`)).body.find((e) => e.id === 1);
  assert.equal(ev.event_date, '2025-07-15');
  const made = await c('POST', `${A}/agenda`, { starts_at: '2030-01-05T09:30', title: 'Test agenda' });
  assert.equal(made.status, 201);
  assert.equal(made.body.starts_at, '2030-01-05 09:30:00');
  assert.equal((await c('POST', `${A}/agenda`, { starts_at: 'demain', title: 'x' })).status, 400);
  assert.equal((await c('DELETE', `${A}/agenda/${made.body.id}`)).status, 204);
});

test('agenda : brouillon, programmation et mise en ligne de l’agenda seul', async () => {
  app.locals.resetRateLimits();
  const agenda = require('./agenda');
  const c = client();
  await c('POST', `${A}/auth/login`, { email: EDIT, password: PW });
  const home = async () => (await fetch(`${base}/`)).text();
  const ids = [];
  const maxBefore = (await db.query('SELECT coalesce(max(id), 0) AS m FROM publications')).rows[0].m;
  const add = async (data) => {
    const r = await c('POST', `${A}/agenda`, { starts_at: '2031-03-04T10:00', ...data });
    if (r.body?.id) ids.push(r.body.id);
    return r;
  };
  try {
    assert.equal((await c('POST', `${A}/publish`, { note: 'avant agenda' })).status, 201 );
    const history = (await c('GET', `${A}/publish/history`)).body.length;

    // une autre modification en attente : elle ne doit PAS partir avec l'agenda
    await db.query("INSERT INTO programmes (slug, position, title, body) VALUES ('test-prive', 99, 'Programme-pas-encore-publie', 'x')");

    const draft = await add({ title: 'Reunion-brouillon', published: false });
    assert.equal(draft.status, 201);
    assert.equal(draft.body.online, undefined);

    const now = await add({ title: 'Meeting-immediat', location: 'Stade-des-Martyrs', published: true });
    assert.equal(now.body.online, 'ok');
    let page = await home();
    assert.match(page, /Meeting-immediat/);
    assert.match(page, /Stade-des-Martyrs/);
    assert.doesNotMatch(page, /Reunion-brouillon|Programme-pas-encore-publie/);
    assert.equal((await c('GET', `${A}/publish/history`)).body.length, history);    // pas de version en plus
    assert.equal((await db.query("SELECT to_regclass('pg_temp.agenda') AS t")).rows[0].t, null);

    // programmation : refusee dans le passe, invisible avant l'heure, en ligne ensuite
    assert.equal((await add({ title: 'x', publish_at: '2000-01-01T08:00' })).status, 400);
    const later = await add({ title: 'Assemblee-programmee', publish_at: '2031-01-01T08:00' });
    assert.equal(later.body.published, false);
    assert.equal(await agenda.tick(), 0);
    assert.doesNotMatch(await home(), /Assemblee-programmee/);
    await db.query("UPDATE agenda SET publish_at = '2000-01-01 08:00' WHERE id = $1", [later.body.id]);    // l'heure arrive
    assert.equal(await agenda.tick(), 1);
    assert.match(await home(), /Assemblee-programmee/);

    // un evenement passe ne reste pas sur le site
    const old = await add({ title: 'Evenement-ancien', starts_at: '2001-01-01T10:00', published: true });
    assert.equal(old.status, 201);
    assert.doesNotMatch(await home(), /Evenement-ancien/);

    // repasser en brouillon le retire
    assert.equal((await c('PATCH', `${A}/agenda/${now.body.id}`, { published: false })).body.online, 'ok');
    assert.doesNotMatch(await home(), /Meeting-immediat/);

    // sans le droit de publier : brouillon seulement
    await db.query("UPDATE roles SET permissions = ARRAY['contenu.lire','contenu.ecrire'] WHERE code = 'test-contenu'");
    assert.equal((await add({ title: 'y', published: true })).status, 403);
    assert.equal((await add({ title: 'y', publish_at: '2031-01-01T08:00' })).status, 403);
    assert.equal((await add({ title: 'Brouillon-sans-droit' })).body.published, false);
    assert.equal((await c('DELETE', `${A}/agenda/${later.body.id}`)).status, 403);
  } finally {
    await db.query("UPDATE roles SET permissions = ARRAY['contenu.lire','contenu.ecrire','medias.ecrire','publier'] WHERE code = 'test-contenu'");
    await db.query('DELETE FROM agenda WHERE id = ANY($1)', [ids]);
    await db.query("DELETE FROM programmes WHERE slug = 'test-prive'");
    await db.query('DELETE FROM publications WHERE id > $1', [maxBefore]);
  }
});

test('formulaire public : CORS pour le site autorise seulement, champ piege ignore', async () => {
  const site = 'http://localhost:8080';
  const ok = await fetch(`${base}/api/v1/public/adhesion`, { method: 'OPTIONS', headers: { Origin: site, 'Access-Control-Request-Method': 'POST' } });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('access-control-allow-origin'), site);
  const evil = await fetch(`${base}/api/v1/public/adhesion`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);

  const before = (await db.query('SELECT count(*)::int AS n FROM applications')).rows[0].n;
  const bot = await fetch(`${base}/api/v1/public/adhesion`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nom: 'Bot', prenom: 'Bot', telephone: '1', email: 'candidat@test.local', consent: true, site: 'http://spam' }) });
  assert.equal(bot.status, 201);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM applications')).rows[0].n, before);
});

test('publication : version, site en ligne, aperçu, retour arriere (sans laisser de trace)', async () => {
  const liveBefore = (await db.query('SELECT id FROM publications WHERE live')).rows[0]?.id ?? null;
  const maxBefore = (await db.query('SELECT coalesce(max(id), 0) AS m FROM publications')).rows[0].m;
  app.locals.resetRateLimits();
  const marker = 'Programme-test-publication';
  try {
    const c = client();
    assert.equal((await c('POST', `${A}/publish`, {})).status, 401);
    await c('POST', `${A}/auth/login`, { email: EDIT, password: PW });

    // un contenu visible sur l'accueil (cartes des programmes)
    const prog = await c('POST', `${A}/programmes`, { slug: 'test-pub', title: marker, summary: 'Test', body: 'Texte' });
    assert.equal(prog.status, 201);
    assert.equal((await c('GET', `${A}/publish/status`)).body.upToDate, false);

    // apercu : connexion requise, montre la modification avant publication
    assert.equal((await fetch(`${base}/apercu/`)).status, 401);
    const cookie = (await (await fetch(`${base}${A}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: EDIT, password: PW }) })).headers.get('set-cookie')).split(';')[0];
    const preview = await fetch(`${base}/apercu/`, { headers: { Cookie: cookie } });
    assert.equal(preview.status, 200);
    assert.match(await preview.text(), new RegExp(marker));

    const first = await c('POST', `${A}/publish`, { note: 'test 1' });
    assert.equal(first.status, 201);
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.match(await home.text(), new RegExp(marker));
    assert.equal((await fetch(`${base}/css/base.css`)).status, 200);
    assert.equal((await fetch(`${base}/pages/membres.html`)).status, 200);
    assert.equal((await c('GET', `${A}/publish/status`)).body.upToDate, true);
    assert.equal((await c('POST', `${A}/publish`, {})).body.unchanged, true);

    // on retire le contenu, on republie : le site ne l'affiche plus
    assert.equal((await c('DELETE', `${A}/programmes/${prog.body.id}`)).status, 204);
    assert.equal((await c('GET', `${A}/publish/status`)).body.upToDate, false);
    const second = await c('POST', `${A}/publish`, { note: 'test 2' });
    assert.equal(second.status, 201);
    assert.doesNotMatch(await (await fetch(`${base}/`)).text(), new RegExp(marker));

    // retour a la premiere version
    assert.equal((await c('POST', `${A}/publish/${first.body.id}/restore`)).status, 200);
    assert.match(await (await fetch(`${base}/`)).text(), new RegExp(marker));
    const hist = (await c('GET', `${A}/publish/history`)).body;
    assert.equal(hist.find((v) => v.id === first.body.id).live, true);
    assert.equal((await c('POST', `${A}/publish/999999/restore`)).status, 404);
  } finally {
    await db.query("DELETE FROM programmes WHERE slug = 'test-pub'");
    const mine = (await db.query('SELECT id FROM publications WHERE id > $1', [maxBefore])).rows;
    await db.query('DELETE FROM publications WHERE id > $1', [maxBefore]);
    for (const r of mine) fs.rmSync(path.join(process.env.PUBLISH_DIR, `v${r.id}`), { recursive: true, force: true });
    if (liveBefore) await db.query('UPDATE publications SET live = true WHERE id = $1', [liveBefore]);
  }
});

test('ajouts depuis la console : identifiant automatique, visibles sur le site (sans toucher aux donnees)', async () => {
  const client2 = await db.connect();
  try {
    await client2.query('BEGIN');                       // tout est annule a la fin
    await client2.query("INSERT INTO programmes (slug, position, title, body) VALUES ('test-zz', 99, 'Programme ajoute', 'x')");
    const cat = (await client2.query("INSERT INTO member_categories (position, title) VALUES (99, 'Groupe ajoute') RETURNING id")).rows[0].id;
    const media = (await client2.query("INSERT INTO media (path, kind) VALUES ('assets/uploads/test/bandeau.webp', 'image') RETURNING id")).rows[0].id;
    await client2.query("INSERT INTO slides (position, title, image_id) VALUES (99, 'Photo ajoutee', $1)", [media]);
    let out = await generate(client2);
    assert.match(out.get('pages/programmes.html'), /Programme ajoute/);
    assert.match(out.get('pages/membres.html'), new RegExp(`data-team="categorie-${cat}"`));
    assert.match(out.get('index.html'), /class="slide-bg" src="assets\/uploads\/test\/bandeau\.webp"/);

    await client2.query("UPDATE programmes SET published = false WHERE slug = 'test-zz'");
    await client2.query('UPDATE events SET published = false');
    out = await generate(client2);                      // aucun evenement : pas d'erreur
    assert.doesNotMatch(out.get('pages/programmes.html'), /Programme ajoute/);
    assert.match(out.get('index.html'), /bientôt disponibles/);
  } finally {
    await client2.query('ROLLBACK');
    client2.release();
  }
});

test('programme sans identifiant saisi, et code actif refuse a un editeur', async () => {
  app.locals.resetRateLimits();
  const c = client();
  await c('POST', `${A}/auth/login`, { email: EDIT, password: PW });
  const a = await c('POST', `${A}/programmes`, { title: 'Santé pour tous (test auto)' });
  const b = await c('POST', `${A}/programmes`, { title: 'Santé pour tous (test auto)' });
  try {
    assert.equal(a.body.slug, 'sante-pour-tous-test-auto');
    assert.equal(b.body.slug, 'sante-pour-tous-test-auto-2');
  } finally {
    await db.query("DELETE FROM programmes WHERE slug LIKE 'sante-pour-tous-test-auto%'");
  }
  const block = (await c('GET', `${A}/content/accueil/vision`)).body.body;
  for (const bad of ['<script>alert(1)</script>', '<img src=x onerror="alert(1)">', '<a href="javascript:alert(1)">x</a>']) {
    assert.equal((await c('PUT', `${A}/content/accueil/vision`, { body: block + bad })).status, 400, bad);
  }
  assert.equal((await c('GET', `${A}/content/accueil/vision`)).body.body, block);
});

test('mot de passe oublie : lien par e-mail, usage unique, expiration, sans reveler les comptes', async () => {
  app.locals.resetRateLimits();
  const mail = require('./mail');
  const saved = { smtp: process.env.SMTP_URL, env: process.env.NODE_ENV };
  delete process.env.SMTP_URL;
  delete process.env.NODE_ENV;
  const mails = (to) => (fs.existsSync(mail.OUTBOX) ? fs.readdirSync(mail.OUTBOX).filter((f) => f.endsWith(`-${to}.txt`)).sort() : []);
  const tokenFrom = (to) => fs.readFileSync(path.join(mail.OUTBOX, mails(to).pop()), 'utf8').match(/reinitialiser\/([a-f0-9]{64})/)[1];
  try {
    const c = client();
    const unknown = await c('POST', `${A}/auth/forgot`, { email: 'inconnu@test.local' });
    const known = await c('POST', `${A}/auth/forgot`, { email: EDIT });
    assert.equal(unknown.status, 200);
    assert.deepEqual(unknown.body, known.body);
    assert.equal(mails('inconnu@test.local').length, 0);
    assert.equal(mails(EDIT).length, 1);
    const token = tokenFrom(EDIT);

    const session = client();
    assert.equal((await session('POST', `${A}/auth/login`, { email: EDIT, password: PW })).status, 200);
    assert.equal((await c('POST', `${A}/auth/reset`, { token, password: 'court' })).status, 400);
    assert.equal((await c('POST', `${A}/auth/reset`, { token: 'f'.repeat(64), password: 'nouveau-mot-de-passe' })).status, 400);
    assert.equal((await c('POST', `${A}/auth/reset`, { token, password: 'nouveau-mot-de-passe' })).status, 200);
    assert.equal((await c('POST', `${A}/auth/reset`, { token, password: 'encore-un-autre-mdp' })).status, 400);   // usage unique
    assert.equal((await session('GET', `${A}/auth/me`)).status, 401);                                            // deconnecte partout
    assert.equal((await client()('POST', `${A}/auth/login`, { email: EDIT, password: 'nouveau-mot-de-passe' })).status, 200);

    app.locals.resetRateLimits();
    await c('POST', `${A}/auth/forgot`, { email: EDIT });
    const late = tokenFrom(EDIT);
    await db.query("UPDATE password_resets SET expires_at = now() - interval '1 minute' WHERE used_at IS NULL");
    assert.equal((await c('POST', `${A}/auth/reset`, { token: late, password: 'nouveau-mot-de-passe' })).status, 400);
  } finally {
    for (const f of [...mails(EDIT), ...mails('inconnu@test.local')]) fs.rmSync(path.join(mail.OUTBOX, f), { force: true });
    await db.query('UPDATE users SET password_hash = $2 WHERE email = $1', [EDIT, auth.hashPassword(PW)]);
    if (saved.smtp !== undefined) process.env.SMTP_URL = saved.smtp;
    if (saved.env !== undefined) process.env.NODE_ENV = saved.env;
  }
});

test('RBAC : invitation, mode Admin (mot de passe, expiration, retour), protections et permissions', async () => {
  app.locals.resetRateLimits();
  const admin = client();
  await admin('POST', `${A}/auth/login`, { email: ADMIN, password: PW });
  const meAdmin = (await admin('GET', `${A}/auth/me`)).body;

  // invitation : la personne choisit son mot de passe par le lien
  const email = `t-rbac-${Date.now()}@test.local`;
  const made = await admin('POST', `${A}/users`, { full_name: 'Test Rbac', email, role: 'gestionnaire', can_elevate: true });
  assert.equal(made.status, 201);
  const token = made.body.link.match(/reinitialiser\/([a-f0-9]{64})/)[1];
  assert.equal((await client()('POST', `${A}/auth/reset`, { token, password: 'secret-de-test-123' })).status, 200);

  const u = client();
  await u('POST', `${A}/auth/login`, { email, password: 'secret-de-test-123' });
  let me = (await u('GET', `${A}/auth/me`)).body;
  assert.equal(me.role, 'gestionnaire');
  assert.equal(me.elevated, false);
  assert.equal((await u('GET', `${A}/users`)).status, 403);
  assert.equal((await u('GET', `${A}/applications`)).status, 200);
  assert.equal((await u('PUT', `${A}/settings`, { 'site.api_url': 'https://evil.example' })).status, 403);
  assert.equal((await u('POST', `${A}/auth/elevate`, { password: 'faux' })).status, 400);
  assert.equal((await u('POST', `${A}/auth/elevate`, { password: 'secret-de-test-123' })).status, 200);
  assert.equal((await u('GET', `${A}/users`)).status, 200);
  await db.query("UPDATE sessions SET elevated_until = now() - interval '1 second' WHERE user_id = $1", [made.body.id]);
  assert.equal((await u('GET', `${A}/users`)).status, 403);                       // expire
  await u('POST', `${A}/auth/elevate`, { password: 'secret-de-test-123' });
  await u('POST', `${A}/auth/drop`, {});
  assert.equal((await u('GET', `${A}/users`)).status, 403);                       // retour volontaire

  // le compte limite ne peut pas s'elever
  const e = client();
  await e('POST', `${A}/auth/login`, { email: EDIT, password: PW });
  assert.equal((await e('POST', `${A}/auth/elevate`, { password: PW })).status, 403);

  // personne ne modifie ses propres droits
  assert.equal((await admin('PATCH', `${A}/users/${meAdmin.id}`, { role: 'gestionnaire' })).status, 400);
  assert.equal((await admin('PATCH', `${A}/users/${meAdmin.id}`, { active: false })).status, 400);

  // retirer le droit d'elevation coupe le mode Admin
  await u('POST', `${A}/auth/elevate`, { password: 'secret-de-test-123' });
  assert.equal((await admin('PATCH', `${A}/users/${made.body.id}`, { can_elevate: false })).status, 200);
  assert.equal((await u('GET', `${A}/users`)).status, 403);

  // roles : creation, dependances, prise d'effet immediate, suppression protegee
  const role = await admin('POST', `${A}/roles`, { label: 'Role de test', permissions: ['adhesions.ecrire', '*'] });
  assert.equal(role.status, 201);
  const saved = (await admin('GET', `${A}/roles`)).body.find((r) => r.id === role.body.id);
  assert.deepEqual(saved.permissions, ['adhesions.lire', 'adhesions.ecrire']);      // « * » refuse, lecture ajoutee
  await admin('PATCH', `${A}/users/${made.body.id}`, { role: 'role-de-test' });
  assert.equal((await u('GET', `${A}/programmes`)).status, 403);
  assert.equal((await admin('DELETE', `${A}/roles/${role.body.id}`)).status, 400);  // encore utilise
  await admin('PATCH', `${A}/users/${made.body.id}`, { role: 'gestionnaire' });
  assert.equal((await admin('DELETE', `${A}/roles/${role.body.id}`)).status, 204);
  const adminRole = (await admin('GET', `${A}/roles`)).body.find((r) => r.code === 'admin');
  assert.equal((await admin('PATCH', `${A}/roles/${adminRole.id}`, { permissions: [] })).status, 400);

  // profil : mot de passe actuel exige, autres sessions fermees
  const other = client();
  await other('POST', `${A}/auth/login`, { email, password: 'secret-de-test-123' });
  assert.equal((await u('PATCH', `${A}/profile`, { full_name: 'Nouveau Nom', email: `t-rbac-autre-${Date.now()}@test.local` })).status, 400);
  assert.equal((await u('PATCH', `${A}/profile`, { full_name: 'Nouveau Nom', email })).status, 200);
  assert.equal((await u('POST', `${A}/profile/password`, { current: 'faux', password: 'autre-secret-456' })).status, 400);
  assert.equal((await u('POST', `${A}/profile/password`, { current: 'secret-de-test-123', password: 'autre-secret-456' })).status, 200);
  assert.equal((await other('GET', `${A}/auth/me`)).status, 401);
  assert.equal((await u('GET', `${A}/auth/me`)).status, 200);

  const mail = require('./mail');
  if (fs.existsSync(mail.OUTBOX)) for (const f of fs.readdirSync(mail.OUTBOX).filter((x) => x.includes('t-rbac-'))) fs.rmSync(path.join(mail.OUTBOX, f));
});

test('systeme : reserve a l’administrateur, sauvegarde lisible, filtres, configuration sans secret', async () => {
  app.locals.resetRateLimits();
  const backup = require('./backup');
  const e = client();
  await e('POST', `${A}/auth/login`, { email: EDIT, password: PW });
  for (const u of ['/system/backups', '/system/config', '/audit', '/audit/options']) assert.equal((await e('GET', A + u)).status, 403, u);

  const cookie = (await fetch(`${base}${A}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: ADMIN, password: PW }) })).headers.get('set-cookie').split(';')[0];
  const get = (u) => fetch(base + A + u, { headers: { Cookie: cookie } });
  const c = client();
  await c('POST', `${A}/auth/login`, { email: ADMIN, password: PW });

  const made = await c('POST', `${A}/system/backups`, {});
  assert.equal(made.status, 201);
  assert.match(made.body.name, /^pnrd-\d{4}-\d{2}-\d{2}_\d{6}-manuel\.tar\.gz$/);
  assert.ok(made.body.size > 5000);
  const download = await get(`/system/backups/${made.body.name}`);
  assert.equal(download.status, 200);
  assert.equal(Buffer.from(await download.arrayBuffer()).subarray(0, 2).toString('hex'), '1f8b');   // archive gzip
  for (const bad of ['..%2F..%2F.env', 'pnrd-2000-01-01_000000-auto.tar.gz', '.env']) assert.equal((await get(`/system/backups/${bad}`)).status, 404, bad);

  // retention : les plus anciennes disparaissent
  const dayAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  for (let i = 1; i <= 20; i += 1) fs.writeFileSync(path.join(process.env.BACKUP_DIR, `pnrd-${dayAgo(i)}_000000-auto.tar.gz`), 'x');
  fs.writeFileSync(path.join(process.env.BACKUP_DIR, `pnrd-${dayAgo(120)}_000000-manuel.tar.gz`), 'x');     // trop ancienne
  backup.purge();
  assert.equal(backup.list().filter((b) => b.kind === 'auto').length, 14);
  assert.equal(backup.list().filter((b) => b.kind === 'manuel').length, 1);

  const all = (await c('GET', `${A}/audit?limit=5`)).body;
  assert.ok(all.total > 5);
  assert.equal(all.rows.length, 5);
  const only = (await c('GET', `${A}/audit?action=sauvegarder`)).body;
  assert.ok(only.total >= 1 && only.rows.every((r) => r.action === 'sauvegarder'));
  assert.equal((await c('GET', `${A}/audit?from=2000-01-01&to=2000-01-02`)).body.total, 0);

  process.env.SMTP_URL = 'smtps://secret-user:secret-pass@localhost:1';
  const config = JSON.stringify((await c('GET', `${A}/system/config`)).body);
  delete process.env.SMTP_URL;
  assert.doesNotMatch(config, /secret-pass|secret-user|SMTP_URL|postgres:\/\//);
  assert.equal((await c('POST', `${A}/system/test-email`, { to: 'a@b.co, c@d.co' })).status, 400);
  const sent = await c('POST', `${A}/system/test-email`, { to: 't-systeme@test.local' });
  assert.equal(sent.body.test, true);
  const mail = require('./mail');
  for (const f of fs.readdirSync(mail.OUTBOX).filter((x) => x.includes('t-systeme'))) fs.rmSync(path.join(mail.OUTBOX, f));
  fs.rmSync(process.env.BACKUP_DIR, { recursive: true, force: true });
});

test('retour en arriere : le contenu et les photos supprimes reviennent, les comptes et adhesions ne bougent pas', async () => {
  app.locals.resetRateLimits();
  assert.match(process.env.DATABASE_URL, /pnrd_test$/);
  const c = client();
  await c('POST', `${A}/auth/login`, { email: ADMIN, password: PW });
  const cookie = (await fetch(`${base}${A}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: ADMIN, password: PW }) })).headers.get('set-cookie').split(';')[0];
  const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#123456' } }).png().toBuffer();
  const photo = await (await fetch(`${base}${A}/media?name=retour`, { method: 'POST', headers: { 'Content-Type': 'image/png', Cookie: cookie }, body: png })).json();
  const category = (await c('GET', `${A}/member-categories`)).body[0].id;
  const member = (await c('POST', `${A}/members`, { category_id: category, full_name: 'Personne A Retrouver', photo_id: photo.id })).body;

  const v1 = await c('POST', `${A}/publish`, { note: 'avec la personne' });
  assert.equal(v1.status, 201);
  const counts = async () => (await db.query('SELECT (SELECT count(*) FROM users)::int u, (SELECT count(*) FROM applications)::int a')).rows[0];
  const before = await counts();

  // erreur : la personne et sa photo sont supprimees, puis on publie
  await c('DELETE', `${A}/members/${member.id}`);
  await c('DELETE', `${A}/media/${photo.id}`);
  assert.equal(fs.existsSync(path.join(__dirname, '..', photo.path)), false);
  await c('PUT', `${A}/settings`, { 'site.api_url': 'https://technique.example' });
  assert.equal((await c('POST', `${A}/publish`, {})).status, 201);

  // site seulement : la console ne change pas
  assert.equal((await c('POST', `${A}/publish/${v1.body.id}/restore`, { scope: 'site' })).status, 200);
  assert.equal((await c('GET', `${A}/members/${member.id}`)).status, 404);

  // site et console
  const all = await c('POST', `${A}/publish/${v1.body.id}/restore`, { scope: 'tout' });
  assert.equal(all.status, 200);
  assert.equal(all.body.missing, 0);
  const back = (await c('GET', `${A}/members/${member.id}`)).body;
  assert.equal(back.full_name, 'Personne A Retrouver');
  assert.equal(back.photo_id, photo.id);
  assert.equal(fs.existsSync(path.join(__dirname, '..', photo.path)), true);
  assert.equal((await c('GET', `${A}/settings`)).body['site.api_url'], 'https://technique.example');   // reglage technique conserve
  assert.deepEqual(await counts(), before);
  const added = (await c('POST', `${A}/members`, { category_id: category, full_name: 'Apres restauration' }));
  assert.equal(added.status, 201);                                     // les numeros continuent sans collision

  // changer d'avis : la copie faite avant le retour en arriere
  const copy = (await c('GET', `${A}/publish/history`)).body.find((v) => v.kind === 'copie');
  assert.ok(copy.has_content);
  assert.equal((await c('POST', `${A}/publish/${copy.id}/restore`, { scope: 'site' })).status, 400);
  assert.equal((await c('POST', `${A}/publish/${copy.id}/restore`, { scope: 'tout' })).status, 200);
  assert.equal((await c('GET', `${A}/members/${member.id}`)).status, 404);

  fs.rmSync(path.join(__dirname, '..', photo.path), { force: true });
});

test('adhesions : le site publie envoie ici, signalement apres 12 mois, effacement reserve a l’administrateur', async () => {
  app.locals.resetRateLimits();
  const preview = await generate(db, { selfHosted: true });
  assert.match(preview.get('pages/adhesion.html'), /data-api="\/api\/v1\/public\/adhesion"|data-api="https:[^"]+\/api\/v1\/public\/adhesion"/);
  assert.doesNotMatch(preview.get('pages/adhesion.html'), /emailjs/);

  const sent = await client()('POST', '/api/v1/public/adhesion', { nom: 'Efface', prenom: 'Moi', telephone: '+243', email: 'candidat@test.local', consent: true });
  assert.equal(sent.status, 201);
  const id = await lastApplication();
  const admin = client();
  await admin('POST', `${A}/auth/login`, { email: ADMIN, password: PW });
  await admin('PATCH', `${A}/applications/${id}`, { status: 'declinee' });
  const find = async () => (await admin('GET', `${A}/applications`)).body.find((a) => a.id === id);
  assert.equal((await find()).expired, false);
  await db.query("UPDATE applications SET status_changed_at = now() - interval '13 months' WHERE id = $1", [id]);
  assert.equal((await find()).expired, true);
  await admin('POST', `${A}/applications/${id}/notes`, { note: 'une note' });
  await admin('PATCH', `${A}/applications/${id}`, { status: 'declinee' });          // meme etape : la date ne repart pas
  assert.equal((await find()).expired, true);
  assert.ok((await admin('GET', `${A}/dashboard`)).body.expiredApplications >= 1);

  await db.query(`UPDATE users SET role_id = (SELECT id FROM roles WHERE code = 'gestionnaire') WHERE email = $1`, [EDIT]);
  const manager = client();
  await manager('POST', `${A}/auth/login`, { email: EDIT, password: PW });
  assert.equal((await manager('DELETE', `${A}/applications/${id}`)).status, 403);
  await db.query("UPDATE users SET role_id = (SELECT id FROM roles WHERE code = 'test-contenu') WHERE email = $1", [EDIT]);

  assert.equal((await admin('DELETE', `${A}/applications/${id}`)).status, 204);
  assert.equal((await admin('GET', `${A}/applications/${id}`)).status, 404);
  assert.equal((await db.query('SELECT count(*)::int n FROM application_notes WHERE application_id = $1', [id])).rows[0].n, 0);
  const log = (await admin('GET', `${A}/audit?action=supprimer&limit=5`)).body.rows.find((r) => r.entity === 'applications');
  assert.doesNotMatch(JSON.stringify(log), /Efface|candidat@test/);
});

test('e-mails d’adhesion : confirmation, alerte sans donnee personnelle, anti-abus, panne sans perte', async () => {
  app.locals.resetRateLimits();
  const mail = require('./mail');
  const read = (to) => (fs.existsSync(mail.OUTBOX) ? fs.readdirSync(mail.OUTBOX).filter((f) => f.endsWith(`-${to}.txt`)).sort().map((f) => fs.readFileSync(path.join(mail.OUTBOX, f), 'utf8')) : []);
  const send = async (email, prenom) => {
    const r = await client()('POST', '/api/v1/public/adhesion', { nom: 'Ilunga', prenom, telephone: '+243811111111', email, consent: true });
    await app.locals.lastNotification;
    return r;
  };
  const admin = client();
  await admin('POST', `${A}/auth/login`, { email: ADMIN, password: PW });
  assert.equal((await admin('PUT', `${A}/settings`, { 'adhesion.alertes': 'pas-une-adresse' })).status, 400);
  assert.equal((await admin('PUT', `${A}/settings`, { 'adhesion.alertes': 'alerte@test.local', 'adhesion.texte': 'Salut {prenom}, bien reçu.' })).status, 200);
  const editor = client();
  await editor('POST', `${A}/auth/login`, { email: EDIT, password: PW });
  assert.equal((await editor('PUT', `${A}/settings`, { 'adhesion.alertes': 'intrus@test.local' })).status, 403);

  const stamp = Date.now();
  const one = `nouveau-${stamp}@test.local`;
  const alertsBefore = read('alerte@test.local').length;
  assert.equal((await send(one, 'Grâce')).status, 201);
  assert.equal(read(one).length, 1);
  assert.match(read(one)[0], /Salut Grâce, bien reçu\./);
  const alert = read('alerte@test.local').at(-1);
  assert.equal(read('alerte@test.local').length, alertsBefore + 1);
  assert.match(alert, /admin\/#\/applications\/\d+/);
  assert.doesNotMatch(alert, /Ilunga|Grâce|243811111111|nouveau-/);

  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await send(one, 'Grâce')).status, 201);                     // meme adresse le meme jour
  assert.equal(read(one).length, 1);

  const spam = `cible-${stamp}@test.local`;
  await send(spam, 'Gagnez de l’argent sur http://arnaque.example');
  assert.match(read(spam)[0], /Salut, bien reçu\./);
  assert.doesNotMatch(read(spam)[0], /arnaque/);

  process.env.SMTP_URL = 'smtp://127.0.0.1:1';                              // serveur d'e-mail injoignable
  const down = await send(`panne-${stamp}@test.local`, 'Paul');
  delete process.env.SMTP_URL;
  assert.equal(down.status, 201);
  assert.equal((await admin('GET', `${A}/applications/${await lastApplication()}`)).status, 200);
  await db.query("DELETE FROM applications WHERE email LIKE '%@test.local'");
});

test('securite : saisies piegees refusees ou neutralisees, limites non contournables, en-tetes', async () => {
  app.locals.resetRateLimits();
  const editor = client();
  await db.query(`UPDATE users SET role_id = (SELECT id FROM roles WHERE code = 'test-contenu') WHERE email = $1`, [EDIT]);
  await editor('POST', `${A}/auth/login`, { email: EDIT, password: PW });

  // textes : aucune balise nouvelle ou modifiee, meme deguisee
  const block = (await editor('GET', `${A}/content/accueil/a-propos`)).body.body;
  const img = block.match(/<img[^>]*>/)[0];
  for (const bad of [
    block + '<iframe srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;"></iframe>',
    block + '<a href="&#106;avascript:alert(1)">x</a>',
    block + '<img src=x onerror=alert(1)',
    block.replace('<h2', '<h2 onmouseover="x()"'),
    block.replace(img, img.replace(/src="[^"]*"/, 'src="javascript:alert(1)"')),
    block.replace(img, img.replace(/src="[^"]*"/, 'src="assets/../server/index.js"')),
    block.replace(img, img.replace('<img', '<img onload="x()"')),
  ]) assert.equal((await editor('PUT', `${A}/content/accueil/a-propos`, { body: bad })).status, 400, bad.slice(-80));
  const allowed = block.replace(img, img.replace(/src="[^"]*"/, 'src="assets/uploads/2026/photo.webp"').replace(/alt="[^"]*"/, 'alt="Nouvelle &quot;photo&quot;"'));
  assert.equal((await editor('PUT', `${A}/content/accueil/a-propos`, { body: allowed })).status, 200);
  assert.equal((await editor('PUT', `${A}/content/accueil/a-propos`, { body: block })).status, 200);

  // liens et reglages
  assert.equal((await editor('POST', `${A}/partners`, { name: 'x', url: 'javascript:alert(1)' })).status, 400);
  for (const bad of [{ 'social.facebook': 'javascript:alert(1)' }, { 'contact.telephone': '<img src=x>' }, { 'stats.1.nombre': '<script>' }]) {
    assert.equal((await editor('PUT', `${A}/settings`, bad)).status, 400, JSON.stringify(bad));
  }
  // meme une valeur deja presente en base ne produit pas de code sur le site
  const c2 = await db.connect();
  try {
    await c2.query('BEGIN');
    await c2.query("UPDATE settings SET value = '<img src=x onerror=a()>' WHERE key IN ('contact.telephone', 'stats.1.nombre')");
    await c2.query("UPDATE settings SET value = 'javascript:a()' WHERE key = 'social.facebook'");
    await c2.query("UPDATE partners SET url = 'javascript:a()'");
    const out = await generate(c2);
    for (const [file, html] of out) assert.doesNotMatch(html, /<img src=x onerror|href="javascript:/, file);
  } finally { await c2.query('ROLLBACK'); c2.release(); }

  // la limite de connexion ne se contourne ni par l'ecriture de l'adresse ni par un en-tete falsifie
  app.locals.resetRateLimits();
  const urls = [`${A}/auth/login`, `${A}/auth/Login`, `${A}/auth/login/`, `${A}/AUTH/LOGIN`];
  let status = 0;
  for (let i = 0; i < 12; i += 1) status = (await client()('POST', urls[i % 4], { email: 'x@test.local', password: 'faux' }, { 'X-Forwarded-For': `10.0.0.${i}` })).status;
  assert.equal(status, 429);
  app.locals.resetRateLimits();

  const sent = await client()('POST', '/api/v1/public/adhesion', { nom: 'A', prenom: 'B', telephone: '1', email: 'candidat@test.local', consent: true });
  assert.equal(sent.body.id, undefined);
  assert.equal((await fetch(`${base}/api/v1/health`)).headers.get('x-frame-options'), 'DENY');
});

// Lit un ZIP en memoire (les classeurs .xlsx) : nom -> contenu
function unzip(buf) {
  const zlib = require('zlib');
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const files = new Map();
  for (let i = 0; i < count; i += 1) {
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const csize = buf.readUInt32LE(p + 20);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    files.set(name, zlib.inflateRawSync(buf.subarray(start, start + csize)));
    p += 46 + nlen + xlen + clen;
  }
  return files;
}

test('exports Excel : classeurs complets, droits respectes, rien de sensible, trace dans l’historique', async () => {
  app.locals.resetRateLimits();
  const login = async (email) => {
    const res = await fetch(`${base}${A}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
    return res.headers.get('set-cookie').split(';')[0];
  };
  const adminCookie = await login(ADMIN);
  const editCookie = await login(EDIT);
  const fetchExport = (name, cookie) => fetch(`${base}${A}/export/${name}`, { headers: cookie ? { Cookie: cookie } : {} });
  const FILES = { rapport: 'rapport-activite', adhesions: 'adhesions', messages: 'messages', agenda: 'agenda', equipe: 'equipe', programmes: 'programmes', partenaires: 'partenaires', slides: 'slides', evenements: 'evenements-passes', photos: 'photos', comptes: 'comptes', historique: 'historique', sauvegardes: 'sauvegardes' };

  assert.equal((await fetchExport('adhesions')).status, 401, 'sans connexion');
  assert.equal((await fetchExport('nimporte-quoi', adminCookie)).status, 404);
  assert.equal((await fetchExport('__proto__', adminCookie)).status, 404);

  // des donnees « secretes » qui ne doivent jamais sortir, et des écritures différentes d'une même ville
  await db.query(`INSERT INTO applications (nom, prenom, telephone, email, piece, adresse, ville, sexe, profession, consent_at)
                  VALUES ('Zorglub', 'Test', '+243000000001', 'zorglub@exemple.invalid', 'PIECE-SECRETE-123', 'ADRESSE-SECRETE-9', 'Kinshasa', 'Homme', 'Test', now()),
                         ('Zorglub2', 'Test', '+243000000002', 'zorglub2@exemple.invalid', '', '', 'KINSHASA', 'Femme', 'Test', now())`);
  try {
    for (const [name, file] of Object.entries(FILES)) {
      const r = await fetchExport(name, adminCookie);
      assert.equal(r.status, 200, name);
      assert.match(r.headers.get('content-type'), /spreadsheetml\.sheet$/);
      assert.match(r.headers.get('content-disposition'), new RegExp(`^attachment; filename="${file}-\\d{4}-\\d{2}-\\d{2}\\.xlsx"$`), name);
      const files = unzip(Buffer.from(await r.arrayBuffer()));
      for (const part of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/styles.xml', 'xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml']) assert.ok(files.has(part), `${name} : ${part}`);
      // les graphiques s'affichent des qu'il y a des donnees (un classeur vide n'a pas de graphique vide)
      if (name !== 'messages' || (await db.query('SELECT count(*)::int AS n FROM contact_messages')).rows[0].n) assert.ok([...files.keys()].some((k) => k.startsWith('xl/charts/chart')), `${name} : graphiques natifs`);
      for (const [part, data] of files) if (/\.(xml|rels)$/.test(part)) assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(data.toString('utf8')), `${name} : ${part} contient un caractere interdit`);
      if (name === 'adhesions') {
        const text = [...files].filter(([k]) => /sharedStrings|worksheets\/sheet/.test(k)).map(([, d]) => d.toString('utf8')).join('\n');
        assert.match(text, /Zorglub/);
        assert.doesNotMatch(text, /PIECE-SECRETE|ADRESSE-SECRETE/, 'ni piece d’identite ni adresse dans le fichier');
        assert.match(text, /Kinshasa/);
        assert.doesNotMatch(text, />KINSHASA</, 'les ecritures d’une meme ville sont regroupees');
      }
    }
    // droits : le role « contenu » exporte le contenu, pas les adhesions, messages, comptes ni l'historique
    assert.equal((await fetchExport('agenda', editCookie)).status, 200);
    assert.equal((await fetchExport('rapport', editCookie)).status, 200);
    for (const name of ['adhesions', 'messages', 'comptes', 'historique', 'sauvegardes']) assert.equal((await fetchExport(name, editCookie)).status, 403, name);
    const report = unzip(Buffer.from(await (await fetchExport('rapport', editCookie)).arrayBuffer()));
    const reportText = [...report].filter(([k]) => /sharedStrings/.test(k)).map(([, d]) => d.toString('utf8')).join('');
    assert.doesNotMatch(reportText, /DEMANDES D’ADHÉSION|MESSAGES REÇUS/, 'le rapport ne montre que ce que le compte a le droit de voir');

    // l'historique garde la trace de chaque export
    const logged = (await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'exporter' AND entity = 'export'")).rows[0].n;
    assert.ok(logged >= Object.keys(FILES).length, 'exports notes dans l’historique');
  } finally {
    await db.query("DELETE FROM applications WHERE email LIKE 'zorglub%@exemple.invalid'");
  }
});

test('videos : envoi MP4, refus des autres fichiers, lecture par morceaux, sauvegarde a part', async () => {
  app.locals.resetRateLimits();
  process.env.BACKUP_DIR = fs.mkdtempSync(path.join(require('os').tmpdir(), 'pnrd-test-video-'));
  const cookie = (await fetch(`${base}${A}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: ADMIN, password: PW }) })).headers.get('set-cookie').split(';')[0];
  const send = (buffer, name = 'essai') => fetch(`${base}${A}/media/video?name=${name}`, { method: 'POST', headers: { 'Content-Type': 'video/mp4', Cookie: cookie }, body: buffer });
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(4000, 7)]);
  assert.equal((await fetch(`${base}${A}/media/video`, { method: 'POST', headers: { 'Content-Type': 'video/mp4' }, body: mp4 })).status, 401);
  assert.equal((await send(Buffer.from('<html>ceci n est pas une video</html>'))).status, 415);
  assert.equal((await send(Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypqt  '), Buffer.alloc(100)]))).status, 415);
  const ok = await send(mp4, 'Ma%20F%C3%AAte.mp4');
  assert.equal(ok.status, 201);
  const m = await ok.json();
  assert.match(m.path, /^assets\/uploads\/videos\/ma-fete-[0-9a-f]{6}\.mp4$/);
  const part = await fetch(`${base}/${m.path}`, { headers: { Range: 'bytes=0-11' } });
  assert.equal(part.status, 206);

  const backup = require('./backup');
  const made = await backup.create('manuel');
  assert.ok(fs.existsSync(path.join(process.env.BACKUP_DIR, 'videos', path.basename(m.path))));
  const listing = require('child_process').execFileSync(backup.tar, ['-tzf', path.join(process.env.BACKUP_DIR, made.name)]).toString();
  assert.doesNotMatch(listing, /\.mp4/);

  fs.rmSync(path.join(__dirname, '..', m.path), { force: true });
  fs.rmSync(process.env.BACKUP_DIR, { recursive: true, force: true });
});
