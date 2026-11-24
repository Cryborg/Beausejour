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
| Fluidité, à-coups, tout ce qui touche à la boucle de jeu (rendu, logique, son) | `node tools/mesurer-partie.mjs` |
| Ce que coûte un poste du rendu (avant de l'alléger) | `node tools/chiffrer-rendu.mjs` |
| Moteur de son (`src/audio.js`) censé ne rien changer à l'oreille | `node tools/comparer-son.mjs`, puis `node tools/mesurer-son.mjs` |
| Tout ce qui touche au coût du son | `node tools/mesurer-son.mjs` |
| Nouveau modèle 3D | `node tools/mesurer-modeles.mjs <identifiant>`, puis `verifier-niveaux.mjs` |
| Répliques (`src/lines.json`) | `./tools/generer-voix.sh` (voix françaises), puis `node tools/jouer-partie.mjs` dans chaque langue |
| Texte affiché, traduction (`src/i18n/<langue>.json`, `index.html`) | `node tools/jouer-partie.mjs`, puis `--langue en` (et chaque autre langue) ; `node tools/capturer.mjs --langue en` pour les textes du décor |

## Le socle commun

- `tools/chrome.mjs` : un serveur statique en Node (port libre de 127.0.0.1, sans cache), un
  Chrome sans interface piloté par son protocole de débogage (profil temporaire effacé à la
  fermeture, console de la page relevée), le hasard à graine fixe, les vues et ce qu'il faut
  exécuter dans la page pour en montrer une ou pour lancer la partie (`START_GAME`), les
  options et l'avertissement de charge des outils de mesure. Tout outil qui ouvre le jeu
  passe par lui, et l'ouvre dans une langue imposée par l'adresse (`gamePage`, `?lang=fr` par
  défaut) : celle de Chrome ne décide de rien. `START_GAME` presse les boutons de l'écran
  titre par leur place, pas par leur texte : il marche dans toutes les langues.
- `tools/partie.mjs` : ce que partagent les deux outils qui mesurent en pleine partie
  (`mesurer-partie.mjs`, `chiffrer-rendu.mjs`) : la partie lancée avec des monstres
  inoffensifs, le cran du régulateur figé, l'arrivée sur un étage, le courant et la torche,
  les statistiques.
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
le code, ou l'on change la règle dans `CLAUDE.md` et `docs/regles/invariants.md` en même temps
que son test, jamais le test seul. Un écart constaté entre le jeu et sa règle écrite, laissé à trancher, se garde en test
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

`node tools/capturer.mjs <dossier> [--graine <n>] [--langue <code>] [vue...]` : une capture `<dossier>/<nom>.png`
par vue (toutes les vues de référence sans argument), en 1280 × 720, WebGL logiciel. La partie
n'est pas lancée : écran titre masqué, monstres posés à leur poste (couchés ou assis pour ceux
qui se reposent), rien ne bouge.
`--graine` fixe `Math.random` (sinon les taches, dalles et teintes changent d'une capture à
l'autre). `--langue` choisit la langue des textes dessinés dans le décor (enseignes, panneaux,
post-it, feuille « HORS SERVICE »), `fr` par défaut. Les erreurs de la console sont affichées.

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

## `mesurer-partie.mjs` : la vraie boucle du jeu

`node tools/mesurer-partie.mjs [--parcours secours,hall,etage] [--secondes 20] [--cran <n>] [--profil] [--retard <pourcent>] [--taille 1920x1080] [--densite 1] [--nvidia] [--json <fichier>] [--url <adresse>] [--dossier-jeu <dossier>]`

Avant de conclure sur la fluidité, et après tout ce qui touche à la boucle de jeu : rendu,
logique, son, régulateur de résolution, chargement d'un étage. Une vue immobile
(`mesurer-rendu.mjs`) ne montre ni les images en retard, ni ce qui se prépare en pleine
partie, ni le coût de la logique et du son. Une minute et demie pour les trois parcours.

La partie est lancée par l'écran titre, sur la vraie carte graphique, son compris (muet à la
sortie de Chrome). Par parcours, le joueur arrive sur l'étage, attend une seconde, puis marche
`--secondes` s d'une case atteignable à une autre : touche avancer tenue, cap tourné vers la
case suivante du chemin de l'A* du jeu, portes fermées ouvertes en chemin. Les cibles sont
tirées à graine fixe (les mêmes trajets d'une exécution à l'autre, au temps près). Les
monstres vivent et accourent, mais n'attrapent personne. Les parcours :

- `secours` : le 3e, sans courant, torche allumée ;
- `hall` : le rez-de-chaussée, courant rétabli, torche éteinte ;
- `etage` : le 2e, courant rétabli.

Ils se jouent dans cet ordre quel que soit celui de `--parcours` : une fois le courant rétabli,
le secours ne revient pas. L'outil change d'étage par la reprise après une mort (le seul moyen
public du jeu), ce qui remet aussi les monstres de l'étage à leur poste.

