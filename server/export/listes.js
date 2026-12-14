'use strict';
// Exports des listes de la console : équipe, programmes, partenaires, slides, événements passés, photos et comptes.
const fs = require('fs');
const path = require('path');
const kit = require('../xlsx/kit');
const x = require('./common');
const { buildInventory, yesNo } = require('./inventory');

const { C } = kit;
const ROOT = path.join(__dirname, '..', '..');
const stamp = (col) => `to_char(${col} AT TIME ZONE 'Africa/Kinshasa', 'YYYY-MM-DD HH24:MI:SS')`;

const cnt = (D, key, value) => ({ f: `COUNTIF(${D.ref(key)},"${value}")` });
const tile = (D, label, key, value, rows, note, tone, format) => {
  const v = rows.filter((r) => r[key] === value).length;
  return { label, value: { f: cnt(D, key, value).f, v }, note, tone, format };
};
const sumRule = { type: 'equal', value: 'Non', color: C.orange, bg: C.orangeSoft, bold: true };
const goodRule = { type: 'equal', value: 'Oui', color: '1E6B2E', bg: C.greenSoft };
const yn = (key, title, labelHeader, { oui = 'Oui', non = 'Non', colors = [C.green, C.gold], synth = false } = {}) => ({
  title, key, labelHeader, chart: 'doughnut', synth, colors, categories: (rows) => kit.tally(rows.map((r) => r[key]), [oui, non]),
});
const lengthFormula = (key) => (r, L) => `LEN(${L(key)}${r})`;

// ---------------------------------------------------------------- équipe
async function equipe({ db, ctx }) {
  const { rows: raw } = await db.query(`SELECT m.id, c.title AS groupe, m.full_name, m.function, m.published, m.featured, (m.photo_id IS NOT NULL) AS photo, m.description
    FROM members m LEFT JOIN member_categories c ON c.id = m.category_id ORDER BY c.position, m.position, m.id`);
  const rows = raw.map((m) => ({ id: m.id, groupe: m.groupe || 'Sans groupe', nom: x.tidy(m.full_name), fonction: x.tidy(m.function), visible: yesNo(m.published), accueil: yesNo(m.featured), photo: yesNo(m.photo), description: m.description || '', longueur: (m.description || '').length }));
  const names = (list) => list.slice(0, 5).map((r) => r.nom).join(', ') + (list.length > 5 ? '…' : '');
  return buildInventory({
    base: 'Équipe', tableName: 'Equipe', rows,
    columns: [
      { key: 'id', label: 'N°', type: 'int', width: 8 }, { key: 'groupe', label: 'Groupe', width: 24 }, { key: 'nom', label: 'Nom complet', width: 28 }, { key: 'fonction', label: 'Fonction', width: 30 },
      { key: 'visible', label: 'Visible sur le site', width: 16, rules: [sumRule] }, { key: 'accueil', label: 'Sur la page d’accueil', width: 18 },
      { key: 'photo', label: 'Photo', width: 10, rules: [sumRule] }, { key: 'description', label: 'Présentation', type: 'long', width: 60 },
      { key: 'longueur', label: 'Longueur (caractères)', type: 'int', width: 14, formula: lengthFormula('description') },
    ],
    tiles: (r, D) => [
      { label: 'PERSONNES', value: { f: `COUNTA(${D.ref('id')})`, v: r.length }, note: 'dans l’équipe', tone: 'navy' },
      tile(D, 'VISIBLES SUR LE SITE', 'visible', 'Oui', r, 'affichées au public', 'green'),
      tile(D, 'MASQUÉES', 'visible', 'Non', r, 'non affichées', 'gold'),
      tile(D, 'SUR L’ACCUEIL', 'accueil', 'Oui', r, 'équipe dirigeante', 'blue'),
      tile(D, 'SANS PHOTO', 'photo', 'Non', r, 'initiales affichées', r.some((q) => q.photo === 'Non') ? 'red' : 'green'),
      { label: 'SANS PRÉSENTATION', value: { f: `COUNTIF(${D.ref('longueur')},0)`, v: r.filter((q) => !q.longueur).length }, note: 'description vide', tone: 'gold' },
      { label: 'FICHES COMPLÈTES', value: { f: `IFERROR(COUNTIFS(${D.ref('photo')},"Oui",${D.ref('longueur')},">0")/COUNTA(${D.ref('id')}),0)`, v: r.length ? r.filter((q) => q.photo === 'Oui' && q.longueur).length / r.length : 0 }, format: '0%', note: 'photo et présentation', tone: 'blue' },
      { label: 'GROUPES', value: { f: `IFERROR(SUMPRODUCT(1/COUNTIF(${D.ref('groupe')},${D.ref('groupe')})),0)`, v: new Set(r.map((q) => q.groupe)).size }, note: 'catégories de l’équipe', tone: 'navy' },
    ],
    breakdowns: [
      { title: 'Par groupe', key: 'groupe', labelHeader: 'Groupe', chart: 'bar', synth: true, color: C.navy, chartTitle: 'Personnes par groupe', categories: (r) => kit.topN(r.map((q) => q.groupe), 8) },
      yn('visible', 'Visibilité sur le site', 'Visibilité', { oui: 'Oui', non: 'Non', synth: true }),
      yn('photo', 'Photos', 'Photo', { synth: true }),
      yn('accueil', 'Présence sur la page d’accueil', 'Sur l’accueil', { colors: [C.blue, C.line] }),
    ],
    insights: (r) => {
      const out = [];
      if (!r.length) return out;
      out.push(`${r.length} personne${x.plural(r.length, '', 's')} dans l’équipe, dont ${r.filter((q) => q.visible === 'Oui').length} visible${x.plural(r.filter((q) => q.visible === 'Oui').length, '', 's')} sur le site.`);
      const noPhoto = r.filter((q) => q.photo === 'Non');
      if (noPhoto.length) out.push(`${noPhoto.length} personne${x.plural(noPhoto.length, '', 's')} sans photo (${names(noPhoto)}) : leurs initiales s’affichent à la place.`);
      const noText = r.filter((q) => !q.longueur);
      if (noText.length) out.push(`${noText.length} fiche${x.plural(noText.length, '', 's')} sans présentation.`);
      const hidden = r.filter((q) => q.visible === 'Non');
      if (hidden.length) out.push(`${hidden.length} personne${x.plural(hidden.length, '', 's')} masquée${x.plural(hidden.length, '', 's')} du site${hidden.length <= 5 ? ` (${names(hidden)})` : ''}.`);
      return out;
    },
  }, ctx);
}

