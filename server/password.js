// Mot de passe oublie : demande d'un lien par e-mail, puis choix d'un nouveau mot de passe
const express = require('express');
const crypto = require('crypto');
const db = require('./db');
const auth = require('./auth');
const mail = require('./mail');

const MINUTES = 30;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
// adresse publique de la console, fixee par la configuration (jamais deduite de la requete)
const baseUrl = () => (process.env.ADMIN_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');

// Cree un lien de choix de mot de passe (un seul valable a la fois). Sert aussi a l'invitation d'un nouveau compte.
async function createResetLink(userId, minutes) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.query('UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [userId]);
  await db.query(`INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1, $2, now() + ($3 || ' minutes')::interval)`, [sha(token), userId, minutes]);
  return `${baseUrl()}/admin/#/reinitialiser/${token}`;
}

module.exports = (limit) => {
  const r = express.Router();

  // La reponse est la meme que le compte existe ou non : on ne revele pas qui a un compte
  r.post('/auth/forgot', limit(5), wrap(async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().slice(0, 200) : '';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Saisissez une adresse e-mail complète.' });
    const { rows } = await db.query('SELECT id, email, full_name FROM users WHERE email = $1 AND active', [email]);
    const user = rows[0];
    if (user) {
      const recent = await db.query("SELECT count(*)::int AS n FROM password_resets WHERE user_id = $1 AND created_at > now() - interval '1 hour'", [user.id]);
      if (recent.rows[0].n < 3) {
        const link = await createResetLink(user.id, MINUTES);
        req.user = { id: user.id };
        await auth.audit(req, 'mdp_demande', 'auth', user.id);
        // envoi sans attendre : la duree de la reponse ne depend pas de l'existence du compte
        mail.send({
          to: user.email,
          subject: 'Console PNRD : choisir un nouveau mot de passe',
          text: `Bonjour ${user.full_name},\n\nUn nouveau mot de passe a été demandé pour votre compte de la console PNRD.\n\nOuvrez ce lien pour le choisir (valable ${MINUTES} minutes, utilisable une seule fois) :\n${link}\n\nSi vous n'êtes pas à l'origine de cette demande, ignorez ce message : votre mot de passe reste inchangé.`,
        }).catch((e) => console.error('E-mail :', e.message));
      }
    }
    res.json({ ok: true, test: mail.isTest() });
  }));

  r.post('/auth/reset', limit(10), wrap(async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length < 10) return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 10 caractères' });
    const client = await db.connect();
    let userId = null;
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `UPDATE password_resets p SET used_at = now() FROM users u
          WHERE p.token_hash = $1 AND p.used_at IS NULL AND p.expires_at > now() AND u.id = p.user_id AND u.active RETURNING p.user_id`, [sha(token)]);
      userId = rows[0]?.user_id ?? null;
      if (userId) {
        await client.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, auth.hashPassword(password)]);
        await client.query('DELETE FROM sessions WHERE user_id = $1', [userId]);                   // deconnecte partout
      }
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    if (!userId) return res.status(400).json({ error: 'Ce lien n’est plus valable. Demandez-en un nouveau.' });
    req.user = { id: userId };
    await auth.audit(req, 'mdp_change', 'auth', userId);
    res.json({ ok: true });
  }));

  return r;
};

module.exports.createResetLink = createResetLink;