Il enveloppe ce que le jeu appelle une fois par image : `hotel.clock.getDelta` (début),
`hotel.post.render` (rendu), `hotel.gpuTimer.read` (temps de la carte, celui que lit le
régulateur), `hotel.regulator.update` ou `idle` (fin). Il ne crée aucune requête de temps sur
la carte : le chronomètre du jeu lui céderait la place, et le régulateur jouerait à l'aveugle.
Il n'y a pas de graine sur `Math.random` : le hasard à graine fixe du socle remonte la pile
d'appels à chaque tirage, ce qui fausserait les temps.

Lecture, par parcours :

- la cadence, le cran du régulateur à la fin et chacun de ses changements (instant, de quel
  cran à quel cran) ;
- moyenne, médiane, p95, p99 et pire de l'intervalle entre images, du calcul du fil principal
  par image (du début de l'image à la fin du régulateur), dont le rendu (`post.render`) et
  dont la logique (le reste : monde, son, lampes à éclairer), du temps de la carte par image,
  et de la part du budget du fil audio qu'il consomme (relevée toutes les 200 ms par le
  protocole de débogage, `WebAudio.getRealtimeData`) ;
- les images en retard, plus de 1,05 fois le temps d'une image à la cadence visée
  (`RENDER.resolution.target`) : sur tout le parcours, et depuis le dernier changement de cran,
  ce que vit le joueur une fois le régulateur posé ;
- l'intervalle des rappels du fil audio et son écart-type, le tampon du contexte
  (`baseLatency`) ;
- ce qui s'est préparé en pleine partie : programmes compilés (`renderer.info.programs`) et
  textures envoyées (`renderer.info.memory.textures`) depuis l'état relevé à l'arrivée sur
  l'étage, avec l'instant ;
- les cinq pires images, chacune avec le calcul de l'image d'avant et le dernier repère posé
  par l'outil (départ d'un trajet, porte ouverte, changement de cran, préparation), et les
  tâches longues que voit le navigateur.

`--profil` ajoute le profil du fil principal (domaine `Profiler`, un échantillon toutes les
200 µs) : la part du temps occupée, les vingt fonctions au plus fort temps propre, le temps
cumulé des fonctions du jeu (`src/`), et le contenu de chaque tâche de plus de 28 ms.
`--cran` fige le cran du régulateur (toutes ses fractions valent celle de ce cran : il change
encore de rang, plus de résolution). `--retard 2` fait échouer l'outil si, sur un parcours, plus
de 2 % des images arrivent en retard depuis le dernier changement de cran. `--json` écrit tout,
image par image exceptée, pour comparer avant et après. `--dossier-jeu` mesure un autre dossier
que le dépôt (un export d'une révision, `git archive`) : deux versions dos à dos.

Sortie 1 sur rendu logiciel, erreur de console, partie qui ne démarre pas ou quitte l'état
`play` (l'état est dit), aucune image relevée (le jeu n'appelle plus ce que l'outil enveloppe :
il les nomme), programme compilé ou texture envoyée en pleine partie (la norme « Rien ne se
prépare en pleine partie » de `CLAUDE.md`), `--retard` dépassé. Une version du jeu sans
`hotel.gpuTimer` se mesure quand même (carte « non mesurée ») ; sans
`RENDER.resolution.target`, les retards ne sont pas comptés et `--retard` échoue.

Repères (16 novembre 2026, puce Intel, fenêtre 1920 × 1080, machine au calme) : 60,0
images/s au cran 2, aucune image en retard une fois le cran trouvé, calcul de 3,7 à 4,2 ms par
image dont rendu 2,9 à 3,4 ms, carte 9 ms, fil audio à 9 à 11 % de son budget (pointes à
19 %), rien de préparé en pleine partie. La révision d'avant le préchauffage des étages
(`a9e336a`) envoie des dizaines de textures et compile un programme en arrivant sur chaque
étage : l'outil sort en erreur. Un changement de cran coûte une image de 50 à 60 ms (le
redimensionnement des cibles du rendu, vu au profil) : il se voit parmi les pires images.

Limites : sans interface, pas de vraie synchronisation à l'écran. Les retards y sont continus
(une image de 18 ms est en retard de 1 ms), alors qu'un vrai écran les arrondit à une image
entière. Le joueur ne joue pas le scénario : ni téléphone, ni cinématique, ni caméra de
surveillance. Une machine partagée fausse tout, la carte comme le fil audio : la charge est
affichée (avertissement au-dessus de 2), mais pour juger un changement, mesurer les deux
versions dos à dos (`--url`, ou `--dossier-jeu` sur un export).

## `chiffrer-rendu.mjs` : ce que coûte chaque poste dans la vraie boucle

`node tools/chiffrer-rendu.mjs [--vue couloir] [--tours 6] [--cran 0] [--taille 1920x1080] [--densite 1] [--nvidia] [--url <adresse>] [--dossier-jeu <dossier>] [poste...]`

