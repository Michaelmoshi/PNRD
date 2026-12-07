// Acces : mon profil, mode Admin, utilisateurs, roles et permissions
const express = require('express');
const crypto = require('crypto');
const db = require('./db');
const auth = require('./auth');
const mail = require('./mail');
const { createResetLink } = require('./password');

const ELEVATION_MINUTES = 30;
const INVITE_HOURS = 72;

// Droits attribuables a un role. La gestion des comptes, des roles et du systeme reste reservee a l'Administrateur.
const PERMISSIONS = [
  { code: 'contenu.lire', group: 'Site', label: 'Voir le contenu du site' },
  { code: 'contenu.ecrire', group: 'Site', label: 'Modifier les textes, listes et réglages', needs: 'contenu.lire' },
  { code: 'medias.ecrire', group: 'Site', label: 'Ajouter et supprimer des photos', needs: 'contenu.lire' },
  { code: 'publier', group: 'Site', label: 'Publier le site', needs: 'contenu.lire' },
  { code: 'adhesions.lire', group: 'Adhésions et messages', label: 'Voir les demandes d’adhésion' },
  { code: 'adhesions.ecrire', group: 'Adhésions et messages', label: 'Traiter les demandes d’adhésion', needs: 'adhesions.lire' },
  { code: 'messages.lire', group: 'Adhésions et messages', label: 'Lire et traiter les messages' },
];

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const bad = (res, msg, status = 400) => res.status(status).json({ error: msg });
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const duplicate = (e, res, msg) => { if (e.code === '23505') return bad(res, msg, 409); throw e; };

function cleanPermissions(list) {
  const wanted = new Set(Array.isArray(list) ? list : []);
  for (const p of PERMISSIONS) if (wanted.has(p.code) && p.needs) wanted.add(p.needs);
  return PERMISSIONS.map((p) => p.code).filter((c) => wanted.has(c));
}

async function invite(user) {
  const link = await createResetLink(user.id, INVITE_HOURS * 60);
  let sent = false;
  try {
    await mail.send({
      to: user.email,
      subject: 'Console PNRD : votre accès',
      text: `Bonjour ${user.full_name},\n\nUn accès à la console du PNRD a été préparé pour vous.\n\nOuvrez ce lien pour choisir votre mot de passe (valable ${INVITE_HOURS} heures, utilisable une seule fois) :\n${link}`,
    });
    sent = !mail.isTest();
  } catch (e) { console.error('E-mail :', e.message); }
  // sans envoi reel, l'administrateur transmet lui-meme le lien
  return sent ? { sent: true } : { sent: false, link };
}

