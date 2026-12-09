// Textes des pages : chaque phrase devient un champ simple. La mise en page (balises) n'est jamais touchée.
import { h, toast, field, pageHead, dirty, mediaUrl } from './dom.js';
import { icon } from './icons.js';
import { get, put } from './api.js';
import { sectionById, sectionOfBlock, blockLabel, textHref } from './sections.js';
import { chooseMedia } from './views-content.js';

// morceaux « à ne pas toucher » : commentaires, dessins, cartes et balises
const MARKUP = /(<!--[\s\S]*?-->|<svg[\s\S]*?<\/svg>|<iframe[\s\S]*?<\/iframe>|<[^>]+>)/;
const VOID = new Set(['img', 'br', 'hr', 'input', 'meta', 'link', 'source']);

const decoder = document.createElement('textarea');
const decode = (s) => { decoder.innerHTML = s; return decoder.value; };      // un textarea n'exécute jamais rien
const encode = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/ /g, '&nbsp;');
const attr = (s) => encode(s).replace(/"/g, '&quot;');
const readAttr = (tag, name) => decode((tag.match(new RegExp(`\\s${name}="([^"]*)"`)) || [])[1] || '');

function kind(stack) {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const { name, cls } = stack[i];
    if (cls.includes('section-eyebrow') || cls.includes('slide-eyebrow')) return 'Petit titre';
    if (name === 'h1') return 'Grand titre';
    if (name === 'h2') return 'Titre';
    if (name === 'h3' || name === 'h4') return 'Sous-titre';
    if (name === 'a' || name === 'button') return 'Texte du bouton';
    if (name === 'strong' || name === 'em' || name === 'b') return 'Mots mis en valeur';
    if (name === 'li') return 'Point de la liste';
    if (name === 'p') return 'Paragraphe';
  }
  return 'Texte';
}

// Découpe le texte stocké : parts[i] pairs = texte, impairs = balises. Renvoie les éléments modifiables.
export function parse(body) {
  const parts = body.split(MARKUP);
  const stack = [];
  const items = [];
  parts.forEach((part, i) => {
    if (i % 2) {
      if (/^<(!--|svg|iframe)/i.test(part)) return;
      const closing = part.match(/^<\/([\w-]+)/);
      if (closing) {
        const at = stack.map((s) => s.name).lastIndexOf(closing[1].toLowerCase());
        if (at >= 0) stack.length = at;
        return;
      }
      const open = part.match(/^<([\w-]+)/);
      if (!open) return;
      const name = open[1].toLowerCase();
      if (name === 'img') items.push({ type: 'image', index: i });
      if (!VOID.has(name) && !part.endsWith('/>')) stack.push({ name, cls: readAttr(part, 'class') });
      return;
    }
    if (!part.trim()) return;
    if (stack.some((s) => s.cls.includes('stats-list'))) return;            // chiffres gérés dans « Chiffres clés »
    const value = decode(part).replace(/[ \t\r\n]+/g, ' ').trim();
    if (!/[\p{L}\p{N}]/u.test(value) || /^(\{\{[\w.]+\}\}\s*)+$/.test(value)) return;   // ponctuation seule ou réglage
    items.push({ type: 'text', index: i, value, label: kind(stack) });
  });
  return { parts, items };
}

// Les textes d'une entrée du menu : une ligne par zone, avec « Modifier »
export function textRows(section, titles) {
  return h('ul', { class: 'rows rows--flush' }, section.blocks.map(([page, key, label]) => h('li', null, h('a', { class: 'row', href: textHref(page, key) },
    h('span', { class: 'row-body' }, h('strong', null, label), titles.get(`${page}/${key}`) && h('span', null, titles.get(`${page}/${key}`))),
    h('span', { class: 'row-action' }, icon('pencil'), h('span', null, 'Modifier'))))));
}
export const blockTitles = async () => new Map((await get('/content')).map((r) => [`${r.page}/${r.key}`, r.title]));

