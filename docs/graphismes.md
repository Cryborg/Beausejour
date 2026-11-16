# Graphismes : les normes

Ce que le rendu d'Hôtel Beauséjour s'impose, pourquoi, et où ça se règle. Le projet est un
essai, mais il doit servir de base à un vrai jeu : ces normes valent pour la suite. Les règles
à ne pas enfreindre sont rappelées dans `CLAUDE.md` ; ce document donne la méthode.

Le principe : des matières riches ne suffisent pas. Une image se lit comme « des boîtes bien
tapissées » tant que rien ne brille, que rien n'a de relief, que les meubles ne touchent pas
le sol et que les lampes brûlent le plafond. Chaque norme ci-dessous répond à l'un de ces
défauts.

## 1. Matériaux : tous physiques, créés à un seul endroit

- Tout matériau éclairé est un `MeshStandardMaterial` créé par `material()` ou `flat()` de
  `src/materials.js`. Aucun autre module n'en crée : c'est là que se règle la façon dont
  l'hôtel renvoie la lumière. Jamais de `MeshLambertMaterial` (il ne brille pas, c'était le
  rendu de Crunch).
- Une surface se décrit par sa **finition**, une clé de `FINISH` : `matte` (moquette, plâtre,
  béton, tissu), `satin` (peinture, plastique, peau), `varnished` (bois verni, cuir),
  `polished` (marbre, carrelage, céramique, verre), `steel`, `chrome`, `brass`. On choisit une
  finition existante ; on n'écrit pas de rugosité à la main dans un module de décor.
- Ce qui émet sa propre lumière (ampoules, voyants, écrans, ville derrière les vitres) reste
  un `MeshBasicMaterial`, créé là où il sert. Une ampoule allumée dépasse le blanc de l'écran
  (`RENDER.bulbGlow` fois sa couleur) : c'est ce qui la fait rayonner.
- Les modèles 3D gardent le matériau physique de leur fichier, rugosité comprise (voir
  « Modèles » plus bas). Seuls les quelques modèles low poly qui restent (`UNTUNED` de
  `models.js`) prennent la finition satinée : leurs fichiers portent les valeurs par défaut de
  leur exporteur (métal 0,4, rugosité 0,4), qui ne décrivent aucune matière.

## 2. Textures : chacune déclare sa matière

- Une texture dit ce qu'elle représente par l'option `surface` de `canvasTexture` ou
  d'`imageTexture` (`src/textures.js`) : `{ finish, relief, clamp }`. `material({ map })` lit
  cette déclaration : la finition et le relief suivent la texture partout où elle sert.
- Le **relief** est une carte de normales tirée du dessin lui-même (`normalMap`) : la clarté
  tient lieu de hauteur, un joint sombre est un creux. La hauteur est le logarithme de la
  clarté, pour que le relief suive le contraste du motif et pas la teinte à laquelle
  `matchColor` a ramené la surface. Elle se calcule sur une image réduite à 512 px.
- Valeurs de `relief` qui ont fait leurs preuves : 0,9 pour une moquette, 0,7 à 0,8 pour un
  béton, 0,5 pour un bois ou un plâtre, 0,3 pour un papier peint (au-delà, il ressemble à du
  crépi), 0,05 pour un marbre poli (seuls les joints doivent se creuser, pas les veines).
- `clamp: true` pour un dessin qui ne se raccorde pas d'un bord à l'autre (une porte, une
  plaque), sinon son bord prend une fausse pente.
- Limite connue : une tache sombre devient un léger creux. C'est acceptable aux intensités
  ci-dessus ; un dessin qui en souffrirait doit baisser son `relief`.

## 3. Lumière

- **Lampes et lumières sont deux choses** (`src/lighting.js`). Une lampe d'étage (`Lamp` :
  plafonnier, cabine d'ascenseur) n'est qu'une description : position, couleur, intensité,
  zone. La scène possède exactement `LIGHTS_PER_FLOOR` lumières ponctuelles, quel que soit
  l'étage affiché ; `illuminate(étage, œil)` leur fait jouer les lampes de l'étage, à chaque
  image. Leur nombre ne change jamais : aucun shader ne se recompile en changeant d'étage.
