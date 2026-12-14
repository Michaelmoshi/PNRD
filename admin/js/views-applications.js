// Demandes d'adhésion et messages
import { h, clear, toast, field, back, pageHead, empty, ask, fmtDate, dirty } from './dom.js';
import { icon } from './icons.js';
import { get, post, patch, del } from './api.js';
import { exportButton } from './export.js';

export const STATUS = { recue: 'Nouvelle', en_etude: 'En étude', acceptee: 'Acceptée', declinee: 'Refusée' };
export const statusBadge = (s) => h('span', { class: `badge badge--${s}` }, STATUS[s] || s);

// ------------------------------------------------------------ onglets Demandes / Messages
const sections = (can, current) => can('messages.lire') && h('nav', { class: 'segmented', 'aria-label': 'Boîte de réception' },
  h('a', { href: '#/applications', 'aria-current': current === 'applications' ? 'page' : false }, 'Demandes d’adhésion'),
  h('a', { href: '#/messages', 'aria-current': current === 'messages' ? 'page' : false }, 'Messages'));

// ------------------------------------------------------------ demandes
export async function applicationsView(id, { can }) {
  return id ? applicationDetail(id, can) : applicationList(can);
}

async function applicationList(can) {
  const all = await get('/applications');
  const holder = h('div');
  const draw = (status) => {
    const rows = status === 'expired' ? all.filter((r) => r.expired) : status ? all.filter((r) => r.status === status) : all;
    clear(holder).append(rows.length
      ? h('ul', { class: 'rows' }, rows.map((r) => h('li', null, h('a', { class: 'row', href: `#/applications/${r.id}` },
        h('span', { class: 'avatar', 'aria-hidden': 'true' }, `${r.prenom[0] || ''}${r.nom[0] || ''}`.toUpperCase()),
        h('span', { class: 'row-body' }, h('strong', null, `${r.prenom} ${r.nom}`), h('span', null, [r.ville, fmtDate(r.created_at)].filter(Boolean).join(' · '))),
        r.expired && h('span', { class: 'pill pill--warn' }, 'À supprimer'), statusBadge(r.status), icon('right')))))
      : empty('users', 'Aucune demande ici', all.length ? 'Choisissez une autre étape.' : 'Les demandes envoyées depuis le site apparaîtront ici.'));
  };
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Filtrer par étape' });
  for (const [value, label] of [['', 'Toutes'], ...Object.entries(STATUS)]) {
    const n = value ? all.filter((r) => r.status === value).length : all.length;
    const b = h('button', { type: 'button', class: 'chip', 'aria-pressed': String(value === ''), onclick: () => {
      for (const c of chips.children) c.setAttribute('aria-pressed', String(c === b));
      draw(value);
    } }, label, h('span', { class: 'chip-count' }, n));
    chips.append(b);
  }
  draw('');
  const old = all.filter((r) => r.expired).length;
  const warning = old > 0 && h('div', { class: 'notice' },
    h('p', null, `${old} dossier(s) refusé(s) depuis plus de 12 mois. Comme l’annonce la politique de confidentialité, ils doivent être supprimés.`),
    h('button', { type: 'button', class: 'btn btn--small', onclick: () => {
      for (const c of chips.children) c.setAttribute('aria-pressed', 'false');
      draw('expired');
    } }, 'Les afficher'));
  return h('div', null, pageHead('Adhésions', 'Les personnes qui veulent rejoindre le parti.', h('div', { class: 'head-actions' }, exportButton('adhesions'))), sections(can, 'applications'), warning, chips, holder);
}