// Écran d'une page du site faite seulement de textes : les parties à gauche, la page entière à droite.
// Survoler une partie la montre dans l'aperçu.
export async function pageTextsView(id) {
  const section = sectionById(id);
  if (!section) return h('p', null, 'Cette page n’existe pas.');
  const titles = await blockTitles();
  const fileOf = (page) => (page === 'accueil' ? 'index.html' : `pages/${page}.html`);
  const pages = [...new Set(section.blocks.map(([page]) => page))];

  let shown = null;                                               // page affichée dans l'aperçu
  let wanted = null;                                              // partie à montrer dès que la page est chargée
  const frame = h('iframe', { class: 'preview-frame', title: 'Aperçu de la page', tabindex: '-1', sandbox: 'allow-same-origin' });
  const stage = h('div', { class: 'preview-stage is-loading' }, frame);
  const openPage = (page) => { shown = page; stage.classList.add('is-loading'); frame.src = `/apercu/${fileOf(page)}?cadre=1`; };
  let marked = null;
  const mark = (block) => {
    if (marked) marked.style.outline = '';
    marked = null;
    if (!block) return;
    if (block[0] !== shown) { wanted = block; openPage(block[0]); return; }
    const doc = frame.contentDocument;
    marked = doc?.querySelector(SELECTORS[block[1]] || `section#${block[1]}`);
    if (!marked) return;
    marked.style.outline = '5px solid #f3cb41';
    marked.style.outlineOffset = '-5px';
    const win = frame.contentWindow;
    win.scrollTo({ top: marked.getBoundingClientRect().top + win.scrollY - 80, behavior: 'smooth' });
  };
  frame.addEventListener('load', () => {
    const doc = frame.contentDocument;
    stage.classList.remove('is-loading');
    for (const el of doc.querySelectorAll('a, button, input, iframe')) { el.style.pointerEvents = 'none'; el.tabIndex = -1; }
    if (wanted) { const w = wanted; wanted = null; mark(w); }
  });
  openPage(pages[0]);

  const list = pages.map((page) => h('section', { class: 'card page-blocks' },
    pages.length > 1 && h('h2', null, page === 'confidentialite' ? 'Politique de confidentialité' : 'Mentions légales'),
    h('ul', null, section.blocks.filter(([p]) => p === page).map((block) => {
      const [, key, label] = block;
      const link = h('a', { class: 'page-block', href: textHref(page, key), onmouseenter: () => mark(block), onfocus: () => mark(block), onmouseleave: () => mark(null), onblur: () => mark(null) },
        h('span', { class: 'page-block-icon', 'aria-hidden': 'true' }, icon('text')),
        h('span', { class: 'row-body' }, h('strong', null, label), titles.get(`${page}/${key}`) && h('span', null, titles.get(`${page}/${key}`))),
        h('span', { class: 'row-action' }, icon('pencil'), h('span', null, 'Modifier')));
      return h('li', null, link);
    }))));

  const modes = h('div', { class: 'preview-modes', role: 'group', 'aria-label': 'Taille de l’aperçu' },
    [['desktop', 'Ordinateur'], ['phone', 'Téléphone']].map(([mode, label]) => h('button', { type: 'button', 'data-mode': mode, onclick: () => setMode(mode) }, label)));
  const setMode = (mode) => {
    stage.classList.toggle('is-phone', mode === 'phone');
    for (const btn of modes.children) btn.setAttribute('aria-pressed', String(btn.dataset.mode === mode));
  };
  setMode(matchMedia('(min-width: 1181px)').matches ? 'desktop' : 'phone');

  return h('div', { class: 'editor-page' },
    pageHead(section.label, section.intro, h('a', { class: 'btn', href: `/apercu/${fileOf(pages[0])}`, target: '_blank', rel: 'noopener noreferrer' }, icon('external'), 'Voir sur le site'), ['#/', 'Tableau de bord']),
    h('div', { class: 'editor' }, h('div', { class: 'editor-form' }, list),
      h('aside', { class: 'editor-preview' }, h('div', { class: 'preview-head' }, h('h2', null, 'La page sur le site'), modes), stage,
        h('p', { class: 'help' }, 'Passez la souris sur une partie : elle s’éclaire dans l’aperçu. Cliquez pour la modifier.'))));
}

