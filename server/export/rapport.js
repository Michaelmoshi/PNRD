'use strict';
// « Rapport d'activité » du tableau de bord : une vue d'ensemble du parti (adhésions, messages, agenda, contenu du site)
// avec des points d'attention. Chaque partie n'apparaît que si le compte a le droit de la voir.
const kit = require('../xlsx/kit');
const x = require('./common');

const { C, S } = kit;

module.exports = async function rapport({ db, ctx, can }) {
  const q = async (sql, values) => (await db.query(sql, values)).rows;
  const one = async (sql) => (await q(sql))[0];
  const seeApplications = can('adhesions.lire');
  const seeMessages = can('messages.lire');
  const seeContent = can('contenu.lire');
  const months = kit.lastMonths(ctx.monthKey, 12);
  const monthly = async (table) => {
    const rows = await q(`SELECT to_char(created_at AT TIME ZONE 'Africa/Kinshasa', 'YYYY-MM') AS m, count(*)::int AS n${table === 'applications' ? ", count(*) FILTER (WHERE status = 'acceptee')::int AS ok" : ''} FROM ${table} GROUP BY 1`);
    return new Map(rows.map((r) => [r.m, r]));
  };

  const data = { points: [], tiles: [], notes: [] };
  const wb = new kit.Workbook({ title: 'Rapport d’activité · PNRD', author: ctx.who, company: 'PNRD' });
  const home = wb.sheet('Synthèse', { tab: C.navy });
  const act = wb.sheet('Activité mensuelle', { tab: C.green });
  const site = wb.sheet('Contenu du site', { tab: C.blue });
  const watch = wb.sheet('Points d’attention', { tab: C.gold });

  // ---------------------------------------------------------------- adhésions et messages
  const series = [];
  let apps = null;
  let msgs = null;
  if (seeApplications) {
    const byMonth = await monthly('applications');
    const status = Object.fromEntries((await q("SELECT status::text AS s, count(*)::int AS n FROM applications GROUP BY 1")).map((r) => [r.s, r.n]));
    const expired = (await one("SELECT count(*)::int AS n FROM applications WHERE status = 'declinee' AND status_changed_at < now() - interval '12 months'")).n;
    const total = Object.values(status).reduce((a, b) => a + b, 0);
    const pending = (status.recue || 0) + (status.en_etude || 0);
    apps = { total, pending, status, expired, thisMonth: byMonth.get(ctx.monthKey)?.n || 0, lastMonth: byMonth.get(x.addMonths(ctx.monthKey, -1))?.n || 0 };
    series.push({ name: 'Demandes d’adhésion', values: months.map((m) => byMonth.get(m.key)?.n || 0), color: C.blue });
    series.push({ name: 'dont acceptées', values: months.map((m) => byMonth.get(m.key)?.ok || 0), color: C.green });
    data.tiles.push({ label: 'DEMANDES D’ADHÉSION', value: total, note: `${apps.thisMonth} ce mois-ci (${apps.lastMonth} le mois dernier)`, tone: 'navy' });
    data.tiles.push({ label: 'ADHÉSIONS À TRAITER', value: pending, note: 'nouvelles ou en étude', tone: pending ? 'gold' : 'green' });
    if (pending) data.points.push(['Haute', 'Adhésions à traiter', `${pending} demande${x.plural(pending, '', 's')} d’adhésion ${x.plural(pending, 'attend', 'attendent')} une réponse.`, 'Menu Adhésions']);
    if (expired) data.points.push(['Moyenne', 'Dossiers refusés à supprimer', `${expired} dossier${x.plural(expired, '', 's')} refusé${x.plural(expired, '', 's')} depuis plus de 12 mois : les données personnelles ne doivent pas être gardées plus longtemps.`, 'Menu Adhésions, filtre « Refusées »']);
  }
  if (seeMessages) {
    const byMonth = await monthly('contact_messages');
    const total = Number((await one('SELECT count(*)::int AS n FROM contact_messages')).n);
    const pending = Number((await one('SELECT count(*)::int AS n FROM contact_messages WHERE NOT handled')).n);
    msgs = { total, pending, thisMonth: byMonth.get(ctx.monthKey)?.n || 0 };
    series.push({ name: 'Messages reçus', values: months.map((m) => byMonth.get(m.key)?.n || 0), color: C.gold });
    data.tiles.push({ label: 'MESSAGES REÇUS', value: total, note: `${msgs.thisMonth} ce mois-ci`, tone: 'navy' });
    data.tiles.push({ label: 'MESSAGES À TRAITER', value: pending, note: 'pas encore marqués traités', tone: pending ? 'gold' : 'green' });
    if (pending) data.points.push(['Haute', 'Messages à traiter', `${pending} message${x.plural(pending, '', 's')} de visiteurs ${x.plural(pending, 'attend', 'attendent')} une réponse.`, 'Menu Messages']);
  }

  // ---------------------------------------------------------------- contenu du site
  const sections = [];
  let events = null;
  if (seeContent) {
    const stat = async (label, table, visible, extras) => {
      const r = await one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE ${visible})::int AS online ${extras ? `, ${extras.sql}` : ''} FROM ${table}`);
      sections.push({ label, online: r.online, hidden: r.total - r.online, missing: extras ? r.missing : 0, missingText: extras?.text || '' });
      return r;
    };
    await stat('Slides de l’accueil', 'slides', 'published');
    const prog = await stat('Programmes', 'programmes', 'published', { sql: 'count(*) FILTER (WHERE image_id IS NULL)::int AS missing', text: 'sans photo' });
    const team = await stat('Équipe', 'members', 'published', { sql: 'count(*) FILTER (WHERE photo_id IS NULL)::int AS missing', text: 'sans photo' });
    await stat('Partenaires', 'partners', 'published', { sql: 'count(*) FILTER (WHERE logo_id IS NULL)::int AS missing', text: 'sans logo' });
    events = await stat('Événements passés', 'events', 'published', { sql: "count(*) FILTER (WHERE COALESCE(video_mp4, video_webm, '') = '')::int AS missing", text: 'sans vidéo' });
    const ag = (await q("SELECT to_char(starts_at, 'YYYY-MM-DD HH24:MI:SS') AS s, title, published, publish_at IS NOT NULL AS scheduled FROM agenda ORDER BY starts_at"));
    const live = ag.filter((e) => e.published && !e.scheduled && e.s.slice(0, 10) >= ctx.today);
    sections.push({ label: 'Agenda (à venir)', online: live.length, hidden: ag.filter((e) => e.s.slice(0, 10) >= ctx.today).length - live.length, missing: 0, missingText: '' });
    const next = live[0];
    const media = await one("SELECT count(*)::int AS total, count(*) FILTER (WHERE alt = '')::int AS noalt FROM media");
    data.tiles.push({ label: 'ÉVÉNEMENTS À VENIR', value: live.length, note: next ? `prochain : ${next.title}` : 'aucun événement en ligne', tone: live.length ? 'green' : 'red' });
    data.tiles.push({ label: 'PROGRAMMES EN LIGNE', value: sections.find((s) => s.label === 'Programmes').online, note: `sur ${prog.total}`, tone: 'blue' });
    data.tiles.push({ label: 'ÉQUIPE VISIBLE', value: sections.find((s) => s.label === 'Équipe').online, note: `sur ${team.total} personnes`, tone: 'blue' });
    data.tiles.push({ label: 'PHOTOS', value: media.total, note: `${media.noalt} sans description`, tone: media.noalt ? 'gold' : 'green' });

    if (!live.length) data.points.push(['Haute', 'Agenda vide', 'Aucun événement à venir n’est en ligne : la section Agenda du site affiche « Aucun événement annoncé ».', 'Menu Événements, Agenda']);
    if (team.missing) data.points.push(['Moyenne', 'Équipe sans photo', `${team.missing} personne${x.plural(team.missing, '', 's')} sans photo : leurs initiales s’affichent à la place.`, 'Menu Équipe']);
    if (prog.missing) data.points.push(['Haute', 'Programmes sans photo', `${prog.missing} programme${x.plural(prog.missing, '', 's')} sans photo (la photo est obligatoire pour l’affichage).`, 'Menu Programmes']);
    if (events.missing) data.points.push(['Moyenne', 'Événements passés sans vidéo', `${events.missing} événement${x.plural(events.missing, '', 's')} passé${x.plural(events.missing, '', 's')} sans vidéo : ${x.plural(events.missing, 'il n’apparaît', 'ils n’apparaissent')} pas sur l’accueil.`, 'Menu Événements, Événements passés']);
    if (media.noalt) data.points.push(['Moyenne', 'Photos sans description', `${media.noalt} photo${x.plural(media.noalt, '', 's')} sans texte descriptif (accessibilité).`, 'Menu Photos']);
    const hiddenTotal = sections.reduce((n, s) => n + s.hidden, 0);
    if (hiddenTotal) data.points.push(['Info', 'Éléments masqués', `${hiddenTotal} élément${x.plural(hiddenTotal, '', 's')} masqué${x.plural(hiddenTotal, '', 's')} ou en brouillon : ${x.plural(hiddenTotal, 'il n’est', 'ils ne sont')} pas visible${x.plural(hiddenTotal, '', 's')} par le public.`, 'Chaque liste de la console']);
    try {
      const status = await require('../publish').status();
      if (!status.published) data.points.push(['Haute', 'Site jamais publié', 'Le site n’a pas encore été publié depuis la console : le public ne le voit pas.', 'Menu Publication']);
      else if (!status.upToDate) data.points.push(['Haute', 'Changements non publiés', 'Des modifications attendent d’être publiées sur le site.', 'Menu Publication']);
      data.tiles.push({ label: 'SITE PUBLIÉ', value: status.published ? (status.upToDate ? 'À jour' : 'À publier') : 'Jamais', format: '@', note: status.live?.created_at ? `dernière publication : ${new Date(status.live.created_at).toLocaleDateString('fr-FR')}` : 'pas encore de publication', tone: status.published && status.upToDate ? 'green' : 'red' });
    } catch { /* l'état de la publication n'est pas essentiel au rapport */ }
  }

  // ---------------------------------------------------------------- Activité mensuelle
  act.width('A', 2.5).width('B', 18);
  for (let c = 3; c <= 14; c += 1) act.width(c, 14);
  kit.banner(act, { title: 'Activité mensuelle', subtitle: `Photo au ${ctx.stamp} · 12 derniers mois`, from: 'B', to: 'M', links: [['← Synthèse', "'Synthèse'!A1"]] });
  let r = 7;
  let monthChart = null;
  if (series.length) {
    act.merge(`B${r}:${kit.colName(2 + series.length + 1)}${r}`, 'Chiffres par mois', S.section);
    act.height(r, 24);
    r += 1;
    act.set({ r, c: 2 }, 'Mois', S.th);
    series.forEach((s, i) => act.set({ r, c: 3 + i }, s.name, S.thRight));
    act.set({ r, c: 3 + series.length }, 'Cumul de la 1re série', S.thRight);
    act.height(r, 30);
    r += 1;
    const start = r;
    let cumul = 0;
    months.forEach((m, k) => {
      act.set({ r, c: 2 }, m.label, S.td);
      series.forEach((s, i) => act.set({ r, c: 3 + i }, s.values[k], kit.tdNum('#,##0')));
      cumul += series[0].values[k];
      act.set({ r, c: 3 + series.length }, { f: k === 0 ? `C${r}` : `${kit.colName(3 + series.length)}${r - 1}+C${r}`, v: cumul }, kit.tdNum('#,##0'));
      r += 1;
    });
    const end = r - 1;
    act.set({ r, c: 2 }, 'Total', S.total);
    series.forEach((s, i) => { const L = kit.colName(3 + i); act.set({ r, c: 3 + i }, { f: `SUM(${L}${start}:${L}${end})`, v: s.values.reduce((a, b) => a + b, 0) }, kit.totalNum('#,##0')); });
    act.set({ r, c: 3 + series.length }, null, S.total);
    series.forEach((s, i) => act.rule(`${kit.colName(3 + i)}${start}:${kit.colName(3 + i)}${end}`, { type: 'bar', color: i === 0 ? '8FB8E8' : i === 1 ? 'C9DDA0' : 'F2D675' }));
    const sheet = kit.quote(act.name);
    monthChart = (from, to) => ({ type: 'col', title: 'Adhésions et messages par mois', from, to, labels: true,
      series: series.map((s, i) => ({ name: s.name, nameRef: `${sheet}!$${kit.colName(3 + i)}$${start - 1}`, cats: { ref: `${sheet}!$B$${start}:$B$${end}`, values: months.map((m) => m.label) }, vals: { ref: `${sheet}!$${kit.colName(3 + i)}$${start}:$${kit.colName(3 + i)}$${end}`, values: s.values }, color: s.color })) });
    act.chart(monthChart(`B${r + 2}`, `K${r + 19}`));
  } else {
    act.merge('B7:M8', 'Aucune donnée d’activité accessible avec ce compte.', S.note);
  }

  // ---------------------------------------------------------------- Contenu du site
  site.width('A', 2.5).width('B', 28).width('C', 12).width('D', 12).width('E', 12).width('F', 14).width('G', 14).width('H', 22);
  for (let c = 9; c <= 14; c += 1) site.width(c, 12);
  kit.banner(site, { title: 'Le contenu du site', subtitle: `Photo au ${ctx.stamp} · ce qui est visible par le public et ce qui reste à compléter`, from: 'B', to: 'M', links: [['← Synthèse', "'Synthèse'!A1"]] });
  let contentChart = null;
  if (sections.length) {
    site.merge('B7:H7', 'Section par section', S.section);
    site.height(7, 24);
    ['Section', 'En ligne', 'Masqués', 'Total', 'Part en ligne', 'À compléter', 'Détail'].forEach((h, i) => site.set({ r: 8, c: 2 + i }, h, i === 0 || i === 6 ? S.th : S.thRight));
    site.height(8, 24);
    sections.forEach((s, k) => {
      const row = 9 + k;
      const total = s.online + s.hidden;
      site.set({ r: row, c: 2 }, s.label, S.td);
      site.set({ r: row, c: 3 }, s.online, kit.tdNum('#,##0'));
      site.set({ r: row, c: 4 }, s.hidden, kit.tdNum('#,##0'));
      site.set({ r: row, c: 5 }, { f: `C${row}+D${row}`, v: total }, kit.tdNum('#,##0'));
      site.set({ r: row, c: 6 }, { f: `IFERROR(C${row}/E${row},0)`, v: total ? s.online / total : 0 }, kit.tdNum('0%'));
      site.set({ r: row, c: 7 }, s.missing, kit.tdNum('#,##0'));
      site.set({ r: row, c: 8 }, s.missing ? s.missingText : '', S.td);
    });
    const end = 8 + sections.length;
    site.set({ r: end + 1, c: 2 }, 'Total', S.total);
    ['C', 'D', 'E'].forEach((L, i) => site.set({ r: end + 1, c: 3 + i }, { f: `SUM(${L}9:${L}${end})`, v: sections.reduce((n, s) => n + (i === 0 ? s.online : i === 1 ? s.hidden : s.online + s.hidden), 0) }, kit.totalNum('#,##0')));
    site.set({ r: end + 1, c: 6 }, { f: `IFERROR(C${end + 1}/E${end + 1},0)`, v: sections.reduce((n, s) => n + s.online + s.hidden, 0) ? sections.reduce((n, s) => n + s.online, 0) / sections.reduce((n, s) => n + s.online + s.hidden, 0) : 0 }, kit.totalNum('0%'));
    site.set({ r: end + 1, c: 7 }, { f: `SUM(G9:G${end})`, v: sections.reduce((n, s) => n + s.missing, 0) }, kit.totalNum('#,##0'));
    site.set({ r: end + 1, c: 8 }, null, S.total);
    site.rule(`G9:G${end}`, { type: 'expr', formula: 'G9>0', color: C.orange, bg: C.orangeSoft, bold: true });
    site.rule(`F9:F${end}`, { type: 'bar', color: 'C9DDA0', max: 1 });
    const sheet = kit.quote(site.name);
    contentChart = (from, to) => ({ type: 'col', title: 'En ligne et masqués, par section', from, to, labels: true, stacked: true,
      series: [{ name: 'En ligne', nameRef: `${sheet}!$C$8`, cats: { ref: `${sheet}!$B$9:$B$${end}`, values: sections.map((s) => s.label) }, vals: { ref: `${sheet}!$C$9:$C$${end}`, values: sections.map((s) => s.online) }, color: C.green },
        { name: 'Masqués', nameRef: `${sheet}!$D$8`, cats: { ref: `${sheet}!$B$9:$B$${end}`, values: sections.map((s) => s.label) }, vals: { ref: `${sheet}!$D$9:$D$${end}`, values: sections.map((s) => s.hidden) }, color: C.gold }] });
    site.chart(contentChart(`B${end + 4}`, `H${end + 21}`));
  } else {
    site.merge('B7:M8', 'Le contenu du site n’est pas accessible avec ce compte.', S.note);
  }

  // ---------------------------------------------------------------- Points d'attention
  watch.width('A', 2.5).width('B', 12).width('C', 34).width('D', 90).width('E', 38);
  kit.banner(watch, { title: 'Points d’attention', subtitle: `Photo au ${ctx.stamp} · ce qui mérite une action, du plus urgent au moins urgent`, from: 'B', to: 'E', links: [['← Synthèse', "'Synthèse'!A1"]] });
  ['Priorité', 'Sujet', 'Ce qu’il faut savoir', 'Où agir dans la console'].forEach((h, i) => watch.set({ r: 7, c: 2 + i }, h, S.th));
  watch.height(7, 24);
  const order = { Haute: 0, Moyenne: 1, Info: 2 };
  data.points.sort((a, b) => order[a[0]] - order[b[0]]);
  if (!data.points.length) data.points.push(['Info', 'Tout est à jour', 'Aucun point d’attention : rien n’attend d’action pour le moment.', '']);
  data.points.forEach((p, k) => {
    const row = 8 + k;
    p.forEach((v, i) => watch.set({ r: row, c: 2 + i }, v, i === 2 ? { ...S.tdWrap, align: { h: 'left', v: 'center', wrap: true, indent: 1 } } : S.td));
    watch.height(row, 32);
  });
  const last = 7 + data.points.length;
  watch.rule(`B8:B${last}`, { type: 'equal', value: 'Haute', color: '9B1C1C', bg: C.redSoft, bold: true });
  watch.rule(`B8:B${last}`, { type: 'equal', value: 'Moyenne', color: C.orange, bg: C.orangeSoft, bold: true });
  watch.rule(`B8:B${last}`, { type: 'equal', value: 'Info', color: C.blue, bg: C.blueSoft, bold: true });

  // ---------------------------------------------------------------- Synthèse
  home.width('A', 2.5);
  for (let c = 2; c <= 13; c += 1) home.width(c, 13);
  kit.banner(home, { title: 'Rapport d’activité du parti', subtitle: `Photo au ${ctx.stamp} · par ${ctx.who}`, links: [['Activité mensuelle →', "'Activité mensuelle'!A1"], ['Contenu du site →', "'Contenu du site'!A1"], ['Points d’attention →', "'Points d’attention'!A1"], ['À propos →', "'À propos'!A1"]] });
  let h = data.tiles.length ? kit.tiles(home, 7, data.tiles) : 7;
  if (monthChart) { home.chart(monthChart(`B${h}`, `G${h + 15}`)); }
  if (contentChart) { home.chart(contentChart(`H${h}`, `M${h + 15}`)); }
  if (monthChart || contentChart) h += 17;
  if (apps && apps.total) {
    const statusRows = [['Nouvelle', apps.status.recue || 0], ['En étude', apps.status.en_etude || 0], ['Acceptée', apps.status.acceptee || 0], ['Refusée', apps.status.declinee || 0]];
    home.set('B' + h, 'Adhésions par statut', { font: { bold: true, color: C.navy } });
    statusRows.forEach(([label, n], i) => { home.set({ r: h + 1 + i, c: 2 }, label, S.td); home.set({ r: h + 1 + i, c: 3 }, n, kit.tdNum('#,##0')); });
    home.chart({ type: 'doughnut', title: 'Où en sont les demandes d’adhésion', from: `E${h}`, to: `J${h + 14}`, labels: true,
      series: [{ name: 'Statut', cats: { ref: `'Synthèse'!$B$${h + 1}:$B$${h + 4}`, values: statusRows.map((s) => s[0]) }, vals: { ref: `'Synthèse'!$C$${h + 1}:$C$${h + 4}`, values: statusRows.map((s) => s[1]) }, pointColors: [C.gold, C.blue, C.green, C.red] }] });
    h += 17;
  }
  const lines = [];
  if (apps) lines.push(`${apps.total} demande${x.plural(apps.total, '', 's')} d’adhésion au total, dont ${apps.pending} à traiter et ${apps.thisMonth} reçue${x.plural(apps.thisMonth, '', 's')} ce mois-ci.`);
  if (msgs) lines.push(`${msgs.total} message${x.plural(msgs.total, '', 's')} reçu${x.plural(msgs.total, '', 's')}, dont ${msgs.pending} à traiter.`);
  if (sections.length) {
    const online = sections.reduce((n, s) => n + s.online, 0);
    const hidden = sections.reduce((n, s) => n + s.hidden, 0);
    lines.push(`${online} élément${x.plural(online, '', 's')} de contenu en ligne sur le site, ${hidden} masqué${x.plural(hidden, '', 's')} ou en brouillon.`);
  }
  const high = data.points.filter((p) => p[0] === 'Haute').length;
  lines.push(high ? `${high} point${x.plural(high, '', 's')} d’attention prioritaire${x.plural(high, '', 's')} : voir la feuille « Points d’attention ».` : 'Aucun point d’attention prioritaire.');
  kit.insights(home, h, lines);

  kit.aboutSheet(wb, {
    title: 'Rapport d’activité', who: ctx.who, when: ctx.stamp,
    sections: [
      ['Contenu', 'Synthèse : les chiffres clés et les graphiques. Activité mensuelle : adhésions et messages sur 12 mois. Contenu du site : ce qui est en ligne et ce qui est masqué, section par section. Points d’attention : ce qui mérite une action.'],
      ['Ce que vous voyez', 'Seules les parties auxquelles votre compte donne accès sont incluses (adhésions, messages, contenu du site).'],
      ['Aucune donnée personnelle', 'Ce rapport ne contient que des totaux : ni nom, ni téléphone, ni e-mail. Pour les listes détaillées, utilisez les boutons « Exporter » des pages Adhésions, Messages et Équipe.'],
      ['Photo à la date de l’export', 'Ce fichier est une copie figée au moment de l’export : il ne se met pas à jour tout seul.'],
    ],
  });
  return { buffer: wb.write(), rows: data.tiles.length };
};
