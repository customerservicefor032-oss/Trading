# LOT 12 — GOLD UNIQUEMENT (XAUUSD) : H1 + RETRACEMENT M15 30–60 % + CONFIRMATION M5

## HYPOTHÈSE NON CONFIRMÉE

Aucune variante ne satisfait les critères. Aucun code de production modifié, RiskGate,
notifications et paramètres inchangés, **v2.2.0 reste la référence**.

---

## 1. Vérification des spécifications du contrat GOLD — ce qui est vérifiable

Requête `contracts_for` sur `frxXAUUSD` : l'API publique renvoie **16 contrats**, tous des
**options / multiplicateurs** :

```
CALL, PUT, HIGHER, LOWER, ONETOUCH, NOTOUCH, RANGE, UPORDOWN,
EXPIRYMISS, EXPIRYMISSE, EXPIRYRANGE, EXPIRYRANGEE, MULTUP, MULTDOWN
```

Champs publiés : `barrier`, `barriers`, `contract_category`, `contract_type`, `default_stake`,
`expiry_type`, `market`, `submarket`, `underlying_symbol`, `min/max_contract_duration`.

**Aucun champ `lot`, `contract_size`, `min_volume`, `volume_step` ni `pip_value`.**

| Question | Réponse vérifiée |
|---|---|
| Taille du contrat MT5 GOLD | **non publiée par l'API** — 100 oz/lot reste une hypothèse |
| Lot minimum MT5 | **non publié** — 0,01 reste une hypothèse |
| Commission | **non publiée** — 0 supposé |

Je ne peux donc pas « vérifier les spécifications réelles du contrat GOLD sur Deriv MT5 » avec
les moyens publics. Je le dis au lieu de le simuler. **Analyse de sensibilité** (§ 6) : la
conclusion ne dépend pas de ce paramètre dans une plage réaliste.

---

## 2. Protocole

| Élément | Valeur |
|---|---|
| Données | 60 969 bougies M5 réelles, **317,4 jours** ; M15 et H1 agrégés depuis le M5 |
| Tendance H1 | EMA21/50, séparation > 0,5 ATR H1 |
| Retracement M15 | position 30–60 % de la dernière impulsion (40–70 % en SELL) |
| Déclencheurs M5 | `AUCUN` (pullback seul, référence) · `ENGULF/PIN` · `REPRISE EMA9` · `CASSURE LOCALE` |
| Filtre anti-tard | testé **en ablation** (avec / sans), jamais empilé avec autre chose |
| SL | `max(1,2 × ATR M5 ; structure ± 0,1 ATR)` — jamais réduit |
| TP | 1,5 R |
| Coûts | spread 0,20 + slippage 0,05 USD/oz (hypothèses), commission 0 |
| Découpage | 60 / 20 / 20 ; sélection sur **DEV + VALID seulement** |
| Statistiques | Wilson 95 % + bootstrap 2 000 tirages |

---

## 3. Contribution de chaque déclencheur (mesurée seule)

| Déclencheur | DEV n | DEV E[R] | VALID n | VALID E[R] | Lecture |
|---|---|---|---|---|---|
| **AUCUN** (pullback seul) | 8 494 | +0,007 | 2 692 | **−0,023** | pas d'avantage |
| ENGULF/PIN | 1 810 | +0,027 | 555 | +0,004 | ~0 |
| **REPRISE EMA9** | 3 998 | +0,021 | 1 294 | +0,009 | ~0, gros échantillon |
| CASSURE LOCALE | 1 327 | +0,009 | 441 | −0,008 | ~0 |

**Aucun déclencheur n'apporte d'avantage réel** : les espérances positives sont de +0,004 à
+0,027 R, avec des intervalles bootstrap qui contiennent tous zéro.

### Ablation du filtre anti-entrée-tardive

| Variante | DEV n | DEV E[R] | VALID n | VALID E[R] |
|---|---|---|---|---|
| ENGULF/PIN | 1 810 | +0,027 | 555 | +0,004 |
| ENGULF/PIN + anti-tard | **27** | +0,247 | **7** | −0,211 |

Le filtre détruit 98,5 % des signaux et laisse des échantillons inexploitables (n = 7). Son
apparente réussite en DEV (+0,247 R) s'effondre en VALID. **Il n'apporte rien de mesurable.**

---

## 4. Test final — une seule fois

La sélection DEV+VALID a retenu `AUCUN + anti-tard` (meilleure moyenne). Résultat :

| Sens | n | WR | PF | E[R] | DD (R) | Bootstrap 95 % |
|---|---|---|---|---|---|---|
| TOUS | **66** | 53,0 % | 1,30 | +0,070 | 5,6 | [−0,099 ; +0,232] |
| BUY | 9 | 22,2 % | 0,03 | **−0,581** | 5,4 | [−0,849 ; −0,300] |
| SELL | 57 | 57,9 % | 1,96 | +0,173 | 3,7 | [+0,015 ; +0,334] |

