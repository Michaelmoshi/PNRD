// Agenda : calendrier du mois, événements du mois, état de chacun (brouillon, programmé, en ligne)
import { h, clear, pageHead, fmtDate } from './dom.js';
import { icon } from './icons.js';
import { get } from './api.js';
import { exportButton } from './export.js';

// Date choisie dans le calendrier, reprise par le formulaire d'ajout
let waiting = null;
export const prefill = {
  set: (v) => { waiting = v; },
  take: () => { const v = waiting || {}; waiting = null; return v; },
};

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// « aujourd'hui » à Kinshasa, comme sur le serveur
export const todayInKinshasa = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Kinshasa' }).format(new Date());

export function agendaState(r) {
  if (r.publish_at) return { key: 'scheduled', label: 'Programmé', tone: 'warn', detail: `En ligne le ${fmtDate(r.publish_at.replace(' ', 'T'))}` };
  if (!r.published) return { key: 'draft', label: 'Brouillon', tone: 'off' };
  if (r.starts_at.slice(0, 10) < todayInKinshasa()) return { key: 'past', label: 'Terminé', tone: 'off' };
  return { key: 'online', label: 'En ligne', tone: 'ok' };
}
export const statePill = (r) => {
  const s = agendaState(r);
  return h('span', { class: `pill pill--${s.tone}`, title: s.detail || false }, s.label);
};

// Calendrier ou liste : on revient à la vue d'où l'on vient après un enregistrement
let lastView = 'calendrier';
export const agendaHome = () => (lastView === 'liste' ? '#/r/agenda/liste' : '#/r/agenda');
export const agendaView = (id) => { if (id === 'liste' || !id) lastView = id ? 'liste' : 'calendrier'; if (id === 'calendrier') lastView = 'calendrier'; return lastView; };

export const agendaTabs = (current) => h('nav', { class: 'tabs', 'aria-label': 'Affichage' },
  h('a', { href: '#/r/agenda', 'aria-current': current === 'calendrier' ? 'page' : false }, 'Calendrier'),
  h('a', { href: '#/r/agenda/liste', 'aria-current': current === 'liste' ? 'page' : false }, 'Liste'));

let month = null;                                           // mois affiché, conservé pendant la session
export const showMonth = (date) => { const [y, m] = date.split('-').map(Number); month = new Date(y, m - 1, 1); };

export async function calendarView({ can }) {
  const rows = await get('/agenda');
  const today = todayInKinshasa();
  if (!month) showMonth(today);
  const write = can('contenu.ecrire');
  const holder = h('div', { class: 'agenda-layout' });
  const move = (delta) => { month = new Date(month.getFullYear(), month.getMonth() + delta, 1); draw(); };

  const draw = () => {
    const title = month.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    const inMonth = rows.filter((r) => r.starts_at.startsWith(iso(month).slice(0, 7)));
    const offset = (month.getDay() + 6) % 7;                 // la semaine commence le lundi
    const weeks = Math.ceil((offset + new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()) / 7);
    const days = Array.from({ length: weeks * 7 }, (_, i) => new Date(month.getFullYear(), month.getMonth(), 1 - offset + i));

    const day = (d) => {
      const key = iso(d);
      const long = d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
      return h('li', { class: `day${d.getMonth() !== month.getMonth() ? ' is-out' : ''}${key === today ? ' is-today' : ''}` },
        write ? h('a', { class: 'day-number', href: '#/r/agenda/new', 'aria-label': `Ajouter un événement le ${long}`, title: 'Ajouter un événement ce jour', onclick: () => prefill.set({ starts_at: `${key}T10:00` }) }, d.getDate())
          : h('span', { class: 'day-number' }, d.getDate()),
        rows.filter((r) => r.starts_at.startsWith(key)).map((e) => {
          const s = agendaState(e);
          return h('a', { class: `day-event is-${s.key}`, href: `#/r/agenda/${e.id}`, title: `${e.title} (${s.label})` }, h('b', null, e.starts_at.slice(11, 16)), ' ', h('span', null, e.title));
        }));
    };

    clear(holder).append(
      h('div', { class: 'card calendar' },
        h('header', { class: 'calendar-head' }, h('h2', null, title[0].toUpperCase() + title.slice(1)),
          h('div', { class: 'calendar-nav' },
            h('button', { type: 'button', class: 'btn btn--small', onclick: () => { showMonth(today); draw(); } }, 'Aujourd’hui'),
            h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Mois précédent', onclick: () => move(-1) }, icon('left')),
            h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Mois suivant', onclick: () => move(1) }, icon('right')))),
        h('div', { class: 'calendar-week', 'aria-hidden': 'true' }, ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map((d) => h('span', null, d))),
        h('ol', { class: 'calendar-grid' }, days.map(day)),
        h('p', { class: 'calendar-legend' }, [['online', 'En ligne'], ['scheduled', 'Programmé'], ['draft', 'Brouillon ou terminé']].map(([k, label]) => h('span', null, h('i', { class: `legend-dot is-${k}`, 'aria-hidden': 'true' }), label)))),
      h('section', { class: 'card widget' },
        h('header', { class: 'widget-head' }, h('div', null, h('h2', null, 'Ce mois-ci'), h('p', null, `${inMonth.length} événement${inMonth.length > 1 ? 's' : ''}`))),
        inMonth.length ? h('ul', { class: 'agenda-list' }, inMonth.map((e) => h('li', null, h('a', { href: `#/r/agenda/${e.id}` },
          h('span', { class: 'date-box', 'aria-hidden': 'true' }, h('small', null, month.toLocaleDateString('fr-FR', { month: 'short' })), h('strong', null, Number(e.starts_at.slice(8, 10)))),
          h('span', { class: 'agenda-body' }, h('strong', null, e.title), h('small', null, [e.starts_at.slice(11, 16), e.location].filter(Boolean).join(' · '))),
          statePill(e)))))
          : h('p', { class: 'widget-empty' }, write ? 'Rien ce mois-ci. Cliquez sur un jour du calendrier pour ajouter un événement.' : 'Rien ce mois-ci.')));
  };
  draw();
  return h('div', null,
    pageHead('Agenda', write ? 'Cliquez sur un jour pour y ajouter un événement.' : 'Les rendez-vous du parti.',
      h('div', { class: 'head-actions' }, exportButton('agenda'), write && h('a', { class: 'btn btn--accent', href: '#/r/agenda/new' }, icon('plus'), 'Ajouter un événement')), ['#/', 'Tableau de bord']),
    agendaTabs('calendrier'), holder);
}
