// Répliques parlées et sous-titres.
// Les voix sont enregistrées à l'avance (tools/generer-voix.sh) dans assets/voix/.
// Une réplique sans enregistrement à jour retombe sur la synthèse vocale du
// navigateur, et les sous-titres suffisent si aucune voix n'existe.
//
// Une seule réplique à la fois : la suivante attend la fin RÉELLE de la lecture
// (fin du fichier, fin de la synthèse), jamais une durée estimée, qu'une pause
// ou un chargement en retard rendraient fausse.

/**
 * Tous parlent au bout du fil (filtre téléphonique). Le gérant passe aussi par les
 * haut-parleurs de l'hôtel : ces répliques (`via: 'pa'`) s'annoncent d'un carillon.
 */
const SPEAKERS = {
  sorel: { label: 'M. Sorel, le gérant', pitch: 0.6, rate: 0.95 },
  nina: { label: 'Nina (téléphone)', pitch: 1.3, rate: 1.05 },
};

const VOICE_DIR = 'assets/voix/';
/** Délai entre le carillon de l'interphone et la parole (ms). */
const INTERCOM_LEAD = 700;
/** Silence entre deux répliques (ms). */
const GAP = 450;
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
    this.frenchVoice = null;
    this.synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
    if (this.synth) {
      const pickVoice = () => {
        this.frenchVoice = this.synth.getVoices().find((v) => v.lang?.toLowerCase().startsWith('fr')) ?? null;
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
   * `line` : { id, who, text, say, via }. `essential` : la réplique porte une information (un
   * chiffre du code) et ne sera jamais abandonnée. `interrupt` passe devant : il coupe la
   * réplique en cours et vide la file, sauf les répliques essentielles, qui reprennent après.
   */
  say(line, { interrupt = false, essential = false } = {}) {
    const entry = { ...line, essential };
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
    const speaker = SPEAKERS[line.who];
    const clip = this.clips.get(line.id);
    // Un enregistrement dont le texte a changé depuis la génération est ignoré.
    const recording = clip?.text === line.text ? clip.buffer : null;
    const current = { line, timer: null, source: null };
    this.current = current;
    const announced = line.via === 'pa';
    if (announced) this.audio.chime();
    current.timer = setTimeout(() => {
      this.audio.staticBurst();
      this.hud.subtitle(speaker.label, line.text);
      const done = () => this.#finish(current);
      if (recording) {
        current.source = this.audio.playVoice(recording, { intercom: true });
        current.source.onended = done;
      } else {
        // Le texte lu (`say`) corrige la prononciation, pour la synthèse comme pour les enregistrements.
        this.#speak(line.say ?? line.text, speaker, done);
      }
    }, announced ? INTERCOM_LEAD : 0);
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
    utterance.lang = 'fr-FR';
    if (this.frenchVoice) utterance.voice = this.frenchVoice;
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
