# Invariants de gameplay : le texte intégral

`CLAUDE.md` en garde la forme courte, sous les mêmes numéros (les tests de `tests/` les citent
par ces numéros). À lire avant de toucher au monde des monstres (`monster.js`, `walker.js`,
`grid.js`, `resting.js`, `shafts.js`, réglages `MONSTER`, `MONSTER_GAITS`, `RESTING`,
`PASSING`, `WALL_DAMPING`, `PHONE`, `NOISE`), aux portes, au son des bruits, aux modales, aux
répliques, ou à un lit, un siège ou un comptoir. Un test qui casse dit qu'une règle écrite ne
tient plus : on corrige le code, ou on change la règle ici (et sa forme courte dans
`CLAUDE.md`) avec le test, jamais le test seul.

1. Les monstres sont aveugles : ils ne connaissent **jamais** la position du joueur, seulement
   celle du bruit qu'ils suivent (`Monster.hear`) : de deux bruits, le plus fort pour eux (portée
   sur distance, murs compris), tant que son souvenir ne s'est pas effacé : il reste entier
   `MONSTER.noiseFade` s, puis disparaît. Plus long que l'intervalle des sonneries, il fait
   qu'un téléphone qui sonne près d'un monstre couvre la porte qu'on referme sur lui.
   Pas de détection par la vue ni par la distance, sauf le contact (`MONSTER.catchDistance`),
   qui tue. Ils ont un corps de rayon `WALKER_RADIUS`, qui ne mord jamais sur un mur, un battant
   fermé ni le décor (`resolveCircle` à chaque pas de `PathWalker`, même hors de l'axe) : deux
   monstres ne se chevauchent pas (`keepApart`), et celui qui ne peut atteindre sa dernière
   case, occupée par un autre, s'arrête à côté. Leurs chemins suivent l'axe des cases : deux qui
   se font face serrent chacun leur droite (`PASSING`, `lane` de `PathWalker`), hors des portes
   et de l'escalier, pour se croiser dans un couloir d'une case. Si le passage est vraiment trop
   étroit, celui qui piétine le premier (`MONSTER.stuck`) fait demi-tour : sa ronde à rebours,
   ou une case atteignable derrière lui ; il abandonne alors le bruit qu'il suivait. Ses voisins
   repartent de zéro pour juger s'ils avancent, pour ne pas céder à leur tour (`yielded`, traité
   par `keepApart`).
2. Chaque mur traversé divise un bruit par 3 (`WALL_DAMPING`) sans jamais l'arrêter : sa portée
   pour les monstres, son volume pour le joueur. Seule exception voulue : la sonnerie d'un
   téléphone porte à `PHONE.radius` mètres à travers les murs (`throughWalls`), sur l'étage du
   téléphone. Le mobilier ne bloque ni le son ni la vue. Une porte fermée compte comme un mur,
   mais à son seul battant, au milieu de l'embrasure de 2 m (`solidBox`, `wallsBetween` de
   `grid.js`) : on se tient dans l'embrasure d'un côté ou de l'autre, et un contact à travers
   elle ne tue pas. Son état vit dans la grille (`Grid.setDoorClosed`, `unlock`). Un monstre ne
   défonce une porte fermée que s'il accourt vers un bruit et qu'elle est sur son chemin
   (`Monster.hunting`) ; jamais une porte verrouillée. En ronde, il ne passe que par les portes
   ouvertes (`Monster.roamable`) : une porte fermée devant lui le fait repartir ailleurs. Dans
   l'embrasure d'une porte fermée (refermée sur lui, ou un voisin l'y a poussé), il reste de son
   côté du battant : ses chemins partent de la case de ce côté (`PathWalker.goTo`), et s'il
   accourt vers un bruit de l'autre côté, il repasse par la porte et la défonce.
3. Tout ce que le joueur doit atteindre reste accessible à pied, et un monstre qui accourt vers
   un téléphone trouve un chemin. Après toute modification d'une carte, d'un aménagement ou d'un
   meuble : `node tools/verifier-niveaux.mjs` (Node 22 ou plus). Il lit les empreintes des
   modèles dans leurs fichiers GLB, comme le jeu. La 508 (Nina) ne s'ouvre jamais : seul le
   téléphone la joint. Chaque étage doit être d'un seul tenant depuis l'escalier : un meuble qui
   mord sur l'axe d'un couloir (à moins de `WALKER_RADIUS`) le coupe pour les monstres, même si
   le joueur, lui, passe. Même règle dans une pièce meublée : les axes des cases restent libres
   jusqu'au téléphone. Enfin, aucune empreinte de meuble ne mord sur un mur (le vérificateur
   compare toute l'empreinte aux cases pleines, à 5 cm près).
4. Les modales : texte intégral dans `CLAUDE.md`.
5. Une seule réplique à la fois : texte intégral dans `CLAUDE.md`.
6. Un monstre au repos (`asleep` dans un lit, `seated` sur un siège ; `RESTING` de `config.js`,
   états `rest`, `stir`, `rise`, `settle` de `monster.js`) se repose sur le meuble le plus
   proche de sa case : un lit (`bed` de `FURNITURE`) ou un siège (`seat` : `front`, il s'en
   lève par devant ; `side`, il en descend sur le côté, comme d'un tabouret de bar). Il se met
   debout à 35 cm du bord du meuble, et ce point doit tomber dans sa case, qui doit rester
   franchissable (son centre à plus de `WALKER_RADIUS` de tout meuble) : le bord avant d'un
   canapé s'arrête donc à 30 cm au moins du centre de la case où l'on se lève, et la table
   basse aussi. Sinon le jeu refuse de démarrer, le nom du monstre dans le message. Assis, il a
   les pieds au sol : la pente de ses cuisses se règle sur la hauteur de l'assise, mesurée sur
   le modèle là où il pose le bassin (`topAt` de `world.js`, `edgePose` de `characters.js`).
   Sur un tabouret (`side`), il est accoudé au comptoir qui lui fait face, le premier meuble
   devant le siège (`counterAhead` de `resting.js`) : son bord à 60 cm au plus du milieu du
   tabouret, sinon le jeu refuse de démarrer (45 cm au bar : les genoux ne le touchent pas),
   son plateau au haut de son empreinte. Le buste se penche de ce qu'il faut, coudes et mains
   restent fixés au plateau (`restArmsOnCounter`), et pour se lever il en retire d'abord les
   bras : rien ne passe dans le comptoir.
