# RAPPORT DE COMPARAISON PWA / MT5

## Statut — à lire en premier

**Je n'ai pas pu compiler ni exécuter le `.mq5`.** MetaEditor n'existe que sous Windows
et n'est pas disponible dans mon environnement.

Ce rapport contient donc :

| Ce qui est fait | Ce qui reste à faire par toi |
|---|---|
| ✅ Correspondance ligne par ligne des règles | ⏳ Compilation (F7) |
| ✅ Contrôle statique du code | ⏳ Comparaison numérique sur bougies réelles |
| ✅ Liste des écarts attendus | ⏳ Validation des alertes |
| ❌ Valeurs mesurées | — |

Je ne prétends pas que les valeurs sont identiques. Je dis **comment les vérifier**
et **quels écarts sont attendus**.

---

## 1. Correspondance des règles

| Règle PWA (source) | Implémentation MQL5 | Fidélité |
|---|---|---|
| `ema()` amorcée par SMA | `iMA(..., MODE_EMA)` | ✅ même convention |
| `rsi()` Wilder | `iRSI` | ✅ |
| `atr()` Wilder | `iATR` | ✅ |
| `adx()` Wilder | `iADX` buffer 0 | ✅ |
| `macd()` signal **EMA 9** | calcul maison sur `iMA` 12/26 | ✅ forcé en EMA |
| `marketStructure()` | `ComputeStructure()` | ✅ portage direct |
| `factors()` | `Score()` | ✅ mêmes points |
| `smcReading()` | `ComputeSmc()` | ✅ mêmes votes |
| `sessionOf()` | `NySessionOf()` | ✅ + DST US explicite |
| `levels()` | `ComputeLevels()` | ✅ |
| `closedOnly` | index 1 (jamais 0) | ✅ |
| `dataBlocks` | âge bougie + spread | ✅ |
| `technicalGates` | 5 portes | ✅ |
| Conflit SMC | `opposing >= 2` | ✅ |
| Price action | **non implémenté** | ✅ volontaire (affichage seul) |

**Point corrigé pendant le développement** : la porte de confirmation exige
« alignée » (direction ≠ neutre), **pas** « identique à la direction du signal ».
Un désaccord fait perdre 15 points mais ne bloque pas la porte. C'est le comportement
du code PWA (`if (!confirmation.aligned)`), et le code MQL5 a été aligné dessus.

---

## 2. Écarts attendus — à ne pas corriger

| Écart | Cause exacte | Ampleur attendue |
|---|---|---|
| **Frontières H4** | MT5 découpe H4 en heure serveur ; la PWA agrège H1→H4 par `epoch % 14400` (UTC) | contexte H4 peut différer de 1 barre si le décalage serveur n'est pas un multiple de 4 h |
| **Heure New York** | `TimeGMTOffset()` donne le décalage actuel, pas celui de chaque barre historique | 1 h d'erreur possible sur l'historique si le broker change d'offset |
| **MACD** | `iMACD` natif utilise SMA ; j'ai donc recalculé l'EMA 9 manuellement | 0 si le calcul maison est juste — **c'est le premier point à vérifier** |
| **Profondeur d'historique** | l'EMA 9 du MACD est amortie sur 400 barres | écart < 0,01 après convergence |
| **Spread** | celui du broker, pas Deriv | peut changer les blocages de spread |
| **Arrondis** | `iADX` et `iRSI` arrondis au point | < 0,1 |

**Aucune de ces causes ne justifie de modifier la stratégie.** Si un écart apparaît,
il est documenté, pas contourné.

---

## 3. Protocole de comparaison

### Étape 1 — Extraire les bougies MT5

Dans MT5, sur XAUUSD M5 :
1. `Ctrl+S` sur le graphique, ou clic droit → **Enregistrer sous** → CSV.
2. Ouvre le CSV, garde les colonnes : date, open, high, low, close.

### Étape 2 — Extraire les bougies PWA

Le dépôt contient `research/gold/data/xauusd-m5.json.gz` (même format).
Les deux sources ne couvrent pas la même période : **compare sur une plage commune**.

### Étape 3 — Comparer les indicateurs

Pour 20 bougies au hasard, sur la même plage :

| Valeur | Où la lire |
|---|---|
| EMA 9 / 21 / 50 / 200 | ligne du tableau de bord PWA vs `iMA` MT5 |
| RSI | idem |
| MACD histogramme | idem |
| ADX | idem |
| ATR | idem |
| Score BUY / SELL | PWA : facteurs détaillés · MT5 : `d.score` |
| Direction | PWA : état · MT5 : tableau de bord |

**Tolérance acceptée : ±0,1 sur les indicateurs, ±1 point sur le score.**

### Étape 4 — Comparer les signaux

Liste les dates de signaux CONFIRMÉ sur 2 semaines dans les deux systèmes.

| Résultat | Interprétation |
|---|---|
| Mêmes dates, mêmes sens | ✅ portage fidèle |
| Écarts sur quelques barres | vérifier H4 et l'heure NY |
| Écarts systématiques | vérifier le MACD en premier |

---

## 4. Tests à réaliser

| # | Test | Comment | Attendu |
|---|---|---|---|
| 1 | Compilation | F7 dans MetaEditor | 0 erreur |
| 2 | Absence d'ordre | `grep -i "OrderSend\|CTrade\|WebRequest"` | 0 ligne |
| 3 | Aucune flèche sur bougie en cours | observer pendant la formation | aucune flèche ne bouge |
| 4 | Pas de repaint | noter une flèche, attendre 10 bougies | flèche inchangée |
| 5 | Une alerte par signal | attendre 2 signaux | 2 alertes, jamais de doublon |
| 6 | Hors session | tester à 03:00 NY | état ATTENDRE |
| 7 | Historique insuffisant | graphique neuf | message, aucune flèche |
| 8 | POTENTIEL | activer `InpShowPotential` | flèche creuse, score ≥ 70 |
| 9 | Seuil de score | `InpConfirmScore = 90` | moins de signaux |
| 10 | Mode M15 | `InpMode = GS_M15` | stop 1,5 ATR |

---

## 5. Contrôles statiques déjà effectués

| Contrôle | Résultat |
|---|---|
| Accolades équilibrées | ✅ 69 / 69 |
| Parenthèses équilibrées | ✅ 412 / 412 |
| `OrderSend` | ✅ 0 |
| `CTrade` | ✅ 0 |
| `WebRequest` | ✅ 0 |
| `OrderModify` / `OrderClose` | ✅ 0 |
| Taille | 931 lignes, 31 fonctions |
| Type de programme | `indicator_chart_window` — **pas un EA** |

---

## 6. Ce que ce rapport ne dit pas

- **Aucune rentabilité.** L'indicateur reproduit une stratégie, il ne la valide pas.
- **Aucune supériorité de MT5 sur la PWA.** Les deux doivent donner les mêmes signaux.
- **Aucune garantie de compilation sans erreur.** Je n'ai pas MetaEditor ; si le compilateur
  signale quelque chose, envoie-moi le texte exact et je corrige.

---

## 7. Marche à suivre

1. Compile (F7).
2. Si erreurs → envoie-les, je corrige.
3. Si `0 errors` → attache sur XAUUSD M5.
4. Compare 20 bougies selon le §3.
5. Envoie-moi les écarts constatés.

Tant que le §3 n'est pas fait, **on ne peut pas affirmer que le portage est fidèle.**
