# Crunch

Prototype (POC) de jeu d'horreur low poly en 3D, jouable dans le navigateur avec three.js.
Le pitch, la boucle de jeu, le lancement et le rôle de chaque fichier sont dans `README.md` :
le lire d'abord. Ce fichier-ci donne les règles et les invariants à respecter en le modifiant.

## Langue et ton

- Tout ce que voit le joueur est en français, au tutoiement (Vallier, le méchant, est sarcastique).
- Jamais de tiret cadratin dans le texte affiché (interface, répliques, notes, sous-titres) :
  reformuler avec deux points, une virgule, un point ou des parenthèses.
- Identifiants du code en anglais, commentaires et documentation en français.
- Commits en français, à l'indicatif (« Ajoute la caméra… »).

## Architecture : ce qui ne doit pas bouger sans raison

- **Aucune étape de build, aucun serveur de jeu.** Modules ES natifs, three.js r170 servi depuis
  `vendor/` par l'importmap de `index.html`. Une dépendance npm imposerait un bundler : à éviter.
  Les modules d'exemple de three.js nécessaires (`GLTFLoader`, `DRACOLoader`, `BufferGeometryUtils`,
  décodeur Draco) sont copiés tels quels de la même version dans `vendor/addons/`, servis sous
  `three/addons/` ; une montée de three.js les remplace tous ensemble.
  Les modules ne se chargent pas en `file://` ; il faut un serveur statique (`./jouer.sh`).
- **Une seule source par donnée** (KISS, DRY, une responsabilité par module) :
  - le niveau : les cartes ASCII et les déclarations de `src/levels.js` (murs, mobilier, accessoires,
    néons, pièces noires, monstres, caméras). Collisions, chemins A*, propagation du son et rendu en découlent tous ;
  - les réglages d'équilibrage (vitesses, rayons de bruit, distances) : `src/config.js` ;
  - les répliques : `src/lines.json` (lues par le jeu ET par le générateur de voix) ;
  - l'énigme : l'année de sortie de NEON DRIFT, tirée à chaque partie dans `src/puzzle.js`
    entre les bornes de `PUZZLE` (`config.js`). Le code de l'ascenseur est cette année à
    l'envers, calculé au même endroit ; l'affiche dessine l'année en petit. Sa salle est condamnée par une
    bibliothèque vide (case `b`) : on voit l'affiche par la porte, mais la date ne se lit qu'au zoom
    de la caméra de la salle, depuis l'unique terminal de la direction (qui commande toutes les caméras).
  - Les textes du tableau blanc et du post-it vivent dans leurs accessoires de `levels.js`.
  - Les modèles 3D : fichiers dans `assets/modeles/` (3DGarden, `LICENCE.txt` à garder à côté),
    placements dans `levels.js` (accessoires `type: 'model'`). `models.js` charge ceux que les
    étages citent ; rien d'autre n'en tient la liste.
- **Étages** : un étage par entrée de `LEVELS`, chacun avec sa cabine d'ascenseur (cases `E`
  contiguës sur une rangée, porte côté nord). Le joueur part de la case `S`, ou de la cabine si
  l'étage n'en a pas. Les trajets entre étages (`game.ride`, `game.escape`) se décident dans `story.js`.
- **`game.js` fait la mécanique, `story.js` raconte.** Les interactions, les répliques et les
  objectifs se branchent dans `story.js` via l'API publique de `Game` (`addInteractable`,
  `addTrigger`, `emitNoise`, `openNote`, `openKeypad`, `enterCamera`, `ride`, `escape`).
- **Mort et reprise** : l'écran de mort propose de reprendre l'étage à son début
  (`Game.restartFloor`) ; aux étages suivants, aussi de recommencer la partie. L'étage est
  reconstruit à neuf depuis `levels.js` et `story.js` y repose ses objets (`installFloor`) ;
  tasses et `flags` reviennent à leur valeur d'arrivée sur l'étage (`#saveCheckpoint`). Donc :
  tout état d'un étage vit dans ses objets ou dans `flags`, et le scénario désigne les étages
  par leur rang (`game.floors[i]`), jamais par un objet gardé, qui deviendrait périmé.
