import { LEVELS } from './levels.js';
import { loadModels } from './models.js';

// Les modèles 3D et les images se chargent pendant l'écran titre ; le choix du joueur
// (title-menu.js) n'apparaît qu'une fois le jeu prêt. Les modules qui affichent du texte
// (i18n.js et ceux qui l'importent) se chargent dans le `try` : une traduction incomplète fait
// échouer le démarrage, l'erreur à l'écran.
let t = null;
try {
  const i18n = await import('./i18n.js');
  t = i18n.t;
  i18n.translatePage();
  const { loadImages } = await import('./textures.js');
  const [models] = await Promise.all([loadModels(LEVELS), loadImages()]);
  // Les modules du jeu (props.js, stairs.js…) dessinent leurs textures dès leur chargement :
  // ils ne s'importent qu'une fois les images là.
  const { Game } = await import('./game.js');
  const game = new Game(document.getElementById('game'), models);
  game.start();
  // `?debug` expose le jeu dans la console pour l'inspecter.
  if (new URLSearchParams(window.location.search).has('debug')) window.hotel = game;
} catch (error) {
  // Sans textes (traduction incomplète), le message de l'erreur se montre seul.
  document.querySelector('#screen-title .warn').textContent = t ? t('startup.failed', { reason: error.message }) : error.message;
  document.getElementById('profiles').hidden = true;
  throw error;
}
