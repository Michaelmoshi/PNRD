// Accès (utilisateurs, rôles et permissions) et historique des actions
import { h, clear, toast, field, toggle, back, pageHead, empty, ask, dirty, fmtDate } from './dom.js';
import { icon } from './icons.js';
import { get, post, patch, del } from './api.js';
import { ACTIONS, ENTITIES } from './labels.js';

const initials = (n) => n.split(/\s+/).filter(Boolean).map((w) => w[0].toUpperCase()).slice(0, 2).join('');
const roleBadge = (u) => h('span', { class: `pill${u.role === 'admin' ? ' pill--blue' : ''}` }, u.role_label);

// Lien à transmettre quand aucun e-mail réel ne part
function showLink(name, link) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'text', readonly: true, value: link, 'aria-label': 'Lien à transmettre' });
    const done = () => { dlg.close(); dlg.remove(); resolve(); };
    const dlg = h('dialog', { class: 'dialog dialog--small' },
      h('h2', null, `Lien pour ${name}`),
      h('p', null, 'Aucun serveur d’e-mail n’est configuré : copiez ce lien et envoyez-le vous-même à la personne (WhatsApp, SMS…). Elle choisira son mot de passe. Valable 72 heures.'),
      input,
      h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn', onclick: done }, 'Fermer'),
        h('button', { type: 'button', class: 'btn btn--primary', onclick: async () => {
          input.select();
          try { await navigator.clipboard.writeText(link); toast('Lien copié'); } catch { toast('Sélectionnez le lien et copiez-le'); }
        } }, 'Copier le lien')));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

const announce = async (r, name) => (r.sent ? toast(`Lien envoyé par e-mail à ${name}`) : showLink(name, r.link));

// ------------------------------------------------------------ utilisateurs
export async function usersView(id, ctx) {
  const list = await userList(ctx);
  return id ? h('div', null, list, await userPanel(id, ctx)) : list;
}

async function userList({ me }) {
  const [users, roles] = await Promise.all([get('/users'), get('/roles')]);
  const holder = h('div');
  let filter = '', role = '', query = '';
  const draw = () => {
    const shown = users.filter((u) => (!filter || u.active === (filter === 'on')) && (!role || u.role === role)
      && (!query || `${u.full_name} ${u.email}`.toLowerCase().includes(query)));
    clear(holder).append(shown.length ? h('ul', { class: 'rows rows--flush' }, shown.map((u) => h('li', null,
      h('a', { class: `row${u.active ? '' : ' is-off'}`, href: `#/users/${u.id}` },
        h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(u.full_name)),
        h('span', { class: 'row-body' }, h('strong', null, u.full_name, u.id === me.id && ' (vous)'), h('span', null, u.email),
          h('span', { class: 'tags' }, roleBadge(u), u.can_elevate && h('span', { class: 'pill pill--warn' }, 'Mode Admin possible'), !u.active && h('span', { class: 'pill' }, 'Désactivé'))),
        h('span', { class: 'row-meta' }, u.last_login_at ? `Vu le ${fmtDate(u.last_login_at)}` : 'Jamais connecté'),
        h('span', { class: 'row-action' }, icon('pencil'), h('span', null, 'Modifier'))))))
      : empty('search', 'Aucun compte', 'Essayez un autre filtre.'));
  };
  const count = (v) => (v ? users.filter((u) => u.active === (v === 'on')).length : users.length);
  const tabs = h('div', { class: 'tabs', role: 'group', 'aria-label': 'Filtrer les comptes' }, [['', 'Tous'], ['on', 'Actifs'], ['off', 'Désactivés']].map(([v, label]) =>
    h('button', { type: 'button', 'aria-pressed': String(v === ''), onclick: (e) => {
      filter = v;
      for (const b of tabs.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
      draw();
    } }, label, h('span', { class: 'count' }, count(v)))));
  draw();
  return h('div', null,
    pageHead('Utilisateurs', 'Les personnes qui peuvent se connecter à la console.', h('a', { class: 'btn btn--accent', href: '#/users/new' }, icon('plus'), 'Ajouter un utilisateur'), ['#/', 'Tableau de bord']),
    tabs,
    h('div', { class: 'card card--list' },
      h('div', { class: 'toolbar' },
        h('div', { class: 'search' }, icon('search'), h('input', { type: 'search', placeholder: 'Nom ou e-mail…', 'aria-label': 'Chercher un compte', oninput: (e) => { query = e.target.value.trim().toLowerCase(); draw(); } })),
        h('select', { 'aria-label': 'Filtrer par rôle', onchange: (e) => { role = e.target.value; draw(); } }, h('option', { value: '' }, 'Tous les rôles'), roles.map((r) => h('option', { value: r.code }, r.label)))),
      holder));
}

