// Mode essai : rend la console accessible aux telephones connectes au MEME Wi-Fi que ce PC (lancer essai.bat)
const os = require('os');

const interfaces = Object.entries(os.networkInterfaces()).flatMap(([name, list]) => list.filter((i) => i.family === 'IPv4' && !i.internal).map((i) => ({ name, address: i.address })));
const privateAddress = (a) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a);
const real = interfaces.filter((i) => privateAddress(i.address) && !/virtual|vethernet|vmware|hyper-v|wsl|bluetooth|loopback/i.test(i.name));
const chosen = real.find((i) => /wi-?fi|wlan|sans fil/i.test(i.name)) || real[0];

if (!chosen) {
  console.error('\n  Ce PC n\'est pas connecte a un reseau Wi-Fi. Connectez-le, puis relancez essai.bat.\n');
  process.exit(1);
}
const port = process.env.PORT || 3000;
const url = `http://${chosen.address}:${port}`;
process.env.ADMIN_URL = url;                                   // les liens des e-mails ouvrent la console sur le telephone
process.env.ADMIN_ORIGINS = `http://localhost:${port},${url}`;

require('../server/index').listen(port, () => {
  console.log(`
  =====================================================
   MODE ESSAI : telephone connecte au meme Wi-Fi
  =====================================================

   Sur le telephone, ouvrez :   ${url}/admin/

   - Si le telephone n'arrive pas a ouvrir la page : sur ce PC, autorisez
     « Node.js » dans la fenetre du pare-feu Windows (reseaux prives).
   - A utiliser sur votre Wi-Fi a la maison, jamais sur un Wi-Fi public.
   - Pour arreter l'essai : fermez cette fenetre.
`);
});