**66 trades au lieu des 300 exigés** : l'échantillon hors échantillon est insuffisant, et je
n'ai pas le droit d'en tirer une conclusion. Le BUY est significativement perdant sur 9 trades,
ce qui interdit de parler de « signaux BUY et SELL fiables ».

Je note aussi une faiblesse de méthode : la sélection a favorisé une variante à petit
échantillon (n = 120 en DEV) parce qu'elle avait la meilleure moyenne. Les variantes à gros
échantillon (REPRISE EMA9, 3 998 trades) affichent +0,021 / +0,009 R : c'est la vraie mesure,
et elle vaut zéro.

---

## 5. BUY vs SELL — asymétrie non robuste

| Variante | DEV BUY | DEV SELL | VALID BUY | VALID SELL |
|---|---|---|---|---|
| AUCUN | −0,043 | +0,055 | −0,004 | −0,043 |
| ENGULF/PIN | −0,054 | **+0,100** | +0,014 | −0,006 |
| REPRISE EMA9 | −0,080 | **+0,110** | +0,048 | −0,033 |
| CASSURE LOCALE | −0,058 | +0,072 | −0,004 | −0,012 |

Le SELL domine en DEV et s'inverse en VALID, sauf pour REPRISE EMA9 où c'est l'inverse. **Aucune
stabilité directionnelle** : c'est du bruit d'échantillonnage, pas un biais exploitable.

---

## 6. Finançabilité à 50 USD — 0 % dans tous les cas

| Variante | Signaux | Risque médian au lot mini | Finançables | Capital requis |
|---|---|---|---|---|
| AUCUN | 13 939 | 10,86 USD | **0 (0,00 %)** | 1 086 USD |
| AUCUN + anti-tard | 216 | 24,80 USD | **0 (0,00 %)** | 2 480 USD |
| ENGULF/PIN | 2 925 | 11,77 USD | **0 (0,00 %)** | 1 177 USD |
| REPRISE EMA9 | ~6 600 | ~11 USD | **0 (0,00 %)** | ~1 100 USD |

Sensibilité à la taille du contrat (stop médian de la variante de référence = 11,77 USD/100 oz) :

| Contrat | Risque au lot mini | Verdict |
|---|---|---|
| 100 oz | 1,18 USD | REFUSÉ |
| 50 oz | 0,59 USD | REFUSÉ |
| 10 oz | 0,12 USD | finançable |
| 5 oz | 0,06 USD | finançable |

Autrement dit : **il faudrait un contrat GOLD ≤ ~4 oz par lot** pour qu'un trade passe dans
0,50 USD. Un contrat de 10 oz (micro-or) suffirait — mais Deriv MT5 GOLD est standard, et je ne
peux pas le vérifier via l'API. **Capital nécessaire avec le contrat standard : ~1 100 USD.**

---

## 7. Comparaison avec v2.2.0

| Stratégie | DEV E[R] | VALID E[R] | TEST E[R] | PF test | Finançable à 50 USD |
|---|---|---|---|---|---|
| **v2.2.0** (LOT 10.7) | +0,018 | −0,035 | +0,071 | 1,15 | 0 % |
| H1+retracement (REPRISE EMA9) | +0,021 | +0,009 | non consommé* | — | 0 % |
| H1+retracement (sélectionnée) | +0,039 | +0,233 | +0,070 (n=66) | 1,30 | 0 % |

\* le test final n'est consommé qu'une fois, pour la variante sélectionnée.

**La nouvelle architecture ne fait pas mieux que la v2.2.0** : +0,021 R contre +0,018 R en DEV,
+0,009 contre −0,035 en VALID. L'écart est de l'ordre du bruit, et aucune des deux n'est
finançable à 50 USD.

---

## 8. Conclusion — HYPOTHÈSE NON CONFIRMÉE

1. **Aucun avantage statistique** : toutes les espérances sont ≤ +0,027 R avec des intervalles
   contenant zéro ; les variantes à gros échantillon sont à l'équilibre.
2. **Aucun déclencheur M5 ne se détache** : mesurés séparément, ils donnent tous ~0. Le filtre
   anti-tard réduit l'échantillon de 98,5 % sans bénéfice reproductible.
3. **BUY et SELL ne sont pas fiables** : l'asymétrie s'inverse entre DEV et VALID, et le BUY du
   test final est significativement perdant (−0,581 R sur 9 trades).
4. **Échantillon hors échantillon insuffisant** : 66 trades contre 300 exigés.
5. **0 % des 13 939 signaux sont finançables** à 50 USD. Capital nécessaire : ~1 100 USD.
6. **Aucun code de production modifié.** v2.2.0 reste la référence : notifications, graphiques,
   journal, RiskGate et paramètres inchangés.

## 9. Fichiers

- `tools/backtest/lot12_study.py` — déclencheurs mesurés seuls, ablation, test unique,
  finançabilité, sensibilité au contrat.
- `tools/backtest/lot12_results.txt` — sortie intégrale.
- `tools/backtest/data/candles_m5_long.json` — 60 969 bougies M5 réelles.
- **Aucun fichier de l'application modifié.**

Aucune rentabilité annoncée. APK inchangé : **v2.2.0 (code 19)**.
