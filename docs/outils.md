# Les outils de vérification

Ce que contient `tools/`, quand le lancer, comment lire ce qu'il répond, et ce qu'il ne voit
pas. Ils tournent avec Node 22 ou plus, sans dépendance (aucun `npm install`), et ceux qui ont
besoin du jeu le servent eux-mêmes et le font tourner dans Google Chrome sans interface. Tous
échouent bruyamment : un code de sortie non nul et un message en clair quand ce qu'ils
vérifient ne tient pas, ou quand ils ne peuvent pas conclure.

## Quoi lancer après quoi

| Changement | À lancer |
|---|---|
| Règle du monde des monstres (`monster.js`, `walker.js`, `grid.js`, `resting.js`, `shafts.js`, réglages des monstres et des bruits) | `node --test`, puis `node tools/jouer-partie.mjs` |
| Carte, aménagement, meuble, accessoire (`src/levels.js`) | `node tools/verifier-niveaux.mjs`, `node --test`, puis `node tools/jouer-partie.mjs` |
| Scénario, objet interactif, énigme, objectif (`story.js`, `puzzle.js`, `game.js`) | `node tools/jouer-partie.mjs` |
| Rendu censé ne rien changer à l'image (optimisation, refonte) | `node tools/comparer-rendu.mjs`, puis `node tools/mesurer-rendu.mjs` |
| Rendu qui change l'image (réglage, matière, lumière) | `node tools/capturer.mjs`, ou `comparer-rendu.mjs` pour voir où ; puis `mesurer-rendu.mjs` |
| Tout ce qui touche au coût d'une image | `node tools/mesurer-rendu.mjs --json …` avant et après |
| Moteur de son (`src/audio.js`) censé ne rien changer à l'oreille | `node tools/comparer-son.mjs`, puis `node tools/mesurer-son.mjs` |
| Tout ce qui touche au coût du son | `node tools/mesurer-son.mjs` |
| Nouveau modèle 3D | `node tools/mesurer-modeles.mjs <identifiant>`, puis `verifier-niveaux.mjs` |
| Répliques (`src/lines.json`) | `./tools/generer-voix.sh` |

## Le socle commun

- `tools/chrome.mjs` : un serveur statique en Node (port libre de 127.0.0.1, sans cache), un
  Chrome sans interface piloté par son protocole de débogage (profil temporaire effacé à la
  fermeture, console de la page relevée), le hasard à graine fixe, les vues et ce qu'il faut
  exécuter dans la page pour en montrer une. Tout outil qui ouvre le jeu passe par lui.
- `tools/vues.json` : les vues de référence nommées, prises par défaut par `capturer.mjs`,
  `comparer-rendu.mjs` et `mesurer-rendu.mjs` (hall, accueil, salon, couloir, chambre à la
  torche sur le secours, lingerie, parking). Une vue s'écrit
  `<étage>,<cx>,<cz>,<cap>[,<inclinaison>][,torche][,secours]` : rang dans `LEVELS` (0 :
  parking), case de l'œil, cap en degrés (0 : vers -z, 90 : vers -x), inclinaison (-10 par
  défaut) ; `torche` allume la lampe, `secours` laisse l'hôtel sans courant (sinon il est
  rétabli). En argument : `<nom>=<vue>`, ou le nom d'une vue de référence.
- `tools/png.mjs` : lecture et écriture de PNG et écart entre deux images, dans Node (zlib).
- `tools/revision.mjs` : le commit que désigne une révision git, et son export dans un dossier
  (`git archive`), pour les outils qui comparent la copie de travail à une révision.
- `tools/son.mjs` : le moteur de son du jeu (`AudioEngine`) branché sur un
  `OfflineAudioContext`, pour `mesurer-son.mjs` et `comparer-son.mjs`. On remplace
  `window.AudioContext` le temps de son `start`, son horloge (`now`) est celle de la partition,
  le hasard est à graine fixe, et la partition se joue image par image (60 par seconde) en
  suspendant le rendu. Ni carte graphique ni jeu chargé : la page ouverte est un fichier
  quelconque du dépôt servi, où l'on importe `audio.js`.
- Le jeu : par défaut, les outils servent eux-mêmes le dépôt. `--url http://localhost:8765`
  (ou la variable `PORT`) vise un serveur déjà lancé, comme `./jouer.sh`.
