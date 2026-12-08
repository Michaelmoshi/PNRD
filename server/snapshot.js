// Copie du contenu du site (jamais les comptes, adhesions, messages ni l'historique) et corbeille des photos
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TRASH = process.env.TRASH_DIR || path.join(ROOT, 'corbeille');

// ordre d'insertion : les tables referencees d'abord
const TABLES = ['media', 'member_categories', 'members', 'slides', 'programmes', 'events', 'agenda', 'partners', 'content_blocks', 'settings'];
const SERIAL = ['media', 'member_categories', 'members', 'slides', 'programmes', 'events', 'agenda', 'partners'];
const TECHNICAL = "key LIKE 'site.%' OR key LIKE 'adhesion.%'";   // reglages du serveur : pas de retour en arriere

// une seule requete : la copie est coherente meme si quelqu'un modifie au meme moment
async function take(db) {
  const parts = TABLES.map((t) => `'${t}', (SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]'::jsonb) FROM ${t} x${t === 'settings' ? ` WHERE NOT (${TECHNICAL})` : ''})`);
  return (await db.query(`SELECT jsonb_build_object(${parts.join(', ')}) AS s`)).rows[0].s;
}

// a appeler dans une transaction
async function restore(client, snapshot) {
  const users = new Set((await client.query('SELECT id FROM users')).rows.map((u) => u.id));
  for (const t of [...TABLES].reverse()) await client.query(t === 'settings' ? `DELETE FROM settings WHERE NOT (${TECHNICAL})` : `DELETE FROM ${t}`);
  for (const t of TABLES) {
    let rows = snapshot[t] || [];
    if (!rows.length) continue;
    // un compte supprime depuis la copie ne doit pas bloquer la restauration
    rows = rows.map((r) => ({ ...r, ...('uploaded_by' in r && !users.has(r.uploaded_by) && { uploaded_by: null }), ...('updated_by' in r && !users.has(r.updated_by) && { updated_by: null }) }));
    const cols = Object.keys(rows[0]).map((c) => `"${c}"`).join(', ');
    await client.query(`INSERT INTO ${t} (${cols}) SELECT ${cols} FROM jsonb_populate_recordset(NULL::${t}, $1::jsonb)`, [JSON.stringify(rows)]);
  }
  for (const t of SERIAL) {
    await client.query(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), GREATEST((SELECT COALESCE(max(id), 0) FROM ${t}), nextval(pg_get_serial_sequence('${t}', 'id'))))`);
  }
}

// Tables temporaires du meme nom que les vraies, remplies avec une copie : toute lecture faite ensuite dans la
// transaction voit la copie. Les tables listees dans « current » gardent leur contenu actuel.
// A appeler dans une transaction que l'on annule.
async function shadow(client, snapshot, current = []) {
  for (const t of TABLES) {
    await client.query(`CREATE TEMP TABLE ${t} (LIKE public.${t} INCLUDING DEFAULTS) ON COMMIT DROP`);
    if (current.includes(t)) await client.query(`INSERT INTO pg_temp.${t} SELECT * FROM public.${t}`);
    else if (snapshot[t]?.length) {
      const cols = Object.keys(snapshot[t][0]).map((c) => `"${c}"`).join(', ');
      await client.query(`INSERT INTO pg_temp.${t} (${cols}) SELECT ${cols} FROM jsonb_populate_recordset(NULL::public.${t}, $1::jsonb)`, [JSON.stringify(snapshot[t])]);
    }
  }
  await client.query(`INSERT INTO pg_temp.settings SELECT * FROM public.settings WHERE ${TECHNICAL}`);
}

// ------------------------------------------------------------ corbeille : une photo supprimee reste recuperable
const isUpload = (rel) => typeof rel === 'string' && rel.startsWith('assets/uploads/') && !rel.includes('..');

function move(from, to) {
  if (!fs.existsSync(from)) return false;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  fs.unlinkSync(from);
  return true;
}

const trash = (rel) => isUpload(rel) && move(path.join(ROOT, rel), path.join(TRASH, rel));

// remet en place les photos d'une copie restauree ; renvoie le nombre de photos introuvables
function recover(snapshot) {
  let missing = 0;
  for (const { path: rel } of snapshot.media || []) {
    if (!isUpload(rel) || fs.existsSync(path.join(ROOT, rel))) continue;
    if (!move(path.join(TRASH, rel), path.join(ROOT, rel))) missing += 1;
  }
  return missing;
}

// vide de la corbeille les photos qu'aucune copie conservee ne reference plus
async function purgeTrash(db) {
  const folder = path.join(TRASH, 'assets', 'uploads');
  if (!fs.existsSync(folder)) return;
  const { rows } = await db.query("SELECT DISTINCT m->>'path' AS p FROM publications, jsonb_array_elements(snapshot->'media') m WHERE snapshot IS NOT NULL");
  const kept = new Set(rows.map((r) => r.p));
  for (const year of fs.readdirSync(folder)) {
    for (const file of fs.readdirSync(path.join(folder, year))) {
      if (!kept.has(`assets/uploads/${year}/${file}`)) fs.rmSync(path.join(folder, year, file), { force: true });
    }
  }
}

module.exports = { take, restore, shadow, trash, recover, purgeTrash, TRASH };
