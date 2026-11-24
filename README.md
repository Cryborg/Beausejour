# Hôtel Beauséjour

Horreur en 3D, jouable dans le navigateur (three.js, aucun serveur de jeu).
3 h 12 du matin : le téléphone de ta chambre, la 304, te réveille. Courant coupé, ascenseur en
panne, et les autres clients ne sont plus vraiment des clients. Aveugles, ils chassent au bruit.
M. Sorel, le gérant, te nargue par les téléphones et les haut-parleurs. Ta voiture t'attend au
parking, au sous-sol.

Le jeu reprend les mécaniques de [Crunch](../Crunch) (monstres aveugles, bruit étouffé par les
murs, portes qu'on défonce, objets lancés, caméras de surveillance, voix générées sur GPU).

## Lancer

```bash
./jouer.sh
```

Sous Windows : `jouer.bat` (Python requis). Les modules ES ne se chargent pas en `file://` : le
script sert le dossier en local (`python3 -m http.server`) et ouvre `http://localhost:8765/`.
N'importe quel hébergement statique convient aussi. Ajouter `?debug` à l'URL expose le jeu dans
la console (`window.hotel`). En partie, la touche I (Back à la manette, « − » sur une manette
Nintendo) affiche ou cache la cadence, en images par seconde, et la résolution du rendu qui
la tient.

## Publication

Le jeu est en ligne sur https://wobblebotstudio.com/beausejour/ (lien direct : la page n'est
pas indexée). À chaque mise à jour, deux temps :

```bash
./tools/publier-site.sh
```

copie dans `beausejour/` du dépôt du site (`~/projets/Mes sites/wobblebotstudio.com`, ou
`SITE_DIR`) ce que sert le navigateur : `index.html`, `style.css`, `src/`, `vendor/` et
`assets/` (sans les prompts des textures). C'est la copie de travail qui part : le script
signale ce qui n'est pas commité. Puis, dans le dépôt du site, relire, commiter `beausejour/`
et mettre en ligne :

```bash
python3 tools/deploy.py --dry-run
```

puis sans `--dry-run`. `beausejour/.htaccess`, qui vit dans le dépôt du site, fait revalider le
cache à chaque visite (sans étape de build, les noms de fichiers ne changent pas d'une version
à l'autre) et donne leur type aux `.glb` et `.wasm`.

## L'hôtel

Sept niveaux : le parking (-1), le rez-de-chaussée (hall, réception, PC sécurité, bagagerie,
restaurant) et cinq étages de chambres numérotées autour d'un couloir central (cinq de chaque
côté). Le 5e a trois suites (501, 503, 506) : un salon sur le couloir, et une chambre derrière
une porte intérieure. Chaque étage a sa lingerie, le 5e son local technique.

- **L'escalier** est une vraie cage à deux volées, empilée sur tout l'hôtel : on monte et on
  descend sans écran de chargement ni fondu. Celui du sous-sol est bouché par un amas de meubles.
- **L'ascenseur** ne marche qu'une fois le courant rétabli depuis l'armoire électrique du 5e,
  et ne descend au parking qu'avec la clé de manœuvre.
- **Les téléphones** des chambres appellent n'importe quel numéro (3 chiffres : une chambre ;
  0 : la réception ; 9 : l'extérieur, où l'on tombe toujours sur le gérant). Un téléphone qui
  sonne attire les monstres à 20 m à la ronde, murs compris, à n'importe quel étage : de quoi
  vider un couloir avant d'y passer. Le gérant appelle aussi la chambre où l'on s'attarde ;
  décrocher vite fait taire la sonnerie.
- **Les clés** portent le numéro de leur chambre. Trois chambres sont fermées à clé.

## Ce qu'il faut pour sortir

1. Remettre le courant : le fusible de l'ascenseur (chez le technicien, chambre 307, dont la
   clé est au tableau de la réception) et le code du local technique du 5e.
