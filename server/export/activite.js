'use strict';
// Exports « vivants » : messages reçus, agenda et historique des actions.
const kit = require('../xlsx/kit');
const x = require('./common');
const { buildInventory, yesNo } = require('./inventory');

const { C } = kit;
const stamp = (col) => `to_char(${col} AT TIME ZONE 'Africa/Kinshasa', 'YYYY-MM-DD HH24:MI:SS')`;
const orange = { type: 'equal', value: 'À traiter', color: C.orange, bg: C.orangeSoft, bold: true };
const lengthFormula = (key) => (r, L) => `LEN(${L(key)}${r})`;
const moment = (text) => {
  const h = Number(text.slice(11, 13));
  return h >= 5 && h < 12 ? 'Matin (5 h à 12 h)' : h >= 12 && h < 18 ? 'Après-midi (12 h à 18 h)' : h >= 18 && h < 23 ? 'Soir (18 h à 23 h)' : 'Nuit (23 h à 5 h)';
};
const MOMENTS = ['Matin (5 h à 12 h)', 'Après-midi (12 h à 18 h)', 'Soir (18 h à 23 h)', 'Nuit (23 h à 5 h)'];

// ---------------------------------------------------------------- messages
async function messages({ db, ctx }) {
  const { rows: raw } = await db.query(`SELECT id, ${stamp('created_at')} AS created, name, email::text AS email, message, handled FROM contact_messages ORDER BY created_at DESC, id DESC`);
  const rows = raw.map((m) => ({ id: m.id, created: m.created, nom: x.tidy(m.name), email: x.tidy(m.email), statut: m.handled ? 'Traité' : 'À traiter', jour: x.weekday(m.created), moment: moment(m.created), message: m.message || '', longueur: (m.message || '').length,
    attente: m.handled ? null : Math.max(0, Math.round(ctx.serial - kit.serial(m.created))) }));
  const pending = rows.filter((r) => r.statut === 'À traiter');
  const oldest = pending.length ? Math.max(...pending.map((r) => r.attente)) : 0;
  const thisMonth = rows.filter((r) => r.created.startsWith(ctx.monthKey)).length;
  return buildInventory({
    base: 'Messages reçus', tableName: 'Messages', rows,
    confidential: 'CONFIDENTIEL : ce fichier contient des noms, des adresses e-mail et le texte de messages envoyés par des visiteurs. Ne le partagez pas, et supprimez-le quand il ne sert plus.',
    about: [['Définitions', 'À traiter = message pas encore marqué « traité » dans la console. Attente = jours entre la réception et la date de l’export, pour les messages à traiter. Moment = tranche horaire de réception (heure de Kinshasa).']],
    columns: [
      { key: 'id', label: 'N°', type: 'int', width: 8 }, { key: 'created', label: 'Reçu le', type: 'datetime', width: 18 },
      { key: 'statut', label: 'Statut', width: 12, rules: [orange, { type: 'equal', value: 'Traité', color: '1E6B2E', bg: C.greenSoft, bold: true }] },
      { key: 'nom', label: 'Nom', width: 26 }, { key: 'email', label: 'E-mail', width: 32 }, { key: 'jour', label: 'Jour', width: 12 }, { key: 'moment', label: 'Moment de la journée', width: 22 },
      { key: 'message', label: 'Message', type: 'long', width: 80 }, { key: 'longueur', label: 'Longueur (caractères)', type: 'int', width: 14, formula: lengthFormula('message') },
      { key: 'attente', label: 'Attente (jours)', type: 'int', width: 13, formula: (r, L) => `IF(${L('statut')}${r}="À traiter",MAX(0,ROUND($H$2-${L('created')}${r},0)),"")`,
        rules: [{ type: 'expr', formula: 'AND(ISNUMBER(J5),J5>7)', color: '9B1C1C', bg: C.redSoft, bold: true }] },
    ],
    monthly: { dateKey: 'created', title: 'Messages par mois (12 derniers mois)', chartTitle: 'Messages reçus par mois', months: 12, series: [{ name: 'Messages' }, { name: 'dont traités', filter: (q) => q.statut === 'Traité', extra: (D) => `${D.ref('statut')},"Traité"` }] },
    tiles: (r, D) => [
      { label: 'MESSAGES REÇUS', value: { f: `COUNTA(${D.ref('id')})`, v: r.length }, note: `dont ${thisMonth} ce mois-ci`, tone: 'navy' },
      { label: 'À TRAITER', value: { f: `COUNTIF(${D.ref('statut')},"À traiter")`, v: pending.length }, note: 'en attente de réponse', tone: pending.length ? 'gold' : 'green' },
      { label: 'TRAITÉS', value: { f: `COUNTIF(${D.ref('statut')},"Traité")`, v: r.length - pending.length }, note: 'réponse donnée', tone: 'green' },
      { label: 'TAUX DE TRAITEMENT', value: { f: `IFERROR(COUNTIF(${D.ref('statut')},"Traité")/COUNTA(${D.ref('id')}),0)`, v: r.length ? (r.length - pending.length) / r.length : 0 }, format: '0%', note: 'messages traités', tone: 'blue' },
      { label: 'PLUS ANCIEN EN ATTENTE', value: { f: `IFERROR(MAX(${D.ref('attente')}),0)`, v: oldest }, format: '0" j"', note: 'parmi les messages à traiter', tone: oldest > 7 ? 'red' : 'blue' },
      { label: 'LONGUEUR MOYENNE', value: { f: `IFERROR(AVERAGE(${D.ref('longueur')}),0)`, v: r.length ? r.reduce((n, q) => n + q.longueur, 0) / r.length : 0 }, format: '0" car."', note: 'caractères par message', tone: 'navy' },
    ],
    breakdowns: [
      { title: 'Par statut', key: 'statut', labelHeader: 'Statut', chart: 'doughnut', synth: true, colors: [C.gold, C.green], categories: (r) => kit.tally(r.map((q) => q.statut), ['À traiter', 'Traité']) },
      { title: 'Par jour de la semaine', key: 'jour', labelHeader: 'Jour', chart: 'col', synth: true, color: C.navy, categories: (r) => kit.tally(r.map((q) => q.jour), x.DAYS) },
      { title: 'Par moment de la journée', key: 'moment', labelHeader: 'Moment', chart: 'doughnut', colors: [C.gold, C.blue, C.navy, C.green], categories: (r) => kit.tally(r.map((q) => q.moment), MOMENTS) },
    ],
    insights: (r) => {
      if (!r.length) return [];
      const out = [`${r.length} message${x.plural(r.length, '', 's')} reçu${x.plural(r.length, '', 's')}, dont ${pending.length} à traiter.`];
      if (pending.length) out.push(oldest > 7 ? `Attention : le plus ancien message en attente date de ${oldest} jours (surligné en rouge dans la feuille Données).` : `Le plus ancien message en attente date de ${oldest} jour${x.plural(oldest, '', 's')}.`);
      const days = kit.tally(r.map((q) => q.jour), x.DAYS).sort((a, b) => b.count - a.count)[0];
      if (days.count) out.push(`Jour le plus actif : ${days.label} (${days.count} message${x.plural(days.count, '', 's')}).`);
      return out;
    },
  }, ctx);
}

