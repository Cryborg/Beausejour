// Moteur audio entièrement procédural (Web Audio) : l'horreur passe par le son.
// Les sons placés dans l'espace sont spatialisés (HRTF) et étouffés par les murs.
import { WALL_DAMPING } from './config.js';

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

/** Volume restant derrière `walls` murs : la même règle que pour l'ouïe des monstres. */
const wallGain = (walls) => WALL_DAMPING ** walls;

/** Fréquence de coupure selon le nombre de murs entre l'auditeur et la source. */
const MUFFLE_FREQUENCIES = [18000, 1300, 550, 320];
const muffleFrequency = (walls) => MUFFLE_FREQUENCIES[Math.min(walls, MUFFLE_FREQUENCIES.length - 1)];

function makeGain(ctx, value, destination) {
  const g = ctx.createGain();
  g.gain.value = value;
  if (destination) g.connect(destination);
  return g;
}

function makeFilter(ctx, type, frequency, q = 1) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = frequency;
  f.Q.value = q;
  return f;
}

function whiteNoise(ctx, seconds) {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

function impulseResponse(ctx, seconds, decay) {
  const length = ctx.sampleRate * seconds;
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** decay;
  }
  return buffer;
}

function distortionCurve(amount) {
  const curve = new Float32Array(256);
  for (let i = 0; i < curve.length; i++) {
    const x = (i * 2) / curve.length - 1;
    curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

/** Enveloppe percussive : montée rapide puis extinction exponentielle. */
function envelope(param, t, attack, peak, release) {
  param.setValueAtTime(0.0001, t);
  param.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
  param.exponentialRampToValueAtTime(0.0001, t + attack + release);
}

function setPosition(node, { x, y, z }) {
  if (node.positionX) {
    node.positionX.value = x;
    node.positionY.value = y;
    node.positionZ.value = z;
  } else {
    node.setPosition(x, y, z);
  }
}

function makePanner(ctx, pos) {
  const panner = ctx.createPanner();
  panner.panningModel = 'HRTF';
  panner.distanceModel = 'inverse';
  panner.refDistance = 1.2;
  panner.rolloffFactor = 1.1;
  panner.maxDistance = 80;
  setPosition(panner, pos);
  return panner;
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    /** Nombre de murs entre l'auditeur et un point ; fourni par le jeu. */
    this.occlusion = () => 0;
    this.listener = { x: 0, y: 0, z: 0 };
    this.heartIn = 0;
    this.ambientEventIn = rand(10, 20);
  }

  start() {
    if (this.ctx) return this.ctx.resume();
    const ctx = new AudioContext();
    this.ctx = ctx;
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.ratio.value = 4;
    compressor.connect(ctx.destination);
    this.master = makeGain(ctx, 0.9, compressor);
    this.sfx = makeGain(ctx, 1, this.master);
    const reverb = ctx.createConvolver();
    reverb.buffer = impulseResponse(ctx, 2.8, 2.5);
    reverb.connect(this.master);
    this.reverbSend = makeGain(ctx, 0.45, reverb);
    this.noiseBuffer = whiteNoise(ctx, 3);
    this.distortion = distortionCurve(40);
    this.#startAmbience();
    return ctx.resume();
  }

  suspend() { this.ctx?.suspend(); }

  resume() { this.ctx?.resume(); }

  get now() { return this.ctx.currentTime; }

  setListener(camera, forward) {
    const l = this.ctx.listener;
    const p = camera.position;
    this.listener = { x: p.x, y: p.y, z: p.z };
    if (l.positionX) {
      setPosition(l, p);
      l.forwardX.value = forward.x;
      l.forwardY.value = forward.y;
      l.forwardZ.value = forward.z;
      l.upX.value = 0;
      l.upY.value = 1;
      l.upZ.value = 0;
    } else {
      l.setPosition(p.x, p.y, p.z);
      l.setOrientation(forward.x, forward.y, forward.z, 0, 1, 0);
    }
  }

  /** Entrée d'un son placé dans l'espace, ou de la sortie directe si `pos` est absent. */
  #output(pos) {
    if (!pos) return this.sfx;
    const walls = this.occlusion(pos);
    const muffle = makeFilter(this.ctx, 'lowpass', muffleFrequency(walls));
    const panner = makePanner(this.ctx, pos);
    muffle.connect(makeGain(this.ctx, wallGain(walls))).connect(panner);
    panner.connect(this.sfx);
    panner.connect(this.reverbSend);
    return muffle;
  }

  #noise(t, duration, destination, type, frequency, q = 1) {
    const source = this.ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    const amp = makeGain(this.ctx, 0, destination);
    source.connect(makeFilter(this.ctx, type, frequency, q)).connect(amp);
    source.start(t, rand(0, 2), duration + 0.05);
    return amp;
  }

  #tone(t, type, frequency, duration, destination) {
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, t);
    const amp = makeGain(this.ctx, 0, destination);
    osc.connect(amp);
    osc.start(t);
    osc.stop(t + duration + 0.05);
    return { osc, amp };
  }

  #distorted(destination, type, frequency, q) {
    const shaper = this.ctx.createWaveShaper();
    shaper.curve = this.distortion;
    const filter = makeFilter(this.ctx, type, frequency, q);
    shaper.connect(filter).connect(destination);
    return shaper;
  }

  // --- Joueur -------------------------------------------------------------

  footstep(volume) {
    const t = this.now;
    envelope(this.#noise(t, 0.2, this.sfx, 'bandpass', rand(250, 420), 0.9).gain, t, 0.006, volume * 0.7, 0.13);
    const { osc, amp } = this.#tone(t, 'sine', 75, 0.15, this.sfx);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    envelope(amp.gain, t, 0.004, volume * 0.35, 0.1);
  }

  /** Pied posé sur une tôle : choc sourd, partiels métalliques qui sonnent, puis la tôle qui vibre. */
  metalClang(volume) {
    const t = this.now;
    const level = 0.5 + volume * 0.5;
    envelope(this.#noise(t, 0.25, this.sfx, 'bandpass', 1800, 0.6).gain, t, 0.002, level * 0.6, 0.18);
    const { osc, amp } = this.#tone(t, 'sine', 90, 0.2, this.sfx);
    osc.frequency.exponentialRampToValueAtTime(50, t + 0.15);
    envelope(amp.gain, t, 0.003, level * 0.5, 0.15);
    // Partiels inharmoniques d'une plaque, légèrement désaccordés à chaque pas.
    [[310, 0.22, 1.1], [737, 0.16, 0.9], [1290, 0.1, 0.7], [2110, 0.06, 0.5]].forEach(([frequency, gain, decay]) => {
      const f = frequency * rand(0.97, 1.03);
      envelope(this.#tone(t, 'triangle', f, decay, this.sfx).amp.gain, t, 0.002, level * gain, decay);
    });
    // Rebonds de la tôle mal posée.
    [0.07, 0.13].forEach((delay, i) => {
      const at = t + delay + rand(0, 0.02);
      envelope(this.#noise(at, 0.12, this.sfx, 'bandpass', 2400, 1.2).gain, at, 0.002, level * 0.25 / (i + 1), 0.08);
    });
  }

  click() {
    const t = this.now;
    envelope(this.#tone(t, 'square', 2000, 0.03, this.sfx).amp.gain, t, 0.001, 0.05, 0.02);
  }

  whoosh() {
    const t = this.now;
    const source = this.ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = makeFilter(this.ctx, 'bandpass', 400, 2);
    filter.frequency.exponentialRampToValueAtTime(1400, t + 0.3);
    const amp = makeGain(this.ctx, 0, this.sfx);
    source.connect(filter).connect(amp);
    envelope(amp.gain, t, 0.05, 0.15, 0.25);
    source.start(t, 0, 0.4);
  }

  pickup() {
    const t = this.now;
    const { osc, amp } = this.#tone(t, 'triangle', 660, 0.15, this.sfx);
    osc.frequency.exponentialRampToValueAtTime(990, t + 0.1);
    envelope(amp.gain, t, 0.005, 0.08, 0.12);
  }

  beep() {
    const t = this.now;
    envelope(this.#tone(t, 'square', 1200, 0.1, this.sfx).amp.gain, t, 0.003, 0.06, 0.07);
  }

  buzz() {
    const t = this.now;
    const filter = makeFilter(this.ctx, 'lowpass', 900);
    filter.connect(this.sfx);
    envelope(this.#tone(t, 'sawtooth', 110, 0.4, filter).amp.gain, t, 0.01, 0.2, 0.35);
  }

  scream() {
    const t = this.now;
    const voice = this.#distorted(this.sfx, 'bandpass', 1200, 0.7);
    const { osc, amp } = this.#tone(t, 'sawtooth', 620, 1.2, voice);
    osc.frequency.exponentialRampToValueAtTime(180, t + 1.1);
    envelope(amp.gain, t, 0.02, 0.5, 1.1);
    envelope(this.#noise(t, 1, this.sfx, 'lowpass', 300).gain, t, 0.005, 1, 0.6);
  }

  heartbeat(fear) {
    const t = this.now;
    [[0, 1], [0.17, 0.7]].forEach(([offset, strength]) => {
      const { osc, amp } = this.#tone(t + offset, 'sine', 58, 0.25, this.sfx);
      osc.frequency.exponentialRampToValueAtTime(36, t + offset + 0.18);
      envelope(amp.gain, t + offset, 0.01, strength * (0.15 + 0.6 * fear), 0.18);
    });
  }

  // --- Monstres -----------------------------------------------------------

  monsterStep(pos) {
    const t = this.now;
    const out = this.#output(pos);
    envelope(this.#noise(t, 0.25, out, 'lowpass', 220).gain, t, 0.005, 0.9, 0.18);
    const { osc, amp } = this.#tone(t, 'sine', 62, 0.3, out);
    osc.frequency.exponentialRampToValueAtTime(36, t + 0.25);
    envelope(amp.gain, t, 0.004, 0.8, 0.25);
  }

  /** Cliquetis d'écholocation : le monstre aveugle « sonde » la pièce. */
  echoClicks(pos) {
    const t = this.now;
    const out = this.#output(pos);
    for (let i = 0; i < 3; i++) {
      envelope(this.#tone(t + i * 0.085, 'sine', rand(2200, 2600), 0.05, out).amp.gain, t + i * 0.085, 0.001, 0.5, 0.025);
    }
  }

  growl(pos, level = 0.6) {
    const t = this.now;
    const out = this.#output(pos);
    const throat = this.#distorted(out, 'lowpass', 600, 1);
    const amp = makeGain(this.ctx, 0, throat);
    for (const base of [62, 64.5]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(base * 0.95, t);
      osc.frequency.linearRampToValueAtTime(base * 1.3, t + 0.5);
      osc.frequency.linearRampToValueAtTime(base * 0.8, t + 1.4);
      osc.connect(amp);
      osc.start(t);
      osc.stop(t + 1.6);
    }
    envelope(amp.gain, t, 0.2, level, 1.3);
  }

  screech(pos) {
    const t = this.now;
    const out = this.#output(pos);
    const throat = this.#distorted(out, 'bandpass', 1600, 0.8);
    const amp = makeGain(this.ctx, 0, throat);
    for (const [type, detune] of [['sawtooth', 1], ['square', 1.02]]) {
      const osc = this.ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(320 * detune, t);
      osc.frequency.exponentialRampToValueAtTime(1500 * detune, t + 0.35);
      osc.frequency.exponentialRampToValueAtTime(900 * detune, t + 1.2);
      osc.connect(amp);
      osc.start(t);
      osc.stop(t + 1.4);
    }
    envelope(amp.gain, t, 0.03, 0.8, 1.3);
    envelope(this.#noise(t, 0.9, out, 'highpass', 2500).gain, t, 0.01, 0.4, 0.8);
  }

  /** Respiration continue d'un monstre ; `update` la replace et la module chaque image. */
  createBreath() {
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    const amp = makeGain(ctx, 0);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.3;
    const depth = makeGain(ctx, 0);
    lfo.connect(depth).connect(amp.gain);
    const muffle = makeFilter(ctx, 'lowpass', 18000);
    const panner = makePanner(ctx, { x: 0, y: 0, z: 0 });
    source.connect(makeFilter(ctx, 'bandpass', 650, 1.8)).connect(amp).connect(muffle).connect(panner);
    panner.connect(this.sfx);
    panner.connect(this.reverbSend);
    source.start();
    lfo.start();
    return {
      update: (pos, rate, level) => {
        const t = this.now;
        setPosition(panner, pos);
        lfo.frequency.setTargetAtTime(rate, t, 0.3);
        const walls = this.occlusion(pos);
        amp.gain.setTargetAtTime(level * wallGain(walls), t, 0.2);
        depth.gain.setTargetAtTime(level * wallGain(walls), t, 0.2);
        muffle.frequency.setTargetAtTime(muffleFrequency(walls), t, 0.1);
      },
      /** Coupe définitivement la respiration (monstre retiré du jeu). */
      stop: () => {
        source.stop();
        lfo.stop();
        panner.disconnect();
      },
    };
  }

  // --- Monde --------------------------------------------------------------

  mugShatter(pos) {
    const t = this.now;
    const out = this.#output(pos);
    for (let i = 0; i < 7; i++) {
      const start = t + rand(0, 0.09);
      envelope(this.#noise(start, 0.25, out, 'highpass', rand(2500, 5500)).gain, start, 0.002, rand(0.3, 0.6), rand(0.05, 0.2));
    }
    for (let i = 0; i < 3; i++) {
      const start = t + rand(0, 0.05);
      envelope(this.#tone(start, 'sine', rand(2200, 4800), 0.5, out).amp.gain, start, 0.002, 0.12, 0.4);
    }
    envelope(this.#noise(t, 0.15, out, 'lowpass', 400).gain, t, 0.002, 0.5, 0.1);
  }

  crackle(pos) {
    const t = this.now;
    const out = this.#output(pos);
    for (let i = 0; i < 6; i++) {
      const start = t + rand(0, 0.35);
      envelope(this.#noise(start, 0.03, out, 'highpass', 3000).gain, start, 0.001, rand(0.1, 0.35), 0.015);
    }
    envelope(this.#tone(t, 'sawtooth', 100, 0.25, out).amp.gain, t, 0.01, 0.05, 0.2);
  }

  ding(pos) {
    const t = this.now;
    const out = this.#output(pos);
    envelope(this.#tone(t, 'sine', 1318.5, 1.7, out).amp.gain, t, 0.005, 0.35, 1.6);
    envelope(this.#tone(t + 0.4, 'sine', 1046.5, 2.1, out).amp.gain, t + 0.4, 0.005, 0.35, 2);
  }

  alarm(pos, seconds) {
    const t = this.now;
    const out = this.#output(pos);
    const filter = makeFilter(this.ctx, 'bandpass', 1200, 1);
    const amp = makeGain(this.ctx, 0, out);
    filter.connect(amp);
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    for (let k = 0; k * 0.22 < seconds; k++) osc.frequency.setValueAtTime(k % 2 ? 660 : 880, t + k * 0.22);
    osc.connect(filter);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(0.4, t + 0.05);
    amp.gain.setValueAtTime(0.4, t + seconds);
    amp.gain.linearRampToValueAtTime(0, t + seconds + 0.2);
    osc.start(t);
    osc.stop(t + seconds + 0.3);
  }

  clunk(pos) {
    const t = this.now;
    const out = this.#output(pos);
    const { osc, amp } = this.#tone(t, 'sine', 110, 0.4, out);
    osc.frequency.exponentialRampToValueAtTime(40, t + 0.3);
    envelope(amp.gain, t, 0.003, 0.8, 0.3);
    envelope(this.#noise(t, 0.1, out, 'lowpass', 900).gain, t, 0.002, 0.5, 0.08);
    envelope(this.#tone(t, 'triangle', 620, 0.6, out).amp.gain, t, 0.002, 0.12, 0.5);
  }

  /** Porte que pousse le joueur : grincement des gonds en ouvrant, claquement du pêne en fermant. */
  door(opening) {
    const t = this.now;
    const out = this.sfx;
    envelope(this.#noise(t, 0.08, out, 'bandpass', 2600, 2).gain, t, 0.002, 0.25, 0.05);
    if (opening) {
      const { osc, amp } = this.#tone(t + 0.05, 'sawtooth', rand(420, 520), 0.5, this.#distorted(out, 'bandpass', 900, 3));
      osc.frequency.linearRampToValueAtTime(rand(260, 330), t + 0.5);
      envelope(amp.gain, t + 0.05, 0.08, 0.06, 0.4);
      return;
    }
    const { osc, amp } = this.#tone(t + 0.35, 'sine', 95, 0.3, out);
    osc.frequency.exponentialRampToValueAtTime(50, t + 0.6);
    envelope(amp.gain, t + 0.35, 0.003, 0.45, 0.22);
    envelope(this.#noise(t + 0.35, 0.1, out, 'lowpass', 1200).gain, t + 0.35, 0.002, 0.35, 0.08);
  }

  /** Porte défoncée : choc sourd et violent, bois qui craque, battant qui heurte le mur. */
  doorBash(pos) {
    const t = this.now;
    const out = this.#output(pos);
    const { osc, amp } = this.#tone(t, 'sine', 80, 0.5, out);
    osc.frequency.exponentialRampToValueAtTime(32, t + 0.4);
    envelope(amp.gain, t, 0.002, 1, 0.4);
    envelope(this.#noise(t, 0.3, this.#distorted(out, 'lowpass', 1800, 0.7), 'lowpass', 2500).gain, t, 0.002, 1, 0.25);
    for (let i = 0; i < 4; i++) {
      const at = t + rand(0.02, 0.18);
      envelope(this.#noise(at, 0.04, out, 'highpass', 2000).gain, at, 0.001, rand(0.15, 0.35), 0.03);
    }
    envelope(this.#noise(t + 0.22, 0.2, out, 'lowpass', 600).gain, t + 0.22, 0.003, 0.6, 0.18);
  }

  motor(seconds) {
    const t = this.now;
    const amp = makeGain(this.ctx, 0, this.sfx);
    const filter = makeFilter(this.ctx, 'lowpass', 160);
    filter.connect(amp);
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 46;
    osc.connect(filter);
    const rumble = this.ctx.createBufferSource();
    rumble.buffer = this.noiseBuffer;
    rumble.loop = true;
    rumble.connect(makeFilter(this.ctx, 'lowpass', 120)).connect(amp);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(0.35, t + 0.6);
    amp.gain.setValueAtTime(0.35, t + seconds - 0.6);
    amp.gain.linearRampToValueAtTime(0, t + seconds);
    osc.start(t);
    osc.stop(t + seconds + 0.1);
    rumble.start(t);
    rumble.stop(t + seconds + 0.1);
    for (const at of [t + 0.3, t + seconds - 0.4]) {
      envelope(this.#noise(at, 0.3, this.sfx, 'lowpass', 300).gain, at, 0.005, 0.5, 0.2);
    }
  }

  /**
   * Joue une réplique enregistrée. `intercom` la fait passer par un haut-parleur
   * de plafond fatigué (bande étroite, légère saturation). Renvoie la source pour l'arrêter.
   */
  playVoice(buffer, { intercom }) {
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const out = makeGain(ctx, intercom ? 1.3 : 1, this.sfx);
    out.connect(makeGain(ctx, intercom ? 0.6 : 0.25, this.reverbSend));
    if (intercom) {
      const speaker = ctx.createWaveShaper();
      speaker.curve = distortionCurve(6);
      source.connect(makeFilter(ctx, 'highpass', 380, 0.7))
        .connect(makeFilter(ctx, 'lowpass', 3400, 0.9))
        .connect(speaker)
        .connect(out);
    } else {
      source.connect(out);
    }
    source.start();
    return source;
  }

  /** Grésillement d'interphone. */
  staticBurst(seconds = 0.35, level = 0.12) {
    const t = this.now;
    envelope(this.#noise(t, seconds, this.sfx, 'bandpass', 2200, 0.7).gain, t, 0.01, level, seconds);
  }

  /** Carillon des haut-parleurs de l'hôtel, avant chaque annonce du gérant. */
  chime() {
    const t = this.now;
    const bus = makeGain(this.ctx, 1, this.sfx);
    bus.connect(this.reverbSend);
    [784, 659.3, 523.3].forEach((frequency, i) => {
      envelope(this.#tone(t + i * 0.32, 'sine', frequency, 1, bus).amp.gain, t + i * 0.32, 0.01, 0.14, 0.9);
    });
  }

  /**
   * Sonnerie de téléphone de chambre : deux salves de timbre électromécanique. Placée dans
   * l'espace (étouffée par les murs pour le joueur, mais pas pour les monstres).
   */
  phoneRing(pos) {
    const out = this.#output(pos);
    for (const offset of [0, 0.5]) {
      const t = this.now + offset;
      for (const frequency of [1240, 1580]) {
        const { osc, amp } = this.#tone(t, 'square', frequency, 0.4, out);
        const trill = this.ctx.createOscillator();
        trill.frequency.value = 22;
        trill.connect(makeGain(this.ctx, 0.07, amp.gain));
        trill.start(t);
        trill.stop(t + 0.45);
        envelope(amp.gain, t, 0.005, 0.07, 0.38);
        osc.detune.value = rand(-10, 10);
      }
    }
  }

  /**
   * Ce qu'on entend dans le combiné : tonalité (`dial`), retour d'appel (`ringback`),
   * occupé (`busy`) ou ligne coupée (`dead`), pendant `seconds` secondes.
   */
  handset(kind, seconds = 2) {
    const t = this.now;
    const bus = makeGain(this.ctx, 1, this.sfx);
    const beeps = {
      dial: [[0, seconds]],
      ringback: Array.from({ length: Math.ceil(seconds / 3) }, (_, i) => [i * 3, 1.5]),
      busy: Array.from({ length: Math.ceil(seconds / 0.5) }, (_, i) => [i * 0.5, 0.25]),
      dead: [[0, 0.3], [0.4, 0.3], [0.8, 0.3]],
    }[kind];
    const frequency = kind === 'dead' ? 950 : 440;
    for (const [offset, length] of beeps) {
      const at = t + offset;
      envelope(this.#tone(at, 'sine', frequency, length, bus).amp.gain, at, 0.01, 0.06, length);
    }
  }

  /** Bip de touche (fréquences doubles, comme un vrai clavier de téléphone). */
  keyTone(digit) {
    const t = this.now;
    const rows = [941, 697, 697, 697, 770, 770, 770, 852, 852, 852];
    const cols = [1336, 1209, 1336, 1477, 1209, 1336, 1477, 1209, 1336, 1477];
    const d = Number.isInteger(Number(digit)) ? Number(digit) : 0;
    for (const frequency of [rows[d], cols[d]]) envelope(this.#tone(t, 'sine', frequency, 0.12, this.sfx).amp.gain, t, 0.005, 0.05, 0.1);
  }

  /** Verre qui se brise (bouteille). */
  glassShatter(pos) {
    const t = this.now;
    const out = this.#output(pos);
    envelope(this.#noise(t, 0.5, out, 'highpass', 3500).gain, t, 0.001, 1.1, 0.45);
    for (let i = 0; i < 10; i++) {
      const at = t + rand(0.01, 0.35);
      envelope(this.#tone(at, 'sine', rand(3000, 7000), 0.08, out).amp.gain, at, 0.001, rand(0.05, 0.12), 0.07);
    }
    envelope(this.#noise(t, 0.2, out, 'lowpass', 900).gain, t, 0.002, 0.5, 0.15);
  }

  /** Le courant revient : gros claquement de contacteur, puis le bourdonnement qui monte. */
  powerUp() {
    const t = this.now;
    const bus = makeGain(this.ctx, 1, this.sfx);
    bus.connect(this.reverbSend);
    envelope(this.#noise(t, 0.4, this.#distorted(bus, 'lowpass', 1500, 0.8), 'lowpass', 2000).gain, t, 0.001, 1.4, 0.35);
    const hum = makeFilter(this.ctx, 'lowpass', 400);
    hum.connect(bus);
    const { osc, amp } = this.#tone(t + 0.2, 'sawtooth', 50, 3.5, hum);
    osc.frequency.linearRampToValueAtTime(100, t + 2.5);
    envelope(amp.gain, t + 0.2, 1.2, 0.25, 2.2);
  }

  /** Rideau métallique qui s'enroule : grincements et cliquetis de lames, pendant `seconds` s. */
  shutter(pos, seconds) {
    const out = this.#output(pos);
    for (let at = 0; at < seconds; at += 0.22) {
      const t = this.now + at;
      envelope(this.#noise(t, 0.12, out, 'bandpass', rand(900, 1600), 3).gain, t, 0.002, rand(0.25, 0.45), 0.1);
    }
    const { osc, amp } = this.#tone(this.now, 'sawtooth', 70, seconds, out);
    osc.frequency.linearRampToValueAtTime(85, this.now + seconds);
    envelope(amp.gain, this.now, 0.4, 0.12, seconds - 0.4);
  }

  #creak(pos) {
    const t = this.now;
    const out = this.#output(pos);
    const filter = makeFilter(this.ctx, 'bandpass', 700, 12);
    filter.frequency.linearRampToValueAtTime(1400, t + 0.7);
    filter.frequency.linearRampToValueAtTime(900, t + 1.4);
    const amp = makeGain(this.ctx, 0, out);
    filter.connect(amp);
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 90;
    osc.connect(filter);
    envelope(amp.gain, t, 0.2, 0.25, 1.2);
    osc.start(t);
    osc.stop(t + 1.6);
  }

  #knock(pos) {
    const out = this.#output(pos);
    for (let i = 0; i < 3; i++) {
      const t = this.now + i * 0.35;
      envelope(this.#noise(t, 0.2, out, 'lowpass', 260).gain, t, 0.003, 0.9, 0.15);
    }
  }

  /** Bruit lointain au hasard autour du joueur, pour que le silence ne soit jamais sûr. */
  #ambientEvent() {
    const angle = rand(0, Math.PI * 2);
    const distance = rand(10, 18);
    const pos = {
      x: this.listener.x + Math.cos(angle) * distance,
      y: 1.5,
      z: this.listener.z + Math.sin(angle) * distance,
    };
    pick([() => this.#creak(pos), () => this.#knock(pos), () => this.growl(pos, 0.35), () => this.staticBurst(0.6, 0.04)])();
  }

  #startAmbience() {
    const ctx = this.ctx;
    const bus = makeGain(ctx, 0.85, this.master);
    const droneFilter = makeFilter(ctx, 'lowpass', 130, 3);
    droneFilter.connect(makeGain(ctx, 0.09, bus));
    for (const [frequency, level] of [[41.2, 1], [41.9, 1], [82.6, 0.4]]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = frequency;
      osc.connect(makeGain(ctx, level, droneFilter));
      osc.start();
    }
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.04;
    lfo.connect(makeGain(ctx, 50, droneFilter.frequency));
    lfo.start();

    // La pluie contre les vitres, partout dans l'hôtel.
    const rain = ctx.createBufferSource();
    rain.buffer = this.noiseBuffer;
    rain.loop = true;
    rain.connect(makeFilter(ctx, 'bandpass', 2600, 0.6)).connect(makeGain(ctx, 0.035, bus));
    rain.start();

    const roomTone = ctx.createBufferSource();
    roomTone.buffer = this.noiseBuffer;
    roomTone.loop = true;
    roomTone.connect(makeFilter(ctx, 'lowpass', 260)).connect(makeGain(ctx, 0.05, bus));
    roomTone.start();

    this.hum = makeGain(ctx, 0.012, bus);
    const humFilter = makeFilter(ctx, 'bandpass', 200, 4);
    humFilter.connect(this.hum);
    for (const frequency of [100, 50]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = frequency;
      osc.connect(humFilter);
      osc.start();
    }
  }

  /** `fear` (0 à 1) règle le cœur, `hum` (0 à 1) la proximité d'un néon allumé. */
  update(dt, { fear, hum }) {
    this.hum.gain.setTargetAtTime(0.012 + hum * 0.06, this.now, 0.2);
    this.heartIn -= dt;
    if (fear > 0.05 && this.heartIn <= 0) {
      this.heartbeat(fear);
      this.heartIn = 1.15 - fear * 0.7;
    }
    this.ambientEventIn -= dt;
    if (this.ambientEventIn <= 0) {
      this.#ambientEvent();
      this.ambientEventIn = rand(12, 26);
    }
  }
}
