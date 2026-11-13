// Énigmes tirées une fois par partie, au chargement de la page (« Rejouer » recharge) :
// mourir garde la même partie, donc les mêmes codes.
import { PUZZLE } from './config.js';

const randInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

/** Code du local technique (5e) : Nina le dicte chiffre par chiffre au téléphone. */
export const TECH_CODE = Array.from({ length: 4 }, () => randInt(0, 9)).join('');

/** Heure du réveil de la 208, affichée sur le radio-réveil (« 06:45 ») ; le coffre s'ouvre avec « 0645 ». */
const [minHour, maxHour] = PUZZLE.alarmHours;
const step = PUZZLE.alarmMinuteStep;
export const ALARM_TIME = `0${randInt(minHour, maxHour)}:${String(randInt(0, 60 / step - 1) * step).padStart(2, '0')}`;
export const SAFE_CODE = ALARM_TIME.replace(':', '');
