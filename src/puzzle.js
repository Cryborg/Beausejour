// Énigmes tirées une fois par partie, au chargement de la page : mourir garde la même partie,
// donc les mêmes codes. Une partie sauvegardée garde les siens (save.js) ; une nouvelle partie
// efface la sauvegarde et recharge la page, ce qui en tire d'autres.
import { PUZZLE } from './config.js';
import { readSave } from './save.js';

const randInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
const saved = readSave()?.data?.puzzle;

/** Code du local technique (5e) : Nina le dicte au téléphone en deux nombres (« 22, 30 »). */
export const TECH_CODE = saved?.techCode ?? Array.from({ length: 4 }, () => randInt(0, 9)).join('');

/** Heure du réveil de la 208, affichée sur le radio-réveil (« 06:45 ») ; le coffre s'ouvre avec « 0645 ». */
const [minHour, maxHour] = PUZZLE.alarmHours;
const step = PUZZLE.alarmMinuteStep;
export const ALARM_TIME = saved?.alarmTime ?? `0${randInt(minHour, maxHour)}:${String(randInt(0, 60 / step - 1) * step).padStart(2, '0')}`;
export const SAFE_CODE = ALARM_TIME.replace(':', '');