async function userPanel(id, { me }) {
  const isNew = id === 'new';
  const [roles, user] = await Promise.all([get('/roles'), isNew ? null : get(`/users/${id}`)]);
  const u = user || { full_name: '', email: '', role: 'gestionnaire', can_elevate: false, active: true };
  const self = !isNew && u.id === me.id;
  const changed = () => { dirty.on = true; };

  const name = h('input', { type: 'text', value: u.full_name, autocomplete: 'off', oninput: changed });
  const email = h('input', { type: 'email', value: u.email, autocomplete: 'off', oninput: changed });
  const role = h('select', { disabled: self }, roles.map((r) => h('option', { value: r.code, selected: r.code === u.role }, r.label)));
  const elevate = toggle('Peut passer en mode Admin', u.can_elevate, changed);
  const active = toggle('Compte actif', u.active, changed);
  elevate.input.disabled = self;
  active.input.disabled = self;
  const elevateField = h('div', { class: 'field' }, elevate,
    h('p', { class: 'help' }, 'La personne travaille avec son rôle, et peut passer en Admin pendant 30 minutes en retapant son mot de passe.'));
  const sync = () => { elevateField.hidden = role.value === 'admin'; };
  role.addEventListener('change', () => { changed(); sync(); });
  sync();

  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn btn--primary' }, isNew ? 'Créer le compte' : 'Enregistrer');
  const form = h('form', { class: 'form panel-form', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = '';
    submit.disabled = true;
    const data = { full_name: name.value.trim(), email: email.value.trim(), role: role.value, can_elevate: role.value !== 'admin' && elevate.input.checked };
    try {
      if (isNew) {
        const r = await post('/users', data);
        dirty.on = false;
        await announce(r, data.full_name);
      } else {
        await patch(`/users/${id}`, { ...data, active: active.input.checked });
        dirty.on = false;
        toast('Compte enregistré');
      }
      location.hash = '#/users';
    } catch (err) { error.textContent = err.message; } finally { submit.disabled = false; }
  } },
  h('div', { class: 'panel-body' },
    h('div', { class: 'panel-main' }, field('Prénom et nom', name), field('Adresse e-mail', email),
      isNew && h('p', { class: 'help' }, 'Vous ne choisissez pas de mot de passe : la personne recevra un lien pour créer le sien.'),
      self && h('p', { class: 'notice' }, 'C’est votre compte : vos droits ne peuvent être modifiés que par un autre administrateur.'),
      error),
    h('div', { class: 'panel-side' }, field('Rôle', role), elevateField, !isNew && h('div', { class: 'field' }, active),
      !isNew && h('div', { class: 'field' }, h('p', { class: 'help' }, u.last_login_at ? `Dernière connexion : ${fmtDate(u.last_login_at)}` : 'Jamais connecté.'),
        h('button', { type: 'button', class: 'btn', disabled: !u.active, onclick: async () => {
          if (!(await ask({ title: 'Envoyer un lien de mot de passe ?', text: `${u.full_name} pourra choisir un nouveau mot de passe.`, yes: 'Créer le lien' }))) return;
          await announce(await post(`/users/${id}/invite`), u.full_name);
        } }, icon('lock'), 'Nouveau mot de passe')))),
  h('div', { class: 'savebar' }, h('a', { class: 'btn', href: '#/users' }, 'Annuler'), submit));

  return h('div', { class: 'overlay' }, h('a', { class: 'overlay-back', href: '#/users', tabindex: '-1', 'aria-hidden': 'true' }),
    h('section', { class: 'panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'panel-title', tabindex: '-1' },
      h('header', { class: 'panel-head' }, h('div', null, h('span', { class: 'pill pill--blue' }, isNew ? 'Nouveau' : 'Modification'),
        h('h2', { id: 'panel-title' }, isNew ? 'Ajouter un utilisateur' : u.full_name), h('p', null, 'Chaque changement est inscrit à l’historique.')),
        h('a', { class: 'icon-btn panel-close', href: '#/users', 'aria-label': 'Fermer' }, icon('close'))),
      form));
}