// Aperçu en direct : la vraie section du site (mêmes styles), que l'on retouche pendant la frappe
const SELECTORS = { hero: '.ap-hero', aside: '.adhesion-aside', main: 'main#contenu' };
const squash = (s) => s.replace(/[ \t\r\n]+/g, ' ').trim();

// Chaque rôle d'écriture a sa propre apparence dans le formulaire, comme sur le site
const ROLES = {
  'Petit titre': ['petit', 'Le petit mot au-dessus du titre'],
  'Grand titre': ['titre', 'Le titre principal'],
  Titre: ['titre', 'Le titre de la section'],
  'Sous-titre': ['sous', 'Le titre d’un bloc'],
  Paragraphe: ['para', 'Le texte à lire'],
  'Texte du bouton': ['bouton', 'Les mots du bouton'],
  'Point de la liste': ['liste', 'Une ligne de la liste'],
  'Mots mis en valeur': ['mots', 'Des mots en gras'],
  Texte: ['texte', ''],
};

function livePreview(page, key, items) {
  const file = page === 'accueil' ? 'index.html' : `pages/${page}.html`;
  const nodes = new Map();                                       // élément du formulaire -> texte ou image de l'aperçu
  const frame = h('iframe', { class: 'preview-frame', title: 'Aperçu de la section', tabindex: '-1', sandbox: 'allow-same-origin', src: `/apercu/${file}?cadre=1` });
  const stage = h('div', { class: 'preview-stage is-loading' }, frame);
  const view = (mode) => {
    stage.classList.toggle('is-phone', mode === 'phone');
    for (const btn of tabs.children) btn.setAttribute('aria-pressed', String(btn.dataset.mode === mode));
  };
  const tabs = h('div', { class: 'preview-modes', role: 'group', 'aria-label': 'Taille de l’aperçu' },
    [['desktop', 'Ordinateur'], ['phone', 'Téléphone']].map(([mode, label]) => h('button', { type: 'button', 'data-mode': mode, onclick: () => view(mode) }, label)));
  view(matchMedia('(min-width: 1181px)').matches ? 'desktop' : 'phone');

  frame.addEventListener('load', () => {
    const doc = frame.contentDocument;
    const section = doc?.querySelector(SELECTORS[key] || `section#${key}`);
    stage.classList.remove('is-loading');
    if (!section) { stage.replaceChildren(h('p', { class: 'widget-empty' }, 'L’aperçu n’est pas disponible pour cette partie.')); return; }
    doc.body.replaceChildren(section);
    for (const link of doc.querySelectorAll('a, button, input, iframe')) { link.style.pointerEvents = 'none'; link.tabIndex = -1; }
    const walker = doc.createTreeWalker(section, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) if (squash(walker.currentNode.nodeValue)) texts.push(walker.currentNode);
    const used = new Set();
    const images = [...section.querySelectorAll('img')];
    for (const item of items) {
      if (item.type === 'text') {
        const found = texts.find((n) => !used.has(n) && squash(n.nodeValue) === squash(item.value));
        if (found) { used.add(found); nodes.set(item, found); }
      } else {
        const name = item.src.split('/').pop();
        const found = images.find((i) => !used.has(i) && i.getAttribute('src')?.endsWith(name));
        if (found) { used.add(found); found.loading = 'eager'; nodes.set(item, found); }
      }
    }
  });

  const element = (item) => { const n = nodes.get(item); return n && (n.nodeType === 3 ? n.parentElement : n); };
  let marked = null;
  return {
    node: h('aside', { class: 'editor-preview' }, h('div', { class: 'preview-head' }, h('h2', null, 'Aperçu en direct'), tabs), stage,
      h('p', { class: 'help' }, 'Il suit ce que vous écrivez. Rien ne change sur le site avant « Enregistrer » puis « Publier ».')),
    text(item, value) { const n = nodes.get(item); if (n) n.nodeValue = value; },
    image(item, src) { const n = nodes.get(item); if (n) n.src = src; },
    mark(item) {                                                  // entoure dans l'aperçu ce que l'on est en train de modifier
      if (marked) marked.style.outline = '';
      marked = item && element(item);
      if (!marked) return;
      marked.style.outline = '5px solid #f3cb41';
      marked.style.outlineOffset = '4px';
      const win = frame.contentWindow;
      win.scrollTo({ top: marked.getBoundingClientRect().top + win.scrollY - win.innerHeight / 3, behavior: 'smooth' });
    },
    reload() { nodes.clear(); stage.classList.add('is-loading'); frame.contentWindow.location.reload(); },
  };
}

