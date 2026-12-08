// Agenda : regles de mise en ligne et publication de l'agenda SEUL.
// Les autres modifications en attente restent privees jusqu'au bouton « Publier ».
const db = require('./db');
const auth = require('./auth');
const publish = require('./publish');
const { NOW } = require('../tools/horloge');

const isDue = async (when) => (await db.query(`SELECT $1::timestamp <= ${NOW} AS due`, [when])).rows[0].due;
const refuse = (status, message) => Object.assign(new Error(message), { status });

// Avant d'ecrire : qui peut mettre en ligne, et coherence entre « visible » et « programme »
async function guard(req, id, data) {
  const current = id ? (await db.query('SELECT published, publish_at FROM agenda WHERE id = $1', [id])).rows[0] : null;
  const publisher = auth.can(req.user, 'publier');
  if (data) {
    if (data.published !== undefined && data.publish_at === undefined) data.publish_at = null;
    if (data.publish_at) {
      if (await isDue(data.publish_at)) throw refuse(400, 'Choisissez un moment à venir, ou « Tout de suite ».');
      data.published = false;
    }
    if (!id && data.published === undefined) data.published = publisher;
  }
  const goesPublic = data && (data.published || data.publish_at);
  const isPublic = current && (current.published || current.publish_at);
  if (!publisher && (goesPublic || isPublic)) {
    throw refuse(403, 'Votre compte ne permet pas de mettre en ligne : enregistrez en brouillon et demandez à un responsable.');
  }
  return current;
}

// Apres l'ecriture : le site suit si l'evenement etait ou devient visible
async function after(before, row) {
  if (!before?.published && !row?.published) return null;
  return refreshSite();
}

let queue = Promise.resolve();                       // une mise en ligne a la fois
function refreshSite() {
  const run = queue.then(() => publish.refreshAgenda()).catch((e) => { console.error('Agenda :', e.message); return 'erreur'; });
  queue = run;
  return run;
}

// Chaque minute : mises en ligne programmees arrivees a echeance, et evenements passes a retirer (changement de jour)
let day = null;
async function tick() {
  const due = await db.query(`UPDATE agenda SET published = true, publish_at = NULL WHERE publish_at <= ${NOW} RETURNING id, title`);
  for (const e of due.rows) {
    await db.query("INSERT INTO audit_log (action, entity, entity_id, details) VALUES ('publier','agenda',$1,$2)", [String(e.id), { titre: e.title, programme: true }]);
  }
  const today = (await db.query(`SELECT (${NOW})::date AS d`)).rows[0].d;
  if (due.rowCount || today !== day) {
    if (await refreshSite() !== 'erreur') day = today;
  }
  return due.rowCount;
}

function schedule() {
  const run = () => tick().catch((e) => console.error('Agenda :', e.message));
  run();
  setInterval(run, 60e3).unref();
}

module.exports = { guard, after, tick, schedule, refreshSite };
