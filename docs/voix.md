# Faire jouer des voix de synthèse : la méthode qui marche

Retour d'expérience de Crunch (repris pour Beauséjour), à réutiliser pour tout jeu three.js qui embarque des répliques
pré-enregistrées. Le code est dans `tools/generer_voix.py`, les règles dans `CLAUDE.md`.

## La chaîne

1. **Une seule source pour les répliques** : `src/lines.json`, lu par le jeu (sous-titres) et
   par le générateur. Chaque réplique déclare qui parle (`who`), son ton (`tone`), par où
   (`via`), puis, pour chaque langue du jeu (`fr`, `en`), le texte affiché (`text`), et au
   besoin le texte lu (`say`) et le son exigé (`pronounce`). Les enregistrements d'une langue
   vont dans `assets/voix/<langue>/`, avec leur `manifest.json` ; le jeu lit ceux de sa langue.
   Le générateur n'enregistre que le français (`LANGUAGE` de `generer_voix.py`) : timbres
   Piper, tons, Whisper et contrôle de prononciation sont réglés pour lui. Une langue sans
   enregistrements (l'anglais, pour l'instant, au manifeste vide) passe par la synthèse du
   navigateur, dans sa langue (`utterance.lang`).
2. **Génération hors ligne, sur GPU**, de MP3 versionnés avec un `manifest.json` qui porte une
   signature par réplique. Le jeu ne dépend d'aucun service, et une réplique dont le texte a
   changé sans être réenregistrée retombe sur la synthèse du navigateur.
3. **Contrôle automatique de chaque prise**, et plusieurs prises par réplique (graines
   différentes) : on garde la première qui passe, sinon la meilleure, et on liste les douteuses
   pour une écoute humaine. Un modèle génératif rate une prise sur trois ou quatre ; trier
   coûte moins cher que corriger.

## Ce que Chatterbox Multilingual sait faire, et ce qu'il ne sait pas

- Il copie le **timbre** d'un extrait de référence et imite la **prosodie** (mélodie, débit,
  émotion) des six premières secondes de cet extrait. C'est le levier principal : un extrait
  plat donne des répliques plates.
- Il n'accepte **aucune consigne** d'émotion ni d'intonation en texte. `exaggeration` dose une
  intensité générale. Passer de 0,7 à 1,0 n'a rien changé aux questions.
- Le timbre et la prosodie peuvent venir de **deux extraits différents** : le timbre de
  `prepare_conditionals`, la prosodie des jetons `cond_prompt_speech_tokens` d'un autre extrait.
  Crunch garde le timbre Piper et fabrique, par ton, des extraits de style que Chatterbox
  enregistre lui-même sur des phrases d'amorce écrites dans ce ton (il joue d'après le sens du
  texte).
- La ponctuation compte : « ?? » fait monter la voix plus franchement que « ? » (montée finale
  moyenne de 5,6 demi-tons contre 4,0). `cfg_weight` bas aplatit les questions.
- Une phrase très courte lue seule sort mal ; une question lue avec l'affirmation qui la
  précède prend une mélodie moyenne. D'où le découpage : chaque question dans son morceau,
  les phrases trop courtes accolées à leur voisine.

## Mesurer au lieu de deviner

- **Les mots** : Whisper. Il corrige ce qu'il entend (homophones, mots mal prononcés), donc il
  ne juge pas une prononciation.
- **Les sons** : un reconnaisseur de phonèmes (wav2vec2 espeak) et une expression régulière
  (`pronounce`), par exemple « l y s [ɛe] » pour un « non plus » sans s final.
- **La mélodie** : le détecteur de hauteur de Praat (`praat-parselmouth`), bien plus fiable
  que `librosa.pyin`, qui faisait des sauts d'octave. Tout se compte en demi-tons. Une
  question en français, c'est une montée franche sur la dernière syllabe (5 demi-tons et
  plus), une fin qui reste le point haut, et une voix qui ne descend pas sous son registre
  habituel. Une montée de 1,6 demi-ton passe un contrôle naïf sans s'entendre comme une
  question.
- **Avant de régler un paramètre**, une petite expérience chiffrée (quelques questions, quatre
  à six graines par réglage, avec leurs versions affirmatives pour comparer) tranche en dix
  minutes ce qu'une impression d'écoute ne tranche pas.

## Écueils

- Le GPU d'un portable fait une prise courte en 2 à 7 secondes : une expérience de 300 prises
  dure une demi-heure. Lancer en tâche de fond, viser petit.
- `pkill -f motif` tue aussi le shell qui contient ce motif dans sa ligne de commande.
- La mesure ne remplace pas l'oreille : elle écarte les ratés, puis on écoute les prises
  signalées et les extraits de style du cache.
