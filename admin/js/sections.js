// Le menu de la console suit le site : la page d'accueil de haut en bas, puis les autres pages.
// Chaque entrée réunit tout ce qui concerne sa section : ses textes (zones des pages) et son contenu.
//   id      identifiant de l'entrée du menu
//   href    écran principal (liste, réglages, texte unique ou liste de textes)
//   blocks  zones de texte rattachées : [page, clé, libellé]
const text = (page, key) => `#/content/${page}/${key}`;

export const HOME = [
  { id: 'slides', label: 'Slides', icon: 'slides', href: '#/r/slides', blocks: [] },
  { id: 'apropos', label: 'À propos', icon: 'text', href: text('accueil', 'a-propos'), blocks: [['accueil', 'a-propos', 'Texte de la section']] },
  { id: 'vision', label: 'Notre vision', icon: 'star', href: text('accueil', 'vision'), blocks: [['accueil', 'vision', 'Texte de la section']] },
  { id: 'programmes', label: 'Programmes', icon: 'programme', href: '#/r/programmes',
    blocks: [['accueil', 'programme', 'Titre sur la page d’accueil'], ['programmes', 'hero', 'Haut de la page Programmes'], ['programmes', 'adhesion', 'Bas de la page Programmes']] },
  { id: 'chiffres', label: 'Chiffres clés', icon: 'chart', href: '#/settings/chiffres', blocks: [['accueil', 'implantation', 'Titre au-dessus des chiffres']] },
  { id: 'agenda', label: 'Agenda', icon: 'calendar', href: '#/r/agenda', blocks: [['accueil', 'prochains-evenements', 'Titre et phrase de la section']] },
  { id: 'events', label: 'Événements passés', icon: 'video', href: '#/r/events', blocks: [['accueil', 'evenements', 'Titre de la section']] },
  { id: 'contact', label: 'Contact', icon: 'phone', href: '#/settings/contact', blocks: [['accueil', 'contact', 'Titre et phrase de la section']] },
  { id: 'members', label: 'Équipe', icon: 'users', href: '#/r/members',
    blocks: [['accueil', 'equipe-dirigeante', 'Texte sur la page d’accueil'], ['membres', 'hero', 'Haut de la page Équipe']] },
  { id: 'partners', label: 'Partenaires', icon: 'partner', href: '#/r/partners', blocks: [['accueil', 'partenaires', 'Titre de la section']] },
];

export const PAGES_MENU = [
  { id: 'qui', label: 'Qui sommes-nous', icon: 'site', href: '#/page/qui', intro: 'La page « À propos du PNRD », de haut en bas.',
    blocks: [['a-propos', 'hero', 'Titre en haut de la page'], ['a-propos', 'creation', 'Création du parti'], ['a-propos', 'ideologie', 'Idéologie et doctrine'],
      ['a-propos', 'valeurs', 'Nos valeurs'], ['a-propos', 'embleme', 'Notre emblème'], ['a-propos', 'organisation', 'Organisation'], ['a-propos', 'adhesion', 'Appel à nous rejoindre']] },
  { id: 'adhesion-page', label: 'Page Adhésion', icon: 'userPlus', href: '#/page/adhesion-page', intro: 'La page où l’on demande à rejoindre le parti.',
    blocks: [['adhesion', 'hero', 'Titre en haut de la page'], ['adhesion', 'aside', 'Pourquoi nous rejoindre']] },
  { id: 'legal', label: 'Pages légales', icon: 'shield', href: '#/page/legal', intro: 'Les mentions légales et la politique de confidentialité.',
    blocks: [['mentions-legales', 'hero', 'Mentions légales : titre'], ['mentions-legales', 'main', 'Mentions légales : texte'],
      ['confidentialite', 'hero', 'Confidentialité : titre'], ['confidentialite', 'main', 'Confidentialité : texte']] },
];

const ALL = [...HOME, ...PAGES_MENU];
export const sectionById = (id) => ALL.find((s) => s.id === id);
export const sectionOfBlock = (page, key) => ALL.find((s) => s.blocks.some(([p, k]) => p === page && k === key));
export const blockLabel = (page, key) => sectionOfBlock(page, key)?.blocks.find(([p, k]) => p === page && k === key)[2] || key;
export const textHref = text;
