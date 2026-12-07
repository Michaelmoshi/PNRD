// Envoi d'une video MP4 : ecrite directement sur le disque (jamais chargee en memoire), taille limitee
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const db = require('./db');
const auth = require('./auth');

const ROOT = path.join(__dirname, '..');
const FOLDER = path.join(ROOT, 'assets', 'uploads', 'videos');
const MAX = 100 * 1024 * 1024;
const slug = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\.[^.]*$/, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'video';
const refuse = (status, message) => Object.assign(new Error(message), { status });

async function upload(req, res, next) {
  const tooBig = 'Vidéo trop lourde : 100 Mo au maximum.';
  if (Number(req.headers['content-length']) > MAX) return res.status(413).json({ error: tooBig });
  fs.mkdirSync(FOLDER, { recursive: true });
  const name = `${slug(req.query.name || 'video')}-${crypto.randomBytes(3).toString('hex')}.mp4`;
  const partial = path.join(FOLDER, `${name}.partiel`);
  let size = 0;
  let head = Buffer.alloc(0);
  const check = new Transform({
    transform(chunk, _enc, done) {
      size += chunk.length;
      if (size > MAX) return done(refuse(413, tooBig));
      if (head.length < 12) {
        head = Buffer.concat([head, chunk.subarray(0, 12 - head.length)]);
        // un MP4 commence par un bloc « ftyp » ; « qt » = format .mov des iPhone, mal lu par les navigateurs
        if (head.length >= 12 && (head.toString('latin1', 4, 8) !== 'ftyp' || head.toString('latin1', 8, 12) === 'qt  ')) {
          return done(refuse(415, 'Ce fichier n’est pas une vidéo MP4. Sur iPhone : Réglages, Appareil photo, Formats, « Le plus compatible ».'));
        }
      }
      done(null, chunk);
    },
  });
  try {
    await pipeline(req, check, fs.createWriteStream(partial));
    if (head.length < 12) throw refuse(415, 'Le fichier est vide ou incomplet.');
    fs.renameSync(partial, path.join(FOLDER, name));
    const rel = `assets/uploads/videos/${name}`;
    const alt = typeof req.query.alt === 'string' ? req.query.alt.slice(0, 200) : '';
    const { rows } = await db.query('INSERT INTO media (path, kind, alt, uploaded_by) VALUES ($1,$2,$3,$4) RETURNING *', [rel, 'video', alt, req.user.id]);
    await auth.audit(req, 'envoyer', 'media', rows[0].id, { path: rel, octets: size });
    res.status(201).json(rows[0]);
  } catch (e) {
    fs.rmSync(partial, { force: true });
    if (e.status) { res.set('Connection', 'close'); return res.status(e.status).json({ error: e.message }); }
    next(e);
  }
}

module.exports = [auth.require('medias.ecrire'), upload];
