// Moteur audio entièrement procédural (Web Audio) : l'horreur passe par le son.
// Les sons placés dans l'espace sont spatialisés (HRTF) et étouffés par les murs.
// Un son ponctuel se débranche quand il s'est tu (`launch`), avec les chaînes qu'il alimentait.
import { AUDIO, DISTANT_SOUNDS, HANDSET, WALL_DAMPING, WALL_HEIGHT } from './config.js';

const rand = (a, b) => a + Math.random() * (b - a);

const sameVector = (a, b) => a.x === b?.x && a.y === b?.y && a.z === b?.z;

/** Débranche les sorties de `nodes` ; sans effet sur un nœud déjà débranché. */
function unplug(nodes) {
  for (const node of nodes) node.disconnect();
}

/**
 * Chaîne de nœuds par où passent des sons ponctuels (la sortie placée d'un bruit, une gorge
 * distordue, un bus...), branchée tant qu'une source y joue encore, puis débranchée. Laissées
 * branchées jusqu'au ramasse-miettes, ces chaînes muettes s'accumulaient par milliers (plus de
 * 2 000 nœuds après 40 s de jeu) et le fil audio les traversait toutes à chaque bloc.
 * `parent` : la chaîne où celle-ci se jette, tenue tant que celle-ci l'est.
 */
class Patch {
  constructor(nodes, parent) {
    this.nodes = nodes;
    this.parent = parent;
    this.playing = 0;
  }

  hold() {
    if (this.playing++ === 0) this.parent?.hold();
  }

  release() {
    if (--this.playing > 0) return;
    unplug(this.nodes);
    this.parent?.release();
  }
}

/**
 * Chaîne de chaque nœud d'entrée, pour qu'une source branchée sur une destination retrouve
 * celle qu'elle doit tenir. Les bus permanents (`sfx`, `reverbSend`...) n'en ont pas.
 */
const patches = new WeakMap();

/** Fait de `nodes` une chaîne qui se jette dans `destination` ; renvoie son entrée, `nodes[0]`. */
function chain(nodes, destination) {
  patches.set(nodes[0], new Patch(nodes, patches.get(destination)));
  return nodes[0];
}

/**
 * Seul point de départ d'une source ponctuelle : `source.start(...start)`, puis `source.stop(stop)`
 * s'il le faut. Elle tient la chaîne de `destination` tant qu'elle joue ; quand elle s'est tue
 * (fin naturelle ou `stop()`), ses propres `nodes` (elle comprise) se débranchent et la chaîne
 * est relâchée. `addEventListener` et non `onended`, que l'appelant peut poser (voice.js).
 */
function launch(source, nodes, destination, start = [], stop = null) {
  const patch = new Patch(nodes, patches.get(destination));
  patch.hold();
  source.addEventListener('ended', () => patch.release(), { once: true });
  source.start(...start);
  if (stop !== null) source.stop(stop);
}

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

/**
 * Frottement collé-glissé (plancher, gonds, charpente) : un train de petits chocs dont la
 * cadence `rate(u)` (Hz) et la force `strength(u)` suivent l'avancement `u` de 0 à 1, avec
 * `jitter` d'irrégularité. Les résonances du filtre qui suit donnent la matière.
 */
function stickSlip(ctx, seconds, rate, strength, jitter) {
  const sampleRate = ctx.sampleRate;
  const buffer = ctx.createBuffer(1, Math.ceil(sampleRate * seconds), sampleRate);
  const data = buffer.getChannelData(0);
  for (let t = rand(0, 0.02); t < seconds; t += (1 + rand(-jitter, jitter)) / rate(t / seconds)) {
    const start = Math.floor(t * sampleRate);
    const force = strength(t / seconds) * rand(0.6, 1);
    for (let i = 0; i < 64 && start + i < data.length; i++) data[start + i] += force * (Math.random() * 2 - 1) * Math.exp(-i / 10);
  }
  return buffer;
}

