// Mesure le temps d'image du jeu sur la vraie carte graphique, vue par vue, par la méthode de
// docs/graphismes.md (section 8, « Comment mesurer ») : boucle du jeu arrêtée, rendus à la
// suite, lecture d'un pixel pour forcer la carte à finir.
//
// usage : node tools/mesurer-rendu.mjs [--nvidia] [--taille <L>x<H>] [--densite <n>] [--cran <n>]
//           [--rendus <n>] [--ombres] [--budget <ms>] [--json <fichier>] [--url <adresse>] [vue...]
//   vue : comme pour capturer.mjs ; sans vue, toutes les vues de référence (tools/vues.json).
//   --nvidia : la carte NVIDIA au lieu de la carte que donne le système (la puce intégrée, celle
//   d'un joueur sur ce genre de portable, et la cible du jeu).
//   --taille : la fenêtre, en pixels CSS (1920x1080 par défaut) ; --densite : pixels de l'écran
//   par pixel CSS (1 par défaut). Le jeu en déduit la taille du canvas (resolution.js).
//   --cran : cran du régulateur de résolution (0 par défaut : pleine résolution permise).
//   --rendus : rendus par série (30 par défaut) ; trois séries par vue, la médiane retenue.
//   --ombres : refaire toutes les ombres des lampes à chaque rendu (sinon, comme en jeu, une
//   vue immobile ne les refait pas).
//   --budget : sortie 1 si une vue dépasse ce temps d'image (ms).
//   --json : écrit les résultats dans ce fichier, pour comparer deux exécutions.
//
// Chrome tourne sans interface, sur la carte graphique (ANGLE sur OpenGL ES). S'il n'obtient
// qu'un rendu logiciel, l'outil le dit et sort en erreur : une telle mesure ne vaut rien.
import { writeFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { parseArgs } from 'node:util';
import { Chrome, ROOT, SHOW_VIEW, SOFTWARE_RENDERER, consoleErrors, gameServer, viewsFrom, WAIT_FOR_GAME } from './chrome.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    nvidia: { type: 'boolean', default: false },
    taille: { type: 'string', default: '1920x1080' },
    densite: { type: 'string', default: '1' },
    cran: { type: 'string', default: '0' },
    rendus: { type: 'string', default: '30' },
    ombres: { type: 'boolean', default: false },
    budget: { type: 'string' },
    json: { type: 'string' },
    url: { type: 'string' },
  },
});
const number = (name, value, check = (n) => n >= 0) => {
  const n = Number(value);
  if (!Number.isFinite(n) || !check(n)) throw new Error(`--${name} : valeur impossible « ${value} »`);
  return n;
};
const size = /^(\d+)x(\d+)$/.exec(values.taille);
if (!size) throw new Error(`--taille : attendu <largeur>x<hauteur>, pas « ${values.taille} »`);
const [width, height] = [Number(size[1]), Number(size[2])];
const scale = number('densite', values.densite, (n) => n > 0);
const step = number('cran', values.cran, Number.isInteger);
const frames = number('rendus', values.rendus, (n) => Number.isInteger(n) && n > 0);
const budget = values.budget === undefined ? null : number('budget', values.budget, (n) => n > 0);
const views = viewsFrom(positionals);

/**
 * Dans la page : arrête la boucle du jeu, règle le cran du régulateur (le jeu redimensionne à
 * l'événement `resize`) et dit sur quoi on mesure.
 */
const SETUP = `
  ${WAIT_FOR_GAME}
  const { RENDER } = await import('/src/config.js');
  if (${step} >= RENDER.resolution.steps.length) throw new Error('cran ${step} : le régulateur en a ' + RENDER.resolution.steps.length);
  document.getElementById('screen-title').style.display = 'none';
  document.getElementById('fade').style.display = 'none';
  hotel.renderer.setAnimationLoop(null);
  hotel.regulator.step = ${step};
  window.dispatchEvent(new Event('resize'));
  const gl = hotel.renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    canvas: [hotel.renderer.domElement.width, hotel.renderer.domElement.height],
    step: hotel.regulator.step,
    scale: hotel.regulator.scale,
    occlusion: [hotel.post.occlusion.width, hotel.post.occlusion.height],
  };
`;

/**
 * Dans la page, la vue déjà montrée : le rendu d'une image comme le fait Game.#frame pour la
 * vue du joueur (pièces visibles, lampes de l'étage, ombre de la torche, post-traitement), en séries de `frames`
 * rendus terminées par la lecture d'un pixel. Le temps du JavaScript est celui des appels, la
 * carte encore au travail ; celui de l'image attend qu'elle ait fini. Puis chaque poste du
 * post-traitement à part, par les passes de PostProcess, dans l'ordre de PostProcess.render.
 */
