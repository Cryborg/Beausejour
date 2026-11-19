// Répliques parlées et sous-titres.
// Les voix sont enregistrées à l'avance (tools/generer-voix.sh), une langue par dossier :
// assets/voix/<langue>/, avec son manifest.json. Le jeu lit celles de sa langue (i18n.js). Une
// réplique sans enregistrement à jour retombe sur la synthèse vocale du navigateur, dans cette
// langue, et les sous-titres suffisent si aucune voix n'existe.
//
// Une seule réplique à la fois : la suivante attend la fin RÉELLE de la lecture
// (fin du fichier, fin de la synthèse), jamais une durée estimée, qu'une pause
// ou un chargement en retard rendraient fausse.
import { language, locale, t } from './i18n.js';

/**
 * Tous parlent au bout du fil (filtre téléphonique). Le gérant passe aussi par les
 * haut-parleurs de l'hôtel : ces répliques (`via: 'pa'`) s'annoncent d'un carillon. Le nom
 * affiché sous le sous-titre est le texte `voice.<personnage>`.
 */
const SPEAKERS = {
  sorel: { pitch: 0.6, rate: 0.95 },
  nina: { pitch: 1.3, rate: 1.05 },
};

const VOICE_DIR = `assets/voix/${language}/`;
/** Délai entre le carillon de l'interphone et la parole (ms). */
const INTERCOM_LEAD = 700;
/** Silence entre deux répliques (ms). */
const GAP = 450;
/** Pause entre deux enregistrements d'une même phrase (ms) : celle d'une virgule. */
const BREATH = 200;
/** Au-delà, la plus ancienne réplique secondaire en attente est abandonnée (pas les `essential`). */
const MAX_QUEUE = 2;

export class Voice {
  constructor(audio, hud) {
    this.audio = audio;
    this.hud = hud;
    this.queue = [];
    /** Réplique en cours (de son annonce à la fin de sa lecture), sinon null. */
    this.current = null;
    this.readyAt = 0;
    this.clips = new Map();
    /** Voix de synthèse du navigateur dans la langue du jeu (null : celle par défaut). */
    this.synthVoice = null;
    this.synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
    if (this.synth) {
      const pickVoice = () => {
        this.synthVoice = this.synth.getVoices().find((v) => v.lang?.toLowerCase().startsWith(language)) ?? null;
      };
      pickVoice();
      this.synth.addEventListener('voiceschanged', pickVoice);
    }
  }

  /** Charge les enregistrements ; à appeler une fois le contexte audio démarré. */
  async preload() {
    const response = await fetch(`${VOICE_DIR}manifest.json`);
    if (!response.ok) {
      console.warn(`Voix enregistrées indisponibles (${response.status}) : synthèse du navigateur.`);
      return;
    }
    const manifest = await response.json();
    await Promise.all(Object.entries(manifest).map(async ([id, { file, text }]) => {
      try {
        const data = await (await fetch(VOICE_DIR + file)).arrayBuffer();
        this.clips.set(id, { text, buffer: await this.audio.ctx.decodeAudioData(data) });
      } catch (error) {
        console.warn(`Voix « ${id} » illisible, synthèse du navigateur à la place.`, error);
      }
    }));
  }

  /**
   * `line` : { id, who, text, say, via }, ou plusieurs dans un tableau, dites d'une traite par
   * la même voix : une seule phrase à l'écran, des enregistrements qui s'enchaînent le temps
   * d'une virgule (le code de Nina, « Le code de la porte, c'est 60, » puis « 64. »).
   * `essential` : la réplique porte une information (le code) et ne sera jamais abandonnée.
   * `interrupt` passe devant : il coupe la réplique en cours et vide la file, sauf les
   * répliques essentielles, qui reprennent après, depuis leur début.
   */
  say(line, { interrupt = false, essential = false } = {}) {
    const entry = { parts: [line].flat(), essential };
    if (interrupt) {
      this.queue = this.queue.filter((queued) => queued.essential);
      if (this.current?.line.essential) this.queue.unshift(this.current.line);
      this.#stopCurrent();
      this.queue.unshift(entry);
      return;
    }
    // File courte : une réplique secondaire qui arrive trop tard n'a plus de sens.
    const secondary = this.queue.filter((queued) => !queued.essential);
    if (!essential && secondary.length >= MAX_QUEUE) this.queue.splice(this.queue.indexOf(secondary[0]), 1);
    this.queue.push(entry);
  }

