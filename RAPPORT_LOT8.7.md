# LOT 8.7 — COLLECTE ET ANALYSE DU SPREAD RÉEL

Base : **v1.9.0** (`versionCode 13`), partie de la v1.8.3.
Date : 26/11/2026 · XAUUSD Deriv · risque 0,25 USD · TP 1R.

---

## 1. Ce qui a été livré

L'application enregistre désormais, **localement et uniquement localement**, chaque cotation
bid/ask réellement reçue, avec l'ATR M5, la session de New York, l'âge de la cotation et
l'état du WebSocket. Un CSV exportable permet l'analyse hors de l'application.

| Livrable | Emplacement |
|---|---|
| Table Room `spread_ticks` (v3, migration 2→3) | `data/db/SpreadEntities.kt`, `SpreadDao.kt`, `Migrations.kt` |
| Décision d'enregistrement (périmé, doublon, cadence) | `data/spread/SpreadRecorder.kt` |
| Persistance, agrégats, export CSV | `data/spread/SpreadRepository.kt` |
| Collecte depuis le flux réel | `runtime/SpreadCollector.kt` |
| Section « COLLECTE DU SPREAD » | `ui/DiagnosticScreen.kt`, `DiagnosticViewModel.kt` |
| Tests (40 nouveaux) | `app/src/test/java/.../spread/*` |
| APK | `GoldSniperPro-v1.9.0-debug.apk` |

---

## 2. Ce qui est enregistré, et ce qui ne l'est pas

### 2.1 Une ligne par cotation retenue

