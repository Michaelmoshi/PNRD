'use strict';
// Export « Sauvegardes » : l'historique des copies de secours, leur poids, leur ancienneté, et ce que contient la base.
// Le fichier de sauvegarde lui-même est technique (il sert à restaurer) : ce classeur est sa version lisible.
const fs = require('fs');
const path = require('path');
const backup = require('../backup');
const kit = require('../xlsx/kit');
const x = require('./common');
const { buildInventory } = require('./inventory');

const { C, S } = kit;
const ROOT = path.join(__dirname, '..', '..');
const MAX_DAYS = 90;                                 // les copies de plus de 90 jours sont effacées (données personnelles)

// taille et nombre de fichiers d'un dossier (récursif)
function folder(dir) {
  let files = 0;
  let bytes = 0;
  const walk = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else { files += 1; try { bytes += fs.statSync(p).size; } catch { /* fichier disparu entre-temps */ } }
    }
  };
  walk(dir);
  return { files, bytes };
}

module.exports = async function sauvegardes({ db, ctx }) {
  const items = backup.list();
  const rows = items.map((b) => ({
    fichier: b.name, created: b.created_at, type: b.kind === 'auto' ? 'Automatique' : 'Manuelle', poids: Math.round((b.size / 1024 / 1024) * 100) / 100,
    anciennete: Math.max(0, Math.round((ctx.serial - kit.serial(b.created_at)) * 10) / 10),
    expire: Math.floor(kit.serial(b.created_at)) + MAX_DAYS,
  }));
  const last = rows[0];
  const totalMo = rows.reduce((n, r) => n + r.poids, 0);

  // ce que contient la base, en français (nom lisible → table, où le voir dans la console)
  const TABLES = [
    ['Demandes d’adhésion', 'applications', 'Menu Adhésions'], ['Messages reçus', 'contact_messages', 'Menu Messages'], ['Événements de l’agenda', 'agenda', 'Menu Événements, Agenda'],
    ['Personnes de l’équipe', 'members', 'Menu Équipe'], ['Programmes', 'programmes', 'Menu Programmes'], ['Partenaires', 'partners', 'Menu Partenaires'], ['Slides de l’accueil', 'slides', 'Menu Slides'],
    ['Événements passés', 'events', 'Menu Événements, Événements passés'], ['Photos et vidéos (fiches)', 'media', 'Menu Photos'], ['Textes des pages', 'content_blocks', 'Menus de la page d’accueil et Autres pages'],
    ['Réglages du site', 'settings', 'Contact, Chiffres clés, Présence sur Google'], ['Comptes de la console', 'users', 'Menu Réglages, Utilisateurs'], ['Historique des actions', 'audit_log', 'Menu Réglages, Historique'],
    ['Versions publiées du site', 'publications', 'Menu Publication'],
  ];
  const contents = [];
  for (const [label, table, where] of TABLES) contents.push({ label, where, n: Number((await db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n) });
  const size = Number((await db.query('SELECT pg_database_size(current_database())::bigint AS size')).rows[0].size);
  const photos = folder(path.join(ROOT, 'assets', 'uploads'));
  const videos = folder(path.join(ROOT, 'assets', 'uploads', 'videos'));

  const extra = (wb) => {
    const ws = wb.sheet('Contenu de la base', { tab: C.gold });
    ws.width('A', 2.5).width('B', 36).width('C', 14).width('D', 50);
    kit.banner(ws, { title: 'Ce que contient une sauvegarde', subtitle: `Au ${ctx.stamp} · base de données de ${x.nb(size / 1024 / 1024, 1)} Mo`, from: 'B', to: 'D', links: [['← Synthèse', "'Synthèse'!A1"]] });
    ws.merge('B6:D6', 'La base de données, élément par élément', S.section);
    ws.height(6, 24);
    ['Élément', 'Nombre', 'Où le voir dans la console'].forEach((h, i) => ws.set({ r: 7, c: 2 + i }, h, i === 1 ? S.thRight : S.th));
    ws.height(7, 24);
    contents.forEach((c, k) => {
      ws.set({ r: 8 + k, c: 2 }, c.label, S.td);
      ws.set({ r: 8 + k, c: 3 }, c.n, kit.tdNum('#,##0'));
      ws.set({ r: 8 + k, c: 4 }, c.where, S.td);
    });
    const end = 7 + contents.length;
    ws.set({ r: end + 1, c: 2 }, 'Total des éléments', S.total);
    ws.set({ r: end + 1, c: 3 }, { f: `SUM(C8:C${end})`, v: contents.reduce((n, c) => n + c.n, 0) }, kit.totalNum('#,##0'));
    ws.set({ r: end + 1, c: 4 }, null, S.total);
    ws.rule(`C8:C${end}`, { type: 'bar', color: '8FB8E8' });
    const f = end + 4;
    ws.merge(`B${f}:D${f}`, 'Les fichiers qui accompagnent la base', S.section);
    ws.height(f, 24);
    [['Photos et images ajoutées', photos.files, `${x.nb(photos.bytes / 1024 / 1024, 1)} Mo, copiées dans chaque sauvegarde`], ['dont vidéos', videos.files, `${x.nb(videos.bytes / 1024 / 1024, 1)} Mo, copiées à part (dossier « videos »)`]]
      .forEach(([label, n, note], k) => { ws.set({ r: f + 1 + k, c: 2 }, label, S.td); ws.set({ r: f + 1 + k, c: 3 }, n, kit.tdNum('#,##0')); ws.set({ r: f + 1 + k, c: 4 }, note, S.td); });
    // le graphique laisse de côté l'historique et les versions publiées (les dernières lignes), bien plus nombreux que le contenu
    const shown = contents.slice(0, -2);
    ws.chart({ type: 'bar', title: 'Contenu du site dans la base', from: `F7`, to: `N${7 + 22}`, labels: true,
      series: [{ name: 'Nombre', cats: { ref: `'Contenu de la base'!$B$8:$B$${7 + shown.length}`, values: shown.map((c) => c.label) }, vals: { ref: `'Contenu de la base'!$C$8:$C$${7 + shown.length}`, values: shown.map((c) => c.n) }, color: C.navy }] });
    for (let c = 6; c <= 14; c += 1) ws.width(c, 11);
  };

  return buildInventory({
    base: 'Sauvegardes', tableName: 'Sauvegardes', rows, extra,
    confidential: 'Une sauvegarde contient TOUTES les données du site, dont des données personnelles (adhésions, comptes). Gardez-les hors de cet ordinateur (clé USB, cloud) et ne les envoyez à personne.',
    about: [
      ['À quoi sert une sauvegarde ?', 'C’est une copie de secours complète : elle permet de tout remettre en place si le serveur tombe en panne ou si des données sont perdues. Elle n’est pas faite pour être lue.'],
      ['Que contient le fichier .tar.gz ?', 'Une archive avec la base de données (fichier « base.dump », format technique, illisible à l’œil) et les photos ajoutées (dossier « uploads »). Pour lire vos données, utilisez les boutons « Exporter en Excel » des pages Adhésions, Messages, Équipe, etc.'],
      ['Comment restaurer ?', 'Avec la personne qui s’occupe du serveur : arrêter le serveur, puis lancer « npm run restore -- <nom-du-fichier> --oui ». Cela remplace les données actuelles.'],
      ['Combien de temps ?', `Les ${backup.KEEP.auto} dernières sauvegardes automatiques et les ${backup.KEEP.manuel} dernières manuelles sont gardées, et aucune n’est conservée plus de ${MAX_DAYS} jours (données personnelles). La colonne « Effacée le » donne la date prévue.`],
      ['Où sont-elles ?', backup.dir()],
    ],
    columns: [
      { key: 'fichier', label: 'Fichier de sauvegarde', width: 46 }, { key: 'created', label: 'Faite le', type: 'datetime', width: 18 },
      { key: 'type', label: 'Type', width: 14, rules: [{ type: 'equal', value: 'Manuelle', color: C.blue, bg: C.blueSoft, bold: true }] },
      { key: 'poids', label: 'Poids (Mo)', type: 'num', width: 12 },
      { key: 'anciennete', label: 'Il y a (jours)', type: 'num', width: 13, formula: (r, L) => `MAX(0,ROUND($H$2-${L('created')}${r},1))` },
      { key: 'expire', label: 'Effacée le', type: 'date', width: 14, formula: (r, L) => `INT(${L('created')}${r})+${MAX_DAYS}` },
    ],
    monthly: { dateKey: 'created', title: 'Sauvegardes par mois (6 derniers mois)', chartTitle: 'Sauvegardes par mois', months: 6, series: [{ name: 'Sauvegardes' }, { name: 'dont automatiques', filter: (q) => q.type === 'Automatique', extra: (D) => `${D.ref('type')},"Automatique"` }] },
    tiles: (r, D) => [
      { label: 'SAUVEGARDES GARDÉES', value: { f: `COUNTA(${D.ref('fichier')})`, v: r.length }, note: 'copies de secours disponibles', tone: r.length ? 'navy' : 'red' },
      { label: 'DERNIÈRE SAUVEGARDE', value: last ? { f: `MIN(${D.ref('anciennete')})`, v: last.anciennete } : 0, format: '0.0" j"', note: last ? `faite il y a ${x.nb(last.anciennete, 1)} jour${x.plural(last.anciennete, '', 's')}` : 'aucune sauvegarde', tone: !last ? 'red' : last.anciennete > 2 ? 'gold' : 'green' },
      { label: 'POIDS TOTAL', value: { f: `SUM(${D.ref('poids')})`, v: totalMo }, format: '#,##0.0" Mo"', note: 'espace occupé par les copies', tone: 'blue' },
      { label: 'POIDS MOYEN', value: { f: `IFERROR(AVERAGE(${D.ref('poids')}),0)`, v: r.length ? totalMo / r.length : 0 }, format: '#,##0.0" Mo"', note: 'par sauvegarde', tone: 'blue' },
      { label: 'AUTOMATIQUES', value: { f: `COUNTIF(${D.ref('type')},"Automatique")`, v: r.filter((q) => q.type === 'Automatique').length }, note: `une par jour, les ${backup.KEEP.auto} dernières gardées`, tone: 'green' },
      { label: 'MANUELLES', value: { f: `COUNTIF(${D.ref('type')},"Manuelle")`, v: r.filter((q) => q.type === 'Manuelle').length }, note: 'faites avec « Sauvegarder maintenant »', tone: 'navy' },
      { label: 'ÉLÉMENTS DANS LA BASE', value: contents.reduce((n, c) => n + c.n, 0), note: `${x.nb(size / 1024 / 1024, 1)} Mo de base de données`, tone: 'navy' },
      { label: 'PHOTOS ET VIDÉOS', value: photos.files, note: `${x.nb(photos.bytes / 1024 / 1024, 1)} Mo sur le disque`, tone: 'blue' },
    ],
    breakdowns: [
      { title: 'Par type', key: 'type', labelHeader: 'Type', chart: 'doughnut', synth: true, colors: [C.green, C.blue], categories: (r) => kit.tally(r.map((q) => q.type), ['Automatique', 'Manuelle']) },
    ],
    insights: (r) => {
      if (!r.length) return ['Aucune sauvegarde pour le moment : cliquez sur « Sauvegarder maintenant » dans la console.'];
      const out = [`${r.length} sauvegarde${x.plural(r.length, '', 's')} gardée${x.plural(r.length, '', 's')}, ${x.nb(totalMo, 1)} Mo au total. La dernière date d’il y a ${x.nb(last.anciennete, 1)} jour${x.plural(last.anciennete, '', 's')}.`];
      if (last.anciennete > 2) out.push('Attention : la dernière sauvegarde a plus de 2 jours. La sauvegarde automatique ne se fait que lorsque le serveur est allumé.');
      out.push(`La base contient ${x.nb(contents.reduce((n, c) => n + c.n, 0))} éléments (feuille « Contenu de la base ») et ${photos.files} photo${x.plural(photos.files, '', 's')} ou vidéo${x.plural(photos.files, '', 's')}.`);
      return out;
    },
  }, ctx);
};
