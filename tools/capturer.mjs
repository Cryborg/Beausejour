// Captures du jeu dans Chrome sans interface, WebGL en logiciel (SwiftShader) : de quoi voir
// un rendu quand l'extension Chrome n'est pas joignable (le navigateur intégré de l'app
// Claude n'a pas WebGL). Les images sont fidèles ; la vitesse, elle, ne vaut rien ici
// (tools/mesurer-rendu.mjs la mesure sur la vraie carte).
//
// usage : node tools/capturer.mjs <dossier> [--graine <n>] [--langue <code>] [--url <adresse>] [--dossier-jeu <dossier>] [vue...]
//   vue : `<nom>=<étage>,<cx>,<cz>,<cap>[,<inclinaison>[,torche][,secours]]`, ou le nom d'une
//   vue de référence de tools/vues.json ; sans vue, toutes les vues de référence (syntaxe
//   détaillée : parseView de tools/chrome.mjs).
//   --graine : Math.random à graine fixe (sinon le vrai hasard : taches, dalles et teintes
//   changent d'un chargement à l'autre).
//   --langue : la langue du jeu (`fr` par défaut, `en` ; LANGUAGES de src/i18n.js), pour voir
//   les enseignes, le post-it et les autres textes dessinés dans le décor.
//   --url : viser un serveur déjà lancé (`./jouer.sh` : http://localhost:8765 ; la variable
//   PORT fait de même). Sinon l'outil sert lui-même le dépôt, ou `--dossier-jeu`.
//
// L'écran titre est masqué ; la partie n'est pas lancée, rien ne bouge, sauf la poussière en
// suspension, mise à jour pour la vue. Une capture <dossier>/<nom>.png par vue.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Chrome, ROOT, captureView, consoleErrors, gameServer, openForViews, viewsFrom } from './chrome.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { graine: { type: 'string' }, langue: { type: 'string', default: 'fr' }, url: { type: 'string' }, 'dossier-jeu': { type: 'string' } },
});
const [outDir, ...viewArgs] = positionals;
if (!outDir) {
  console.error('usage : node tools/capturer.mjs <dossier> [--graine <n>] [--langue <code>] [--url <adresse>] [--dossier-jeu <dossier>] [<nom>=<étage>,<cx>,<cz>,<cap>[,<inclinaison>][,torche][,secours] | <vue de référence>]...');
  process.exit(1);
}
const views = viewsFrom(viewArgs);
mkdirSync(outDir, { recursive: true });

const server = await gameServer({ url: values.url, dir: values['dossier-jeu'] ?? ROOT });
const chrome = await Chrome.launch({ seed: values.graine ?? null });
try {
  await openForViews(chrome, server.origin, values.langue);
  for (const view of views) {
    const out = join(outDir, `${view.name}.png`);
    writeFileSync(out, await captureView(chrome, view));
    console.log(out);
  }
  for (const { text } of consoleErrors(chrome)) console.error(`console : ${text}`);
} finally {
  await chrome.close();
  await server.close();
}