// ---------------------------------------------------------------- programmes
async function programmes({ db, ctx }) {
  const { rows: raw } = await db.query('SELECT id, position, title, summary, body, (image_id IS NOT NULL) AS photo, published FROM programmes ORDER BY position, id');
  const rows = raw.map((p) => ({ id: p.id, ordre: p.position + 1, titre: x.tidy(p.title), theme: x.tidy(p.summary) || 'Non renseigné', visible: yesNo(p.published), photo: yesNo(p.photo), texte: p.body || '', longueur: (p.body || '').length }));
  return buildInventory({
    base: 'Programmes', tableName: 'Programmes', rows,
    columns: [
      { key: 'id', label: 'N°', type: 'int', width: 8 }, { key: 'ordre', label: 'Ordre d’affichage', type: 'int', width: 12 }, { key: 'titre', label: 'Titre', width: 34 }, { key: 'theme', label: 'Thème', width: 22 },
      { key: 'visible', label: 'Visible sur le site', width: 16, rules: [sumRule] }, { key: 'photo', label: 'Photo', width: 10, rules: [sumRule] },
      { key: 'texte', label: 'Présentation', type: 'long', width: 70 }, { key: 'longueur', label: 'Longueur (caractères)', type: 'int', width: 14, formula: lengthFormula('texte') },
    ],
    tiles: (r, D) => [
      { label: 'PROGRAMMES', value: { f: `COUNTA(${D.ref('id')})`, v: r.length }, note: 'au total', tone: 'navy' },
      tile(D, 'EN LIGNE', 'visible', 'Oui', r, 'affichés au public', 'green'),
      tile(D, 'MASQUÉS', 'visible', 'Non', r, 'non affichés', 'gold'),
      tile(D, 'SANS PHOTO', 'photo', 'Non', r, 'photo obligatoire pour l’affichage', r.some((q) => q.photo === 'Non') ? 'red' : 'green'),
    ],
    breakdowns: [
      { title: 'Par thème', key: 'theme', labelHeader: 'Thème', chart: 'bar', synth: true, color: C.green, categories: (r) => kit.topN(r.map((q) => q.theme), 8) },
      yn('visible', 'Visibilité sur le site', 'Visibilité', { synth: true }),
      yn('photo', 'Photos', 'Photo'),
    ],
    insights: (r) => (r.length ? [`${r.length} programme${x.plural(r.length, '', 's')}, dont ${r.filter((q) => q.visible === 'Oui').length} en ligne.`, ...(r.some((q) => q.photo === 'Non') ? [`${r.filter((q) => q.photo === 'Non').length} programme${x.plural(r.filter((q) => q.photo === 'Non').length, '', 's')} sans photo : ${r.filter((q) => q.photo === 'Non').map((q) => q.titre).join(', ')}.`] : [])] : []),
  }, ctx);
}