- **Ombres** : les `RENDER.lampShadows.count` lampes les plus proches de l'œil projettent des
  ombres (six rendus de l'étage chacune). Leur ombre s'efface avec la distance
  (`lampShadows.fade`) : elle est presque partie quand une lampe plus proche prend sa place.
  Une lampe garde sa lumière à ombre même éteinte, pour qu'un grésillement ne fasse pas
  sauter les ombres des voisines. La torche projette toujours la sienne.
- **Ombres à la demande** : une ombre de plafonnier ne se refait (six rendus de l'étage) que
  s'il le faut. `shadow.autoUpdate` est coupé sur ces lumières ; `illuminate(étage, œil,
  mouvement)` pose `shadow.needsUpdate` quand la lumière vient de prendre une autre lampe (autre
  étage, autre œil, premier rendu), quand un objet mobile est à portée de la lampe
  (`lamp.distance`, à plat) ou l'était au rendu précédent (son ombre est à effacer), ou quand
  quelque chose a changé sans qu'on sache où. `Game.#motionOf` dresse la liste des objets
  mobiles de l'étage à chaque rendu : monstres qui se sont déplacés depuis le rendu précédent
  de l'étage, portes qui pivotent, vantaux de l'ascenseur qui coulissent, rideau du parking
  qui monte, objets lancés en vol. Un monstre sur place (aux aguets, endormi) n'y compte pas :
  s'il remue les bras, son ombre reste figée, c'est accepté. « Tout refaire » : une
  animation du scénario en cours (`Game.tweens`), une interaction du joueur (objet pris,
  levier, code accepté), un étage affiché, une pièce qui apparaît ou disparaît. Un nouvel objet
  qui bouge tout seul s'ajoute à `#motionOf` ; une animation du scénario passe par
  `game.tween`. La torche, elle, refait son ombre à chaque image.
- Le moteur ne calcule les ombres qu'une fois par rendu : `shadowMap.autoUpdate` est coupé, et
  chaque rendu de la scène qui en a besoin les demande (`shadowMap.needsUpdate`).
- **Zones** : une lampe n'éclaire que sa pièce, la lumière d'ambiance ne porte pas dans les
  pièces noires. Le masque s'applique à tout matériau de `materials.js` (`applyZones`), y
  compris aux objets ajoutés en cours de partie. Dans le shader, une lumière d'une autre zone,
  ou hors de portée, est sautée : ni lecture d'ombre ni modèle physique pour elle (le correctif
  de la boucle des lumières ponctuelles, `LIGHTS_BEGIN`). Le démarrage échoue si three.js
  change ce code.
- **Reflets d'ambiance** (`buildReflections`, `RENDER.reflections`) : ce que renvoient le
  marbre, le vernis et le métal quand aucune lampe ne s'y reflète. C'est le pendant brillant
  de la lumière d'ambiance : le masque l'éteint avec elle. Sans eux, un métal resterait noir.
  À garder faibles (0,25) : plus forts, ils délavent les murs vus de biais.

## 4. Post-traitement

- La scène ne se dessine jamais droit sur l'écran : `PostProcess` (`src/postprocess.js`) la
  rend en haute dynamique dans une image hors écran, anticrénelée, puis applique l'occlusion
  ambiante, le bloom et la sortie. Les shaders se compilent pour cette image
  (`post.sceneTarget`), pas pour l'écran.
