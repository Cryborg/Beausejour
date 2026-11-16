// Compare le son de la copie de travail à celui d'une révision git, échantillon par échantillon :
// le pendant de comparer-rendu.mjs pour l'oreille. Pour prouver qu'une refonte du moteur de son
// (src/audio.js) ne change rien à ce qu'on entend, ou situer ce qu'elle change.
//
// usage : node tools/comparer-son.mjs [--ref <révision>] [--tolerance <dB>]
//   --ref : la révision de référence (HEAD par défaut), dont `src/` est exporté par `git archive`
//   dans un dossier temporaire, effacé à la fin.
//   --tolerance : écart efficace toléré entre les deux rendus, en dB pleine échelle (-70 par défaut).
//
// Les deux moteurs rendent LA MÊME partition (tous les sons du moteur, l'auditeur qui marche,
// trois monstres qui respirent, le cœur, le néon, les bruits lointains), hors temps réel
// (tools/son.mjs), avec le même hasard, dans la même page : un seul serveur sert un dossier
// temporaire qui tient l'export (`ref/`) et un lien vers le dépôt (`copie/`). Sortie 1 si
// l'écart dépasse la tolérance, si la partition oublie un son du moteur de la copie, si la
// référence n'a pas une méthode que la partition joue, ou si la console relève une erreur.
import { mkdirSync, mkdtempSync, symlinkSync, unlinkSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT, consoleErrors, serve } from './chrome.mjs';
import { exportCommit, resolveCommit } from './revision.mjs';
import { RATE, openSoundPage } from './son.mjs';

const { values } = parseArgs({
  options: {
    ref: { type: 'string', default: 'HEAD' },
    tolerance: { type: 'string', default: '-70' },
  },
});
/**
 * Écart efficace toléré, en dB pleine échelle. Un moteur comparé à lui-même donne de -135 à
 * -160 dB selon l'essai (même hasard, mais le rendu de Chrome n'est pas reproductible au
 * dernier bit près : des écarts isolés vers -110 dB). Débrancher chaque son à sa
 * fin coupe la traîne de quelques millisecondes d'un son coupé net (la sonnerie du téléphone) :
 * -77 dB mesurés pour ce changement, sans effet audible.
 */
const tolerance = Number(values.tolerance);
if (!Number.isFinite(tolerance)) throw new Error(`--tolerance : nombre de dB attendu, pas « ${values.tolerance} »`);

/** Durée de la partition (s). */
const SECONDS = 34;
/** Méthodes publiques d'AudioEngine qui ne jouent aucun son : la partition n'a pas à les citer. */
const NOT_SOUNDS = ['start', 'suspend', 'resume', 'setListener'];

const commit = resolveCommit(values.ref);

/**
 * Dans la page : rend la partition avec le moteur de `module`. Toutes les méthodes du moteur
 * passent par une enveloppe qui note leur appel, pour dire quel son la partition n'a pas joué.
 * Renvoie les deux canaux, ou `{ missing }` si le moteur n'a pas une méthode que la partition joue.
 */