// ---------------------------------------------------------------- agenda
async function agenda({ db, ctx }) {
  const { rows: raw } = await db.query(`SELECT id, to_char(starts_at, 'YYYY-MM-DD HH24:MI:SS') AS starts, title, location, description, published, to_char(publish_at, 'YYYY-MM-DD HH24:MI:SS') AS publish_at FROM agenda ORDER BY starts_at DESC, id DESC`);
  const state = (e) => (e.publish_at ? 'Programmé' : !e.published ? 'Brouillon' : e.starts.slice(0, 10) < ctx.today ? 'Terminé' : 'En ligne');
  const rows = raw.map((e) => ({ id: e.id, date: e.starts.slice(0, 10), heure: e.starts.slice(11, 16).replace(':', ' h '), jour: x.weekday(e.starts), titre: x.tidy(e.title), lieu: x.tidy(e.location) || 'Non renseigné', etat: state(e), enligne: e.publish_at, description: e.description || '',
    dans: e.starts.slice(0, 10) >= ctx.today ? Math.round(kit.serial(e.starts.slice(0, 10)) - Math.floor(ctx.serial)) : null }));
  const upcoming = rows.filter((r) => r.date >= ctx.today && r.etat !== 'Terminé').sort((a, b) => a.date.localeCompare(b.date));
  const next = rows.filter((r) => r.etat === 'En ligne').sort((a, b) => a.date.localeCompare(b.date))[0];
  const states = ['En ligne', 'Programmé', 'Brouillon', 'Terminé'];
  const count = (s) => rows.filter((r) => r.etat === s).length;
  return buildInventory({
    base: 'Agenda', tableName: 'Agenda', rows,
    about: [['États', 'En ligne = affiché sur le site, date à venir. Programmé = sera mis en ligne à une date choisie. Brouillon = visible seulement dans la console. Terminé = date passée (retiré du site automatiquement).']],
    columns: [
      { key: 'id', label: 'N°', type: 'int', width: 8 }, { key: 'date', label: 'Date', type: 'date', width: 14 }, { key: 'heure', label: 'Heure', width: 11 }, { key: 'jour', label: 'Jour', width: 12 }, { key: 'titre', label: 'Événement', width: 40 }, { key: 'lieu', label: 'Lieu', width: 34 },
      { key: 'etat', label: 'État', width: 13, rules: [{ type: 'equal', value: 'En ligne', color: '1E6B2E', bg: C.greenSoft, bold: true }, { type: 'equal', value: 'Programmé', color: C.orange, bg: C.orangeSoft, bold: true }, { type: 'equal', value: 'Brouillon', color: C.blue, bg: C.blueSoft, bold: true }, { type: 'equal', value: 'Terminé', color: '6B7280', bg: 'EEF0F3' }] },
      { key: 'enligne', label: 'Mise en ligne prévue le', type: 'datetime', width: 20 }, { key: 'description', label: 'Description', type: 'long', width: 60 },
      { key: 'dans', label: 'Dans (jours)', type: 'int', width: 12, formula: (r, L) => `IF(${L('date')}${r}>=INT($H$2),${L('date')}${r}-INT($H$2),"")` },
    ],
    monthly: { dateKey: 'date', title: 'Événements par mois (3 mois passés, 5 à venir)', chartTitle: 'Événements par mois', months: 9, ahead: 5, series: [{ name: 'Événements' }, { name: 'dont en ligne', filter: (q) => q.etat === 'En ligne', extra: (D) => `${D.ref('etat')},"En ligne"` }] },
    tiles: (r, D) => [
      { label: 'ÉVÉNEMENTS', value: { f: `COUNTA(${D.ref('id')})`, v: r.length }, note: 'dans l’agenda', tone: 'navy' },
      { label: 'EN LIGNE, À VENIR', value: { f: `COUNTIF(${D.ref('etat')},"En ligne")`, v: count('En ligne') }, note: 'visibles sur le site', tone: 'green' },
      { label: 'PROGRAMMÉS', value: { f: `COUNTIF(${D.ref('etat')},"Programmé")`, v: count('Programmé') }, note: 'mise en ligne à une date choisie', tone: 'gold' },
      { label: 'BROUILLONS', value: { f: `COUNTIF(${D.ref('etat')},"Brouillon")`, v: count('Brouillon') }, note: 'pas encore visibles', tone: 'blue' },
      { label: 'TERMINÉS', value: { f: `COUNTIF(${D.ref('etat')},"Terminé")`, v: count('Terminé') }, note: 'retirés du site', tone: 'navy' },
      { label: 'PROCHAIN ÉVÉNEMENT', value: next ? next.dans : 0, format: '0" j"', note: next ? `${next.titre}` : 'aucun événement en ligne à venir', tone: next ? 'green' : 'red' },
    ],
    breakdowns: [
      { title: 'Par état', key: 'etat', labelHeader: 'État', chart: 'doughnut', synth: true, colors: [C.green, C.gold, C.blue, C.line], categories: (r) => kit.tally(r.map((q) => q.etat), states) },
      { title: 'Par lieu', key: 'lieu', labelHeader: 'Lieu', chart: 'bar', synth: true, color: C.green, categories: (r) => kit.topN(r.map((q) => q.lieu), 8) },
      { title: 'Par jour de la semaine', key: 'jour', labelHeader: 'Jour', chart: 'col', color: C.navy, categories: (r) => kit.tally(r.map((q) => q.jour), x.DAYS) },
    ],
    insights: (r) => {
      if (!r.length) return [];
      const out = [`${r.length} événement${x.plural(r.length, '', 's')} dans l’agenda : ${count('En ligne')} en ligne, ${count('Programmé')} programmé${x.plural(count('Programmé'), '', 's')}, ${count('Brouillon')} brouillon${x.plural(count('Brouillon'), '', 's')}, ${count('Terminé')} terminé${x.plural(count('Terminé'), '', 's')}.`];
      out.push(next ? `Prochain événement en ligne : « ${next.titre} » le ${Number(next.date.slice(8))} ${x.MONTHS[Number(next.date.slice(5, 7)) - 1]} ${next.date.slice(0, 4)}, dans ${next.dans} jour${x.plural(next.dans, '', 's')}.` : 'Aucun événement à venir n’est en ligne : l’agenda du site est vide.');
      const soon = upcoming.filter((q) => q.dans != null && q.dans <= 30).length;
      if (soon) out.push(`${soon} événement${x.plural(soon, '', 's')} dans les 30 prochains jours.`);
      return out;
    },
  }, ctx);
}