// ---------------------------------------------------------------- partenaires
async function partenaires({ db, ctx }) {
  const { rows: raw } = await db.query('SELECT id, position, name, url, (logo_id IS NOT NULL) AS logo, published FROM partners ORDER BY position, id');
  const rows = raw.map((p) => ({ id: p.id, ordre: p.position + 1, nom: x.tidy(p.name), site: x.tidy(p.url), visible: yesNo(p.published), logo: yesNo(p.logo), lien: yesNo(x.tidy(p.url)) }));
  return buildInventory({
    base: 'Partenaires', tableName: 'Partenaires', rows,
    columns: [
      { key: 'id', label: 'N°', type: 'int', width: 8 }, { key: 'ordre', label: 'Ordre d’affichage', type: 'int', width: 12 }, { key: 'nom', label: 'Nom', width: 34 }, { key: 'site', label: 'Site web', width: 44 },
      { key: 'visible', label: 'Visible sur le site', width: 16, rules: [sumRule] }, { key: 'logo', label: 'Logo', width: 10, rules: [sumRule] }, { key: 'lien', label: 'Site renseigné', width: 14 },
    ],
    tiles: (r, D) => [
      { label: 'PARTENAIRES', value: { f: `COUNTA(${D.ref('id')})`, v: r.length }, note: 'au total', tone: 'navy' },
      tile(D, 'AFFICHÉS', 'visible', 'Oui', r, 'logos sur le site', 'green'),
      tile(D, 'MASQUÉS', 'visible', 'Non', r, 'non affichés', 'gold'),
      tile(D, 'SANS LOGO', 'logo', 'Non', r, 'logo obligatoire', r.some((q) => q.logo === 'Non') ? 'red' : 'green'),
    ],
    breakdowns: [yn('visible', 'Visibilité sur le site', 'Visibilité', { synth: true }), yn('logo', 'Logos', 'Logo', { synth: true }), yn('lien', 'Adresse du site renseignée', 'Site renseigné', { colors: [C.blue, C.line] })],
    insights: (r) => (r.length ? [`${r.length} partenaire${x.plural(r.length, '', 's')}, dont ${r.filter((q) => q.visible === 'Oui').length} affiché${x.plural(r.filter((q) => q.visible === 'Oui').length, '', 's')} sur le site.`] : []),
  }, ctx);
}

// ---------------------------------------------------------------- slides
async function slides({ db, ctx }) {
  const { rows: raw } = await db.query('SELECT id, position, eyebrow, title, subtitle, (image_id IS NOT NULL) AS photo, published FROM slides ORDER BY position, id');
  const rows = raw.map((s) => ({ id: s.id, ordre: s.position + 1, titre: x.tidy(s.title), soustitre: x.tidy(s.subtitle), petit: x.tidy(s.eyebrow), visible: yesNo(s.published), photo: s.photo ? 'Choisie dans la console' : 'Photo d’origine' }));
  return buildInventory({
    base: 'Slides de l’accueil', tableName: 'Slides', rows,
    columns: [
      { key: 'id', label: 'N°', type: 'int', width: 8 }, { key: 'ordre', label: 'Ordre', type: 'int', width: 10 }, { key: 'titre', label: 'Grand titre', width: 36 }, { key: 'soustitre', label: 'Phrase sous le titre', width: 44 },
      { key: 'petit', label: 'Petit texte', width: 28 }, { key: 'visible', label: 'Visible sur le site', width: 16, rules: [sumRule] }, { key: 'photo', label: 'Photo de fond', width: 24 },
    ],
    tiles: (r, D) => [
      { label: 'SLIDES', value: { f: `COUNTA(${D.ref('id')})`, v: r.length }, note: 'au total', tone: 'navy' },
      tile(D, 'EN DIFFUSION', 'visible', 'Oui', r, 'défilent sur l’accueil', 'green'),
      tile(D, 'MASQUÉS', 'visible', 'Non', r, 'non diffusés', 'gold'),
      tile(D, 'PHOTO D’ORIGINE', 'photo', 'Photo d’origine', r, 'pas encore remplacée', 'blue'),
    ],
    breakdowns: [yn('visible', 'Visibilité sur le site', 'Visibilité', { synth: true }), { title: 'Origine des photos', key: 'photo', labelHeader: 'Photo', chart: 'doughnut', synth: true, colors: [C.blue, C.gold], categories: (r) => kit.tally(r.map((q) => q.photo), ['Choisie dans la console', 'Photo d’origine']) }],
    insights: (r) => (r.length ? [`${r.length} slide${x.plural(r.length, '', 's')}, dont ${r.filter((q) => q.visible === 'Oui').length} en diffusion.`] : []),
  }, ctx);
}

