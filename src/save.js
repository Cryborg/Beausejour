// Sauvegarde de la partie dans le stockage du navigateur (une seule partie à la fois).
// Ce module ne fait que lire, écrire et effacer ; game.js et story.js disent quoi y mettre.

const KEY = 'beausejour.partie';
/**
 * À augmenter quand le format change ou qu'une partie sauvée ne se relit plus telle quelle
 * (portes d'un étage ajoutées ou retirées) : une sauvegarde d'un autre format est refusée,
 * pas devinée.
 */
const VERSION = 2;

/**
 * La sauvegarde en cours : `{ data }`, `{ error }` si elle existe mais est illisible (format
 * ancien, données abîmées, stockage interdit), ou null s'il n'y en a pas.
 */
export function readSave() {
  let raw;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch (error) {
    return { error: `stockage du navigateur indisponible (${error.message})` };
  }
  if (raw === null) return null;
  try {
    const data = JSON.parse(raw);
    if (data.version !== VERSION) return { error: `sauvegarde d'une autre version du jeu (${data.version})` };
    return { data };
  } catch (error) {
    return { error: `sauvegarde abîmée (${error.message})` };
  }
}

/** Écrit la partie ; lève une erreur si le navigateur refuse (le jeu l'affiche). */
export function writeSave(data) {
  window.localStorage.setItem(KEY, JSON.stringify({ version: VERSION, savedAt: Date.now(), ...data }));
}

export function clearSave() {
  try {
    window.localStorage.removeItem(KEY);
  } catch (error) {
    throw new Error(`Impossible d'effacer la sauvegarde : ${error.message}`, { cause: error });
  }
}
