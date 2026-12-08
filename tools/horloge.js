// Les dates de l'agenda sont saisies et comparees a l'heure de Kinshasa, quel que soit le fuseau du serveur
const NOW = "(now() AT TIME ZONE 'Africa/Kinshasa')";
module.exports = { NOW };
