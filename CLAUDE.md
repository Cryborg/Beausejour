# Hôtel Beauséjour

Jeu d'horreur en 3D, jouable dans le navigateur avec three.js, né du moteur de Crunch.
Le pitch, la boucle de jeu, le lancement et le rôle de chaque fichier sont dans `README.md` :
le lire d'abord. Ce fichier-ci donne les règles et les invariants à respecter en le modifiant,
en forme courte ; le détail est dans les fichiers cités, à lire avant de toucher leur sujet.

## Où est le détail

- Avant de toucher aux sources de données, à `game.js` / `story.js`, au monstre et à sa vue,
  à la mort, à la sauvegarde, à l'inventaire, à la lampe, aux états de `Game`, aux entrées ou
  aux langues : lis `docs/regles/architecture.md`.
- Avant de toucher au monde des monstres, aux portes, aux bruits, à un lit, un siège ou un
  comptoir : lis `docs/regles/invariants.md` (texte intégral des invariants ci-dessous).
- Avant de toucher une carte, un aménagement, un meuble, un accessoire, l'escalier,
  l'ascenseur, une porte, ou d'ajouter un modèle 3D : lis `docs/regles/cartes-et-meubles.md`.
- Avant toute modification du rendu : lis le § 9 de `docs/graphismes.md` (règles et pièges) ;
  le reste du document donne la méthode, `docs/partir-de-cette-base.md` le bilan du chantier.
- Avant de toucher au moteur de son : lis `docs/son.md` (§ 2, les normes).
- Avant de toucher aux répliques ou aux voix : lis « Les règles du projet » de `docs/voix.md`.
- Pour lancer un outil, lire sa sortie ou déboguer dans le navigateur (`?debug`,
  `window.hotel`) : `docs/outils.md`.

## Langue et ton

- Le jeu se traduit ; le français est la langue de référence, l'anglais la deuxième. En
  français, on tutoie le joueur ; dans toutes les langues, M. Sorel, le gérant, est sarcastique
  et familier, Nina, la gouvernante, a peur. Le nom « Hôtel Beauséjour » ne se traduit pas.
- Aucun texte affiché n'est écrit dans le code ni dans la page : `t(clé)` d'`src/i18n.js`
  (la page : `data-i18n`), textes dans `src/i18n/<langue>.json`, répliques dans
  `src/lines.json`. Seuls les messages d'erreur des bugs et des données du niveau restent en
  français dans le code. La langue se fixe au chargement et ne change plus ; la sauvegarde ne
  garde aucun texte.
- Pas de nappe sonore continue (pluie, souffle, bruit blanc) : la tension vient des sons
  ponctuels. Les bruits lointains de l'hôtel ne sont pas des bruits du jeu (`docs/son.md`).
- Identifiants et commentaires du code en anglais, documentation en français. Le code écrit avant le 2026-11-25 a ses commentaires en français : on les passe en anglais en touchant leur code, pas en masse.
- Commits à l'indicatif (« Ajoute la suite du 5e… »).

## Architecture : ce qui ne doit pas bouger sans raison

- **Aucune étape de build, aucun serveur de jeu.** Modules ES natifs, three.js r170 et ses
  modules d'exemple copiés tels quels dans `vendor/` (rien n'y reste que plus rien n'importe).
  Pas de `file://` : `./jouer.sh` sert le jeu.
- **Une seule source par donnée** : le niveau dans `src/levels.js` (cartes, chambres,
  `ROOM_LAYOUTS`, `FURNITURE`, accessoires, lumières, monstres, caméras ; tout en découle),
  l'équilibrage dans `src/config.js`, les textes dans `src/i18n/<langue>.json` (les données ne
  portent que des clés), les répliques dans `src/lines.json`, les énigmes tirées dans
  `src/puzzle.js`, les objets dans `ITEMS` d'`src/inventory.js` (icônes dans `ICONS` de
  `hud.js`), les pièces déduites de la carte (`src/rooms.js`), les modèles dans
  `assets/modeles/` (licences dans `LICENCE.txt`).