module.exports = (limit) => {
  const r = express.Router();
  const admin = auth.require('*');

  // ------------------------------------------------------------ session et mode Admin
  r.get('/auth/me', auth.require(), (req, res) => {
    const { id, email, full_name, role, role_label, permissions, can_elevate, elevated, elevated_until } = req.user;
    res.json({ id, email, full_name, role, role_label, permissions, can_elevate, elevated, elevated_until });
  });

  r.post('/auth/elevate', auth.require(), limit(5), wrap(async (req, res) => {
    if (!req.user.can_elevate) return bad(res, 'Votre compte ne permet pas cette action', 403);
    const { rows } = await db.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    if (!auth.verifyPassword(String(req.body?.password || ''), rows[0].password_hash)) {
      await auth.audit(req, 'mode_admin_refuse', 'auth', req.user.id);
      return bad(res, 'Mot de passe incorrect');
    }
    await db.query(`UPDATE sessions SET elevated_until = now() + ($2 || ' minutes')::interval WHERE id = $1`, [req.sessionId, ELEVATION_MINUTES]);
    await auth.audit(req, 'mode_admin', 'auth', req.user.id);
    res.json({ ok: true, minutes: ELEVATION_MINUTES });
  }));

  r.post('/auth/drop', auth.require(), wrap(async (req, res) => {
    await db.query('UPDATE sessions SET elevated_until = NULL WHERE id = $1', [req.sessionId]);
    if (req.user.elevated) await auth.audit(req, 'mode_normal', 'auth', req.user.id);
    res.json({ ok: true });
  }));

  // ------------------------------------------------------------ mon profil
  r.get('/profile', auth.require(), wrap(async (req, res) => {
    const { rows } = await db.query(
      `SELECT u.created_at, u.last_login_at,
              (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id AND s.expires_at > now() AND s.id <> $2) AS other_sessions
         FROM users u WHERE u.id = $1`, [req.user.id, req.sessionId]);
    res.json(rows[0]);
  }));

  r.patch('/profile', auth.require(), limit(20), wrap(async (req, res) => {
    const full_name = str(req.body?.full_name, 150);
    const email = str(req.body?.email, 200);
    if (!full_name || !EMAIL.test(email)) return bad(res, 'Indiquez votre nom et une adresse e-mail complète');
    if (email.toLowerCase() !== req.user.email.toLowerCase()) {          // changer l'adresse de connexion demande le mot de passe
      const { rows } = await db.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
      if (!auth.verifyPassword(String(req.body?.password || ''), rows[0].password_hash)) return bad(res, 'Pour changer d’adresse e-mail, saisissez votre mot de passe actuel');
    }
    try {
      await db.query('UPDATE users SET full_name = $2, email = $3 WHERE id = $1', [req.user.id, full_name, email]);
    } catch (e) { return duplicate(e, res, 'Cette adresse e-mail a déjà un compte'); }
    await auth.audit(req, 'modifier', 'profile', req.user.id);
    res.json({ ok: true });
  }));

  r.post('/profile/password', auth.require(), limit(10), wrap(async (req, res) => {
    const next = req.body?.password;
    const { rows } = await db.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    if (!auth.verifyPassword(String(req.body?.current || ''), rows[0].password_hash)) return bad(res, 'Le mot de passe actuel est incorrect');
    if (typeof next !== 'string' || next.length < 10) return bad(res, 'Le mot de passe doit contenir au moins 10 caractères');
    await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [req.user.id, auth.hashPassword(next)]);
    await db.query('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', [req.user.id, req.sessionId]);
    await auth.audit(req, 'mdp_change', 'auth', req.user.id);
    res.json({ ok: true });
  }));

  r.post('/profile/close-sessions', auth.require(), wrap(async (req, res) => {
    const { rowCount } = await db.query('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', [req.user.id, req.sessionId]);
    await auth.audit(req, 'fermer_sessions', 'auth', req.user.id);
    res.json({ closed: rowCount });
  }));

  // ------------------------------------------------------------ utilisateurs
  const USERS = `SELECT u.id, u.email, u.full_name, u.active, u.can_elevate, u.last_login_at, u.created_at, r.code AS role, r.label AS role_label
                   FROM users u JOIN roles r ON r.id = u.role_id`;
  const roleByCode = async (code) => (await db.query('SELECT id, code FROM roles WHERE code = $1', [code])).rows[0];

  r.get('/users', admin, wrap(async (_req, res) => { res.json((await db.query(`${USERS} ORDER BY u.full_name`)).rows); }));
  r.get('/users/:id', admin, wrap(async (req, res) => {
    const { rows } = await db.query(`${USERS} WHERE u.id = $1`, [req.params.id]);
    rows[0] ? res.json(rows[0]) : bad(res, 'Introuvable', 404);
  }));

  r.post('/users', admin, wrap(async (req, res) => {
    const email = str(req.body?.email, 200);
    const full_name = str(req.body?.full_name, 150);
    if (!EMAIL.test(email) || !full_name) return bad(res, 'Indiquez le nom et une adresse e-mail complète');
    const role = await roleByCode(req.body?.role);
    if (!role) return bad(res, 'Choisissez un rôle');
    const elevate = role.code !== 'admin' && req.body?.can_elevate === true;
    let user;
    try {
      // mot de passe aleatoire jamais communique : la personne choisit le sien par le lien
      user = (await db.query('INSERT INTO users (email, full_name, password_hash, role_id, can_elevate) VALUES ($1,$2,$3,$4,$5) RETURNING id, email, full_name',
        [email, full_name, auth.hashPassword(crypto.randomBytes(32).toString('hex')), role.id, elevate])).rows[0];
    } catch (e) { return duplicate(e, res, 'Cette adresse e-mail a déjà un compte'); }
    await auth.audit(req, 'creer', 'users', user.id, { email, role: role.code, can_elevate: elevate });
    res.status(201).json({ id: user.id, ...(await invite(user)) });
  }));

  r.patch('/users/:id', admin, wrap(async (req, res) => {
    const { rows } = await db.query(`${USERS} WHERE u.id = $1`, [req.params.id]);
    const user = rows[0];
    if (!user) return bad(res, 'Introuvable', 404);
    const b = req.body || {};
    const self = user.id === req.user.id;

    const full_name = b.full_name === undefined ? user.full_name : str(b.full_name, 150);
    const email = b.email === undefined ? user.email : str(b.email, 200);
    if (!full_name || !EMAIL.test(email)) return bad(res, 'Indiquez le nom et une adresse e-mail complète');
    const role = await roleByCode(b.role === undefined ? user.role : b.role);
    if (!role) return bad(res, 'Choisissez un rôle');
    const elevate = role.code === 'admin' ? false : b.can_elevate === undefined ? user.can_elevate : b.can_elevate === true;
    const active = b.active === undefined ? user.active : b.active === true;

    // personne ne change ses propres droits : il reste ainsi toujours au moins un administrateur
    if (self && (role.code !== user.role || elevate !== user.can_elevate || !active)) return bad(res, 'Vous ne pouvez pas modifier vos propres droits. Demandez à un autre administrateur.');
    const wasAdmin = user.active && (user.role === 'admin' || user.can_elevate);
    const staysAdmin = active && (role.code === 'admin' || elevate);
    if (wasAdmin && !staysAdmin) {
      const others = await db.query(`${USERS} WHERE u.id <> $1 AND u.active AND (r.code = 'admin' OR u.can_elevate)`, [user.id]);
      if (!others.rowCount) return bad(res, 'Impossible : c’est le dernier administrateur');
    }
    try {
      await db.query('UPDATE users SET full_name = $2, email = $3, role_id = $4, can_elevate = $5, active = $6 WHERE id = $1', [user.id, full_name, email, role.id, elevate, active]);
    } catch (e) { return duplicate(e, res, 'Cette adresse e-mail a déjà un compte'); }
    if (!active) await db.query('DELETE FROM sessions WHERE user_id = $1', [user.id]);
    if (!elevate) await db.query('UPDATE sessions SET elevated_until = NULL WHERE user_id = $1', [user.id]);
    await auth.audit(req, 'modifier', 'users', user.id, { role: role.code, can_elevate: elevate, active });
    res.json({ ok: true });
  }));

  r.post('/users/:id/invite', admin, limit(20), wrap(async (req, res) => {
    const { rows } = await db.query('SELECT id, email, full_name FROM users WHERE id = $1 AND active', [req.params.id]);
    if (!rows[0]) return bad(res, 'Ce compte est introuvable ou désactivé', 404);
    await auth.audit(req, 'inviter', 'users', rows[0].id);
    res.json(await invite(rows[0]));
  }));

  // ------------------------------------------------------------ roles et permissions
  r.get('/permissions', admin, (_req, res) => res.json(PERMISSIONS));
  r.get('/roles', admin, wrap(async (_req, res) => {
    res.json((await db.query(`SELECT r.id, r.code, r.label, r.permissions, r.system, (SELECT count(*)::int FROM users u WHERE u.role_id = r.id) AS users
                                FROM roles r ORDER BY (r.code <> 'admin'), r.system DESC, r.label`)).rows);
  }));

  r.post('/roles', admin, wrap(async (req, res) => {
    const label = str(req.body?.label, 60);
    const code = label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!code) return bad(res, 'Donnez un nom au rôle');
    try {
      const { rows } = await db.query('INSERT INTO roles (code, label, permissions) VALUES ($1,$2,$3) RETURNING id', [code, label, cleanPermissions(req.body?.permissions)]);
      await auth.audit(req, 'creer', 'roles', rows[0].id, { label });
      res.status(201).json({ id: rows[0].id, code });
    } catch (e) { return duplicate(e, res, 'Un rôle porte déjà ce nom'); }
  }));

  r.patch('/roles/:id', admin, wrap(async (req, res) => {
    const { rows } = await db.query('SELECT id, code, label FROM roles WHERE id = $1', [req.params.id]);
    if (!rows[0]) return bad(res, 'Introuvable', 404);
    if (rows[0].code === 'admin') return bad(res, 'Les droits de l’Administrateur ne se modifient pas');
    const permissions = cleanPermissions(req.body?.permissions);
    await db.query('UPDATE roles SET permissions = $2 WHERE id = $1', [rows[0].id, permissions]);
    await auth.audit(req, 'modifier', 'roles', rows[0].id, { permissions });
    res.json({ permissions });
  }));

  r.delete('/roles/:id', admin, wrap(async (req, res) => {
    const { rows } = await db.query('SELECT id, system, (SELECT count(*)::int FROM users u WHERE u.role_id = roles.id) AS users FROM roles WHERE id = $1', [req.params.id]);
    if (!rows[0]) return bad(res, 'Introuvable', 404);
    if (rows[0].system) return bad(res, 'Ce rôle de base ne peut pas être supprimé');
    if (rows[0].users) return bad(res, 'Des comptes utilisent ce rôle : changez d’abord leur rôle');
    await db.query('DELETE FROM roles WHERE id = $1', [rows[0].id]);
    await auth.audit(req, 'supprimer', 'roles', rows[0].id);
    res.status(204).end();
  }));

  return r;
};