const MEASURE = `
  const [{ cullRooms }, { illuminate }, { RENDER }] = await Promise.all([
    import('/src/world.js'), import('/src/lighting.js'), import('/src/config.js'),
  ]);
  const { renderer, post, scene, camera, floor } = hotel;
  const gl = renderer.getContext();
  const pixel = new Uint8Array(4);
  const finish = () => {
    renderer.setRenderTarget(null);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  };
  const motion = { movers: [], all: true };
  const frame = () => {
    cullRooms(floor, camera.position);
    illuminate(floor, camera.position, motion);
    // Comme Game.#showOnly : allumée, la torche refait son ombre à chaque rendu.
    hotel.player.requestFlashlightShadow();
    post.render(camera);
  };
  // Préchauffage : ombres calculées une fois, programmes et cibles prêts.
  frame();
  motion.all = ${values.ombres};
  for (let i = 0; i < 10; i++) frame();
  finish();
  const median = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];
  const series = (fn) => {
    const total = [];
    const js = [];
    for (let round = 0; round < 3; round++) {
      finish();
      const start = performance.now();
      for (let i = 0; i < ${frames}; i++) fn();
      const issued = performance.now();
      finish();
      const end = performance.now();
      total.push((end - start) / ${frames});
      js.push((issued - start) / ${frames});
    }
    return { total: median(total), js: median(js) };
  };
  const counted = (fn) => {
    renderer.info.autoReset = false;
    renderer.info.reset();
    fn();
    const { calls, triangles } = renderer.info.render;
    renderer.info.autoReset = true;
    return { calls, triangles };
  };
  const whole = series(frame);
  const sceneOnly = () => {
    hotel.player.requestFlashlightShadow();
    renderer.shadowMap.needsUpdate = true;
    renderer.setRenderTarget(post.sceneTarget);
    renderer.render(scene, camera);
  };
  const passes = { scène: series(sceneOnly).total };
  const occlusion = RENDER.occlusion.intensity > 0;
  const bloom = RENDER.bloom.strength > 0;
  if (occlusion) {
    post.occlusion.camera = camera;
    passes.occlusion = series(() => post.occlusion.render(renderer, post.workTarget, post.sceneTarget)).total;
  }
  if (bloom) passes.bloom = series(() => post.bloom.render(renderer, null, post.workTarget)).total;
  const shown = occlusion || bloom ? post.workTarget : post.sceneTarget;
  passes.sortie = series(() => post.output.render(renderer, null, shown)).total;
  return {
    frameMs: whole.total,
    jsMs: whole.js,
    frame: counted(frame),
    scene: counted(sceneOnly),
    passes,
    // Sans occlusion, PostProcess copie la scène avant le bloom : cette copie n'a pas de passe à mesurer.
    missing: !occlusion && bloom ? 'copie de la scène avant le bloom' : null,
  };
`;

/** Charge moyenne (sur une minute) au-delà de laquelle la machine ne mesure pas au calme. */
const BUSY_LOAD = 2;
const ms = (n) => n.toFixed(1).replace('.', ',');
const thousands = (n) => n.toLocaleString('fr-FR');

const server = await gameServer({ url: values.url, dir: ROOT });
const chrome = await Chrome.launch({ width, height, scale, graphics: values.nvidia ? 'nvidia' : 'hardware' });
let failed = false;
try {
  await chrome.navigate(`${server.origin}/?debug`);
  const setup = await chrome.run(SETUP);
  console.log(`Carte graphique : ${setup.renderer}`);
  if (SOFTWARE_RENDERER.test(setup.renderer)) {
    console.error('Rendu LOGICIEL : Chrome n\'a pas obtenu la carte graphique. Aucune mesure ne vaut sur ce rendu, rien n\'est mesuré.');
    process.exitCode = 1;
  } else {
    console.log(`Fenêtre ${width} × ${height} (densité ${scale}), canvas ${setup.canvas.join(' × ')}, cran ${setup.step} du régulateur (×${setup.scale}), occlusion en ${setup.occlusion.join(' × ')}`);
    console.log(`${frames} rendus par série, médiane de trois séries${values.ombres ? ', toutes les ombres refaites à chaque rendu' : ''}.`);
    // La carte se partage avec tout ce qui dessine (un onglet de Chrome qui fait tourner le
    // jeu, une autre fenêtre 3D) : rien ne le dit ici, mais une machine occupée se voit.
    const [load] = loadavg();
    console.log(`Charge moyenne de la machine : ${load.toFixed(1).replace('.', ',')} (${cpus().length} cœurs).`);
    if (load > BUSY_LOAD) console.warn(`ATTENTION : la machine fait autre chose (charge au-dessus de ${BUSY_LOAD}) : chiffres à reprendre au calme, sans autre onglet ni calcul en cours.`);
    console.log('');
    console.log('vue          image (ms)   JS (ms)   appels   triangles   détail (ms)');
    const results = [];
    for (const view of views) {
      await chrome.run(SHOW_VIEW(view));
      const result = await chrome.run(MEASURE);
      results.push({ view: view.name, ...result });
      const over = budget !== null && result.frameMs > budget;
      failed ||= over;
      const detail = Object.entries(result.passes).map(([pass, t]) => `${pass} ${ms(t)}`).join(' · ');
      console.log(`${view.name.padEnd(12)} ${ms(result.frameMs).padStart(10)}   ${ms(result.jsMs).padStart(7)}   ${String(result.frame.calls).padStart(6)}   ${thousands(result.scene.triangles).padStart(9)}   ${detail}${result.missing ? ` (non mesuré : ${result.missing})` : ''}${over ? '   AU-DELÀ DU BUDGET' : ''}`);
    }
    console.log('\nappels : appels de rendu de toute l\'image ; triangles : ceux de la passe de scène.');
    if (values.json) {
      writeFileSync(values.json, `${JSON.stringify({
        date: new Date().toISOString(), renderer: setup.renderer, window: { width, height, scale },
        canvas: setup.canvas, step: setup.step, frames, shadows: values.ombres, load: loadavg()[0], results,
      }, null, 2)}\n`);
      console.log(`Résultats écrits dans ${values.json}`);
    }
    for (const { text } of consoleErrors(chrome)) {
      console.error(`console : ${text}`);
      failed = true;
    }
    if (failed) {
      console.error(budget !== null ? `Au moins une vue dépasse le budget de ${ms(budget)} ms, ou la console a relevé une erreur.` : 'La console a relevé une erreur.');
      process.exitCode = 1;
    }
  }
} finally {
  await chrome.close();
  await server.close();
}