- **Machine à états de `Game`** : `title`, `play`, `overlay` (note, digicode), `camera`, `cutscene`,
  `paused`, `dead`, `won`. Le monde vit (monstres, projectiles) dans `ACTIVE_STATES` uniquement.
  Perdre la capture de la souris dans un de ces états met en pause.

## Invariants de gameplay

1. Les monstres sont aveugles : ils ne connaissent **jamais** la position du joueur, seulement
   celle du dernier bruit entendu (`Monster.hear`). Ne pas leur donner de détection par la vue ni
   par la distance, sauf le contact (`MONSTER.catchDistance`), qui tue.
2. Chaque mur traversé divise un bruit par 3 (`WALL_DAMPING`) sans jamais l'arrêter : sa portée
   pour les monstres, son volume pour le joueur (en plus d'un filtre qui l'assourdit). Le mobilier
   ne bloque ni le son ni la vue.
   Une porte fermée compte comme un mur ; son état (ouverte, fermée, verrouillée) vit dans la
   grille (`Grid.setDoorClosed`, `unlock`), seule source pour le passage, le son et la vue.
   Un monstre ou Léa défonce une porte fermée sur son chemin (`#bashDoors` de `game.js`), jamais
   une porte verrouillée. Un bruit `alarming` (la plaque de métal) les fait foncer au lieu d'enquêter.
3. Tout ce que le joueur doit atteindre doit rester accessible à pied. Après toute modification
   d'une carte : `node tools/verifier-niveaux.mjs` (Node 22 ou plus). Il est né d'une table qui
   murait l'entrée de la salle de réunion, et donc l'affiche de l'énigme. Seule exception voulue :
   une pièce condamnée par une bibliothèque (`b`) se regarde sans s'atteindre ; le vérificateur
   n'y admet que du décor (accessoires sans `id`) et exige qu'une caméra la filme.
4. Une modale ne se ferme que par ses touches (note : E ou Espace ; digicode : E, ou Entrée sur le
   bon code), jamais par un clic ailleurs.
5. Une seule réplique parle à la fois : `voice.js` attend la fin réelle de la lecture (fin du
   fichier ou de la synthèse), jamais une durée estimée, qu'une pause rendrait fausse.

## Rendu : pièges connus

- Les néons ne projettent pas d'ombre : leur lumière traverse les murs. Une pièce noire
  (`darkRooms` de `levels.js`) n'en reçoit donc rien, ni de l'ambiance, grâce à un masque
  injecté dans le shader de chaque matériau Lambert (`darkness.js`) ; seule la lampe torche
  (un projecteur) y éclaire. Un objet ajouté en cours de partie hors du groupe d'un étage
  doit passer par `applyDarkRooms`, comme les tasses lancées.
- Allumer ou éteindre une lumière se fait par son intensité, jamais par `visible` : changer le
  nombre de lumières actives recompile tous les shaders (saccade).
- Rendu en demi-résolution agrandi en pixels nets (`RENDER_SCALE`), pour le look low poly.
- La caméra de surveillance rend la scène en « vision nocturne » en changeant temporairement la
  lumière ambiante et le brouillard (`#renderSecurityView`), puis les restaure. Le grain et les
  lignes de balayage n'apparaissent qu'en vue caméra, jamais en jeu normal.
- Les textures sont dessinées sur canvas à la volée (`textures.js`) : aucun fichier image, hormis
  celles embarquées dans les modèles 3D. Celles qui dépendent d'une couleur ou d'un motif fixe
  sont partagées (`cachedTexture`) ; celles des murs, du sol et du plafond sont tirées à neuf
  à chaque étage (taches, fissures, dalles manquantes), en plusieurs variantes pour les murs.
