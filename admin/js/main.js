// Console PNRD : barre latérale, barre du haut (recherche, créer, alertes, compte), navigation (#/...) et droits
import { h, clear, toast, ask, dirty, field } from './dom.js';
import { icon } from './icons.js';
import { get, post, ApiError } from './api.js';
import { homeView } from './views-home.js';
import { profileView } from './views-account.js';
import { applicationsView, messagesView } from './views-applications.js';
import { loginView, forgotView, resetView } from './views-login.js';
import { usersView, rolesView } from './views-admin.js';
import { auditView, backupsView, configView } from './views-system.js';
import { publishView } from './views-publish.js';
import { resourceView, settingsView, mediaView } from './views-content.js';
import { textView, pageTextsView } from './views-text.js';
import { PAGES_MENU, sectionById, sectionOfBlock, textHref } from './sections.js';
import { createSearch } from './search.js';

const app = document.getElementById('app');
let me = null;

const can = (perm) => !!me && (me.permissions.includes('*') || me.permissions.includes(perm));

// Menu : peu de lignes, des sous-menus à ouvrir. « Le site » suit la page d'accueil de haut en bas (admin/js/sections.js).
const content = (id, label) => ({ ...sectionById(id), perm: 'contenu.lire', ...(label && { label }) });
const NAV = [
  { id: 'home', href: '#/', label: 'Tableau de bord', icon: 'grid' },
  { group: 'Le site' },
  content('slides'),
  { key: 'presentation', label: 'Présentation', icon: 'star', children: [content('apropos'), content('vision'), content('chiffres')] },
  content('programmes'),
  { key: 'evenements', label: 'Événements', icon: 'calendar', children: [content('agenda'), content('events')] },
  content('contact'),
  content('members'),
  content('partners'),
  { key: 'pages', label: 'Autres pages', icon: 'text', children: PAGES_MENU.map((s) => content(s.id)) },
  { group: 'Reçus' },
  { id: 'applications', href: '#/applications', label: 'Adhésions', icon: 'userPlus', perm: 'adhesions.lire', badge: true },
  { id: 'messages', href: '#/messages', label: 'Messages', icon: 'mail', perm: 'messages.lire', badge: true },
  { group: 'Gestion' },
  { id: 'publish', href: '#/publish', label: 'Publication', icon: 'publish', perm: 'contenu.lire', badge: true },
  { id: 'media', href: '#/media', label: 'Photos', icon: 'photo', perm: 'contenu.lire' },
  { key: 'reglages', label: 'Réglages', icon: 'gear', children: [
    { id: 'google', href: '#/settings/google', label: 'Présence sur Google', perm: 'contenu.lire' },
    { id: 'users', href: '#/users', label: 'Utilisateurs', perm: '*' },
    { id: 'roles', href: '#/roles', label: 'Rôles & permissions', perm: '*' },
    { id: 'audit', href: '#/audit', label: 'Historique', perm: '*' },
    { id: 'backups', href: '#/backups', label: 'Sauvegardes', perm: '*' },
    { id: 'config', href: '#/config', label: 'Configuration', perm: '*' },
  ] },
];
const LEAVES = NAV.flatMap((n) => n.children || [n]);
const parentOf = (id) => NAV.find((n) => n.children?.some((c) => c.id === id));

// Raccourcis de la barre du bas sur téléphone (le reste est dans « Menu »)
const TABS = ['home', 'agenda', 'applications', 'media'];
const TAB_LABEL = { home: 'Accueil', agenda: 'Agenda', applications: 'Adhésions', media: 'Photos' };

