import { LEVELS } from './levels.js';
import { loadModels } from './models.js';
import { loadImages } from './textures.js';

// Les modèles 3D et les images se chargent pendant l'écran titre ; le bouton d'entrée attend la fin.
const startButton = document.getElementById('btn-start');
startButton.disabled = true;
try {
  const [models] = await Promise.all([loadModels(LEVELS), loadImages()]);
  // Les modules du jeu (props.js, stairs.js…) dessinent leurs textures dès leur chargement :
  // ils ne s'importent qu'une fois les images là.
  const { Game } = await import('./game.js');
  const game = new Game(document.getElementById('game'), models);
  game.start();
  startButton.disabled = false;
  // `?debug` expose le jeu dans la console pour l'inspecter.
  if (new URLSearchParams(window.location.search).has('debug')) window.hotel = game;
} catch (error) {
  document.querySelector('#screen-title .warn').textContent =
    `Impossible de démarrer le jeu : ${error.message}`;
  startButton.hidden = true;
  throw error;
}