async function applicationDetail(id, can) {
  const [a, staff] = await Promise.all([get(`/applications/${id}`), get('/staff')]);
  const write = can('adhesions.ecrire');
  const name = [a.prenom, a.postnom, a.nom].filter(Boolean).join(' ');
  const info = (label, value) => value && h('div', { class: 'kv' }, h('dt', null, label), h('dd', null, value));
  const digits = a.telephone.replace(/[^\d]/g, '');

  const badge = h('span', null, statusBadge(a.status));
  const steps = h('div', { class: 'steps', role: 'group', 'aria-label': 'Étape de la demande' }, Object.entries(STATUS).map(([v, l]) => h('button', {
    type: 'button', class: `step step--${v}`, 'aria-pressed': String(v === a.status), disabled: !write, onclick: async (e) => {
      const btn = e.currentTarget;
      await patch(`/applications/${id}`, { status: v });
      for (const s of steps.children) s.setAttribute('aria-pressed', String(s === btn));
      badge.replaceChildren(statusBadge(v));
      toast(`Demande marquée « ${l} »`);
    } }, l)));
  const assigned = h('select', { disabled: !write, onchange: async () => {
    await patch(`/applications/${id}`, { assigned_to: assigned.value ? Number(assigned.value) : null });
    toast('Responsable enregistré');
  } }, h('option', { value: '' }, 'Personne pour le moment'), staff.map((s) => h('option', { value: s.id, selected: s.id === a.assigned_to }, s.full_name)));

  const notes = h('ul', { class: 'notes' });
  const noteItem = (n, author) => h('li', null, h('p', null, n.note), h('small', null, `${author} · ${fmtDate(n.created_at)}`));
  notes.append(...a.notes.map((n) => noteItem(n, n.author || 'Compte supprimé')));
  const note = h('textarea', { rows: '3', oninput: () => { dirty.on = !!note.value.trim(); } });

  return h('div', { class: 'narrow' }, back('#/applications', 'Toutes les demandes'),
    h('header', { class: 'page-head' }, h('div', null, h('h1', null, name), h('p', { class: 'intro' }, badge, ` Reçue le ${fmtDate(a.created_at)}`))),
    h('div', { class: 'contact-actions' },
      h('a', { class: 'btn btn--primary', href: `tel:${a.telephone}` }, icon('phone'), 'Appeler'),
      digits.length >= 9 && h('a', { class: 'btn', href: `https://wa.me/${digits}`, target: '_blank', rel: 'noopener noreferrer' }, icon('chat'), 'WhatsApp'),
      h('a', { class: 'btn', href: `mailto:${a.email}` }, icon('mail'), 'Écrire un e-mail')),
    h('section', { class: 'card' }, h('h2', null, 'Où en est la demande ?'), steps, field('Qui s’en occupe ?', assigned)),
    h('section', { class: 'card' }, h('h2', null, 'Ce que la personne a indiqué'), h('dl', null,
      info('Téléphone', a.telephone), info('E-mail', a.email), info('Sexe', a.sexe), info('Pièce d’identité', a.piece), info('Profession', a.profession),
      info('Ville', a.ville), info('Adresse', a.adresse), info('Accord donné le', fmtDate(a.consent_at)))),
    h('section', { class: 'card' }, h('h2', null, 'Notes de l’équipe'), notes,
      write && [field('Ajouter une note', note, { help: 'Visible seulement dans la console.' }),
        h('button', { type: 'button', class: 'btn', onclick: async () => {
          if (!note.value.trim()) return note.focus();
          const n = await post(`/applications/${id}/notes`, { note: note.value });
          notes.append(noteItem(n, 'Vous'));
          note.value = '';
          dirty.on = false;
          toast('Note ajoutée');
        } }, 'Ajouter la note')]),
    can('*') && h('p', { class: 'delete-zone' }, h('button', { type: 'button', class: 'btn btn--danger', onclick: async () => {
      if (!(await ask({ title: `Supprimer le dossier de ${name} ?`, text: 'Ses informations et les notes sont effacées définitivement. À utiliser quand la personne le demande, ou après un refus de plus de 12 mois.', yes: 'Supprimer définitivement', no: 'Garder', danger: true }))) return;
      await del(`/applications/${id}`);
      dirty.on = false;
      toast('Dossier supprimé');
      location.hash = '#/applications';
    } }, icon('trash'), 'Supprimer ce dossier')));
}

// ------------------------------------------------------------ messages
export async function messagesView({ can }) {
  const rows = await get('/messages');
  return h('div', null, pageHead('Messages', 'Les messages envoyés au parti.', h('div', { class: 'head-actions' }, exportButton('messages'))), sections((p) => can(p) && can('adhesions.lire'), 'messages'),
    rows.length ? rows.map((m) => {
      const card = h('article', { class: `card message${m.handled ? ' is-done' : ''}` });
      const btn = h('button', { type: 'button', class: 'btn btn--small', onclick: async () => {
        m.handled = !m.handled;
        await patch(`/messages/${m.id}`, { handled: m.handled });
        card.classList.toggle('is-done', m.handled);
        btn.textContent = m.handled ? 'Remettre à traiter' : 'Marquer comme traité';
      } }, m.handled ? 'Remettre à traiter' : 'Marquer comme traité');
      card.append(h('header', null, h('strong', null, m.name), h('time', null, fmtDate(m.created_at))),
        h('p', { class: 'pre' }, m.message),
        h('div', { class: 'actions' }, h('a', { class: 'btn btn--small', href: `mailto:${m.email}` }, icon('mail'), 'Répondre'), btn));
      return card;
    }) : empty('mail', 'Aucun message', 'Les messages reçus apparaîtront ici.'));
}
