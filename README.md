# J.A.R.V.I.S. — assistant vocal holographique

**Adresse : https://tristan261.github.io/jarvis/** (GitHub Pages, gratuit, mis à jour à chaque envoi sur la branche `main`).

Assistant vocal inspiré de Jarvis, 100 % HTML/CSS/JavaScript, pour **Google Chrome** (PC, et téléphone en mode simplifié).
Gratuit : cerveau **Groq** (clé `gsk_…`) avec **Google Gemini** en secours (clé AI Studio facultative), météo Open-Meteo, radios radio-browser.info, résumés Wikipédia, MediaPipe pour la main et le visage.

## Démarrage
1. Ouvrez le site dans Chrome, saisissez votre clé API Groq (gratuite sur console.groq.com) et votre ville, cliquez **INITIALISER**.
2. Autorisez le **micro** et la **caméra**.
3. **Frappez deux fois dans vos mains** (ou dites « Jarvis », ou montrez la main ouverte 1 s) : séquence de démarrage, puis « Bonjour Monsieur, tous les systèmes sont opérationnels » et le briefing (heure, météo, rappels, tâches).

## Commandes vocales
| Domaine | Exemples |
|---|---|
| Affichage | « Jarvis, active » (mode réalité augmentée : webcam en fond + hologrammes) · « Jarvis, désactive » (repli et veille) · « thème rouge » / « thème bleu » |
| Vision | « Qu'est-ce que je tiens ? » · « Qu'est-ce que tu vois ? » (photo envoyée à la vision gratuite Groq / Gemini) · « Regarde mon écran » |
| Présence | Retour devant la caméra après plus de 5 min d'absence → « Bon retour, Monsieur » |
| Tâches en cours | « Lance une tâche : réviser, 20 minutes » → carte avec barre de progression |
| Liste à faire | « Ajoute acheter du pain à ma liste » · « C'est fait acheter du pain » · « Lis ma liste » · « Vide ma liste » |
| Temps | « Minuteur de 10 minutes pour les pâtes » · « Rappelle-moi d'appeler maman à 18 h » · « Quelle heure est-il ? » |
| Notes & mémoire | « Note que… » · « Supprime la note 2 » · « Retiens que j'aime le jazz » · « Oublie tout » |
| Musique | « Mets une radio jazz / lofi / rock / électro / info » · « Monte le son » · « Baisse le son » · « Volume à 30 » · « Radio suivante » · « Stop la musique » |
| Savoir | « C'est qui Marie Curie ? » · « C'est quoi un trou noir ? » (résumé Wikipédia lu + panneau avec image) · « Quel temps à Lyon ? » · « Ouvre YouTube » · « Cherche… » |
| Protocoles | « Protocole fête » (radio + HUD multicolore) · « Protocole concentration » (pomodoro 25 min, HUD épuré) · « Protocole nuit » (HUD sombre, voix douce) · « Fin du protocole » |
| Hologrammes | « Affiche le globe » · « Quelle heure est-il à Tokyo ? » · « Affiche le réacteur » |
| Quotidien | « Fais-moi un briefing » · « Écris un mail à… » · « Combien font 12 fois 7 » · « Convertis 10 km en miles » · « Traduis … en anglais » · « Mode dictée » · « Crée un protocole matin qui… » |
| Onglets (extension) | « Liste mes onglets » · « Va sur l'onglet YouTube » · « Mets la vidéo en pause » |
| Système | « État du système » (batterie, réseau) · « Qu'est-ce que tu sais faire ? » (panneau Aide) · « Aide sur les gestes » · « Jarvis, il y a un bug » · « Merci, ce sera tout » |
| Panneaux | « Ouvre la météo » · « Ferme les notes »… |

Les commandes courantes sont reconnues **localement** (instantané, et ça marche même quand le quota gratuit Groq est atteint). Le reste part vers l'IA gratuite (Groq, puis Gemini en secours). Si tout est saturé : « Accordez-moi N secondes, Monsieur ».

