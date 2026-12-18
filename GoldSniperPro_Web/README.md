# GoldSniperPro — version web (iPhone / iPad / Android)

Même moteur que l'application Android, porté en JavaScript et exécuté dans le navigateur.
Aucune installation, aucun compte, aucune clé API : le flux public Deriv est lu en lecture seule.

## Installation sur iPhone

1. Ouvrir l'adresse de l'app dans **Safari** (pas Chrome : sur iOS, seul Safari installe les web apps).
2. Bouton **Partager** → **Sur l'écran d'accueil** → **Ajouter**.
3. Ouvrir l'app depuis la nouvelle icône (elle s'ouvre en plein écran, sans barre Safari).
4. Onglet **Réglages** → **Activer les notifications** → autoriser.

## Les huit onglets (comme l'APK)

| Onglet | Contenu |
|---|---|
| Accueil | Tableau de bord, prix, cotation, décision M5 avec direction BUY/SELL, capital et risque, état de la liaison, notifications |
| Graphique | Chandeliers M5 / M15 / H1 déplaçables (glisser) et zoomables (pincement, molette, boutons), EMA 9/21/50, OHLC, indicateurs |
| Signaux | Signal M5 : entrée, stop, TP1–TP3, risque par unité, volume théorique, copie des niveaux |
| Scalp | Analyse directionnelle complète : SCALPING M5 et M15, structure, score détaillé, niveaux, price action |
| Journal | Signaux enregistrés avec état et score |
| Diagno | Compteurs de bougies, âges, symboles, journal technique |
| CFD | Indices Volatility et Boom découverts sur le flux (profils non calibrés : aucune analyse) |
| Réglages | Capital, risque, alertes confirmées / potentielles, annonce vocale, écran maintenu allumé |

### Mesurer au lieu de croire

Onglet **Journal → STATISTIQUES → Calculer** : l'app rejoue son propre moteur sur les
bougies déjà reçues et compte ce que chaque signal confirmé aurait donné. Taux de réussite,
espérance en R, profit factor, pire série de pertes, drawdown, et le détail par session.
Hypothèse pessimiste assumée : quand le stop et l'objectif tombent dans la même bougie,
on compte la perte.

### Gestion de la position

Sur un signal confirmé, l'app suit son déroulement : dès que le TP1 est touché, elle
affiche le stop à l'entrée et la progression en R. La perte devient alors impossible
sur ce trade.

### Filtres

- **Session asiatique** ignorée par défaut : sur XAUUSD, c'est là que se concentrent les
  fausses cassures (mesuré : −2 R sur 6 trades en Asie contre +5 R sur 16 à New York).
- **Score minimum** réglable pour ne recevoir que les configurations fortes.
- **Divergence RSI** affichée quand le prix fait un nouvel extrême que le RSI ne confirme pas.
- **Annonces** : NFP calculé dans l'app, et le robot suspend ses alertes 30 minutes autour
  de toute annonce USD à fort impact (calendrier Forex Factory).

### Alertes 24/7 sans serveur

Un robot GitHub Actions (`push/monitor.mjs`, planifié toutes les 5 minutes) exécute le même
moteur que l'app, puis envoie un Web Push. Gratuit, aucune carte bancaire, aucun serveur à louer.
Il fonctionne app fermée et téléphone verrouillé.

Mise en place, une seule fois :

1. Dans l'app, onglet Réglages, appuyer sur **ACTIVER LES ALERTES 24/7**.
2. Copier le texte affiché.
3. GitHub → Settings → Secrets and variables → Actions → New repository secret :
   - `VAPID_PRIVATE_KEY` : la clé privée fournie avec le projet ;
   - `PUSH_SUBSCRIPTION` : le texte copié à l'étape 2.
4. Vérifier dans l'onglet Actions que le workflow « Surveillance XAUUSD » passe au vert.
   Pour un envoi immédiat : Actions → Surveillance XAUUSD → Run workflow → cocher « test ».

Le robot garde en mémoire les alertes déjà envoyées (cache Actions), donc pas de doublon.
Limites connues : GitHub peut retarder une exécution de quelques minutes aux heures de pointe,
et désactive les planifications d'un dépôt inactif depuis 60 jours.

### Graphique en direct

Chaque tick Deriv met à jour la bougie en cours (M5 et M15) : mèche, plus haut, plus bas,
clôture, ligne de prix pointillée. L'historique est redemandé toutes les 5 minutes et à
chaque retour dans l'app, pour rattraper les bougies manquées pendant une coupure.

### Voix

L'annonce vocale utilise la synthèse du navigateur. iOS n'autorise la parole qu'après un geste :
l'app débloque la voix au premier appui, et le bouton TESTER LA VOIX (carte Notifications)
permet de vérifier immédiatement. Le mode silencieux du téléphone coupe le son.

### Alertes

Trois canaux, dans cet ordre : bandeau dans l'app avec le détail du signal, bip et vibration,
puis notification système quand le navigateur l'autorise. Le bandeau et le son fonctionnent
partout, y compris sur iPhone en Safari non installé.

## Ce que fait l'app

| Élément | Détail |
|---|---|
| Flux | `wss://api.derivws.com/trading/v1/options/ws/public`, symbole `frxXAUUSD` |
| Données | 1 000 bougies M5 et M15 + cotations bid/ask en direct |
| Moteur | EMA9/21/50/200, RSI Wilder, MACD, ADX/DI, ATR, bande P20–P95, score de setup |
| Filtres | spread absolu et relatif à l'ATR, volatilité, alignement M5/M15, croisement récent |
| Sortie | entrée, stop, TP1/TP2/TP3 dérivés de l'ATR, dimensionnement en lots selon capital et risque |
| Journal | signaux et sorties conservés dans le navigateur (`localStorage`) |

Les deux portages sont vérifiés sur les trames réelles Deriv, en comparant avec la sortie du
moteur Kotlin sur les mêmes données :

- moteur M5 : mêmes valeurs (ATR `2.9355963668819465`, bande `2.929334681518977`–`5.044797812076557`,
  code de refus `CROISEMENT`, mêmes motifs) ;
- analyse directionnelle : mêmes directions, états, scores, facteurs et niveaux
  (SCALPING M5 : SELL / POTENTIEL / 59, ATR 2.9355963668819465, stop 3677.3527156402583 ;
  SCALPING M15 : SELL / POTENTIEL / 46, ATR 6.325587678880948, stop 3684.6083815183215).

## Notifications : ce qu'iOS autorise vraiment

- **App ouverte** (ou juste après l'avoir mise en arrière-plan) : les alertes s'affichent, c'est ce
  qui fonctionne aujourd'hui.
- **App fermée** : iOS suspend le JavaScript. Pour être alerté app fermée, il faut un **serveur**
  qui garde la connexion Deriv ouverte et envoie un **Web Push** (VAPID). Le service worker est
  déjà prêt à recevoir ces messages (`self.addEventListener('push', …)`) ; il ne manque que
  l'émetteur.

## Fichiers

```
index.html          coquille de l'app (4 onglets, français)
styles.css          thème bleu nuit
js/engine.js        moteur : indicateurs, tendance, filtres, score, niveaux, position
js/deriv.js         client WebSocket Deriv (reconnexion, backoff, ping)
js/app.js           état, rendu, graphique M5, notifications, journal
sw.js               service worker : hors ligne + affichage des notifications
manifest.webmanifest déclaration PWA (écran d'accueil, icônes)
icons/              icônes 192/512/180 (maskable incluse)
```

## Hébergement

N'importe quel hébergement statique HTTPS convient (le service worker et les notifications
l'exigent). Servir le dossier tel quel, sans build.
