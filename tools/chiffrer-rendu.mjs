// Ce que coûte chaque poste du rendu dans la vraie boucle du jeu, composition de la page
// comprise : la partie lancée, le joueur immobile à une vue de référence, les monstres figés à
// leur poste, le cran du régulateur figé, la cadence sans plafond. Pour chaque poste, on
// l'enlève puis le remet plusieurs fois de suite et l'on compare les médianes du temps d'une
// image (1000 / cadence) : la dérive d'une machine partagée s'annule. Avant d'alléger un poste,
// pour savoir lequel.
//
// usage : node tools/chiffrer-rendu.mjs [--vue <vue>] [--tours <n>] [--cran <n>]
//           [--taille <L>x<H>] [--densite <n>] [--nvidia] [--url <adresse>]
//           [--dossier-jeu <dossier>] [poste...]
//   poste : parmi ceux de POSTS (tous par défaut).
//   --vue : une vue de référence de tools/vues.json, ou une vue écrite comme pour capturer.mjs
//   (couloir par défaut) : le joueur s'y tient, au cap et à l'inclinaison de la vue, avec le
//   courant et la torche qu'elle demande.
//   --tours : alternances « sans » puis « avec » par poste (6 par défaut).
//   --cran : cran du régulateur, figé (0 par défaut) ; les postes de résolution descendent d'un
//   ou deux crans à partir de lui.
//   --taille, --densite, --nvidia, --url, --dossier-jeu : comme pour mesurer-partie.mjs.
//
// Lecture, par poste : le temps d'une image avec et sans (médianes), le coût (médiane des
// écarts d'un tour à l'autre) et la dispersion de ces écarts (le plus grand moins le plus
// petit). Une dispersion plus grande que le coût : le chiffre ne vaut rien (« non concluant »).
// Mesure seulement : sortie 1 sur rendu logiciel ou erreur de console.
import { parseArgs } from 'node:util';
import {
  Chrome, ROOT, SOFTWARE_REFUSAL, SOFTWARE_RENDERER, consoleErrors, decimal, gameServer, optionNumber, parseSize, parseView, reportLoad,
} from './chrome.mjs';
import { GO_TO_FLOOR, SET_LIGHTS, startLiveGame, summarize } from './partie.mjs';

/**
 * Les postes : `off` l'enlève, `on` le remet, code exécuté dans la page (`RENDER` de
 * config.js et `probe`, dont `probe.original` : les réglages du jeu au départ).
 */
const POSTS = {
  occlusion: { off: 'RENDER.occlusion.intensity = 0;', on: 'RENDER.occlusion.intensity = probe.original.occlusion;' },
  bloom: { off: 'RENDER.bloom.strength = 0;', on: 'RENDER.bloom.strength = probe.original.bloom;' },
  poussiere: { off: 'hotel.dust.visible = false;', on: 'hotel.dust.visible = true;' },
  torche: { off: 'hotel.player.setFlashlight(false);', on: 'hotel.player.setFlashlight(true);' },
  // Les échantillons de la cible de la scène (RENDER.samples) : elle se recrée au rendu suivant.
  anticrenelage: { off: 'probe.samples(0);', on: 'probe.samples(probe.original.samples);' },
  'anticrenelage-contre-2': { off: 'probe.samples(2);', on: 'probe.samples(probe.original.samples);' },
  'un-cran': { off: 'probe.lower(1);', on: 'probe.lower(0);' },
  'deux-crans': { off: 'probe.lower(2);', on: 'probe.lower(0);' },
  reflets: { off: 'hotel.scene.environmentIntensity = 0;', on: 'hotel.scene.environmentIntensity = probe.original.reflections;' },
  monstres: {
    off: 'for (const view of hotel.floor.monsterViews) view.body.root.visible = false;',
    on: 'for (const view of hotel.floor.monsterViews) view.body.root.visible = true;',
  },
  // Dessinés par la page au-dessus du canvas : le navigateur les compose à chaque image.
  interface: {
    off: 'probe.vignette.style.display = "none"; probe.hud.style.display = "none";',
    on: 'probe.vignette.style.display = ""; probe.hud.style.display = "";',
  },
  // La peur fait varier le vignettage (une variable CSS) à chaque image, au lieu d'une valeur stable.
  'peur-animee': { off: 'probe.animateFear = false;', on: 'probe.animateFear = true;' },
};

/** Fenêtre de comptage d'une mesure (ms), et le temps laissé au changement avant elle (ms). */
const MEASURE_MS = 1100;
const SETTLE_MS = 350;
/** Attente après la mise en place de la vue (ms) : fondu, ombres, régulateur figé. */
const START_MS = 2500;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    vue: { type: 'string', default: 'couloir' },
    tours: { type: 'string', default: '6' },
    cran: { type: 'string', default: '0' },
    taille: { type: 'string', default: '1920x1080' },
    densite: { type: 'string', default: '1' },
    nvidia: { type: 'boolean', default: false },
    url: { type: 'string' },
    'dossier-jeu': { type: 'string' },
  },
});
const [width, height] = parseSize(values.taille);
const scale = optionNumber('densite', values.densite, (n) => n > 0);
const rounds = optionNumber('tours', values.tours, (n) => Number.isInteger(n) && n > 0);
const step = optionNumber('cran', values.cran, (n) => Number.isInteger(n) && n >= 0);
const view = parseView(values.vue);
const wanted = positionals.length ? positionals : Object.keys(POSTS);
for (const name of wanted) if (!POSTS[name]) throw new Error(`poste inconnu « ${name} » (${Object.keys(POSTS).join(', ')})`);

/**
 * Dans la page, la partie lancée : le joueur à la vue, les monstres figés, de quoi basculer les
 * postes et compter les images.
 */