export async function textView(page, key, { can }) {
  const section = sectionOfBlock(page, key);
  const direct = section?.href === textHref(page, key);          // « À propos », « Notre vision » : le menu ouvre le texte lui-même
  const back = !section || direct ? ['#/', 'Tableau de bord'] : [section.href, section.label];
  const block = await get(`/content/${page}/${key}`);
  let body = block.body;
  const { parts, items } = parse(body);
  for (const item of items) if (item.type === 'image') item.src = readAttr(parts[item.index], 'src');
  const preview = livePreview(page, key, items);
  const readers = [];
  const unsaved = h('p', { class: 'unsaved', role: 'status', hidden: true }, 'Modifications non enregistrées');
  const changed = () => { dirty.on = true; unsaved.hidden = false; };

  // Les textes, rangés par blocs : un nouveau bloc à chaque sous-titre
  const groups = [{ title: 'Textes', fields: [] }];
  const photos = [];

  for (const item of items) {
    if (item.type === 'text') {
      if (item.label === 'Sous-titre') groups.push({ title: item.value, fields: [] });
      const [role, hint] = ROLES[item.label] || ROLES.Texte;
      const input = h('textarea', { rows: String(Math.min(9, Math.max(1, Math.ceil(item.value.length / 55)))), class: `role-${role}`,
        oninput: () => { changed(); preview.text(item, squash(input.value)); },
        onfocus: () => preview.mark(item), onblur: () => preview.mark(null) }, item.value);
      readers.push(() => {
        const v = input.value.replace(/\s*\n\s*/g, ' ').trim();
        if (v === item.value) return;                                       // inchangé : on garde l'écriture d'origine
        const old = parts[item.index];
        parts[item.index] = old.match(/^\s*/)[0] + encode(v) + old.match(/\s*$/)[0];
        item.value = v;
      });
      item.input = input;
      const wrap = field(item.label, input);
      wrap.classList.add('role-field', `role-field--${role}`);
      wrap.querySelector('label').replaceChildren(h('i', { class: 'role-sample', 'aria-hidden': 'true' }, 'Aa'), h('span', { class: 'role-name' }, item.label), hint && h('span', { class: 'role-hint' }, hint));
      groups[groups.length - 1].fields.push(wrap);
      continue;
    }
    const tag = parts[item.index];
    const alt = h('input', { type: 'text', value: readAttr(tag, 'alt'), oninput: changed, onfocus: () => preview.mark(item), onblur: () => preview.mark(null) });
    const img = h('img', { src: mediaUrl(item.src), alt: '', class: /\.(svg|png)$/i.test(item.src) ? 'is-contain' : false });
    let newSrc = null;
    readers.push(() => {
      let t = parts[item.index];
      if (newSrc) t = t.replace(/(\ssrc=")[^"]*(")/, (_, a, b) => a + attr(newSrc) + b);
      if (alt.value !== readAttr(t, 'alt')) t = t.replace(/(\salt=")[^"]*(")/, (_, a, b) => a + attr(alt.value) + b);
      parts[item.index] = t;
    });
    photos.push(h('div', { class: 'photo-card' },
      h('div', { class: 'photo-card-image' }, img, h('button', { type: 'button', class: 'btn btn--small', onclick: async () => {
        const m = await chooseMedia();
        if (!m) return;
        newSrc = page === 'accueil' ? m.path : `../${m.path}`;
        img.src = mediaUrl(m.path);
        img.classList.toggle('is-contain', /\.(svg|png)$/i.test(m.path));
        preview.image(item, mediaUrl(m.path));
        if (!alt.value && m.alt) alt.value = m.alt;
        changed();
      } }, icon('photo'), 'Changer')),
      field('Que montre la photo ?', alt)));
  }

  const save = async (next, button) => {
    button.disabled = true;
    try {
      const heading = items.find((i) => i.type === 'text' && /^(Grand titre|Titre)$/.test(i.label));
      await put(`/content/${page}/${key}`, { body: next, ...(heading && { title: heading.value }) });
      body = next;
      dirty.on = false;
      unsaved.hidden = true;
      toast(can('publier') ? 'Enregistré. Pensez à publier.' : 'Enregistré');
    } finally { button.disabled = false; }
  };

  const cards = groups.filter((g) => g.fields.length).map((g) => h('section', { class: 'card editor-card' }, h('h2', null, g.title), g.fields));
  if (photos.length) cards.push(h('section', { class: 'card editor-card' }, h('h2', null, photos.length > 1 ? 'Photos' : 'Photo'), h('div', { class: 'photo-grid' }, photos)));

  const submit = h('button', { type: 'submit', class: 'btn btn--primary btn--large' }, 'Enregistrer');
  const form = h('form', { class: 'form', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    readers.forEach((r) => r());
    await save(parts.join(''), submit);
    if (raw) raw.value = body;
  } },
  cards.length ? cards : h('div', { class: 'card' }, h('p', null, 'Cette partie ne contient pas de texte à modifier.')),
  h('div', { class: 'savebar' }, submit, h('a', { class: 'btn btn--large', href: back[0] }, 'Annuler'), unsaved));

  // mode réservé à l'administrateur : le code de la zone, pour ajouter ou retirer un paragraphe
  let raw = null;
  let advanced = null;
  if (can('*')) {
    raw = h('textarea', { rows: '18', class: 'code', spellcheck: 'false', oninput: changed }, body);
    advanced = h('details', { class: 'card more' }, h('summary', null, 'Mode avancé : modifier le code'),
      h('p', { class: 'help' }, 'Pour ajouter ou retirer des paragraphes. Ne supprimez pas les lignes <!--@…--> ni les mots entre {{…}}.'),
      field('Code de la zone', raw),
      h('button', { type: 'button', class: 'btn', onclick: async (e) => {
        await save(raw.value, e.currentTarget);
        window.dispatchEvent(new HashChangeEvent('hashchange'));            // recharge les champs
      } }, 'Enregistrer le code'));
  }

  const full = `/apercu/${page === 'accueil' ? '' : `pages/${page}.html`}${page === 'accueil' && !SELECTORS[key] ? `#${key}` : ''}`;
  return h('div', { class: 'editor-page' },
    pageHead(direct ? section.label : blockLabel(page, key), direct ? 'Le texte de cette section de la page d’accueil.' : section?.label,
      h('a', { class: 'btn', href: full, target: '_blank', rel: 'noopener noreferrer' }, icon('external'), 'Voir sur le site'), back),
    h('div', { class: 'editor' }, h('div', { class: 'editor-form' }, form, advanced), preview.node));
}
