# Hôtel Beauséjour

Horreur low poly en 3D, jouable dans le navigateur (three.js, aucun serveur de jeu).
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
la console (`window.hotel`).

## L'hôtel

Sept niveaux : le parking (-1), le rez-de-chaussée (hall, réception, PC sécurité, bagagerie,
restaurant) et cinq étages de chambres numérotées autour d'un couloir central (cinq de chaque
côté ; des suites au 5e). Chaque étage a sa lingerie, le 5e son local technique.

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
3. Le bip du rideau du parking est à la 105. Son double de clé est dans le coffre de la 208,
   qui s'ouvre à l'heure affichée par le radio-réveil (tirée au hasard elle aussi).
4. Ascenseur jusqu'au -1, bip, et courir sous le rideau qui se lève dans un vacarme qui fait
   accourir tout le parking.

Le registre de la réception met sur la piste ; le PC sécurité montre les couloirs de tous les
étages. Mourir fait reprendre à l'arrivée sur l'étage (escalier ou ascenseur), avec ce qu'on
porte : les monstres de l'étage retournent à leur poste.

Bruit : marcher s'entend à ~5 m, courir à ~13 m, accroupi (C) presque rien. Chaque mur divise le
bruit par 3, sans l'arrêter (sauf une sonnerie de téléphone). Une porte s'ouvre et se ferme (E),
ça s'entend à 4 m ; fermée, elle étouffe comme un mur. Un objet lancé (clic droit ou G) se brise
et attire les monstres ailleurs ; on en porte quatre au plus.

## Organisation

- `src/levels.js` : seule source du niveau. Cartes ASCII des sept niveaux, chambres et leur
  aménagement (`ROOM_LAYOUTS`, décrit une fois dans le repère de la pièce), meubles
  (`FURNITURE` : modèle et échelle), accessoires, lumières, monstres, caméras.
  `node tools/verifier-niveaux.mjs` vérifie que tout reste accessible à pied, que la cage
  d'escalier et la gaine sont bien empilées et que les meubles ne bouchent rien.
- `src/grid.js` : collisions, A*, propagation du son, hauteur du sol dans l'escalier.
  `src/rooms.js` : les pièces déduites de la carte. `src/stairs.js` : la cage d'escalier.
- `src/world.js`, `props.js`, `characters.js`, `textures.js`, `lights.js` : rendu low poly,
  textures dessinées sur canvas. `src/lighting.js` : chaque lumière n'éclaire que sa pièce.
- `src/models.js` : chargement des modèles 3D de `assets/modeles/` (Poly Pizza en CC0, et
  3DGarden ; voir `assets/modeles/LICENCE.txt`). `node tools/mesurer-modeles.mjs` donne leurs
  dimensions.
- `src/audio.js` : tout le son est procédural (Web Audio, spatialisé, étouffé par les murs).
- `src/monster.js`, `walker.js` : IA des monstres aveugles (errance, ronde ou garde).
- `src/story.js` : interactions, énigmes, appels. `src/puzzle.js` : les codes tirés à chaque
  partie. `src/lines.json` : les répliques. `src/game.js` : boucle, états, étages.
- `src/voice.js` : lecture des voix enregistrées et sous-titres. `tools/` : génération des voix
  (`./tools/generer-voix.sh`, Chatterbox Multilingual sur GPU NVIDIA ; voir `docs/voix.md`).
- `vendor/` : three.js r170 (licence MIT), et dans `vendor/addons/` les modules d'exemple de la
  même version qui chargent les modèles.
