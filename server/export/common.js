'use strict';
// Outils communs aux exports Excel : date de Kinshasa, nettoyage des catégories, phrases en français.
const { serial } = require('../xlsx/workbook');

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

/** Heure et date de Kinshasa, prises dans la base pour rester cohérentes avec le reste de la console */
async function context(db, user) {
  const { rows } = await db.query("SELECT to_char(now() AT TIME ZONE 'Africa/Kinshasa', 'YYYY-MM-DD HH24:MI:SS') AS now");
  const now = rows[0].now;
  return {
    now,
    today: now.slice(0, 10),
    monthKey: now.slice(0, 7),
    stamp: `${Number(now.slice(8, 10))} ${MONTHS[Number(now.slice(5, 7)) - 1]} ${now.slice(0, 4)} à ${now.slice(11, 16).replace(':', ' h ')}`,
    who: user.full_name,
    serial: serial(now),
  };
}

/** Nom de fichier sans accent ni espace : « adhesions-2026-12-14.xlsx » */
const fileName = (base, ctx) => `${base}-${ctx.today}.xlsx`;

const tidy = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

/**
 * Harmonise une colonne de texte libre : « kinshasa », « Kinshasa » et « KINSHASA » deviennent une seule écriture
 * (la plus fréquente). Excel compte sans tenir compte des majuscules : sans cela, les totaux seraient faux.
 */
function harmonizer(values, empty = 'Non renseigné') {
  const seen = new Map();
  for (const raw of values) {
    const t = tidy(raw);
    if (!t) continue;
    const key = t.toLocaleLowerCase('fr');
    if (!seen.has(key)) seen.set(key, new Map());
    seen.get(key).set(t, (seen.get(key).get(t) || 0) + 1);
  }
  const best = new Map();
  for (const [key, variants] of seen) best.set(key, [...variants].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr'))[0][0]);
  return (v) => { const t = tidy(v); return t ? best.get(t.toLocaleLowerCase('fr')) : empty; };
}

const plural = (n, one, many) => (Math.abs(n) > 1 ? many : one);
const nb = (n, digits = 0) => Number(n).toLocaleString('fr-FR', { maximumFractionDigits: digits }).replace(/ | /g, ' ');
const percent = (x, digits = 0) => `${nb(x * 100, digits)} %`;
const monthLabel = (key) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;

/** Jours écoulés entre deux dates « murales » (texte), avec une décimale */
const daysBetween = (from, to) => Math.round((serial(to) - serial(from)) * 10) / 10;

/** Ajoute n mois à une clé « AAAA-MM » (n peut être négatif) */
function addMonths(key, n) {
  const d = new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Nom du jour de la semaine d'une date « AAAA-MM-JJ… » (lundi en premier dans la liste DAYS) */
function weekday(text) {
  const d = new Date(Date.UTC(Number(text.slice(0, 4)), Number(text.slice(5, 7)) - 1, Number(text.slice(8, 10))));
  return DAYS[(d.getUTCDay() + 6) % 7];
}

/** Mois le plus riche d'une série [{ key, count }] */
function peak(items) {
  return items.reduce((best, x) => (x.count > (best?.count ?? -1) ? x : best), null);
}

module.exports = { context, fileName, harmonizer, tidy, plural, nb, percent, monthLabel, daysBetween, peak, addMonths, weekday, MONTHS, DAYS };