- Le rendu : SwiftShader (logiciel) pour les captures, reproductible ; la carte graphique
  (ANGLE sur OpenGL ES par EGL, sans interface) pour la mesure et le robot. Sur cette machine,
  c'est la puce Intel intégrée, celle que prend aussi le Chrome ordinaire. ANGLE sur Vulkan
  n'a pas de WebGL 2 sans interface ; `DRI_PRIME=1` donne un rendu logiciel (llvmpipe).

## `verifier-niveaux.mjs` : les niveaux tiennent debout

`node tools/verifier-niveaux.mjs`, sans navigateur. Après toute modification de carte,
d'aménagement, de meuble ou d'accessoire. Il vérifie que la cage d'escalier et la gaine sont
empilées, que les meubles existent et ne mordent pas sur les murs, que ce qui est posé en
hauteur a un meuble dessous, que tout ce que le joueur doit atteindre (prises de courant
comprises) l'est à pied, toutes portes ouvertes, que les monstres atteignent leurs rondes et
les téléphones. Il ne vérifie pas qu'un dormeur ou un client assis se lève dans sa case : c'est
le jeu qui le refuse au démarrage, donc le robot ou une capture qui échouent, et `node --test`,
dont le monde sans rendu pose les monstres au repos comme le jeu (sur les boîtes des fichiers
GLB, pas sur les maillages : à quelques centimètres près).

Lecture : « Tout est accessible. » et sortie 0, sinon la liste des fautes. Limites : il ne
connaît des meubles que leur boîte englobante, pas leur vrai plateau ; il raisonne toutes portes
ouvertes, sans l'ordre du scénario (c'est le travail du robot).

Ce que posent les étages et l'empreinte au sol de ce qui bloque, il le lit dans
`tools/empreintes.mjs` (`furnishings`), partagé avec le monde sans rendu des tests : les
empreintes des meubles viennent de leurs fichiers GLB, comme en jeu, celles des accessoires
faits maison de leurs cotes (`HOMEMADE`).

## `node --test` : les règles des monstres, prouvées dans Node

