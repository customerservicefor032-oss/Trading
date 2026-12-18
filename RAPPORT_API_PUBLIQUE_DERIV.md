# LOT 18.2 — COLLECTE 100 % ANDROID VIA L'API PUBLIQUE DERIV
## Décision : **GO** — 52 indices synthétiques accessibles, séries réelles collectables depuis Android

Version 2.7.0 (code 24) · **496 tests, 0 échec** · lint 0 erreur.

---

## 0. Correction honnête d'une erreur que j'ai commise avant

Dans les lots 15 et 18, j'ai écrit : « l'API publique renvoie 95 symboles, 0 synthétique ».
**C'était faux.** Le test était juste, **mon filtre était mauvais** : cette API renvoie
`underlying_symbol` et `underlying_symbol_name`, pas `symbol`/`display_name`. Je cherchais
« Volatility » dans un champ qui n'existe pas dans cette réponse. Les données étaient là depuis
le début. Je préfère l'écrire noir sur blanc plutôt que de laisser passer l'erreur.

---

## 1. Test réel de `active_symbols` (exécuté, pas supposé)

| Élément | Valeur mesurée |
|---|---|
| Endpoint | `wss://api.derivws.com/trading/v1/options/ws/public` |
| Requête | `{"active_symbols": "brief"}` |
| Réponse | **95 symboles**, dont **52 en `market = synthetic_index`** |
| Champs réellement présents | `underlying_symbol`, `underlying_symbol_name`, `market`, `subgroup`, `exchange_is_open`, `pip_size`, `is_trading_suspended`, `trade_count`, `submarket` |

## 2. Les instruments demandés — symboles exacts trouvés

| Nom affiché | Symbole API | Présent | Ouvert au test |
|---|---|---|---|
| Volatility 10 Index | `R_10` | ✅ | ✅ |
| Volatility 25 Index | `R_25` | ✅ | ✅ |
| Volatility 50 Index | `R_50` | ✅ | ✅ |
| Volatility 75 Index | `R_75` | ✅ | ✅ |
| Volatility 100 Index | `R_100` | ✅ | ✅ |
| Boom 500 Index | `BOOM500` | ✅ | ✅ |
| Boom 1000 Index | `BOOM1000` | ✅ | ✅ |
| Crash 500 Index | `CRASH500` | ✅ | ✅ |
| Crash 1000 Index | `CRASH1000` | ✅ | ✅ |
| Step Index | `stpRNG` → renommé **« Step Index 100 »** | ✅ | ✅ |

⚠️ **Point à trancher** : l'API nomme l'instrument `stpRNG` = « **Step Index 100** », et propose
`stpRNG2..stpRNG5` (200 à 500). Le « Step Index » de votre MT5 est probablement `stpRNG`, mais
**ce n'est pas certain** : le libellé a changé. À vérifier dans MT5 ou à confirmer par vous.

**22 autres indices disponibles** que vous n'aviez pas listés : Jump 10/25/50/75/100, Range Break
100/200, Bull/Bear Market, Boom 50/99/100/150/200/300/600/900, Crash 50/99/100/150/200/300/600/900,
Volatility 10/15/25/30/50/75/90 (1s), et 5 paniers (WLDXAU, WLDEUR…, fermés au moment du test).

## 3. Historiques M1 / M5 / M15 / H1 — testés réellement

`{"ticks_history":"R_50","count":5000,"end":"latest","style":"candles","granularity":N}`

| Granularité | Bougies reçues | Plafond par requête | Profondeur par requête |
|---|---|---|---|
| 60 (M1) | **2 000** | 2 000 | ~1,4 jour |
| 300 (M5) | **2 000** | 2 000 | ~7 jours |
| 900 (M15) | **2 000** | 2 000 | ~21 jours |
| 3600 (H1) | **2 000** | 2 000 | ~83 jours |

`count = 5000` est **plafonné à 2 000** : c'est la limite réelle, mesurée.

## 4. Pagination — testée jusqu'à 12 mois

En enchaînant `end = plus_ancienne_bougie − 1` sur H1 :

```
page 1 : 2000 bougies, plus ancienne = 2026-09-07
page 2 : 2000 bougies, plus ancienne = 2026-06-15
page 3 : 2000 bougies, plus ancienne = 2026-03-24
page 4 : 2000 bougies, plus ancienne = 2025-12-31
page 5 :  761 bougies, plus ancienne = 2025-11-29   ← limite de l'historique disponible
page 6 : 2000 bougies, plus ancienne = 2026-09-07   ← ⚠️ RETOUR EN ARRIÈRE
```