## Gestes de la main (webcam)
| Geste | Effet |
|---|---|
| Le réticule se place **entre le pouce et l'index** : il ne bouge pas quand on pince | Viser précisément |
| Pointer 1 s sur un bouton du dock ou du menu (anneau de progression, le bouton « aimante » le réticule) | Activer |
| Pincer (pouce + index) | Cliquer / attraper un panneau (contour doré) |
| Bouger en pinçant, puis relâcher | Déplacer puis poser le panneau |
| Deux mains pincées qu'on écarte | Agrandir le panneau |
| Lancer un panneau vers le bord | Le fermer (rouvrir depuis le dock) |
| Main ouverte immobile 1 s | Menu radial autour de la main (ou réveil depuis la veille) |
| Poing fermé | Jarvis se tait |
| Balayage gauche / droite | Panneau suivant / précédent |

## Application
Installable (PWA) : icône ⊕ dans la barre d'adresse de Chrome, ou ⚙ → « Installer l'application ». S'ouvre en plein écran.

## Technique
- Analyse de la main dans un Web Worker (MediaPipe Tasks Vision, GPU si disponible) : l'affichage reste à 60 images/s, mouvement lissé.
- `js/vendor/vision_bundle.js` : copie de MediaPipe Tasks Vision 0.10.14 (Apache 2.0, voir `js/vendor/LICENSE-mediapipe.txt`).
- Ajouter un protocole : une entrée dans `Protocols.list` (`js/modes.js`).