- La chaîne est tenue à la main, sans `EffectComposer` : la scène se dessine une seule fois,
  dans `sceneTarget` (avec une texture de profondeur, que three.js résout de l'image
  multi-échantillonnée). **Rien d'autre ne s'y dessine** : chaque rendu qui finit dans une
  cible multi-échantillonnée en fait résoudre de nouveau tous les échantillons, couleur et
  profondeur. Les effets travaillent dans `workTarget`, sans anticrénelage ni profondeur :
  l'occlusion y copie la scène et s'y mêle (sortie par défaut de `GTAOPass`), le bloom s'y
  ajoute, la sortie la lit. Occlusion coupée mais bloom actif : la scène y est d'abord copiée.
  Sans effets (caméras de surveillance), la sortie lit `sceneTarget` directement. Un effet
  réglé à zéro saute sa passe.
- **Occlusion ambiante** : l'ombre de contact qui pose les meubles au sol et creuse les
  coins. Elle lit la profondeur de la scène (normales reconstruites depuis elle), sans
  redessiner la scène, à demi-résolution (`occlusion.scale`), sur 8 échantillons
  (`occlusion.samples`) débruités sur 8 (`occlusion.denoise`, 16 par défaut dans three.js :
  pas de grain visible à 8). Ce qui n'écrit pas la profondeur n'y compte pas : vitres, pluie,
  décalcomanies et plaques transparentes, halos, poussière, verres des modèles
  (`depthWrite: false`). Un objet transparent qui ne doit pas y compter coupe donc
  `depthWrite`. Exception voulue : les bouteilles à lancer (opacité 0,85), presque pleines,
  écrivent la profondeur et posent leur ombre de contact.
- **Bloom** : seul ce qui dépasse le blanc rayonne (seuil à 1). On ne baisse pas le seuil
  pour « faire briller » : on rend la source plus lumineuse.
- **Sortie** : compression neutre des hautes lumières (`NeutralToneMapping`). Elle ne touche
  pas aux couleurs en dessous du blanc : les teintes réglées par `matchColor` restent justes.
  Une compression « cinéma » (ACES) les assombrirait et les désaturerait toutes.
- Pas de grain ni de bruit d'image en jeu : ils restent réservés à la vue des caméras, qui
  passe par la même sortie mais sans occlusion ni bloom.
- Un shader écrit à la main (la poussière) écrit dans une image linéaire : une couleur réglée
  pour l'écran s'y convertit (puissance 2,2).

## 5. Architecture : des volumes, pas des dessins

- Ce qui a une épaisseur dans un vrai bâtiment est un volume dans le jeu, pas un motif peint
  sur le mur. `src/trim.js` pose le long de chaque face de mur le profil du style de l'étage
  (`PROFILES`) : plinthe, lambris à panneaux (fond, cadre, champ en relief), cimaise et
  corniche dans l'hôtel, chemin de câbles dans le parking. Le papier peint n'est plus que du
  papier. Sous la torche, le bois verni brille, ses rainures se creusent d'ombre.
- Tout se déduit de la carte : une pièce nouvelle ou un mur déplacé sont habillés sans rien
  déclarer. Le profil s'adapte à la case : allège et imposte d'une fenêtre, linteau d'une
  porte (la corniche passe au-dessus), rien dans la cage d'escalier ni la cabine.
- **Angles** : deux pièces qui se croisent à un angle rentrant superposeraient leurs dessus,
  qui scintilleraient. Celle qui court le long de x s'arrête à la saillie de l'autre ; à un
  angle saillant, elle va jusqu'au bout (`cornerReach`).
