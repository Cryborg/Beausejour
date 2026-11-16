// Régulateur de résolution (resolution.js, RENDER.resolution de config.js) : il descend d'un
// cran quand la cadence manque et que la résolution y est pour quelque chose, remonte quand la
// carte graphique a de la marge, et ne retente un mouvement raté qu'après un délai qui double.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RENDER } from '../src/config.js';
import { ResolutionRegulator } from '../src/resolution.js';

const { steps, target, retryAfter, ignoreAbove, raise } = RENDER.resolution;

/**
 * Joue `seconds` s de jeu : à chaque image, la machine rend à `fps(step, time)` images par
 * seconde au cran en cours, et la carte y passe `gpu(step)` s (null : pas de mesure).
 * `hitch(time)`, s'il dit vrai, glisse une image de plus de `ignoreAbove` s. Renvoie le
 * régulateur et ses changements de cran, `{ at, step }`, `at` en secondes de jeu.
 */
function simulate(seconds, { fps, gpu = () => null, start = 0, hitch = () => false }) {
  const regulator = new ResolutionRegulator();
  regulator.step = start;
  const moves = [];
  let time = 0;
  while (time < seconds) {
    const slow = hitch(time);
    const dt = slow ? ignoreAbove + 0.05 : 1 / fps(regulator.step, time);
    time += dt;
    if (regulator.update(dt, slow ? null : gpu(regulator.step))) moves.push({ at: time, step: regulator.step });
  }
  return { regulator, moves };
}

/** Temps de la carte par image, proportionnel aux pixels du cran : `full` s à pleine résolution. */
const gpuFor = (full) => (step) => full * steps[step] ** 2;

test('une machine qui tient la cadence visée ne change jamais de cran', () => {
  const { regulator, moves } = simulate(300, { fps: () => target });
  assert.deepEqual(moves, []);
  assert.equal(regulator.scale, steps[0]);
});

test('trop lent à pleine résolution, assez rapide un cran plus bas : il descend d\'un cran et y reste jusqu\'au délai', () => {
  const { moves } = simulate(retryAfter - 5, { fps: (step) => (step === 0 ? 50 : target) });
  assert.equal(moves.length, 1, JSON.stringify(moves));
  assert.equal(moves[0].step, 1);
  assert.ok(moves[0].at < 5, `descendu au bout de ${moves[0].at.toFixed(1)} s seulement`);
});

test('un cran jugé trop lourd est retenté après `retryAfter` s de jeu, puis après le double au second échec', () => {
  const { moves } = simulate(retryAfter * 4, { fps: (step) => (step === 0 ? 50 : target) });
  const ups = moves.filter(({ step }) => step === 0).map(({ at }) => at);
  const downs = moves.filter(({ step }) => step === 1).map(({ at }) => at);
  assert.ok(ups.length >= 2, JSON.stringify(moves));
  // Le délai court depuis le verdict, une fenêtre jetée et une fenêtre jugée après la descente.
  for (const [i, wait] of [retryAfter, retryAfter * 2].entries()) {
    const gap = ups[i] - downs[i];
    assert.ok(gap >= wait && gap < wait + 10, `retenté ${gap.toFixed(1)} s après l'échec n° ${i + 1}, ${wait} s attendues`);
  }
});

test('un cran retenté qui tient la cadence n\'est plus tenu pour trop lourd : son échec suivant ne coûte que le premier délai', () => {
  // Deux passages chargés de dix secondes à pleine résolution (une autre application sur la
  // carte), à 0 s et à 200 s ; entre les deux, le cran 0 tient.
  const loaded = (time) => time < 10 || (time >= 200 && time < 210);
  const { moves } = simulate(200 + retryAfter * 2, { fps: (step, time) => (step === 0 && loaded(time) ? 50 : target) });
  assert.deepEqual(moves.map(({ step }) => step), [1, 0, 1, 0], JSON.stringify(moves));
  const gap = moves[3].at - moves[2].at;
  assert.ok(gap >= retryAfter && gap < retryAfter + 10, `retenté ${gap.toFixed(1)} s après le second échec, ${retryAfter} s attendues`);
});

