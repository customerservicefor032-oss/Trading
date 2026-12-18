# GoldSniperPro

Signaux XAUUSD (M5, confirmation M15) calculés sur le **flux public Deriv**, en lecture seule.
Deux versions partagent le même moteur : une application Android native et une web app installable
sur iPhone.

> Aucun ordre n'est envoyé, aucun identifiant n'est demandé, aucune clé n'est stockée.
> Les niveaux affichés sont des propositions à saisir manuellement. Le score est une qualité de
> setup, jamais une probabilité de gain.

## Version web (iPhone, iPad, Android)

Dossier `GoldSniperPro_Web/` — aucune compilation, à servir tel quel en HTTPS.

**Installation sur iPhone :** ouvrir l'adresse dans **Safari** → Partager → *Sur l'écran d'accueil* →
ouvrir depuis l'icône → onglet *Réglages* → *Activer les notifications*.

Notifications : elles fonctionnent **app ouverte** (ou juste après l'avoir quittée). App fermée,
iOS suspend le JavaScript ; il faut alors un serveur qui garde la connexion Deriv ouverte et envoie
un Web Push (le service worker est déjà câblé pour le recevoir).

## Application Android

Dossier `GoldSniperPro_Android_Source/` — Kotlin + Jetpack Compose, `versionCode 40`, `versionName 3.0.4`.

```bash
cd GoldSniperPro_Android_Source
echo "sdk.dir=$ANDROID_HOME" > local.properties
gradle assembleDebug testDebugUnitTest   # 588 tests, 0 échec
```

APK debug : `app/build/outputs/apk/debug/app-debug.apk` (ou l'asset de la dernière *Release*).

## Le moteur

| Élément | Détail |
|---|---|
| Source | `wss://api.derivws.com/trading/v1/options/ws/public`, symbole `frxXAUUSD` |
| Données | 1 000 bougies M5 et M15 + cotations bid/ask |
| Indicateurs | EMA 9/21/50/200, RSI Wilder, MACD, ADX avec ±DI, ATR, percentiles P20/P95 |
| Filtres | spread absolu (1,50 USD) et relatif (30 % de l'ATR), bande de volatilité, alignement M5/M15, croisement récent, RSI par zone, MACD, ADX, score minimal 50/100 |
| Niveaux | stop = max(1,2 × ATR ; 2 × spread), TP1/TP2/TP3 à 1R/1,6R/2,2R |
| Position | volume théorique selon capital et risque, jamais forcé au minimum du broker |

Le portage JavaScript est vérifié contre le moteur Kotlin : sur les mêmes trames Deriv, les deux
produisent les mêmes valeurs (ATR `2.9355963668819465`, bande `2.929334681518977`–`5.044797812076557`,
même code de refus et mêmes motifs).

## Structure

```
GoldSniperPro_Android_Source/   application Android (Kotlin, Compose, Room, service de premier plan)
GoldSniperPro_Web/              PWA : index.html, styles.css, js/{engine,deriv,app}.js, sw.js
.github/workflows/pages.yml     déploiement de la PWA sur GitHub Pages
RAPPORT_*.md, AUDIT_LOT8.md     notes d'étude du moteur (mesures, seuils, décisions)
push_to_github.sh               envoi du dépôt vers un remote GitHub
```

## Historique

Le projet a été restauré le 18/12/2026 depuis l'historique d'une conversation dont le sandbox
d'origine n'existait plus : rejeu des créations et éditions de fichiers, puis compilation et
exécution des 588 tests unitaires pour prouver que la reconstruction était complète.