- **Hauteurs réservées** : le lambris et sa cimaise s'arrêtent à 0,985 m, sous tout ce qui se
  fixe aux murs (miroirs à 1,0 m, panneau d'ascenseur à 1,09 m, tableau des clés à 1,10 m).
  La corniche commence à 2,84 m, au-dessus des blocs « SORTIE » (2,80 m). Un objet mural
  nouveau doit tenir entre les deux.
- Le chambranle des portes dépasse du mur plus que les boiseries (`CASING`), qui viennent
  buter dessus.
- Les coordonnées de texture des boiseries sont en mètres : leur bois (`panellingTexture`) se
  répète tous les mètres, en miroir, parce qu'un morceau de bois ne se raccorde pas.
- Les plafonniers ont leur rosace de plâtre (`rose` de `FIXTURES`, `lights.js`).
- **Personnages** : des pantins de pièces rigides, mais rondes. Membres à seize côtés, une
  boule à chaque articulation pour combler le pli, torse de section rectangulaire arrondie
  (son devant reste plat pour les boutons, le badge, le tablier), crâne lisse.

## 6. Modèles : des kits réalistes, accordés à l'hôtel

- **Source** : les kits réalistes de 3dassets.dev (CC0), par le serveur MCP `3dassets`. Un
  kit donne une famille cohérente : « Haunted House and Ghost Hunting Kit » pour le mobilier
  ancien (lits, armoires, commodes, télévision à tube, lustre), « Hotel and Resort
  Operations » pour le matériel d'hôtel (chariots, rayonnages, canapé du hall), « Bedroom and
  Living Room Furniture », « Bar, Pub and Brewery Taproom » (comptoirs), « Car Park and Road
  Vehicle Fleet » (voitures). `search_packs` puis `get_pack` listent un kit entier ; son
  manifeste est volumineux, le faire résumer par un sous-agent.
- **Ce qu'on y gagne** : des formes (un lit a ses oreillers, une voiture ses vitres), la
  taille réelle, la face avant vers +z, des matériaux nommés par rôle avec une rugosité
  réglée. **Ce qu'on n'y gagne pas** : la plupart n'ont ni texture ni coordonnées de texture,
  ce sont des aplats. Le relief et la matière viennent donc de la forme et de la lumière, pas
  d'une image. Des modèles photogrammétrés (Poly Haven) iraient plus loin, au prix de
  plusieurs mégaoctets par meuble : ce n'est pas une source du projet à ce jour.
- **Reteinte** (`RECOLOR` de `models.js`) : les kits sont clairs et modernes (blanc, bleu
  canard, chêne clair), l'hôtel est sombre et ancien. Chaque modèle déclare les couleurs de
  ses matériaux par leur nom : acajou pour le bois, bordeaux pour les tissus, laiton pour le
  chariot à bagages. Un même nom (`accent`, `surface`) change de couleur d'un kit à l'autre :
  la reteinte se décide par modèle, jamais par nom seul.
- **Métal** plafonné à 0,8 (`MAX_METALNESS`) : un métal pur ne renvoie que des reflets, trop
  faibles ici pour l'éclairer. **Verre** : la transmission d'un fichier demande à three.js un
  rendu de plus par image ; elle devient une simple transparence.
- **Poser un objet sur un meuble** : la boîte englobante ment. Le plateau d'un comptoir ne
  couvre que le côté client ; le dessus de la pile de draps d'un chariot est sous ses
  montants. Mesurer les pièces du fichier, ou sonder le modèle posé d'un rayon vers le bas.
- **Poids** (novembre 2026) : 7,5 Mo pour tout le dossier, dont 4 Mo pour les quatre
  voitures, de 30 000 triangles chacune. Un meuble pèse de 20 à 230 Ko.
- Il reste quatre modèles low poly (`car-wreck`, `debris`, `grandfather-clock`,
  `portable-lamp`), faute d'équivalent trouvé.

## 7. Régler et vérifier

- Tous les réglages sont dans `RENDER` de `src/config.js` (post-traitement, reflets, ombres
  des lampes, résolution) et `ATMOSPHERE` (poussière, halos, souffle). Les finitions sont
  dans `FINISH`.
- `node tools/capturer.mjs <dossier> <vue>...` prend des captures de vues choisies, à
  comparer avant et après un changement. Il tourne en WebGL logiciel : les images sont
  fidèles, les performances ne s'y mesurent pas. Le sol tire ses dalles au hasard à chaque
  chargement : pour comparer deux versions pixel à pixel, fixer `Math.random` dans la page
  avant le chargement (une graine), en laissant à three.js un flux à part (il en tire pour
  chaque objet créé).

## 8. Performance

**Mesures** (novembre 2026, Chrome sur une puce graphique Intel intégrée, canvas de 2722 ×
1491, avant le chantier ci-dessous) : une image coûtait 52 à 65 ms (15 à 19 images par
seconde).

- L'occlusion ambiante à elle seule : environ 36 ms. La passe `GTAOPass` tournait en pleine
  résolution et redessinait toute la scène pour ses normales.
- La passe de scène (anticrénelage ×4, haute dynamique, 9 lumières ponctuelles et la
  torche) : 17 à 23 ms ; à moitié moins de pixels, 12 ms.
- Côté processeur, 14 ms de JavaScript par image : 3,6 ms pour les 13 rendus d'ombre, 5,8 ms
  pour l'occlusion (un second parcours de la scène, et deux parcours des 8 600 objets des sept
  étages pour cacher puis remontrer les transparents), 4,5 ms pour la scène.