test('bridé à 30 images par seconde quel que soit le cran : il descend une fois, remonte aussitôt, et ne redescend pas avant le délai', () => {
  const { regulator, moves } = simulate(retryAfter * 1.5, { fps: () => 30 });
  assert.equal(regulator.step, 0);
  assert.deepEqual(moves.map(({ step }) => step), [1, 0, 1, 0]);
  assert.ok(moves[1].at - moves[0].at < 3, 'le verdict tient en une fenêtre jetée et une fenêtre jugée');
  assert.ok(moves[2].at - moves[1].at >= retryAfter, `redescendu au bout de ${(moves[2].at - moves[1].at).toFixed(1)} s`);
});

test('bridé à 50 images par seconde, descendu d\'un cran sur un verdict faussé par une saccade : il apprend le plafond de la machine et revient à pleine résolution', () => {
  // La dernière fenêtre lente avant la descente (de 1 à 2 s) a perdu trois images : un cran
  // plus bas, 50 images par seconde passent pour un gain, et le cran 0 pour trop lourd.
  const { regulator, moves } = simulate(retryAfter * 2, { fps: (step, time) => (time >= 1 && time < 2 ? 47 : 50) });
  assert.equal(moves[0].step, 1, 'le verdict faussé le laisse au cran 1');
  // La descente suivante ne rapporte rien : 50 images par seconde sont le plafond, qu'il tient
  // au cran 1, donc il remonte dès que le cran 0 peut être retenté.
  assert.equal(regulator.step, 0, JSON.stringify(moves));
  assert.ok(Math.abs(regulator.ceiling?.fps - 50) < 0.01, `plafond appris : ${regulator.ceiling?.fps}`);
});

test('il ne remonte que si la carte graphique tiendrait les pixels du cran du dessus (`raise.headroom`)', () => {
  // 16 ms à pleine résolution : 0,7 → 0,85 tient dans la marge, 0,85 → 1 non.
  const tight = simulate(retryAfter * 3, { fps: () => target, gpu: gpuFor(0.016), start: 2 });
  assert.equal(tight.regulator.step, 1, JSON.stringify(tight.moves));
  assert.ok(0.016 > raise.headroom / target, 'le scénario doit dépasser la marge à pleine résolution');
  // 10 ms à pleine résolution : il remonte jusqu'en haut.
  const ample = simulate(retryAfter, { fps: () => target, gpu: gpuFor(0.01), start: 2 });
  assert.deepEqual(ample.moves.map(({ step }) => step), [1, 0]);
  // Sans mesure de la carte, la cadence seule décide.
  const blind = simulate(retryAfter, { fps: () => target, start: 2 });
  assert.equal(blind.regulator.step, 0);
});

test('une image de plus de `ignoreAbove` s ne compte pas dans la cadence', () => {
  // Une saccade de 0,3 s par seconde : comptée, la cadence tomberait sous 47 images par seconde.
  const { moves } = simulate(60, { fps: () => target, hitch: (time) => time % 1 < 1 / target });
  assert.deepEqual(moves, []);
});

test('`idle` recommence la fenêtre en cours mais n\'oublie pas les échecs', () => {
  const { regulator, moves } = simulate(10, { fps: () => 30 });
  assert.deepEqual(moves.map(({ step }) => step), [1, 0]);
  for (let i = 0; i < 10000; i++) regulator.idle();
  // Reprise, toujours bridé : la descente inutile n'est pas retentée avant le délai.
  let time = 0;
  while (time < retryAfter - 15) {
    time += 1 / 30;
    assert.equal(regulator.update(1 / 30), false, `cran changé ${time.toFixed(1)} s après la reprise`);
  }
  // Une fenêtre coupée par `idle` repart de zéro : des bouts de moins d'une fenêtre, séparés
  // par des pauses, ne font jamais une fenêtre lente.
  const fresh = new ResolutionRegulator();
  for (let round = 0; round < 10; round++) {
    for (let i = 0; i < 29; i++) fresh.update(1 / 30);
    fresh.idle();
  }
  assert.equal(fresh.step, 0);
});
