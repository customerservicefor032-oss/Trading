# LOTS 16–17 — ARCHITECTURE CFD AVEC DONNÉES DE TEST
## Version 2.6.0 (code 23) · **462 tests, 0 échec** · lint 0 erreur, 13 avertissements · APK produit

Aucune règle GOLD modifiée. Aucun signal CFD activable. Aucune donnée réelle inventée.

---

## 1. LOT 16 — Spécifications, registre, blocage

### Fichiers créés

| Fichier | Rôle |
|---|---|
| `domain/instrument/InstrumentSpec.kt` | `DataSource` (TEST / MT5_REAL), `ContractSpec`, `InstrumentSpec` |
| `domain/instrument/InstrumentRegistry.kt` | registre + catalogue provisoire des 10 instruments |
| `domain/instrument/InstrumentRiskBudget.kt` | budget 0,50 USD **par instrument**, volume min jamais forcé |

### Comment l'activation est bloquée

`tradable` n'est pas un champ qu'on remplit : il est **calculé**. Un instrument est activable si
et seulement si :

1. `source == MT5_REAL` — une donnée TEST ne peut jamais produire de signal exécutable ;
2. `contract != null` et **aucun** des 7 champs obligatoires ne manque
   (contractSize, volumeMin, volumeStep, tickSize, tickValue, commission, currency) ;
3. aucune valeur contradictoire (`tickValue <= 0`, `volumeStep` aberrant, commission négative…) ;
4. `verifiedAtEpochSeconds != null` — la vérification dans MT5 est **datée**.

Le catalogue de travail contient les 10 instruments demandés, tous en `source = TEST`,
`contract = null`, `verifiedAt = null`. Résultat : **0 activable, 10 bloqués**, et le test
`le_catalogue_de_travail_est_entierement_bloque` le vérifie.

## 2. LOT 17 — Import, validation, stockage séparé

| Fichier | Rôle |
|---|---|
| `marketdata/HistoryStore.kt` | `Bar`, `Tick`, `SeriesKey(symbol, timeframe, source)`, stockage séparé |
| `marketdata/HistoryCsvImporter.kt` | import CSV barres + ticks, rapport de qualité |

### Ce que l'import vérifie réellement

- colonnes suffisantes (5 pour les barres, 3 pour les ticks) ;
- horodatage lisible, **secondes ou millisecondes** (seuil 1e11 : les exports MT5 réels sont en ms) ;
- **alignement sur le timeframe** (`ts % 60 == 0` pour M1) — sinon rejet ;
- prix strictement positifs ;
- cohérence OHLC (`high >= max(o,c,l)`, `low <= min(o,c,h)`) — sinon rejet ;
- **doublons** : comptés et fusionnés (première occurrence gardée) ;
- **trous** : nombre de barres manquantes entre la première et la dernière ;
- en-tête et commentaires (`#`) ignorés ; séparateur `,` ou `;` accepté.

### Rapport de qualité

`INUTILISABLE` (0 barre) · `DOUTEUSE` (lignes invalides ou non alignées) ·
`ACCEPTABLE (trous)` · `BONNE`. Plus une liste de 5 erreurs détaillées avec numéro de ligne.

### Séparation TEST / MT5_REAL

La source fait partie de la **clé de stockage** : `SeriesKey("R_50", M1, TEST)` et
`SeriesKey("R_50", M1, MT5_REAL)` sont deux séries distinctes, non fusionnables. `clear(TEST)`
purge les données de test sans toucher aux données réelles — vérifié par test.

## 3. Gestion du risque

- Capital 50 USD, **0,50 USD maximum par position**.
- `riskUsd = (distance SL / tickSize) × tickValue × volume + commission`.
- `maxVolume` respecte le pas de volume et **refuse** si le minimum dépasse le budget
  (`null` → position impossible, jamais un volume forcé).
- Un instrument non activable est refusé **avant** tout calcul de volume.

## 4. Résultats réels d'exécution

```
:app:testDebugUnitTest  →  462 tests, 0 échec   (32 nouveaux)
:app:lintDebug          →  0 erreur, 13 avertissements
:app:assembleDebug      →  BUILD SUCCESSFUL
```

Un test a échoué au premier passage : `les_millisecondes_sont_converties_en_secondes`.
Mon test utilisait `60000` comme horodatage en millisecondes, ce qui n'existe pas dans un export
réel — une date 2026 en ms vaut ~1,795×10¹². Le code était correct, **le test était faux** ;
je l'ai corrigé avec des horodatages réalistes. Je le signale parce que c'est le genre de détail
qui, mal corrigé dans le code, aurait cassé les imports réels.

## 5. Conformité aux règles que vous avez posées

| Règle | État |
|---|---|
| 1. Ne modifier aucune règle GOLD | ✅ aucun fichier GOLD touché |
| 2. Ne pas activer de signal CFD | ✅ `tradable = false` partout, prouvé par test |
| 3. Ne jamais mélanger TEST et réel | ✅ la source est dans la clé de stockage |
| 4. Identifier chaque donnée TEST / MT5_REAL | ✅ `DataSource` obligatoire, sans valeur par défaut |
| 5. Bloquer les signaux sur données TEST | ✅ refus explicite « source TEST : aucun signal exécutable » |
| 6. Bloquer un instrument non vérifié | ✅ 4 conditions cumulatives |
| 7. Ne pas inventer les specs | ✅ champs nullables, aucun remplissage par défaut |

## 6. Ce qui n'existe pas encore (volontairement)

- **Aucun analyseur CFD** : c'est le LOT 18, et il exige des historiques réels.
- **Aucune persistance** : `HistoryStore` est en mémoire. Room viendra quand il y aura des
  données réelles à conserver.
- **Aucun branchement UI** : le registre n'est pas encore relié à l'écran de sélection. Le
  sélecteur attend toujours `verifiedVolatility`, qui reste vide.

## 7. APK

`GoldSniperPro-v2.6.0-lot16-17-cfd-arch.apk` — build debug, 462 tests validés.
**Contenu visible pour vous : identique à la v2.5.0**, car ces lots ajoutent des briques internes
non branchées à l'interface. Il sert à prouver que l'ensemble compile et ne casse rien.

## 8. Prochaine étape — vos données

Pour passer au LOT 18, il me faut, par instrument : les 7 champs de spécification (capture de la
fenêtre MT5 « Spécification ») et un CSV M1 sur 6–12 mois. Sans cela, tout paramètre serait
inventé — et je ne le ferai pas.
