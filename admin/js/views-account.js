// Mon profil : informations, mot de passe, appareils connectés
import { h, toast, field, pageHead, dirty, fmtDate } from './dom.js';
import { icon } from './icons.js';
import { get, post, patch } from './api.js';

const passwordField = (label, autocomplete, help) => {
  const input = h('input', { type: 'password', autocomplete });
  const wrap = field(label, input, { help });
  wrap.input = input;
  input.addEventListener('input', () => wrap.setError(''));
  return wrap;
};

function section(title, intro, onSubmit, ...children) {
  const error = h('p', { class: 'form-error', role: 'alert' });
  const button = h('button', { type: 'submit', class: 'btn btn--primary' }, 'Enregistrer');
  return h('form', { class: 'card', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = '';
    button.disabled = true;
    try { await onSubmit(); } catch (err) { error.textContent = err.message; } finally { button.disabled = false; }
  } }, h('h2', null, title), intro && h('p', { class: 'muted' }, intro), ...children, error, button);
}

export async function profileView({ me, logout, reload }) {
  const info = await get('/profile');

  const name = h('input', { type: 'text', value: me.full_name, autocomplete: 'name' });
  const email = h('input', { type: 'email', value: me.email, autocomplete: 'email' });
  const confirmEmail = passwordField('Votre mot de passe actuel', 'current-password', 'Demandé pour changer d’adresse de connexion.');
  confirmEmail.hidden = true;
  email.addEventListener('input', () => { confirmEmail.hidden = email.value.trim().toLowerCase() === me.email.toLowerCase(); });
  for (const i of [name, email]) i.addEventListener('input', () => { dirty.on = true; });

  const current = passwordField('Mot de passe actuel', 'current-password');
  const next = passwordField('Nouveau mot de passe', 'new-password', '10 caractères minimum.');
  const again = passwordField('Retapez le nouveau', 'new-password');

  const others = h('p', null, info.other_sessions
    ? `Votre compte est aussi connecté sur ${info.other_sessions} autre(s) appareil(s).`
    : 'Votre compte n’est connecté que sur cet appareil.');

  return h('div', { class: 'narrow' },
    pageHead('Mon profil', `${me.role_label}${me.can_elevate ? ' · peut passer en mode Admin' : ''} · compte créé le ${fmtDate(info.created_at)}`, null, ['#/', 'Tableau de bord']),
    section('Mes informations', null, async () => {
      await patch('/profile', { full_name: name.value.trim(), email: email.value.trim(), password: confirmEmail.input.value });
      dirty.on = false;
      toast('Profil enregistré');
      await reload();
    }, field('Prénom et nom', name), field('Adresse e-mail (pour se connecter)', email), confirmEmail),
    section('Mot de passe', 'Après le changement, vos autres appareils seront déconnectés.', async () => {
      if (next.input.value !== again.input.value) throw new Error('Les deux nouveaux mots de passe ne sont pas identiques.');
      await post('/profile/password', { current: current.input.value, password: next.input.value });
      for (const f of [current, next, again]) f.input.value = '';
      toast('Mot de passe changé');
    }, current, next, again),
    h('section', { class: 'card' }, h('h2', null, 'Appareils connectés'), others,
      h('button', { type: 'button', class: 'btn', disabled: !info.other_sessions, onclick: async (e) => {
        const button = e.currentTarget;
        const r = await post('/profile/close-sessions');
        button.disabled = true;
        others.textContent = 'Votre compte n’est connecté que sur cet appareil.';
        toast(`${r.closed} appareil(s) déconnecté(s)`);
      } }, 'Déconnecter les autres appareils')),
    h('div', { class: 'head-actions' },
      h('a', { class: 'btn', href: '/', target: '_blank', rel: 'noopener noreferrer' }, icon('external'), 'Voir le site'),
      h('button', { type: 'button', class: 'btn btn--danger', onclick: logout }, icon('logout'), 'Se déconnecter')));
}