// ---------------------------------------------------------------- événements passés
async function evenements({ db, ctx }) {
  const { rows: raw } = await db.query('SELECT id, event_date, title, description, (COALESCE(video_mp4, video_webm, \'\') <> \'\') AS video, (poster_id IS NOT NULL) AS poster, COALESCE(array_length(report, 1), 0) AS paragraphes, published FROM events ORDER BY event_date DESC, id DESC');
  const rows = raw.map((e) => ({ id: e.id, date: e.event_date, annee: e.event_date.slice(0, 4), titre: x.tidy(e.title), description: e.description || '', video: yesNo(e.video), poster: yesNo(e.poster), paragraphes: e.paragraphes, visible: yesNo(e.published) }));
  return buildInventory({
    base: 'Événements passés', tableName: 'Evenements', rows,
    columns: [
      { key: 'id', label: 'N°', type: 'int', width: 8 }, { key: 'date', label: 'Date', type: 'date', width: 14 }, { key: 'annee', label: 'Année', width: 10 }, { key: 'titre', label: 'Titre', width: 38 },
      { key: 'description', label: 'Résumé', type: 'long', width: 54 }, { key: 'video', label: 'Vidéo', width: 10, rules: [sumRule] }, { key: 'poster', label: 'Image d’attente', width: 15 },
      { key: 'paragraphes', label: 'Paragraphes du compte rendu', type: 'int', width: 16 }, { key: 'visible', label: 'Visible sur le site', width: 16, rules: [sumRule] },
    ],
    tiles: (r, D) => [
      { label: 'ÉVÉNEMENTS PASSÉS', value: { f: `COUNTA(${D.ref('id')})`, v: r.length }, note: 'au total', tone: 'navy' },
      tile(D, 'AVEC VIDÉO', 'video', 'Oui', r, 'affichés sur l’accueil', 'green'),
      tile(D, 'SANS VIDÉO', 'video', 'Non', r, 'absents de l’accueil', r.some((q) => q.video === 'Non') ? 'red' : 'green'),
      tile(D, 'VISIBLES', 'visible', 'Oui', r, 'publiés', 'blue'),
    ],
    breakdowns: [
      { title: 'Par année', key: 'annee', labelHeader: 'Année', chart: 'col', synth: true, color: C.navy, categories: (r) => [...new Set(r.map((q) => q.annee))].sort().map((a) => ({ label: a, count: r.filter((q) => q.annee === a).length })) },
      yn('video', 'Vidéos', 'Vidéo', { synth: true }),
      yn('visible', 'Visibilité sur le site', 'Visibilité'),
    ],
    insights: (r) => (r.length ? [`${r.length} événement${x.plural(r.length, '', 's')} passé${x.plural(r.length, '', 's')}, dont ${r.filter((q) => q.video === 'Oui').length} avec vidéo.`, ...(r.some((q) => q.video === 'Non') ? ['Les événements sans vidéo n’apparaissent pas sur la page d’accueil.'] : [])] : []),
  }, ctx);
}