## Mode Performance (Chromebook, PC peu puissant)
Au démarrage de la main, JARVIS chronomètre la détection sur l'appareil (CPU **et** GPU, il garde le plus rapide).
Sous 25 analyses/s, le mode Performance s'active tout seul (forçable dans ⚙ : Automatique / Toujours / Jamais) :
modèle de main « lite » (`models/hand_landmarker_lite.task`), 1 seule main (2 pendant qu'un panneau est tenu),
images de 256 px, ~18 analyses/s avec curseur à 60 i/s (filtre One Euro + prédiction), squelette masqué,
visage non analysé tant qu'une main est suivie, HUD allégé (moins d'anneaux, pas d'ombres).
Dans tous les modes : aucune main depuis 3 s → balayage léger 2 fois/s ; onglet caché → détection arrêtée.
Le chrono de debug (⚙) affiche les analyses/s de la main.

## Précision de la main
- Vitesse du curseur réglable dans ⚙ (1 = très précis … 5 = très rapide ; 2 par défaut).
- Le curseur suit le milieu pouce-index (stable pendant le pincement) et vise la position d'il y a 140 ms au moment du pincement.
- Tolérance de 30 px et effet « aimant » autour des boutons du dock et du menu radial ; le curseur ralentit au-dessus d'un bouton.
- Pincement plus facile à déclencher et plus difficile à lâcher par accident ; un panneau tenu survit à 0,8 s de perte de suivi.

## Cerveau et conversation (Lot 1)
- **Deux fournisseurs gratuits** : Groq en principal (`gpt-oss-20b` rapide, `gpt-oss-120b` pour les questions complexes) et **Google Gemini** en secours (`gemini-3.5-flash-lite`, `gemini-3.8-flash`). Si Groq est saturé, hors quota ou injoignable, Jarvis bascule tout seul sur Gemini et met Groq au repos 60 s. Gemini sert aussi de secours pour la vision.
- **Actualité / web** : outil de recherche web de Groq (`browser_search`) s'il est accessible gratuitement ; sinon articles de presse du jour (GDELT, gratuit) + Wikipédia, synthétisés par l'IA, sources cliquables affichées. Limites honnêtes : `groq/compound` a été arrêté par Groq (21/09/2026) et la recherche Google de Gemini 3 n'est pas gratuite.
- **Interruption** : parlez pendant que Jarvis parle, il se tait, abandonne sa réponse (requête annulée) et vous écoute. Il reconnaît l'écho de sa propre voix pour ne pas s'interrompre lui-même ; avec un casque, c'est parfait. Désactivable dans ⚙.
- **Mémoire à long terme** : faits durables sur vous (« retiens que… » ou détectés automatiquement), résumé automatique des anciennes conversations (économise le quota), visibles et supprimables dans ⚙.
- **Oral propre** : aucun markdown, lien ou référence n'est jamais lu à voix haute.

## Tests automatiques
Dossier `tests/` (Playwright ; inoffensif sur le site) : `quota`, `reconnaissance`, `lot1`, `fonctions`, `reactivite` (+ `faux-groq.js`), `extension`, `lot3`, `lot4`, `lot5`, `lot6`, `appareil-lent`, `precision-main`, `deplacement-panneaux`. Lancement : `node tests/lot5.test.js http://localhost:8772/` (site servi localement).

## Reconnaissance vocale
- Chaque morceau renvoyé par Chrome est suivi individuellement : la phrase est assemblée en entier (finals + intermédiaires), sans doublon, même quand Chrome réutilise un morceau ou redémarre l'écoute en pleine phrase.
- La phrase part après **1,2 s de silence** (réglable dans ⚙ de 0,6 à 2,5 s) ; tant que le texte change, Jarvis attend.
- Le mot « Jarvis » est retiré où qu'il soit (début, milieu, fin) sans toucher au reste ; « hey / dis / ok » ne sont retirés que s'ils précèdent « Jarvis ».
- ⚙ → « Afficher ce que Jarvis entend » : sous-titres en direct (J'ENTENDS…, ÉCHO IGNORÉ, ENVOYÉ « … », IGNORÉ) pour voir exactement où ça coupe.

## Diagnostic et quotas
- **« Jarvis, il y a un bug »** ou ⚙ → **Signaler un bug** : copie un rapport complet (phrases entendues/envoyées, réponses, erreurs console/réseau/IA/caméra/micro, quotas par modèle, chrono, mode Performance, voix, appareil). Aucune clé API n'y figure (masquage automatique).
- **⚙ → Tester mes clés** : appelle réellement Groq et Gemini, modèle par modèle, et affiche le code et le message d'erreur exacts.
- Chaque échec est dit à l'oral **et** expliqué dans un encadré rouge à l'écran.
- **Quotas** : consigne système courte et adaptée à la question (~150 à 300 tokens au lieu de ~2 000), 6 derniers messages raccourcis, mémoire filtrée selon la question, outils listés seulement si utiles. Suivi local des quotas par modèle (8 000 tokens/min, 30 req/min, 1 000 req/jour chez Groq gratuit) : un modèle presque plein est évité avant le refus ; un refus ne bloque que ce modèle (raison exacte et délai lus dans la réponse de Groq). Rotation `gpt-oss-20b` → `qwen3.8-27b` → `gpt-oss-120b`, puis Gemini `3.5-flash-lite` (annoncé à l'oral). « Accordez-moi N secondes » seulement si tout est saturé.
- Les en-têtes `x-ratelimit` de Groq ne sont pas lisibles par une page web (Groq ne les expose pas au navigateur) : le rapport utilise les messages de refus de Groq et la consommation réelle renvoyée dans chaque réponse.

## Extension Chrome compagnon (Lot 2)
Dossier `extension/` (Manifest V3) ; ZIP prêt à installer : `jarvis-extension.zip` ; guide pas à pas avec captures : **https://tristan261.github.io/jarvis/extension.html** (aussi dans ⚙ → « Installer l'extension Chrome »).
- Installation sans terminal : `chrome://extensions` → Mode développeur → « Charger l'extension non empaquetée » → dossier `jarvis-extension`.
- Communication : un petit script de l'extension (« pont ») est injecté dans la page Jarvis ; la page lui envoie ses commandes par messages. Jarvis détecte tout seul si l'extension est installée (témoin **EXT**) et propose de l'installer sinon.
- Commandes : lister / aller sur / fermer / ranger les onglets, fermer les doublons, chercher dans les onglets, ouvrir dans un nouvel onglet ou une nouvelle fenêtre (jamais bloqué par l'anti pop-up), pause / lecture de la vidéo (même muette, dans n'importe quel onglet), capture de l'onglet. Panneau « Onglets » (dock et menu radial).
- Après une modification du dossier `extension/`, régénérer `jarvis-extension.zip`.

## Vision et écran (Lot 3)
- « Qu'est-ce que je tiens ? » : photo webcam → `qwen/qwen3.8-27b` (Groq, gratuit) puis Gemini `3.5-flash-lite` en secours ; une réponse vide fait passer au modèle suivant ; erreur exacte affichée sinon.
- « Regarde mon écran » / « Aide-moi avec cet exercice » / « Explique cette erreur » : avec l'extension, capture directe de la page consultée (aucun clic) ; sans extension, bouton « Partager mon écran » (Chrome exige un clic), une seule image puis arrêt du partage. Consigne adaptée : exercice (démarche + réponse), erreur (cause + solution), page (résumé).

## Hologrammes 3D et gestes (Lot 4)
- **« Affiche le globe »** : globe holographique (Three.js r160 chargé depuis jsDelivr au premier affichage) avec 13 grandes villes + la vôtre, leur **heure locale** et leur **température** (Open-Meteo, une seule requête pour toutes les villes).
- **« Quelle heure est-il à Tokyo ? »** : réponse instantanée (sans IA) et le globe pivote vers la ville (en doré). « Montre-moi Sydney sur le globe ».
- **« Affiche le réacteur »**, « le noyau », « la double hélice » (ou le menu du panneau).
- Manipulation : **pincer dans l'hologramme = tourner** (avec inertie), **deux mains pincées qu'on écarte = zoom** ; souris : glisser / molette.
- Économe : rendu seulement quand le panneau est ouvert et visible, 30 i/s et moins de détails en mode Performance.
- **Calibration des gestes** au premier lancement de la main (main ouverte → pincement → poing, ~3 s) : vos seuils de pincement personnels sont enregistrés. « Calibre mes gestes » ou ⚙ → « Calibrer mes gestes » pour recommencer ; bouton « Passer ».
- Indicateur de geste reconnu en bas de l'écran (POINTEUR, PINCEMENT, ROTATION 3D, ZOOM 3D, POING, MAIN OUVERTE…).

## Assistant du quotidien (Lot 5)
- **Notifications système** (minuteurs, rappels, alertes) quand l'onglet de Jarvis n'est pas affiché ; un clic ramène Jarvis. À autoriser une fois (⚙ → « Activer les notifications système »). Limite de Chrome : un onglet en arrière-plan ne vérifie ses minuteries qu'environ **une fois par minute** → un rappel peut arriver jusqu'à 1 min en retard si Jarvis est caché. Chrome doit rester ouvert.
- **Protocoles personnalisés** : « Crée un protocole matin qui donne la météo, lance la radio jazz et ouvre YouTube » → « Protocole matin ». Chaque étape est une commande normale de Jarvis (ce qu'il ne sait pas faire seul est demandé à l'IA). « Liste mes protocoles », « Supprime le protocole matin ».
- **Briefing complet** : « Fais-moi un briefing » → heure, date, météo, rappels, tâches, minuteurs, **3 titres de l'actualité du jour** (GDELT, gratuit), batterie.
- **Mail** : « Écris un mail à Paul pour lui dire que… » → brouillon rédigé par l'IA, **lu à voix haute**, affiché (modifiable) et ouvert dans **Gmail** (fenêtre de rédaction pré-remplie ; vous relisez et cliquez sur Envoyer — Jarvis n'envoie jamais rien seul). Adresse dictée reconnue (« paul point martin arobase gmail point com »).
- **Calculs** locaux et instantanés (« combien font 12 fois 7 », « 15 % de 80 », « racine carrée de 144 », parenthèses), **conversions** (longueurs, masses, volumes, vitesses, températures, durées) et **devises** au cours du jour (open.er-api.com, gratuit). **Traduction** : « Traduis … en espagnol ».
- **Dictée** : « Mode dictée » → tout ce que vous dites est noté (« virgule », « point », « à la ligne » compris) jusqu'à « fin de la dictée » → enregistré dans les Notes.
- **Alertes proactives** (désactivables dans ⚙) : rappel **5 min avant**, **pause conseillée après 1 h d'écran**, batterie faible.

## Sauvegarde (Lot 6)
⚙ → **Exporter mes réglages** : fichier JSON (réglages, mémoire, notes, tâches, rappels, protocoles, calibration). **Les clés API ne sont pas incluses**, sauf si vous cochez la case. ⚙ → **Importer** pour tout restaurer (sur un autre ordinateur par exemple).

## Ce qui n'est pas possible gratuitement dans un navigateur (et l'alternative choisie)
- Lire les en-têtes `x-ratelimit` de Groq : bloqué par Groq côté navigateur → refus et consommation réelle lus dans les réponses.
- Recherche Google intégrée de Gemini : payante → presse du jour GDELT + Wikipédia.
- Envoyer un mail tout seul : impossible sans serveur ni accès à votre compte → brouillon ouvert dans Gmail, un clic sur Envoyer.
- Rappels à la seconde près onglet caché ou Chrome fermé : impossible pour une page web → notification système, à ±1 min, Chrome ouvert.
- Voir l'écran sans clic : impossible sans extension → l'extension Jarvis capture la page consultée.
- Confidentialité : l'offre gratuite de Gemini peut utiliser les données envoyées (dont les images de la webcam) pour améliorer les produits Google.
