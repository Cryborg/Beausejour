// Interface en surimpression (DOM). Le texte n'est réécrit que s'il change.
const $ = (id) => document.getElementById(id);

export class Hud {
  constructor() {
    this.el = {
      hud: $('hud'),
      objective: $('objective'),
      prompt: $('prompt'),
      subtitle: $('subtitle'),
      toast: $('toast'),
      inventory: $('inventory'),
      noiseFill: $('noise-fill'),
      note: $('note'),
      noteTitle: $('note-title'),
      noteBody: $('note-body'),
      keypad: $('keypad'),
      keypadDisplay: $('keypad-display'),
      keypadLabel: $('keypad-label'),
      fade: $('fade'),
      flash: $('flash'),
      wonStats: $('won-stats'),
      help: $('help'),
      cameraView: $('camera-view'),
      camLabel: $('cam-label'),
      camClock: $('cam-clock'),
      camZoom: $('cam-zoom'),
      camSwitch: $('cam-switch'),
    };
    // Une seule liste de commandes : celle de l'écran titre, recopiée dans le panneau d'aide.
    this.el.help.append(document.querySelector('#screen-title .controls').cloneNode(true));
    this.screens = {
      title: $('screen-title'),
      pause: $('screen-pause'),
      dead: $('screen-dead'),
      won: $('screen-won'),
    };
    this.cache = new Map();
    this.timers = new Map();
    this.grain = $('grain');
    this.grainTimer = null;
  }

  #setText(key, text) {
    if (this.cache.get(key) === text) return;
    this.cache.set(key, text);
    this.el[key].textContent = text;
  }

  #later(key, seconds, fn) {
    clearTimeout(this.timers.get(key));
    this.timers.set(key, setTimeout(fn, seconds * 1000));
  }

  setObjective(text) { this.#setText('objective', text); }

  setPrompt(text) { this.#setText('prompt', text); }

  /** `items` : ce que le joueur porte ; `throwables` : le nombre d'objets à lancer. */
  setInventory(items, throwables) {
    this.#setText('inventory', [...items, `Objets à lancer : ${throwables}`].join('   ·   '));
  }

  /** Affiche une réplique jusqu'à `hideSubtitle` : sa durée est celle de la voix. */
  subtitle(speaker, text) {
    const { subtitle } = this.el;
    subtitle.replaceChildren(Object.assign(document.createElement('b'), { textContent: `${speaker} : ` }), text);
    subtitle.classList.add('visible');
  }

  hideSubtitle() { this.el.subtitle.classList.remove('visible'); }

  toast(text, seconds = 2.8) {
    const { toast } = this.el;
    toast.textContent = text;
    toast.classList.add('visible');
    this.#later('toast', seconds, () => toast.classList.remove('visible'));
  }

  /** `level` de 0 à 1 : bruit fait par le joueur. */
  setNoise(level) {
    const width = `${Math.round(level * 100)}%`;
    if (this.cache.get('noise') === width) return;
    this.cache.set('noise', width);
    this.el.noiseFill.style.width = width;
    this.el.noiseFill.classList.toggle('loud', level > 0.6);
  }

  /** `fear` de 0 à 1 : resserre le vignettage quand un monstre approche. */
  setFear(fear) { document.documentElement.style.setProperty('--fear', fear.toFixed(2)); }

  showNote(title, body) {
    this.el.noteTitle.textContent = title;
    this.el.noteBody.textContent = body;
    this.el.note.hidden = false;
  }

  /** Clavier : son titre (`label`), la saisie (`code`) et ses `length` cases ; `error` le fait clignoter. */
  showKeypad({ label, code, length }, error = false) {
    this.#setText('keypadLabel', label);
    this.el.keypadDisplay.textContent = code.padEnd(length, '_');
    this.el.keypadDisplay.classList.toggle('error', error);
    this.el.keypad.hidden = false;
  }

  hideOverlays() {
    this.el.note.hidden = true;
    this.el.keypad.hidden = true;
  }

  /** Fondu au noir (`opacity` 1) ou retour à l'image (0). */
  fade(opacity, ms) {
    const { fade } = this.el;
    fade.style.transitionDuration = `${ms}ms`;
    fade.style.opacity = String(opacity);
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  flash() {
    const { flash } = this.el;
    flash.classList.remove('active');
    void flash.offsetWidth; // relance l'animation CSS
    flash.classList.add('active');
  }

  /** Vue de caméra : filtre vision nocturne, grain, touches (`canSwitch` : plusieurs caméras). */
  setCameraMode(on, canSwitch = false) {
    document.body.classList.toggle('camera-mode', on);
    this.el.cameraView.hidden = !on;
    this.el.camSwitch.hidden = !canSwitch;
    clearInterval(this.grainTimer);
    this.grainTimer = on ? this.#animateGrain() : null;
  }

  setCameraLabel(label) { this.#setText('camLabel', label); }

  /** `magnification` : grossissement par rapport au grand angle. */
  setCameraZoom(magnification) { this.#setText('camZoom', `ZOOM ×${magnification.toFixed(1).replace('.', ',')}`); }

  /** Horloge de surveillance : l'heure de la nuit avance avec la partie. */
  setCameraClock(elapsedSeconds) {
    const total = Math.floor(2 * 3600 + 47 * 60 + elapsedSeconds);
    const pad = (n) => String(n).padStart(2, '0');
    this.#setText('camClock', `${pad(Math.floor(total / 3600) % 24)}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`);
  }

  toggleHelp() { this.el.help.hidden = !this.el.help.hidden; }

  showHud(visible) { this.el.hud.hidden = !visible; }

  show(name) { this.screens[name].hidden = false; }

  hide(name) { this.screens[name].hidden = true; }

  showWon(stats) {
    this.el.wonStats.textContent = stats;
    this.show('won');
  }

  #animateGrain() {
    const ctx = this.grain.getContext('2d');
    const image = ctx.createImageData(this.grain.width, this.grain.height);
    return setInterval(() => {
      for (let i = 0; i < image.data.length; i += 4) {
        const v = Math.random() * 255;
        image.data[i] = v;
        image.data[i + 1] = v;
        image.data[i + 2] = v;
        image.data[i + 3] = 255;
      }
      ctx.putImageData(image, 0, 0);
    }, 60);
  }
}