const CREATE = [
  { href: '#/r/agenda/new', label: 'Un événement dans l’agenda', icon: 'calendar', perm: 'contenu.ecrire' },
  { href: '#/r/events/new', label: 'Une vidéo d’événement', icon: 'video', perm: 'contenu.ecrire' },
  { href: '#/r/members/new', label: 'Une personne dans l’équipe', icon: 'userPlus', perm: 'contenu.ecrire' },
  { href: '#/r/programmes/new', label: 'Un programme', icon: 'programme', perm: 'contenu.ecrire' },
  { href: '#/r/partners/new', label: 'Un partenaire', icon: 'partner', perm: 'contenu.ecrire' },
  { href: '#/r/slides/new', label: 'Une grande photo', icon: 'slides', perm: 'contenu.ecrire' },
];

const ROUTES = [
  [/^$/, () => 'home', (_m, ctx) => homeView(ctx)],
  [/^r\/(slides|programmes|events|agenda|members|partners|member-categories)(?:\/(new|calendrier|liste|\d+))?$/, (m) => (m[1] === 'member-categories' ? 'members' : m[1]), (m, ctx) => resourceView(m[1], m[2], ctx)],
  [/^content\/([\w-]+)\/([\w-]+)$/, (m) => sectionOfBlock(m[1], m[2])?.id, (m, ctx) => textView(m[1], m[2], ctx)],
  [/^page\/([\w-]+)$/, (m) => m[1], (m) => pageTextsView(m[1])],
  [/^settings(?:\/([\w-]+))?$/, (m) => m[1] || 'contact', (m, ctx) => settingsView(m[1], ctx)],
  [/^media$/, () => 'media', () => mediaView()],
  [/^publish$/, () => 'publish', (_m, ctx) => publishView(ctx)],
  [/^applications(?:\/(\d+))?$/, () => 'applications', (m, ctx) => applicationsView(m[1], ctx)],
  [/^messages$/, () => 'messages', (_m, ctx) => messagesView(ctx)],
  [/^account$/, () => 'account', (_m, ctx) => profileView(ctx)],
  [/^users(?:\/(new|\d+))?$/, () => 'users', (m, ctx) => usersView(m[1], ctx)],
  [/^roles$/, () => 'roles', () => rolesView()],
  [/^audit$/, () => 'audit', () => auditView()],
  [/^backups$/, () => 'backups', () => backupsView()],
  [/^config$/, () => 'config', () => configView()],
];

// ------------------------------------------------------------ menus déroulants de la barre du haut
let openMenu = null;
function closeMenu(refocus) {
  if (!openMenu) return;
  openMenu.pop.hidden = true;
  openMenu.button.setAttribute('aria-expanded', 'false');
  if (refocus) openMenu.button.focus();
  openMenu = null;
}
function dropdown(button, pop) {
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-haspopup', 'true');
  button.addEventListener('click', () => {
    const was = openMenu?.button === button;
    closeMenu();
    if (was) return;
    pop.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    openMenu = { button, pop };
  });
  pop.addEventListener('click', (e) => { if (e.target.closest('a')) closeMenu(); });
  return h('div', { class: 'dropdown' }, button, pop);
}

const brand = () => h('a', { href: '#/', class: 'brand' }, h('img', { src: '/assets/logo/logo-pnrd.jpeg', alt: '', width: '44', height: '44' }),
  h('span', null, h('strong', null, 'PNRD'), h('small', null, 'Console du site')));

const initials = (n) => n.split(/\s+/).filter(Boolean).map((w) => w[0].toUpperCase()).slice(0, 2).join('');

function navItem(item) {
  return h('a', { href: item.href, class: 'nav-link', 'data-nav': item.id, title: item.label, onclick: () => setDrawerMenu(false) }, item.icon && icon(item.icon), h('span', { class: 'nav-label' }, item.label),
    item.badge && h('span', { class: 'nav-badge', 'data-badge': item.id, hidden: true }));
}

// Un seul sous-menu ouvert à la fois
function openGroup(key) {
  for (const group of document.querySelectorAll('.nav-parent')) {
    const open = group.dataset.group === key;
    group.querySelector('button').setAttribute('aria-expanded', String(open));
    group.querySelector('.nav-sub').hidden = !open;
  }
}