2. Le code, Nina le dicte au téléphone : la gouvernante s'est barricadée à la 508 (son mot est
   sur le comptoir de la réception). Il est tiré au hasard à chaque partie. Elle dit aussi où
   trouver la clé de la 410, l'appartement du gérant, qui renferme la clé de manœuvre.
3. Le bip du rideau du parking est à la 105. Son double de clé est dans le coffre mural de la
   208, caché derrière un tableau de travers monté sur charnières ; il s'ouvre à l'heure
   affichée par le radio-réveil (tirée au hasard elle aussi).
4. Ascenseur jusqu'au -1, bip, et courir sous le rideau qui se lève dans un vacarme qui fait
   accourir tout le parking.

Le registre de la réception met sur la piste. Le PC sécurité, à côté de l'escalier au
rez-de-chaussée, montre en vision nocturne neuf caméras de tout l'hôtel (couloirs de chaque étage,
hall, lingerie du 4e, parking et sa sortie), chacune avec son étage à l'écran, qu'on oriente et zoome comme dans Crunch : de quoi
repérer les rondes avant de monter. Mourir fait reprendre à l'arrivée sur l'étage (escalier ou ascenseur), avec ce qu'on
porte : les monstres de l'étage retournent à leur poste.

Bruit : marcher s'entend à ~5 m, courir à ~13 m, accroupi (C) presque rien, et moins on va vite,
moins on s'entend (à la manette, un stick à peine poussé avance sans bruit). Chaque mur divise le
bruit par 3, sans l'arrêter (sauf une sonnerie de téléphone). Une porte s'ouvre et se ferme (E),
ça s'entend à 4 m ; fermée, elle étouffe comme un mur et arrête les rondes : un monstre ne la
défonce que s'il accourt vers un bruit qu'elle lui cache. Un objet lancé (clic droit ou G) se brise
et attire les monstres ailleurs.

La lampe de poche a une batterie : allumée, elle tient trois minutes, faiblit et vacille sous
20 %, puis s'éteint. Elle se recharge sur les prises de courant (un voyant vert les signale dans
le noir) : une dans chaque chambre et chaque local, d'autres dans le hall, au bar, au PC
sécurité, à la bagagerie et au parking, dont plusieurs sur la ronde d'un monstre ou à deux pas
d'un client assis. Aucune dans les couloirs : aux étages, il faut entrer dans une chambre. Branchée (E sur la prise), la lampe est éteinte et
passe de 0 à 100 % en vingt secondes, tant qu'on reste à moins de 2,2 m ; s'éloigner, ou
appuyer sur F, la débranche. Une jauge « Lampe » le dit à l'écran. Réglages : `FLASHLIGHT` de
`config.js`.

Tous les monstres ne marchent pas pareil : le boiteux traîne une jambe raide (lent, et on entend
son pied racler), le rampant se hisse sur ses longs bras au ras du sol (à peine audible ; quand il
entend du bruit tout près, il hurle et se cabre un instant avant de bondir, plus vite qu'on ne
marche, moins vite qu'on ne court), le saccadé se fige net puis bondit. Leur démarche est déclarée par monstre (`gait`).
Le client de la 208 dort sur son lit, juste à côté du radio-réveil (`asleep`) : endormi, il
n'entend qu'à 40 % de la portée normale. Accroupi, on passe ; en marchant tout près, il remue
deux secondes, se lève sans se presser et va voir. Après 20 s sans rien entendre, il regagne
son lit et se recouche. Trois clients sont restés assis au rez-de-chaussée (`seated`) : sur le
canapé du salon, dans un fauteuil près de l'ascenseur, sur un tabouret du bar, accoudé au
comptoir. Ils ne dorment
pas et entendent comme les autres ; au premier bruit, ils relèvent la tête, se lèvent en une
seconde et demie et vont voir, puis reviennent s'asseoir après 30 s de calme (`RESTING` de
`config.js`).