Avant d'alléger le rendu, pour savoir quel poste coûte quoi, composition de la page comprise.
La partie est lancée, le joueur immobile à une vue de référence (`tools/vues.json`, ou une vue
écrite comme pour `capturer.mjs` ; `couloir` par défaut), avec le courant et la torche qu'elle
demande, les monstres figés à leur poste, le cran du régulateur figé, la cadence sans plafond
(`--disable-frame-rate-limit`, `--disable-gpu-vsync`). Pour chaque poste, `--tours` fois de
suite, on l'enlève et l'on compte les images une seconde, puis on le remet et l'on recompte ;
on compare les médianes du temps d'une image (1000 / cadence). L'alternance annule la dérive
d'une machine partagée. Une demi-minute par poste.

Les postes (table `POSTS` en tête de l'outil) : `occlusion`, `bloom`, `poussiere`, `torche`,
`anticrenelage` (4 échantillons contre 0), `anticrenelage-contre-2` (4 contre 2), `un-cran`
et `deux-crans` de résolution sous le cran figé, `reflets`, `monstres`, `interface`
(vignettage et HUD, dessinés par la page au-dessus du canvas) et `peur-animee` (le vignettage
qui varie à chaque image).

Lecture, par poste : le temps d'une image avec et sans (médianes), le coût (médiane des écarts
tour à tour) et la dispersion de ces écarts (le plus grand moins le plus petit). Une dispersion
plus grande que le coût : « non concluant », le chiffre ne vaut rien, à reprendre au calme ou
avec plus de tours. Mesure seulement : sortie 1 sur rendu logiciel ou erreur de console.

Repères (couloir du 2e sous courant, puce Intel, novembre 2026) : occlusion 4,7 ms,
anticrénelage 3,0 ms (1,4 ms de plus qu'à 2 échantillons), poussière 0,6 ms, bloom 0,5 ms, un
cran de résolution 5 ms ; l'interface, même animée par la peur, rien de mesurable.

Limites : une vue immobile dans une partie qui tourne, pas une promenade ; ce qu'un poste
coûte ailleurs (une autre vue, un autre cran) peut différer. Sans interface, la composition de
la page n'est pas celle d'un vrai écran. Une machine très chargée rend tout « non concluant » :
c'est voulu.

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

`node tools/jouer-partie.mjs [--mortel] [--graine <n>] [--langue <code>] [--logiciel] [--dossier-jeu <dossier>]`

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

`--langue` (`fr` par défaut, `en`) joue la partie dans une autre langue. Le robot ne connaît
aucun texte : il demande à la page ceux qu'il attend (`t` d'`i18n.js`, « Prendre la lampe de
poche », « Take the flashlight ») et en tire les motifs où lire les codes. Une traduction qui
casse une étape (un libellé qui en double un autre, un code que le message ne montre plus) le
fait échouer. Après toute retouche d'un texte ou d'une réplique, il se lance dans chaque langue.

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
  Une voix qui manque (404 sur un MP3 cité par `assets/voix/<langue>/manifest.json`) est une erreur de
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
- `generer-voix.sh` (et `generer_voix.py`) : enregistre les répliques françaises modifiées de
  `src/lines.json` dans `assets/voix/fr/` (GPU NVIDIA, environnement partagé avec Crunch ;
  voir `docs/voix.md`).
- `publier-site.sh` : copie le jeu dans le dépôt du site ; la mise en ligne se fait depuis ce
  dépôt (voir `README.md`).

## Déboguer dans le navigateur

- `./jouer.sh`, puis jouer. `?debug` expose le jeu dans la console (`window.hotel`) :
  `hotel.player.teleport(x, z, yaw)`, `hotel.floor.monsters`, `hotel.emitNoise({ x, z }, rayon)`,
  `hotel.floors[i]` (rang 0 : parking).
- En pilotant un navigateur : un onglet en arrière-plan ne reçoit plus `requestAnimationFrame`,
  la capture de la souris n'y tient pas. Le navigateur intégré de l'app Claude n'a pas WebGL :
  passer par Chrome, ou, si l'extension ne répond pas, par `node tools/capturer.mjs` (Chrome
  sans interface, WebGL logiciel : captures de vues choisies, courant rétabli, jeu immobile).
  Après une modification, redemander les modules par
  `fetch('/src/<module>.js', { cache: 'reload' })`, puis recharger la page.
- `window.top` est réservé par le navigateur : ne pas nommer ainsi une aide de débogage.
- Pour afficher un autre étage depuis la console : changer `hotel.floor` et la visibilité des
  groupes (`f.group.visible`). Le jeu éclaire `hotel.floor` de lui-même à chaque image.
- Un monstre ne prend son poste qu'à sa première mise à jour, qui demande le son : hors
  partie, il reste invisible à l'origine. `capturer.mjs` pose son corps lui-même (couché ou
  assis pour un monstre au repos).
- Vérifier la syntaxe sans navigateur : `node --input-type=module --check < src/fichier.js`.