- Meubles faits maison et personnages fusionnent leurs pièces par matériau (`mergeMeshes` de
  `props.js`) : un bureau ou une main griffue de trente pièces ne coûte que quelques appels de
  rendu. Seules les pièces qui bougent ensemble se fusionnent : chez un personnage, articulation
  par articulation (doigts, mâchoire, genoux restent animables) ; un écran ou un objet que le
  scénario désigne (le moniteur cathodique) reste à part.

## Modèles 3D (3DGarden)

- Le bureau, l'écran cathodique, la console et les étagères restent faits maison (`props.js`) :
  leurs écrans affichent des textures animées et l'image de la caméra. Les modèles habillent.
- `models.js` passe tous leurs matériaux en Lambert (sans carte d'environnement, un matériau
  PBR métallique resterait noir) et leur donne ombres portées et reçues. `GLOW` y fixe les
  matériaux qui brillent dans le noir (la mire de la télé).
- Un modèle qui ne charge pas est signalé en console et absent du décor (il ne bloque alors
  rien). Le bouton d'entrée attend la fin du chargement.
- Tout modèle posé (sans `face`) bloque par son empreinte au sol, sa boîte englobante une fois
  placé (`grid.obstacles`, remplie par `world.js`) : le joueur bute dessus, les tasses s'y
  brisent, et l'A* des personnages refuse tout trajet de centre à centre qui la frôle à moins
  de `WALKER_RADIUS`. Il n'arrête ni le son ni la vue. Un modèle mural ne bloque rien.
- Ajouter un modèle : le trouver avec le serveur MCP `3dgarden` (`search_models`, `get_model`
  pour le rendu et les dimensions), télécharger le GLB dans `assets/modeles/<identifiant>.glb`,
  le déclarer dans `levels.js` (case, `offset`, `angle`, `scale`, `tint`, ou `face` et `y` pour
  un objet mural), puis `node tools/verifier-niveaux.mjs` et un coup d'œil en jeu : l'orientation
  « avant » dépend du fichier (le fauteuil regarde vers +x). Le vérificateur refuse un fichier
  absent, un modèle dans un mur ou dans un passage ; il ne connaît pas les empreintes (elles
  viennent des fichiers), d'où le coup d'œil en jeu pour un gros modèle.
- Seconde source, si 3DGarden n'a rien qui convienne : le serveur MCP `3dassets` (déclaré dans
  `.mcp.json`, lecture sans clé ; `search_assets`, `get_asset`), catalogue de GLB en CC0. Son
  GLB se range sous `assets/modeles/<slug>.glb` et `LICENCE.txt` doit alors citer 3dassets.dev
  et la CC0 à côté de 3DGarden.
- Troisième source, le plus gros fonds low poly : l'API de Poly Pizza, appelée avec `curl`.
  La clé de Franck est dans `~/.config/polypizza/cle`, hors du dépôt : la lire au moment de la
  requête, ne jamais l'afficher ni l'écrire ailleurs.
  `curl -H "X-Auth-Token: $(cat ~/.config/polypizza/cle)" "https://api.poly.pizza/v1.1/search/<mots>?Limit=20&License=1"`
  (`License=1` : CC0 seulement ; `License=0` : CC-BY). Chaque résultat donne `Licence`,
  `Attribution` (le crédit tout rédigé), `Tri Count` et `Download`, l'URL du GLB, qui se
  télécharge sans clé. Préférer le CC0 ; un modèle CC-BY exige de recopier son `Attribution`
  dans `LICENCE.txt`.

## Voix

La méthode et ses mesures (ce qui marche avec Chatterbox, ce qui ne marche pas) : `docs/voix.md`.

