import { Game } from './game.js';
import { LEVELS } from './levels.js';
import { loadModels } from './models.js';

// Les modèles 3D se chargent pendant l'écran titre ; le bouton d'entrée attend la fin.
const startButton = document.getElementById('btn-start');
startButton.disabled = true;
try {
  const models = await loadModels(LEVELS);
  const game = new Game(document.getElementById('game'), models);
  game.start();
  startButton.disabled = false;
  // `?debug` expose le jeu dans la console pour l'inspecter.
  if (new URLSearchParams(window.location.search).has('debug')) window.hotel = game;
} catch (error) {
  document.querySelector('#screen-title .warn').textContent =
    `Impossible de démarrer le rendu 3D (WebGL indisponible ?) : ${error.message}`;
  startButton.hidden = true;
  throw error;
}