// ------------------------------------------------------------ rôles et permissions
function askRoleName() {
  return new Promise((resolve) => {
    const input = h('input', { type: 'text', maxlength: '60' });
    const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    const dlg = h('dialog', { class: 'dialog dialog--small' }, h('form', { onsubmit: (e) => { e.preventDefault(); done(input.value.trim()); } },
      h('h2', null, 'Nouveau rôle'), field('Nom du rôle', input, { help: 'Par exemple : Secrétariat, Communication.' }),
      h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn', onclick: () => done('') }, 'Annuler'), h('button', { type: 'submit', class: 'btn btn--primary' }, 'Créer'))));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(''); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

export async function rolesView() {
  const root = h('div');
  const draw = async () => {
    const [roles, permissions] = await Promise.all([get('/roles'), get('/permissions')]);
    const boxes = new Map();                                          // `${idRole}:${droit}` -> case
    const box = (r, p) => {
      const input = h('input', { type: 'checkbox', checked: r.code === 'admin' || r.permissions.includes(p.code), disabled: r.code === 'admin',
        'aria-label': `${r.label} : ${p.label}`, onchange: () => {
          dirty.on = true;
          // « modifier » suppose « voir »
          if (input.checked && p.needs) boxes.get(`${r.id}:${p.needs}`).checked = true;
          if (!input.checked) for (const q of permissions.filter((x) => x.needs === p.code)) boxes.get(`${r.id}:${q.code}`).checked = false;
        } });
      boxes.set(`${r.id}:${p.code}`, input);
      return h('td', null, input);
    };
    const groups = [...new Set(permissions.map((p) => p.group))];
    const table = h('table', { class: 'matrix' },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Droit'), roles.map((r) => h('th', { scope: 'col' }, h('strong', null, r.label), h('small', null, `${r.users} compte${r.users > 1 ? 's' : ''}`),
        !r.system && h('button', { type: 'button', class: 'icon-btn icon-btn--danger', 'aria-label': `Supprimer le rôle ${r.label}`, title: 'Supprimer ce rôle', onclick: async () => {
          if (!(await ask({ title: `Supprimer le rôle « ${r.label} » ?`, text: r.users ? 'Changez d’abord le rôle des comptes concernés.' : 'Aucun compte ne l’utilise.', yes: 'Supprimer', danger: true }))) return;
          await del(`/roles/${r.id}`);
          dirty.on = false;
          toast('Rôle supprimé');
          await draw();
        } }, icon('trash')))))),
      h('tbody', null, groups.map((g) => [
        h('tr', { class: 'matrix-group' }, h('th', { colspan: String(roles.length + 1), scope: 'colgroup' }, g)),
        permissions.filter((p) => p.group === g).map((p) => h('tr', null, h('th', { scope: 'row' }, p.label), roles.map((r) => box(r, p))))]),
      h('tr', { class: 'matrix-group' }, h('th', { colspan: String(roles.length + 1), scope: 'colgroup' }, 'Réservé à l’Administrateur')),
      ['Gérer les utilisateurs et les rôles', 'Historique, système et réglages techniques'].map((label) => h('tr', null, h('th', { scope: 'row' }, label),
        roles.map((r) => h('td', null, h('input', { type: 'checkbox', checked: r.code === 'admin', disabled: true, 'aria-label': `${r.label} : ${label}` })))))));

    const save = h('button', { type: 'button', class: 'btn btn--primary btn--large', onclick: async () => {
      save.disabled = true;
      try {
        let n = 0;
        for (const r of roles.filter((x) => x.code !== 'admin')) {
          const wanted = permissions.filter((p) => boxes.get(`${r.id}:${p.code}`).checked).map((p) => p.code);
          if (wanted.join() === permissions.filter((p) => r.permissions.includes(p.code)).map((p) => p.code).join()) continue;
          await patch(`/roles/${r.id}`, { permissions: wanted });
          n += 1;
        }
        dirty.on = false;
        toast(n ? 'Droits enregistrés' : 'Rien à enregistrer');
        await draw();
      } finally { save.disabled = false; }
    } }, 'Enregistrer les droits');

    clear(root).append(
      pageHead('Rôles & permissions', 'Cochez ce que chaque rôle a le droit de faire.', h('button', { type: 'button', class: 'btn btn--accent', onclick: async () => {
        const label = await askRoleName();
        if (!label) return;
        await post('/roles', { label, permissions: ['contenu.lire'] });
        toast('Rôle créé : cochez ses droits, puis enregistrez');
        await draw();
      } }, icon('plus'), 'Nouveau rôle'), ['#/', 'Tableau de bord']),
      h('div', { class: 'card card--list matrix-wrap' }, table),
      h('div', { class: 'savebar savebar--static' }, save));
  };
  await draw();
  return root;
}

// ------------------------------------------------------------ historique
export async function auditView() {
  const rows = await get('/audit?limit=100');
  return h('div', { class: 'narrow' }, back('#/', 'Tableau de bord'), pageHead('Historique des actions', 'Les 100 dernières actions.'),
    h('ul', { class: 'rows' }, rows.map((r) => h('li', { class: 'row row--static' }, h('span', { class: 'row-body' },
      h('strong', null, `${r.user_name || 'Un visiteur'} ${ACTIONS[r.action] || r.action} ${ENTITIES[r.entity] ?? r.entity}`.trim()),
      h('span', null, fmtDate(r.created_at)))))));
}
