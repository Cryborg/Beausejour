// Énigmes tirées une fois par partie, quand le joueur entre dans l'hôtel (`drawPuzzle`) : mourir
// garde la même partie, donc les mêmes codes. Une partie sauvegardée garde les siens (save.js).
// Les codes sont des liaisons vivantes : les modules qui les importent lisent toujours ceux du
// dernier tirage.
import { PUZZLE } from './config.js';

const randInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

/** Code du local technique (5e) : Nina le dicte au téléphone en deux nombres (« 22, 30 »). */
export let TECH_CODE = null;
/** Heure du réveil de la 208, affichée sur le radio-réveil (« 06:45 ») ; le coffre s'ouvre avec « 0645 ». */
export let ALARM_TIME = null;
export let SAFE_CODE = null;

/** Tire les codes d'une nouvelle partie, ou reprend `saved` (`{ techCode, alarmTime }`) d'une partie sauvegardée. */
export function drawPuzzle(saved = null) {
  const [minHour, maxHour] = PUZZLE.alarmHours;
  const step = PUZZLE.alarmMinuteStep;
  TECH_CODE = saved?.techCode ?? Array.from({ length: 4 }, () => randInt(0, 9)).join('');
  ALARM_TIME = saved?.alarmTime ?? `0${randInt(minHour, maxHour)}:${String(randInt(0, 60 / step - 1) * step).padStart(2, '0')}`;
  SAFE_CODE = ALARM_TIME.replace(':', '');
}
