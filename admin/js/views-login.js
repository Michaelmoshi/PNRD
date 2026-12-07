// Écrans sans connexion : connexion, mot de passe oublié, nouveau mot de passe
import { h, clear, toast } from './dom.js';
import { icon } from './icons.js';
import { post } from './api.js';

function shell(...right) {
  return h('main', { class: 'login' }, h('div', { class: 'login-box' },
    h('div', { class: 'login-side' },
      h('div', { class: 'login-logo' }, h('img', { src: 'icon-180.png', alt: '', width: '56', height: '56' }),
        h('span', null, h('strong', null, 'PNRD'), h('small', null, 'Parti National du Renouveau pour le Développement'))),
      h('div', { class: 'login-pitch' }, h('p', { class: 'login-eyebrow' }, 'Espace sécurisé'),
        h('h1', null, 'Pilotez les contenus du PNRD.'),
        h('p', null, 'Gérez les pages, événements, programmes, membres, partenaires et adhésions depuis une interface centralisée.')),
      h('p', { class: 'login-foot' }, 'Parti National du Renouveau pour le Développement')),
    h('div', { class: 'login-panel' }, ...right)));
}

const head = (title, intro) => [h('p', { class: 'login-eyebrow login-eyebrow--blue' }, 'Administration'), h('h2', null, title), h('p', { class: 'login-intro' }, intro)];

function inputWithIcon(name, attrs) {
  const input = h('input', attrs);
  return { input, box: h('div', { class: 'login-input' }, icon(name), input) };
}

function passwordInput(id, autocomplete) {
  const { input, box } = inputWithIcon('lock', { type: 'password', required: true, id, autocomplete });
  const reveal = h('button', { type: 'button', class: 'reveal', 'aria-pressed': 'false', 'aria-label': 'Afficher le mot de passe', onclick: () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    reveal.setAttribute('aria-pressed', String(show));
    reveal.replaceChildren(icon(show ? 'eyeOff' : 'eye'));
  } }, icon('eye'));
  box.classList.add('has-reveal');
  box.append(reveal);
  return { input, box };
}

const labelled = (label, control) => h('div', { class: 'field' }, h('label', { for: control.input.id }, label), control.box);
const submitButton = (text) => h('button', { type: 'submit', class: 'btn btn--primary btn--large btn--block' }, text);
const email = () => inputWithIcon('mail', { type: 'email', required: true, id: 'l-email', autocomplete: 'username', inputmode: 'email', autocapitalize: 'none' });

// envoie le formulaire : bouton occupé pendant l'attente, message en cas d'échec
function form(error, button, run, ...children) {
  const label = button.textContent;
  return h('form', { class: 'login-form', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = '';
    button.disabled = true;
    button.textContent = 'Un instant…';
    try { await run(); } catch (err) { error.textContent = err.message; } finally {
      button.disabled = false;
      button.textContent = label;
    }
  } }, ...children);
}

export function loginView(onSuccess) {
  const error = h('p', { class: 'form-error', role: 'alert' });
  const mail = email();
  const password = passwordInput('l-pass', 'current-password');
  const button = submitButton('Se connecter');
  return shell(head('Connexion', 'Accédez à votre espace de gestion.'), form(error, button, async () => {
    if (!mail.input.value.trim() || !password.input.value) throw new Error('Saisissez votre adresse e-mail et votre mot de passe.');
    try {
      await post('/auth/login', { email: mail.input.value.trim(), password: password.input.value });
    } catch (e) {
      password.input.value = '';
      password.input.focus();
      throw e;
    }
    await onSuccess();
  },
  labelled('Adresse e-mail', mail), labelled('Mot de passe', password),
  h('p', { class: 'login-forgot' }, h('a', { href: '#/mot-de-passe-oublie' }, 'Mot de passe oublié ?')),
  error, button));
}

export function forgotView() {
  const error = h('p', { class: 'form-error', role: 'alert' });
  const mail = email();
  const button = submitButton('Recevoir le lien');
  const panel = h('div');
  const f = form(error, button, async () => {
    const value = mail.input.value.trim();
    if (!value) throw new Error('Saisissez votre adresse e-mail.');
    const r = await post('/auth/forgot', { email: value });
    clear(panel).append(h('div', { class: 'login-done', role: 'status' }, h('span', { class: 'login-done-icon' }, icon('mail')),
      h('p', null, h('strong', null, 'Consultez votre boîte e-mail.')),
      h('p', null, `Si un compte existe pour ${value}, un lien vient d’être envoyé. Il est valable 30 minutes. Pensez à regarder dans les courriers indésirables.`),
      r.test && h('p', { class: 'notice' }, 'Mode de test : aucun serveur d’e-mail n’est encore configuré. Le message est enregistré dans le dossier « outbox » du projet.')));
  }, labelled('Adresse e-mail', mail), error, button);
  panel.append(f);
  return shell(head('Mot de passe oublié', 'Saisissez l’adresse e-mail de votre compte : nous vous enverrons un lien.'), panel,
    h('p', { class: 'login-back' }, h('a', { href: '#/' }, icon('left'), 'Retour à la connexion')));
}

export function resetView(token) {
  const error = h('p', { class: 'form-error', role: 'alert' });
  const first = passwordInput('r-pass', 'new-password');
  const second = passwordInput('r-pass2', 'new-password');
  const button = submitButton('Enregistrer le mot de passe');
  return shell(head('Nouveau mot de passe', 'Choisissez un mot de passe d’au moins 10 caractères, que vous n’utilisez pas ailleurs.'),
    form(error, button, async () => {
      if (first.input.value.length < 10) throw new Error('Le mot de passe doit contenir au moins 10 caractères.');
      if (first.input.value !== second.input.value) throw new Error('Les deux mots de passe ne sont pas identiques.');
      await post('/auth/reset', { token, password: first.input.value });
      toast('Mot de passe changé. Connectez-vous.');
      location.hash = '#/';
    }, labelled('Nouveau mot de passe', first), labelled('Retapez-le', second), error, button),
    h('p', { class: 'login-back' }, h('a', { href: '#/mot-de-passe-oublie' }, 'Le lien ne marche plus ? En demander un autre')));
}