- Un étage de chambres envoyait 860 appels de rendu et 250 000 triangles par passe : toutes
  les chambres étaient dessinées, même derrière leurs portes fermées.

**Ce qui a été fait** en réponse :

- **Une seule passe de scène** : l'occlusion lit la profondeur de la scène au lieu de la
  redessiner, à demi-résolution et sur 8 échantillons (section 4).
- **Lumières sautées** : une lumière d'une autre zone ou hors de portée ne coûte plus le
  modèle physique en chaque pixel (section 3).
- **Ombres à la demande** : une ombre de plafonnier n'est refaite que si quelque chose bouge
  à sa portée, monstre immobile exclu (section 3).
- **Pièces cachées** : le mobilier d'une chambre déclarée (`floor.rooms`) vit dans un groupe
  à elle (`room.group`, enfant de celui de l'étage, sans transformation), dessiné seulement
  si l'œil est dans la pièce (ou sur le seuil d'une de ses portes) ou si l'une des portes qui
  touchent ses cases est entrouverte (`cullRooms` de `world.js`, pour l'œil de chaque vue :
  joueur, caméra de surveillance). Les accessoires de l'étage (`level.props`), les monstres et
  les objets lancés restent dans le groupe de l'étage, toujours dessinés. Un objet qui doit se
  voir porte fermée n'a pas sa place dans un gabarit d'aménagement.
- **Résolution adaptée** (`src/resolution.js`) : le rendu compte au plus
  `RENDER.resolution.pixels` pixels (1080p), sans dépasser `MAX_PIXEL_RATIO` ni la densité
  de l'écran, et un régulateur choisit un cran (`steps` : 1 ; 0,85 ; 0,7 ; 0,6 ; 0,5 du
  rapport permis) pendant que le monde vit. Une image de plus de `ignoreAbove` (0,25 s)
  n'est pas comptée (onglet en arrière-plan, compilation) : à 0,1 s, une machine sous 10
  images par seconde voyait toutes ses images ignorées et ne baissait jamais. Une taille en
  pixels (les grains de poussière) se rapporte à la hauteur du canvas, qui suit le cran. Ses
  règles ont été refaites au troisième passage, plus bas.

**Mesures après ces changements** (novembre 2026, même machine, canvas de 1907 × 1153, soit
2,2 millions de pixels) : une image coûte 21 à 24 ms au lieu de 52 à 65, le JavaScript 3 à
5 ms au lieu de 14. Dans le couloir du 2e : scène 11,6 ms, calcul de l'occlusion 6,5 ms,
mélange de l'occlusion 1,9 ms, bloom 3,1 ms, sortie 0,4 ms. D'où un second passage :

- **Plus rien dans la cible anticrénelée après la scène** : mélanger l'occlusion y coûtait
  1,9 ms contre 0,2 ms dans une cible sans anticrénelage, le bloom 3,1 ms contre 1,1 ms ; une
  copie plein écran coûte 0,3 ms. D'où `workTarget` (section 4).
