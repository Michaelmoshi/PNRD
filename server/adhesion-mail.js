// E-mails d'une demande d'adhesion : confirmation au candidat, alerte (sans donnee personnelle) au secretariat
const db = require('./db');
const mail = require('./mail');

const DAILY_MAX = 100;                     // au-dela, plus aucun e-mail automatique ce jour-la (abus du formulaire)
const DEFAULTS = {
  'adhesion.alertes': '',
  'adhesion.objet': 'PNRD : votre demande d’adhésion a bien été reçue',
  'adhesion.texte': 'Bonjour {prenom},\n\nNous avons bien reçu votre demande d’adhésion au Parti National du Renouveau pour le Développement. Notre équipe l’étudie et vous recontactera.\n\nSi vous n’êtes pas à l’origine de cette demande, écrivez-nous à infopnrd09@gmail.com pour la faire supprimer.\n\nPNRD',
};

async function templates() {
  const { rows } = await db.query("SELECT key, value FROM settings WHERE key LIKE 'adhesion.%'");
  const saved = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, saved[k] || v]));
}

const addresses = (value) => String(value || '').split(/[,;\s]+/).filter(Boolean);
const validAddress = (a) => /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(a);
// le prenom vient d'un inconnu : on n'insere que ce qui ressemble a un prenom (ni lien ni message publicitaire)
const safeName = (n) => (/^[\p{L}][\p{L}' -]{0,39}$/u.test(n) ? n : '');
const adminUrl = () => (process.env.ADMIN_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');

// Appelee apres l'enregistrement ; une panne d'e-mail ne fait jamais perdre une demande
async function notify({ id, email, prenom }) {
  const t = await templates();
  const { rows } = await db.query(
    `SELECT count(*)::int AS today, count(*) FILTER (WHERE email = $1)::int AS same FROM applications WHERE created_at > now() - interval '1 day'`, [email]);
  if (rows[0].today > DAILY_MAX) return;
  const messages = [];
  if (rows[0].same <= 1) {                  // une seule confirmation par jour a la meme adresse
    const name = safeName(prenom);
    messages.push({ to: email, subject: t['adhesion.objet'], text: t['adhesion.texte'].replace(/ ?\{prenom\}/g, name ? ` ${name}` : '').trim() });
  }
  for (const to of addresses(t['adhesion.alertes']).filter(validAddress)) {
    messages.push({ to, subject: 'PNRD : nouvelle demande d’adhésion', text: `Une nouvelle demande d’adhésion est arrivée.\n\nPour la consulter, connectez-vous à la console :\n${adminUrl()}/admin/#/applications/${id}` });
  }
  for (const m of messages) await mail.send(m).catch((e) => console.error('E-mail d’adhesion :', e.message));
}

module.exports = { notify, templates, addresses, validAddress, DEFAULTS };