// ---------------------------------------------------------------- historique des actions (administrateur)
const ACTION = { connexion: 'Connexion', connexion_echec: 'Connexion refusée', deconnexion: 'Déconnexion', creer: 'Création', modifier: 'Modification', supprimer: 'Suppression', publier: 'Publication', restaurer: 'Retour en arrière', consulter: 'Consultation', envoyer: 'Envoi', noter: 'Note ajoutée', sauvegarder: 'Sauvegarde', telecharger: 'Téléchargement', essai_email: 'E-mail d’essai', mode_admin: 'Mode Admin activé', mode_normal: 'Mode Admin quitté', mode_admin_refuse: 'Mode Admin refusé', inviter: 'Invitation', fermer_sessions: 'Sessions fermées', mdp_demande: 'Mot de passe demandé', mdp_change: 'Mot de passe changé', exporter: 'Export Excel' };
const ENTITY = { contenu: 'Contenu', backups: 'Sauvegardes', system: 'Système', roles: 'Rôles', profile: 'Profil', slides: 'Slides', programmes: 'Programmes', events: 'Événements passés', agenda: 'Agenda', members: 'Équipe', 'member-categories': 'Groupes de l’équipe', partners: 'Partenaires', content: 'Textes', settings: 'Réglages', media: 'Photos', applications: 'Adhésions', messages: 'Messages', users: 'Comptes', site: 'Site', auth: 'Connexion', export: 'Fichier Excel' };
const DAY = /^\d{4}-\d{2}-\d{2}$/;