const RENDER = `
  async function play(module) {
    const walls = (pos) => (pos.x > 5 ? 2 : pos.x > 2 ? 1 : 0);
    const { engine, ctx, clock } = await sound.engine(module, ${SECONDS}, walls);
    const voice = sound.voice(ctx);
    const P = (x, z, y = 1.5) => ({ x, y, z });
    // La partition : [instant (s), méthode, arguments...]. Chaque son du moteur au moins une fois,
    // assez espacés pour que le détail seconde par seconde désigne le fautif.
    const score = [
      [0.2, 'footstep', 0.4], [0.5, 'click'], [0.8, 'whoosh'], [1.1, 'pickup'],
      [1.4, 'beep'], [1.7, 'buzz'], [2.2, 'heartbeat', 0.7],
      [2.6, 'monsterStep', P(3, -2), 'step'], [3.0, 'monsterStep', P(-4, 1), 'drag'], [3.5, 'monsterStep', P(1, 6), 'slap'],
      [4.0, 'echoClicks', P(6, 0)], [4.4, 'growl', P(-2, -3)], [6.2, 'screech', P(2, 2)],
      [7.8, 'mugShatter', P(1, -1, 0.2)], [8.4, 'crackle', P(0, 3, 2.8)], [9.0, 'ding', P(-5, 0)],
      [11.3, 'clunk', P(4, 4)], [12.0, 'door', true], [12.8, 'door', false], [13.6, 'doorBash', P(3, 0)],
      [14.4, 'motor', 3.2], [14.6, 'playVoice', voice, { intercom: true }],
      [16.0, 'staticBurst'], [16.5, 'chime'], [17.8, 'phoneRing', P(-3, 5, 0.9)],
      [19.0, 'handset', 'dial', 0.6], [19.7, 'handset', 'ringback', 2.4], [22.2, 'handset', 'busy', 1.2], [23.5, 'handset', 'dead', 1],
      [24.6, 'keyTone', '5'], [24.9, 'glassShatter', P(-1, -2, 0.2)], [25.6, 'powerUp'], [26.2, 'shutter', P(8, 0), 2.5],
      [29.2, 'scream'], [30.4, 'cut'], [30.9, 'monsterStep', P(2, 2), 'step'], [31.3, 'footstep', 0.9],
      [32.0, 'playVoice', voice, { intercom: false }],
    ];
    const used = new Set(['setListener', 'createBreath', 'update', ...score.map(([, name]) => name)]);
    const missing = [...used].filter((name) => typeof engine[name] !== 'function');
    if (missing.length > 0) return { missing };
    const proto = Object.getPrototypeOf(engine);
    const notSounds = ${JSON.stringify(NOT_SOUNDS)};
    const sounds = [];
    const played = new Set();
    for (const name of Object.getOwnPropertyNames(proto)) {
      const method = Object.getOwnPropertyDescriptor(proto, name).value;
      if (name === 'constructor' || typeof method !== 'function') continue;
      if (!notSounds.includes(name)) sounds.push(name);
      engine[name] = (...args) => {
        played.add(name);
        return method.apply(engine, args);
      };
    }
    let next = 0;
    let breaths = null;
    const { buffer } = await sound.render(ctx, clock, sound.frames(${SECONDS}, (i, now) => {
      const a = i * 0.01;
      // L'auditeur marche, s'arrête (de 8 à 12 s), repart.
      if (now > 8 && now < 12) engine.setListener({ position: { x: 1, y: 1.7, z: 1 } }, { x: 0, y: 0, z: -1 });
      else engine.setListener({ position: { x: Math.sin(a) * 3, y: 1.7, z: Math.cos(a * 0.5) * 2 } }, { x: Math.sin(a * 2), y: 0, z: -Math.cos(a * 2) });
      if (now > 0.4) {
        breaths ??= [engine.createBreath(), engine.createBreath(), engine.createBreath()];
        // Un monstre qui rôde, un qui chasse par moments, un derrière des murs, immobile.
        const hunting = now > 15 && now < 20;
        breaths[0].update(P(4 + Math.sin(a) * 3, -2), 0.3, 0.05);
        breaths[1].update(P(-3, Math.cos(a) * 4), hunting ? 1.3 : 0.5, hunting ? 0.14 : 0.08);
        breaths[2].update(P(7, 7), 0.18, 0.03);
      }
      engine.update(1 / 60, { fear: now > 14 && now < 22 ? 0.8 : 0.02, hum: Math.max(0, Math.sin(a * 0.3)), distant: true });
      while (next < score.length && score[next][0] <= now) {
        const [, name, ...args] = score[next++];
        engine[name](...args);
      }
    }));
    if (next !== score.length) throw new Error(module + ' : partition inachevée (' + next + ' / ' + score.length + ')');
    return { channels: [buffer.getChannelData(0), buffer.getChannelData(1)], unplayed: sounds.filter((name) => !played.has(name)) };
  }
`;

/**
 * Dans la page : rend la partition avec les deux moteurs et les compare. Écart maximal et
 * efficace sur tout le rendu, et seconde par seconde : crête de la référence, écarts, tension
 * continue (moyenne du signal) de chaque version.
 */
