// Publication du site : état, bouton « Publier », aperçu et versions précédentes
import { h, clear, toast, field, pageHead, empty, fmtDate } from './dom.js';
import { icon } from './icons.js';
import { get, post } from './api.js';

// Que voulez-vous récupérer ? Renvoie 'site', 'tout' ou null
function chooseScope(version) {
  return new Promise((resolve) => {
    const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    const choice = (value, title, text) => h('button', { type: 'button', class: 'choice', onclick: () => done(value) },
      h('span', null, h('strong', null, title), h('small', null, text)), icon('right'));
    const copy = version.kind === 'copie';
    const dlg = h('dialog', { class: 'dialog dialog--small' },
      h('h2', null, copy ? 'Récupérer cette copie ?' : version.live ? 'Annuler mes changements ?' : 'Revenir à cette version ?'),
      h('p', { class: 'muted' }, `Du ${fmtDate(version.created_at)}. Les comptes et les demandes d’adhésion ne sont jamais touchés.`),
      !copy && !version.live && choice('site', 'Le site seulement', 'Le public revoit l’ancien site. Votre travail dans la console reste comme maintenant.'),
      version.has_content && choice('tout', copy ? 'Remettre la console ainsi' : version.live ? 'Remettre la console comme le site en ligne' : 'Le site et la console',
        'Les textes, listes et photos redeviennent ceux de cette date. L’état actuel est d’abord mis de côté.'),
      h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn', autofocus: true, onclick: () => done(null) }, 'Annuler')));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

export async function publishView({ can }) {
  const root = h('div');
  const draw = async () => {
    const [st, history] = await Promise.all([get('/publish/status'), get('/publish/history')]);
    const canPublish = can('publier');
    const note = h('input', { type: 'text', maxlength: '300', placeholder: 'Ex. : nouvel événement, photos de l’équipe' });

    const publishBtn = h('button', { type: 'button', class: 'btn btn--primary btn--large', onclick: async () => {
      publishBtn.disabled = true;
      publishBtn.textContent = 'Publication en cours…';
      try {
        const r = await post('/publish', { note: note.value });
        toast(r.unchanged ? 'Rien de nouveau à publier' : 'C’est publié ! Votre site est à jour.');
      } finally { await draw(); }
    } }, icon('publish'), 'Publier le site');

    clear(root).append(pageHead('Publier', 'Vos changements restent privés tant que vous n’avez pas publié.'),
      st.upToDate
        ? h('section', { class: 'hero-status is-ok' }, h('span', { class: 'hero-icon' }, icon('check')),
          h('div', null, h('h2', null, 'Votre site est à jour'), h('p', null, `Publié le ${fmtDate(st.live.created_at)}${st.live.user_name ? ` par ${st.live.user_name}` : ''}.`)),
          h('div', { class: 'hero-actions' }, h('a', { class: 'btn', href: '/', target: '_blank', rel: 'noopener noreferrer' }, icon('external'), 'Voir le site')))
        : h('ol', { class: 'flow' },
          h('li', null, h('div', null, h('h2', null, 'Vérifiez l’aperçu'), h('p', null, 'Le site tel qu’il sera après publication. Personne d’autre ne le voit.'),
            h('a', { class: 'btn', href: '/apercu/', target: '_blank', rel: 'noopener noreferrer' }, icon('eye'), 'Voir l’aperçu'))),
          h('li', null, h('div', null, h('h2', null, 'Publiez'),
            canPublish
              ? [field('Qu’est-ce qui a changé ? (facultatif)', note), publishBtn]
              : h('p', null, 'Votre compte ne permet pas de publier. Demandez à un éditeur ou à l’administrateur.')))),
      h('h2', null, 'Publications précédentes'),
      history.length
        ? h('ul', { class: 'rows' }, history.map((v) => {
          const copy = v.kind === 'copie';
          const usable = canPublish && !v.purged && (!v.live ? !copy || (v.has_content && can('contenu.ecrire')) : v.has_content && can('contenu.ecrire') && !st.upToDate);
          return h('li', { class: 'row row--static' },
            h('span', { class: 'row-body' }, h('strong', null, v.note || `Publication n° ${v.id}`), h('span', null, `${fmtDate(v.created_at)}${v.user_name ? ` · ${v.user_name}` : ''}`)),
            v.live && h('span', { class: 'badge badge--acceptee' }, 'En ligne'),
            copy && h('span', { class: 'badge badge--en_etude' }, 'Copie de sécurité'),
            v.purged && h('span', { class: 'badge' }, 'Trop ancienne'),
            usable && h('button', { type: 'button', class: 'btn btn--small', onclick: async () => {
              const scope = await chooseScope({ ...v, has_content: v.has_content && can('contenu.ecrire') });
              if (!scope) return;
              const r = await post(`/publish/${v.id}/restore`, { scope });
              toast(r.missing ? `Rétabli, mais ${r.missing} photo(s) sont introuvables` : scope === 'tout' ? 'Contenu rétabli' : 'Ancien site remis en ligne', r.missing ? 'error' : 'ok');
              await draw();
            } }, copy ? 'Récupérer' : v.live ? 'Annuler mes changements' : 'Revenir à cette version'));
        }))
        : empty('publish', 'Pas encore de publication', 'La première apparaîtra ici.'),
      h('p', { class: 'help' }, 'Les 10 dernières publications sont conservées, avec leur contenu.'));
  };
  await draw();
  return root;
}
