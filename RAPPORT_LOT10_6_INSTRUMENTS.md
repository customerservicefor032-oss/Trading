# LOT 10.6 — QUELS INSTRUMENTS DERIV TIENNENT DANS 50 USD À 1 %

**Aucun code modifié. Aucun instrument ajouté. Risque 1 %, RiskGate et exécution manuelle
inchangés.** Étude menée sur l'API publique Deriv, données réelles, le 27/11/2026.

---

## 1. Ce que l'API publique publie — et ce qu'elle ne publie pas

Requête `active_symbols` (95 symboles actifs) : l'API renvoie `symbol`, `market`, `submarket`,
`exchange_is_open`. **Elle ne renvoie ni `pip`, ni taille de contrat, ni volume minimum, ni
valeur du point** (champ `pip` = `None` sur les 11 instruments testés).

| Champ demandé | Publié par l'API publique ? |
|---|---|
| taille du contrat | **non** |
| volume minimum / pas de volume | **non** |
| valeur du point | **non** |
| spread | **non** (mesuré par moi sur les ticks bid/ask) |
| pip | **non** (absent de la réponse) |

Conséquence assumée : les tailles de contrat utilisées ci-dessous sont les **spécifications
MT5 standard** (forex 100 000 unités, or 100 oz, argent 5 000 oz). Elles ne sont **pas**
confirmées par l'API et doivent être vérifiées dans l'application MT5 avant tout trade. C'est
exactement la limite que vous avez demandé de ne pas franchir.

---

## 2. Méthode de calcul

```
coût_unitaire = spread mesuré + 0,5 pip de slippage
stop          = 1,2 × ATR(M5)   [M15 : 1,5 × ATR(M15)]
risque_USD    = (stop + coût) × taille_contrat × 0,01 lot   [÷ USDJPY si cotation JPY]
capital_min   = risque_USD × 100           (pour que 1 % couvre ce risque)
```

Données : 5 000 bougies M5 par instrument (≈ 17 jours) pour l'ATR ; spread = **médiane de
ticks bid/ask réels** capturés en direct (~12 s par instrument). Le slippage de 0,5 pip est une
hypothèse, pas une mesure.

---

## 3. Résultats — classement pour 50 USD

| Rang | Instrument | Spread mesuré | ATR M5 | **Risque M5 à 0,01 lot** | Capital min M5 | Risque M15 | Capital min M15 |
|---|---|---|---|---|---|---|---|
| **1** | **NZDUSD** | 0,00009 | 0,00023 | **0,41 USD** | **41 USD** | 0,76 | 76 |
| **2** | **USDJPY** | 0,011 | 0,0432 | **0,43 USD** | **43 USD** | 0,84 | 84 |
| **3** | **EURUSD** | 0,00009 | 0,00030 | **0,50 USD** | **50 USD** | 0,96 | 96 |
| **4** | **AUDUSD** | 0,00008 | 0,00031 | **0,50 USD** | **50 USD** | 0,99 | 99 |
| 5 | USDCHF | 0,00010 | 0,00033 | 0,54 | 54 | 1,03 | 103 |
| 6 | USDCAD | 0,00013 | 0,00033 | 0,58 | 58 | 1,08 | 108 |
| 7 | EURJPY | 0,018 | 0,0585 | 0,59 | 59 | 1,12 | 112 |
| 8 | GBPUSD | 0,00013 | 0,00036 | 0,61 | 61 | 1,16 | 116 |
| 9 | GBPJPY | 0,0265 | 0,0739 | 0,75 | 75 | 1,43 | 143 |
| 10 | **XAUUSD** | 0,73 | 6,29 | **8,28** | **828** | 17,91 | 1 791 |
| 11 | **XAGUSD** | 0,0193 | 0,1398 | **9,35** | **935** | 20,27 | 2 027 |

Lecture immédiate :
- **4 instruments tiennent dans 50 USD en M5** : NZDUSD, USDJPY, EURUSD, AUDUSD.
- **Aucun ne tient en M15** : le meilleur (NZDUSD) demande **76 USD**.
- L'or est **20 fois** hors budget : 828 USD de capital pour un seul lot minimum.

---

## 4. Pourquoi l'or bloque et le forex passe

| | XAUUSD | EURUSD |
|---|---|---|
| ATR M5 | 6,29 USD | 0,00030 |
| Stop 1,2 ATR | 7,55 USD | 0,00036 |
| 1 lot = | 100 onces → **755 USD/oz** | 100 000 unités → **36 USD** |
| 0,01 lot | **7,55 USD de risque** | **0,36 USD** |
| Budget 0,50 | couvre 6 % du stop | couvre 139 % du stop |

Un contrat d'or vaut 100 onces : le plus petit mouvement exploitable coûte déjà 100 fois plus
qu'une paire de devises. Aucune méthode de stop ne compense cet écart sans le réduire
artificiellement — ce qui est exclu.

---

## 5. Comparaison qualité de données / coûts

| Instrument | Spread | Spread / ATR | Données M5 publiques | Verdict |
|---|---|---|---|---|
| NZDUSD | 0,9 pip | 3,9 % | oui | coûts faibles, volatilité modérée |
| USDJPY | 1,1 pip | 2,5 % | oui | coûts faibles, cotation JPY (conversion) |
| EURUSD | 0,9 pip | 3,0 % | oui | référence, très liquide |
| AUDUSD | 0,8 pip | 2,6 % | oui | coûts les plus faibles |
| XAUUSD | 73 cents | 11,6 % | oui | coûts 4× plus lourds en proportion |

Le spread relatif à l'ATR est **3 à 4 fois plus faible sur les majeures** que sur l'or : chaque
trade coûte proportionnellement moins cher. C'est un argument de qualité, pas de rentabilité.

---

## 6. Recommandation (aucune activation)

1. **Ne pas augmenter le capital maintenant** : 50 USD suffisent en **M5 sur NZDUSD ou USDJPY**
   (risque 0,41–0,43 USD, sous le budget de 0,50).
2. **M15 est hors budget** : il faut 76 USD (NZDUSD) à 96 USD (EURUSD). Si vous voulez du M15,
   l'objectif chiffré est **80 USD**, pas 500.
3. **L'or reste le pire choix à 50 USD** : 828 USD de capital minimum pour un lot.
4. Avant tout ajout d'instrument, il faudra : vérifier les specs réelles dans MT5 (contrat,
   lot mini, pas, commission), puis rejouer le LOT 10.5 sur ces instruments — l'étude ci-dessus
   mesure la **faisabilité du risque**, pas la rentabilité de la stratégie.

**Aucun instrument n'a été ajouté à l'application.** Le symbole reste `frxXAUUSD` et l'APK
reste la v2.2.0.

---

## 7. Limites de cette étude

- Taille de contrat **non publiée** par l'API : hypothèse MT5 à confirmer dans l'application.
- ATR sur **5 000 bougies** (≈ 17 jours) par instrument, pas 6 mois : c'est une mesure de
  volatilité récente, pas une étude de performance.
- Spread = médiane sur ~12 s de ticks : indicatif, pas une moyenne journalière.
- Slippage 0,5 pip : hypothèse.
- **Aucun backtest de la stratégie sur ces instruments** : la faisabilité du risque ne dit rien
  de l'espérance. C'est le LOT 10.6b, à faire avant toute décision.

## 8. Fichiers

- `tools/backtest/lot106_instruments.py` — requêtes API, mesure des spreads, calculs.
- `tools/backtest/data/lot106_instruments.json` — résultats bruts.
- **Aucun fichier de l'application modifié.**