function navGroup(item, children) {
  const sub = h('div', { class: 'nav-sub', id: `sub-${item.key}`, hidden: true }, children.map((c) => navItem({ ...c, icon: null })));   // sans icône : le trait suffit
  const button = h('button', { type: 'button', class: 'nav-link', title: item.label, 'aria-expanded': 'false', 'aria-controls': sub.id, onclick: () => {
    const reduced = document.body.classList.contains('is-collapsed') && matchMedia('(min-width: 901px)').matches;
    if (reduced) document.querySelector('.collapse').click();                  // menu replié : on le déplie d'abord
    openGroup(!reduced && button.getAttribute('aria-expanded') === 'true' ? null : item.key);
    sub.scrollIntoView({ block: 'nearest' });
  } }, icon(item.icon), h('span', { class: 'nav-label' }, item.label), icon('down', 'nav-chevron'));
  return h('div', { class: 'nav-parent', 'data-group': item.key }, button, sub);
}

function sidebar() {
  const nav = h('nav', { 'aria-label': 'Navigation principale' });
  const allowed = (n) => !n.perm || can(n.perm);
  let pending = null;
  for (const item of NAV) {
    if (item.group) { pending = item.group; continue; }
    const children = item.children?.filter(allowed);
    if (item.children ? !children.length : !allowed(item)) continue;
    if (pending) { nav.append(h('p', { class: 'nav-group' }, pending)); pending = null; }
    nav.append(children ? navGroup(item, children) : navItem(item));
  }
  const collapse = h('button', { type: 'button', class: 'collapse', 'aria-pressed': String(localStorage.getItem('menu') === 'replie'), onclick: () => {
    const on = document.body.classList.toggle('is-collapsed');
    localStorage.setItem('menu', on ? 'replie' : '');
    collapse.setAttribute('aria-pressed', String(on));
  } }, icon('collapse'), h('span', { class: 'nav-label' }, 'Replier le menu'));
  return h('aside', { class: 'side', id: 'side' }, brand(),
    h('button', { type: 'button', class: 'side-close', 'aria-label': 'Fermer le menu', onclick: () => setDrawerMenu(false) }, icon('close')),
    nav, collapse);
}

function setDrawerMenu(open) {
  document.body.classList.toggle('menu-open', open);
  for (const b of document.querySelectorAll('[data-open-menu]')) b.setAttribute('aria-expanded', String(open));
  if (open) document.querySelector('#side .nav-link')?.focus();
}

function topbar() {
  const menuBtn = h('button', { type: 'button', class: 'top-icon menu-btn', 'aria-label': 'Ouvrir le menu', 'data-open-menu': true, 'aria-expanded': 'false', onclick: () => setDrawerMenu(true) }, icon('menu'));
  const creates = CREATE.filter((c) => can(c.perm));
  const create = creates.length > 0 && dropdown(
    h('button', { type: 'button', class: 'btn btn--accent btn--create' }, icon('plus'), h('span', null, 'Créer')),
    h('div', { class: 'menu', hidden: true }, h('p', { class: 'menu-title' }, 'Ajouter…'), creates.map((c) => h('a', { href: c.href }, icon(c.icon), c.label))));
  const bell = dropdown(
    h('button', { type: 'button', class: 'top-icon', id: 'bell', 'aria-label': 'Notifications' }, icon('bell'), h('span', { class: 'bell-count', hidden: true })),
    h('div', { class: 'menu menu--wide', id: 'bell-menu', hidden: true }, h('p', { class: 'menu-empty' }, 'Rien à signaler.')));
  const account = dropdown(
    h('button', { type: 'button', class: 'account', id: 'account-btn' }, h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(me.full_name)),
      h('span', { class: 'account-text' }, h('strong', null, me.full_name), h('small', null, me.elevated ? 'Mode Admin' : me.role_label)), icon('down')),
    h('div', { class: 'menu', hidden: true }, h('a', { href: '#/account' }, icon('user'), 'Mon profil'),
      me.can_elevate && !me.elevated && h('button', { type: 'button', onclick: () => { closeMenu(); elevate(); } }, icon('shield'), 'Passer en mode Admin'),
      me.elevated && h('button', { type: 'button', onclick: () => { closeMenu(); drop(); } }, icon('shield'), 'Quitter le mode Admin'),
      h('a', { href: '/', target: '_blank', rel: 'noopener noreferrer' }, icon('external'), 'Voir le site'),
      h('a', { href: 'aide.html', target: '_blank', rel: 'noopener' }, icon('text'), 'Mode d’emploi'),
      h('button', { type: 'button', onclick: logout }, icon('logout'), 'Se déconnecter')));
  return h('header', { class: 'topbar' }, menuBtn, createSearch({ can }), h('div', { class: 'top-actions' }, create, bell, account));
}