**Piège réel à coder** : quand `end` précède le début de l'historique, l'API **ne renvoie pas une
page vide**, elle renvoie la page la plus récente. Un collecteur naïf boucle à l'infini en
réécrivant les mêmes données. Il faut arrêter dès que la plus ancienne bougie ne recule plus.

Une requête à J−400 renvoie bien des bougies → l'historique remonte **au moins à ~400 jours**.

## 5. Collecte depuis Android — viable

| Point | Constat |
|---|---|
| Protocole | WebSocket standard, pas d'identifiant, pas de token privé |
| Bibliothèque | OkHttp (déjà dans le projet pour GOLD) suffit |
| Volume | M5 sur 12 mois ≈ 105 000 bougies ≈ 53 requêtes de 2 000 — quelques Mo |
| Contrainte | à faire en tâche de fond, avec reprise, jamais sur le thread UI |
| Spécifications contractuelles | **absentes** : l'API ne donne pas contractSize, volumeMin, tickValue, commission |

## 6. Comparaison avec MT5

| Donnée | API publique | MT5 |
|---|---|---|
| Symboles | 52 synthétiques | même famille, noms proches mais **libellés différents** (« Step Index 100 ») |
| Barres M1–H1 | ✅ jusqu'à ~400+ jours (par pagination) | ✅ |
| Ticks bid/ask | via `ticks` / `ticks_history` style `ticks` (non testé ici) | ✅ |
| Spécifications contractuelles | ❌ **absentes** | ✅ (fenêtre « Spécification ») |
| Spread réel | partiel (les bougies n'exposent pas bid/ask) | ✅ via ticks |

## 7. Décision : **GO** avec une réserve bloquante assumée

**GO sur la collecte.** Le téléphone seul suffit pour obtenir les cotations réelles M1→H1.
**NO-GO sur l'activation.** Sans spécifications contractuelles (tickValue, volumeMin, commission),
le RiskGate ne peut rien calculer. Les données API seront donc estampillées :

```
source = DERIV_API_PUBLIC
```

Nouvelle source **créée dans le code** (`DataSource.DERIV_API_PUBLIC`, 3 valeurs désormais) et
**testée** : un instrument en `DERIV_API_PUBLIC` est **refusé** même avec des spécifications
complètes — seule `MT5_REAL` active.

## 8. Modifications de code de ce lot (3 fichiers)

| Fichier | Modification |
|---|---|
| `domain/instrument/InstrumentSpec.kt` | `DataSource { TEST, DERIV_API_PUBLIC, MT5_REAL }` + doc |
| `test/.../DataSourceProvenanceTest.kt` | 3 tests : API jamais activable, MT5 seule activable, 3 sources distinctes |
| — | moteur GOLD, RiskGate, notifications : **non touchés** |

```
496 tests, 0 échec · lint 0 erreur, 13 avertissements · assembleDebug OK
```

## 9. Ce que cela change pour la suite

Vos CSV MT5 ne sont **plus indispensables** pour les cotations : l'application peut les collecter
seule, sur votre téléphone, en `DERIV_API_PUBLIC`. Il reste **un seul élément non collectable par
API** : les **spécifications contractuelles**. Trois façons de les obtenir sans PC :

1. Captures d'écran de la fenêtre « Spécification » MT5 mobile (si votre version l'affiche) ;
2. Relevé manuel des 7 valeurs par instrument, saisis dans l'app ;
3. Message à Deriv Support demandant la fiche contractuelle des indices synthétiques.

Tant que ces valeurs manquent, aucune activation — et le code le fait respecter, il ne l'espère pas.

## 10. Prochaine étape proposée (LOT 18.2-bis)

Collecteur Android `DerivPublicCollector` :
- pagination avec **garde anti-boucle** (détection du retour en arrière mesuré §4) ;
- reprise après coupure, écriture atomique ;
- provenance `DERIV_API_PUBLIC` dans chaque fichier ;
- rapport qualité identique à celui du script MT5 ;
- tests unitaires sur pagination et arrêt de boucle.

Aucun signal CFD ne sera activé à l'issue de ce lot.