Inventaire : une barre en bas de l'écran. À gauche, à part, les objets du scénario (lampe,
clés, fusible, bip) : on ne les choisit pas, ils servent d'eux-mêmes (une clé reste dans sa
serrure, le fusible dans l'armoire). Puis six cases pour les objets à lancer (dix avec le sac à
dos oublié à la bagagerie) : la molette ou les touches 1 à 0 choisissent la case, G lance son objet.

Manette (Bluetooth ou USB, disposition standard). Les commandes suivent l'étiquette des boutons,
pas leur place : sur une manette Nintendo comme la Pro de la Switch, A (à droite) interagit et
B (en bas) accroupit, comme le veut la Switch. Stick gauche pour se déplacer (une petite poussée avance lentement), stick droit
pour regarder, LT maintenue pour courir, B pour s'accroupir, A pour interagir, X pour la lampe,
RT pour lancer, LB et RB (ou la croix) pour l'inventaire, Y pour l'aide, Back pour les images
par seconde, Start pour la pause.
Aux claviers à code, haut et bas choisissent le chiffre, A le tape, X efface, Y valide, B ferme ;
au panneau de l'ascenseur, haut et bas choisissent l'étage (seuls ceux où l'on peut aller
s'allument), A valide ; aux caméras, les gâchettes zooment. Les écrans se parcourent à la croix et A. L'écran cite les
commandes de l'appareil utilisé en dernier ; un monstre qui attrape le joueur fait vibrer la
manette. Le navigateur exige un premier clic ou une touche du clavier sur la page avant
d'autoriser le son : l'écran titre le demande si besoin, ensuite tout se joue à la manette.
Une manette appairée ne se montre au jeu qu'après un appui sur un de ses boutons, la page au
premier plan : l'écran titre affiche alors « Manette connectée ». Sous Linux, si rien ne
s'affiche alors que le système voit la manette (manette Nintendo surtout), Chrome n'a pas le
droit de lire son accès brut (`/dev/hidraw*`, réservé à root) : `sudo apt install
steam-devices` (règles udev des manettes de jeu), puis rallumer la manette et relancer Chrome.

Profils : jusqu'à trois joueurs, chacun avec son nom et sa partie. L'écran titre demande qui
joue ; un emplacement libre accueille un nouveau joueur, qui se nomme avant d'entrer (à la
manette, il garde le nom proposé). Un profil se renomme ou se supprime depuis l'écran titre.

Sauvegarde : automatique à chaque arrivée sur un étage, ou depuis l'écran de pause (Échap),
dans le profil qui joue (la charge de la lampe en fait partie). À l'écran titre, ce profil propose alors de continuer la partie ou d'en
commencer une nouvelle ; les codes tirés au hasard sont gardés avec la partie. Une partie qui ne
se relit pas (format d'une autre version, données abîmées) est signalée à l'écran titre.

## Langues

Le jeu parle français et anglais. Au premier lancement, il prend la langue du navigateur s'il
la connaît, sinon le français ; le bouton « Langue » en bas de l'écran titre (au clavier comme
à la manette) en choisit une autre, qui se garde dans le navigateur pour tous les profils, et
recharge la page. `?lang=en` dans l'adresse impose une langue sans la garder. Une partie
sauvée se reprend dans n'importe quelle langue.

Où vit chaque texte :

- `src/i18n/<langue>.json` : tout ce qui s'affiche (page, HUD, écran titre, objectifs, notes,
  invites, messages, noms des objets, des étages et des pièces, panneaux et textes dessinés
  dans le décor), une clé par texte ; `{nom}` marque ce qui s'insère, `[PadA]` un bouton de
  manette, `<b>` le gras des listes de commandes. `index.html` ne porte que des `data-i18n`.