`node --test` à la racine du dépôt, sans navigateur ni carte graphique : de dix à quinze
secondes (les fichiers tournent en parallèle ; la longue simulation en prend l'essentiel).
Après toute modification d'une règle du monde des monstres (ouïe, chemins, portes,
croisements, repos, réglages de `config.js` qui les touchent) et de toute carte. Les tests
sont dans `tests/*.test.mjs`, un fichier par thème : `ouie`, `portes`, `croisements`,
`repos` (le dormeur de la 208, le client du fauteuil et celui du bar, accoudé à son comptoir, au rez-de-chaussée), `etages` (une
longue simulation de chaque étage), `sans-rendu` (la logique n'atteint pas le rendu). Chacun
cite dans son nom la règle de `CLAUDE.md` qu'il prouve.

Ils font vivre les vrais modules du jeu (`monster.js`, `grid.js`, `walker.js`) dans
`tools/monde.mjs` : `floorWorld(rang)` construit un étage de `LEVELS` tel que le jeu le
construit pour ses monstres (grille, empreintes des meubles, piédroits de l'ascenseur, mur de
refend de l'escalier, lits, sièges, monstres), `MonsterWorld` une arène dessinée en ASCII
(`tests/arene.mjs`) pour éprouver une règle à la fois. `step(dt)` avance d'une image,
`noise(pos, portée, options)` fait entendre un bruit. Le hasard est à graine fixe
(`seedRandom`) : un test se rejoue à l'identique.

Lecture : une ligne `ok` ou `not ok` par test, puis le bilan (`# pass`, `# fail`, `# todo`).
Sortie 0 si rien n'échoue. Un test qui échoue dit quelle règle ne tient plus, et où : on corrige
le code, ou l'on change la règle dans `CLAUDE.md` en même temps que son test, jamais le test
seul. Un écart constaté entre le jeu et sa règle écrite, laissé à trancher, se garde en test
marqué `{ todo: 'écart connu : …' }` : il s'affiche `not ok … # TODO` sans faire échouer
(aucun aujourd'hui). La longue simulation dit à quelle seconde, quel monstre et quelle faute.
`SEED=<n> node --test tests/etages.test.mjs` la rejoue sur une autre graine (dix graines
passent) ; `node --test tests/ouie.test.mjs` ne lance qu'un fichier.

Limites : pas de joueur (seule la règle du contact, `catcherOf`, lit sa position), pas de
scénario, l'ascenseur toujours fermé, des lits et des sièges mesurés à leur boîte et non à leur matelas ou leur assise
(la logique ne lit pas les hauteurs), et le panneau électrique adossé au mur, qui ne bloque
rien dans la simulation. Le pas de temps est fixe (1/60 s) ; en jeu, il suit les images (50 ms
au plus). Le son que le joueur entend (volume derrière les murs) n'est pas testé.

## `capturer.mjs` : voir une vue

`node tools/capturer.mjs <dossier> [--graine <n>] [vue...]` : une capture `<dossier>/<nom>.png`
par vue (toutes les vues de référence sans argument), en 1280 × 720, WebGL logiciel. La partie
n'est pas lancée : écran titre masqué, monstres posés à leur poste (couchés ou assis pour ceux
qui se reposent), rien ne bouge.
`--graine` fixe `Math.random` (sinon les taches, dalles et teintes changent d'une capture à
l'autre). Les erreurs de la console sont affichées.

Limites : images fidèles, vitesse sans valeur. La vue des caméras de surveillance, le HUD en
partie et les monstres en mouvement ne s'y voient pas.

## `comparer-rendu.mjs` : deux rendus, pixel à pixel

`node tools/comparer-rendu.mjs [--ref <révision>] [--tolerance <n>] [--graine <n>] [--sortie <dossier>] [vue...]`

Exporte la révision (`HEAD` par défaut) par `git archive` dans un dossier temporaire, la sert à
côté de la copie de travail, capture les mêmes vues des deux côtés dans le même Chrome, avec la
même graine (1 par défaut), et compare. Le dossier de travail est hors du dépôt (`/tmp/…`, ou
`--sortie`) et son chemin est affiché ; on y trouve `ref/`, `copie/` et `ecarts/`.

Lecture, vue par vue : l'écart maximal et l'écart moyen (sur 255 ; l'écart d'un pixel est le
plus grand de ses écarts en rouge, vert, bleu), et la part des pixels au-delà de la tolérance
(2 par défaut). L'image des différences montre la vue en gris sombre et chaque pixel qui
change en rouge, amplifié huit fois. Sortie 1 si une vue dépasse la tolérance, ou si la
console d'une des deux versions relève une erreur (la capture n'est alors pas sûre).

Deux choix :

- **Le hasard à graine fixe** : `Math.random` est remplacé avant tout script de la page
  (`Page.addScriptToEvaluateOnNewDocument`), sans toucher au jeu. three.js tire sur un flux à
  part (un identifiant à chaque objet créé), ses modules d'exemple de `vendor/addons/` sur un
  troisième (le bruit de l'occlusion ambiante), décidé par l'appelant direct : une version qui
  crée plus d'objets que l'autre garde les mêmes taches, les mêmes dalles et la même occlusion.
- **La comparaison se fait dans Node**, sur les PNG de Chrome (`png.mjs`, une centaine de
  lignes autour de zlib) : elle porte sur l'image telle qu'elle sort, HUD compris, ne dépend
  pas de la version du jeu comparée (la page n'a rien à exécuter), et marche sur deux
  captures quelconques. La comparaison dans la page aurait demandé de relire les pixels du
  canvas, qui ne sont plus là après l'affichage sans `preserveDrawingBuffer`.

Rendu identique : copie de travail inchangée contre `HEAD`, écart 0 sur toutes les vues.
Limites : WebGL logiciel, donc ce que la carte graphique ferait différemment (précision,
pilote) ne s'y voit pas ; une vue immobile seulement ; compter deux minutes et demie pour les
sept vues.

## `mesurer-rendu.mjs` : le temps d'image sur la vraie carte

`node tools/mesurer-rendu.mjs [--nvidia] [--taille 1920x1080] [--densite 1] [--cran 0] [--rendus 30] [--ombres] [--budget <ms>] [--json <fichier>] [vue...]`

La méthode de `docs/graphismes.md` (section 8) : boucle du jeu arrêtée, rendus à la suite,
lecture d'un pixel pour forcer la carte à finir. Une image est rendue comme le fait
`Game.#frame` pour la vue du joueur : pièces visibles (`cullRooms`), lampes de l'étage
(`illuminate`), post-traitement (`PostProcess.render`). Trois séries de 30 rendus par vue, la
médiane retenue.

Lecture : en tête, la carte qui a servi (`WEBGL_debug_renderer_info`), la taille du canvas, le
cran du régulateur et la taille de l'occlusion. Puis par vue : le temps d'une image, le temps du
JavaScript seul (les appels, la carte encore au travail), les appels de rendu de l'image
entière, les triangles de la passe de scène, et le détail par poste : scène (ombres comprises),
occlusion (calcul et mélange), bloom, sortie, chacun mesuré à part par les passes de
`PostProcess`, dans l'ordre de `PostProcess.render`. La somme du détail approche le temps
d'une image sans l'égaler.

`--budget 16.6` fait échouer l'outil si une vue dépasse ce temps. `--json` écrit tout dans un
fichier, à garder pour comparer avant et après un chantier. `--cran` mesure à un cran plus bas
du régulateur. `--ombres` refait toutes les ombres des lampes à chaque rendu (en jeu, une vue
immobile ne les refait pas). `--nvidia` prend la carte dédiée : elle ne dit rien de la cible.

Repère (novembre 2026, puce Intel de ce portable, canvas de 1907 × 1153) : une image coûtait
15 à 18 ms, le JavaScript 3 à 4 ms.

Si Chrome n'obtient qu'un rendu logiciel (SwiftShader, llvmpipe), l'outil le dit et sort en
erreur sans rien mesurer. Limites : une vue immobile, sans la vue des caméras de surveillance
(l'écran du PC sécurité refait un rendu de plus quand on s'en approche), ni la logique du jeu
(monstres, son) : le JavaScript compté est celui du rendu. La carte se partage avec tout ce
qui dessine : un onglet de Chrome qui fait tourner le jeu, une génération de voix ou un autre
outil en cours doublent les temps (vu : couloir à 25 ms au calme relatif, 55 ms pendant une
génération de voix). L'outil affiche la charge moyenne de la machine et prévient au-dessus de
2 ; il ne voit pas ce qui occupe la carte. Mesurer au calme, et deux fois.

## `mesurer-son.mjs` : ce que le son coûte au fil audio

`node tools/mesurer-son.mjs [--budget <pourcent>] [--json <fichier>] [--url <adresse>]`

Après tout ce qui touche au coût du son : un son de plus, un nœud de plus dans une chaîne, une
spatialisation, un réglage d'`AUDIO`. Une demi-minute, sans carte graphique ni carte son. Le
moteur du jeu rend sa partition hors temps réel (`tools/son.mjs`), le plus vite possible : le
temps mis, rapporté à la durée rendue, est la part d'un cœur que le graphe demande au fil
audio. Chaque charge est la plus faible de trois essais (la machine occupée ne fait que
ralentir un essai).

Lecture, quatre mesures :

- **moteur seul**, l'auditeur qui marche et tourne à chaque image ;
- **croisière**, « un étage qui vit » : trois souffles de monstre mis à jour à chaque image,
  trois pas de monstre par seconde, le cœur et le néon (`update`). C'est la charge ordinaire
  du jeu, celle que vise `--budget` ;
- **les restes** : le coût du silence de 5 à 19 s après 400 pas de monstre joués dans les deux
  premières secondes, à côté du même silence sans rien avoir joué. Un moteur qui ne débranche
  pas ses sons finis les paie à chaque échantillon, pour toujours. Échec au-delà du double du
  silence plus un point ;
- **la tension continue** : la moyenne du signal de sortie sur les deux dernières secondes d'une
  partition qui a joué les sons saturés (grognement, porte défoncée, retour du courant,
  répliques à l'interphone). Une saturation dissymétrique laisse une moyenne non nulle, qui
  décale toute la sortie. Échec au-delà de 0,001 en valeur
  absolue (le bourdon d'ambiance seul donne 1e-4).

Sortie 1 si la croisière dépasse `--budget`, si les restes ou la tension continue dépassent leur
seuil (constantes commentées en tête de l'outil), ou si la console relève une erreur. `--json`
écrit les chiffres pour comparer avant et après.

Repère (novembre 2026, ce portable, charge autour de 2,5) : moteur seul 1,2 à 1,5 %,
croisière de 5 à 10 % d'une exécution à l'autre, silence 0,6 %, restes 0,6 à 0,7 % ; tension
continue 1e-4. La croisière varie plus que le reste : la comparer avant et après sur deux ou
trois exécutions, pas sur une. Le moteur d'avant le débranchement des sons finis laissait 21 à
27 % d'un cœur de restes et -0,02 de tension continue.

Limites : un rendu hors temps réel ne dit rien des échéances ratées du vrai fil audio, qui
dépendent de la machine, de sa charge et du tampon demandé (`AUDIO.latency`) : il dit combien
le graphe coûte, pas si le son saute. Seul le contexte du navigateur (Chrome sans interface)
compte, sans le reste du jeu qui partage le processeur. La croisière est une partition type,
pas une partie : un étage plus peuplé coûte davantage.

## `comparer-son.mjs` : deux moteurs de son, échantillon par échantillon

`node tools/comparer-son.mjs [--ref <révision>] [--tolerance <dB>]`

Le pendant de `comparer-rendu.mjs` pour l'oreille : après une refonte de `src/audio.js` censée
ne rien changer à ce qu'on entend. Exporte `src/` de la révision (`HEAD` par défaut) par
`git archive` dans un dossier temporaire, à côté d'un lien vers le dépôt, servis ensemble ; les
deux moteurs y rendent la même partition de 34 s, hors temps réel, dans la même page, avec le
même hasard. La partition joue chaque son du moteur au moins une fois, assez espacés pour
qu'on les distingue, pendant que l'auditeur marche, s'arrête, repart, que trois monstres
respirent (l'un chasse un moment), que le cœur bat et que les bruits lointains passent. Le
dossier temporaire est effacé à la fin. Une dizaine de secondes.

Lecture : le niveau du signal (crête, efficace), l'écart maximal et l'instant où il tombe,
l'écart efficace (en dB pleine échelle). Au-delà de la tolérance (-70 dB par défaut), le
détail seconde par seconde : crête, écart maximal, écart efficace, tension continue de chaque
version, une étoile devant les secondes en cause. La partition étant connue (`RENDER` dans
l'outil), la seconde désigne le son.

Sortie 1 si l'écart efficace dépasse la tolérance, si la console relève une erreur, si la
partition ne joue pas une méthode publique du moteur de la copie (toutes passent par une
enveloppe qui note leur appel : une méthode qui n'est pas un son se déclare dans `NOT_SOUNDS`),
ou si la révision de référence n'a pas une méthode que la partition joue (l'outil le dit ;
comparer alors à une révision plus récente).

Repères : un moteur comparé à lui-même donne de -135 à -160 dB (le rendu de Chrome n'est pas
reproductible au dernier bit près). Débrancher chaque son à sa fin, sans effet audible, donnait
-77 dB : il coupe la traîne de quelques millisecondes d'un son coupé net (la sonnerie du
téléphone). Le moteur de novembre 2026 contre son prédécesseur (tension continue corrigée)
donne -41 dB, et le détail montre la tension de la référence qui s'installe après chaque son
saturé (-0,02 après le retour du courant).

Limites : il ne vaut que pour la partition jouée (un son joué dans un autre contexte, une autre
position, un autre enchaînement, peut changer sans qu'il le voie) ; une réplique y est une
sinusoïde de synthèse, pas un enregistrement ; hors temps réel, comme `mesurer-son.mjs`. Il
compare des moteurs, pas le reste du jeu : ce que `game.js` ou `monster-view.js` demandent au
son, et quand, n'y passe pas.

## `jouer-partie.mjs` : un robot joue le scénario

`node tools/jouer-partie.mjs [--mortel] [--graine <n>] [--logiciel] [--dossier-jeu <dossier>]`

Joue la partie du réveil à la sortie du parking : entrée par l'écran titre (nouveau joueur),
téléphone de la 304, lampe, escalier jusqu'au rez-de-chaussée, mot de Nina, registre, clé
307, sac à dos, appel de Nina, post-it, radio-réveil, tableau et coffre de la 208, clé 105,
bip de la 105, fusible de la 307, recharge de la lampe sur la prise la plus proche (sa batterie
a baissé depuis qu'il l'a prise ; il attend qu'elle soit pleine et se rallume), clés 410 et de
manœuvre, digicode, fusible et levier du 5e, ascenseur jusqu'au parking, rideau, sortie.

Il pilote le jeu par `window.hotel` (`?debug`), mais agit comme un joueur : il se place
devant un objet, le vise, attend que l'invite à l'écran le propose (`[E] Prendre la lampe de
poche`), puis appuie sur E par le protocole de débogage, comme un clavier. Il tape les codes
au clavier, choisit l'étage de l'ascenseur aux flèches, monte et descend l'escalier en
marchant (touche Z maintenue), sort en passant sous le rideau. Les codes, il les lit à l'écran,
là où un joueur les lit : le message qu'affiche l'appel de Nina, celui du radio-réveil.

Lecture : le fil des étapes, avec sous chacune ce que le joueur a vu et entendu (messages,
sous-titres des voix, notes), les portes ouvertes en chemin et l'objectif quand il change. À
chaque étape, il vérifie que l'objectif affiché a avancé quand il le doit, que la console n'a
relevé aucune erreur, que le joueur n'est ni mort ni en pause ; à la fin, que l'état est
`won`. À la première étape qui ne passe pas, il s'arrête et dit laquelle, pourquoi (l'invite
qu'il voyait à la place, ce qu'il attendait en vain) et où était le joueur, avec la commande
pour rejouer avec les mêmes codes (`--graine`). Sortie 0 si la partie est gagnée. Une partie
dure une minute environ, sur la carte graphique (`--logiciel` pour une machine qui n'en a pas).
`--dossier-jeu` fait jouer un autre dossier que le dépôt, un export d'une révision par exemple.

Trois points résolus depuis l'outil, sans toucher au jeu :

- **Les voix** n'arrêtent rien : le scénario n'attend jamais la fin d'une réplique (seule la
  file des répliques l'attend, `voice.js`). Le son tourne, muet (`--mute-audio`), et les
  sous-titres passent comme en jeu, en retard sur le robot, qui va plus vite qu'un joueur.
  Une voix qui manque (404 sur un MP3 cité par `assets/voix/manifest.json`) est une erreur de
  console : le robot échoue.
- **Les monstres** vivent, entendent et accourent, mais par défaut n'attrapent personne : la
  page met `MONSTER.catchDistance` à -1 (le réglage, pas le code). `--mortel` les laisse
  tuer ; une mort fait alors échouer l'étape, avec le monstre le plus proche. Le robot ne se
  cache pas : en mode mortel, il meurt presque toujours en route.
- **La pause à la sortie de l'ascenseur** : sans souris capturée, le jeu se met en pause à la
  fin d'une cinématique (`Game.#resumePlay`). Le robot fait comme un joueur au clavier : il
  clique sur l'écran de pause, ce qui recapture la souris (ça marche aussi sans interface).

La graine fixe les codes et les tirages, pas le temps : les monstres avancent au rythme réel
des images, si bien qu'une partie en mode mortel ne se rejoue pas à l'identique.

Ce qu'il ne vérifie pas : qu'on va à pied d'un objet à l'autre. Il se téléporte devant chaque
objet, après avoir ouvert une à une les portes fermées du chemin que trouve l'A* du jeu
(`Grid.findPath`, celui des monstres) ; une porte verrouillée sans sa clé rend l'objet hors
d'atteinte. La marche elle-même, c'est `verifier-niveaux.mjs`. Il ne joue pas non plus avec
les monstres (il ne se cache pas) : qu'une partie soit gagnable sans mourir reste à un joueur.
Il ne sauvegarde ni ne reprend une partie.

## Les autres outils

- `mesurer-modeles.mjs [identifiant…]` : taille, bas et centre de la boîte englobante,
  triangles des modèles de `assets/modeles/`, sans navigateur. Pour régler `scale`, `offset` et
  `angle` d'un meuble dans `FURNITURE`. Il ne connaît que la boîte : le vrai plateau d'un meuble
  se sonde en jeu. `glb.mjs` est sa lecture des fichiers GLB (positions quantifiées comprises),
  partagée avec le vérificateur.
- `convertir-texture.py <nom> <image.png> <largeur> [--fondre PX]` : range une image générée
  dans `assets/textures/<nom>.webp` (Python, numpy, Pillow). Vérifier le raccord en 2 × 2.
- `generer-voix.sh` (et `generer_voix.py`) : enregistre les répliques modifiées de
  `src/lines.json` (GPU NVIDIA, environnement partagé avec Crunch ; voir `docs/voix.md`).
- `publier-site.sh` : copie le jeu dans le dépôt du site ; la mise en ligne se fait depuis ce
  dépôt (voir `README.md`).
