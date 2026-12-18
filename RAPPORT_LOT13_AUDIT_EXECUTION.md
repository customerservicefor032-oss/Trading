# LOT 13 — AUDIT D'EXÉCUTION GOLD / DERIV MT5

**Conclusion : GOLD n'est pas finançable avec 50 USD sans forcer le lot minimum.**
Aucun code de production, aucun signal, aucun RiskGate, aucune notification modifiés.

---

## 1. Les huit caractéristiques demandées — état réel

| Caractéristique | Valeur | Statut |
|---|---|---|
| Contract size | — | **INCONNU** — non publié par l'API publique |
| Minimum volume | — | **INCONNU** — non publié |
| Volume step | — | **INCONNU** — non publié |
| Tick size | — | **INCONNU** — 2 décimales *observées* sur les cotations publiques |
| Tick value | — | **INCONNU** — dérivable seulement si contract size et tick size connus |
| Commission | — | **INCONNU** — 0 supposé dans toutes les études précédentes |
| Spread réel | **0,62–0,78 USD/oz**, médiane **0,66** | **MESURÉ** (77 ticks bid/ask publics, 75 s) |
| Devise du compte | — | **INCONNU** — USD supposé |

Ce que renvoie réellement l'API publique pour `frxXAUUSD` :

- `active_symbols` : `symbol`, `market`, `submarket`, `exchange_is_open` — **pas de `pip`** (champ `None`).
- `contracts_for` : 16 contrats, tous **options / multiplicateurs** (CALL, PUT, MULTUP, MULTDOWN,
  ONETOUCH, RANGE…), avec `barrier`, `default_stake`, `expiry_type`, `min/max_contract_duration`.
  **Aucun champ `lot`, `contract_size`, `min_volume`, `volume_step`, `pip_value`.**

Je n'ai donc **aucune** des spécifications MT5 demandées, et je ne les inventerai pas. Les études
précédentes (LOT 10.5 à 12) reposaient sur l'hypothèse 100 oz × 0,01 lot : elle est ici
explicitement étiquetée **hypothèse non vérifiée**, et l'audit ci-dessous montre que la
conclusion ne dépend pas d'elle.

---

## 2. Ce qui est mesuré : distances de stop réellement observées

Sur 60 969 bougies M5 (317 jours), stop = 1,2 × ATR(14) :

| Statistique | 1,2 × ATR | max(ATR ; structure) |
|---|---|---|
| p10 (plus serré) | 3,39 USD/oz | 3,75 |
| **médiane** | **5,69** | **6,84** |
| p90 | 11,60 | 16,00 |
| max | 90,22 | 188,94 |

Spread mesuré : **0,66 médian** (0,62–0,78). Slippage : hypothèse 0,05.

---

## 3. Ce que le budget de 0,50 USD impose — sans aucune hypothèse

```
risque = (stop + coûts) × contract_size × min_volume ≤ 0,50 USD
donc     contract_size × min_volume ≤ 0,50 / (stop + coûts)
```

| Cas | Produit maximal autorisé | Si min_volume = 0,01 | Si contract = 100 oz |
|---|---|---|---|
| stop médian ATR (5,69) + 0,25 | **0,0841** | contract ≤ **8,41 oz** | min_volume ≤ **0,00084** lot |
| stop médian structurel (6,84) + 0,25 | 0,0705 | contract ≤ 7,05 oz | min_volume ≤ 0,00070 |
| stop p10 (3,39) + 0,25 — cas le plus favorable | 0,1373 | contract ≤ 13,73 oz | min_volume ≤ 0,00137 |

**Il faudrait donc soit un contrat ≤ 8 oz, soit un volume minimum ≤ 0,0008 lot.** Aucun des deux
n'existe dans les spécifications MT5 standard (contrat 100 oz, lot minimum 0,01, pas de 0,01).
Aucune méthode de stop ne comble cet écart sans réduire artificiellement la distance — ce qui est
exclu.

---

## 4. Capital nécessaire (hypothèse 100 oz × 0,01 lot, explicitement non vérifiée)