- `src/lines.json` : les répliques parlées, un texte par langue dans chaque réplique (`fr`,
  `en` : `text` affiché, `say` lu s'il diffère, `pronounce` pour le générateur).
- `assets/voix/<langue>/` : les voix enregistrées et leur `manifest.json`, un moteur par
  langue : Chatterbox pour le français, Qwen3-TTS pour l'anglais. Une réplique sans
  enregistrement à jour passe par la synthèse vocale du navigateur, dans la langue du jeu.

Ajouter une langue :

1. Copier `src/i18n/fr.json` en `src/i18n/<code>.json` et tout traduire (mêmes clés, mêmes
   `{valeurs}`, jamais de tiret cadratin), puis la déclarer dans `LANGUAGES` d'`src/i18n.js`
   (son nom dans la langue même, son code régional).
2. Ajouter à chaque réplique de `src/lines.json` son entrée `<code>` (`text`, et `say` quand la
   synthèse lit mal un mot : « Hotel Bo-say-zhoor »). Le code de Nina se coupe là où la voix
   marque une pause : `codeStart<paire>` (« The door code is twenty-two, ») puis
   `code<paire>` (« Thirty. »).
3. Créer `assets/voix/<code>/manifest.json` (`{}` tant qu'il n'y a pas de voix).
4. Un texte ou une réplique qui manque fait échouer le démarrage, l'erreur à l'écran. Vérifier
   avec `node tools/jouer-partie.mjs --langue <code>` (la partie entière) et
   `node tools/capturer.mjs <dossier> --langue <code>` (les textes du décor, qui ne doivent
   pas déborder).

Générer les voix : `./tools/generer-voix.sh` (toutes les langues) ou `./tools/generer-voix.sh en`
(une seule). Chaque langue a son moteur, dans son propre environnement hors du dépôt : le
français, Chatterbox (`tools/generer_voix.py`, `~/.cache/crunch-chatterbox`, partagé avec
Crunch) ; l'anglais, Qwen3-TTS (`tools/generer_voix_qwen.py`, `~/.cache/qwen3-tts`). Ce qu'ils
partagent (découpage, contrôles Whisper et Praat, manifeste) est dans `tools/voix_commun.py`.
Pour une nouvelle langue, Qwen3-TTS en parle dix : ajouter sa langue à `WHISPER_LANGUAGES` et
ses nombres à `NUMBERS` de `voix_commun.py`, et lui donner un moteur (le plus simple : celui de
l'anglais, paramétré par la langue), puis l'ajouter à `generer-voix.sh`.

## Organisation

- `src/levels.js` : seule source du niveau. Cartes ASCII des sept niveaux, chambres et leur
  aménagement (`ROOM_LAYOUTS`, décrit une fois dans le repère de la pièce), meubles
  (`FURNITURE` : modèle et échelle), accessoires, prises de courant, lumières, monstres, caméras.
  `node tools/verifier-niveaux.mjs` vérifie que tout reste accessible à pied, que la cage
  d'escalier et la gaine sont bien empilées, que les meubles ne bouchent rien ni ne mordent sur
  les murs, et que ce qui est posé en hauteur a un meuble dessous.
- `src/grid.js` : collisions, A*, propagation du son, hauteur du sol dans l'escalier.
  `src/rooms.js` : les pièces déduites de la carte. `src/stairs.js` : la cage d'escalier.
  `src/shafts.js` : ce qui, dans la cage et la gaine d'ascenseur, arrête le passage.
- `src/world.js`, `props.js`, `characters.js`, `textures.js`, `lights.js` : rendu. Les
  textures se dessinent sur canvas à partir d'images générées par l'API image d'OpenAI
  (`assets/textures/`, prompts dans `assets/textures/prompts/`, rangées par
  `tools/convertir-texture.py`). `src/materials.js` : les matériaux, tous physiques (finitions,
  relief tiré des textures). `src/trim.js` : boiseries et moulures le long des murs. `src/lighting.js` : chaque lampe n'éclaire que sa pièce, les plus
  proches projettent des ombres, refaites seulement quand quelque chose bouge à leur portée.
  `src/postprocess.js` : occlusion ambiante, bloom, hautes lumières comprimées.
  `src/resolution.js` : la résolution du rendu, bornée par un budget de pixels et réglée cran
  par cran pour tenir 60 images par seconde (`src/gpu-timer.js` lui donne le temps que la carte
  graphique passe sur une image). `src/frame-rate.js` : la cadence qu'on affiche à l'écran.
  `src/atmosphere.js` : la poussière en suspension dans la lumière ; halos
  des ampoules, lampes qui grésillent au passage d'un monstre et souffle complètent l'ambiance.
  Les normes graphiques et leurs réglages : `docs/graphismes.md`.
- `tools/` : les outils de vérification, en Node sans dépendance, qui font tourner le jeu dans
  Chrome sans interface (socle commun : `tools/chrome.mjs`, vues de référence :
  `tools/vues.json`). `capturer.mjs` prend des captures de vues choisies ; `comparer-rendu.mjs`
  compare pixel à pixel le rendu de la copie de travail à celui d'une révision git, à hasard
  fixe ; `mesurer-rendu.mjs` mesure le temps d'image sur la vraie carte graphique, vue
  immobile ; `mesurer-partie.mjs` mesure la vraie boucle du jeu, joueur qui marche (cadence,
  images en retard, calcul, carte, fil audio, ce qui se prépare en pleine partie) ;
  `chiffrer-rendu.mjs` chiffre ce que coûte chaque poste du rendu dans cette boucle ;
  `comparer-son.mjs` compare échantillon par échantillon ce que rendent deux versions du moteur
  de son, `mesurer-son.mjs` mesure ce que son graphe coûte au fil audio ;
  `jouer-partie.mjs` est un robot qui joue la partie du réveil à la sortie. `monde.mjs` fait
  vivre les monstres d'un étage dans Node, sans rendu, pour les tests de `tests/`
  (`node --test`), qui prouvent les invariants de `CLAUDE.md` (détail dans `docs/regles/`). Quand les lancer et comment les
  lire : `docs/outils.md`.
- `src/models.js` : chargement des modèles 3D de `assets/modeles/` (kits réalistes de
  3dassets.dev en CC0, pour l'essentiel ; voir `assets/modeles/LICENCE.txt`), reteints aux
  couleurs de l'hôtel. `node tools/mesurer-modeles.mjs` donne leurs
  dimensions.
- `src/audio.js` : tout le son est procédural (Web Audio, spatialisé, étouffé par les murs).
  De temps en temps, un bruit lointain de l'hôtel (plancher, gonds, pas à l'étage du dessus,
  tuyauterie, porte qui claque, charpente qui gémit) que les monstres n'entendent pas. Ses
  normes et leurs mesures : `docs/son.md`.
- `src/monster.js`, `walker.js`, `resting.js` : IA des monstres aveugles (errance, ronde ou
  garde, démarche, repos au lit ou sur un siège), sans rendu ni son : elle tourne aussi dans
  Node. `src/monster-view.js` : ce qu'on en voit et entend (corps, animation, souffle, cris).
- `src/story.js` : interactions, énigmes, appels. `src/puzzle.js` : les codes tirés à chaque
  partie. `src/inventory.js` : objets portés. `src/save.js` : profils et sauvegardes (`localStorage`). `src/title-menu.js` : choix du
  joueur et de la langue à l'écran titre. `src/lines.json` : les répliques. `src/game.js` : boucle, états, étages.
- `src/i18n.js` et `src/i18n/<langue>.json` : la langue du jeu et tous ses textes (voir
  « Langues »).
- `src/voice.js` : lecture des voix enregistrées et sous-titres. `tools/` : génération des voix
  (`./tools/generer-voix.sh`, sur GPU NVIDIA : Chatterbox Multilingual pour le français,
  Qwen3-TTS pour l'anglais ; voir `docs/voix.md`).
- `vendor/` : three.js r170 (licence MIT), et dans `vendor/addons/` les modules d'exemple de la
  même version qui chargent les modèles et font le post-traitement (les passes seules, sans
  `EffectComposer` : `postprocess.js` les enchaîne lui-même).
