// Mesure ce que le graphe du son coûte au fil audio, sans navigateur réel ni carte son : le
// moteur du jeu (src/audio.js) rend sa partition hors temps réel (tools/son.mjs), et le temps
// mis à rendre, rapporté à la durée rendue, est la part d'un cœur que ce graphe demande.
//
// usage : node tools/mesurer-son.mjs [--budget <pourcent>] [--json <fichier>] [--url <adresse>]
//   --budget : sortie 1 si la charge de croisière (un étage qui vit) dépasse cette part d'un cœur.
//   --json : écrit les résultats dans ce fichier, pour comparer deux exécutions.
//   --url : un serveur du jeu déjà lancé (./jouer.sh), au lieu du dépôt servi par l'outil.
//
// Quatre mesures :
// 1. le moteur seul, l'auditeur en mouvement ;
// 2. la croisière, « un étage qui vit » : 3 souffles de monstre mis à jour à chaque image,
//    3 pas de monstre par seconde, le cœur et le néon (`update`) à chaque image ;
// 3. les restes : le coût du silence (de 5 à 19 s) après 400 pas de monstre joués dans les deux
//    premières secondes, contre le silence sans rien avoir joué. Un moteur qui ne débranche pas
//    ses sons finis le paie à chaque échantillon ;
// 4. la tension continue : la moyenne du signal de sortie à la fin d'une partition qui a joué
//    les sons saturés (grognement, porte défoncée, retour du courant, réplique à l'interphone).
//    Une saturation qui laisse une moyenne non nulle décale la sortie pour toujours.
// Sortie 1 si la croisière dépasse le budget, si les restes ou la tension continue dépassent
// leur seuil, ou si la console de la page relève une erreur.
import { writeFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { parseArgs } from 'node:util';
import { ROOT, consoleErrors, gameServer } from './chrome.mjs';
import { openSoundPage } from './son.mjs';

const { values } = parseArgs({
  options: {
    budget: { type: 'string' },
    json: { type: 'string' },
    url: { type: 'string' },
  },
});
const budget = values.budget === undefined ? null : Number(values.budget);
if (budget !== null && !(budget > 0)) throw new Error(`--budget : part d'un cœur en pour cent attendue, pas « ${values.budget} »`);

/** Essais par mesure de charge, le plus rapide retenu : la charge de la machine ne fait que ralentir. */
const TRIALS = 3;
/** Durée rendue pour les mesures 1 et 2 (s). */
const LOAD_SECONDS = 12;
/** Pas de monstre joués pour la mesure des restes, et sur combien de secondes. */
const LEFTOVER_STEPS = 400;
const LEFTOVER_SPREAD = 2;
/**
 * Silence chronométré pour les restes, [début, fin] en secondes : les pas les plus longs (réverbération
 * comprise, 2,8 s) sont finis au début.
 */
const LEFTOVER_WINDOW = [5, 19];
/**
 * Les restes échouent au-delà de LEFTOVER_FACTOR fois le silence de référence plus
 * LEFTOVER_MARGIN points d'un cœur. Mesuré : 0,7 % pour le silence ; 27 % pour un moteur qui
 * laissait ses 400 pas branchés. La marge absolue couvre le bruit d'un silence qui coûte presque rien.
 */
const LEFTOVER_FACTOR = 2;
const LEFTOVER_MARGIN = 1;
/** Durée de la partition des sons saturés (s), et la fin où l'on mesure la tension continue (s). */
const DC_SECONDS = 12;
const DC_TAIL = 2;
/**
 * Tension continue tolérée (moyenne du signal, pleine échelle à 1). Le bourdon d'ambiance seul,
 * sans aucun son joué, donne 1e-4 sur ces deux secondes (ses basses ne font pas un nombre
 * entier de périodes, sans doute) ; mesuré avant correction : -0,02 après un seul retour du courant, et
 * -0,005 de plus par réplique à l'interphone.
 */
const DC_LIMIT = 0.001;

/**
 * Dans la page : part d'un cœur (en %) que coûte le rendu de LOAD_SECONDS s, l'auditeur qui marche
 * et tourne à chaque image, puis `perFrame` (mesures 1 et 2).
 */
const LOAD = `
  const seconds = ${LOAD_SECONDS};
  const around = (k, n, radius) => ({ x: Math.cos(k / n * 2 * Math.PI) * radius, y: 1.5, z: Math.sin(k / n * 2 * Math.PI) * radius });
  const scenarios = {
    idle: () => {},
    // Un étage qui vit : trois monstres qui respirent et bougent, un pas toutes les 20 images,
    // le cœur et le néon.
    cruise: (engine, i, state) => {
      state.breaths ??= [0, 1, 2].map(() => engine.createBreath());
      state.breaths.forEach((breath, k) => {
        const p = around(k, 3, 8);
        breath.update({ x: p.x + Math.sin(i * 0.02 + k), y: 1.5, z: p.z + i * 0.01 }, 0.3, 0.05);
      });
      if (i % 20 === 0) engine.monsterStep(around(i, 7, 6), 'step');
      engine.update(1 / 60, { fear: 0.6, hum: 0.5, distant: false });
    },
  };
  const results = {};
  for (const [name, perFrame] of Object.entries(scenarios)) {
    const loads = [];
    for (let trial = 0; trial < ${TRIALS}; trial++) {
      const { engine, ctx, clock } = await sound.engine('/src/audio.js', seconds);
      const state = {};
      const { wall } = await sound.render(ctx, clock, sound.frames(seconds, (i) => {
        const a = i * 0.01;
        engine.setListener({ position: { x: Math.sin(a) * 3, y: 1.7, z: i * 0.02 } }, { x: Math.sin(a * 2), y: 0, z: -Math.cos(a * 2) });
        perFrame(engine, i, state);
      }));
      loads.push(wall / seconds * 100);
    }
    results[name] = Math.min(...loads);
  }
  return results;
`;

/**
 * Dans la page : part d'un cœur (en %) que coûte le silence de LEFTOVER_WINDOW après `steps` pas
 * de monstre, tous lancés avant le rendu, répartis sur ses LEFTOVER_SPREAD premières secondes.
 */
const LEFTOVERS = (steps) => `
  const [from, to] = ${JSON.stringify(LEFTOVER_WINDOW)};
  const loads = [];
  for (let trial = 0; trial < ${TRIALS}; trial++) {
    const { engine, ctx, clock } = await sound.engine('/src/audio.js', to + 1);
    for (let i = 0; i < ${steps}; i++) {
      clock.now = 0.1 + i / ${steps} * ${LEFTOVER_SPREAD};
      engine.monsterStep({ x: Math.cos(i) * 6, y: 1.5, z: Math.sin(i) * 6 }, 'step');
    }
    const marks = [];
    await sound.render(ctx, clock, [from, to].map((time) => [time, () => marks.push(performance.now())]));
    loads.push((marks[1] - marks[0]) / (to - from) / 10);
  }
  return Math.min(...loads);
`;

/** Dans la page : la moyenne du signal (deux canaux) sur les DC_TAIL dernières secondes, après les sons saturés. */
const DC = `
  const { engine, ctx, clock } = await sound.engine('/src/audio.js', ${DC_SECONDS});
  const voice = sound.voice(ctx);
  const P = (x, z) => ({ x, y: 1.5, z });
  const { buffer } = await sound.render(ctx, clock, [
    [0.5, () => engine.growl(P(-2, -3))],
    [2, () => engine.doorBash(P(3, 0))],
    [3, () => engine.powerUp()],
    [4.5, () => engine.playVoice(voice, { intercom: true })],
    [6, () => engine.playVoice(voice, { intercom: true })],
  ]);
  const from = buffer.length - ${DC_TAIL} * buffer.sampleRate;
  let sum = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = from; i < data.length; i++) sum += data[i];
  }
  return sum / ((buffer.length - from) * buffer.numberOfChannels);
`;

const comma = (text) => String(text).replace('.', ',');
const percent = (n) => `${comma(n.toFixed(1))} %`;

const server = await gameServer({ url: values.url, dir: ROOT });
let chrome = null;
/** Ce qui fait échouer la mesure, dit à la fin. */
const failures = [];
try {
  chrome = await openSoundPage(`${server.origin}/style.css`);
  // Le rendu hors temps réel occupe un cœur : sans cœur libre, il attend son tour et la mesure
  // grossit (le minimum des essais n'y peut rien si la machine reste occupée de bout en bout).
  const [load] = loadavg();
  console.log(`Charge moyenne de la machine : ${comma(load.toFixed(1))} (${cpus().length} cœurs).`);
  if (load > cpus().length - 1) console.warn('ATTENTION : aucun cœur libre, chiffres à reprendre au calme.');
  console.log(`Part d'un cœur que le graphe du son demande au fil audio (rendu hors temps réel, le plus rapide de ${TRIALS} essais).\n`);

  const loads = await chrome.run(LOAD);
  console.log(`${percent(loads.idle).padStart(8)}   moteur seul, auditeur en mouvement`);
  const overBudget = budget !== null && loads.cruise > budget;
  if (overBudget) failures.push(`croisière au-delà du budget de ${percent(budget)}`);
  console.log(`${percent(loads.cruise).padStart(8)}   croisière : 3 souffles, 3 pas par seconde, cœur et néon${overBudget ? `   AU-DELÀ DU BUDGET (${percent(budget)})` : ''}`);

  const silence = await chrome.run(LEFTOVERS(0));
  const leftovers = await chrome.run(LEFTOVERS(LEFTOVER_STEPS));
  const leftoverLimit = silence * LEFTOVER_FACTOR + LEFTOVER_MARGIN;
  const tooMuchLeft = leftovers > leftoverLimit;
  if (tooMuchLeft) failures.push('sons finis encore branchés');
  const span = `de ${LEFTOVER_WINDOW[0]} à ${LEFTOVER_WINDOW[1]} s`;
  console.log(`${percent(silence).padStart(8)}   silence ${span}, rien joué avant`);
  console.log(`${percent(leftovers).padStart(8)}   silence ${span}, après ${LEFTOVER_STEPS} pas finis (seuil ${percent(leftoverLimit)})${tooMuchLeft ? '   SONS FINIS ENCORE BRANCHÉS' : ''}`);

  const dc = await chrome.run(DC);
  const dcOff = Math.abs(dc) > DC_LIMIT;
  if (dcOff) failures.push('tension continue derrière les sons saturés');
  console.log(`\nTension continue après les sons saturés : ${comma(dc.toExponential(1))} (seuil ${comma(DC_LIMIT)} en valeur absolue)${dcOff ? '   DÉCALAGE' : ''}`);

  const errors = consoleErrors(chrome);
  for (const { text } of errors) console.error(`console : ${text}`);
  if (errors.length > 0) failures.push('erreur dans la console');
  if (values.json) {
    writeFileSync(values.json, `${JSON.stringify({
      date: new Date().toISOString(), load: loadavg()[0], trials: TRIALS,
      idle: loads.idle, cruise: loads.cruise, silence, leftovers, dc,
    }, null, 2)}\n`);
    console.log(`Résultats écrits dans ${values.json}`);
  }
} finally {
  await chrome?.close();
  await server.close();
}
if (failures.length > 0) {
  console.error(`\nÉchec : ${failures.join(' ; ')}.`);
  process.exit(1);
}
console.log('\nLe graphe du son tient.');