function layout() {
  const main = h('main', { id: 'main', tabindex: '-1' });
  const strip = h('div', { id: 'strip', class: 'strip', hidden: true },
    h('p', null, icon('clock'), h('span', null, 'Des changements ne sont pas encore sur le site.')),
    h('div', { class: 'strip-actions' },
      h('a', { class: 'btn btn--small btn--quiet', href: '/apercu/', target: '_blank', rel: 'noopener noreferrer' }, 'Voir l’aperçu'),
      can('publier') && h('a', { class: 'btn btn--small btn--accent', href: '#/publish' }, 'Publier')));
  const tabs = h('nav', { class: 'tabbar', 'aria-label': 'Raccourcis' },
    LEAVES.filter((n) => TABS.includes(n.id) && (!n.perm || can(n.perm))).map((n) => h('a', { href: n.href, class: 'tab-link', 'data-nav': n.id },
      icon(n.icon), h('span', null, TAB_LABEL[n.id]), n.badge && h('span', { class: 'nav-badge', 'data-badge': n.id, hidden: true }))),
    h('button', { type: 'button', class: 'tab-link', 'data-open-menu': true, 'aria-expanded': 'false', onclick: () => setDrawerMenu(true) }, icon('menu'), h('span', null, 'Menu')));
  document.body.classList.toggle('is-collapsed', localStorage.getItem('menu') === 'replie');
  clear(app).append(
    h('a', { class: 'skip', href: '#main', onclick: (e) => { e.preventDefault(); main.focus(); } }, 'Aller au contenu'),
    h('div', { class: 'shell' }, sidebar(), h('div', { class: 'scrim', onclick: () => setDrawerMenu(false) }), h('div', { class: 'page' }, topbar(), elevationBar(), strip, main)),
    tabs);
}

// ------------------------------------------------------------ mode Admin temporaire
let elevationTimer = null;
function elevationBar() {
  clearInterval(elevationTimer);
  if (!me.elevated) return null;
  const end = new Date(me.elevated_until).getTime();
  const left = h('span');
  const tick = () => {
    const min = Math.ceil((end - Date.now()) / 60000);
    if (min <= 0) { clearInterval(elevationTimer); toast('Le mode Admin est terminé'); show(); return; }
    left.textContent = `Mode Admin actif, encore ${min} min.`;
  };
  tick();
  elevationTimer = setInterval(tick, 15000);
  return h('div', { class: 'elevation', role: 'status' }, h('p', null, icon('shield'), left),
    h('button', { type: 'button', class: 'btn btn--small', onclick: drop }, 'Quitter le mode Admin'));
}

