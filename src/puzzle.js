// Énigmes tirées une fois par partie, quand le joueur entre dans l'hôtel (`drawPuzzle`) : mourir
// garde la même partie, donc les mêmes codes. Une partie sauvegardée garde les siens (save.js).
// Les codes sont des liaisons vivantes : les modules qui les importent lisent toujours ceux du
// dernier tirage. Ils valent null avant le premier : n'en rien lire au chargement d'un module.
import { PUZZLE } from './config.js';
import { t } from './i18n.js';

const randInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

const TECH_CODE_DIGITS = 4;
const TECH_CODE_FORMAT = new RegExp(`^\\d{${TECH_CODE_DIGITS}}$`);
const [MIN_HOUR, MAX_HOUR] = PUZZLE.alarmHours;
const MINUTE_STEP = PUZZLE.alarmMinuteStep;
// Un réglage qui donnerait une heure hors format (« 010:30 », « 06:7.5 ») fait échouer le
// démarrage, plutôt qu'une partie sur deux dont la sauvegarde ne se relirait pas.
if (![MIN_HOUR, MAX_HOUR, MINUTE_STEP].every(Number.isInteger) || MIN_HOUR < 0 || MIN_HOUR > MAX_HOUR || MAX_HOUR > 23
  || MINUTE_STEP < 1 || 60 % MINUTE_STEP !== 0) {
  throw new Error(`PUZZLE de config.js : heures ou pas des minutes impossibles (${PUZZLE.alarmHours}, ${MINUTE_STEP})`);
}

/**
 * Code du local technique (5e) : Nina le dicte au téléphone en deux nombres (« Le code de la
 * porte, c'est 22, 30. »).
 */
export let TECH_CODE = null;
/** Heure du réveil de la 208, affichée sur le radio-réveil (« 06:45 ») ; le coffre s'ouvre avec « 0645 ». */
export let ALARM_TIME = null;
export let SAFE_CODE = null;

/** Vrai si `saved` (`{ techCode, alarmTime }`, d'une sauvegarde) est un tirage qu'une partie peut reprendre. */
export const isPuzzle = (saved) => typeof saved?.techCode === 'string' && TECH_CODE_FORMAT.test(saved.techCode)
  && typeof saved.alarmTime === 'string' && /^\d\d:\d\d$/.test(saved.alarmTime);

const twoDigits = (n) => String(n).padStart(2, '0');

/**
 * Tire les codes d'une nouvelle partie (`saved` null), ou reprend ceux d'une partie sauvegardée :
 * des codes illisibles lèvent une erreur, jamais un nouveau tirage, que le joueur ne connaîtrait pas.
 */
export function drawPuzzle(saved) {
  if (saved !== null) {
    if (!isPuzzle(saved)) throw new Error(t('save.badCodes'));
    TECH_CODE = saved.techCode;
    ALARM_TIME = saved.alarmTime;
  } else {
    TECH_CODE = Array.from({ length: TECH_CODE_DIGITS }, () => randInt(0, 9)).join('');
    ALARM_TIME = `${twoDigits(randInt(MIN_HOUR, MAX_HOUR))}:${twoDigits(randInt(0, 60 / MINUTE_STEP - 1) * MINUTE_STEP)}`;
  }
  SAFE_CODE = ALARM_TIME.replace(':', '');
}
