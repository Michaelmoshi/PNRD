// Système : historique, sauvegardes, configuration
import { h, clear, toast, field, pageHead, empty, dirty, fmtDate } from './dom.js';
import { icon } from './icons.js';
import { get, post, put } from './api.js';
import { ACTIONS, ENTITIES } from './labels.js';

const size = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} Ko` : `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`);
const PAGE = 50;

// ------------------------------------------------------------ historique
export async function auditView() {
  const options = await get('/audit/options');
  const list = h('div');
  const count = h('p', { class: 'stats' });
  let offset = 0;
  const user = h('select', null, h('option', { value: '' }, 'Tout le monde'), options.users.map((u) => h('option', { value: u.id }, u.full_name)));
  const action = h('select', null, h('option', { value: '' }, 'Toutes les actions'), options.actions.map((a) => h('option', { value: a }, ACTIONS[a] || a)));
  const from = h('input', { type: 'date' });
  const to = h('input', { type: 'date' });

  const previous = h('button', { type: 'button', class: 'btn', onclick: () => { offset = Math.max(0, offset - PAGE); load(); } }, icon('left'), 'Plus récentes');
  const next = h('button', { type: 'button', class: 'btn', onclick: () => { offset += PAGE; load(); } }, 'Plus anciennes', icon('right'));

  async function load() {
    const q = new URLSearchParams({ limit: PAGE, offset });
    for (const [k, el] of Object.entries({ user, action, from, to })) if (el.value) q.set(k, el.value);
    const r = await get(`/audit?${q}`);
    clear(count).append(h('span', null, h('strong', null, r.total), ` action${r.total > 1 ? 's' : ''}`));
    clear(list).append(r.rows.length ? h('ul', { class: 'rows rows--flush' }, r.rows.map((a) => h('li', { class: 'row row--static' },
      h('span', { class: 'row-body' }, h('strong', null, `${a.user_name || (a.action === 'connexion_echec' ? 'Un visiteur' : 'Un compte supprimé')} ${ACTIONS[a.action] || a.action} ${ENTITIES[a.entity] ?? a.entity}`.trim()),
        h('span', null, fmtDate(a.created_at) + (a.ip ? ` · ${a.ip}` : ''))))))
      : empty('clock', 'Aucune action', 'Changez les filtres.'));
    previous.disabled = offset === 0;
    next.disabled = offset + PAGE >= r.total;
  }
  for (const el of [user, action, from, to]) el.addEventListener('change', () => { offset = 0; load(); });
  await load();

  return h('div', { class: 'narrow' }, pageHead('Historique', 'Qui a fait quoi, et quand.', null, ['#/', 'Tableau de bord']),
    h('div', { class: 'card filters' }, field('Personne', user), field('Action', action), field('Du', from), field('Au', to)),
    count, h('div', { class: 'card card--list' }, list), h('div', { class: 'pager' }, previous, next));
}

// ------------------------------------------------------------ sauvegardes
export async function backupsView() {
  const root = h('div', { class: 'narrow' });
  const draw = async () => {
    const d = await get('/system/backups');
    const button = h('button', { type: 'button', class: 'btn btn--accent', onclick: async () => {
      button.disabled = true;
      button.textContent = 'Sauvegarde en cours…';
      try { await post('/system/backups'); toast('Sauvegarde faite'); } finally { await draw(); }
    } }, icon('plus'), 'Sauvegarder maintenant');
    const last = d.items[0];
    clear(root).append(
      pageHead('Sauvegardes', 'Une copie de la base de données et des photos ajoutées. Les vidéos sont copiées à part, dans le sous-dossier « videos ».', button, ['#/', 'Tableau de bord']),
      d.error ? h('div', { class: 'notice notice--error' }, `La dernière sauvegarde a échoué : ${d.error}`)
        : h('div', { class: `hero-status${last ? ' is-ok' : ''}` }, h('span', { class: 'hero-icon' }, icon(last ? 'check' : 'clock')),
          h('div', null, h('h2', null, last ? `Dernière sauvegarde : ${fmtDate(last.created_at)}` : 'Aucune sauvegarde pour le moment'),
            h('p', null, `Une sauvegarde automatique est faite chaque jour, tant que le serveur est allumé. Les ${d.keep.auto} dernières sont gardées.`))),
      d.items.length ? h('div', { class: 'card card--list' }, h('ul', { class: 'rows rows--flush' }, d.items.map((b) => h('li', { class: 'row row--static' },
        h('span', { class: 'row-body' }, h('strong', null, fmtDate(b.created_at)), h('span', null, `${b.kind === 'auto' ? 'Automatique' : 'Manuelle'} · ${size(b.size)}`)),
        h('a', { class: 'row-action', href: `/api/v1/admin/system/backups/${b.name}`, download: b.name }, icon('download'), h('span', null, 'Télécharger'))))))
        : empty('shield', 'Rien ici', 'Cliquez sur « Sauvegarder maintenant ».'),
      h('div', { class: 'notice' }, 'Ces fichiers contiennent des données personnelles (adhésions, comptes). Gardez une copie hors de cet ordinateur (clé USB, cloud), et ne les envoyez à personne.'),
      h('details', { class: 'card more' }, h('summary', null, 'Comment restaurer une sauvegarde ?'),
        h('p', null, 'La restauration remplace les données actuelles : elle se fait avec la personne qui s’occupe du serveur, qui l’arrête puis lance :'),
        h('pre', { class: 'command' }, 'npm run restore -- <nom-du-fichier> --oui'),
        h('p', { class: 'muted' }, `Les fichiers sont dans le dossier ${d.dir}`)));
  };
  await draw();
  return root;
}

// ------------------------------------------------------------ configuration
export async function configView() {
  const [c, settings] = await Promise.all([get('/system/config'), get('/settings')]);
  const info = (label, value) => h('div', { class: 'kv' }, h('dt', null, label), h('dd', null, value));

  const to = h('input', { type: 'email', placeholder: 'votre.adresse@exemple.com' });
  const toField = field('Envoyer un e-mail d’essai à', to);
  const send = h('button', { type: 'submit', class: 'btn' }, icon('mail'), 'Envoyer l’essai');
  const mailForm = h('form', { class: 'card', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    toField.setError('');
    send.disabled = true;
    try {
      const r = await post('/system/test-email', { to: to.value.trim() });
      toast(r.test ? 'Mode de test : message écrit dans le dossier outbox' : `E-mail envoyé à ${to.value.trim()}`);
    } catch (err) { toField.setError(err.message); } finally { send.disabled = false; }
  } },
  h('h2', null, 'E-mails'),
  h('p', null, h('span', { class: `pill pill--${c.email.active ? 'ok' : 'warn'}` }, c.email.active ? 'Envoi actif' : 'Envoi non configuré')),
  h('p', { class: 'muted' }, c.email.active ? `Les messages partent avec : ${c.email.from}` : 'Sur le serveur, lancez « configurer-email.bat » pour relier l’adresse du parti.'),
  toField, send);

  const apiInput = h('input', { type: 'url', value: settings['site.api_url'] || '', oninput: () => { dirty.on = true; } });
  const urlInput = h('input', { type: 'url', value: settings['site.url'] || '', oninput: () => { dirty.on = true; } });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const techForm = h('form', { class: 'card', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = '';
    const values = { 'site.url': urlInput.value.trim(), 'site.api_url': apiInput.value.trim() };
    if (Object.values(values).some((v) => v && !/^https?:\/\/\S+$/i.test(v))) { error.textContent = 'Les adresses commencent par https://'; return; }
    await put('/settings', values);
    dirty.on = false;
    toast('Réglages enregistrés. Pensez à publier.');
  } },
  h('h2', null, 'Réglages techniques'), h('p', { class: 'muted' }, 'À ne modifier qu’avec la personne qui s’occupe du serveur.'),
  field('Adresse publique du site', urlInput),
  field('Adresse du serveur qui reçoit les adhésions', apiInput, { help: 'Vide : le site publié par cette console envoie les demandes ici. À remplir seulement si le site est hébergé ailleurs.' }),
  error, h('button', { type: 'submit', class: 'btn btn--primary' }, 'Enregistrer'));

  // e-mails envoyés quand quelqu'un demande à adhérer
  const alerts = h('input', { type: 'text', value: c.adhesion['adhesion.alertes'], placeholder: 'secretariat@exemple.com, president@exemple.com', autocapitalize: 'none' });
  const subject = h('input', { type: 'text', value: c.adhesion['adhesion.objet'], maxlength: '150' });
  const body = h('textarea', { rows: '9' }, c.adhesion['adhesion.texte']);
  for (const el of [alerts, subject, body]) el.addEventListener('input', () => { dirty.on = true; });
  const joinError = h('p', { class: 'form-error', role: 'alert' });
  const joinForm = h('form', { class: 'card', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    joinError.textContent = '';
    try {
      await put('/settings', { 'adhesion.alertes': alerts.value.trim(), 'adhesion.objet': subject.value.trim(), 'adhesion.texte': body.value.trim() });
      dirty.on = false;
      toast('E-mails d’adhésion enregistrés');
    } catch (err) { joinError.textContent = err.message; }
  } },
  h('h2', null, 'Demandes d’adhésion'),
  field('Adresses à prévenir à chaque nouvelle demande', alerts, { help: 'Une ou plusieurs, séparées par des virgules. L’alerte ne contient aucune information sur la personne.' }),
  field('Objet de la confirmation envoyée au candidat', subject),
  field('Texte de la confirmation', body, { help: '{prenom} est remplacé par le prénom de la personne. Videz le champ et enregistrez pour retrouver le texte d’origine.' }),
  joinError, h('button', { type: 'submit', class: 'btn btn--primary' }, 'Enregistrer'));

  return h('div', { class: 'narrow' }, pageHead('Configuration', 'L’état du serveur et ses réglages.', null, ['#/', 'Tableau de bord']),
    mailForm, joinForm, techForm,
    h('section', { class: 'card' }, h('h2', null, 'Informations'), h('dl', null,
      info('Version de la console', c.version), info('Base de données', `PostgreSQL ${c.postgres} · ${size(c.databaseSize)}`), info('Moteur du serveur', `Node ${c.node}`),
      info('Adresse de la console', c.adminUrl), info('Serveur démarré le', fmtDate(c.startedAt)), info('Mode', c.production ? 'En ligne' : 'Sur cet ordinateur (développement)'))));
}