- Générées hors ligne par `./tools/generer-voix.sh` (Chatterbox Multilingual sur GPU NVIDIA,
  timbre tiré d'un extrait Piper ; environ 6,5 Go installés dans `~/.cache/crunch-chatterbox`).
  À relancer après toute modification de `src/lines.json` ; seules les répliques modifiées sont
  refaites. Les MP3 et `assets/voix/manifest.json` sont versionnés : le jeu n'a pas besoin du GPU.
- Sans GPU, on peut quand même modifier une réplique : le jeu détecte que l'enregistrement ne
  correspond plus au texte et retombe sur la synthèse vocale du navigateur.
- Chaque réplique déclare son ton (`tone`), défini dans `TONES` de `tools/generer_voix.py` :
  un ton nouveau s'y ajoute, le script refuse un ton inconnu. Chatterbox n'accepte aucune
  consigne d'émotion ni d'intonation : il copie le timbre d'un extrait, imite la prosodie des six
  premières secondes d'un autre, et `exaggeration` dose l'intensité. Un ton, c'est donc ses
  réglages et deux extraits de style (affirmations, questions) que Chatterbox enregistre
  lui-même sur les phrases d'amorce du ton, gardés dans le cache. Une fin de question lui est
  passée avec « ?? », mesuré plus montant que « ? » ; un `cfg_weight` bas aplatit les questions.
- Contrôles automatiques à la génération (le script liste les prises douteuses) :
  Whisper vérifie les mots ; un morceau qui finit par « ? » doit avoir une mélodie de question,
  mesurée par Praat sur toute la courbe (montée franche sur la fin, fin au sommet sans
  retombée, voix pas plus grave que d'habitude) ; le champ `pronounce` (expression régulière
  sur les phonèmes API) impose un son. Le seuil de montée est haut exprès : une montée de
  1,6 demi-ton passait le contrôle sans s'entendre comme une question.
- Un mot mal prononcé se corrige avec `say` (graphie phonétique lue, le sous-titre garde `text`)
  et `pronounce`. Whisper corrige de lui-même ce qu'il entend : il ne suffit pas à juger une
  prononciation, d'où le reconnaisseur de phonèmes. Exemples dans `lines.json` : « crœnntch »
  pour crunch, « beugue » pour bugs, « sprinnte » pour sprint, « non plu » pour non plus.

## Vérifier une modification

- `./jouer.sh`, puis jouer. `?debug` dans l'URL expose le jeu dans la console (`window.crunch`) :
  téléporter le joueur (`crunch.player.teleport(x, z, yaw)`), lire l'état des monstres
  (`crunch.floor.monsters`), déclencher un bruit (`crunch.emitNoise({ x, z }, rayon)`).
- Une case vaut 2 m : la case (cx, cz) a son centre en `(cx * 2 + 1, cz * 2 + 1)`.
- En pilotant un navigateur par automatisation : un onglet en arrière-plan ne reçoit plus
  `requestAnimationFrame` (le jeu se fige) et la capture de la souris n'y tient pas (le jeu passe
  en pause). L'audio ne démarre qu'après un vrai clic sur « Entrer dans le studio ».
  Le navigateur intégré de l'app Claude n'a pas WebGL : passer par Chrome. Le serveur de
  `jouer.sh` laisse Chrome garder les modules en cache : après une modification, les
  redemander par `fetch('/src/<module>.js', { cache: 'reload' })`, puis recharger la page.
  Pour regarder un personnage ou un meuble sans jouer, depuis l'écran titre : masquer les
  calques HTML (`#fade`, `#fx`, écrans), puis `crunch.player.teleport(…)` ; le rendu tourne.
- Vérifier la syntaxe sans navigateur : `node --input-type=module --check < src/fichier.js`.

## Publication

`tools/publier-site.sh` copie le jeu dans le dépôt du site de Wobblebot Studio, qui le met en
ligne sur https://wobblebotstudio.com/crunch/. Propre à ce site : à adapter ou ignorer ailleurs.
Le site garde le JavaScript 7 jours en cache ; `crunch/.htaccess`, dans le dépôt du site, impose
une revalidation à chaque visite, faute de noms de fichiers versionnés (pas de build).

## État et pistes

Prototype jouable de bout en bout (deux étages, énigme de l'ascenseur, caméras, fin), non équilibré
au-delà de quelques parties de test. Pistes possibles : équilibrage du passage devant Marcel,
sauvegarde de progression, compatibilité mobile (aujourd'hui souris et clavier uniquement),
nouveaux étages.