| Distance de stop | Risque au lot mini | Capital pour 0,5 % | **Capital pour 1 %** | Capital pour 2 % |
|---|---|---|---|---|
| p10 ATR (3,39) | 3,64 USD | 728 USD | **364 USD** | 182 USD |
| **médiane ATR (5,69)** | **5,94 USD** | 1 189 USD | **594 USD** | 297 USD |
| p90 ATR (11,60) | 11,85 USD | 2 370 USD | **1 185 USD** | 592 USD |
| médiane structurelle (6,84) | 7,09 USD | 1 419 USD | **709 USD** | 355 USD |

Lecture : **≈ 600 USD** pour traiter un signal médian à 1 %, **≈ 1 200 USD** pour traiter les
signaux à stop large (p90) sans jamais dépasser 1 %. C'est cohérent avec le LOT 12 (1 100 USD).

---

## 5. Sensibilité au spread et au slippage (risque USD au lot minimum)

| spread \ slip | 0,00 | 0,05 | 0,10 | 0,20 | 0,30 |
|---|---|---|---|---|---|
| 0,10 | 5,79 | 5,84 | 5,89 | 5,99 | 6,09 |
| **0,20** | 5,89 | **5,94** | 5,99 | 6,09 | 6,19 |
| 0,50 | 6,19 | 6,24 | 6,29 | 6,39 | 6,49 |
| 1,00 | 6,69 | 6,74 | 6,79 | 6,89 | 6,99 |
| 1,50 | 7,19 | 7,24 | 7,29 | 7,39 | 7,49 |

Le spread multiplie le risque par 1,24 entre 0,10 et 1,50 ; le slippage ajoute 0,30 au pire.
**Les coûts ne sont pas le facteur bloquant** : ils déplacent le risque de 5,79 à 7,49 USD, quand
il faudrait descendre à 0,50 USD. Le facteur bloquant est `contract_size × min_volume`.

---

## 6. Comparaison avec les cotations MT5

**Aucun export MT5 n'a été fourni** : la comparaison n'est pas possible. Je ne demande aucun
identifiant, mot de passe, token ni accès au compte — et je n'en ai pas besoin.

Pour la faire, il suffirait d'un export de ticks ou de bougies depuis MT5 **desktop**
(`F2` → Historique → symbole GOLD → Exporter au format CSV). Je pourrais alors comparer :
écart de cotation, décalage horaire, spread MT5 vs 0,66 mesuré, et surtout **lire les
spécifications réelles** (contract size, min volume, step, tick value, commission) affichées
dans la fenêtre « Spécification » du symbole.

---

## 7. Conclusion obligatoire

**GOLD n'est pas finançable avec 50 USD, et aucune modification du lot minimum ne doit être
forcée.**

1. Budget disponible : **0,50 USD** par trade (50 × 1 %).
2. Risque au lot minimum observé : **3,64 à 11,85 USD** selon la distance de stop — soit **7 à
   24 fois** le budget.
3. Pour tenir dans 0,50 USD, il faudrait `contract_size × min_volume ≤ 0,084`, c'est-à-dire un
   contrat ≤ 8 oz ou un lot minimum ≤ 0,0008. Aucun des deux n'existe en standard.
4. **Capital nécessaire** : ≈ **600 USD** pour les signaux médians à 1 %, ≈ **1 200 USD** pour
   couvrir les stops larges.
5. Le RiskGate de la v2.2.0 refuse donc **correctement** tous les signaux : ce n'est pas un
   défaut, c'est le seul comportement honnête possible.

**Ce qui reste inconnu et doit le rester jusqu'à vérification dans MT5** : contract size,
volume minimum, volume step, tick size, tick value, commission, devise du compte. Les chiffres
de capital ci-dessus dépendent de l'hypothèse 100 oz × 0,01 lot ; s'ils diffèrent dans MT5, les
montants changent proportionnellement, **mais pas la conclusion** tant que le produit
`contract_size × min_volume` reste supérieur à 0,084.

---

## 8. Fichiers

- `tools/backtest/lot13_audit.py` — mesure du spread, distribution des stops, tables de risque.
- `tools/backtest/lot13_results.txt` — sortie intégrale.
- **Aucun fichier de l'application modifié.** APK inchangé : v2.2.0 (code 19).