async function historique({ db, ctx, query = {} }) {
  const where = [];
  const values = [];
  const add = (sql, v) => { values.push(v); where.push(sql.replace('?', `$${values.length}`)); };
  if (/^\d+$/.test(query.user || '')) add('a.user_id = ?', Number(query.user));
  if (/^[a-z_]+$/.test(query.action || '')) add('a.action = ?', query.action);
  if (DAY.test(query.from || '')) add('a.created_at >= ?::date', query.from);
  if (DAY.test(query.to || '')) add("a.created_at < ?::date + interval '1 day'", query.to);
  const filter = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const LIMIT = 20000;
  const { rows: raw } = await db.query(`SELECT a.id, ${stamp('a.created_at')} AS created, u.full_name AS who, a.action, a.entity, a.entity_id, host(a.ip) AS ip, a.details
    FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ${filter} ORDER BY a.id DESC LIMIT ${LIMIT}`, values);
  const rows = raw.map((a) => ({ id: Number(a.id), created: a.created, jour: a.created.slice(0, 10), weekday: x.weekday(a.created), qui: a.who || (a.action === 'connexion_echec' ? 'Visiteur inconnu' : 'Compte supprimé'),
    action: ACTION[a.action] || a.action, code: a.action, element: ENTITY[a.entity] || a.entity || '', ident: a.entity_id || '', ip: a.ip || '', details: a.details && Object.keys(a.details).length ? JSON.stringify(a.details) : '' }));
  const filtered = where.length ? ' · filtré' : '';
  const refused = rows.filter((r) => r.code === 'connexion_echec').length;
  return buildInventory({
    base: 'Historique des actions', tableName: 'Historique', rows, subtitle: `${rows.length} action${x.plural(rows.length, '', 's')}${filtered}${rows.length >= LIMIT ? ` · limité aux ${LIMIT} plus récentes` : ''}`,
    confidential: 'CONFIDENTIEL : ce fichier contient des adresses IP et le détail des actions du personnel. Ne le partagez pas.',
    about: [['Contenu', 'Chaque ligne est une action enregistrée par la console : connexion, modification, publication, suppression, export… Les mots de passe ne sont jamais enregistrés.']],
    columns: [
      { key: 'id', label: 'N°', type: 'int', width: 9 }, { key: 'created', label: 'Date et heure', type: 'datetime', width: 18 }, { key: 'jour', label: 'Jour', type: 'date', width: 13 }, { key: 'weekday', label: 'Jour de la semaine', width: 16 },
      { key: 'qui', label: 'Qui', width: 26 }, { key: 'action', label: 'Action', width: 22, rules: [{ type: 'equal', value: 'Connexion refusée', color: '9B1C1C', bg: C.redSoft, bold: true }, { type: 'equal', value: 'Suppression', color: C.orange, bg: C.orangeSoft, bold: true }, { type: 'equal', value: 'Publication', color: '1E6B2E', bg: C.greenSoft, bold: true }] },
      { key: 'code', label: 'Code de l’action', width: 18 }, { key: 'element', label: 'Sur quoi', width: 22 }, { key: 'ident', label: 'Identifiant', width: 14 }, { key: 'ip', label: 'Adresse IP', width: 16 }, { key: 'details', label: 'Détails', type: 'long', width: 50 },
    ],
    monthly: { dateKey: 'created', title: 'Actions par mois (6 derniers mois)', chartTitle: 'Actions enregistrées par mois', months: 6, series: [{ name: 'Actions' }, { name: 'dont modifications', filter: (q) => q.code === 'modifier', extra: (D) => `${D.ref('code')},"modifier"` }] },
    tiles: (r, D) => [
      { label: 'ACTIONS ENREGISTRÉES', value: { f: `COUNTA(${D.ref('id')})`, v: r.length }, note: 'dans cet export', tone: 'navy' },
      { label: 'PERSONNES', value: { f: `IFERROR(SUMPRODUCT(1/COUNTIF(${D.ref('qui')},${D.ref('qui')})),0)`, v: new Set(r.map((q) => q.qui)).size }, note: 'ont agi dans la console', tone: 'blue' },
      { label: 'PUBLICATIONS', value: { f: `COUNTIF(${D.ref('code')},"publier")`, v: r.filter((q) => q.code === 'publier').length }, note: 'mises en ligne du site', tone: 'green' },
      { label: 'SUPPRESSIONS', value: { f: `COUNTIF(${D.ref('code')},"supprimer")`, v: r.filter((q) => q.code === 'supprimer').length }, note: 'éléments supprimés', tone: 'gold' },
      { label: 'CONNEXIONS REFUSÉES', value: { f: `COUNTIF(${D.ref('code')},"connexion_echec")`, v: refused }, note: 'mauvais mot de passe', tone: refused > 10 ? 'red' : 'blue' },
      { label: 'EXPORTS EXCEL', value: { f: `COUNTIF(${D.ref('code')},"exporter")`, v: r.filter((q) => q.code === 'exporter').length }, note: 'fichiers téléchargés', tone: 'navy' },
    ],
    breakdowns: [
      { title: 'Par personne (8 premières)', key: 'qui', labelHeader: 'Qui', chart: 'bar', synth: true, color: C.navy, categories: (r) => kit.topN(r.map((q) => q.qui), 8) },
      { title: 'Par type d’action (8 premiers)', key: 'action', labelHeader: 'Action', chart: 'bar', synth: true, color: C.green, categories: (r) => kit.topN(r.map((q) => q.action), 8) },
      { title: 'Par élément concerné (8 premiers)', key: 'element', labelHeader: 'Sur quoi', chart: 'bar', color: C.blue, categories: (r) => kit.topN(r.map((q) => q.element), 8) },
      { title: 'Par jour de la semaine', key: 'weekday', labelHeader: 'Jour', chart: 'col', color: C.gold, categories: (r) => kit.tally(r.map((q) => q.weekday), x.DAYS) },
    ],
    insights: (r) => {
      if (!r.length) return [];
      const top = kit.topN(r.map((q) => q.qui), 1)[0];
      const out = [`${r.length} action${x.plural(r.length, '', 's')} enregistrée${x.plural(r.length, '', 's')}, par ${new Set(r.map((q) => q.qui)).size} personne${x.plural(new Set(r.map((q) => q.qui)).size, '', 's')} ou visiteur${x.plural(new Set(r.map((q) => q.qui)).size, '', 's')}.`];
      if (top) out.push(`La personne la plus active : ${top.label} (${top.count} action${x.plural(top.count, '', 's')}).`);
      if (refused) out.push(`${refused} connexion${x.plural(refused, '', 's')} refusée${x.plural(refused, '', 's')} : à surveiller si le nombre augmente d’un coup.`);
      return out;
    },
  }, ctx);
}

module.exports = { messages, agenda, historique };