/**
 * Courbe de saturation, d'autant plus dure qu'`amount` est grand. Elle est impaire et passe par
 * zéro : un nombre impair de points, celui du milieu pour une entrée nulle. Décalée d'un
 * demi-point, elle sortirait une tension continue même sans rien à l'entrée, que chaque son
 * saturé (grognement, porte défoncée, réplique) ajouterait au mixage jusqu'à faire pomper le
 * compresseur.
 */
function distortionCurve(amount) {
  const half = 128;
  const curve = new Float32Array(2 * half + 1);
  for (let i = 0; i < curve.length; i++) {
    const x = i / half - 1;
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

/** Enveloppe tenue : un plateau à `level` pendant `length` s, fondu aux bords pour ne pas claquer. */
function sustain(param, t, level, length, fade = 0.012) {
  param.setValueAtTime(0, t);
  param.linearRampToValueAtTime(level, t + fade);
  param.setValueAtTime(level, t + length - fade);
  param.linearRampToValueAtTime(0, t + length);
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
    /** Position de l'auditeur, la dernière écrite (celle par défaut du contexte au départ). */
    this.listener = { x: 0, y: 0, z: 0 };
    /** Direction du regard, la dernière écrite. */
    this.facing = null;
    /** Volume visé du bourdonnement des néons, le dernier écrit. */
    this.humLevel = null;
    this.heartIn = 0;
    this.distantIn = rand(...DISTANT_SOUNDS.interval);
    this.lastDistant = null;
  }

  start() {
    if (this.ctx) return this.ctx.resume();
    // Le tampon par défaut (10 ms) laisse le fil audio, sans priorité temps réel sous Linux,
    // rater ses échéances dès que la machine est occupée.
    const ctx = new AudioContext({ latencyHint: AUDIO.latency });
    this.ctx = ctx;
    // La tête reste droite : écrit une fois (l'ancienne API le reprend dans `setOrientation`).
    if (ctx.listener.upX) {
      ctx.listener.upX.value = 0;
      ctx.listener.upY.value = 1;
      ctx.listener.upZ.value = 0;
    }
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.ratio.value = 4;
    compressor.connect(ctx.destination);
    this.master = makeGain(ctx, 0.9, compressor);
    this.impulse = impulseResponse(ctx, 2.8, 2.5);
    /** Respirations des monstres : branchées une fois, rebranchées sur chaque nouvelle scène. */
    this.breaths = new Set();
    this.breathBus = makeGain(ctx, 1);
    this.breathSend = makeGain(ctx, 1);
    this.#createScene();
    this.noiseBuffer = whiteNoise(ctx, 3);
    this.distortion = distortionCurve(40);
    this.lineDistortion = distortionCurve(HANDSET.saturation);
    this.#startAmbience();
    return ctx.resume();
  }

  suspend() { this.ctx?.suspend(); }

  resume() { this.ctx?.resume(); }

  /**
   * Scène : les bus où partent les sons du jeu (`sfx`, et `reverbSend` vers sa réverbération).
   * La nappe d'ambiance n'en fait pas partie.
   */
  #createScene() {
    const ctx = this.ctx;
    this.scene = makeGain(ctx, 1, this.master);
    this.sfx = makeGain(ctx, 1, this.scene);
    const reverb = ctx.createConvolver();
    reverb.buffer = this.impulse;
    reverb.connect(this.scene);
    this.reverbSend = makeGain(ctx, 0.45, reverb);
    this.breathBus.connect(this.sfx);
    this.breathSend.connect(this.reverbSend);
  }

  /**
   * Fin de partie : coupe net tout ce qui joue (sons ponctuels déjà lancés ou programmés,
   * réverbération, respirations). Ils restent branchés sur l'ancienne scène, qu'on éteint ;
   * les sons suivants partent sur une neuve. Une respiration reprend à sa prochaine mise à jour.
   */
  cut() {
    if (!this.ctx) return;
    const old = this.scene;
    old.gain.setTargetAtTime(0, this.now, 0.015);
    setTimeout(() => old.disconnect(), 200);
    this.breathBus.disconnect();
    this.breathSend.disconnect();
    this.#createScene();
    for (const breath of this.breaths) breath.silence();
  }

  get now() { return this.ctx.currentTime; }

  /**
   * Place l'auditeur à chaque image ; n'écrit que ce qui a bougé depuis la dernière fois (à
   * l'arrêt, rien), chaque écriture étant une commande de plus pour le fil audio.
   */
  setListener(camera, forward) {
    const l = this.ctx.listener;
    const p = camera.position;
    if (!sameVector(p, this.listener)) {
      this.listener = { x: p.x, y: p.y, z: p.z };
      setPosition(l, p);
    }
    if (!sameVector(forward, this.facing)) {
      this.facing = { x: forward.x, y: forward.y, z: forward.z };
      if (l.forwardX) {
        l.forwardX.value = forward.x;
        l.forwardY.value = forward.y;
        l.forwardZ.value = forward.z;
      } else {
        l.setOrientation(forward.x, forward.y, forward.z, 0, 1, 0);
      }
    }
  }

  /** Entrée d'un son placé dans l'espace, ou de la sortie directe si `pos` est absent. */
  #output(pos) {
    if (!pos) return this.sfx;
    const walls = this.occlusion(pos);
    const muffle = makeFilter(this.ctx, 'lowpass', muffleFrequency(walls));
    const panner = makePanner(this.ctx, pos);
    const damping = makeGain(this.ctx, wallGain(walls));
    muffle.connect(damping).connect(panner);
    panner.connect(this.sfx);
    panner.connect(this.reverbSend);
    return chain([muffle, damping, panner]);
  }

  #noise(t, duration, destination, type, frequency, q = 1) {
    const source = this.ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    const amp = makeGain(this.ctx, 0, destination);
    const filter = makeFilter(this.ctx, type, frequency, q);
    source.connect(filter).connect(amp);
    launch(source, [source, filter, amp], destination, [t, rand(0, 2), duration + 0.05]);
    return amp;
  }

  #tone(t, type, frequency, duration, destination) {
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, t);
    const amp = makeGain(this.ctx, 0, destination);
    osc.connect(amp);
    launch(osc, [osc, amp], destination, [t], t + duration + 0.05);
    return { osc, amp };
  }

  #distorted(destination, type, frequency, q) {
    const shaper = this.ctx.createWaveShaper();
    shaper.curve = this.distortion;
    const filter = makeFilter(this.ctx, type, frequency, q);
    shaper.connect(filter).connect(destination);
    return chain([shaper, filter], destination);
  }

  // --- Joueur -------------------------------------------------------------

  footstep(volume) {
    const t = this.now;
    envelope(this.#noise(t, 0.2, this.sfx, 'bandpass', rand(250, 420), 0.9).gain, t, 0.006, volume * 0.7, 0.13);
    const { osc, amp } = this.#tone(t, 'sine', 75, 0.15, this.sfx);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    envelope(amp.gain, t, 0.004, volume * 0.35, 0.1);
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
    launch(source, [source, filter, amp], this.sfx, [t, 0, 0.4]);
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
    envelope(this.#tone(t, 'sawtooth', 110, 0.4, chain([filter], this.sfx)).amp.gain, t, 0.01, 0.2, 0.35);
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

  /**
   * Un appui de monstre (`steps` de MONSTER_GAITS) : `step`, pas lourd ; `drag`, jambe raide
   * qui racle le sol ; `slap`, paume qui claque et corps qui frotte, plus discret.
   */
  monsterStep(pos, kind) {
    const t = this.now;
    const out = this.#output(pos);
    if (kind === 'step') {
      envelope(this.#noise(t, 0.25, out, 'lowpass', 220).gain, t, 0.005, 0.9, 0.18);
      this.#thud(t, out, 0.8);
    } else if (kind === 'drag') {
      envelope(this.#noise(t, 0.5, out, 'bandpass', rand(500, 750), 1.2).gain, t, 0.12, 0.45, 0.32);
      this.#thud(t, out, 0.35);
    } else if (kind === 'slap') {
      envelope(this.#noise(t, 0.08, out, 'bandpass', rand(900, 1300), 1.5).gain, t, 0.002, 0.5, 0.05);
      envelope(this.#noise(t, 0.45, out, 'lowpass', 500).gain, t + 0.05, 0.1, 0.18, 0.3);
      this.#thud(t, out, 0.25);
    } else {
      throw new Error(`Bruit de pas inconnu : ${kind}`);
    }
  }

  /** Coup sourd d'un poids qui retombe sur le sol. */
  #thud(t, out, level) {
    const { osc, amp } = this.#tone(t, 'sine', 62, 0.3, out);
    osc.frequency.exponentialRampToValueAtTime(36, t + 0.25);
    envelope(amp.gain, t, 0.004, level, 0.25);
  }

  /** Cliquetis d'écholocation : le monstre aveugle « sonde » la pièce. */
  echoClicks(pos) {
    const t = this.now;
    const out = this.#output(pos);
    for (let i = 0; i < 3; i++) {
      envelope(this.#tone(t + i * 0.085, 'sine', rand(2200, 2600), 0.05, out).amp.gain, t + i * 0.085, 0.001, 0.5, 0.025);
    }
  }

  growl(pos, level = 0.6) { this.#growl(this.#output(pos), level); }

  #growl(out, level) {
    const t = this.now;
    const throat = this.#distorted(out, 'lowpass', 600, 1);
    const amp = chain([makeGain(this.ctx, 0, throat)], throat);
    for (const base of [62, 64.5]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(base * 0.95, t);
      osc.frequency.linearRampToValueAtTime(base * 1.3, t + 0.5);
      osc.frequency.linearRampToValueAtTime(base * 0.8, t + 1.4);
      osc.connect(amp);
      launch(osc, [osc], amp, [t], t + 1.6);
    }
    envelope(amp.gain, t, 0.2, level, 1.3);
  }

  screech(pos) {
    const t = this.now;
    const out = this.#output(pos);
    const throat = this.#distorted(out, 'bandpass', 1600, 0.8);
    const amp = chain([makeGain(this.ctx, 0, throat)], throat);
    for (const [type, detune] of [['sawtooth', 1], ['square', 1.02]]) {
      const osc = this.ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(320 * detune, t);
      osc.frequency.exponentialRampToValueAtTime(1500 * detune, t + 0.35);
      osc.frequency.exponentialRampToValueAtTime(900 * detune, t + 1.2);
      osc.connect(amp);
      launch(osc, [osc], amp, [t], t + 1.4);
    }
    envelope(amp.gain, t, 0.03, 0.8, 1.3);
    envelope(this.#noise(t, 0.9, out, 'highpass', 2500).gain, t, 0.01, 0.4, 0.8);
  }

  /**
   * Respiration continue d'un monstre ; `update` la replace et la module chaque image. Elle
   * coûte au fil audio même muette : on ne la garde que pour un monstre qu'on entend.
   */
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
    const band = makeFilter(ctx, 'bandpass', 650, 1.8);
    source.connect(band).connect(amp).connect(muffle).connect(panner);
    panner.connect(this.breathBus);
    panner.connect(this.breathSend);
    source.start();
    lfo.start();
    /**
     * Dernières valeurs écrites (position, `rate`, `level`, murs) : une mise à jour n'écrit que
     * ce qui a changé. Relancer un `setTargetAtTime` vers la même cible redonnerait la même courbe.
     */
    let last = null;
    const breath = {
      /** Se tait d'un coup (fin de partie), jusqu'à la prochaine mise à jour, qui réécrit tout. */
      silence: () => {
        amp.gain.cancelScheduledValues(this.now);
        amp.gain.setValueAtTime(0, this.now);
        depth.gain.cancelScheduledValues(this.now);
        depth.gain.setValueAtTime(0, this.now);
        last = null;
      },
      update: (pos, rate, level) => {
        const t = this.now;
        if (!sameVector(pos, last)) setPosition(panner, pos);
        if (rate !== last?.rate) lfo.frequency.setTargetAtTime(rate, t, 0.3);
        const walls = this.occlusion(pos);
        if (level !== last?.level || walls !== last?.walls) {
          amp.gain.setTargetAtTime(level * wallGain(walls), t, 0.2);
          depth.gain.setTargetAtTime(level * wallGain(walls), t, 0.2);
        }
        if (walls !== last?.walls) muffle.frequency.setTargetAtTime(muffleFrequency(walls), t, 0.1);
        last = { x: pos.x, y: pos.y, z: pos.z, rate, level, walls };
      },
      /**
       * Coupe définitivement la respiration : un fondu bref (le gain et sa modulation, sinon
       * le LFO battrait seul), puis les sources s'arrêtent et toute la chaîne se débranche.
       */
      stop: () => {
        const t = this.now;
        amp.gain.setTargetAtTime(0, t, 0.05);
        depth.gain.setTargetAtTime(0, t, 0.05);
        source.addEventListener('ended', () => unplug([source, band, amp, lfo, depth, muffle, panner]), { once: true });
        source.stop(t + 0.3);
        lfo.stop(t + 0.3);
        this.breaths.delete(breath);
      },
    };
    this.breaths.add(breath);
    return breath;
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
    const amp = chain([makeGain(this.ctx, 0, this.sfx)], this.sfx);
    const filter = makeFilter(this.ctx, 'lowpass', 160);
    filter.connect(amp);
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 46;
    osc.connect(filter);
    const rumble = this.ctx.createBufferSource();
    rumble.buffer = this.noiseBuffer;
    rumble.loop = true;
    const rumbleFilter = makeFilter(this.ctx, 'lowpass', 120);
    rumble.connect(rumbleFilter).connect(amp);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(0.35, t + 0.6);
    amp.gain.setValueAtTime(0.35, t + seconds - 0.6);
    amp.gain.linearRampToValueAtTime(0, t + seconds);
    launch(osc, [osc, filter], amp, [t], t + seconds + 0.1);
    launch(rumble, [rumble, rumbleFilter], amp, [t], t + seconds + 0.1);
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
    const send = makeGain(ctx, intercom ? 0.6 : 0.25, this.reverbSend);
    out.connect(send);
    const nodes = [source, out, send];
    if (intercom) {
      const speaker = ctx.createWaveShaper();
      speaker.curve = distortionCurve(6);
      const highpass = makeFilter(ctx, 'highpass', 380, 0.7);
      const lowpass = makeFilter(ctx, 'lowpass', 3400, 0.9);
      source.connect(highpass).connect(lowpass).connect(speaker).connect(out);
      nodes.push(highpass, lowpass, speaker);
    } else {
      source.connect(out);
    }
    launch(source, nodes, this.sfx);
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
    const bus = chain([makeGain(this.ctx, 1, this.sfx)], this.sfx);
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
        const depth = makeGain(this.ctx, 0.07, amp.gain);
        trill.connect(depth);
        launch(trill, [trill, depth], amp.gain, [t], t + 0.45);
        envelope(amp.gain, t, 0.005, 0.07, 0.38);
        osc.detune.value = rand(-10, 10);
      }
    }
  }

  /**
   * Ce qu'on entend dans le combiné pendant `seconds` secondes, aux tonalités du réseau
   * français (440 Hz tenus) : tonalité d'invitation continue (`dial`), retour d'appel
   * (`ringback` : le temps d'établir l'appel, puis `HANDSET.ring` s de tonalité toutes les
   * `HANDSET.period` s ; une tonalité commencée va à son terme), occupé (`busy` : 0,5 s sur
   * 0,5 s) ou numéro non attribué (`dead` : trois notes qui montent).
   */
  handset(kind, seconds = 2) {
    const t = this.now;
    const cadence = (start, on, period) => {
      const tones = [];
      for (let at = start; at < seconds; at += period) tones.push([at, on, 440]);
      return tones;
    };
    const tones = {
      dial: [[0, seconds, 440]],
      ringback: cadence(HANDSET.connect, HANDSET.ring, HANDSET.period),
      busy: cadence(0, 0.5, 1),
      dead: [950, 1400, 1800].map((frequency, i) => [i * 0.33, 0.33, frequency]),
    }[kind];
    const earpiece = this.#earpiece();
    for (const [offset, length, frequency] of tones) {
      const at = t + offset;
      sustain(this.#tone(at, 'sine', frequency, length, earpiece).amp.gain, at, 1, length);
    }
  }

  /**
   * Écouteur du combiné : la tonalité, pleine échelle, sature un peu (des harmoniques, sinon
   * une sinusoïde pure sonne comme un diapason), puis la bande étroite d'une ligne téléphonique.
   */
  #earpiece() {
    const shaper = this.ctx.createWaveShaper();
    shaper.curve = this.lineDistortion;
    const highpass = makeFilter(this.ctx, 'highpass', 350, 0.7);
    const lowpass = makeFilter(this.ctx, 'lowpass', 3000, 0.7);
    const level = makeGain(this.ctx, HANDSET.level, this.sfx);
    shaper.connect(highpass).connect(lowpass).connect(level);
    return chain([shaper, highpass, lowpass, level], this.sfx);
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
    const bus = chain([makeGain(this.ctx, 1, this.sfx)], this.sfx);
    bus.connect(this.reverbSend);
    envelope(this.#noise(t, 0.4, this.#distorted(bus, 'lowpass', 1500, 0.8), 'lowpass', 2000).gain, t, 0.001, 1.4, 0.35);
    const hum = makeFilter(this.ctx, 'lowpass', 400);
    hum.connect(bus);
    const { osc, amp } = this.#tone(t + 0.2, 'sawtooth', 50, 3.5, chain([hum], bus));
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

  // --- Bruits lointains de l'hôtel ----------------------------------------

  /**
   * Bruit lointain au hasard, pour que le silence ne soit jamais sûr : jamais deux fois de suite
   * la même sorte. Chaque son part d'une direction au hasard ; son filtre (Hz) dit s'il est
   * proche ou loin, derrière combien de cloisons.
   */
  #distantEvent() {
    const sounds = {
      floor: [3, () => this.#floorCreak(this.#distant(this.#around(), 2200))],
      door: [3, () => this.#doorCreak(this.#distant(this.#around(), 3000))],
      above: [2, () => this.#stepsAbove()],
      pipes: [2, () => this.#pipes(this.#distant(this.#around(rand(-1, 1.5)), 1800))],
      groan: [2, () => this.#groan(this.#distant(this.#around(), 900))],
      slam: [1, () => this.#slam(this.#distant(this.#around(), 700))],
      knock: [1, () => this.#knock(this.#distant(this.#around(), 1200))],
      growl: [1, () => this.#growl(this.#distant(this.#around(), 500), 0.02)],
      intercom: [1, () => this.staticBurst(0.6, 0.04)],
    };
    const choices = Object.entries(sounds).filter(([kind]) => kind !== this.lastDistant);
    let roll = rand(0, choices.reduce((sum, [, [weight]]) => sum + weight, 0));
    const [kind, [, play]] = choices.find(([, [weight]]) => (roll -= weight) < 0) ?? choices.at(-1);
    this.lastDistant = kind;
    play();
  }

  /**
   * Sortie d'un bruit lointain : seule sa direction compte. Ni affaiblissement par la distance
   * ni murs comptés (on ne l'entendrait plus) : il est assourdi au-dessus de `muffle` Hz et
   * noyé dans la réverbération.
   */
  #distant(pos, muffle) {
    const input = makeFilter(this.ctx, 'lowpass', muffle);
    const panner = makePanner(this.ctx, pos);
    panner.rolloffFactor = 0;
    input.connect(panner);
    const dry = makeGain(this.ctx, 0.5 * DISTANT_SOUNDS.volume, this.sfx);
    const wet = makeGain(this.ctx, 0.9 * DISTANT_SOUNDS.volume, this.reverbSend);
    panner.connect(dry);
    panner.connect(wet);
    return chain([input, panner, dry, wet]);
  }

  /** Point dans une direction au hasard autour du joueur, à `height` m au-dessus de son oreille. */
  #around(height = 0, distance = 6) {
    const angle = rand(0, Math.PI * 2);
    const { x, y, z } = this.listener;
    return { x: x + Math.cos(angle) * distance, y: y + height, z: z + Math.sin(angle) * distance };
  }

  /** Joue un frottement (`stickSlip`) à travers ses résonances `modes` : [fréquence, Q, niveau]. */
  #rub(t, out, buffer, modes, level) {
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const amp = makeGain(this.ctx, level, out);
    const nodes = [source, amp];
    for (const [frequency, q, weight] of modes) {
      const filter = makeFilter(this.ctx, 'bandpass', frequency, q);
      const gain = makeGain(this.ctx, weight, amp);
      source.connect(filter).connect(gain);
      nodes.push(filter, gain);
    }
    launch(source, nodes, out, [t]);
  }

  /** Latte de plancher qui cède sous un poids, parfois deux fois (on change d'appui). */
  #floorCreak(out, t = this.now, times = Math.random() < 0.5 ? 1 : 2) {
    const base = rand(28, 45);
    for (let i = 0, at = t; i < times; i++, at += rand(0.5, 1)) {
      const buffer = stickSlip(this.ctx, rand(0.35, 0.75),
        (u) => base * (1 + 0.8 * Math.sin(Math.PI * u)), (u) => Math.sin(Math.PI * u) ** 0.6, 0.3);
      this.#rub(at, out, buffer, [[rand(380, 520), 6, 1], [rand(1000, 1400), 9, 0.5]], 4);
    }
  }

  /** Porte qu'on pousse lentement sur des gonds secs ; parfois elle bute contre le chambranle. */
  #doorCreak(out) {
    const t = this.now;
    const seconds = rand(1.4, 2.8);
    const low = rand(55, 85);
    const high = rand(140, 230);
    const wobble = rand(2, 4) * seconds;
    const buffer = stickSlip(this.ctx, seconds,
      (u) => low + (high - low) * Math.sin(Math.PI * u) + 12 * Math.sin(2 * Math.PI * wobble * u),
      (u) => Math.min(1, u * 6, (1 - u) * 4) * (0.75 + 0.25 * Math.sin(2 * Math.PI * wobble * u)), 0.05);
    this.#rub(t, out, buffer, [[rand(700, 1000), 8, 1], [rand(1600, 2200), 10, 0.7], [rand(2800, 3400), 12, 0.35]], 3);
    if (Math.random() < 0.4) this.#thud(t + seconds + rand(0.1, 0.4), out, 0.5);
  }

  /** Quelqu'un marche lentement à l'étage du dessus, puis s'arrête net. */
  #stepsAbove() {
    const start = this.#around(WALL_HEIGHT, rand(1, 5));
    const heading = rand(0, Math.PI * 2);
    const pace = rand(0.75, 1.1);
    const count = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < count; i++) {
      const pos = { x: start.x + Math.cos(heading) * 0.7 * i, y: start.y, z: start.z + Math.sin(heading) * 0.7 * i };
      const out = this.#distant(pos, 380);
      const t = this.now + i * pace * rand(0.92, 1.08);
      envelope(this.#noise(t, 0.2, out, 'lowpass', 180).gain, t, 0.006, 0.3, 0.16);
      this.#thud(t, out, 0.3);
      if (Math.random() < 0.35) this.#floorCreak(this.#distant(pos, 900), t + 0.05, 1);
    }
  }

  /** Tuyauterie : l'eau gronde dans les conduites, puis des coups de bélier. */
  #pipes(out) {
    const t = this.now;
    const seconds = rand(1, 1.8);
    const groan = makeFilter(this.ctx, 'bandpass', rand(250, 350), 5);
    groan.connect(out);
    const { osc, amp } = this.#tone(t, 'sawtooth', rand(70, 110), seconds, chain([groan], out));
    const vibrato = this.ctx.createOscillator();
    vibrato.frequency.value = rand(4, 7);
    const depth = makeGain(this.ctx, 3, osc.frequency);
    vibrato.connect(depth);
    launch(vibrato, [vibrato, depth], osc.frequency, [t], t + seconds + 0.05);
    envelope(amp.gain, t, seconds * 0.4, 0.15, seconds * 0.6);
    const knocks = 2 + Math.floor(Math.random() * 3);
    for (let i = 0, at = t + seconds * rand(0.6, 0.9); i < knocks; i++, at += rand(0.12, 0.45)) {
      const pitch = rand(380, 520);
      for (const [ratio, level] of [[1, 0.12], [2.76, 0.06]]) {
        envelope(this.#tone(at, 'sine', pitch * ratio, 0.4, out).amp.gain, at, 0.002, level, 0.3);
      }
      envelope(this.#noise(at, 0.05, out, 'lowpass', 1500).gain, at, 0.001, 0.1, 0.04);
    }
  }

  /** Une porte claque, loin, et sa serrure cliquette. */
  #slam(out) {
    const t = this.now;
    this.#thud(t, out, 1);
    envelope(this.#noise(t, 0.25, out, 'lowpass', 500).gain, t, 0.002, 1, 0.2);
    for (const delay of [0.07, 0.13]) {
      envelope(this.#noise(t + delay, 0.04, out, 'bandpass', 1400, 2).gain, t + delay, 0.001, 0.25, 0.03);
    }
  }

  /** La charpente ou les câbles de l'ascenseur gémissent, longuement, très bas. */
  #groan(out) {
    const base = rand(9, 15);
    const buffer = stickSlip(this.ctx, rand(2.5, 4),
      (u) => base * (1 + 0.5 * Math.sin(Math.PI * u * 1.5)), (u) => Math.sin(Math.PI * u) ** 0.8, 0.25);
    this.#rub(this.now, out, buffer, [[rand(110, 160), 5, 1], [rand(260, 340), 7, 0.6]], 10);
  }

  /** Deux ou trois coups frappés à une porte, irréguliers. */
  #knock(out) {
    const knocks = 2 + Math.floor(Math.random() * 2);
    for (let i = 0, t = this.now; i < knocks; i++, t += rand(0.28, 0.45)) {
      envelope(this.#noise(t, 0.2, out, 'lowpass', 260).gain, t, 0.003, 0.6, 0.15);
      this.#thud(t, out, 0.3);
    }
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

    // Pas de souffle continu (pluie, fond d'air) : un bruit blanc permanent n'angoisse pas, il agace.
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

  /**
   * `fear` (0 à 1) règle le cœur, `hum` (0 à 1) la proximité d'un néon allumé ; `distant` dit
   * si le moment se prête à un bruit lointain (en jeu, personne ne parle), sinon il attend.
   */
  update(dt, { fear, hum, distant }) {
    const humLevel = 0.012 + hum * 0.06;
    if (humLevel !== this.humLevel) {
      this.hum.gain.setTargetAtTime(humLevel, this.now, 0.2);
      this.humLevel = humLevel;
    }
    this.heartIn -= dt;
    if (fear > 0.05 && this.heartIn <= 0) {
      this.heartbeat(fear);
      this.heartIn = 1.15 - fear * 0.7;
    }
    this.distantIn -= dt;
    if (this.distantIn <= 0 && distant) {
      this.#distantEvent();
      this.distantIn = rand(...DISTANT_SOUNDS.interval);
    }
  }
}