- **Étages** : tous construits au départ et vivants en même temps ; seul celui du joueur est
  affiché et s'entend. Le scénario désigne un étage par son `label`, jamais par un objet gardé.
- **`game.js` fait la mécanique, `story.js` raconte**, via l'API de `Game` (`addInteractable`,
  `addTrigger`, `emitNoise`, `openNote`, `tween`, `ringPhone`…).
- **Le monstre et sa vue** : `monster.js` décide et n'atteint ni three.js, ni le canvas, ni le
  son (il tourne dans Node) ; `monster-view.js` le montre et le fait entendre. Une nouvelle
  règle du monde des monstres va dans `monster.js`, pas dans `game.js`. `resting.js` et
  `shafts.js` sont purs aussi ; `tests/sans-rendu.test.mjs` le prouve.
- **Mort et reprise** : le joueur reprend à son arrivée sur l'étage avec ce qu'il porte, les
  monstres retournent à leur poste, rien n'est reconstruit.
- **Sauvegarde** (`save.js`) : tout nouvel état du scénario passe par `save` / `restore` de
  `story.js`, sinon il se perd au rechargement. Une sauvegarde illisible est signalée, jamais
  ignorée.
- **Inventaire** : objets du scénario à part, jamais choisis ni limités ; objets à lancer dans
  `INVENTORY.slots` cases.
- **Lampe torche** : batterie dans `Player`, réglages dans `FLASHLIGHT` ; recharge sur une
  prise, une par chambre et par local, jamais dans un couloir ni sur le palier de l'ascenseur.
- **Machine à états de `Game`** : `title`, `play`, `overlay`, `camera`, `cutscene`, `paused`,
  `dead`, `won`. Le monde vit dans `ACTIVE_STATES` uniquement ; perdre la capture de la souris
  y met en pause.
- **Entrées** (`input.js`) : toute nouvelle commande a son bouton de manette ; un texte qui
  cite une touche passe par `Input.label` (ou `data-device`), un nom de bouton vient de
  `PAD_FAMILIES` (`data-pad-button`), jamais écrit en dur. Un code suit l'étiquette du bouton,
  pas sa place.
- **L'escalier** : la cage occupe les mêmes cases à tous les étages ; aucun personnage ne
  franchit la limite A → M ; changer d'étage ne recompile aucun shader (`LIGHTS_PER_FLOOR`
  lumières fixes). Détail : `docs/regles/cartes-et-meubles.md`.

## Invariants de gameplay

Forme courte ; texte intégral, sous les mêmes numéros, dans `docs/regles/invariants.md`.

1. Les monstres sont aveugles : ils ne connaissent **jamais** la position du joueur, seulement
   celle du bruit qu'ils suivent (le plus fort pour eux, tant que son souvenir dure,
   `MONSTER.noiseFade`) ; seul le contact (`MONSTER.catchDistance`) tue. Leur corps
   (`WALKER_RADIUS`) ne mord jamais sur un mur, un battant fermé, le décor ni un autre monstre ;
   ils se croisent en serrant leur droite, et celui qui piétine le premier fait demi-tour.
2. Chaque mur traversé divise un bruit par 3 (`WALL_DAMPING`) sans jamais l'arrêter ; seule la
   sonnerie d'un téléphone porte à `PHONE.radius` à travers les murs. Une porte fermée compte
   comme un mur, à son seul battant. Un monstre ne défonce une porte fermée qu'en accourant
   vers un bruit, jamais une porte verrouillée ; en ronde, il ne passe que par les portes
   ouvertes.
3. Tout ce que le joueur doit atteindre reste accessible à pied, et un monstre qui accourt vers
   un téléphone trouve un chemin ; chaque étage est d'un seul tenant depuis l'escalier, aucun
   meuble ne coupe l'axe d'un couloir ni ne mord sur un mur. La 508 (Nina) ne s'ouvre jamais.
   Après toute modification d'une carte, d'un aménagement ou d'un meuble :
   `node tools/verifier-niveaux.mjs`.
