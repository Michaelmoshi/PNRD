// Tableau de bord
import { h, pageHead, fmtDate } from './dom.js';
import { icon } from './icons.js';
import { get } from './api.js';
import { statusBadge } from './views-applications.js';
import { ACTIONS, ENTITIES } from './labels.js';
import { exportButton } from './export.js';

const card = (title, subtitle, link, ...body) => h('section', { class: 'card widget' },
  h('header', { class: 'widget-head' }, h('div', null, h('h2', null, ICONS[title] && icon(ICONS[title]), title), subtitle && h('p', null, subtitle)), link && h('a', { href: link[0] }, link[1])),
  ...body);
const ICONS = { 'Boîte de réception': 'mail', 'Brouillons en attente': 'pencil', 'Activité de l’équipe': 'clock' };
const none = (text) => h('p', { class: 'widget-empty' }, text);

const alertCell = (href, name, tone, n, text) => h('a', { class: 'alert', href },
  h('span', { class: `alert-icon alert-icon--${tone}` }, icon(name)), h('span', null, h('strong', { class: typeof n === 'string' ? 'is-text' : false }, n), h('small', null, text)));

// Histogramme par mois, une ou deux séries (SVG : les hauteurs sont des attributs, pas du style)
// before : les valeurs affichées juste avant ; sans elles, les barres poussent depuis zéro, mois après mois.
function chart(series, before) {
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs, text) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (text != null) n.textContent = text;
    return n;
  };
  const W = 600, H = 200, left = 30, bottom = 28, top = 20;
  const months = series[0].rows.map((r) => r.month);
  const max = Math.max(4, ...series.flatMap((s) => s.rows.map((r) => r.n)));
  const step = Math.ceil(max / 4), scale = step * 4;
  const y = (v) => top + (H - top - bottom) * (1 - v / scale);
  const label = (m) => new Date(`${m}-15`).toLocaleDateString('fr-FR', { month: 'short' });
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img',
    'aria-label': series.map((s) => `${s.name} par mois : ${s.rows.map((r) => `${label(r.month)} ${r.n}`).join(', ')}`).join('. ') });
  for (let i = 0; i <= 4; i += 1) {
    svg.append(el('line', { x1: left, x2: W, y1: y(i * step), y2: y(i * step), class: 'chart-grid' }), el('text', { x: 0, y: y(i * step) + 4 }, i * step));
  }
  const slot = (W - left) / months.length, width = 24, gap = 4;
  // une bande par mois, allumée sous le pointeur
  months.forEach((_m, i) => svg.append(el('rect', { x: left + slot * i + 4, width: slot - 8, y: top - 12, height: y(0) - top + 12, rx: 6, class: 'chart-band' })));
  months.forEach((month, i) => {
    const middle = left + slot * i + slot / 2;
    series.forEach((s, k) => {
      const n = s.rows[i].n;
      if (!n) return;
      const x = middle - (series.length * width + (series.length - 1) * gap) / 2 + k * (width + gap);
      const bar = el('rect', { x, width, y: y(n), height: y(0) - y(n), rx: 4, class: `chart-bar chart-bar--${s.tone}` });
      const value = el('text', { x: x + width / 2, y: y(n) - 5, 'text-anchor': 'middle', class: 'chart-value' }, n);
      svg.append(bar, value);
      const old = before ? before[k].rows[i].n : 0;
      if (old !== n && !still()) {
        const timing = { duration: 600, delay: before ? 0 : i * 90 + k * 40, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'backwards' };
        bar.animate([{ transform: `scaleY(${old / n})` }, { transform: 'scaleY(1)' }], timing);
        value.animate([{ opacity: 0 }, { opacity: 1 }], timing);
      }
    });
    svg.append(el('text', { x: middle, y: H - 6, 'text-anchor': 'middle' }, label(month)));
  });
  return svg;
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const sum = (rows) => rows.reduce((n, r) => n + r.n, 0);

