// Envoi des e-mails. Avec SMTP_URL (.env) : envoi reel. Sans, en developpement : l'e-mail est ecrit dans outbox/.
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');

const OUTBOX = path.join(__dirname, '..', 'outbox');
let transport = null;

// vrai quand les e-mails restent sur la machine (aucun serveur d'envoi configure, hors production)
const isTest = () => !process.env.SMTP_URL && process.env.NODE_ENV !== 'production';

async function send({ to, subject, text }) {
  if (process.env.SMTP_URL) {
    transport = transport || nodemailer.createTransport(process.env.SMTP_URL);
    await transport.sendMail({ from: process.env.MAIL_FROM || 'PNRD <no-reply@localhost>', to, subject, text });
    return;
  }
  if (process.env.NODE_ENV === 'production') throw new Error('SMTP_URL manquant : e-mail non envoye');
  fs.mkdirSync(OUTBOX, { recursive: true });
  fs.writeFileSync(path.join(OUTBOX, `${Date.now()}-${String(to).replace(/[^a-z0-9@.-]/gi, '_')}.txt`), `A : ${to}\nObjet : ${subject}\n\n${text}\n`, 'utf8');
}

module.exports = { send, isTest, OUTBOX };
