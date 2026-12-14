'use strict';
// Moteur commun des classeurs « liste + analyse » : Synthèse (chiffres, graphiques, constats), Analyses, Données, À propos.
const kit = require('../xlsx/kit');
const x = require('./common');

const { C } = kit;

/**
 * spec : {
 *   title, base, tableName, rows, columns,
 *   tiles: (rows, D) => [{ label, value: { f, v }, format?, note?, tone? }],
 *   breakdowns: [{ title, key, labelHeader, chart: 'doughnut' | 'bar' | null, synth?: true, color?, categories: (rows) => [{ label, count, other? }] }],
 *   insights: (rows) => [texte],
 *   about: [[titre, texte]], confidential?: texte, subtitle?
 * }
 */
function buildInventory(spec, ctx) {
  const { rows } = spec;
  const total = rows.length;
  const wb = new kit.Workbook({ title: `${spec.base} · PNRD`, author: ctx.who, company: 'PNRD' });
  const home = wb.sheet('Synthèse', { tab: C.navy });
  const an = wb.sheet('Analyses', { tab: C.green });
  const D = kit.dataSheet(wb, { title: `${spec.base} : données détaillées`, subtitle: spec.subtitle || `${total} ligne${x.plural(total, '', 's')}`, columns: spec.columns, rows, tableName: spec.tableName || 'Donnees', exportedAt: ctx.serial });
  if (spec.extra) spec.extra(wb);                    // feuilles supplémentaires, avant « À propos »
  kit.aboutSheet(wb, {
    title: spec.base, who: ctx.who, when: ctx.stamp, confidential: spec.confidential,
    sections: [
      ['Contenu', 'Synthèse : les chiffres clés, les graphiques et les constats. Analyses : les tableaux détaillés. Données : une ligne par élément, avec filtres.'],
      ['Formules vivantes', 'Les nombres des feuilles Synthèse et Analyses sont des formules qui lisent la feuille Données : si vous corrigez ou filtrez une ligne, les totaux se recalculent.'],
      ...(spec.about || []),
      ['Photo à la date de l’export', 'Ce fichier est une copie figée au moment de l’export : il ne se met pas à jour tout seul. Refaites un export pour des chiffres à jour.'],
    ],
  });

  // ---------------------------------------------------------------- Analyses
  an.width('A', 2.5).width('B', 32).width('C', 12).width('D', 12).width('E', 16).width('F', 14).width('G', 3);
  for (let c = 8; c <= 15; c += 1) an.width(c, 11);
  kit.banner(an, { title: `Analyses : ${spec.base.toLowerCase()}`, subtitle: `Photo au ${ctx.stamp} · ${total} ligne${x.plural(total, '', 's')} · les nombres sont des formules sur la feuille Données`, from: 'B', to: 'O', links: [['← Synthèse', "'Synthèse'!A1"], ['Données', "'Données'!A1"]] });
  const totalRef = { ref: `COUNTA(${D.ref(spec.columns[0].key)})`, value: total };
  const made = [];
  const synthCharts = [];                       // graphiques repris sur la Synthèse : (from, to) => options
  let r = 7;
  if (spec.monthly) {
    const m = spec.monthly;
    const months = kit.lastMonths(m.ahead ? x.addMonths(ctx.monthKey, m.ahead) : ctx.monthKey, m.months || 12);
    const series = m.series.map((s) => ({ name: s.name, dateRef: D.ref(m.dateKey), extra: s.extra ? s.extra(D) : undefined,
      counts: months.map((mm) => rows.filter((q) => String(q[m.dateKey]).startsWith(mm.key) && (!s.filter || s.filter(q))).length) }));
    const bm = kit.byMonth(an, { row: r, title: m.title, months, series });
    const chart = (from, to) => ({ type: 'col', title: m.chartTitle || m.title, from, to, labels: true,
      series: series.map((s, i) => ({ name: s.name, nameRef: bm.nameRefs[i], cats: { ref: bm.labelRef, values: bm.labels }, vals: { ref: bm.seriesRefs[i], values: s.counts }, color: m.colors?.[i] || [C.blue, C.green][i] })) });
    if (series.some((s) => s.counts.some(Boolean))) {            // pas de graphique vide
      an.chart(chart(`H${r}`, `O${r + 15}`));
      synthCharts.push(chart);
    }
    r = Math.max(bm.next, r + 17);
  }
  for (const b of spec.breakdowns) {
    const cats = b.categories(rows);
    const t = kit.countBy(an, { row: r, title: b.title, labelHeader: b.labelHeader, categories: cats, dataRef: D.ref(b.key), total: totalRef, barColor: b.barColor });
    const tall = Math.max(13, cats.length + 5);
    const sum = cats.reduce((n, c) => n + c.count, 0);
    if (b.chart && sum) {
      const colors = b.colors || kit.colorsFor(cats.length);
      an.chart({ type: b.chart, title: b.chartTitle || b.title, from: `H${r}`, to: `${b.chart === 'bar' || b.chart === 'col' ? 'O' : 'L'}${r + tall - 1}`, labels: true,
        series: [{ name: b.labelHeader, cats: { ref: t.labelRef, values: t.labels }, vals: { ref: t.valueRef, values: t.values }, color: b.color || C.blue, pointColors: colors }] });
    }
    made.push({ b, t, cats, sum });
    r = Math.max(t.next, r + (b.chart && sum ? tall + 1 : 0));
  }

  // ---------------------------------------------------------------- Synthèse
  home.width('A', 2.5);
  for (let c = 2; c <= 13; c += 1) home.width(c, 13);
  kit.banner(home, { title: spec.base, subtitle: `Photo au ${ctx.stamp} · par ${ctx.who} · ${total} ligne${x.plural(total, '', 's')}`, links: [['Analyses →', "'Analyses'!A1"], ['Données →', "'Données'!A1"], ['À propos →', "'À propos'!A1"]] });
  let h = kit.tiles(home, 7, spec.tiles(rows, D));
  for (const m of made.filter((q) => q.b.synth && q.b.chart && q.sum)) {
    synthCharts.push((from, to) => ({ type: m.b.chart, title: m.b.chartTitle || m.b.title, from, to, labels: true,
      series: [{ name: m.b.labelHeader, cats: { ref: m.t.labelRef, values: m.t.labels }, vals: { ref: m.t.valueRef, values: m.t.values }, color: m.b.color || C.blue, pointColors: m.b.colors || kit.colorsFor(m.cats.length) }] }));
  }
  for (let i = 0; i < synthCharts.length; i += 2) {
    synthCharts.slice(i, i + 2).forEach((chart, k) => home.chart(chart(`${k === 0 ? 'B' : 'H'}${h}`, `${k === 0 ? 'G' : 'M'}${h + 15}`)));
    h += 17;
  }
  const lines = spec.insights(rows);
  kit.insights(home, h, lines.length ? lines : ['Aucune donnée pour le moment : les tableaux et les graphiques se rempliront au fil du temps.']);
  return { buffer: wb.write(), rows: total };
}

const yesNo = (v) => (v ? 'Oui' : 'Non');
const count = (rows, fn) => rows.filter(fn).length;

module.exports = { buildInventory, yesNo, count };
