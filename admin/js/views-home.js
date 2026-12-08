// Tableau de bord
import { h, pageHead, fmtDate } from './dom.js';
import { icon } from './icons.js';
import { get } from './api.js';
import { statusBadge } from './views-applications.js';
import { ACTIONS, ENTITIES } from './labels.js';

const card = (title, subtitle, link, ...body) => h('section', { class: 'card widget' },
  h('header', { class: 'widget-head' }, h('div', null, h('h2', null, title), subtitle && h('p', null, subtitle)), link && h('a', { href: link[0] }, link[1])),
  ...body);
const none = (text) => h('p', { class: 'widget-empty' }, text);

const alertCell = (href, name, tone, n, text) => h('a', { class: 'alert', href },
  h('span', { class: `alert-icon alert-icon--${tone}` }, icon(name)), h('span', null, h('strong', { class: typeof n === 'string' ? 'is-text' : false }, n), h('small', null, text)));

const ago = (iso) => {
  const days = Math.floor((Date.now() - new Date(iso)) / 864e5);
  return days <= 0 ? 'aujourd’hui' : days === 1 ? 'hier' : `il y a ${days} j`;
};
const inDays = (iso) => {
  const d = Math.ceil((new Date(iso.replace(' ', 'T')) - Date.now()) / 864e5);
  return d <= 0 ? 'aujourd’hui' : d === 1 ? 'demain' : `dans ${d} j`;
};

export async function homeView({ me, can }) {
  const d = await get('/dashboard');
  const fresh = d.applications?.recue || 0;
  const waiting = d.messagesToHandle || 0;
  const pending = !!d.publication && !d.publication.upToDate;
  const alerts = [
    fresh > 0 && alertCell('#/applications', 'userPlus', 'accent', fresh, `demande${fresh > 1 ? 's' : ''} d’adhésion à examiner`),
    waiting > 0 && alertCell('#/messages', 'mail', 'blue', waiting, `message${waiting > 1 ? 's' : ''} à traiter`),
    pending && !can('publier') && alertCell('#/publish', 'publish', 'accent', 'Publier le site', d.publication.published ? 'Des changements attendent' : 'Le site n’a pas encore été publié'),
    d.expiredApplications > 0 && alertCell('#/applications', 'trash', 'warn', d.expiredApplications, 'dossier(s) refusé(s) à supprimer'),
    d.photosWithoutText > 0 && alertCell('#/media', 'photo', 'warn', d.photosWithoutText, `photo${d.photosWithoutText > 1 ? 's' : ''} sans description`),
  ].filter(Boolean);
  const total = fresh + waiting + (pending ? 1 : 0);
  const today = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  const root = h('div', { class: 'home' }, pageHead(`Bonjour ${me.full_name.split(' ')[0]}`,
    `${total ? `${total} élément${total > 1 ? 's' : ''} attend${total > 1 ? 'ent' : ''} une action.` : 'Tout est à jour.'} ${today[0].toUpperCase()}${today.slice(1)}.`,
    h('div', { class: 'head-actions' },
      d.publication && h('a', { class: 'btn', href: pending ? '/apercu/' : '/', target: '_blank', rel: 'noopener noreferrer' }, icon(pending ? 'eye' : 'external'), pending ? 'Voir l’aperçu' : 'Voir le site'),
      can('publier') && pending ? h('a', { class: 'btn btn--accent', href: '#/publish' }, icon('publish'), 'Publier le site')
        : can('contenu.ecrire') && h('a', { class: 'btn btn--accent', href: '#/r/agenda/new' }, icon('plus'), 'Annoncer un événement'))));

  if (alerts.length) root.append(h('div', { class: 'card alerts' }, alerts));

  const agenda = d.upcoming && card('Agenda', 'Prochains événements annoncés', ['#/r/agenda', 'Calendrier'],
    d.upcoming.length ? h('ul', { class: 'agenda-list' }, d.upcoming.map((e) => {
      const when = new Date(e.starts_at.replace(' ', 'T'));
      return h('li', null, h('a', { href: `#/r/agenda/${e.id}` },
        h('span', { class: 'date-box', 'aria-hidden': 'true' }, h('small', null, when.toLocaleDateString('fr-FR', { month: 'short' })), h('strong', null, when.getDate())),
        h('span', { class: 'agenda-body' }, h('strong', null, e.title), h('small', null, fmtDate(when))), h('span', { class: 'pill' }, inDays(e.starts_at))));
    })) : h('div', { class: 'widget-empty' }, h('p', null, 'Aucun événement à venir.'),
      can('contenu.ecrire') && h('a', { class: 'btn btn--small', href: '#/r/agenda/new' }, icon('plus'), 'Annoncer un événement')));

  const inbox = d.recentApplications && card('Boîte de réception', 'Dernières demandes d’adhésion', ['#/applications', 'Ouvrir'],
    d.recentApplications.length ? h('ul', { class: 'feed' }, d.recentApplications.map((r) => h('li', null, h('a', { href: `#/applications/${r.id}` },
      h('span', { class: 'avatar', 'aria-hidden': 'true' }, `${r.prenom[0] || ''}${r.nom[0] || ''}`.toUpperCase()),
      h('span', { class: 'agenda-body' }, h('strong', null, `${r.prenom} ${r.nom}`), h('small', null, ago(r.created_at))), statusBadge(r.status))))) : none('Aucune demande pour le moment.'));

  const activity = d.recentActivity && card('Activité de l’équipe', 'Dernières actions', ['#/audit', 'Tout voir'],
    h('ol', { class: 'timeline' }, d.recentActivity.slice(0, 6).map((r) => h('li', null,
      h('span', null, h('strong', null, r.user_name || (r.action === 'connexion_echec' ? 'Un visiteur' : 'Un compte supprimé')), ` ${ACTIONS[r.action] || r.action} ${ENTITIES[r.entity] ?? r.entity}`), h('time', null, ago(r.created_at))))));

  const widgets = [agenda, inbox, activity].filter(Boolean);
  if (widgets.length) root.append(h('div', { class: 'columns' }, widgets));
  return root;
}
