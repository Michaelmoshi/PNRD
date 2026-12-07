// Textes des pages : hors administrateur, seuls les mots et les photos peuvent changer, jamais la mise en page.
// Toute balise doit rester identique : impossible ainsi d'introduire du code dans une page du site.
const MARKUP = /(<!--[\s\S]*?-->|<svg[\s\S]*?<\/svg>|<iframe[\s\S]*?<\/iframe>|<[^>]+>)/;
const IMG_ATTR = /\s(src|alt)="([^"]*)"/g;

// photo du site ou image en https
const safeSrc = (v) => /^(?:(?:\.\.\/)?assets\/(?!.*\.\.)[\w\-./%]+|https:\/\/[^\s"'<>]+)$/.test(v);
const names = (tag) => [...tag.matchAll(IMG_ATTR)].map((m) => m[1]).join();

function sameLayout(before, after) {
  const a = before.split(MARKUP);
  const b = after.split(MARKUP);
  if (a.length !== b.length) return false;
  return b.every((part, i) => {
    if (i % 2 === 0) return !part.includes('<');                       // texte : aucune balise nouvelle
    if (part === a[i]) return true;
    if (!/^<img\s/i.test(part) || !/^<img\s/i.test(a[i])) return false; // seule une photo peut changer
    if ([...part.matchAll(IMG_ATTR)].some(([, name, v]) => (name === 'src' ? !safeSrc(v) : /[<>]/.test(v)))) return false;
    return names(part) === names(a[i]) && part.replace(IMG_ATTR, '') === a[i].replace(IMG_ATTR, '');
  });
}

module.exports = { sameLayout };