// ---------------------------------------------------------------- photos
async function photos({ db, ctx }) {
  const { rows: raw } = await db.query(`SELECT m.id, m.path, m.kind, m.alt, m.width, m.height, ${stamp('m.created_at')} AS created, u.full_name AS uploader FROM media m LEFT JOIN users u ON u.id = m.uploaded_by ORDER BY m.created_at DESC, m.id DESC`);
  const used = new Map();
  const mark = (id, where) => { if (id) used.set(id, [...(used.get(id) || []), where]); };
  for (const q of [
    ['SELECT image_id AS id, title AS t FROM slides', 'Slide'], ['SELECT image_id AS id, title AS t FROM programmes', 'Programme'], ['SELECT photo_id AS id, full_name AS t FROM members', 'Équipe'],
    ['SELECT logo_id AS id, name AS t FROM partners', 'Partenaire'], ['SELECT poster_id AS id, title AS t FROM events', 'Événement passé'],
  ]) for (const r of (await db.query(q[0])).rows) mark(r.id, `${q[1]} : ${x.tidy(r.t)}`);
  const rows = raw.map((m) => {
    let size = null;
    try { size = Math.round((fs.statSync(path.join(ROOT, m.path)).size / 1024) * 10) / 10; } catch { size = null; }
    const where = used.get(m.id) || [];
    return { id: m.id, fichier: m.path, type: m.kind === 'image' ? 'Image' : m.kind === 'video' ? 'Vidéo' : m.kind, alt: m.alt || '', description: m.alt ? 'Oui' : 'Non', largeur: m.width, hauteur: m.height, poids: size, created: m.created, par: m.uploader || 'Inconnu', utilisee: yesNo(where.length), ou: where.join(' · ') };
  });
  const totalKo = rows.reduce((n, r) => n + (r.poids || 0), 0);
  return buildInventory({
    base: 'Photos', tableName: 'Photos', rows,
    columns: [
      { key: 'id', label: 'N°', type: 'int', width: 8 }, { key: 'fichier', label: 'Fichier', width: 44 }, { key: 'type', label: 'Type', width: 10 }, { key: 'alt', label: 'Description (pour les malvoyants)', width: 40 },
      { key: 'description', label: 'Décrite', width: 10, rules: [sumRule] }, { key: 'largeur', label: 'Largeur (px)', type: 'int', width: 12 }, { key: 'hauteur', label: 'Hauteur (px)', type: 'int', width: 12 },
      { key: 'poids', label: 'Poids (Ko)', type: 'num', width: 12 }, { key: 'created', label: 'Ajoutée le', type: 'datetime', width: 18 }, { key: 'par', label: 'Ajoutée par', width: 20 },
      { key: 'utilisee', label: 'Utilisée sur le site', width: 16, rules: [sumRule] }, { key: 'ou', label: 'Où', width: 50 },
    ],
    tiles: (r, D) => [
      { label: 'PHOTOS', value: { f: `COUNTA(${D.ref('id')})`, v: r.length }, note: 'dans la médiathèque', tone: 'navy' },
      tile(D, 'SANS DESCRIPTION', 'description', 'Non', r, 'à décrire (accessibilité)', r.some((q) => q.description === 'Non') ? 'red' : 'green'),
      tile(D, 'NON UTILISÉES', 'utilisee', 'Non', r, 'peuvent être supprimées', 'gold'),
      { label: 'POIDS TOTAL', value: { f: `SUM(${D.ref('poids')})/1024`, v: totalKo / 1024 }, format: '#,##0.0" Mo"', note: 'espace occupé sur le disque', tone: 'blue' },
    ],
    breakdowns: [
      yn('utilisee', 'Utilisation sur le site', 'Utilisée', { synth: true }),
      yn('description', 'Photos décrites', 'Décrite', { synth: true }),
      { title: 'Par type', key: 'type', labelHeader: 'Type', chart: 'doughnut', colors: [C.blue, C.gold, C.green], categories: (r) => kit.topN(r.map((q) => q.type), 4) },
    ],
    insights: (r) => {
      if (!r.length) return [];
      const out = [`${r.length} photo${x.plural(r.length, '', 's')}, ${x.nb(totalKo / 1024, 1)} Mo au total.`];
      const noAlt = r.filter((q) => q.description === 'Non').length;
      if (noAlt) out.push(`${noAlt} photo${x.plural(noAlt, '', 's')} sans description : à compléter pour les personnes qui lisent le site avec un lecteur d’écran.`);
      const unused = r.filter((q) => q.utilisee === 'Non').length;
      if (unused) out.push(`${unused} photo${x.plural(unused, '', 's')} ne ${x.plural(unused, 'sert', 'servent')} nulle part sur le site.`);
      return out;
    },
  }, ctx);
}

