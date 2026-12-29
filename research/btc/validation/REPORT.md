# Validation finale — BTC Trend Breakout v2

**Date d'ouverture de la fenêtre scellée :** 2026-12-20T12:17:30Z (ouverture unique)
**Verdict : NON VALIDÉ** — 5 critères préenregistrés sur 6 échouent.

## Intégrité

| Élément | SHA-256 |
|---|---|
| `spec.json` | `c4aea9e4afcd279d267616a3385ea6b551a6e5cd23aa4205bf03f0bd2dcd5324` |
| `engine.mjs` | `fc93f79136769046…` |
| `bitstamp-m5.json.gz` | `c489f88d40dd658c…` |

Données : Bitstamp BTC/USD M5 — 315 360 bougies — 2023-12-21 → 2026-12-20 — couverture 100 %.
Fenêtre scellée : 2025-10-08 → 2026-12-20 (438 jours). Jamais consultée avant cette exécution.

## Résultats (864 trades)

| Scénario | Trades | Réussite | PF | Net R | Moy/trade | DD max | Série pertes | t |
|---|---|---|---|---|---|---|---|---|
| S0 brut | 864 | 22,1 % | 1,05 | +36,8 | +0,043 | 31,4 | 17 | 0,63 |
| S1 spread 3 | 864 | 22,1 % | 1,04 | +26,4 | +0,031 | 34,3 | 17 | 0,45 |
| **S2 spread 10 + slippage + commission** | 864 | 22,1 % | **0,96** | **-29,1** | -0,034 | **59,8** | 17 | **-0,50** |
| S3 spread 30 + slippage + commission | 864 | 22,0 % | 0,83 | -136,7 | -0,158 | 154,6 | 17 | -2,33 |

## Sous-périodes (S2)

| | Période | Trades | Réussite | Net R |
|---|---|---|---|---|
| T1 | 2025-10-08 → 2026-03-03 | 281 | 21,7 % | -9,3 |
| T2 | 2026-03-03 → 2026-07-27 | 278 | 20,1 % | -30,3 |
| T3 | 2026-07-27 → 2026-12-20 | 305 | 24,3 % | +10,5 |

## Walk-forward (exploration uniquement, 6 plis, coûts S2)

| Pli | Période | Trades | Réussite | PF | Net R |
|---|---|---|---|---|---|
| P1 | 2023-12 → 2024-04 | 139 | 31,7 % | 1,43 | +44,1 |
| P2 | 2024-04 → 2024-07 | 194 | 27,3 % | 1,20 | +29,7 |
| P3 | 2024-07 → 2024-11 | 208 | 24,5 % | 1,16 | +27,9 |
| P4 | 2024-11 → 2025-03 | 195 | 27,2 % | 1,25 | +36,8 |
| P5 | 2025-03 → 2025-06 | 220 | 25,9 % | 1,23 | +39,5 |
| P6 | 2025-06 → 2025-10 | 211 | 19,9 % | 0,85 | **-26,7** |

5 plis positifs sur 6, mais décroissance régulière puis bascule négative sur le dernier pli —
annonce directe du résultat de la fenêtre scellée.

## Sens, jour, régime (S2)

- BUY : 309 trades, 21,0 %, **-35,4 R**
- SELL : 555 trades, 22,7 %, **+6,3 R**
- Meilleurs jours : vendredi +11,3 R, lundi +11,4 R
- Pires jours : mercredi -27,1 R, dimanche -26,2 R
- Régimes : HAUTE +52,4 R · NORMALE -38,1 R · BASSE -43,5 R

## Placebo

| | Trades | Réussite | PF | Moy/trade |
|---|---|---|---|---|
| Entrées aléatoires | 2 000 | 24,6 % | 1,15 | **+0,1157 R** |
| Stratégie | 864 | 22,1 % | 1,05 | **+0,0426 R** |

Écart : **-73,1 mR par trade**, Welch t = **-0,90**.
La stratégie fait **moins bien que le hasard** sur la fenêtre scellée.

## Critères préenregistrés

| Critère | Valeur | Seuil | Résultat |
|---|---|---|---|
| Net R en S2 | -29,12 R | > 0 | ✗ |
| Profit Factor | 0,96 | ≥ 1,15 | ✗ |
| t de Student | -0,50 | ≥ 1,96 | ✗ |
| Sous-périodes positives | 1/3 | ≥ 2 | ✗ |
| Drawdown maximal | 59,8 R | ≤ 25 R | ✗ |
| Nombre de trades | 864 | ≥ 100 | ✓ |

## Contrôles anti-biais

- Violations look-ahead : **0**
- Chevauchements de positions : **0**
- Entrées hors clôture M15 : **0**
- Conformité moteur/spécification : **14/14**

## Capital

Hypothèse 1 lot = 1 BTC (non confirmée Weltrade) :
- centile 10 % : ATR 101 → stop 152 → risque 0,01 lot **1,52 USD** → capital 152 USD
- médiane : ATR 214 → stop 321 → risque **3,21 USD** → capital 321 USD
- centile 90 % : ATR 411 → stop 616 → risque **6,16 USD** → capital 616 USD

Budget réel (50 USD × 1 %) : **0,50 USD**. Le lot minimum coûte 3 à 12 fois le budget.

## Conclusion

La stratégie n'est pas validée. L'avantage observé en exploration (+151,3 R) ne s'est pas reproduit
(-29,1 R). Le contrôle placebo montre que les entrées de cassure n'apportent rien de mesurable :
des entrées tirées au hasard, avec la même structure de sortie, ont fait mieux sur cette période.

Aucun paramètre n'a été modifié après consultation des résultats.