- Un texte d'une syllabe (« Un. ») fait planter l'analyseur d'alignement de Chatterbox
  (`IndexError` dans `alignment_stream_analyzer`), à toutes les graines : il faut une réplique
  plus longue. Un nombre court seul passe, lui (« Trente. », « Dix. », « Vingt, » : essai de
  novembre 2026) : Nina dicte le code en deux paires de chiffres (« … vingt-deux, trente. »).
  Whisper écrit les nombres en chiffres : le générateur les remet en lettres (`spell_digits`)
  avant de comparer, sinon toute prise passe pour ratée et le contrôle laisse filer une prise
  qui s'emballe (10 s de bredouillis pour « Vingt-deux »). Le générateur compte un plantage comme une prise ratée, s'arrête avec
  un message clair si toutes plantent, et réécrit le manifeste après chaque réplique : un arrêt
  ne fait pas refaire des heures de génération.
- Chatterbox redit parfois la fin d'un morceau (« Tu joues les veilleurs de nuit ? De nuit. »,
  « L'ascenseur ? L'ascenseur. »), surtout après une question courte. Deux mots de trop sur
  vingt laissent la fidélité à 0,94 : la prise passait. Le générateur compare donc aussi les
  lettres entendues à celles du texte (`added_speech`) et rejette tout passage en trop de
  `ADDED_LETTERS` lettres ou plus. Lettres collées et non mots : Whisper découpe à sa façon
  (« Beau Séjour », « Par le tout bas »), et un mot voisin mal entendu (« les » devenu
  « des ») transforme l'ajout en remplacement, qu'une comparaison mot à mot ne voit pas.
- Whisper invente sur un extrait d'une seconde donné à nu : un quart des nombres du code
  (« Quarante. », 0,8 s) ressortaient « Sous-titrage Société Radio-Canada ». Une demi-seconde
  de silence de chaque côté (`WHISPER_PADDING`) le fait transcrire juste.
- Réécouter tout le stock après avoir durci un contrôle : la signature d'une réplique ne
  dépend pas des contrôles, donc rien n'est refait de lui-même. On repasse chaque MP3 dans
  Whisper avec les fonctions du générateur, et on supprime les fautifs pour les faire refaire.

## Une phrase dont un mot change à chaque partie

Le code de Nina est tiré au hasard : dix mille phrases possibles, qu'on n'enregistre pas.
Dire l'amorce puis chaque nombre dans sa propre réplique donnait « Le code, c'est. Soixante.
Soixante-quatre. » : trois fins de phrase, trois silences. Ce qui marche :

