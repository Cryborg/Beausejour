// Langue du jeu : tout ce que lit le joueur passe par `t`. Une source par langue
// (src/i18n/<code>.json, à plat : clé → texte, `{nom}` pour ce qui s'insère) ; les répliques
// parlées ont la leur, src/lines.json, avec un texte par langue dans chaque réplique.
//
// La langue se fixe au chargement de la page et ne change plus : les modules dessinent leurs
// textures (enseignes, post-it) dès leur chargement. En changer (écran titre) l'enregistre, puis
// recharge la page. Dans Node (outils, tests), c'est le français.
import fr from './i18n/fr.json' with { type: 'json' };
import en from './i18n/en.json' with { type: 'json' };

/**
 * Langues prises en charge : leur nom dans la langue même, leur code régional (dates, nombres,
 * synthèse vocale) et leurs textes. Le français est la référence : toute autre langue a
 * exactement ses clés.
 */
export const LANGUAGES = {
  fr: { name: 'Français', locale: 'fr-FR', strings: fr },
  en: { name: 'English', locale: 'en-US', strings: en },
};
const REFERENCE = 'fr';
/** Préférence générale du navigateur, à côté des profils (save.js), pas dans l'un d'eux. */
const STORAGE_KEY = 'beausejour.langue';
/** Paramètre d'adresse qui impose une langue sans l'enregistrer (outils de vérification). */
const URL_PARAMETER = 'lang';

const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map(([, name]) => name).sort().join();

// Une clé qui manque, ou en trop, ou un texte qui n'insère pas les mêmes valeurs que le
// français : le jeu ne démarre pas.
for (const [code, { strings }] of Object.entries(LANGUAGES)) {
  const problems = [
    ...Object.keys(fr).filter((key) => !(key in strings)).map((key) => `${key} manque`),
    ...Object.keys(strings).filter((key) => !(key in fr)).map((key) => `${key} inconnue en français`),
    ...Object.keys(fr).filter((key) => key in strings && placeholders(strings[key]) !== placeholders(fr[key]))
      .map((key) => `${key} n'insère pas les mêmes valeurs qu'en français`),
  ];
  if (problems.length > 0) throw new Error(`Textes « ${code} » : ${problems.join(', ')}`);
}

/** La langue préférée du navigateur parmi celles du jeu, null s'il n'en parle aucune. */
function browserLanguage() {
  const codes = (navigator.languages?.length ? navigator.languages : [navigator.language]).filter(Boolean);
  return codes.map((code) => code.slice(0, 2).toLowerCase()).find((code) => code in LANGUAGES) ?? null;
}

/** La préférence enregistrée, null s'il n'y en a pas ou si le navigateur refuse de la lire. */
function storedLanguage() {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch (error) {
    console.warn('Langue enregistrée illisible, langue du navigateur à la place :', error);
    return null;
  }
}

function initialLanguage() {
  if (typeof window === 'undefined') return REFERENCE;
  const imposed = new URLSearchParams(window.location.search).get(URL_PARAMETER);
  if (imposed !== null) {
    if (!(imposed in LANGUAGES)) throw new Error(`langue inconnue : ${imposed}`);
    return imposed;
  }
  const stored = storedLanguage();
  return stored in LANGUAGES ? stored : browserLanguage() ?? REFERENCE;
}

/** Code de la langue de la partie (clé de LANGUAGES). */
export const language = initialLanguage();
/** Son code régional (« fr-FR ») : dates, nombres, synthèse vocale. */
export const locale = LANGUAGES[language].locale;

/**
 * Le texte `key` dans la langue du jeu, chaque `{nom}` remplacé par `params[nom]`. Une clé ou
 * une valeur qui manque lève une erreur.
 */
export function t(key, params = {}) {
  const text = LANGUAGES[language].strings[key];
  if (text === undefined) throw new Error(`texte inconnu : ${key}`);
  return text.replace(/\{(\w+)\}/g, (_, name) => {
    if (!(name in params)) throw new Error(`texte ${key} : valeur « ${name} » manquante`);
    return String(params[name]);
  });
}

/** Un nombre à `digits` décimales, écrit à la façon de la langue (« 1,5 », « 1.5 »). */
export const formatNumber = (n, digits) =>
  new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);

/** Une date et une heure courtes (« 14/11/2026 22:10 »). */
export const formatDate = (time) => new Date(time).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });

/** Enregistre la langue choisie ; lève une erreur si le navigateur refuse. Elle vaut au prochain chargement. */
export function chooseLanguage(code) {
  if (!(code in LANGUAGES)) throw new Error(`langue inconnue : ${code}`);
  window.localStorage.setItem(STORAGE_KEY, code);
}

/**
 * Remplit la page : chaque élément `data-i18n` reçoit son texte, qui peut porter du gras
 * (`<b>`) et citer un bouton de manette (`[PadA]`, nommé ensuite par Hud.setPadNames).
 */
export function translatePage(root = document) {
  document.documentElement.lang = language;
  for (const el of root.querySelectorAll('[data-i18n]')) {
    el.innerHTML = t(el.dataset.i18n).replace(/\[(Pad\w+)\]/g, '<span data-pad-button="$1"></span>');
  }
}
