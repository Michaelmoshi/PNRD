// Copie chez nous les images encore hebergees sur d'autres sites :  node db/rapatrier-images.js
// Chaque image est telechargee, allegee, puis sa fiche pointe sur le fichier local (les pages ne changent pas autrement).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const { connect } = require('./lib');

const ROOT = path.join(__dirname, '..');
const slug = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'image';

(async () => {
  const db = await connect();
  const { rows } = await db.query("SELECT id, path, alt FROM media WHERE kind = 'image' AND path LIKE 'https://%' ORDER BY id");
  const year = String(new Date().getFullYear());
  fs.mkdirSync(path.join(ROOT, 'assets', 'uploads', year), { recursive: true });
  let failed = 0;
  for (const m of rows) {
    try {
      const res = await fetch(m.path, { signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`reponse ${res.status}`);
      const { data, info } = await sharp(Buffer.from(await res.arrayBuffer())).rotate().resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
      const rel = `assets/uploads/${year}/${slug(m.alt)}-${crypto.randomBytes(3).toString('hex')}.webp`;
      fs.writeFileSync(path.join(ROOT, rel), data);
      await db.query('UPDATE media SET path = $2, width = $3, height = $4 WHERE id = $1', [m.id, rel, info.width, info.height]);
      console.log(`rapatriee : ${m.alt} -> ${rel} (${Math.round(data.length / 1024)} Ko)`);
    } catch (e) {
      failed += 1;
      console.error(`ECHEC : ${m.alt} (${e.message}) : l'adresse d'origine est conservee`);
    }
  }
  await db.end();
  console.log(`${rows.length - failed} image(s) rapatriee(s), ${failed} echec(s).`);
})().catch((e) => { console.error(e.message); process.exit(1); });