  /** Secondes écoulées depuis la fin de la dernière réplique (0 pendant qu'elle se joue). */
  get silentFor() {
    return this.current ? 0 : Math.max(0, performance.now() - this.readyAt + GAP) / 1000;
  }

  update() {
    if (this.current || this.queue.length === 0 || performance.now() < this.readyAt) return;
    const line = this.queue.shift();
    const { who, via } = line.parts[0];
    const speaker = { ...SPEAKERS[who], label: t(`voice.${who}`) };
    // Un enregistrement dont le texte a changé depuis la génération est ignoré.
    const recordings = line.parts.map(({ id, text }) => {
      const clip = this.clips.get(id);
      return clip?.text === text ? clip.buffer : null;
    });
    const current = { line, timer: null, source: null };
    this.current = current;
    const announced = via === 'pa';
    if (announced) this.audio.chime();
    current.timer = setTimeout(() => {
      this.audio.staticBurst();
      this.hud.subtitle(speaker.label, line.parts.map((part) => part.text).join(' '));
      const done = () => this.#finish(current);
      if (recordings.every(Boolean)) {
        this.#play(current, recordings, done);
      } else {
        // Le texte lu (`say`) corrige la prononciation, pour la synthèse comme pour les enregistrements.
        this.#speak(line.parts.map((part) => part.say ?? part.text).join(' '), speaker, done);
      }
    }, announced ? INTERCOM_LEAD : 0);
  }

  /** Joue les enregistrements d'une réplique l'un derrière l'autre, à `BREATH` d'écart, puis `done`. */
  #play(current, [recording, ...next], done) {
    current.source = this.audio.playVoice(recording, { intercom: true });
    current.source.onended = () => {
      // Arrêter une source déclenche aussi sa fin : une réplique coupée ne s'enchaîne pas.
      if (this.current !== current) return;
      if (next.length === 0) done();
      else current.timer = setTimeout(() => this.#play(current, next, done), BREATH);
    };
  }

  /** Fin d'une réplique ; ignorée si elle a déjà été remplacée (interruption). */
  #finish(current) {
    if (this.current !== current) return;
    this.current = null;
    this.readyAt = performance.now() + GAP;
    this.hud.hideSubtitle();
  }

  #stopCurrent() {
    const current = this.current;
    if (!current) return;
    this.current = null;
    clearTimeout(current.timer);
    current.source?.stop();
    this.synth?.cancel();
    this.hud.hideSubtitle();
    this.readyAt = 0;
  }

  /** Synthèse du navigateur ; sans voix disponible, le sous-titre reste le temps de le lire. */
  #speak(text, speaker, done) {
    const readingTime = 1500 + text.length * 65;
    if (!this.synth) {
      setTimeout(done, readingTime);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = locale;
    if (this.synthVoice) utterance.voice = this.synthVoice;
    utterance.pitch = speaker.pitch;
    utterance.rate = speaker.rate;
    utterance.onend = done;
    utterance.onerror = done;
    this.synth.speak(utterance);
    // Garde-fou : certains navigateurs n'émettent jamais la fin d'une synthèse.
    setTimeout(done, readingTime * 2.5);
  }

  /** Fin de partie : se tait et oublie tout ce qui attendait, essentiel ou non. */
  stop() {
    this.queue = [];
    this.#stopCurrent();
  }

  pause() { this.synth?.pause(); }

  resume() { this.synth?.resume(); }
}
