// Sauvegardes dans le stockage du navigateur : PROFILE_COUNT profils de joueur, chacun avec son
// nom et sa partie en cours (une au plus). Ce module lit, écrit et efface, et ne rend une partie
// que si l'écran titre peut l'afficher et en reprendre les codes ; game.js et story.js disent
// quoi mettre dans une partie, title-menu.js gère les profils.
import { LEVELS } from './levels.js';
import { isPuzzle } from './puzzle.js';
import { t } from './i18n.js';

/** Nombre d'emplacements de joueur, numérotés de 1 à PROFILE_COUNT. */
export const PROFILE_COUNT = 3;
const SLOTS = Array.from({ length: PROFILE_COUNT }, (_, i) => i + 1);
/** Longueur maximale d'un nom de joueur. */
export const NAME_LENGTH = 20;

const nameKey = (slot) => `beausejour.profil.${slot}`;
const gameKey = (slot) => `beausejour.partie.${slot}`;
/** Partie unique d'avant les profils : reprise par le premier emplacement libre (voir adoptLegacySave). */
const LEGACY_KEY = 'beausejour.partie';
/**
 * À augmenter quand le format change ou qu'une partie sauvée ne se relit plus telle quelle
 * (portes d'un étage ajoutées ou retirées, charge de la lampe) : une sauvegarde d'un autre
 * format est refusée, pas devinée.
 */
const VERSION = 3;

/** Nom proposé pour l'emplacement `slot`, et pris si le joueur n'en donne pas. */
export const defaultName = (slot) => t('title.defaultName', { number: slot });

/**
 * Les emplacements, de 1 à PROFILE_COUNT : null s'il est libre, sinon `{ slot, name, save }`,
 * où `save` est null (pas de partie en cours), `{ data }`, ou `{ error }` si la partie est
 * illisible (format ancien, données abîmées). Range d'abord la partie d'avant les profils
 * (adoptLegacySave). Lève une erreur si le navigateur refuse de lire ou d'écrire son stockage.
 */
export function readProfiles() {
  const storage = browserStorage();
  adoptLegacySave(storage);
  return SLOTS.map((slot) => {
    const name = storage.getItem(nameKey(slot));
    return name === null ? null : { slot, name, save: parseSave(storage.getItem(gameKey(slot))) };
  });
}

/** Crée le profil de l'emplacement `slot`, ou le renomme ; un nom vide prend `defaultName`. */
export function writeProfile(slot, name) {
  browserStorage().setItem(nameKey(slot), cleanName(name) || defaultName(slot));
}

/** Supprime le profil de l'emplacement `slot` et sa partie. */
export function deleteProfile(slot) {
  const storage = browserStorage();
  storage.removeItem(gameKey(slot));
  storage.removeItem(nameKey(slot));
}

/** Écrit la partie du profil `slot` ; lève une erreur si le navigateur refuse (le jeu l'affiche). */
export function writeSave(slot, data) {
  browserStorage().setItem(gameKey(slot), JSON.stringify({ version: VERSION, savedAt: Date.now(), ...data }));
}

/** Efface la partie du profil `slot`, qui garde son nom. */
export function clearSave(slot) {
  browserStorage().removeItem(gameKey(slot));
}

/** Nom tel qu'on le garde : espaces superflus retirés, NAME_LENGTH caractères au plus. */
function cleanName(name) {
  return name.replace(/\s+/g, ' ').trim().slice(0, NAME_LENGTH);
}

function browserStorage() {
  try {
    return window.localStorage;
  } catch (error) {
    throw new Error(t('save.storageUnavailable', { reason: error.message }), { cause: error });
  }
}

/**
 * `{ data }` pour une partie que l'écran titre peut afficher (étage, date) et reprendre (codes
 * de l'énigme), `{ error }` sinon. Le reste n'est lu qu'à la reprise : ce qui ne s'y relit pas
 * fait échouer l'entrée dans l'hôtel, que l'écran titre affiche (TitleMenu.#enter).
 */
function parseSave(raw) {
  if (raw === null) return null;
  try {
    const data = JSON.parse(raw);
    if (data.version !== VERSION) return { error: t('save.otherVersion', { version: data.version }) };
    if (!Number.isInteger(data.floor) || !LEVELS[data.floor]) return { error: t('save.unknownFloor', { floor: data.floor }) };
    if (!Number.isFinite(new Date(data.savedAt).getTime())) return { error: t('save.badDate') };
    if (!isPuzzle(data.puzzle)) return { error: t('save.badCodes') };
    return { data };
  } catch (error) {
    return { error: t('save.damaged', { reason: error.message }) };
  }
}

/**
 * La partie unique d'avant les profils devient celle du premier emplacement libre, à son nom
 * par défaut ; s'il n'y en a plus, elle reste en place jusqu'à ce qu'un emplacement se libère.
 * L'ancienne clé s'efface en dernier : une écriture refusée en route ne perd rien, la copie
 * reprend au chargement suivant dans le même emplacement (toujours sans nom, donc libre).
 */
function adoptLegacySave(storage) {
  const raw = storage.getItem(LEGACY_KEY);
  if (raw === null) return;
  const slot = SLOTS.find((s) => storage.getItem(nameKey(s)) === null);
  if (slot === undefined) return;
  storage.setItem(gameKey(slot), raw);
  storage.setItem(nameKey(slot), defaultName(slot));
  storage.removeItem(LEGACY_KEY);
}
