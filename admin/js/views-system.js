// Système : historique, sauvegardes, configuration
import { h, clear, toast, field, pageHead, empty, dirty, fmtDate } from './dom.js';
import { icon } from './icons.js';
import { get, post, put } from './api.js';
import { ACTIONS, ENTITIES } from './labels.js';
import { exportButton } from './export.js';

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

  // l'export reprend les filtres affichés au moment du clic
  const filters = () => {
    const q = new URLSearchParams();
    for (const [k, el] of Object.entries({ user, action, from, to })) if (el.value) q.set(k, el.value);
    return q.size ? `?${q}` : '';
  };
  return h('div', { class: 'narrow' }, pageHead('Historique', 'Qui a fait quoi, et quand.', h('div', { class: 'head-actions' }, exportButton('historique', { params: filters })), ['#/', 'Tableau de bord']),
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
      pageHead('Sauvegardes', 'Une copie de la base de données et des photos ajoutées. Les vidéos sont copiées à part, dans le sous-dossier « videos ».', h('div', { class: 'head-actions' }, exportButton('sauvegardes'), button), ['#/', 'Tableau de bord']),
      d.error ? h('div', { class: 'notice notice--error' }, `La dernière sauvegarde a échoué : ${d.error}`)
        : h('div', { class: `hero-status${last ? ' is-ok' : ''}` }, h('span', { class: 'hero-icon' }, icon(last ? 'check' : 'clock')),
          h('div', null, h('h2', null, last ? `Dernière sauvegarde : ${fmtDate(last.created_at)}` : 'Aucune sauvegarde pour le moment'),
            h('p', null, `Une sauvegarde automatique est faite chaque jour, tant que le serveur est allumé. Les ${d.keep.auto} dernières sont gardées.`))),
      // ce que l'on obtient en téléchargeant : un fichier de secours, pas un fichier à lire
      h('section', { class: 'card config-card backup-help' },
        h('header', { class: 'config-head' }, h('span', { class: 'config-icon', 'aria-hidden': 'true' }, icon('shield')),
          h('div', null, h('h2', null, 'À quoi sert le fichier téléchargé ?'),
            h('p', null, 'C’est une copie de secours complète, pour tout remettre en place si le serveur tombe en panne ou si des données sont perdues. Elle n’est pas faite pour être ouverte et lue.'))),
        h('div', { class: 'backup-parts' },
          h('div', { class: 'status-tile' }, h('span', { class: 'status-icon', 'aria-hidden': 'true' }, icon('database')),
            h('div', null, h('small', null, 'Dans le fichier : base.dump'), h('strong', null, 'Toute la base de données'), h('span', null, 'adhésions, messages, textes, comptes… en format technique, illisible à l’œil'))),
          h('div', { class: 'status-tile' }, h('span', { class: 'status-icon', 'aria-hidden': 'true' }, icon('photo')),
            h('div', null, h('small', null, 'Dans le fichier : dossier uploads'), h('strong', null, 'Vos photos'), h('span', null, 'copiées telles quelles ; les vidéos sont gardées à part'))),
          h('div', { class: 'status-tile status-tile--ok' }, h('span', { class: 'status-icon status-icon--ok', 'aria-hidden': 'true' }, icon('download')),
            h('div', null, h('small', null, 'Pour lire vos données'), h('strong', null, 'Exportez en Excel'), h('span', null, 'bouton vert « Exporter en Excel » de cette page et de chaque liste')))) ),
      d.items.length ? h('div', { class: 'card card--list' }, h('ul', { class: 'rows rows--flush' }, d.items.map((b) => h('li', { class: 'row row--static' },
        h('span', { class: 'row-body' }, h('strong', null, fmtDate(b.created_at)), h('span', null, `${b.kind === 'auto' ? 'Automatique' : 'Manuelle'} · ${size(b.size)}`)),
        h('a', { class: 'row-action', href: `/api/v1/admin/system/backups/${b.name}`, download: b.name, title: 'Télécharger la copie de secours (pour restaurer, pas pour lire)' }, icon('download'), h('span', null, 'Télécharger'))))))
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
  // Chaque carte : une icône, un titre, une phrase qui dit à quoi ça sert
  const head = (ic, title, text) => h('header', { class: 'config-head' }, h('span', { class: 'config-icon', 'aria-hidden': 'true' }, icon(ic)), h('div', null, h('h2', null, title), text && h('p', null, text)));
  const tile = (ic, label, value, detail, tone) => h('div', { class: 'status-tile' },
    h('span', { class: `status-icon${tone ? ` status-icon--${tone}` : ''}`, 'aria-hidden': 'true' }, icon(ic)),
    h('div', null, h('small', null, label), h('strong', null, value), detail && h('span', null, detail)));

  const to = h('input', { type: 'email', placeholder: 'votre.adresse@exemple.com' });
  const toField = field('Envoyer un e-mail d’essai à', to);
  const send = h('button', { type: 'submit', class: 'btn' }, icon('mail'), 'Envoyer l’essai');
  const mailForm = h('form', { class: 'card config-card', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    toField.setError('');
    send.disabled = true;
    try {
      const r = await post('/system/test-email', { to: to.value.trim() });
      toast(r.test ? 'Mode de test : message écrit dans le dossier outbox' : `E-mail envoyé à ${to.value.trim()}`);
    } catch (err) { toField.setError(err.message); } finally { send.disabled = false; }
  } },
  head('mail', 'E-mails', 'Les messages envoyés par la console : mot de passe oublié, invitations, essai.'),
  h('p', null, h('span', { class: `pill pill--${c.email.active ? 'ok' : 'warn'}` }, c.email.active ? 'Envoi actif' : 'Envoi non configuré')),
  h('p', { class: 'muted' }, c.email.active ? `Les messages partent avec : ${c.email.from}` : 'Sur le serveur, lancez « configurer-email.bat » pour relier l’adresse du parti.'),
  toField, send);

  const apiInput = h('input', { type: 'url', value: settings['site.api_url'] || '', oninput: () => { dirty.on = true; } });
  const urlInput = h('input', { type: 'url', value: settings['site.url'] || '', oninput: () => { dirty.on = true; } });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const techForm = h('form', { class: 'card config-tech', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = '';
    const values = { 'site.url': urlInput.value.trim(), 'site.api_url': apiInput.value.trim() };
    if (Object.values(values).some((v) => v && !/^https?:\/\/\S+$/i.test(v))) { error.textContent = 'Les adresses commencent par https://'; return; }
    await put('/settings', values);
    dirty.on = false;
    toast('Réglages enregistrés. Pensez à publier.');
  } },
  h('details', null,
    h('summary', null, h('span', { class: 'config-icon', 'aria-hidden': 'true' }, icon('lock')),
      h('span', null, h('strong', null, 'Réglages techniques'), h('small', null, 'À ne modifier qu’avec la personne qui s’occupe du serveur')), icon('down', 'seo-chevron')),
    h('div', { class: 'config-tech-body' },
      field('Adresse publique du site', urlInput),
      field('Adresse du serveur qui reçoit les adhésions', apiInput, { help: 'Vide : le site publié par cette console envoie les demandes ici. À remplir seulement si le site est hébergé ailleurs.' }),
      error, h('button', { type: 'submit', class: 'btn btn--primary' }, 'Enregistrer'))));

  // e-mails envoyés quand quelqu'un demande à adhérer
  const alerts = h('input', { type: 'text', value: c.adhesion['adhesion.alertes'], placeholder: 'secretariat@exemple.com, president@exemple.com', autocapitalize: 'none' });
  const subject = h('input', { type: 'text', value: c.adhesion['adhesion.objet'], maxlength: '150' });
  const body = h('textarea', { rows: '9' }, c.adhesion['adhesion.texte']);
  for (const el of [alerts, subject, body]) el.addEventListener('input', () => { dirty.on = true; });
  const joinError = h('p', { class: 'form-error', role: 'alert' });
  const joinForm = h('form', { class: 'card config-card', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    joinError.textContent = '';
    try {
      await put('/settings', { 'adhesion.alertes': alerts.value.trim(), 'adhesion.objet': subject.value.trim(), 'adhesion.texte': body.value.trim() });
      dirty.on = false;
      toast('E-mails d’adhésion enregistrés');
    } catch (err) { joinError.textContent = err.message; }
  } },
  head('userPlus', 'Demandes d’adhésion', 'Ce qui part par e-mail quand quelqu’un demande à rejoindre le parti.'),
  field('Adresses à prévenir à chaque nouvelle demande', alerts, { help: 'Une ou plusieurs, séparées par des virgules. L’alerte ne contient aucune information sur la personne.' }),
  field('Objet de la confirmation envoyée au candidat', subject),
  field('Texte de la confirmation', body, { help: '{prenom} est remplacé par le prénom de la personne. Videz le champ et enregistrez pour retrouver le texte d’origine.' }),
  joinError, h('button', { type: 'submit', class: 'btn btn--primary' }, 'Enregistrer'));

  const since = Math.max(0, Math.floor((Date.now() - new Date(c.startedAt)) / 60000));
  const uptime = since < 60 ? `${since} min` : since < 1440 ? `${Math.floor(since / 60)} h` : `${Math.floor(since / 1440)} j`;

  return h('div', { class: 'narrow narrow--wide' }, pageHead('Configuration', 'L’état du serveur et ses réglages.', null, ['#/', 'Tableau de bord']),
    h('div', { class: 'status-tiles' },
      tile('server', 'Console', `Version ${c.version}`, c.production ? 'En ligne' : 'Sur cet ordinateur'),
      tile('database', 'Base de données', size(c.databaseSize), `PostgreSQL ${c.postgres}`),
      tile('mail', 'E-mails', c.email.active ? 'Actifs' : 'Non configurés', c.email.active ? c.email.from : 'Voir la carte ci-dessous', c.email.active ? 'ok' : 'warn'),
      tile('clock', 'Serveur en marche depuis', uptime, `Node ${c.node}`)),
    h('div', { class: 'config-grid' }, mailForm, joinForm),
    techForm,
    h('p', { class: 'muted config-foot' }, `Adresse de la console : ${c.adminUrl} · démarrée le ${fmtDate(c.startedAt)}`));
}
