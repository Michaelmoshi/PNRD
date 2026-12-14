'use strict';
// Classeur « Adhésions » : synthèse chiffrée, analyses (mois, statut, villes, profils, délais) et données détaillées.
const kit = require('../xlsx/kit');
const x = require('./common');

const { C } = kit;
const STATUS = { recue: 'Nouvelle', en_etude: 'En étude', acceptee: 'Acceptée', declinee: 'Refusée' };
const ORDER = ['Nouvelle', 'En étude', 'Acceptée', 'Refusée'];
const stamp = (col) => `to_char(${col} AT TIME ZONE 'Africa/Kinshasa', 'YYYY-MM-DD HH24:MI:SS')`;

module.exports = async function build({ db, ctx }) {
  const { rows: raw } = await db.query(
    `SELECT a.id, ${stamp('a.created_at')} AS created, a.status::text AS status, a.nom, a.postnom, a.prenom, a.sexe, a.ville, a.profession,
            a.telephone, a.email::text AS email, (a.piece <> '') AS piece, u.full_name AS responsable, ${stamp('a.status_changed_at')} AS changed,
            (SELECT count(*) FROM application_notes n WHERE n.application_id = a.id)::int AS notes
       FROM applications a LEFT JOIN users u ON u.id = a.assigned_to ORDER BY a.created_at DESC`);

  const ville = x.harmonizer(raw.map((r) => r.ville));
  const profession = x.harmonizer(raw.map((r) => r.profession));
  const sexe = x.harmonizer(raw.map((r) => r.sexe));
  const decided = (s) => s === 'Acceptée' || s === 'Refusée';
  const rows = raw.map((r) => {
    const statut = STATUS[r.status] || r.status;
    return {
      id: r.id, created: r.created, statut, nom: x.tidy(r.nom), postnom: x.tidy(r.postnom), prenom: x.tidy(r.prenom), sexe: sexe(r.sexe),
      ville: ville(r.ville), profession: profession(r.profession), telephone: x.tidy(r.telephone), email: x.tidy(r.email), piece: r.piece ? 'Oui' : 'Non',
      responsable: r.responsable || 'Non assignée', changed: r.changed, notes: r.notes,
      delai: decided(statut) ? Math.max(0, x.daysBetween(r.created, r.changed)) : null,
      attente: decided(statut) ? null : Math.max(0, Math.round(ctx.serial - kit.serial(r.created))),
    };
  });
  const total = rows.length;

  // ---------------------------------------------------------------- chiffres
  const count = (s) => rows.filter((r) => r.statut === s).length;
  const nouvelles = count('Nouvelle');
  const enEtude = count('En étude');
  const acceptees = count('Acceptée');
  const refusees = count('Refusée');
  const pending = nouvelles + enEtude;
  const rate = acceptees + refusees ? acceptees / (acceptees + refusees) : 0;
  const delais = rows.filter((r) => r.delai != null).map((r) => r.delai);
  const delaiMoyen = delais.length ? delais.reduce((a, b) => a + b, 0) / delais.length : 0;
  const attentes = rows.filter((r) => r.attente != null).map((r) => r.attente);
  const attenteMax = attentes.length ? Math.max(...attentes) : 0;
  const months = kit.lastMonths(ctx.monthKey, 12);
  const monthly = months.map((m) => ({ ...m, count: rows.filter((r) => r.created.startsWith(m.key)).length, accepted: rows.filter((r) => r.created.startsWith(m.key) && r.statut === 'Acceptée').length }));
  const thisMonth = monthly.at(-1).count;
  const lastMonth = monthly.at(-2).count;

  // ---------------------------------------------------------------- classeur
  const wb = new kit.Workbook({ title: 'Adhésions · PNRD', author: ctx.who, company: 'PNRD' });
  const home = wb.sheet('Synthèse', { tab: C.navy });
  const an = wb.sheet('Analyses', { tab: C.green });
  const D = kit.dataSheet(wb, {
    title: 'Demandes d’adhésion : données détaillées', subtitle: `${total} demande${total > 1 ? 's' : ''} · numéro de pièce d’identité et adresse volontairement exclus`, exportedAt: ctx.serial, tableName: 'Adhesions',
    rows,
    columns: [
      { key: 'id', label: 'N°', type: 'int', width: 8 },
      { key: 'created', label: 'Date de la demande', type: 'datetime', width: 18 },
      { key: 'statut', label: 'Statut', width: 13, rules: [
        { type: 'equal', value: 'Nouvelle', color: C.orange, bg: C.orangeSoft, bold: true }, { type: 'equal', value: 'En étude', color: C.blue, bg: C.blueSoft, bold: true },
        { type: 'equal', value: 'Acceptée', color: '1E6B2E', bg: C.greenSoft, bold: true }, { type: 'equal', value: 'Refusée', color: '9B1C1C', bg: C.redSoft, bold: true }] },
      { key: 'nom', label: 'Nom', width: 18 }, { key: 'postnom', label: 'Postnom', width: 16 }, { key: 'prenom', label: 'Prénom', width: 16 },
      { key: 'sexe', label: 'Sexe', width: 12 }, { key: 'ville', label: 'Ville ou territoire', width: 20 }, { key: 'profession', label: 'Profession', width: 22 },
      { key: 'telephone', label: 'Téléphone', width: 16 }, { key: 'email', label: 'E-mail', width: 30 }, { key: 'piece', label: 'Pièce fournie', width: 13 },
      { key: 'responsable', label: 'Responsable', width: 20 }, { key: 'changed', label: 'Dernier changement', type: 'datetime', width: 18 },
      { key: 'notes', label: 'Notes', type: 'int', width: 8 },
      { key: 'delai', label: 'Délai de traitement (jours)', type: 'num', width: 16,
        formula: (r, L) => `IF(OR(${L('statut')}${r}="Acceptée",${L('statut')}${r}="Refusée"),ROUND(${L('changed')}${r}-${L('created')}${r},1),"")` },
      { key: 'attente', label: 'Attente depuis la demande (jours)', type: 'int', width: 18,
        formula: (r, L) => `IF(OR(${L('statut')}${r}="Nouvelle",${L('statut')}${r}="En étude"),MAX(0,ROUND($H$2-${L('created')}${r},0)),"")`,
        rules: [{ type: 'expr', formula: 'AND(ISNUMBER(Q5),Q5>14)', color: '9B1C1C', bg: C.redSoft, bold: true }] },
    ],
  });
  const about = kit.aboutSheet(wb, {
    title: 'Adhésions', who: ctx.who, when: ctx.stamp,
    sections: [
      ['Contenu', 'Synthèse : les chiffres clés, les graphiques et les constats. Analyses : les tableaux détaillés (par mois, statut, ville, profil, responsable, délais). Données : une ligne par demande, avec filtres.'],
      ['Formules vivantes', 'Les nombres des feuilles Synthèse et Analyses sont des formules qui lisent la feuille Données : si vous corrigez ou filtrez une ligne, les totaux se recalculent.'],
      ['Définitions', 'À traiter = statut « Nouvelle » ou « En étude ». Taux d’acceptation = acceptées ÷ (acceptées + refusées). Délai de traitement = jours entre la demande et le dernier changement de statut, pour les demandes décidées. Attente = jours entre la demande et la date de l’export, pour les demandes encore à traiter.'],
      ['Villes et professions', 'Les écritures différentes d’un même mot (majuscules, espaces) sont regroupées, pour que les totaux soient justes.'],
      ['Ce qui n’est pas inclus', 'Le numéro de pièce d’identité et l’adresse ne sont pas exportés (seule la mention « Pièce fournie » l’est). Les notes internes ne sont pas incluses.'],
      ['Photo à la date de l’export', 'Ce fichier est une copie figée au moment de l’export : il ne se met pas à jour tout seul. Refaites un export pour des chiffres à jour.'],
    ],
    confidential: 'CONFIDENTIEL : ce fichier contient des données personnelles (noms, téléphones, e-mails). Ne le partagez pas, ne le publiez pas, et supprimez-le quand il ne sert plus.',
  });

  // ---------------------------------------------------------------- Analyses
  an.width('A', 2.5).width('B', 30).width('C', 12).width('D', 12).width('E', 14).width('F', 14).width('G', 3);
  for (let c = 8; c <= 15; c += 1) an.width(c, 11);
  kit.banner(an, { title: 'Analyses des adhésions', subtitle: `Photo au ${ctx.stamp} · ${total} demande${total > 1 ? 's' : ''} · les nombres sont des formules sur la feuille Données`, from: 'B', to: 'O', links: [['← Synthèse', "'Synthèse'!A1"], ['Données', "'Données'!A1"]] });
  const totalRef = { ref: `COUNTA(${D.ref('id')})`, value: total };
  let r = 7;
  const bm = kit.byMonth(an, { row: r, title: 'Demandes par mois (12 derniers mois)', months, total: totalRef,
    series: [{ name: 'Demandes', dateRef: D.ref('created'), counts: monthly.map((m) => m.count) }, { name: 'dont acceptées', dateRef: D.ref('created'), extra: `${D.ref('statut')},"Acceptée"`, counts: monthly.map((m) => m.accepted) }] });
  if (total) an.chart({ type: 'col', title: 'Demandes par mois', from: `H${r}`, to: `O${r + 15}`, labels: true,
    series: [{ name: 'Demandes', nameRef: bm.nameRefs[0], cats: { ref: bm.labelRef, values: bm.labels }, vals: { ref: bm.seriesRefs[0], values: monthly.map((m) => m.count) }, color: C.blue },
      { name: 'dont acceptées', nameRef: bm.nameRefs[1], cats: { ref: bm.labelRef, values: bm.labels }, vals: { ref: bm.seriesRefs[1], values: monthly.map((m) => m.accepted) }, color: C.green }] });
  r = Math.max(bm.next, r + 17);

  const st = kit.countBy(an, { row: r, title: 'Par statut', labelHeader: 'Statut', categories: kit.tally(rows.map((q) => q.statut), ORDER), dataRef: D.ref('statut'), total: totalRef, barColor: 'F2D675' });
  if (total) an.chart({ type: 'doughnut', title: 'Répartition par statut', from: `H${r}`, to: `L${r + 12}`, labels: true,
    series: [{ name: 'Statut', cats: { ref: st.labelRef, values: st.labels }, vals: { ref: st.valueRef, values: st.values }, pointColors: [C.gold, C.blue, C.green, C.red] }] });
  r = Math.max(st.next, r + 14);

  const villes = kit.topN(rows.map((q) => q.ville), 10);
  const vi = kit.countBy(an, { row: r, title: 'Par ville ou territoire (10 premières)', labelHeader: 'Ville', categories: villes, dataRef: D.ref('ville'), total: totalRef });
  if (total) an.chart({ type: 'bar', title: 'Villes les plus représentées', from: `H${r}`, to: `O${r + Math.max(12, villes.length + 4)}`, labels: true,
    series: [{ name: 'Demandes', cats: { ref: vi.labelRef, values: vi.labels }, vals: { ref: vi.valueRef, values: vi.values }, color: C.navy }] });
  r = Math.max(vi.next, r + Math.max(14, villes.length + 6));

  const sx = kit.countBy(an, { row: r, title: 'Par sexe', labelHeader: 'Sexe', categories: kit.topN(rows.map((q) => q.sexe), 4), dataRef: D.ref('sexe'), total: totalRef, barColor: 'F2D675' });
  if (total) an.chart({ type: 'doughnut', title: 'Répartition par sexe', from: `H${r}`, to: `L${r + 11}`, labels: true,
    series: [{ name: 'Sexe', cats: { ref: sx.labelRef, values: sx.labels }, vals: { ref: sx.valueRef, values: sx.values }, pointColors: [C.navy, C.gold, C.green, C.blue] }] });
  r = Math.max(sx.next, r + 13);

  const pro = kit.topN(rows.map((q) => q.profession), 8);
  const pr = kit.countBy(an, { row: r, title: 'Par profession (8 premières)', labelHeader: 'Profession', categories: pro, dataRef: D.ref('profession'), total: totalRef, barColor: 'C9DDA0' });
  if (total) an.chart({ type: 'bar', title: 'Professions les plus fréquentes', from: `H${r}`, to: `O${r + Math.max(12, pro.length + 4)}`, labels: true,
    series: [{ name: 'Demandes', cats: { ref: pr.labelRef, values: pr.labels }, vals: { ref: pr.valueRef, values: pr.values }, color: C.green }] });
  r = Math.max(pr.next, r + Math.max(14, pro.length + 6));

  const resp = kit.topN(rows.map((q) => q.responsable), 8, { empty: 'Non assignée' });
  const rp = kit.countBy(an, { row: r, title: 'Par responsable du dossier', labelHeader: 'Responsable', categories: resp, dataRef: D.ref('responsable'), total: totalRef });
  r = rp.next + 1;

  // attente des demandes à traiter, par tranche
  const tranches = [['0 à 3 jours', 0, 3], ['4 à 7 jours', 4, 7], ['8 à 14 jours', 8, 14], ['Plus de 14 jours', 15, 100000]];
  let line = kit.section(an, r, 'Attente des demandes encore à traiter', 'B', 'E');
  an.set({ r: line, c: 2 }, 'Depuis la demande', kit.S.th).set({ r: line, c: 3 }, 'Nombre', kit.S.thRight).set({ r: line, c: 4 }, 'Part', kit.S.thRight).set({ r: line, c: 5 }, '', kit.S.th);
  line += 1;
  const waitStart = line;
  tranches.forEach(([label, lo, hi]) => {
    const n = attentes.filter((a) => a >= lo && a <= hi).length;
    an.set({ r: line, c: 2 }, label, kit.S.td);
    an.set({ r: line, c: 3 }, { f: `COUNTIFS(${D.ref('attente')},">=${lo}",${D.ref('attente')},"<=${hi}")`, v: n }, kit.tdNum('#,##0'));
    an.set({ r: line, c: 4 }, { f: `IFERROR(C${line}/SUM($C$${waitStart}:$C$${waitStart + tranches.length - 1}),0)`, v: pending ? n / pending : 0 }, kit.tdNum('0.0%'));
    an.set({ r: line, c: 5 }, null, kit.S.td);
    line += 1;
  });
  an.rule(`C${waitStart}:C${line - 1}`, { type: 'bar', color: 'F4B4AE' });

  // ---------------------------------------------------------------- Synthèse
  home.width('A', 2.5);
  for (let c = 2; c <= 13; c += 1) home.width(c, 13);
  kit.banner(home, { title: 'Demandes d’adhésion', subtitle: `Photo au ${ctx.stamp} · par ${ctx.who} · ${total} demande${total > 1 ? 's' : ''} au total`, links: [['Analyses →', "'Analyses'!A1"], ['Données →', "'Données'!A1"], ['À propos →', "'À propos'!A1"]] });
  const S = (key) => D.ref(key);
  const nextRow = kit.tiles(home, 7, [
    { label: 'DEMANDES AU TOTAL', value: { f: `COUNTA(${S('id')})`, v: total }, note: `dont ${thisMonth} ce mois-ci (${lastMonth} le mois dernier)`, tone: 'navy' },
    { label: 'À TRAITER', value: { f: `COUNTIF(${S('statut')},"Nouvelle")+COUNTIF(${S('statut')},"En étude")`, v: pending }, note: `${nouvelles} nouvelle${nouvelles > 1 ? 's' : ''} · ${enEtude} en étude`, tone: pending ? 'gold' : 'green' },
    { label: 'ACCEPTÉES', value: { f: `COUNTIF(${S('statut')},"Acceptée")`, v: acceptees }, note: 'demandes validées', tone: 'green' },
    { label: 'REFUSÉES', value: { f: `COUNTIF(${S('statut')},"Refusée")`, v: refusees }, note: 'demandes déclinées', tone: 'red' },
    { label: 'TAUX D’ACCEPTATION', value: { f: `IFERROR(COUNTIF(${S('statut')},"Acceptée")/(COUNTIF(${S('statut')},"Acceptée")+COUNTIF(${S('statut')},"Refusée")),0)`, v: rate }, format: '0%', note: 'sur les demandes décidées', tone: 'blue' },
    { label: 'DÉLAI MOYEN DE TRAITEMENT', value: { f: `IFERROR(AVERAGE(${S('delai')}),0)`, v: delaiMoyen }, format: '0.0" j"', note: 'de la demande à la décision', tone: 'blue' },
    { label: 'PLUS LONGUE ATTENTE', value: { f: `IFERROR(MAX(${S('attente')}),0)`, v: attenteMax }, format: '0" j"', note: 'parmi les demandes à traiter', tone: attenteMax > 14 ? 'red' : 'blue' },
    { label: 'DEMANDES CE MOIS-CI', value: { f: `COUNTIFS(${S('created')},">="&DATE(${ctx.monthKey.slice(0, 4)},${Number(ctx.monthKey.slice(5))},1))`, v: thisMonth }, note: lastMonth ? `${thisMonth >= lastMonth ? '+' : ''}${Math.round(((thisMonth - lastMonth) / lastMonth) * 100)} % par rapport au mois dernier` : 'pas de demande le mois dernier', tone: 'navy' },
  ]);
  let h = nextRow;
  if (total) {
    home.chart({ type: 'col', title: 'Demandes par mois', from: `B${h}`, to: `G${h + 15}`, labels: true,
      series: [{ name: 'Demandes', cats: { ref: bm.labelRef, values: bm.labels }, vals: { ref: bm.seriesRefs[0], values: monthly.map((m) => m.count) }, color: C.blue },
        { name: 'dont acceptées', cats: { ref: bm.labelRef, values: bm.labels }, vals: { ref: bm.seriesRefs[1], values: monthly.map((m) => m.accepted) }, color: C.green }] });
    home.chart({ type: 'doughnut', title: 'Où en sont les demandes', from: `H${h}`, to: `M${h + 15}`, labels: true,
      series: [{ name: 'Statut', cats: { ref: st.labelRef, values: st.labels }, vals: { ref: st.valueRef, values: st.values }, pointColors: [C.gold, C.blue, C.green, C.red] }] });
    h += 17;
    home.chart({ type: 'bar', title: 'Villes les plus représentées', from: `B${h}`, to: `G${h + 15}`, labels: true,
      series: [{ name: 'Demandes', cats: { ref: vi.labelRef, values: vi.labels }, vals: { ref: vi.valueRef, values: vi.values }, color: C.navy }] });
    home.chart({ type: 'doughnut', title: 'Hommes et femmes', from: `H${h}`, to: `M${h + 15}`, labels: true,
      series: [{ name: 'Sexe', cats: { ref: sx.labelRef, values: sx.labels }, vals: { ref: sx.valueRef, values: sx.values }, pointColors: [C.navy, C.gold, C.green, C.blue] }] });
    h += 17;
  }

  const lines = [];
  if (!total) lines.push('Aucune demande d’adhésion reçue pour le moment : les tableaux et les graphiques se rempliront avec les premières demandes.');
  else {
    lines.push(`${total} demande${x.plural(total, '', 's')} au total, dont ${pending} ${x.plural(pending, 'attend', 'attendent')} encore une réponse.`);
    if (acceptees + refusees) lines.push(`Taux d’acceptation : ${x.percent(rate)} (${acceptees} acceptée${x.plural(acceptees, '', 's')} pour ${refusees} refusée${x.plural(refusees, '', 's')}), délai moyen de traitement : ${x.nb(delaiMoyen, 1)} jour${x.plural(delaiMoyen, '', 's')}.`);
    if (pending) lines.push(attenteMax > 14 ? `Attention : la demande en attente la plus ancienne date de ${attenteMax} jours. Les demandes de plus de 14 jours sont surlignées en rouge dans la feuille Données.` : `La demande en attente la plus ancienne date de ${attenteMax} jour${x.plural(attenteMax, '', 's')}.`);
    const best = x.peak(monthly);
    if (best?.count) lines.push(`Mois le plus actif sur la période : ${best.label} (${best.count} demande${x.plural(best.count, '', 's')}).`);
    const top = villes.find((v) => v.label !== 'Autres' && v.label !== 'Non renseigné');
    if (top) lines.push(`Ville la plus représentée : ${top.label} (${x.percent(top.count / total)} des demandes).`);
    const women = rows.filter((q) => /^f/i.test(q.sexe)).length;
    const known = rows.filter((q) => q.sexe !== 'Non renseigné').length;
    if (known) lines.push(`Les femmes représentent ${x.percent(women / known)} des demandes où le sexe est renseigné.`);
    const alone = rows.filter((q) => q.responsable === 'Non assignée').length;
    if (alone) lines.push(`${alone} demande${x.plural(alone, '', 's')} ${x.plural(alone, 'n’a', 'n’ont')} pas encore de responsable.`);
  }
  kit.insights(home, h, lines);
  return { buffer: wb.write() };
};
