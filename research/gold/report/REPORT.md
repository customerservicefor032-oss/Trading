# Audit historique — moteur Gold

**Moteur inchangé. Aucune alerte, aucun ordre, aucun déploiement.**

## Données

| | |
|---|---|
| Source | Deriv `frxXAUUSD` M5 |
| Bougies | 69 171 |
| Période | 2025-12-22 → 2026-12-18 (362 jours) |
| Couverture | 66,4 % (l'or ne cote pas le week-end) |
| Empreinte epochs | `a75b6fc8d395f38e…` |
| Contexte | XAUUSD 4 362 → 3 651 (**-16,3 %**), plus bas 3 427, plus haut 5 595 |

### Validation des dates

- Fenêtre demandée au-delà de 362 jours : **refusée**. L'API a renvoyé des bougies du
  2026-12-13 pour une demande portant sur le 2025-12-19. Le téléchargeur a rejeté la fenêtre.
- 58 trous supérieurs à 2 h, tous justifiés : 50 week-ends (~51 h), plus Noël,
  Nouvel An, MLK, Presidents Day, Memorial Day, Labor Day, Thanksgiving, Good Friday.
- Aucun doublon, aucune bougie non clôturée, aucune incohérence OHLC.

## Résultats — SCALPING M5 (mode affiché par défaut)

68 951 évaluations · **1 083 confirmations** (BUY 422 / SELL 661) · 2,99/jour
41 879 évaluations bloquées par le filtre session NY (60,7 %) · 0 violation look-ahead
**0 signal exécutable sur 1 083** avec 50 USD

| Sortie | Trades | Réussite | PF brut | Brut | S1 | S2 | S3 | DD (S2) | Série |
|---|---|---|---|---|---|---|---|---|---|
| 1 R | 460 | 52,0 % | 1,07 | +15,5 | -1,6 | **-41,4** | -98,2 | 44,9 | 8 |
| 1,5 R | 394 | 43,1 % | 1,13 | +28,5 | +13,8 | **-20,5** | -69,4 | 35,9 | 9 |
| 2 R | 350 | 35,1 % | 1,08 | +19,0 | +6,0 | **-24,4** | -67,8 | 44,8 | 9 |

Placebo (2 R) : stratégie +0,0471 R/trade · hasard +0,0050 R · **Welch t = 0,50**

## Résultats — SCALPING M15

22 832 évaluations · **375 confirmations** (BUY 100 / SELL 275) · 1,04/jour
13 863 bloquées par la session NY · 0 violation look-ahead · **0 exécutable sur 375**

| Sortie | Trades | Réussite | PF brut | Brut | S1 | S2 | S3 | DD (S2) | Série | t (S2) |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 R | 159 | 56,0 % | 1,27 | +19,0 | +16,0 | +9,1 | -0,8 | 17,1 | 8 | 1,51 |
| 1,5 R | 134 | 45,5 % | 1,25 | +18,4 | +16,0 | +9,6 | +1,2 | 22,0 | 13 | 1,25 |
| **2 R** | **123** | **43,9 %** | **1,57** | **+39,0** | **+36,7** | **+31,3** | **+23,7** | **15,6** | **13** | **1,89** |

Sens (2 R, S2) : BUY 35 trades · 31,4 % · **-4,2 R** | SELL 88 trades · 48,9 % · **+35,6 R**
Sous-périodes (2 R, S2) : T1 +25,0 (t 2,66) · T2 **-6,4** · T3 +12,7 → **2/3 positives**
Placebo (2 R) : stratégie +0,3171 R/trade · hasard +0,0050 R · **Welch t = 2,25**

## Sessions

Le moteur est configuré `NY_ONLY` : **aucun signal Asie ni Londres n'est possible par
construction**. 60,7 % des évaluations sont bloquées par ce filtre. Tous les trades
sont donc en session New York.

## Coûts

| Scénario | Hypothèse |
|---|---|
| S0 | aucun frais |
| S1 | spread 0,30 USD |
| S2 | spread 0,60 + slippage 0,20 × 2 = 1,00 USD |
| S3 | spread 1,20 + slippage 0,40 × 2 = 2,00 USD |

Commission non incluse : barème Weltrade inconnu. À 0,01 lot elle resterait sous 0,015 R.

## Contrôles

- 0 violation de look-ahead sur 91 783 évaluations.
- 473 sorties recalculées indépendamment : **473/473 conformes**.
- 2 bugs trouvés et corrigés **dans mon harnais** (indice M15 utilisé comme indice M5 ;
  dernier trade clos sans scan). Le moteur n'a jamais été modifié.

## Capital

Distance au stop médiane : **8,11 USD**. Contrat XAUUSD : 100 oz (0,01 lot = 1 oz).
Budget à 0,5 % de 50 USD : **0,25 USD**.

- Capital requis pour 0,01 lot à 0,5 % : **1 622 USD**
- Capital requis pour 0,01 lot à 1 % : **811 USD**

## Verdict

**INSUFFISAMMENT VALIDÉ.**

- Mode M5 : aucun avantage mesurable, négatif dès que les frais dépassent 0,30 USD.
- Mode M15 à 2 R : positif sur tous les scénarios de frais, bat le placebo, mais
  t = 1,89 après frais (seuil 1,96), 123 trades, 2/3 sous-périodes, avantage porté
  uniquement par les SELL. Six configurations ont été testées : le seuil corrigé
  (Bonferroni) est 2,39.
