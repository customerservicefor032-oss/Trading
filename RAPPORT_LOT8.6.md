# LOT 8.6 — SPREAD ET COÛTS D'EXÉCUTION

Base : **v1.8.3** (`versionCode 12`) — aucune règle modifiée.
Date : 26/11/2026 · 351 signaux sur 365 jours · XAUUSD Deriv · TP fixe 1R · risque 0,25 USD.

---

## 1. Conclusion

**Oui, les coûts expliquent l'espérance négative — et ils l'expliquent entièrement.**
Mais la marge brute est elle-même si faible qu'elle ne prouve rien.

| Mesure | Valeur |
|---|---|
| Espérance **brute** (sans aucun frais, contrefactuel) | **+0,094 R** par trade |
| Coût réel médian par trade | **0,169 R** |
| Espérance **nette** à l'hypothèse des lots 8.2–8.5 (spread 0,92 + 0,10) | **−0,074 R** |
| Espérance nette au **spread mesuré** (0,62 + 0,10) | **−0,025 R** |
| Espérance nette au spread mesuré, sans slippage | **−0,008 R** |

Deux faits qui comptent :

1. **Le coût est la cause directe du signe négatif.** +0,094 R de marge brute moins 0,169 R
   de frais donne −0,074 R. Le coût n'est pas une explication approximative : c'est
   l'arithmétique exacte du résultat.
2. **L'hypothèse de spread utilisée jusqu'ici était trop pessimiste d'environ 0,05 R par
   trade.** Le spread réel mesuré sur le flux Deriv est de **0,62–0,65 USD**, pas 0,92.
   Toutes les études précédentes (lots 8.2 à 8.5) ont donc sous-estimé l'espérance de
   ~0,05 R. Cela ne change **aucun classement** — toutes les variantes partageaient le même
   coût — mais cela change le niveau : on est à l'équilibre, pas franchement perdant.

**Et pourtant rien ne devient activable** : au spread réel, l'espérance reste négative ou
nulle, et la marge brute de +0,094 R n'est pas distinguable de zéro (IC ±0,15 R).

---

## 2. Données réellement disponibles — et ce qui ne l'est pas

### 2.1 Ce que l'API publique Deriv permet

| Donnée | Disponible ? |
|---|---|
| Bougies M5/M15 (milieu) sur 1 an | ✅ oui, `ticks_history` |
| Ticks historiques avec **bid/ask** | ❌ **non** : `ticks_history` ne publie que le milieu |
| Ticks temps réel avec bid/ask | ✅ oui, flux `ticks` |
| Spread historique par session | ❌ non, faute de bid/ask historique |
| Cotations Deriv **MT5** | ❌ non — aucune donnée MT5 ici, aucun identifiant demandé |

Conséquence assumée : le spread n'a pu être mesuré que sur des **fenêtres en temps réel**,
pas sur l'année. Toute affirmation du type « le spread est plus large en Asie » serait une
supposition, pas une mesure. Je ne la fais pas.

### 2.2 Échantillon mesuré

Deux fenêtres indépendantes, session de **Londres**, heure de New York :

| Fenêtre | Ticks | Spread médian | Min | Max | P25 | P95 |
|---|---|---|---|---|---|---|
| 26/11 06:08–06:10 NY | 119 | **0,62** | 0,56 | 0,70 | 0,60 | 0,68 |
| 26/11 06:33–06:35 NY | 121 | **0,65** | 0,54 | 0,71 | 0,63 | 0,70 |

