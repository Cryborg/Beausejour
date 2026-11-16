// Cadence du jeu telle qu'on l'affiche à l'écran (touche I) : les images comptées par tranches
// d'une demi-seconde. Le régulateur de résolution (resolution.js) tient son propre compte, par
// fenêtres de temps de jeu qu'il jette quand le monde ne vit pas : celui-ci compte tout.

/** Durée d'une tranche (s) : assez longue pour un chiffre lisible, assez courte pour voir une chute. */
const PERIOD = 0.5;

export class FrameRate {
  #frames = 0;

  #span = 0;

  /** Images par seconde de la dernière tranche complète ; null avant la première. */
  value = null;

  /**
   * Compte une image de `seconds` s (le temps réel écoulé depuis la précédente). Renvoie vrai
   * quand une tranche se termine : `value` vient de changer.
   */
  count(seconds) {
    this.#frames++;
    this.#span += seconds;
    if (this.#span < PERIOD) return false;
    this.value = this.#frames / this.#span;
    this.#frames = 0;
    this.#span = 0;
    return true;
  }
}