- **Débruitage de l'occlusion sur 8 échantillons** au lieu de 16 : le calcul passe de 6,5 à
  3,9 ms.

**Mesures finales** (novembre 2026, même machine, même canvas) : une image coûte 15 à 18 ms
(hall 15,9 ; couloir du 2e 17,8 ; chambre à la torche 14,8 ; parking 15,5), le JavaScript 3 à
4 ms. Refaire toutes les ombres des lampes n'ajoute pas 1 ms. Un cran plus bas (0,85), le
couloir tombe à 12,7 ms ; deux crans (0,7), à 9 ms. La vraie boucle du jeu, monde vivant,
coûte autant : 15 à 18 ms.

**Troisième passage : tenir 60 images par seconde** (novembre 2026). Les mesures ci-dessus
sont celles d'une vue immobile. Dans la vraie boucle, joueur qui marche, le jeu restait entre
46 et 58 images par seconde, avec des à-coups. Ce que la mesure de la boucle a montré, et la
réponse :

- **Le régulateur ne visait pas 60.** Une image coûte 16 à 21 ms à la carte en mouvement à
  pleine résolution, et il ne descendait que sous 48 images par seconde : le jeu restait
  juste au-dessus, saccadé. Il vise maintenant `target` (60) et juge par fenêtres d'une
  seconde : sous 95 % deux fenêtres de suite, un cran plus bas ; à 98,5 % quatre fenêtres de
  suite, un cran plus haut. Deux garde-fous. Une descente doit rapporter 4 % d'images en
  plus, sinon la résolution n'y est pour rien (écran à 50 Hz, navigateur bridé à 30 images
  par seconde, processeur) : il remonte, tient la cadence atteinte pour le plafond de la
  machine et n'y revient pas avant un délai. Et il ne remonte
  que si la carte tiendrait le cran du dessus avec 20 % de marge : `src/gpu-timer.js` mesure
  le temps qu'elle passe sur une image (extension `EXT_disjoint_timer_query_webgl2`), qu'il
  rapporte aux pixels de ce cran. Sans cette mesure, il retente à l'aveugle, après un délai
  qui double à chaque échec (60 s, 120 s, 240 s...).
- **Les matrices de sept étages à chaque image.** three.js recompose à chaque rendu la
  matrice de tous les objets de la scène, cachés ou non : 8 600 objets, 17 à 22 % du temps du
  fil principal (`updateMatrixWorld`). Le groupe d'un étage ou d'une pièce cachés ne les
  tient plus (`SleepingGroup` de `world.js`) : 3 %.