// ---------------------------------------------------------------- comptes (administrateur)
async function comptes({ db, ctx }) {
  const { rows: raw } = await db.query(`SELECT u.id, u.full_name, u.email::text AS email, r.label AS role, u.active, ${stamp('u.last_login_at')} AS last_login, ${stamp('u.created_at')} AS created, u.can_elevate
    FROM users u LEFT JOIN roles r ON r.id = u.role_id ORDER BY u.full_name`);
  const bucket = (last) => {
    if (!last) return 'Jamais connecté';
    const days = Math.max(0, Math.floor(ctx.serial - kit.serial(last)));
    return days <= 7 ? 'Cette semaine' : days <= 30 ? 'Ce mois-ci' : 'Plus de 30 jours';
  };
  const rows = raw.map((u) => ({ id: u.id, nom: x.tidy(u.full_name), email: u.email, role: u.role || 'Sans rôle', actif: yesNo(u.active), admin: yesNo(u.can_elevate), last: u.last_login, activite: bucket(u.last_login), created: u.created }));
  return buildInventory({
    base: 'Comptes de la console', tableName: 'Comptes', rows,
    confidential: 'CONFIDENTIEL : ce fichier contient les adresses e-mail des personnes qui gèrent le site. Ne le partagez pas.',
    columns: [
      { key: 'id', label: 'N°', type: 'int', width: 8 }, { key: 'nom', label: 'Nom complet', width: 28 }, { key: 'email', label: 'E-mail', width: 34 }, { key: 'role', label: 'Rôle', width: 20 },
      { key: 'actif', label: 'Compte actif', width: 13, rules: [sumRule] }, { key: 'admin', label: 'Peut passer en mode Admin', width: 18 }, { key: 'last', label: 'Dernière connexion', type: 'datetime', width: 18 },
      { key: 'activite', label: 'Activité', width: 18 }, { key: 'created', label: 'Compte créé le', type: 'datetime', width: 18 },
    ],
    tiles: (r, D) => [
      { label: 'COMPTES', value: { f: `COUNTA(${D.ref('id')})`, v: r.length }, note: 'au total', tone: 'navy' },
      tile(D, 'ACTIFS', 'actif', 'Oui', r, 'peuvent se connecter', 'green'),
      tile(D, 'DÉSACTIVÉS', 'actif', 'Non', r, 'connexion impossible', 'gold'),
      tile(D, 'JAMAIS CONNECTÉS', 'activite', 'Jamais connecté', r, 'invitation sans suite ?', r.some((q) => q.activite === 'Jamais connecté') ? 'red' : 'green'),
    ],
    breakdowns: [
      { title: 'Par rôle', key: 'role', labelHeader: 'Rôle', chart: 'doughnut', synth: true, colors: [C.navy, C.gold, C.green, C.blue], categories: (r) => kit.topN(r.map((q) => q.role), 6) },
      { title: 'Dernière connexion', key: 'activite', labelHeader: 'Activité', chart: 'bar', synth: true, color: C.blue, categories: (r) => kit.tally(r.map((q) => q.activite), ['Cette semaine', 'Ce mois-ci', 'Plus de 30 jours', 'Jamais connecté']) },
      yn('actif', 'Comptes actifs', 'Actif'),
    ],
    insights: (r) => (r.length ? [`${r.length} compte${x.plural(r.length, '', 's')} (${r.filter((q) => q.actif === 'Oui').length} actif${x.plural(r.filter((q) => q.actif === 'Oui').length, '', 's')}).`, ...(r.some((q) => q.activite === 'Jamais connecté') ? [`${r.filter((q) => q.activite === 'Jamais connecté').length} compte${x.plural(r.filter((q) => q.activite === 'Jamais connecté').length, '', 's')} ne ${x.plural(r.filter((q) => q.activite === 'Jamais connecté').length, 's’est', 's’sont')} jamais connecté.`.replace('s’sont', 'se sont')] : [])] : []),
  }, ctx);
}

module.exports = { equipe, programmes, partenaires, slides, evenements, photos, comptes };
