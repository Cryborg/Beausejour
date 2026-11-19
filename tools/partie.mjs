// Ce que partagent les outils qui mesurent le jeu en pleine partie, sur la carte graphique
// (mesurer-partie.mjs, chiffrer-rendu.mjs) : la partie lancée, monstres inoffensifs, le cran du
// régulateur figé, l'arrivée sur un étage, les statistiques. À part de chrome.mjs, qui sert
// aussi les outils qui ne lancent jamais la partie (captures, vues immobiles, son).
//
// Le son tourne, réel ; il ne sort sur aucun haut-parleur (`--mute-audio` du socle).
import { GAME_RENDERER, START_GAME, WAIT_FOR_GAME, gamePage } from './chrome.mjs';

/**
 * Dans la page, `RENDER` importé : fige le cran `step` du régulateur. Le régulateur garde ses
 * règles et peut encore changer de rang (`regulator.step`), mais tous les rangs de `steps`
 * (le tableau même que lit resolution.js) valent alors la fraction de ce cran : la résolution
 * ne bouge plus. Le jeu redimensionne à l'événement `resize`.
 */
const PIN_STEP = (step) => `
  const steps = RENDER.resolution.steps;
  if (!(${step} < steps.length)) throw new Error('cran ${step} : le régulateur en a ' + steps.length + ' (0 à ' + (steps.length - 1) + ')');
  steps.fill(steps[${step}]);
  hotel.regulator.step = ${step};
  window.dispatchEvent(new Event('resize'));
`;

/**
 * Ouvre le jeu servi à `origin` et lance la partie par l'écran titre. Les monstres vivent,
 * entendent et accourent, mais n'attrapent personne (`MONSTER.catchDistance` à -1, comme le
 * robot). `step` : cran du régulateur à figer (voir PIN_STEP), null pour le laisser choisir.
 * Renvoie la carte, la taille du canvas, la cadence visée (`RENDER.resolution.target`, null
 * pour une révision qui n'en a pas) et les fractions des crans, telles qu'avant d'en figer un.
 */
export async function startLiveGame(chrome, origin, { step = null } = {}) {
  // La page garde le focus : une perte de focus mettrait le jeu en pause (game.js).
  await chrome.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await chrome.navigate(gamePage(origin));
  return chrome.run(`
    ${WAIT_FOR_GAME}
    const { MONSTER, RENDER } = await import('/src/config.js');
    MONSTER.catchDistance = -1;
    ${START_GAME}
    const fractions = [...RENDER.resolution.steps];
    ${step === null ? '' : PIN_STEP(step)}
    return {
      renderer: ${GAME_RENDERER},
      canvas: [hotel.renderer.domElement.width, hotel.renderer.domElement.height],
      target: RENDER.resolution.target ?? null,
      steps: fractions,
    };
  `);
}

/**
 * Dans la page : pose le joueur sur l'étage de rang `rank`, en `place` (`{ x, z, yaw }`, le
 * point d'arrivée de l'étage par défaut). Le jeu n'a pas d'autre moyen public de changer
 * d'étage que la reprise après une mort : on fait de ce point le dernier point de passage, on
 * déclare le joueur mort et on le fait reprendre (`respawn`), ce qui remet aussi les monstres
 * de l'étage à leur poste. Ni écran de mort ni fondu au noir : l'état ne passe à `dead` que le
 * temps de l'appel.
 */
export const GO_TO_FLOOR = (rank, place = null) => `
  const floor = hotel.floors[${rank}];
  if (!floor) throw new Error('pas d\\'étage de rang ${rank}');
  const { x, z, yaw } = ${place === null ? 'floor.spawn' : JSON.stringify(place)};
  hotel.checkpoint = { floor: ${rank}, x, z, yaw };
  hotel.state = 'dead';
  hotel.respawn();
`;

/**
 * Dans la page : le courant (`powered` : rétabli, sinon le secours, qu'on ne peut pas
 * retrouver une fois le courant revenu) et la lampe torche, prise si besoin.
 */
export const SET_LIGHTS = ({ powered, torch }) => `
  if (${powered} && !hotel.powered) hotel.restorePower();
  if (!${powered} && hotel.powered) throw new Error('le courant est déjà rétabli : le secours ne revient pas');
  const { ITEMS } = await import('/src/inventory.js');
  if (!hotel.inventory.has(ITEMS.flashlight.id)) hotel.inventory.add(ITEMS.flashlight);
  hotel.player.setFlashlight(${torch});
`;

/** Valeur au rang `q` (0 à 1) d'une liste triée. */
const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];

/** Moyenne, médiane, p95, p99 et pire d'une liste de nombres (NaN pour une liste vide). */
export function summarize(list) {
  const sorted = list.filter(Number.isFinite).toSorted((a, b) => a - b);
  if (sorted.length === 0) return { n: 0, mean: NaN, p50: NaN, p95: NaN, p99: NaN, max: NaN };
  return {
    n: sorted.length,
    mean: sorted.reduce((a, b) => a + b, 0) / sorted.length,
    p50: quantile(sorted, 0.5),
    p95: quantile(sorted, 0.95),
    p99: quantile(sorted, 0.99),
    max: sorted.at(-1),
  };
}