const SETUP = `
  const { RENDER } = await import('/src/config.js');
  window.RENDER = RENDER;
  ${SET_LIGHTS({ powered: !view.backup, torch: view.torch })}
  ${GO_TO_FLOOR(view.floor, { x: view.cx * 2 + 1, z: view.cz * 2 + 1, yaw: view.yaw * Math.PI / 180 })}
  hotel.player.pitch = ${view.pitch} * Math.PI / 180;
  hotel.player.syncCamera();
  // La scène reste la même d'une mesure à l'autre : les monstres ne bougent plus de leur poste.
  for (const f of hotel.floors) for (const monster of f.monsters) monster.update = () => {};
  const probe = window.probe = {
    original: { occlusion: RENDER.occlusion.intensity, bloom: RENDER.bloom.strength, samples: RENDER.samples, reflections: hotel.scene.environmentIntensity },
    vignette: document.querySelector('.vignette'),
    hud: document.getElementById('hud'),
    animateFear: false,
    frames: 0,
  };
  const setFear = hotel.hud.setFear.bind(hotel.hud);
  let tick = 0;
  hotel.hud.setFear = (fear) => setFear(probe.animateFear ? 0.5 + 0.45 * Math.sin(tick++ / 20) : fear);
  probe.samples = (n) => { hotel.post.sceneTarget.samples = n; hotel.post.sceneTarget.dispose(); };
  for (const name of ['update', 'idle']) {
    const original = hotel.regulator[name].bind(hotel.regulator);
    hotel.regulator[name] = (...args) => { probe.frames++; return original(...args); };
  }
  /** Images par seconde tenues pendant \`ms\` ms, après \`settle\` ms laissées au changement. */
  probe.measure = async (ms, settle) => {
    await new Promise((r) => setTimeout(r, settle));
    const from = probe.frames;
    const start = performance.now();
    await new Promise((r) => setTimeout(r, ms));
    return (probe.frames - from) / ((performance.now() - start) / 1000);
  };
  await new Promise((r) => setTimeout(r, ${START_MS}));
  return { state: hotel.state, fps: await probe.measure(1500, 0) };
`;

/** Dans la page : `probe.lower(n)` rend `n` crans sous le cran figé (`steps` : les fractions des crans). */
const LOWER = (steps) => `
  probe.lower = (n) => {
    const scale = ${JSON.stringify(steps)}[${step} + n];
    if (scale === undefined) throw new Error('pas de cran ' + (${step} + n) + ' : le régulateur en a ${steps.length}');
    RENDER.resolution.steps.fill(scale);
    window.dispatchEvent(new Event('resize'));
  };
`;

const failures = [];
const server = await gameServer({ url: values.url, dir: values['dossier-jeu'] ?? ROOT });
const chrome = await Chrome.launch({ width, height, scale, graphics: values.nvidia ? 'nvidia' : 'hardware', flags: ['--disable-frame-rate-limit', '--disable-gpu-vsync'] });
try {
  const game = await startLiveGame(chrome, server.origin, { step });
  console.log(`Carte graphique : ${game.renderer}`);
  if (SOFTWARE_RENDERER.test(game.renderer)) {
    failures.push(SOFTWARE_REFUSAL);
  } else {
    const start = await chrome.run(SETUP);
    await chrome.run(LOWER(game.steps));
    if (start.state !== 'play') throw new Error(`la partie n'est plus en cours (état ${start.state})`);
    const canvas = await chrome.run('return [hotel.renderer.domElement.width, hotel.renderer.domElement.height];');
    console.log(`Fenêtre ${width} × ${height} (densité ${scale}), canvas ${canvas.join(' × ')}, cran ${step} figé, vue ${view.name}, cadence sans plafond.`);
    reportLoad();
    console.log(`Cadence de départ : ${decimal(start.fps)} images/s (${decimal(1000 / start.fps, 2)} ms par image). ${rounds} tours par poste.\n`);
    console.log('poste                       avec (ms)   sans (ms)   coût (ms)   dispersion');
    for (const name of wanted) {
      const { on, off } = POSTS[name];
      const withIt = [];
      const without = [];
      for (let round = 0; round < rounds; round++) {
        await chrome.run(off);
        without.push(1000 / await chrome.run(`return await probe.measure(${MEASURE_MS}, ${SETTLE_MS});`));
        await chrome.run(on);
        withIt.push(1000 / await chrome.run(`return await probe.measure(${MEASURE_MS}, ${SETTLE_MS});`));
      }
      // La torche suit la vue, quel que soit le dernier état du poste.
      await chrome.run(`hotel.player.setFlashlight(${view.torch});`);
      const state = await chrome.run('return hotel.state;');
      if (state !== 'play') throw new Error(`la partie a quitté l'état play (état ${state}) pendant le poste ${name}`);
      const deltas = withIt.map((ms, i) => ms - without[i]);
      const cost = summarize(deltas).p50;
      const spread = Math.max(...deltas) - Math.min(...deltas);
      const verdict = spread > Math.abs(cost) ? '   non concluant' : '';
      const cells = [summarize(withIt).p50, summarize(without).p50, cost, spread].map((n) => decimal(n, 2).padStart(9)).join('   ');
      console.log(`${name.padEnd(26)}  ${cells}${verdict}`);
    }
  }
  for (const { text } of consoleErrors(chrome)) failures.push(`console : ${text}`);
} finally {
  await chrome.close();
  await server.close();
}
if (failures.length > 0) {
  console.error(`\nÉchec :\n${failures.map((f) => `- ${f}`).join('\n')}`);
  process.exit(1);
}
console.log('\ncoût : temps d\'une image avec le poste moins sans lui (médiane des tours) ; dispersion : l\'écart entre le tour le plus cher et le moins cher.');