| Colonne | Contenu |
|---|---|
| `epoch_seconds` | horodatage **UTC du serveur** de cotation |
| `received_at_ms` | heure locale de réception (millisecondes) |
| `bid`, `ask` | valeurs reçues, jamais reconstituées |
| `spread` | `ask − bid` calculé à l'écriture |
| `mid` | `(ask + bid) / 2` |
| `atr_m5` | ATR M5 réel au moment de la cotation, `NULL` si l'historique est insuffisant |
| `session_ny` | session calculée en heure de **New York** (heure d'été comprise) |
| `quote_age_seconds` | âge de la cotation à la réception |
| `ws_state` | état du WebSocket au moment de la réception |
| `symbol` | symbole mesuré |

### 2.2 Les trois protections, appliquées avant toute écriture

1. **Pas de cotation inventée** : sans `bid` et sans `ask` réels, aucun échantillon n'existe.
   Le milieu n'est jamais utilisé comme substitut.
2. **Pas de donnée périmée présentée comme actuelle** : au-delà de 30 s d'âge, la cotation est
   refusée et comptée comme périmée. Une cotation datée dans le futur (horloge incohérente de
   plus de 5 s) est également refusée.
3. **Pas de doublon** : un index **unique** `(epoch_seconds, bid, ask)` au niveau SQLite, plus
   un contrôle en mémoire. Deux cotations identiques ne peuvent pas produire deux lignes,
   même après redémarrage.
4. **Hors connexion, rien n'est écrit** : si le WebSocket n'est pas connecté, la cotation qui
   traîne n'est pas enregistrée. À la reconnexion, la cadence est remise à zéro pour que le
   premier tick du flux reconnecté soit conservé.

Cadence : au plus **un tick par seconde** (mesure suffisante pour un spread, base dix fois plus
petite). Rétention : **7 jours** (purge automatique à l'ouverture de la collecte).

---

## 3. Interface — section « COLLECTE DU SPREAD »

Ajoutée à l'écran Diagnostic, sans toucher aux sections existantes. Elle affiche :

- état de la collecte (active / arrêtée) ;
- nombre de ticks enregistrés ;
- spread actuel ;
- médiane, P90, P95 ;
- minimum et maximum ;
- moyenne ;
- durée de collecte ;
- âge moyen des cotations ;
- ATR M5 moyen ;
- compteurs de rejet : périmés / doublons / invalides ;
- répartition par session (nombre de ticks et médiane par session) ;
- deux boutons : démarrer/arrêter, exporter le CSV.

Un champ sans mesure affiche « — », jamais zéro : aucune valeur de remplacement n'est inventée.

---

## 4. Export CSV

Fichier écrit dans le dossier de l'application :

```
/sdcard/Android/data/com.goldsniper.pro/files/spread_export_AAAAMMJJ_HHMMSS.csv
```

Colonnes : `timestamp_utc, epoch_seconds, received_at_ms, bid, ask, spread, mid, atr_m5,
session_ny, quote_age_seconds, ws_state, symbol`.

L'horodatage est en ISO-8601 UTC (`2026-11-26T11:08:00Z`), les nombres en point décimal
(indépendant de la langue du téléphone) : le fichier est directement exploitable par un tableur
ou par le script d'analyse Python du lot 8.6.

**Aucun envoi réseau.** Le fichier reste sur l'appareil ; rien n'est transmis.

---

## 5. Protection du moteur — vérifiée, pas seulement promise

| Interdiction | Comment c'est garanti |
|---|---|
| Ne pas modifier `SignalEngine` | fichier non touché (aucun diff) |
| Ne pas modifier `SignalTracker` | fichier non touché (aucun diff) |
| Ne pas modifier les règles BUY/SELL | aucun fichier de `engine/` modifié |
| Ne pas modifier TP 1R | `ExitManager` et `EngineSettings` inchangés |
| Ne pas modifier le risque 0,25 USD | `PositionSizing` inchangé |
| Ne pas envoyer d'ordre MT5 | aucun code d'ordre ajouté ; l'application n'en a jamais eu |
| Ne pas inventer de spreads | bid/ask réels exigés, sinon rien n'est écrit |
| Ne pas enregistrer de données périmées | seuil de 30 s + rejet hors connexion |

La collecte est une **écriture dans une table séparée**, sans clé étrangère ni jointure. Un test
le prouve : après trois écritures de spread, la table `signals` est identique (même
identifiant, même statut, même nombre de lignes).

Le moteur appelle une seule ligne nouvelle, dans `updateSignal` :
`spreadCollector.onMarketState(market, now)`. Elle lit `MarketState`, ne le modifie pas et
n'influence aucune décision.

### 5.1 Preuve : diff complet contre la v1.8.3

Comparaison fichier par fichier avec l'archive de la version précédente :

| Fichier | Changement |
|---|---|
| `app/build.gradle.kts` | version 1.8.3 → 1.9.0 (code 12 → 13) |
| `data/db/JournalDatabase.kt` | version 3, ajout de `spreadDao()` |
| `data/db/Migrations.kt` | ajout de `MIGRATION_2_3` (nouvelle table seulement) |
| `runtime/MarketWatchRuntime.kt` | création du dépôt + **un appel** dans `updateSignal` |
| `ui/DiagnosticScreen.kt` | nouvelle section, aucune section existante modifiée |
| `ui/DiagnosticViewModel.kt` | état et actions de la collecte |
| `AGENTS.md` | mémoire du projet |
| **nouveaux** : `SpreadEntities.kt`, `SpreadDao.kt`, `data/spread/*`, `domain/spread/*`, `runtime/SpreadCollector.kt`, 5 fichiers de tests, `schemas/3.json` | ajouts |

**Aucun fichier de `engine/` n'apparaît dans ce diff.** Ni `SignalEngine`, ni `SignalTracker`,
ni `SignalPipeline`, ni `ExitManager`, ni `EngineSettings`, ni `PositionSizing`. Ni `notify/`.
C'est vérifiable en rejouant le diff.

---

## 6. Tests — 285 au total, 0 échec

### 6.1 Nouveaux tests (40)

| Fichier | Tests | Ce qui est vérifié |
|---|---|---|
| `MarketSessionTest` | 7 | session en heure de New York, minuit, pause quotidienne, **heure d'été** (12:00 UTC = Londres en janvier, chevauchement en juillet), différence avec UTC |
| `SpreadStatsTest` | 7 | `spread` et `mid` dérivés de bid/ask, cotation inversée invalide, médiane paire/impaire, bornes des percentiles, snapshot complet, snapshot vide sans zéro inventé |
| `SpreadRecorderTest` | 8 | cotation fraîche acceptée, ask invalide rejeté, **périmé rejeté**, futur rejeté, **doublon rejeté**, cadence 1/s, **reconnexion acceptée immédiatement**, remise à zéro |
| `SpreadRepositoryTest` | 10 | rien hors collecte, écriture réelle, **doublon = 1 ligne**, **statistiques conservées après fermeture/réouverture de la base**, agrégats SQL identiques au calcul pur, périmés jamais écrits, purge de rétention, CSV complet (12 colonnes, UTC), **journal intact**, drapeau de collecte |
| `SpreadCollectorTest` | 8 | cotation réelle → ligne avec spread, ATR réellement calculé, ATR vide quand l'historique manque, sans bid/ask rien, périmé refusé, hors connexion rien, même état deux fois = 1 ligne, reconnexion propre |

### 6.2 Tests existants

**245 tests de la v1.8.3 : toujours verts**, y compris la chaîne signal → notification
(`SignalToNotificationTest`, `AppNotificationsTest`, `NotificationLogTest`,
`ServiceNotificationTest`). La collecte du spread n'a produit aucune régression.

Migration : le test de migration ouvre une base v1 et la fait migrer jusqu'à v3 en validant le
schéma attendu par Room — s'il y avait un écart entre le SQL de `MIGRATION_2_3` et l'entité,
l'ouverture échouerait.