- **Des compilations et des envois en pleine partie.** `renderer.compile` ne parcourt que ce
  qui est visible, n'envoie aucune texture et ignore les passes d'ombre : en arrivant sur un
  étage ou en ouvrant une pièce, des dizaines de textures partaient à la carte (des images de
  40 à 50 ms, suivies de 100 ms d'attente), et un programme d'ombre se compilait en jeu
  (30 à 40 ms). `Game.#warmUp` rend chaque étage en entier une fois au chargement, tout ce
  qui est caché rendu visible, test du champ de vision suspendu, ombres comprises. Il prend
  3,5 s sur la puce Intel (`hotel.warmUpMs`) : le chargement passe de 4,7 à 5,5 s, ce que la
  partie ne paie plus.
- **Les ombres des murs.** Les murs sont les seuls maillages instanciés, et three.js dessine
  toutes les ombres avec un matériau partagé : il changeait de programme en passant des murs
  au reste, deux fois par passe, et en recompilait en jeu quand le programme quitté n'était
  plus tenu. Les murs ont leurs matériaux d'ombre (`WALL_SHADOW`).
- **L'ombre de la torche éteinte.** Elle était refaite à chaque image, intensité nulle
  comprise. Elle se demande maintenant (`Player.requestFlashlightShadow`).

**Mesures dans la vraie boucle** (novembre 2026, puce Intel, fenêtre de 1920 × 1080, joueur
qui marche vingt secondes par étage, machine au calme, avant et après dos à dos) :

| | avant | après |
|---|---|---|
| Cadence | 57 à 59 images/s, cran 1 | 60,0 images/s, cran 2 |
| Images en retard (plus de 17,5 ms) | 13 à 30 % | 0 % une fois le cran trouvé |
| Pire image | 63 à 97 ms | 17,2 ms |
| Calcul du fil principal par image | 5,6 à 6,7 ms | 3,7 à 4,2 ms |
| Textures envoyées, programmes compilés en jeu | des dizaines, un | aucun |

Sur cette puce, 60 images par seconde tiennent au cran 2 (70 % du rapport permis, soit
1344 × 756 pour une fenêtre de 1920 × 1080) : au cran 1, la carte passe 11 à 12 ms sur une
image, 15 ms pour une sur vingt, et une image sur cinq arrive en retard.

**Ce que coûte chaque poste dans la vraie boucle** (couloir du 2e sous courant, canvas de
1977 × 1112, machine occupée : image de 21 ms). Mesuré en alternant « avec » et « sans »
plusieurs fois de suite, cadence sans plafond, et en comparant les médianes, pour que la
dérive de la machine s'annule (`node tools/chiffrer-rendu.mjs`) : occlusion ambiante 4,7 ms ;
anticrénelage à 4 échantillons 3,0 ms (1,4 ms de plus qu'à 2) ; poussière 0,6 ms ; bloom
0,5 ms ; un cran de résolution 5 ms. Le vignettage et l'interface, dessinés par la page
au-dessus du canvas, ne coûtent rien de mesurable, même quand la peur fait varier le
vignettage à chaque image.

**Comment mesurer** : pas avec `requestAnimationFrame`, que le navigateur bride dès que la
fenêtre n'est pas au premier plan. Arrêter la boucle (`renderer.setAnimationLoop(null)`),
exécuter trente rendus à la suite, puis forcer la carte graphique à finir par une lecture
d'un pixel (`gl.readPixels`) : le temps écoulé divisé par trente est le coût d'une image.
`gl.finish()` seul ne suffit pas dans Chrome. Vérifier d'abord quelle carte sert
(`WEBGL_debug_renderer_info`) : sur un portable à deux cartes, Chrome prend l'intégrée.

Une vue immobile ne dit pas tout : la cadence se juge dans la vraie boucle, joueur qui
marche, en relevant image par image l'intervalle, le temps de calcul, le temps de la carte
(celui que lit le régulateur, `hotel.gpuTimer`), ce qui se compile et s'envoie
(`renderer.info.programs`, `renderer.info.memory.textures`), et un profil du fil principal
(protocole de débogage, domaine `Profiler`) : c'est `node tools/mesurer-partie.mjs`. Une
machine partagée fausse tout : mesurer deux versions dos à dos, et alterner pour chiffrer un
poste (`node tools/chiffrer-rendu.mjs`). Le mode d'emploi des deux : `docs/outils.md`.

**Leviers restants**, pour remonter d'un cran sur une puce intégrée ou pour un appareil plus
modeste encore, par gain décroissant : l'occlusion ambiante (4,7 ms : `occlusion.intensity` à
0, ou une occlusion moins chère), l'anticrénelage (`samples` à 2 : 1,4 ms), `lampShadows.count`
à 0, un dernier cran de résolution plus bas. Il n'y a pas encore de réglage de qualité en
jeu. Le régulateur repart de la pleine résolution à chaque chargement et met quelques
secondes à trouver son cran : retenir le dernier cran tenu sur la machine les épargnerait.

## Pistes

- Laisser la lumière des lampes à ombre passer par les portes ouvertes (aujourd'hui le masque
  des zones l'arrête, ombre ou pas) : un rai de lumière dans une chambre noire.
- Une carte de rugosité par texture, pour qu'un même pan mêle papier mat et bois verni.
- Un réglage de qualité en jeu, et une version allégée pour mobile.
