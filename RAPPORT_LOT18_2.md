# LOT 18.2 — BIBLIOTHÈQUE D'INDICATEURS CFD (INDÉPENDANTE)
## Version 2.7.0 (code 24) · **493 tests, 0 échec** · lint 0 erreur, 13 avertissements · APK produit

**Moteur GOLD : intact.** Aucun fichier de `engine/`, `RiskGate` ou notification GOLD modifié.

---

## 1. Fichiers créés (4)

| Fichier | Contenu |
|---|---|
| `domain/cfd/CfdBar.kt` | `CfdBar`, `CfdFamily` (VOLATILITY / BOOM_CRASH / STEP), `StructureBias` |
| `domain/cfd/CfdIndicators.kt` | EMA, RSI, MACD, ATR, ADX, structure de marché, validation de série |
| `domain/cfd/CfdProfiles.kt` | `CfdProfile` vide par défaut + verrou de calibration |
| `test/.../CfdIndicatorsTest.kt`, `CfdProfilesTest.kt` | 31 tests |

## 2. Convention de conception

Chaque fonction renvoie **une liste de la même taille que l'entrée**, avec `null` là où la valeur
n'est pas définie (période insuffisante, donnée invalide). Aucune extrapolation, aucune valeur
inventée, aucun `0.0` de remplissage. Un indicateur qui ne peut pas calculer le dit explicitement.

## 3. Valeurs de référence vérifiées à la main

| Indicateur | Série de test | Attendu | Vérifié |
|---|---|---|---|
| EMA p=3 | [1,2,3,4,5] | SMA(1,2,3)=2, puis 3, puis 4 (k=0,5) | ✅ |
| RSI p=2 | [10,11,10.5,11.5] | 66,6667 puis 85,7143 (RS=2 puis 6) | ✅ |
| RSI p=2 | hausse continue / baisse continue / plat | 100 / 0 / 50 | ✅ |
| ATR p=2 | 3 barres construites | 2,0 puis 1,5 (Wilder) | ✅ |
| ADX p=2 | hausse monotone | +DI=66,67 · −DI=0 · ADX=100 | ✅ |
| ADX p=2 | baisse monotone | +DI=0 · −DI=40 · ADX=100 | ✅ |
| MACD | série constante 100 | MACD=0, histogramme=0 | ✅ |
| MACD | rampe | histogramme = MACD − signal | ✅ |
| Structure | 6 barres montantes / descendantes / plates | UP / DOWN / RANGE | ✅ |

### Un échec réel, révélateur

`adx_baisse_monotone` a échoué au premier passage : j'avais écrit « −DI > 60 » par intuition.
Le calcul manuel donne **−DI = 40** — `100 × (1+1) / (2,5+2,5)`. Le code était juste, **mon
attente était fausse**. J'ai remplacé l'assertion approximative par la valeur exacte.
C'est précisément le genre d'erreur qu'un test « ça a l'air plausible » laisse passer.

## 4. Cas limites couverts (31 tests)

- **Période insuffisante** : EMA, RSI, MACD, ATR, ADX, structure → `null`, jamais d'exception ;
- **Valeur invalide** (NaN, infini) : l'indicateur refuse toute la série au lieu de la propager ;
- **Série courte** : la taille de sortie reste égale à la taille d'entrée ;
- **Série plate** : RSI = 50, MACD = 0 (pas de division par zéro) ;
- **Validation de série** : `high < low`, clôture nulle, NaN, horodatages non croissants,
  barres insuffisantes — chacun détecté avec un message précis.

## 5. Séparation des familles — structurelle, pas décorative

| Famille | Ce que le code impose |
|---|---|
| VOLATILITY | profil propre ; aucune reprise des seuils GOLD |
| BOOM_CRASH | profil **distinct** (`isBoomFamily`), obligatoire pour les spikes asymétriques |
| STEP | profil distinct, hors périmètre tant que les cotations manquent |

`CfdProfile` : **tous les paramètres sont nullables et vides par défaut**. `enabled` exige les
7 paramètres renseignés **et** une date de calibration **et** un échantillon ≥ 2 000 barres.
Trois tests vérifient qu'aucune famille ne peut être activée par défaut, y compris un profil
entièrement rempli mais non calibré.

## 6. Résultats réels

```
:app:testDebugUnitTest (suite complète)  →  493 tests, 0 échec   (31 nouveaux)
:app:lintDebug                           →  0 erreur, 13 avertissements
:app:assembleDebug                       →  BUILD SUCCESSFUL
```

Les 462 tests précédents passent toujours : **aucune régression**, donc aucune règle GOLD touchée.

## 7. Ce que ce lot ne fait pas — volontairement

- **Aucun signal BUY/SELL** : il n'existe pas encore de machine à états CFD. Un indicateur n'est
  pas un signal.
- **Aucun seuil** : `rsiOverbought`, `adxTrendThreshold`, `atrStopMultiplier`, `riskRewardRatio`
  sont à `null`. Ils seront calibrés sur vos données réelles, famille par famille.
- **Aucune activation** : `CfdProfileDefaults.all()` → 3 profils, 3 désactivés.
- **Aucun branchement** à l'UI, aux notifications ou au RiskGate.

## 8. APK

`GoldSniperPro-v2.7.0-lot18.2-indicators.apk` — build debug. **Visuellement identique à la
v2.5.0** : ce lot est une bibliothèque interne, non branchée. Il prouve que tout compile et que
rien ne régresse.

## 9. Pour la suite (LOT 18.3), il me faut toujours

Les CSV `export_mt5/` (script `tools/mt5/export_deriv_indices.py`). Sans eux, je ne peux calibrer
aucun des 7 paramètres — et je refuse de les choisir à votre place en les appelant « standards ».
