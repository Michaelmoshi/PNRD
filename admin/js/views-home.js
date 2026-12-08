// Tableau de bord
import { h, pageHead, fmtDate } from './dom.js';
import { icon } from './icons.js';
import { get } from './api.js';
import { statusBadge } from './views-applications.js';
import { ACTIONS, ENTITIES } from './labels.js';

const card = (title, subtitle, link, ...body) => h('section', { class: 'card widget' },
  h('header', { class: 'widget-head' }, h('div', null, h('h2', null, ICONS[title] && icon(ICONS[title]), title), subtitle && h('p', null, subtitle)), link && h('a', { href: link[0] }, link[1])),
  ...body);
const ICONS = { 'Boîte de réception': 'mail', 'Brouillons en attente': 'pencil', 'Activité de l’équipe': 'clock' };
const none = (text) => h('p', { class: 'widget-empty' }, text);

const alertCell = (href, name, tone, n, text) => h('a', { class: 'alert', href },
  h('span', { class: `alert-icon alert-icon--${tone}` }, icon(name)), h('span', null, h('strong', { class: typeof n === 'string' ? 'is-text' : false }, n), h('small', null, text)));

// Histogramme par mois, une ou deux séries (SVG : les hauteurs sont des attributs, pas du style).
// before : les valeurs affichées juste avant ; seules les barres qui changent bougent.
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
  months.forEach((month, i) => {
    const middle = left + slot * i + slot / 2;
    series.forEach((s, k) => {
      const n = s.rows[i].n;
      if (!n) return;
      const x = middle - (series.length * width + (series.length - 1) * gap) / 2 + k * (width + gap);
      const bar = el('rect', { x, width, y: y(n), height: y(0) - y(n), rx: 4, class: `chart-bar chart-bar--${s.tone}` });
      bar.append(el('title', {}, `${s.name}, ${label(month)} : ${n}`));
      svg.append(bar, el('text', { x: x + width / 2, y: y(n) - 5, 'text-anchor': 'middle', class: 'chart-value' }, n));
      const old = before?.find((b) => b.name === s.name)?.rows.find((r) => r.month === month)?.n || 0;
      if (old !== n && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        bar.animate([{ transform: `scaleY(${old / n})` }, { transform: 'scaleY(1)' }], { duration: 450, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
      }
    });
    svg.append(el('text', { x: middle, y: H - 6, 'text-anchor': 'middle' }, label(month)));
  });
  return svg;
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

// Le tableau de bord se met à jour tout seul tant qu'il est affiché
export async function homeView(ctx) {
  let data = await get('/dashboard');
  const root = h('div', { class: 'home' }, draw(ctx, data));
  let shown = false;
  const timer = setInterval(async () => {
    if (!root.isConnected) { if (shown) clearInterval(timer); return; }
    shown = true;
    if (document.hidden || root.contains(document.activeElement)) return;       // on ne déplace rien sous les doigts
    let next;
    try { next = await get('/dashboard'); } catch { return; }
    if (JSON.stringify(next) === JSON.stringify(data)) return;
    const previous = data;
    data = next;
    root.replaceChildren(...draw(ctx, data, previous));
    window.dispatchEvent(new Event('content-changed'));                        // pastilles du menu et cloche
  }, data.demo ? 3000 : 20000);
  return root;
}

function draw({ me, can }, d, previous) {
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
      can('publier') && pending ? h('a', { class: 'btn btn--accent', href: '#/publish' }, icon('publish'), 'Publier le site')
        : can('contenu.ecrire') && h('a', { class: 'btn btn--accent', href: '#/r/agenda/new' }, icon('plus'), 'Annoncer un événement')));
  head.firstChild.prepend(h('p', { class: 'overline' }, 'Administration'));
  head.firstChild.append(h('p', { class: 'today' }, `${today[0].toUpperCase()}${today.slice(1)}`));
  const parts = [head];
  if (d.demo) parts.push(h('p', { class: 'notice' }, 'Démonstration : données inventées, une nouvelle demande arrive toutes les 6 secondes. Vos vraies données ne sont pas touchées.'));

  if (alerts.length) parts.push(h('div', { class: 'card alerts' }, alerts));

  // Rythme : les chiffres du site, puis ce que le parti a reçu mois par mois
  const metric = (href, label, n) => h('a', { class: 'metric', href }, h('span', null, label), h('strong', null, n));
  const sum = (rows) => rows.reduce((n, r) => n + r.n, 0);
  const series = [
    d.applicationsByMonth && { name: 'Adhésions', tone: 'a', rows: d.applicationsByMonth },
    d.messagesByMonth && { name: 'Messages', tone: 'b', rows: d.messagesByMonth },
  ].filter(Boolean);
  const received = d.applications && Object.values(d.applications).reduce((a, b) => a + b, 0);
  const rhythm = d.content && card('Rythme du parti', 'Ce que présente le site, et ce que vous avez reçu en 6 mois', null,
    h('div', { class: 'metrics' }, metric('#/r/programmes', 'Programmes en ligne', d.content.programmes), metric('#/r/members', 'Membres de l’équipe', d.content.members),
      metric('#/r/partners', 'Partenaires affichés', d.content.partners), d.applications && metric('#/applications', 'Demandes d’adhésion', received)),
    series.length > 0 && h('div', { class: 'chart-box' },
      h('p', { class: 'chart-legend' }, series.map((x) => h('span', null, h('i', { class: `chart-dot chart-dot--${x.tone}`, 'aria-hidden': 'true' }), x.name, ' ', h('strong', null, sum(x.rows))))),
      chart(series, previous && [
        { name: 'Adhésions', rows: previous.applicationsByMonth || [] }, { name: 'Messages', rows: previous.messagesByMonth || [] }])));

  const agenda = d.upcoming && card('Agenda', 'Prochains événements publiés', ['#/r/agenda', 'Calendrier'],
    d.upcoming.length ? h('ul', { class: 'agenda-list' }, d.upcoming.map((e) => {
      const when = new Date(e.starts_at.replace(' ', 'T'));
      return h('li', null, h('a', { href: `#/r/agenda/${e.id}` },
        h('span', { class: 'date-box', 'aria-hidden': 'true' }, h('small', null, when.toLocaleDateString('fr-FR', { month: 'short' })), h('strong', null, when.getDate())),
        h('span', { class: 'agenda-body' }, h('strong', null, e.title), h('small', null, fmtDate(when))), h('span', { class: 'pill' }, inDays(e.starts_at))));
    })) : h('div', { class: 'widget-empty widget-empty--center' }, h('p', null, 'Aucun événement publié à venir.'),
      can('contenu.ecrire') && h('a', { class: 'btn btn--small', href: '#/r/agenda/new' }, icon('plus'), 'Annoncer un événement')));

  if (rhythm || agenda) parts.push(h('div', { class: 'columns columns--wide' }, rhythm, agenda));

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
  if (widgets.length) parts.push(h('div', { class: 'columns' }, widgets));
  return parts;
}
