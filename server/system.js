// Systeme (administrateur) : historique, sauvegardes, configuration
const express = require('express');
const db = require('./db');
const auth = require('./auth');
const mail = require('./mail');
const backup = require('./backup');
const adhesionMail = require('./adhesion-mail');
const { version } = require('../package.json');

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

module.exports = (limit) => {
  const r = express.Router();
  const admin = auth.require('*');

  // ------------------------------------------------------------ historique, avec filtres et pages
  r.get('/audit', admin, wrap(async (req, res) => {
    const where = [];
    const values = [];
    const add = (sql, v) => { values.push(v); where.push(sql.replace('?', `$${values.length}`)); };
    if (/^\d+$/.test(req.query.user || '')) add('a.user_id = ?', Number(req.query.user));
    if (/^[a-z_]+$/.test(req.query.action || '')) add('a.action = ?', req.query.action);
    if (DAY.test(req.query.from || '')) add('a.created_at >= ?::date', req.query.from);
    if (DAY.test(req.query.to || '')) add("a.created_at < ?::date + interval '1 day'", req.query.to);
    const size = Math.max(1, Math.min(Math.trunc(Number(req.query.limit)) || 50, 200));
    const offset = Math.max(Math.trunc(Number(req.query.offset)) || 0, 0);
    const filter = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (await db.query(`SELECT count(*)::int AS n FROM audit_log a ${filter}`, values)).rows[0].n;
    const { rows } = await db.query(
      `SELECT a.id, a.action, a.entity, a.entity_id, a.details, a.ip, a.created_at, u.full_name AS user_name
         FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ${filter} ORDER BY a.id DESC LIMIT ${size} OFFSET ${offset}`, values);
    res.json({ total, rows });
  }));
  r.get('/audit/options', admin, wrap(async (_req, res) => {
    res.json({
      users: (await db.query('SELECT id, full_name FROM users ORDER BY full_name')).rows,
      actions: (await db.query('SELECT DISTINCT action FROM audit_log ORDER BY action')).rows.map((x) => x.action),
    });
  }));

  // ------------------------------------------------------------ sauvegardes
  r.get('/system/backups', admin, (_req, res) => res.json({ dir: backup.dir(), keep: backup.KEEP, error: backup.lastError(), items: backup.list() }));
  r.post('/system/backups', admin, limit(10), wrap(async (req, res) => {
    let made;
    try { made = await backup.create('manuel'); } catch (e) {
      console.error('Sauvegarde :', e.message);
      return res.status(500).json({ error: 'La sauvegarde a échoué. Vérifiez que PostgreSQL est démarré et que le disque n’est pas plein.' });
    }
    await auth.audit(req, 'sauvegarder', 'backups', made.name);
    res.status(201).json(made);
  }));
  r.get('/system/backups/:name', admin, wrap(async (req, res) => {
    const file = backup.fileOf(req.params.name);
    if (!file) return res.status(404).json({ error: 'Sauvegarde introuvable' });
    await auth.audit(req, 'telecharger', 'backups', req.params.name);
    res.download(file);
  }));

  // ------------------------------------------------------------ configuration (aucun secret n'est renvoye)
  r.get('/system/config', admin, wrap(async (_req, res) => {
    const { rows } = await db.query("SELECT current_setting('server_version') AS pg, pg_database_size(current_database())::bigint AS size");
    res.json({
      version, node: process.versions.node, postgres: rows[0].pg, databaseSize: Number(rows[0].size),
      email: { active: !!process.env.SMTP_URL, from: process.env.MAIL_FROM || '' },
      adminUrl: process.env.ADMIN_URL || `http://localhost:${process.env.PORT || 3000}`,
      production: process.env.NODE_ENV === 'production',
      adhesion: await adhesionMail.templates(),
      startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
    });
  }));
  r.post('/system/test-email', admin, limit(5), wrap(async (req, res) => {
    const to = typeof req.body?.to === 'string' ? req.body.to.trim() : '';
    if (!/^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(to)) return res.status(400).json({ error: 'Saisissez une adresse e-mail complète' });
    try {
      await mail.send({ to, subject: 'Console PNRD : e-mail d’essai', text: 'Si vous lisez ce message, l’envoi des e-mails de la console fonctionne.' });
    } catch (e) {
      console.error('E-mail :', e.message);
      return res.status(502).json({ error: 'L’e-mail n’est pas parti. Vérifiez la connexion internet, ou relancez la configuration de l’envoi.' });
    }
    await auth.audit(req, 'essai_email', 'system', null, { to });
    res.json({ ok: true, test: mail.isTest() });
  }));

  return r;
};
