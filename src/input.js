// Clavier et souris. Les touches sont lues par position physique (`code`) :
// ZQSD sur AZERTY et WASD sur QWERTY donnent les mêmes codes.

const DIGIT_CODES = new Map();
for (let d = 0; d <= 9; d++) {
  DIGIT_CODES.set(`Digit${d}`, String(d));
  DIGIT_CODES.set(`Numpad${d}`, String(d));
}
// Le signe moins, pour l'étage -1 au panneau de l'ascenseur.
DIGIT_CODES.set('Minus', '-');
DIGIT_CODES.set('NumpadSubtract', '-');

/** Touches dont le comportement par défaut du navigateur gênerait le jeu. */
const BLOCKED_DEFAULTS = new Set(['Space', 'Tab', 'Quote', 'Slash', 'Backspace']);

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.down = new Set();
    this.pressed = new Set();
    this.typed = [];
    this.dx = 0;
    this.dy = 0;
    this.wheel = 0;
    window.addEventListener('keydown', (e) => {
      if (BLOCKED_DEFAULTS.has(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.down.add(e.code);
      this.pressed.add(e.code);
      // Un Set perdrait les chiffres répétés ou tapés dans la même image.
      if (DIGIT_CODES.has(e.code)) this.typed.push(DIGIT_CODES.get(e.code));
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    document.addEventListener('mousedown', (e) => {
      if (this.locked) this.pressed.add(`Mouse${e.button}`);
    });
    document.addEventListener('wheel', (e) => {
      // En pixels quel que soit le périphérique (une ligne de molette vaut environ 33 px).
      if (this.locked) this.wheel += e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 33 : 1);
    }, { passive: true });
    document.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  get locked() { return document.pointerLockElement === this.canvas; }

  lock() {
    // Un refus du navigateur laisse simplement l'écran de pause affiché.
    this.canvas.requestPointerLock()?.catch?.(() => {});
  }

  isDown(code) { return this.down.has(code); }

  consumePressed(...codes) {
    let hit = false;
    for (const code of codes) hit = this.pressed.delete(code) || hit;
    return hit;
  }

  /** Chiffres tapés depuis la dernière image, dans l'ordre (rangée du haut ou pavé numérique). */
  consumeDigits() {
    const digits = this.typed.join('');
    this.typed.length = 0;
    return digits;
  }

  consumeMouse() {
    const delta = { dx: this.dx, dy: this.dy };
    this.dx = 0;
    this.dy = 0;
    return delta;
  }

  /** Défilement de la molette depuis la dernière lecture (px, positif vers le bas). */
  consumeWheel() {
    const wheel = this.wheel;
    this.wheel = 0;
    return wheel;
  }

  endFrame() {
    this.pressed.clear();
    this.typed.length = 0;
    this.wheel = 0; // hors vue caméra, personne ne la lit : elle ne doit pas s'accumuler
  }
}
