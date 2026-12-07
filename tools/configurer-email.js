// Assistant : relie la console a une adresse Gmail pour l'envoi des e-mails.
// Le « mot de passe d'application » est saisi ici, ecrit dans .env (ignore par Git) et n'est jamais affiche.
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const nodemailer = require('nodemailer');

const ENV = path.join(__dirname, '..', '.env');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
let hidden = false;
const write = rl._writeToOutput.bind(rl);
rl._writeToOutput = (s) => write(hidden && !s.includes('\n') && !s.endsWith(': ') ? '*'.repeat(s.length) : s);
const lines = rl[Symbol.asyncIterator]();
async function ask(question, secret = false) {
  process.stdout.write(question);
  hidden = secret;
  const { value } = await lines.next();
  hidden = false;
  return (value || '').trim();
}

(async () => {
  console.log('\n  Envoi des e-mails de la console PNRD\n  ------------------------------------\n');
  const address = (await ask('Adresse Gmail (Entree pour infopnrd09@gmail.com) : ')) || 'infopnrd09@gmail.com';
  const code = (await ask('Mot de passe d\'application (16 lettres donnees par Google) : ', true)).replace(/\s/g, '');
  rl.close();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) throw new Error('Adresse e-mail incomplete.');
  if (!/^[a-z]{16}$/i.test(code)) throw new Error('Ce n\'est pas un mot de passe d\'application : Google en donne un de 16 lettres (pas votre mot de passe habituel).');

  const url = `smtps://${encodeURIComponent(address)}:${code}@smtp.gmail.com:465`;
  console.log('\nEnvoi d\'un e-mail d\'essai...');
  await nodemailer.createTransport(url).sendMail({
    from: `PNRD <${address}>`, to: address,
    subject: 'Console PNRD : essai réussi',
    text: 'Si vous lisez ce message, la console du PNRD peut envoyer des e-mails.',
  });

  // enregistre seulement apres un envoi reussi, en gardant les autres lignes
  const kept = (fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8') : '').split(/\r?\n/).filter((l) => l.trim() && !/^\s*(SMTP_URL|MAIL_FROM)=/.test(l));
  fs.writeFileSync(ENV, [...kept, `SMTP_URL=${url}`, `MAIL_FROM=PNRD <${address}>`, ''].join('\n'), 'utf8');
  console.log(`\nReussi. Un e-mail d'essai est arrive dans la boite ${address}.`);
})().catch((e) => {
  rl.close();
  console.error(`\nEchec : ${/535|Username and Password|Invalid login/i.test(e.message) ? 'Google refuse ce code. Verifiez l\'adresse, ou creez un nouveau mot de passe d\'application.' : e.message}`);
  console.error('Rien n\'a ete modifie.');
  process.exit(1);
});