function elevate() {
  const input = h('input', { type: 'password', autocomplete: 'current-password' });
  const wrap = field('Votre mot de passe', input, { help: 'Le mode Admin dure 30 minutes.' });
  const close = () => { dlg.close(); dlg.remove(); };
  const dlg = h('dialog', { class: 'dialog dialog--small' }, h('form', { onsubmit: async (e) => {
    e.preventDefault();
    try { await post('/auth/elevate', { password: input.value }); } catch (err) { wrap.setError(err.message); input.value = ''; input.focus(); return; }
    close();
    toast('Mode Admin activé');
    await show();
  } }, h('h2', null, 'Passer en mode Admin'), wrap,
  h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn', onclick: close }, 'Annuler'), h('button', { type: 'submit', class: 'btn btn--primary' }, 'Activer'))));
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  document.body.append(dlg);
  dlg.showModal();
}

async function drop() {
  await post('/auth/drop');
  dirty.on = false;
  if (/^#\/(users|roles|audit|backups|config)/.test(location.hash)) location.hash = '#/';
  await show();
}

export async function logout() {
  try { await post('/auth/logout'); } catch { /* deja deconnecte */ }
  dirty.on = false;
  me = null;
  location.hash = '#/';
  show();
}

// Pastilles du menu, cloche et bandeau « à publier »
let current = '';
async function refreshStatus() {
  if (!me) return;
  let d;
  try { d = await get('/dashboard'); } catch { return; }          // ces indicateurs ne sont pas essentiels
  const fresh = d.applications?.recue || 0;
  const waiting = d.messagesToHandle || 0;
  const pending = !!d.publication && !d.publication.upToDate;
  const strip = document.getElementById('strip');
  if (strip) strip.hidden = !pending || current === 'publish' || current === 'home';
  for (const [id, n] of [['applications', fresh], ['messages', waiting], ['publish', pending ? '!' : 0]]) {
    for (const b of document.querySelectorAll(`[data-badge="${id}"]`)) { b.hidden = !n; b.textContent = n || ''; }
  }
  const alerts = [
    fresh && ['#/applications', 'userPlus', `${fresh} demande${fresh > 1 ? 's' : ''} d’adhésion à examiner`],
    waiting && ['#/messages', 'mail', `${waiting} message${waiting > 1 ? 's' : ''} à traiter`],
    pending && ['#/publish', 'publish', 'Des changements attendent d’être publiés'],
  ].filter(Boolean);
  const count = document.querySelector('.bell-count');
  if (!count) return;
  count.hidden = !alerts.length;
  count.textContent = fresh + waiting + (pending ? 1 : 0);
  clear(document.getElementById('bell-menu')).append(h('p', { class: 'menu-title' }, 'Notifications'),
    ...(alerts.length ? alerts.map(([href, ic, text]) => h('a', { href }, icon(ic), text)) : [h('p', { class: 'menu-empty' }, 'Rien à signaler.')]));
}

async function route() {
  const main = document.getElementById('main');
  if (!main) return;
  dirty.on = false;
  closeMenu();
  setDrawerMenu(false);
  const hash = location.hash.replace(/^#\/?/, '').split('?')[0];
  const found = ROUTES.map(([re, id, fn]) => [re.exec(hash), id, fn]).find(([m]) => m);
  current = found ? found[1](found[0]) : '';
  for (const a of document.querySelectorAll('[data-nav]')) {
    const on = a.dataset.nav === current;
    a.classList.toggle('is-current', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  const parent = parentOf(current);
  openGroup(parent?.key);                                                       // le sous-menu de la page affichée est ouvert
  for (const g of document.querySelectorAll('.nav-parent')) g.classList.toggle('has-current', g.dataset.group === parent?.key);
  document.querySelector('.side a.nav-link.is-current')?.scrollIntoView({ block: 'nearest' });   // l'entrée ouverte reste visible dans le menu
  const loading = setTimeout(() => clear(main).append(h('div', { class: 'loading', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), 'Chargement…')), 150);
  try {
    const node = found ? await found[2](found[0], { me, can, logout, reload: show }) : h('p', null, 'Cette page n’existe pas.');
    addSectionTexts(node, current);
    // le fil d'Ariane reprend le sous-menu : Tableau de bord > Événements > Agenda
    if (parent) node.querySelector?.('.crumbs a[href="#/"]')?.after(icon('right'), h('span', { class: 'crumb-group' }, parent.label));
    if (location.hash.replace(/^#\/?/, '').split('?')[0] !== hash) return;          // on a change de page entre-temps
    setBackground(false);
    clear(main).append(node);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return;
    setBackground(false);
    clear(main).append(h('div', { class: 'notice notice--error' }, e instanceof ApiError && e.status === 403 ? 'Votre compte ne permet pas d’ouvrir cette page.' : e.message),
      h('p', null, h('button', { type: 'button', class: 'btn', onclick: route }, 'Réessayer')));
  } finally { clearTimeout(loading); }
  const panel = main.querySelector('.panel');
  setBackground(!!panel);
  if (panel) (panel.querySelector('input:not([type=checkbox]), textarea, select') || panel).focus({ preventScroll: true });
  else { window.scrollTo(0, 0); main.focus({ preventScroll: true }); }
  refreshStatus();
}

// Écrans de liste et de réglages : les textes de la section sont à portée de main, sous le titre
function addSectionTexts(node, id) {
  const section = sectionById(id);
  const head = node.querySelector?.('.page-head');
  if (!section?.blocks.length || !head || !/^#\/(r|settings)\//.test(section.href)) return;
  head.after(h('div', { class: 'section-texts', role: 'group', 'aria-label': 'Textes de cette section sur le site' },
    h('p', null, 'Textes sur le site'),
    section.blocks.map(([page, key, label]) => h('a', { class: 'text-chip', href: textHref(page, key) }, icon('pencil'), label))));
}

// Panneau latéral ouvert : le reste de la console n'est plus actif
function setBackground(blocked) {
  document.body.classList.toggle('has-panel', blocked);
  for (const el of document.querySelectorAll('.side, .topbar, .strip, .tabbar')) el.toggleAttribute('inert', blocked);
}

const resetToken = () => location.hash.match(/^#\/reinitialiser\/([a-f0-9]{64})$/)?.[1];

async function show() {
  const token = resetToken();                                     // lien reçu par e-mail
  try { me = token ? null : await get('/auth/me'); } catch { me = null; }
  if (!me) {
    document.body.className = '';
    const view = token ? resetView(token) : location.hash === '#/mot-de-passe-oublie' ? forgotView() : loginView(async () => { await show(); });
    clear(app).append(view);
    view.querySelector('input')?.focus();
    return;
  }
  layout();
  await route();
}

// Quitter un formulaire modifie : on demande d'abord
document.addEventListener('click', async (e) => {
  if (openMenu && !e.target.closest('.dropdown')) closeMenu();
  const link = e.target.closest?.('a[href^="#/"]');
  if (!link || !dirty.on) return;
  e.preventDefault();
  if (await ask({ title: 'Quitter sans enregistrer ?', text: 'Vos changements sur cette page seront perdus.', yes: 'Quitter la page', no: 'Rester ici', danger: true })) {
    dirty.on = false;
    location.hash = link.getAttribute('href');
  }
}, true);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  if (openMenu) return closeMenu(true);
  if (document.body.classList.contains('menu-open')) return setDrawerMenu(false);
  document.querySelector('.panel-close')?.click();
});
window.addEventListener('beforeunload', (e) => { if (dirty.on) e.preventDefault(); });
window.addEventListener('unhandledrejection', (e) => {            // erreur d'un bouton : message clair plutot que rien
  if (e.reason instanceof ApiError && e.reason.status === 401) return;
  toast(e.reason?.message || 'Une erreur est survenue', 'error');
});
window.addEventListener('hashchange', () => { if (me && !resetToken()) route(); else show(); });
window.addEventListener('content-changed', refreshStatus);
window.addEventListener('session-expired', () => { if (me) { me = null; dirty.on = false; toast('Vous avez été déconnecté. Reconnectez-vous.', 'error'); show(); } });
show();
