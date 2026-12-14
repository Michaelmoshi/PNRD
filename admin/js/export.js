// Bouton « Exporter en Excel » : prépare le classeur (synthèse, analyses, données) puis le télécharge
import { h, toast } from './dom.js';
import { icon } from './icons.js';
import { download } from './api.js';

// liste de la console → nom de l'export côté serveur
export const EXPORT_OF = { slides: 'slides', programmes: 'programmes', agenda: 'agenda', events: 'evenements', members: 'equipe', partners: 'partenaires' };

/**
 * name : nom de l'export (voir server/export/index.js) ; params : filtres éventuels, sous forme de texte « ?a=1 »
 * (ou une fonction qui les renvoie, pour lire les filtres affichés au moment du clic)
 */
export function exportButton(name, { label = 'Exporter en Excel', params = '' } = {}) {
  const text = h('span', null, label);
  const button = h('button', { type: 'button', class: 'btn btn--export', title: 'Un fichier Excel complet : synthèse, graphiques, analyses et données', onclick: async () => {
    button.disabled = true;
    button.classList.add('is-busy');
    text.textContent = 'Préparation du fichier…';
    try {
      const file = await download(`/export/${name}${typeof params === 'function' ? params() : params}`);
      toast(`Fichier téléchargé : ${file}`);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      button.disabled = false;
      button.classList.remove('is-busy');
      text.textContent = label;
    }
  } }, icon('download'), text);
  return button;
}
