# LOT 11 — TENDANCE H1 + PULLBACK M15 + ENTRÉE M5 (étude)

**Verdict : hypothèse non confirmée. Aucune modification de production. v2.2.0 reste la
référence, intacte.**

---

## 1. Protocole

| Élément | Valeur |
|---|---|
| Données | 60 969 bougies M5 réelles (`frxXAUUSD`), **317,4 jours** ; M15 et H1 agrégés depuis le M5 |
| Configurations | **18** = 3 tendances H1 × 2 pullbacks M15 × 3 déclencheurs M5, testées **séparément** |
| Tendance H1 | `EMA21/50` (séparation > 0,5 ATR) · `ADX+DI` (ADX > 20) · `STRUCTURE` (HH/HL ou LH/LL) |
| Pullback M15 | `EMA21` (prix à ±0,35 ATR de l'EMA21) · `RETRACEMENT` (30–60 % de la dernière impulsion) |
| Déclencheur M5 | `ENGULF/PIN` · `REPRISE EMA9` (clôture au-delà de l'EMA9) · `CASSURE LOCALE` (plus haut/bas des 3 bougies) |
| Anti-entrée tardive | rejet si les 3 dernières M15 ont déjà parcouru > 1,5 ATR dans le sens |
| SL | `max(1,2 × ATR M5 ; structure ± 0,1 ATR)` — jamais plus serré que l'ATR |
| TP | 1,5 R (mesuré au LOT 10.7 comme le meilleur compromis) |
| Coûts | spread 0,20 + slippage 0,05 USD/oz (hypothèses), commission 0 |
| Découpage | 60 / 20 / 20 chronologique ; sélection sur **DEV + VALID seulement** |
| Statistiques | Wilson 95 % + bootstrap 2 000 tirages |

---

## 2. Développement — 18 configurations (extrait)

| Tendance H1 | Pullback | Déclencheur | n | WR | PF | E[R] |
|---|---|---|---|---|---|---|
| EMA21/50 | RETRACEMENT | REPRISE EMA9 | 3 875 | 47,4 % | 1,06 | +0,024 |
| ADX+DI | RETRACEMENT | REPRISE EMA9 | 3 035 | 47,8 % | 1,10 | +0,040 |
| EMA21/50 | RETRACEMENT | ENGULF/PIN | 1 772 | 45,9 % | 1,05 | +0,021 |
| EMA21/50 | EMA21 | REPRISE EMA9 | 2 740 | 43,4 % | 0,90 | −0,047 |
| STRUCTURE | EMA21 | CASSURE LOCALE | 293 | 41,6 % | 0,82 | −0,094 |

Les pullbacks par **retracement** battent systématiquement les pullbacks sur **EMA21** : c'est
le seul effet net et cohérent de l'étude (3 tendances × 3 déclencheurs, 9 comparaisons sur 9).
Les déclencheurs, eux, ne se départagent pas : `ENGULF/PIN` et `CASSURE LOCALE` sont proches,
`REPRISE EMA9` produit beaucoup plus de trades pour un résultat comparable.

## 3. Validation — les configurations retournées

Sur les 18, **3 seulement** restent positives en DEV **et** en VALID :

| Configuration | DEV E[R] (n) | VALID E[R] (n) |
|---|---|---|
| EMA21/50 \| RETRACEMENT \| ENGULF/PIN | +0,021 (1 772) | +0,007 (548) |
| EMA21/50 \| RETRACEMENT \| REPRISE EMA9 | +0,024 (3 875) | +0,004 (1 269) |
| STRUCTURE \| RETRACEMENT \| ENGULF/PIN | +0,002 (848) | +0,022 (277) |

Aucune ne dépasse +0,024 R d'espérance : ce sont des stratégies à l'équilibre, pas des edges.

## 4. Test final — une seule fois (configuration retenue)

`EMA21/50 | RETRACEMENT | ENGULF/PIN`, 545 trades hors échantillon (**> 300 exigés ✅**) :

| Segment | Sens | n | WR | PF | E[R] | DD (R) | Bootstrap 95 % |
|---|---|---|---|---|---|---|---|
| DEV | BUY | 854 | 42,7 % | 0,89 | −0,055 | 81,4 | [−0,124 ; +0,013] |
| DEV | SELL | 929 | 49,0 % | 1,22 | **+0,096** | 30,3 | **[+0,026 ; +0,162]** |
| VALID | BUY | 274 | 43,4 % | 1,03 | +0,015 | 20,3 | [−0,112 ; +0,147] |
| VALID | SELL | 274 | 44,9 % | 1,00 | −0,001 | 33,2 | [−0,119 ; +0,123] |
| **TEST** | BUY | 143 | 37,1 % | 0,78 | **−0,129** | 34,1 | [−0,304 ; +0,057] |
| **TEST** | SELL | 402 | 50,5 % | 1,13 | +0,060 | 29,1 | [−0,045 ; +0,160] |
| **TEST** | TOUS | 545 | 47,0 % | **1,02** | **+0,011** | 46,8 | **[−0,075 ; +0,102]** |

Le SELL est le seul groupe avec un intervalle bootstrap excluant zéro… **en développement**. En
validation il tombe à −0,001, et en test à +0,060 avec un intervalle qui contient zéro. C'est le
schéma exact d'un effet qui n'existe pas.

## 5. Le point qui tranche : rien n'est finançable à 50 USD

| Mesure | Valeur |
|---|---|
| Signaux totaux (config retenue) | 2 876 |
| Risque au lot minimum — médiane | **11,61 USD** |
| Risque au lot minimum — minimum | 2,32 USD |
| Budget (50 USD × 1 %) | **0,50 USD** |
| **Signaux finançables** | **0 / 2 876 (0,00 %)** |

Le SL structurel (`max(1,2 ATR ; structure)`) est **plus large** que l'ATR seul : la nouvelle
stratégie est donc *encore moins* finançable que la v2.2.0 à 50 USD. Le RiskGate refuse tout, et
il a raison : forcer le lot minimum signifierait risquer 11,61 USD (23 % du capital) par trade.

**Deux raisons indépendantes de ne rien activer** : espérance non significative, et zéro trade
exécutable dans votre configuration de capital.

---

## 6. Critères de sélection

| Critère | Résultat |
|---|---|
| Espérance nette positive en TEST | +0,011 R (oui, mais non significative) ❌ |
| PF > 1 après coûts en TEST | 1,02 ✅ (marge nulle) |
| Drawdown maîtrisé | 46,8 R cumulés — élevé pour +0,011 R/trade ❌ |
| Cohérence VALID ↔ TEST | SELL : −0,001 → +0,060 ; BUY : +0,015 → −0,129 ❌ |
| ≥ 300 trades hors échantillon | 545 ✅ |
| Risque 1 % respecté | oui, et c'est pourquoi 0 % passe ❌ |
| **Finançable à 50 USD** | **0 % ❌** |

---

## 7. Conclusion

1. **Hypothèse non confirmée.** L'architecture H1 → M15 → M5 est *jouable* (2 876 signaux, PF
   1,02 en test) mais son espérance est nulle : +0,011 R avec un intervalle [−0,075 ; +0,102].
2. **Un seul enseignement solide** : le pullback par **retracement mesuré** (30–60 % de
   l'impulsion) vaut mieux que le pullback sur **EMA21**, dans 9 comparaisons sur 9 en
   développement. C'est une piste pour un futur lot, pas une stratégie.
3. **Rien n'est activable à 50 USD** : 0 % des signaux passent le RiskGate. Ce n'est pas un
   défaut de la stratégie, c'est la taille du contrat d'or face à votre capital.
4. **Aucun code de production modifié** : notifications, graphiques, journal, RiskGate et
   paramètres restent ceux de la v2.2.0.

## 8. Ce que je proposerais ensuite (sans l'implémenter)

- Tester la même architecture **sur une paire forex** où 0,01 lot coûte ~0,4 USD (NZDUSD, USDJPY) :
  c'est là que ces 2 876 signaux deviendraient réellement exécutables.
- Ou accumuler 12 mois de données XAUUSD en direct via le journal de l'app, pour disposer de
  plus de trades hors échantillon sur le couple tendance/pullback.

## 9. Fichiers

- `tools/backtest/lot11_study.py` — 18 configurations, sélection DEV+VALID, test unique.
- `tools/backtest/lot11_results.txt` — sortie intégrale (DEV/VALID/TEST).
- `tools/backtest/lot11_selected_config.txt` — configuration retenue, mesure hors RiskGate,
  taux de passage du gate.
- `tools/backtest/data/candles_m5_long.json` — 60 969 bougies M5 réelles.
- **Aucun fichier de l'application modifié.**

Aucune rentabilité annoncée. APK inchangé : **v2.2.0 (code 19)**.