const COMPARE = `
  ${RENDER}
  const ref = await play('/ref/src/audio.js');
  if (ref.missing) return { missing: ref.missing };
  const copy = await play('/copie/src/audio.js');
  if (copy.missing) throw new Error('la copie de travail n\\'a pas ' + copy.missing.join(', '));
  const [a, b] = [ref.channels, copy.channels];
  const RATE = ${RATE};
  let max = 0, at = 0, diffSq = 0, signalSq = 0, peak = 0;
  const seconds = Array.from({ length: Math.ceil(a[0].length / RATE) }, () => ({ peak: 0, max: 0, diffSq: 0, dcRef: 0, dcCopy: 0, n: 0 }));
  for (let c = 0; c < 2; c++) {
    for (let i = 0; i < a[c].length; i++) {
      const d = Math.abs(a[c][i] - b[c][i]);
      const s = seconds[Math.floor(i / RATE)];
      s.n++;
      s.dcRef += a[c][i];
      s.dcCopy += b[c][i];
      s.diffSq += d * d;
      if (d > s.max) s.max = d;
      if (Math.abs(a[c][i]) > s.peak) s.peak = Math.abs(a[c][i]);
      if (d > max) { max = d; at = i / RATE; }
      diffSq += d * d;
      signalSq += a[c][i] * a[c][i];
      if (Math.abs(a[c][i]) > peak) peak = Math.abs(a[c][i]);
    }
  }
  const n = a[0].length * 2;
  return {
    peak, max, at, rmsDiff: Math.sqrt(diffSq / n), rmsSignal: Math.sqrt(signalSq / n), unplayed: copy.unplayed,
    seconds: seconds.map((s) => ({ peak: s.peak, max: s.max, rmsDiff: Math.sqrt(s.diffSq / s.n), dcRef: s.dcRef / s.n, dcCopy: s.dcCopy / s.n })),
  };
`;

/** Niveau en décibels pleine échelle d'une amplitude (1 : pleine échelle). */
const decibels = (amplitude) => (amplitude > 0 ? 20 * Math.log10(amplitude) : -Infinity);
const db = (amplitude) => `${decibels(amplitude).toFixed(0)} dB`;
const comma = (text) => text.replace('.', ',');
const work = mkdtempSync(join(tmpdir(), 'beausejour-son-'));
const copyLink = join(work, 'copie');
mkdirSync(join(work, 'ref'));
symlinkSync(ROOT, copyLink);
let server = null;
let chrome = null;
/** Ce qui fait échouer la comparaison, dit à la fin. */
const failures = [];
try {
  // Le moteur de son n'importe que config.js : `src/` suffit.
  await exportCommit(commit, join(work, 'ref'), ['src']);
  server = await serve(work);
  chrome = await openSoundPage(`${server.origin}/copie/style.css`);
  const r = await chrome.run(COMPARE);
  console.log(`Référence : ${values.ref} (${commit.slice(0, 7)}) ; candidat : la copie de travail. ${SECONDS} s de partition, ${RATE} Hz.`);
  if (r.missing) {
    console.error(`La révision ${values.ref} n'a pas ${r.missing.join(', ')} : la partition ne peut pas s'y jouer. Comparer à une révision plus récente.`);
    failures.push(`référence sans ${r.missing.join(', ')}`);
  } else {
    if (r.unplayed.length > 0) {
      console.error(`La partition ne joue pas ${r.unplayed.join(', ')} : l'ajouter à RENDER dans tools/comparer-son.mjs (ou à NOT_SOUNDS si ce n'est pas un son).`);
      failures.push('partition incomplète');
    }
    const over = decibels(r.rmsDiff) > tolerance;
    if (over) failures.push(`écart efficace au-delà de ${tolerance} dB`);
    console.log(`Signal : crête ${comma(r.peak.toFixed(3))}, efficace ${db(r.rmsSignal)}.`);
    console.log(`Écart : maximal ${db(r.max)} à ${comma(r.at.toFixed(2))} s ; efficace ${db(r.rmsDiff)} (tolérance ${tolerance} dB).`);
    if (over) {
      console.log('\nSeconde par seconde (* : écart efficace au-delà de la tolérance) :');
      console.log('   s   crête   écart max   écart eff.   tension continue ref / copie');
      r.seconds.forEach((s, i) => {
        const mark = decibels(s.rmsDiff) > tolerance ? '*' : ' ';
        console.log(`${mark}${String(i).padStart(3)}   ${comma(s.peak.toFixed(3))}   ${db(s.max).padStart(9)}   ${db(s.rmsDiff).padStart(10)}   ${comma(s.dcRef.toExponential(1)).padStart(8)} / ${comma(s.dcCopy.toExponential(1))}`);
      });
    }
  }
  const errors = consoleErrors(chrome);
  for (const { text } of errors) console.error(`console : ${text}`);
  if (errors.length > 0) failures.push('erreur dans la console');
} finally {
  await chrome?.close();
  await server?.close();
  // Le lien d'abord : effacer le dossier ne doit jamais descendre dans le dépôt.
  unlinkSync(copyLink);
  await rm(work, { recursive: true, force: true });
}
if (failures.length > 0) {
  console.error(`\nÉchec : ${failures.join(' ; ')}.`);
  process.exit(1);
}
console.log('\nMême son à la tolérance près.');