Les deux mesures concordent à 0,03 USD : le spread est stable sur cette période, il ne
s'agit pas d'un artefact d'une minute isolée. ATR M5 au moment de la mesure : **≈ 4 USD**
(marché calme pour l'or).

| Statistique (fenêtre 1) | Valeur |
|---|---|
| Médiane | 0,62 USD |
| Moyenne | 0,62 USD |
| P10 / P90 | 0,59 / 0,66 |
| Part du temps au-dessus de 0,80 | **0,0 %** |
| Part du temps au-dessus de 0,92 (hypothèse des lots précédents) | **0,0 %** |

### 2.3 Retard de réception

| Mesure | Valeur |
|---|---|
| Retard minimal observé | 0,12 s (borne du décalage d'horloge) |
| Retard médian au-dessus du minimum | 0,10 s |
| P95 au-dessus du minimum | 0,29 s |

L'horodatage serveur est à la seconde : ces valeurs sont une borne, pas une latence réseau
exacte. Elles indiquent un flux rapide, sans retard notable.

### 2.4 Cohérence ticks / bougies du même flux

Bougies M5 reconstruites depuis les ticks, comparées aux bougies servies par l'API :

| Bougie (NY) | Ticks | Clôture API | Clôture ticks | Écart |
|---|---|---|---|---|
| 06:05 (complète) | 70 | 3563,47 | 3563,47 | **0,00** |
| 06:10 (tronquée à 06:10:хх) | 49 | 3567,19 | 3564,20 | −2,99 |

La bougie **complète** a une clôture identique au cent près : les deux flux publient le même
milieu et sont cohérents. L'écart de 2,99 USD sur la seconde vient de la fenêtre
d'enregistrement, qui s'arrête avant la clôture — pas d'une divergence de flux.

### 2.5 Comparaison avec Deriv MT5

**Je ne peux pas la faire et je ne l'invente pas.** Aucune donnée MT5 réelle n'est
disponible ici, et je ne demande pas d'identifiant. Je ne peux donc affirmer ni que les deux
flux sont identiques, ni qu'ils diffèrent.

Ce qu'il faudrait, pour une comparaison honnête : un export de ticks MT5 (ou de deals) sur
une même fenêtre, avec les mêmes horodatages. Si tu veux cette comparaison, il faut exporter
depuis MT5 Android/desktop un rapport de ticks ou d'historique de compte, et me le fournir —
ce sont des données de compte, pas des identifiants.

---

## 3. Simulations de coût — mêmes entrées, seul le coût change

Entrées : les 351 signaux de la v1.8.3, inchangés. Sortie : TP 1R (lot 8.5 : c'est le
meilleur réglage). Seul le coût varie.

**Périmètre des scénarios**

| Scénario | Spread | Slippage | Nature |
|---|---|---|---|
| A | 0,92 | 0,10 | hypothèse conservatrice des lots 8.2–8.5 |
| B | 0,62 (médian mesuré) | 0,10 | conditions réelles observées |
| C | 0,62 | 0 | borne basse (slippage nul) |
| D | 0,60 (P25) | 0,05 | conditions favorables |
| E | 0,68 (P95) | 0,30 | conditions défavorables |
| G | 0 | 0 | contrefactuel : marge brute, non négociable |

### 3.1 Développement (182 jours, 160 trades)

| Scénario | Réussite | PF | Espérance | DD | Coût médian |
|---|---|---|---|---|---|
| A | 60,6 % | 1,13 | +0,059 R | 13,4 | 0,152 R |
| B | 60,6 % | 1,24 | **+0,104 R** | 11,5 | 0,108 R |
| C | 60,6 % | 1,28 | +0,119 R | 10,9 | 0,093 R |
| D | 60,6 % | 1,26 | +0,114 R | 11,1 | 0,097 R |
| E | 60,6 % | 1,14 | +0,065 R | 13,2 | 0,146 R |
| G | 60,6 % | 1,54 | +0,213 R | 8,0 | 0,000 R |

### 3.2 Validation (91 jours, 93 trades)

| Scénario | Réussite | PF | Espérance | DD | Coût médian |
|---|---|---|---|---|---|
| A | 46,2 % | 0,60 | −0,250 R | 32,4 | 0,166 R |
| B | 46,2 % | 0,67 | **−0,198 R** | 28,7 | 0,118 R |
| C | 46,2 % | 0,70 | −0,181 R | 27,5 | 0,101 R |
| D | 46,2 % | 0,69 | −0,186 R | 27,9 | 0,106 R |
| E | 46,2 % | 0,61 | −0,243 R | 31,9 | 0,160 R |
| G | 46,2 % | 0,86 | **−0,075 R** | 20,0 | 0,000 R |

### 3.3 Test final (91 jours, 98 trades)

| Scénario | Réussite | PF | Espérance | DD | Coût médian |
|---|---|---|---|---|---|
| A | 53,1 % | 0,78 | −0,125 R | 21,3 | 0,187 R |
| B | 53,1 % | 0,87 | **−0,070 R** | 17,1 | 0,132 R |
| C | 53,1 % | 0,90 | −0,052 R | 15,7 | 0,114 R |
| D | 53,1 % | 0,89 | −0,057 R | 16,1 | 0,119 R |
| E | 53,1 % | 0,79 | −0,117 R | 20,7 | 0,179 R |
| G | 53,1 % | 1,13 | **+0,061 R** | 11,0 | 0,000 R |

### 3.4 Année complète (reconstituée sur les trois segments)

| Scénario | Espérance | Lecture |
|---|---|---|
| G · sans frais | **+0,094 R** | marge brute, non distinguable de zéro |
| C · 0,62, sans slippage | **−0,008 R** | à l'équilibre exact |
| D · favorable | −0,013 R | à l'équilibre |
| B · 0,62 + 0,10 | **−0,025 R** | quasi équilibre |
| E · défavorable | −0,067 R | perdant |
| A · 0,92 + 0,10 | **−0,074 R** | l'hypothèse utilisée jusqu'ici |

**Ce que ça veut dire concrètement** : la stratégie n'est pas « perdante à cause des frais »
au sens où elle serait bonne sans eux. Sa marge brute (TP 1R, 54,7 % de réussite) est de
+0,09 R, à peine au-dessus de zéro et non démontrable. Les frais, eux, sont certains et
valent 0,11 à 0,19 R. Le résultat net est donc la différence de deux quantités dont l'une
est sûre et l'autre incertaine — et c'est l'incertaine qui est plus petite.

### 3.5 Coût tiré au hasard dans la distribution mesurée (300 répétitions)

| Segment | Espérance moyenne | IC 90 % |
|---|---|---|
| Développement | +0,103 R | [+0,103 ; +0,104] |
| Validation | −0,199 R | [−0,200 ; −0,198] |
| Test | −0,071 R | [−0,072 ; −0,070] |

L'intervalle est très étroit : sur 93 à 98 trades, la variabilité du spread réel ne change
presque rien au résultat. **Le coût n'est pas une source d'incertitude ; c'est un terme fixe.**

---

## 4. Filtre économique

Principe : refuser un trade si le coût estimé dépasse x % du risque, c'est-à-dire si
(spread + slippage) / max(1,2 × ATR ; 2 × spread) > x. Avec le spread mesuré.

| Seuil | Signaux gardés | Part refusée | Développement | Validation | Test |
|---|---|---|---|---|---|
| 0,10 | 109 | 68,9 % | +0,098 R (n=75) | −0,234 R (n=26) | +0,417 R (n=8) |
| 0,12 | 178 | 49,3 % | **+0,163 R** (n=101) | −0,261 R (n=48) | −0,205 R (n=29) |
| 0,15 | 280 | 20,2 % | +0,103 R (n=135) | −0,093 R (n=69) | −0,174 R (n=76) |
| 0,20 | 351 | 0,0 % | +0,104 R (n=160) | −0,198 R (n=93) | −0,070 R (n=98) |

Le seuil 0,12 séduit sur le développement (+0,163 R) puis échoue deux fois : −0,261 R en
validation, −0,205 R en test. Le seuil 0,10 affiche +0,417 R en test… sur **8 trades** :
c'est du bruit, exactement le genre de chiffre qu'il ne faut pas lire.

### Bootstrap apparié (filtre contre le scénario B complet)

| Filtre | Validation | Test | Verdict |
|---|---|---|---|
| Seuil 0,12 | −0,065 R [−0,409 ; +0,286] (n=48) | −0,135 R [−0,546 ; +0,274] (n=29) | indistinguable |
| Seuil 0,15 | +0,106 R [−0,201 ; +0,412] (n=69) | −0,103 R [−0,399 ; +0,201] (n=76) | indistinguable |

### Pourquoi ce filtre ne peut pas marcher ici

Le filtre économique est **arithmétiquement presque identique au plancher d'ATR déjà testé**
au lot 8.3 :

- seuil 0,15 → 71 refus, dont **70** auraient aussi été refusés par un plancher ATR à
  3,99 USD (**99 % de recouvrement**) ;
- seuil 0,12 → 173 refus, dont 70 en commun (**40 %**) et 103 supplémentaires, qui sont
  précisément ceux où le résultat se dégrade.

Autrement dit : le filtre de coût n'est pas une idée nouvelle, c'est le plancher de
volatilité déguisé. Le lot 8.3 l'a mesuré (variante V2 « ATR économique ») et l'a rejeté.
**Ne pas l'activer.**

---

## 5. Contraintes respectées

| Contrainte | État |
|---|---|
| Risque max 0,25 USD | ✅ inchangé |
| TP fixe 1R | ✅ conservé |
| Aucun martingale | ✅ |
| Aucun ordre MT5 automatique | ✅ |
| Aucune entrée modifiée | ✅ 351 signaux identiques dans tous les scénarios |
| Aucune nouvelle règle activée | ✅ filtre économique mesuré, **non activé** |
| Aucun identifiant MT5 demandé | ✅ |
| Aucune affirmation sur les flux MT5 | ✅ comparaison déclarée impossible |

---

## 6. Tests — 10 tests, 0 échec

`python3 tools/backtest/lot86_tests.py`

| Test | Ce qu'il prouve |
|---|---|
| `test_invalid_quotes_are_dropped` | ask absent ou ask < bid → tick écarté du calcul |
| `test_latency_is_measured_against_the_receive_time` | retard = réception − horodatage |
| `test_quantiles_do_not_read_past_the_end` | les percentiles ne débordent pas |
| `test_cost_falls_when_volatility_rises` | coût en R diminue quand l'ATR monte |
| `test_the_risk_floor_uses_twice_the_spread` | plancher 2 × spread appliqué si l'ATR est très bas |
| `test_no_cost_scenario_costs_nothing` | scénario G à 0 R |
| `test_the_measured_spread_is_cheaper_than_the_old_assumption` | 0,62 est 0,05 R moins cher que 0,92 à ATR 5 |
| `test_a_quiet_market_is_refused_and_a_volatile_one_is_kept` | filtre économique : refuse le calme, garde la volatilité |
| `test_the_filter_is_almost_a_volatility_floor` | seuil 0,15 ⇒ plancher ATR implicite ≈ 4 USD |
| `test_the_sample_was_taken_in_the_london_session` | l'échantillon est bien en session de Londres |

Tests de l'application (v1.8.3, inchangés) : **245 tests, 0 échec**.

---

## 7. Limites

1. **Spread mesuré sur 4 minutes, un seul moment de la journée** (session de Londres, ATR ≈ 4).
   C'est réel, mais ce n'est pas une caractérisation par session ni par heure. Toute table
   « spread par session » demanderait des données que l'API ne publie pas.
2. **ATR ≈ 4 pendant la mesure** alors que l'ATR médian de l'année est plus élevé : le spread
   observé est probablement représentatif d'un marché calme. Les périodes de news, où le
   spread s'élargit, ne sont pas couvertes — d'où le scénario E.
3. **Aucune comparaison MT5.** Non mesurable ici. Le scénario E (spread P95 + slippage 0,30)
   sert de borne prudente à la place.
4. **Slippage non mesuré** : il dépend de l'exécution réelle chez le broker, invisible depuis
   l'API publique. Les valeurs 0,05 / 0,10 / 0,30 sont des hypothèses, pas des mesures.
5. **La marge brute n'est pas significative** : +0,094 R avec un écart-type de 1 R sur
   351 trades donne un intervalle d'environ ±0,10 R. Elle pourrait être nulle.
6. Aucun test sur téléphone réel ; l'application n'a pas été modifiée.

---

## 8. Recommandations

1. **Corriger l'hypothèse de coût pour les prochains lots** : spread 0,62 plutôt que 0,92,
   avec le scénario 0,92 conservé comme borne haute. Les niveaux d'espérance des lots 8.2 à
   8.5 étaient pessimistes d'environ 0,05 R par trade ; les classements, eux, restent valides
   puisque toutes les variantes partageaient le même coût.
2. **Ne pas activer le filtre économique** : il double le plancher d'ATR (99 % de
   recouvrement au seuil 0,15) et ses résultats hors échantillon sont instables.
3. **Instrumenter le spread dans l'application** (proposition, à valider) : enregistrer
   localement (horodatage, bid, ask) à chaque cotation reçue, dans une table séparée, sans
   toucher aux règles. En quelques jours d'utilisation, on obtiendrait la répartition réelle
   par session et par heure — la seule façon d'obtenir cette donnée, l'API ne la publiant
   pas. C'est une modification purement observationnelle, que je ne fais pas sans ton accord.
4. **Le levier restant est le taux de réussite, pas le coût.** À 54,7 % pour un seuil de
   58,5 % (spread 0,62), il manque 3,8 points. Aucun filtre de coût ne les apporte : il faut
   soit une meilleure sélection des entrées, soit un ratio gain/perte supérieur à 1 — et le
   lot 8.5 a montré que viser plus loin que 1 R échoue sur cet instrument.
5. **Ne pas promettre de rentabilité.** Au spread le plus favorable mesuré et sans slippage,
   l'espérance est de −0,008 R, c'est-à-dire zéro. Ce n'est pas une marge.

---

## 9. Livrables

| Livrable | Emplacement |
|---|---|
| Ce rapport | `RAPPORT_LOT8.6.md` |
| Enregistreur de ticks (bid/ask) | `tools/backtest/fetch_ticks_live.py` |
| Analyse du spread et cohérence des flux | `tools/backtest/lot86_ticks.py` |
| Simulations de coût et filtre économique | `tools/backtest/lot86_study.py` |
| Tests (10) | `tools/backtest/lot86_tests.py` |
| Données brutes | `ticks_xauusd.json` (119 ticks), `ticks2.json` (121 ticks) |
| Source complète | `GoldSniperPro_Android_Source_v1.8.3_lot86.zip` |
| APK | inchangé : `GoldSniperPro-v1.8.3-debug.apk` |

**Aucune règle modifiée, aucun filtre activé, TP 1R conservé, risque 0,25 USD inchangé.
J'arrête ici et j'attends approbation.**
