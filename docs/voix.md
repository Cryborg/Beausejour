# Faire jouer des voix de synthèse : la méthode qui marche

Retour d'expérience de Crunch (repris pour Beauséjour), à réutiliser pour tout jeu three.js qui embarque des répliques
pré-enregistrées. Le code est dans `tools/` (`voix_commun.py`, puis un moteur par langue :
`generer_voix.py` pour le français, `generer_voix_qwen.py` pour l'anglais), les règles
ci-dessous (`CLAUDE.md` les résume).

## Les règles du projet

À lire avant de toucher aux répliques (`src/lines.json`), à leur génération ou à leur lecture
(`voice.js`).

- Générées hors ligne sur GPU NVIDIA par `./tools/generer-voix.sh` (toutes les langues, ou
  celles données : `fr`, `en`), un moteur par langue, chacun dans son environnement hors du
  dépôt (leurs versions de transformers s'excluent) :
  - français : Chatterbox Multilingual (`tools/generer_voix.py`), environnement (~6,5 Go)
    partagé avec Crunch dans `~/.cache/crunch-chatterbox` ;
  - anglais : Qwen3-TTS 1.7B (`tools/generer_voix_qwen.py`), environnement dans
    `~/.cache/qwen3-tts` (~6,3 Go, plus 4,3 Go par modèle).
  Ce qu'ils partagent (répliques d'une langue, découpage, contrôles, encodage, manifeste) est
  dans `tools/voix_commun.py`, qui ne dépend d'aucun moteur : une modification qui y touche ne
  doit changer aucune signature française (sinon tout le français est refait).
  À relancer après toute modification de `src/lines.json` ; seules les répliques modifiées sont
  refaites. Les MP3 et leur `manifest.json` sont versionnés, une langue par dossier
  (`assets/voix/<langue>/`).
- Personnages, en français (`VOICES` de `tools/generer_voix.py`) : `sorel` (timbre Piper
  `fr_FR-tom-medium`, plus grave) et `nina` (`fr_FR-siwis-medium`). Tons dans `TONES`.
- En anglais (`CHARACTERS`, `TONES` de `tools/generer_voix_qwen.py`) : VoiceDesign invente une
  voix par personnage et par ton d'après sa description, Base la clone pour chaque réplique.
  Jamais VoiceDesign seul : il change de voix à chaque appel. La référence d'un ton est choisie
  parmi plusieurs graines : la plus proche du registre du personnage pour son ton d'ancrage
  (premier de `TONES_OF`), la plus proche de la voix de l'ancrage pour les autres. Une question
  anglaise qui commence par un mot interrogatif (« Who's there? ») descend : elle n'a pas à
  monter.
- Tout passe par un filtre téléphonique, quelle que soit la langue ; une réplique `via: 'pa'`
  vient des haut-parleurs, annoncée par un carillon.
- Sans enregistrement à jour, une réplique retombe sur la synthèse vocale du navigateur, dans
  la langue du jeu (`utterance.lang`).
- Une phrase dont une partie est tirée à chaque partie se dit d'une traite, en plusieurs
  enregistrements enchaînés : `Voice.say` prend alors un tableau de répliques (un seul
  sous-titre, une pause de virgule entre elles, `BREATH`, sans grésillement). Le code de Nina :
  `codeStart<paire>` (« Le code de la porte, c'est 60, », la virgule finale laisse la voix en
  suspens) puis `code<paire>` (« 64. »). On coupe la phrase là où une pause est naturelle, et
  on n'enregistre jamais un nombre seul précédé d'une amorce qui finit par un point. En
  anglais, même découpage : « The door code is twenty-two, » puis « Thirty. » (« zero five »
  pour une paire qui commence par zéro).
- Le générateur rejette une prise où Whisper entend plus que le texte (`added_speech` : la
  fin d'une phrase redite, « … de nuit ? De nuit. », que la fidélité seule laissait passer).
- Un mot que la synthèse prononce mal s'écrit en graphie phonétique dans `say` (le texte lu,
  par le générateur comme par la synthèse du navigateur), le sous-titre restant `text`, et un
  `pronounce` impose le son : « Beauséjour » se lit « Beausséjour » (`b o s [eɛ] ʒ`), jamais
  « Beauzéjour ».

## La chaîne

1. **Une seule source pour les répliques** : `src/lines.json`, lu par le jeu (sous-titres) et
   par le générateur. Chaque réplique déclare qui parle (`who`), son ton (`tone`), par où
   (`via`), puis, pour chaque langue du jeu (`fr`, `en`), le texte affiché (`text`), et au
   besoin le texte lu (`say`) et le son exigé (`pronounce`). Les enregistrements d'une langue
   vont dans `assets/voix/<langue>/`, avec leur `manifest.json` ; le jeu lit ceux de sa langue.
   Chaque langue a son moteur : Chatterbox pour le français (timbres Piper, extraits de style,
   contrôle de prononciation), Qwen3-TTS pour l'anglais (voix décrites puis clonées, plus bas).
   Une réplique sans enregistrement passe par la synthèse du navigateur, dans sa langue
   (`utterance.lang`).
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

**Décision (Franck, novembre 2026).** Le français garde Chatterbox. L'anglais passe à Qwen3-TTS,
dont les prises anglaises de l'essai sont « globalement bien » à l'oreille. Piste hybride et
CustomVoice abandonnées.

## Qwen3-TTS pour l'anglais

`tools/generer_voix_qwen.py`, environnement `~/.cache/qwen3-tts` (`./tools/generer-voix.sh en`).
Même structure que pour le français (`tools/voix_commun.py` : morceaux, contrôles Whisper,
`added_speech`, mélodie des questions, plusieurs prises, manifeste réécrit après chaque
réplique) ; seul le moteur change.

- **Décrire, puis cloner.** VoiceDesign seul change de voix à chaque appel (essai ci-dessus) :
  il ne sert qu'à fabriquer, pour chaque personnage et chaque ton, un extrait de référence
  d'une dizaine de secondes (description du personnage et direction du ton en consigne, texte
  écrit dans ce ton avec une question). Base clone cet extrait pour toutes les répliques du
  ton. Le jeu vient de l'extrait, la voix ne bouge plus.
- **Le même personnage d'un ton à l'autre.** Quatre graines par ton. Le ton d'ancrage (le
  sarcastique pour Sorel) prend l'extrait le plus proche du registre visé ; les autres tons,
  celui dont l'empreinte vocale (celle que Base extrait pour cloner) est la plus proche de
  l'ancrage : 0,97 à 0,98 en cosinus pour les trois autres tons de Sorel. Un extrait doit
  aussi être entendu juste par Whisper (Base lit l'extrait avec son texte) : 20 sur 20.
- **Questions anglaises.** Une question qui commence par un mot interrogatif (« Who's
  there? ») descend à la fin en anglais : seules les autres doivent monter.
- **Nombres.** Whisper écrit les nombres en chiffres : `english_number` les remet en lettres,
  les centaines comme un numéro de chambre (« three oh four », « four ten »). Sans ça, quatre
  répliques passaient pour ratées.

Mesures de la première génération (245 répliques, novembre 2026) :

- **Coût** : 40 minutes en tout sur la RTX 5060 du portable, extraits de référence compris
  (une prise courte de Base se calcule plus vite que celles de VoiceDesign de l'essai).
- **Prises douteuses** : 8 sur 245 à la génération ; 4 venaient des numéros de chambre
  (corrigé), 1 de la graphie phonétique (« Bo-say-zhoor » entendu « Beau Sejour », la bonne
  prononciation), 1 d'un pluriel entendu (« Watchmen »). Restent à écouter `outside-1` (« An
  outside line? », montée de 4,5 demi-tons) et `nina` (« Are you alive? », 2,9).
- **Voix stable** : hauteur médiane de Sorel de 78 à 89 demi-tons sur ses 37 répliques, un
  écart-type de 0,9 à 2,4 par ton. Nina : amorces du code de 95,8 à 102,6 (écart-type 1,7,
  contre 1,0 en français), répliques de 99,2 à 103,7. Ses nombres seuls varient plus (89,4 à
  105,8, écart-type 3,8, contre 2,2 en français) et sont dits 4 demi-tons plus bas que les
  amorces en moyenne : la chute de fin de phrase. Même voix clonée, mais un écart de 13
  demi-tons entre l'amorce la plus aiguë et le nombre le plus grave : à écouter
  (`codeStart49` puis `code39`).
- **Code de Nina** : les nombres anglais sont brefs (« Fifty. » dure 0,34 s). Seul, Whisper
  entend « Fifteen » et « Tem » pour `code50` et `code10`. Enchaînés comme le jeu les joue
  (amorce, `BREATH`, nombre), 199 codes sur 200 sont bien entendus, `code50` et `code10`
  compris ; le dernier (« forty, » puis « Thirty. », entendu « 40. 30. 30. ») est un ajout de
  Whisper : la même amorce suivie d'un autre nombre passe. Un contrôle des nombres doit donc
  se faire dans la phrase, pas sur le nombre seul.
