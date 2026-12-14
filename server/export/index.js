'use strict';
// Exports Excel de la console : GET /api/v1/admin/export/:nom → classeur .xlsx (synthèse, analyses, données).
const express = require('express');
const db = require('../db');
const auth = require('../auth');
const common = require('./common');

const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

// nom → droit nécessaire (une liste = « au moins un de ces droits »), fichier, élément noté dans l'historique
const EXPORTS = {
  rapport: { perm: ['contenu.lire', 'adhesions.lire', 'messages.lire'], file: 'rapport-activite', entity: 'site', load: () => require('./rapport') },
  adhesions: { perm: 'adhesions.lire', file: 'adhesions', entity: 'applications', load: () => require('./adhesions') },
  messages: { perm: 'messages.lire', file: 'messages', entity: 'messages', load: () => require('./activite').messages },
  agenda: { perm: 'contenu.lire', file: 'agenda', entity: 'agenda', load: () => require('./activite').agenda },
  equipe: { perm: 'contenu.lire', file: 'equipe', entity: 'members', load: () => require('./listes').equipe },
  programmes: { perm: 'contenu.lire', file: 'programmes', entity: 'programmes', load: () => require('./listes').programmes },
  partenaires: { perm: 'contenu.lire', file: 'partenaires', entity: 'partners', load: () => require('./listes').partenaires },
  slides: { perm: 'contenu.lire', file: 'slides', entity: 'slides', load: () => require('./listes').slides },
  evenements: { perm: 'contenu.lire', file: 'evenements-passes', entity: 'events', load: () => require('./listes').evenements },
  photos: { perm: 'contenu.lire', file: 'photos', entity: 'media', load: () => require('./listes').photos },
  comptes: { perm: '*', file: 'comptes', entity: 'users', load: () => require('./listes').comptes },
  historique: { perm: '*', file: 'historique', entity: 'system', load: () => require('./activite').historique },
  sauvegardes: { perm: '*', file: 'sauvegardes', entity: 'backups', load: () => require('./sauvegardes') },
};

module.exports = (limit) => {
  const r = express.Router();
  r.get('/export/:name', limit(30), wrap(async (req, res) => {
    const spec = Object.hasOwn(EXPORTS, req.params.name) ? EXPORTS[req.params.name] : null;
    if (!spec) return res.status(404).json({ error: 'Export inconnu' });
    if (!req.user) return res.status(401).json({ error: 'Connexion requise' });
    const allowed = [].concat(spec.perm).some((p) => auth.can(req.user, p));
    if (!allowed) return res.status(403).json({ error: 'Votre compte ne permet pas cette action' });

    const ctx = await common.context(db, req.user);
    const out = await spec.load()({ db, user: req.user, ctx, query: req.query, can: (p) => auth.can(req.user, p) });
    const file = common.fileName(spec.file, ctx);
    await auth.audit(req, 'exporter', 'export', req.params.name, { fichier: file, lignes: out.rows ?? null });
    res.set({ 'Content-Type': MIME, 'Content-Disposition': `attachment; filename="${file}"`, 'Content-Length': out.buffer.length, 'Cache-Control': 'no-store', 'X-Export-Name': file });
    res.send(out.buffer);
  }));
  return r;
};
