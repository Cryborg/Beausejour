// Socle des outils du son (mesurer-son.mjs, comparer-son.mjs) : le moteur de son du jeu
// (`AudioEngine` de src/audio.js, qui n'importe que config.js) branché sur un
// OfflineAudioContext, qui rend la partition hors temps réel, le plus vite possible. Aucune carte
// graphique n'est requise, et le jeu lui-même ne se charge pas : la page ouverte est un fichier
// quelconque du dépôt servi, où l'on importe audio.js.
import { Chrome, SEEDED_RANDOM } from './chrome.mjs';

/** Fréquence d'échantillonnage des rendus (celle d'une carte son courante). */
export const RATE = 48000;
/** Images par seconde : la partition bouge l'auditeur et met à jour les souffles à ce rythme, comme le jeu. */
export const FPS = 60;
/** Graine de Math.random, réinstallée avant chaque moteur : deux rendus tirent le même hasard. */
const SEED = 12345;

/**
 * Installe `window.sound` dans la page :
 * - `engine(module, seconds, occlusion)` : un AudioEngine importé de `module`, démarré sur un
 *   OfflineAudioContext stéréo de `seconds` s (on remplace `window.AudioContext` le temps du
 *   `start`), hasard à graine fixe. Son horloge (`now`) est `clock.now`, que `render` avance ;
 *   `occlusion(pos)` donne le nombre de murs entre l'auditeur et un point. Renvoie
 *   `{ engine, ctx, clock }` ;
 * - `render(ctx, clock, at)` : rend le contexte en exécutant chaque `[instant, action]` de `at`,
 *   rendu suspendu à cet instant, l'horloge du moteur posée dessus. Renvoie
 *   `{ buffer, wall }` (`wall` : secondes réelles du rendu). Une action qui lève fait échouer
 *   le rendu, sans le bloquer ;
 * - `frames(seconds, fn)` : de quoi appeler `fn(i, now)` à chaque image, pour `render` ;
 * - `voice(ctx)` : une réplique de synthèse de 1,2 s (une sinusoïde enveloppée, à mi-échelle),
 *   pour `playVoice` sans fichier MP3.
 */
const INSTALL = `
  const RATE = ${RATE};
  const FPS = ${FPS};
  window.sound = {
    async engine(module, seconds, occlusion = () => 0) {
      ${SEEDED_RANDOM(SEED)}
      const { AudioEngine } = await import(module);
      const Real = window.AudioContext;
      let ctx = null;
      window.AudioContext = function () {
        ctx = new OfflineAudioContext(2, Math.round(RATE * seconds), RATE);
        return ctx;
      };
      const engine = new AudioEngine();
      let started;
      try {
        started = engine.start();
      } finally {
        window.AudioContext = Real;
      }
      // start() finit par ctx.resume(), qu'un contexte hors temps réel refuse tant que son rendu
      // n'a pas commencé : ce refus-là seulement est attendu.
      await Promise.resolve(started).catch((error) => {
        if (error?.name !== 'InvalidStateError') throw error;
      });
      if (!ctx) throw new Error(module + ' : le moteur n\\'a pas créé de contexte audio');
      const clock = { now: 0 };
      Object.defineProperty(engine, 'now', { get: () => clock.now, configurable: true });
      engine.occlusion = occlusion;
      return { engine, ctx, clock };
    },
    async render(ctx, clock, at = []) {
      let failure = null;
      for (const [time, action] of at) {
        ctx.suspend(time).then(() => {
          clock.now = ctx.currentTime;
          try {
            action(clock.now);
          } catch (error) {
            failure ??= error;
          }
          ctx.resume();
        }, (error) => { failure ??= error; });
      }
      const start = performance.now();
      const buffer = await ctx.startRendering();
      const wall = (performance.now() - start) / 1000;
      if (failure) throw failure;
      return { buffer, wall };
    },
    frames(seconds, fn) {
      return Array.from({ length: Math.round(seconds * FPS) - 1 }, (_, k) => [(k + 1) / FPS, (now) => fn(k + 1, now)]);
    },
    voice(ctx) {
      const buffer = ctx.createBuffer(1, RATE * 1.2, RATE);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.sin(i * 0.05) * Math.sin(i / data.length * Math.PI) * 0.5;
      return buffer;
    },
  };
`;

/**
 * Un Chrome sans interface, en rendu logiciel (le son n'en demande pas plus), ouvert sur `page`
 * (un fichier servi, `style.css` du dépôt par exemple), `window.sound` installé.
 */
export async function openSoundPage(page) {
  const chrome = await Chrome.launch({ graphics: 'software' });
  try {
    await chrome.navigate(page);
    await chrome.run(INSTALL);
  } catch (error) {
    await chrome.close();
    throw error;
  }
  return chrome;
}
