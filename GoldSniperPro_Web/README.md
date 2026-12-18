# GoldSniperPro — version web (iPhone / iPad / Android)

Même moteur que l'application Android, porté en JavaScript et exécuté dans le navigateur.
Aucune installation, aucun compte, aucune clé API : le flux public Deriv est lu en lecture seule.

## Installation sur iPhone

1. Ouvrir l'adresse de l'app dans **Safari** (pas Chrome : sur iOS, seul Safari installe les web apps).
2. Bouton **Partager** → **Sur l'écran d'accueil** → **Ajouter**.
3. Ouvrir l'app depuis la nouvelle icône (elle s'ouvre en plein écran, sans barre Safari).
4. Onglet **Réglages** → **Activer les notifications** → autoriser.

## Ce que fait l'app

| Élément | Détail |
|---|---|
| Flux | `wss://api.derivws.com/trading/v1/options/ws/public`, symbole `frxXAUUSD` |
| Données | 1 000 bougies M5 et M15 + cotations bid/ask en direct |
| Moteur | EMA9/21/50/200, RSI Wilder, MACD, ADX/DI, ATR, bande P20–P95, score de setup |
| Filtres | spread absolu et relatif à l'ATR, volatilité, alignement M5/M15, croisement récent |
| Sortie | entrée, stop, TP1/TP2/TP3 dérivés de l'ATR, dimensionnement en lots selon capital et risque |
| Journal | signaux et sorties conservés dans le navigateur (`localStorage`) |

Le portage est vérifié : sur les fixtures réelles Deriv, il produit exactement les mêmes
valeurs que le moteur Kotlin (ATR `2.9355963668819465`, bande `2.929334681518977`–`5.044797812076557`,
code de refus `CROISEMENT` et mêmes motifs).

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
