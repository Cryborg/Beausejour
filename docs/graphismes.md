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
- Les ombres ne se recalculent qu'une fois par image : `shadowMap.autoUpdate` est coupé, et
  chaque rendu de la scène qui en a besoin les demande (`shadowMap.needsUpdate`).
- **Zones** : une lampe n'éclaire que sa pièce, la lumière d'ambiance ne porte pas dans les
  pièces noires. Le masque s'applique à tout matériau de `materials.js` (`applyZones`), y
  compris aux objets ajoutés en cours de partie.
- **Reflets d'ambiance** (`buildReflections`, `RENDER.reflections`) : ce que renvoient le
  marbre, le vernis et le métal quand aucune lampe ne s'y reflète. C'est le pendant brillant
  de la lumière d'ambiance : le masque l'éteint avec elle. Sans eux, un métal resterait noir.
  À garder faibles (0,25) : plus forts, ils délavent les murs vus de biais.

## 4. Post-traitement

- La scène ne se dessine jamais droit sur l'écran : `PostProcess` (`src/postprocess.js`) la
  rend en haute dynamique dans une image hors écran, anticrénelée, puis applique l'occlusion
  ambiante, le bloom et la sortie. Les shaders se compilent pour cette image
  (`post.sceneTarget`), pas pour l'écran.
- **Occlusion ambiante** : l'ombre de contact qui pose les meubles au sol et creuse les
  coins. Les objets transparents et la poussière n'y comptent pas.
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
  des lampes) et `ATMOSPHERE` (poussière, halos, souffle). Les finitions sont dans `FINISH`.
- `node tools/capturer.mjs <dossier> <vue>...` prend des captures de vues choisies, à
  comparer avant et après un changement. Il tourne en WebGL logiciel : les images sont
  fidèles, les performances ne s'y mesurent pas.
- **Coût** : ce rendu pèse plus que l'ancien (matériaux physiques, deux rendus de la scène
  par image, douze rendus d'ombre pour deux lampes). Il vise un ordinateur avec carte
  graphique. Pour un appareil modeste, les leviers sont, dans l'ordre : `lampShadows.count`
  à 0, `occlusion.intensity` à 0, `samples` à 0, puis `MAX_PIXEL_RATIO` à 1. Il n'y a pas
  encore de réglage de qualité en jeu.

## Pistes

- Laisser la lumière des lampes à ombre passer par les portes ouvertes (aujourd'hui le masque
  des zones l'arrête, ombre ou pas) : un rai de lumière dans une chambre noire.
- Une carte de rugosité par texture, pour qu'un même pan mêle papier mat et bois verni.
- Un réglage de qualité en jeu, et une version allégée pour mobile.