// Légende et graphique. Tant que rien n'a été reçu, un exemple animé montre comment il fonctionne :
// chiffres calculés à l'écran, jamais enregistrés.
function chartBox(series) {
  const example = series.every((s) => !sum(s.rows));
  const START = [[2, 3, 6, 4, 9, 1], [1, 2, 3, 2, 5, 0]];
  const sample = (month) => series.map((s) => ({ ...s, rows: s.rows.map((r, i) => ({ month: r.month, n: START[s.tone === 'a' ? 0 : 1][i] + (i === 5 ? month[s.tone] : 0) })) }));
  const dot = (x) => h('i', { class: `chart-dot chart-dot--${x.tone}`, 'aria-hidden': 'true' });

  // Indicateur : au survol (ou au doigt, ou avec les flèches du clavier), le détail du mois
  const MONTHS = series[0].rows.length;
  let data = series;
  let active = null;
  const tip = h('div', { class: 'chart-tip', hidden: true, role: example ? false : 'status' });
  const paint = () => {
    plot.querySelectorAll('.chart-band').forEach((band, i) => band.classList.toggle('is-active', i === active));
    tip.hidden = active == null;
    if (active == null) return;
    const month = new Date(`${data[0].rows[active].month}-15`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    tip.className = `chart-tip chart-tip--${active}`;
    tip.replaceChildren(h('strong', null, month[0].toUpperCase() + month.slice(1)),
      ...data.map((x) => h('p', null, dot(x), h('span', null, x.name), h('b', null, x.rows[active].n))));
  };
  const point = (i) => { active = i == null ? null : Math.min(MONTHS - 1, Math.max(0, i)); paint(); };
  const under = (e) => {                                          // colonne sous le pointeur (le dessin fait 600 de large, marge de 30)
    const r = plot.getBoundingClientRect();
    point(Math.floor((((e.clientX - r.left) / r.width) * 600 - 30) / (570 / MONTHS)));
  };
  const plot = h('div', { class: 'chart-plot', tabindex: '0', 'aria-label': 'Détail par mois : utilisez les flèches gauche et droite',
    onpointermove: under, onpointerdown: under,
    onpointerleave: (e) => { if (e.pointerType === 'mouse') point(null); },
    onblur: () => point(null),
    onkeydown: (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (step) { e.preventDefault(); point(active == null ? MONTHS - 1 : active + step); }
      if (e.key === 'Escape') point(null);
    } }, tip);

  const box = h('div', { class: 'chart-box' });
  const legend = h('p', { class: 'chart-legend' });
  const show = (next, before) => {
    data = next;
    legend.replaceChildren(...[...data.map((x) => h('span', null, dot(x), x.name, ' ', h('strong', null, sum(x.rows)))),
      example && h('span', { class: 'pill pill--warn' }, 'Exemple')].filter(Boolean));
    plot.querySelector('svg')?.remove();
    plot.prepend(chart(data, before));
    paint();
  };
  box.append(...[legend, plot, example && h('p', { class: 'chart-note' }, 'Chiffres inventés pour montrer le graphique. Les vrais apparaîtront à la première demande ou au premier message.')].filter(Boolean));
  if (!example) { show(series); return box; }

  const extra = { a: 0, b: 0 };                                   // ce qui « arrive » pendant le mois en cours
  let current = sample(extra);
  let shown = false;
  show(current);
  if (still()) return box;
  const timer = setInterval(() => {
    if (!box.isConnected) { if (shown) clearInterval(timer); return; }
    shown = true;
    if (document.hidden) return;
    const restart = extra.a >= 10;
    if (restart) { extra.a = 0; extra.b = 0; } else { extra.a += 1; if (extra.a % 2 === 0) extra.b += 1; }
    const next = sample(extra);
    show(next, restart ? undefined : current);
    current = next;
  }, 1500);
  return box;
}

const ago = (iso) => {
  const days = Math.floor((Date.now() - new Date(iso)) / 864e5);
  return days <= 0 ? 'aujourd’hui' : days === 1 ? 'hier' : `il y a ${days} j`;
};
const inDays = (iso) => {
  const d = Math.ceil((new Date(iso.replace(' ', 'T')) - Date.now()) / 864e5);
  return d <= 0 ? 'aujourd’hui' : d === 1 ? 'demain' : `dans ${d} j`;
};

const TYPES = { agenda: 'Agenda', events: 'Événement passé', programmes: 'Programme', slides: 'Slide', members: 'Équipe', partners: 'Partenaire' };

export async function homeView({ me, can }) {
  const d = await get('/dashboard');
  const fresh = d.applications?.recue || 0;
  const waiting = d.messagesToHandle || 0;
  const pending = !!d.publication && !d.publication.upToDate;
  const drafts = d.drafts || [];
  const s = (n) => (n > 1 ? 's' : '');
  const alerts = [
    fresh > 0 && alertCell('#/applications', 'userPlus', 'accent', fresh, `demande${s(fresh)} d’adhésion à examiner`),
    waiting > 0 && alertCell('#/messages', 'mail', 'blue', waiting, `message${s(waiting)} à traiter`),
    pending && !can('publier') && alertCell('#/publish', 'publish', 'accent', 'Publier le site', d.publication.published ? 'Des changements attendent' : 'Le site n’a pas encore été publié'),
    drafts.length > 0 && alertCell(`#/r/${drafts[0].type}/${drafts[0].id}`, 'pencil', 'blue', drafts.length, `élément${s(drafts.length)} pas encore visible${s(drafts.length)}`),
    d.expiredApplications > 0 && alertCell('#/applications', 'trash', 'warn', d.expiredApplications, 'dossier(s) refusé(s) à supprimer'),
    d.photosWithoutText > 0 && alertCell('#/media', 'photo', 'warn', d.photosWithoutText, `photo${s(d.photosWithoutText)} sans description`),
  ].filter(Boolean);
  const total = fresh + waiting + (pending ? 1 : 0);
  const today = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  const head = pageHead(`Bonjour ${me.full_name.split(' ')[0]}`,
    total ? `${total} élément${s(total)} attend${total > 1 ? 'ent' : ''} une action.` : 'Tout est à jour.',
    h('div', { class: 'head-actions' },
      d.publication && h('a', { class: 'btn', href: pending ? '/apercu/' : '/', target: '_blank', rel: 'noopener noreferrer' }, icon(pending ? 'eye' : 'external'), pending ? 'Voir l’aperçu' : 'Voir le site'),
      exportButton('rapport', { label: 'Rapport Excel' }),
      can('publier') && pending ? h('a', { class: 'btn btn--accent', href: '#/publish' }, icon('publish'), 'Publier le site')
        : can('contenu.ecrire') && h('a', { class: 'btn btn--accent', href: '#/r/agenda/new' }, icon('plus'), 'Annoncer un événement')));
  head.firstChild.prepend(h('p', { class: 'overline' }, 'Administration'));
  head.firstChild.append(h('p', { class: 'today' }, `${today[0].toUpperCase()}${today.slice(1)}`));
  const root = h('div', { class: 'home' }, head);

  if (alerts.length) root.append(h('div', { class: 'card alerts' }, alerts));

  // Rythme : les chiffres du site, puis ce que le parti a reçu mois par mois
  const metric = (href, label, n) => h('a', { class: 'metric', href }, h('span', null, label), h('strong', null, n));
  const series = [
    d.applicationsByMonth && { name: 'Adhésions', tone: 'a', rows: d.applicationsByMonth },
    d.messagesByMonth && { name: 'Messages', tone: 'b', rows: d.messagesByMonth },
  ].filter(Boolean);
  const received = d.applications && Object.values(d.applications).reduce((a, b) => a + b, 0);
  const rhythm = d.content && card('Rythme du parti', 'Ce que présente le site, et ce que vous avez reçu en 6 mois', null,
    h('div', { class: 'metrics' }, metric('#/r/programmes', 'Programmes en ligne', d.content.programmes), metric('#/r/members', 'Membres de l’équipe', d.content.members),
      metric('#/r/partners', 'Partenaires affichés', d.content.partners), d.applications && metric('#/applications', 'Demandes d’adhésion', received)),
    series.length > 0 && chartBox(series));

  const agenda = d.upcoming && card('Agenda', 'Prochains événements publiés', ['#/r/agenda', 'Calendrier'],
    d.upcoming.length ? h('ul', { class: 'agenda-list' }, d.upcoming.map((e) => {
      const when = new Date(e.starts_at.replace(' ', 'T'));
      return h('li', null, h('a', { href: `#/r/agenda/${e.id}` },
        h('span', { class: 'date-box', 'aria-hidden': 'true' }, h('small', null, when.toLocaleDateString('fr-FR', { month: 'short' })), h('strong', null, when.getDate())),
        h('span', { class: 'agenda-body' }, h('strong', null, e.title), h('small', null, fmtDate(when))), h('span', { class: 'pill' }, inDays(e.starts_at))));
    })) : h('div', { class: 'widget-empty widget-empty--center' }, h('p', null, 'Aucun événement publié à venir.'),
      can('contenu.ecrire') && h('a', { class: 'btn btn--small', href: '#/r/agenda/new' }, icon('plus'), 'Annoncer un événement')));

  if (rhythm || agenda) root.append(h('div', { class: 'columns columns--wide' }, rhythm, agenda));

  const inbox = d.recentApplications && card('Boîte de réception', 'Dernières demandes d’adhésion', ['#/applications', 'Ouvrir'],
    d.recentApplications.length ? h('ul', { class: 'feed' }, d.recentApplications.map((r) => h('li', null, h('a', { href: `#/applications/${r.id}` },
      h('span', { class: 'avatar', 'aria-hidden': 'true' }, `${r.prenom[0] || ''}${r.nom[0] || ''}`.toUpperCase()),
      h('span', { class: 'agenda-body' }, h('strong', null, `${r.prenom} ${r.nom}`), h('small', null, ago(r.created_at))), statusBadge(r.status))))) : none('Aucune demande pour le moment.'));

  const waitingRoom = d.drafts && card('Brouillons en attente', 'Pas encore visibles sur le site', null,
    drafts.length ? h('ul', { class: 'feed' }, drafts.slice(0, 5).map((r) => h('li', null, h('a', { href: `#/r/${r.type}/${r.id}` },
      h('span', { class: 'agenda-body' }, h('strong', null, r.title), h('small', null, `${TYPES[r.type]} · ${r.scheduled ? 'programmé' : r.type === 'agenda' ? 'brouillon' : 'masqué'}`)),
      h('span', { class: 'pill pill--blue' }, 'Ouvrir'))))) : none('Aucun brouillon : tout ce qui est saisi est visible.'));

  const activity = d.recentActivity && card('Activité de l’équipe', 'Dernières actions', ['#/audit', 'Journal'],
    h('ol', { class: 'timeline' }, d.recentActivity.slice(0, 6).map((r) => h('li', null,
      h('span', null, h('strong', null, r.user_name || (r.action === 'connexion_echec' ? 'Un visiteur' : 'Un compte supprimé')), ` ${ACTIONS[r.action] || r.action} ${ENTITIES[r.entity] ?? r.entity}`), h('time', null, ago(r.created_at))))));

  const widgets = [inbox, waitingRoom, activity].filter(Boolean);
  if (widgets.length) root.append(h('div', { class: 'columns' }, widgets));
  return root;
}
