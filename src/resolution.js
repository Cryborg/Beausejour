// Résolution du rendu adaptée à la machine. Le rendu compte au plus un budget de pixels
// (`RENDER.resolution.pixels`), et un régulateur baisse ou remonte sa résolution d'un cran
// selon le temps d'image, pour tenir la fluidité sur une puce graphique modeste sans brouiller
// l'image d'un ordinateur qui en a les moyens. Réglages : RENDER.resolution de config.js.
import { MAX_PIXEL_RATIO, RENDER } from './config.js';

const { pixels, steps, lower, raise, retryAfter, smoothing, ignoreAbove } = RENDER.resolution;

/**
 * Rapport pixels du rendu / pixels CSS permis pour une fenêtre de `width` × `height` pixels
 * CSS sur un écran de densité `deviceRatio` : ni plus que MAX_PIXEL_RATIO, ni plus que
 * l'écran, ni plus que le budget de pixels.
 */
export function allowedPixelRatio(width, height, deviceRatio) {
  return Math.min(MAX_PIXEL_RATIO, deviceRatio, Math.sqrt(pixels / Math.max(1, width * height)));
}

/**
 * Régulateur : il suit le temps d'image lissé tant que le monde vit et choisit un cran de
 * `steps`, la fraction du rapport permis à rendre (`scale`). Trop lent pendant
 * `lower.seconds` s : il descend d'un cran. Assez rapide pendant `raise.seconds` s : il
 * remonte, sauf si le cran du dessus a échoué il y a moins de `retryAfter` s. Le temps compté
 * est celui des images mesurées : menus et pauses n'y entrent pas.
 */
export class ResolutionRegulator {
  constructor() {
    /** Rang du cran en cours dans `steps` (0 : pleine résolution permise). */
    this.step = 0;
    /** Temps de jeu mesuré (s), horloge des échecs. */
    this.time = 0;
    /** Pour chaque cran, quand il a échoué pour la dernière fois (temps de jeu). */
    this.failedAt = steps.map(() => -Infinity);
    this.#restart();
  }

  /** Fraction du rapport de pixels permis à rendre. */
  get scale() { return steps[this.step]; }

  /**
   * Compte une image de `seconds` s (le temps réel écoulé depuis la précédente) pendant que le
   * monde vit. Renvoie vrai si le cran change : le rendu est alors à redimensionner.
   */
  update(seconds) {
    // Onglet en arrière-plan, compilation, chargement (plus de `ignoreAbove` s) : ce n'est pas la cadence du jeu.
    if (seconds > ignoreAbove) return false;
    this.time += seconds;
    this.average = this.average === null ? seconds : this.average + (seconds - this.average) * Math.min(1, seconds / smoothing);
    const fps = 1 / this.average;
    this.slow = fps < lower.fps ? this.slow + seconds : 0;
    this.fast = fps >= raise.fps ? this.fast + seconds : 0;
    if (this.slow >= lower.seconds && this.step < steps.length - 1) {
      this.failedAt[this.step] = this.time;
      return this.#move(1);
    }
    if (this.fast >= raise.seconds && this.step > 0 && this.time - this.failedAt[this.step - 1] >= retryAfter) {
      return this.#move(-1);
    }
    return false;
  }

  /** Le monde ne vit pas (menus, pause, cinématique) : la mesure reprendra de zéro. */
  idle() { this.#restart(); }

  #move(delta) {
    this.step += delta;
    // Les premières images après un changement de taille sont lentes : on remesure.
    this.#restart();
    return true;
  }

  #restart() {
    this.average = null;
    this.slow = 0;
    this.fast = 0;
  }
}