4. Une modale ne se ferme que par ses touches (note : E ou Espace, A ou B à la manette ;
   clavier : E ou B, ou Entrée / Y sur un code accepté ; choix, comme le panneau des étages de
   l'ascenseur : E ou B, ou Entrée / Espace / A sur un bouton), jamais par un clic ailleurs.
5. Une seule réplique parle à la fois : `voice.js` attend la fin réelle de la lecture. Une
   réplique `essential` (le code de Nina) n'est jamais abandonnée : coupée, elle reprend
   depuis son début.
6. Un monstre au repos (lit ou siège, `RESTING`) se lève à 35 cm du bord du meuble, dans sa
   case, qui reste franchissable ; sur un tabouret, il est accoudé au comptoir qui lui fait
   face (60 cm au plus, 45 au bar). Sinon le jeu refuse de démarrer.

## Rendu : l'essentiel

Le projet doit servir de base à un vrai jeu : ces normes valent pour la suite. Détail et
pièges : § 9 de `docs/graphismes.md`.

- Tout matériau éclairé est physique et naît dans `materials.js` avec une finition de `FINISH` ;
  ce qui émet sa lumière reste un `MeshBasicMaterial`. Chaque texture déclare sa `surface`.
- La scène ne se dessine jamais droit sur l'écran : une seule fois dans `post.sceneTarget`,
  puis le post-traitement de `postprocess.js` (sans `EffectComposer`). Seul ce qui dépasse le
  blanc rayonne. Réglages dans `RENDER` de `config.js`.
- Le nombre de lumières de la scène est fixe : une lampe s'allume par `Lamp.intensity`. Tout
  objet ajouté en cours de partie passe par `applyZones` ; tout nouvel objet qui bouge seul se
  déclare dans `Game.#motionOf` ; une animation du scénario passe par `game.tween`.
- Rien ne se prépare en pleine partie (`Game.#warmUp`) : ce que le scénario montre plus tard se
  construit au chargement, caché.
- La position d'un objet qui peut être caché se lit par `getWorldPosition`, jamais dans
  `matrixWorld`. Un maillage instancié qui projette une ombre a ses propres matériaux d'ombre.
- Une seule fonction redimensionne (`Game.#resize`) ; le régulateur de `resolution.js` est
  prouvé par `tests/regulateur.test.mjs`.
- Pas de look low poly ni pixelisé, jamais de `NearestFilter`, pas de grain en jeu (réservé
  aux caméras). Les images de textures passent par `~/projets/Fabrique` (`--quality high`).

## Modèles 3D : l'essentiel

Détail (sources, ajout d'un meuble, plateaux, pose) : `docs/regles/cartes-et-meubles.md`.

- Sources dans l'ordre : 3DGarden, 3dassets.dev, Poly Pizza (clé dans
  `~/.config/polypizza/cle`, jamais affichée ni écrite ailleurs). Tout nouveau modèle est cité
  dans `assets/modeles/LICENCE.txt`.
- Un modèle qui ne charge pas, ou un objet que le scénario attend et qui manque, fait échouer
  le démarrage : jamais de remplacement fait maison ni d'objet sauté en silence.

## Son et voix : l'essentiel

Détail : `docs/son.md` (§ 2) et « Les règles du projet » de `docs/voix.md`.

- Toute source passe par `launch` d'`audio.js`, toute chaîne partagée par `chain` : jamais de
  `source.start()` nu.
- Un souffle par monstre qu'on entend, pas plus ; tout son continu suit la même règle.
- Une saturation rend zéro pour zéro (`distortionCurve`). On n'écrit dans un AudioParam que ce
  qui change. Tampon de sortie : `AUDIO.latency`.
- Voix : `./tools/generer-voix.sh` après toute modification de `src/lines.json` (seules les
  répliques modifiées sont refaites) ; une modification de `tools/voix_commun.py` ne change
  aucune signature française.

## Vérifier une modification

Outils de `tools/` (Node 22, sans dépendance, Chrome sans interface) : mode d'emploi, lecture
et limites dans `docs/outils.md`. Chacun sort en erreur, message en clair, quand ce qu'il
vérifie ne tient pas ou qu'il ne peut pas conclure.

**Les tests, pendant le travail : la forme ciblée.** `node --test tests/<thème>.test.mjs` ne
lance que le fichier touché (`ouie`, `portes`, `croisements`, `repos`, `regulateur`,
`sans-rendu`, `etages`). La longue simulation d'un seul étage :
`node --test --test-name-pattern="étage de rang 3," tests/etages.test.mjs` (rang 0 : parking ;
la virgule évite d'en prendre un autre). **En fin de tâche, une fois** : `node --test` complet.
Un test qui casse dit qu'une règle écrite ne tient plus : on corrige le code, ou on change la
règle (ici et dans `docs/regles/invariants.md`) avec le test, jamais le test seul ; un écart
connu, à trancher, s'affiche `# TODO` sans faire échouer.

Après :

- une règle du monde des monstres (`monster.js`, `walker.js`, `grid.js`, `resting.js`,
  `shafts.js`, réglages `MONSTER`, `MONSTER_GAITS`, `RESTING`, `PASSING`, `WALL_DAMPING`,
  `PHONE`, `NOISE`) : les tests ciblés du thème, puis en fin de tâche `node --test` et
  `node tools/jouer-partie.mjs` ;
- une carte, un aménagement, un meuble, un accessoire : `node tools/verifier-niveaux.mjs`
  (« Tout est accessible. ») et la simulation ciblée de l'étage touché, puis en fin de tâche
  `node --test` et `node tools/jouer-partie.mjs` ;
- le scénario, une interaction, une énigme, un objectif (`story.js`, `puzzle.js`, `game.js`) :
  `node tools/jouer-partie.mjs` (« Partie gagnée ») ;
- un texte affiché, une traduction, une réplique (`src/i18n/`, `index.html`, `lines.json`) :
  `node tools/jouer-partie.mjs` dans chaque
  langue (`--langue en`), et `node tools/capturer.mjs --langue en` (rien ne doit déborder) ;
- le moteur de son : `node tools/comparer-son.mjs`, puis `node tools/mesurer-son.mjs` ;
- un changement de rendu censé ne rien changer à l'image : `node tools/comparer-rendu.mjs`
  (écart 0 attendu) ;
- tout changement de rendu, et avant de conclure sur la fluidité : `node tools/mesurer-rendu.mjs`
  sur la vraie carte graphique (`--json` avant et après, `--budget 16.6`), jamais en rendu
  logiciel ; la fluidité se juge dans la vraie boucle (`node tools/mesurer-partie.mjs`), et
  `node tools/chiffrer-rendu.mjs` dit quel poste alléger ;
- pour voir une vue : `node tools/capturer.mjs <dossier> [vue...]` (vues dans `tools/vues.json`).

Les outils servent le dépôt eux-mêmes ; `--url http://localhost:8765` vise `./jouer.sh`. Une
case vaut 2 m : la case (cx, cz) a son centre en `(cx * 2 + 1, cz * 2 + 1)`. Le navigateur
intégré de l'app Claude n'a pas WebGL : passer par Chrome ou `node tools/capturer.mjs`.

## État et pistes

Jouable de bout en bout (réveil, réception, appel de Nina, clés, coffre, courant, ascenseur,
parking), non équilibré au-delà de parties de test (autonomie de la lampe et clients assis du
rez-de-chaussée compris). Pistes : équilibrage des rondes, compatibilité mobile, d'autres
appels du gérant, une fin alternative (sauver Nina).