- couper la phrase à une pause naturelle, et une seule. L'amorce porte le premier nombre et
  finit par une virgule, qui laisse la voix en suspens (`codeStart60` : « Le code de la porte,
  c'est soixante, ») ; le second nombre clôt la phrase (`code64` : « Soixante-quatre. »). Deux
  cents enregistrements pour dix mille codes ;
- les jouer d'une traite : `Voice.say` prend un tableau de répliques, affiche un seul
  sous-titre et enchaîne les enregistrements sans le silence ni le grésillement qui séparent
  deux répliques ;
- la virgule finale ne fait pas dériver Chatterbox : les cent amorces ont passé les
  contrôles, une seule après retouche (« quatre-vingt-un, » sortait bredouillé à toutes les
  graines, « quatre-vingt un, » dans `say` passe du premier coup) ;
- laisser le jeu poser la pause. Le silence à la fin d'une prise varie de 0 à 0,4 s : d'un
  code à l'autre, le second nombre collait au premier ou traînait. L'encodage coupe donc le
  silence final de chaque fichier, et `voice.js` met la même pause de virgule (`BREATH`)
  entre deux enregistrements d'une phrase.

## État : pas encore satisfaisant à l'oreille

Après les tons, les extraits de style, « ?? » et le contrôle de la mélodie, les questions passent
les mesures mais ne sonnent toujours pas comme des questions à l'écoute (verdict de Franck, en
novembre 2026). Les mesures écartent les ratés, mais ne captent pas ce qui manque. On garde ces
voix pour le moment. Une nouvelle tentative devrait d'abord faire décrire ce qui cloche par une
écoute (débit, accent d'insistance, qualité de voix ?) avant de changer de levier.

## Si Chatterbox ne suffit plus

Qwen3-TTS (Apache 2.0, dix langues dont le français) accepte des consignes de jeu en langage
naturel avec ses modèles VoiceDesign (la voix et le jeu décrits) et CustomVoice (neuf voix
préréglées, aucune française, et le jeu en consigne) ; son modèle de clonage (Base) n'en prend
pas. Essai de novembre 2026 : `tools/essais/qwen3-tts/` (scripts, MP3, `index.html` qui présente
les prises côte à côte, `mesures.json`).

**Protocole.** Huit répliques : trois questions sarcastiques ou moqueuses de Sorel (`shutter`,
`camera`, `safe`), une mielleuse (`wake`), trois répliques paniquées de Nina (`nina`, `ninaBye`,
`ninaAgain`) et son code (`codeStart22` puis `code30`). Modèles 1.7B en bf16, consignes en
anglais (personnage, puis ton, `repliques.json`), graines différentes, prises brutes sans tri.
Cinq pistes : la prise Chatterbox du jeu (triée par le générateur), VoiceDesign (3 graines, et 2
en anglais), CustomVoice (Ryan pour Sorel, Sohee pour Nina, 2 graines), Base clonant une voix de
référence faite par VoiceDesign sur un ton neutre (2 graines), et la piste hybride : la chaîne
du jeu telle quelle, extraits de style faits par VoiceDesign. Mesures sur les MP3 : Whisper
(fidélité), Praat (montée finale d'une question localisée par les horodatages de Whisper ;
elle passe à 5 demi-tons de montée et 1,5 de retombée au plus), étendue de la mélodie (écart
entre les 5e et 95e centiles, en demi-tons) et hauteur médiane de chaque prise.

| Piste | Questions Sorel | Questions Nina | Étendue Sorel | Étendue Nina | Hauteur médiane d'une prise à l'autre (Sorel) |
|---|---|---|---|---|---|
| Chatterbox, prise du jeu (triée) | 4 / 5 | 3 / 4 | 7,3 | 9,0 | 83 à 85 |
| VoiceDesign | 9 / 15 | 3 / 12 | 11,9 | 8,0 | 77 à 91 |
| VoiceDesign, anglais | 4 / 10 | 2 / 8 | 16,0 | 9,3 | 81 à 94 |
| CustomVoice | 5 / 10 | 0 / 8 | 12,6 | 6,7 | 84 à 92 |
| Base (clone d'une voix décrite) | 9 / 10 | 4 / 8 | 11,7 | 10,8 | 89 à 93 |
| Hybride (Chatterbox, styles Qwen) | 4 / 5 | 1 / 4 | 7,2 | 11,8 | 83 à 84 |

Ce qui ressort des chiffres (l'écoute reste à faire par Franck, sur la page de l'essai) :

- **Qwen joue plus large** : sur Sorel, la mélodie couvre 11,7 à 12,6 demi-tons contre 7,3 pour
  Chatterbox, 16 en anglais. Ses questions montent franchement sans tri : 9 sur 15 en
  VoiceDesign, 9 sur 10 en clone (les prises de Chatterbox, elles, sont retenues parmi
  jusqu'à dix essais par morceau).
- **VoiceDesign seul ne convient pas à un jeu** : la voix est réinventée à chaque appel. La
  hauteur médiane de Sorel varie de 14 demi-tons d'une prise à l'autre (plus d'une octave),
  celle de Nina de 7. Le code de Nina, dit en deux enregistrements, enchaînerait deux voix.
- **Base garde la voix** (4 demi-tons d'écart, autant que Chatterbox) et monte ses questions
  aussi bien, sans consigne : le texte suffit à Qwen pour l'intonation d'une question. Mais
  le timbre et le jeu viennent alors de l'extrait de référence, comme chez Chatterbox. La
  référence neutre essayée sort Sorel trop aigu (médiane de 91 demi-tons contre 84 en jeu).
- **CustomVoice n'apporte rien** : voix préréglées étrangères (accent probable), Nina plate
  (étendue de 6,7, aucune question qui monte).
- **Nina reste le point faible partout** : la consigne « terrified, whispering » donne une voix
  haute (médiane de 101 demi-tons, 330 Hz) dont les questions ne montent pas (3 sur 12). Le
  chuchotement efface la mélodie.
- **La piste hybride ne change presque rien** : la chaîne de Chatterbox remet Sorel à 7,2
  demi-tons d'étendue, avec des extraits de style Qwen pourtant plus vivants. À abandonner.
- **Fidélité comparable** : 22 prises VoiceDesign sur 24 au-dessus de 0,90. Ratés propres à
  Qwen : une reprise qui s'emballe (« … trente, le code, oh, yode », 10,5 s), « Encore toi ? »
  mal dit une fois sur deux en clone et CustomVoice, « porte » entendu « part » en clone (accent).
  Le tri automatique du générateur reste donc nécessaire. « Ils grattent » est entendu « Il
  gratte » partout (homophone, fidélité 0,83).
- **Coût** : 4 à 5,5 s de calcul par seconde de voix sur la RTX 5060 du portable (8 Go, GPU
  occupé à 45 % : la boucle autorégressive le bride, sans FlashAttention), environ 4,5 Go de
  mémoire graphique. Les 245 enregistrements du jeu (10 minutes de voix) prendraient près d'une
  heure par passe, plusieurs heures avec le tri ; Chatterbox fait une prise courte en 2 à 7 s.
  Installation à part (`~/.cache/qwen3-tts`, 6,3 Go, `qwen-tts` impose transformers 4.57.3,
  incompatible avec l'environnement de Chatterbox), plus 4,3 Go par modèle 1.7B.

**Suite conseillée.** Si l'écoute confirme que Qwen joue mieux Sorel : essayer « décrire puis
cloner par ton », c'est-à-dire une référence VoiceDesign par personnage ET par ton (le jeu dans
la consigne, voix fixée par la même description et la même graine), clonée par Base pour toutes
les répliques de ce ton, avec le tri du générateur et `pitch` pour régler le registre. Le
générateur garderait sa structure (tons, morceaux, contrôles) en changeant de moteur. Abandonner
la piste hybride et CustomVoice. Pour Nina, aucune piste ne règle les questions : essayer une
consigne de peur sans chuchotement, et décider si ses questions doivent monter. L'anglais ne
gagne pas aux mesures ; à juger à l'oreille avant de traduire les voix.
