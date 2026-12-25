# BTCUSD_SMC_PRO — Cahier des charges technique

Version 1.0 — document de conception, avant tout code.

Aucune promesse de rentabilite n'est faite ici. Les concepts SMC sont
discretionnaires a l'origine ; les coder perd forcement une partie du
jugement humain. Le seul juge sera un backtest hors echantillon.

---

## 0. Decision d'architecture

Un indicateur ne doit pas passer d'ordres. `OnCalculate` est rappele a
chaque tick et a chaque recalcul d'historique : on obtient des ordres
en double, aucun suivi de position et aucun etat apres redemarrage.

L'ensemble est donc livre en deux briques :

| Fichier | Role |
|---|---|
| `BTCUSD_SMC_PRO.mq5` | indicateur : analyse, zones, fleches, buffers |
| `BTCUSD_SMC_PRO_EA.mq5` | EA : lit les buffers via `iCustom`, execute et gere le risque |

L'EA est la seule brique autorisee a envoyer des ordres. L'indicateur
reste utilisable seul, en observation.

---

## 1. Definitions precises des conditions

### 1.1 Swing High / Swing Low

Pivot fractal de largeur `InpSwingSpan` (defaut 2, soit 5 barres).

```
SwingHigh[i] : high[i] > high[i-1..i-k] et high[i] > high[i+1..i+k]
SwingLow[i]  : low[i]  < low[i-1..i-k] et low[i]  < low[i+1..i+k]
```

**Regle anti-repaint** : un pivot en `i` n'est connu qu'a la cloture de
la barre `i+k`. Toute decision utilisant ce pivot doit etre prise avec
`shift >= k`.

### 1.2 HH / HL / LH / LL

Sur les deux derniers swings confirmes du meme type :

```
HH : SH[n] > SH[n-1]        LH : SH[n] < SH[n-1]
HL : SL[n] > SL[n-1]        LL : SL[n] < SL[n-1]
```

Tendance locale : haussiere si `HH et HL`, baissiere si `LH et LL`,
sinon indeterminee.

### 1.3 BOS — Break of Structure (continuation)

```
BOS haussier : cloture > dernier SH confirme, structure locale haussiere
BOS baissier : cloture < dernier SL confirme, structure locale baissiere
```

Cloture de corps, pas meche (`InpBosUseClose = true`). Une meche qui
depasse ne vaut pas cassure.

### 1.4 CHOCH — Change of Character (retournement)

```
CHOCH haussier : structure baissiere, cloture > dernier LH
CHOCH baissier : structure haussiere, cloture < dernier HL
```

Difference avec le BOS : le BOS prolonge, le CHOCH casse le sens
contraire. Un CHOCH contre le biais H1 est rejete (voir section 3).

### 1.5 Order Block

```
OB haussier : derniere bougie baissiere avant l'impulsion qui a produit le BOS/CHOCH haussier
OB baissier : derniere bougie haussiere avant l'impulsion baissiere
```

Zone = `[low, high]` de la bougie, ou le corps seul si
`InpObUseBody = true`.

Etats suivis : `frais` (jamais touche), `touche`, `mitige` (cloture
traversante). Un OB mitige est retire du calcul.

### 1.6 Fair Value Gap

Desiquilibre 3 barres :

```
FVG haussier en i : low[i] > high[i-2]      zone = [high[i-2], low[i]]
FVG baissier en i : high[i] < low[i-2]      zone = [high[i], low[i-2]]
```

Suivi du taux de remplissage. Valide tant que `remplissage < 50 %`
(`InpFvgMaxFill`). Un FVG connu seulement a la cloture de `i`.

### 1.7 Liquidity Sweep

```
Sweep haussier : meche sous un SL confirme, puis cloture au-dessus, en InpSweepMaxBars barres
Sweep baissier : meche au-dessus d'un SH confirme, puis cloture en dessous
```

Le niveau balaye doit etre un swing confirme, pas un extreme quelconque.

### 1.8 Filtre de tendance H1

```
biais = +1 si EMA50 > EMA200 et pente EMA50 > 0 sur InpSlopeBars
biais = -1 si EMA50 < EMA200 et pente EMA50 < 0
biais =  0 sinon (neutre, aucun trade)
```

Valeurs lues sur barres **cloturees** uniquement.

### 1.9 RSI 14

Role de filtre, jamais de declencheur.

```
BUY  : RSI > 50 et RSI < InpRsiMaxBuy  (70 par defaut)
SELL : RSI < 50 et RSI > InpRsiMinSell (30 par defaut)
```

### 1.10 Confirmation M5

Le declenchement exige, sur M5 cloture :

```
sens du signal = sens du CHOCH/BOS M5
cloture au-dela du milieu de la zone OB/FVG
```

---

## 2. Regles BUY et SELL

### BUY — toutes les conditions, sur barre cloturee

| # | Condition | Timeframe |
|---|---|---|
| 1 | EMA50 > EMA200 | H1 |
| 2 | pente EMA50 > 0 | H1 |
| 3 | structure haussiere (HH et HL) ou CHOCH haussier recent | M15 |
| 4 | BOS haussier dans les `InpBosMaxBars` dernieres barres | M15 |
| 5 | prix dans un OB haussier frais | M15 |
| 6 | un FVG haussier recouvre cet OB | M15 |
| 7 | sweep de liquidite sur un SL anterieur | M15 |
| 8 | RSI14 dans la fenetre 50..70 | M5 |
| 9 | CHOCH ou BOS haussier confirme | M5 |
| 10 | cloture > milieu de zone | M5 |
| 11 | spread sous plafond, session ouverte, pas de news | — |
| 12 | aucune position ouverte, limites du jour respectees | — |

### SELL

Miroir exact des douze lignes.

---

## 3. Conflits identifies et arbitrages

| Conflit | Arbitrage |
|---|---|
| CHOCH M15 contre le biais H1 | **H1 gagne** : setup rejete |
| OB haussier et FVG baissier qui se recouvrent | zone ambigue : aucun trade |
| Barre qui balaye un SH et un SL | indecision : setup rejete |
| M15 haussier et M5 baissier | attendre l'alignement, jamais de M5 contre M15 |
| RSI en surachat et signal BUY | rejete (on ne poursuit pas le prix) |
| Deux OB qui se chevauchent | le plus recent gagne, l'ancien est invalide |
| Meme BOS utilise deux fois | un BOS = un trade, marque `consomme` |
| H1 neutre (EMA plates ou croisement) | aucun trade |
| BOS et CHOCH sur la meme barre | le CHOCH l'emporte, il est plus significatif |

---

## 4. Regles d'invalidation

Avant l'entree :

- cloture au-dela de l'OB dans le mauvais sens : OB invalide, setup annule
- FVG rempli a plus de 50 % : zone invalide
- setup non declenche apres `InpSetupTTLBars` : expiration
- BOS contraire sur M15 avant l'entree : annulation
- bascule du biais H1 : annulation de tous les setups en attente

Apres l'entree :

- stop sous le bas de l'OB (BUY) moins `InpSlBufferAtr x ATR`
- cloture sous le bas de l'OB : structure cassee, sortie
- un seul trade par BOS, temps de repos apres une perte

---

## 5. Architecture modulaire

```
BTCUSD_SMC_PRO/
  BTCUSD_SMC_PRO.mq5        indicateur
  BTCUSD_SMC_PRO_EA.mq5     execution
  Include/
    SMC_Swing.mqh           pivots, HH/HL/LH/LL
    SMC_Structure.mqh       machine BOS / CHOCH
    SMC_OrderBlock.mqh      detection, mitigation, fraicheur
    SMC_Fvg.mqh             detection, remplissage
    SMC_Liquidity.mqh       sweeps
    SMC_Trend.mqh           biais H1
    SMC_Signal.mqh          agregation, portes, score
    SMC_Risk.mqh            lots, SL/TP, limites du jour
    SMC_Draw.mqh            objets et buffers
```

Flux : H1 fixe le biais, M15 produit zones et structure, M5 declenche.

### Buffers de l'indicateur

| Buffer | Contenu |
|---|---|
| 0 | fleche BUY |
| 1 | fleche SELL |
| 2, 3 | haut et bas de l'OB courant |
| 4, 5 | haut et bas du FVG courant |
| 6 | biais H1 (-1, 0, +1) |
| 7 | score du setup |

---

## 6. Repainting et look-ahead bias

C'est la section qui decide si le backtest veut dire quelque chose.

| Risque | Regle imposee |
|---|---|
| Pivot utilise trop tot | decision avec `shift >= InpSwingSpan` |
| BOS lu sur la barre en cours | evaluation sur `[1]` uniquement |
| EMA H1 plus recente que la barre M5 | lire la derniere barre H1 **cloturee avant** l'heure M5 |
| Zone connue avant sa cloture | OB et FVG valides seulement a `i+1` |
| `CopyBuffer` avec shift 0 | interdit pour toute decision |
| Objets redessines | `OnCalculate` idempotent, objets crees une fois |
| Signal qui bouge | test visuel : une fleche posee ne se deplace jamais |

Test de non-regression obligatoire : le signal produit en direct a
l'instant T doit etre identique a celui du backtest au meme instant T.

---

## 7. Ameliorations que j'ajoute

1. Filtre de spread en pourcentage du prix (BTC : spreads larges).
2. Filtre de session : eviter week-end et heures creuses.
3. SL/TP en ATR, TP1 = 1R, TP2 = 2R, TP3 = 3R.
4. Break-even puis trailing **en R**, jamais en dollars.
5. Une seule position, deux trades par jour maximum.
6. Plafond de perte journaliere **avec fermeture automatique** des positions.
7. Duree de vie des setups (`InpSetupTTLBars`) contre les zones perimees.
8. Suivi des BOS consommes : pas de reentree sur la meme structure.
9. Persistance de l'etat de l'EA apres redemarrage.
10. Idempotence : verification de `PositionsTotal()` avant envoi.
11. Negociation du mode de remplissage avec le broker.
12. Respect de `SYMBOL_TRADE_STOPS_LEVEL` et `SYMBOL_TRADE_FREEZE_LEVEL`.
13. Filtre news (FOMC, CPI) sur le dollar.
14. Diagnostic permanent : le panneau affiche toujours la raison d'un refus.
15. Protocole de backtest : 2 ans M5, spread reel, puis hors echantillon.

---

## 8. Ce que ce document ne promet pas

- Aucune rentabilite annoncee.
- Aucun resultat avant backtest hors echantillon.
- Les concepts SMC sont subjectifs : le code en donne une version
  deterministe, pas la version d'un trader discretionnaire.

---

## 9. Phasage

| Phase | Livrable | Critere de sortie |
|---|---|---|
| 1 | ce document | validation |
| 2 | indicateur + modules | compile, aucun repaint constate |
| 3 | EA d'execution | ordres idempotents, risque borne |
| 4 | backtest 2 ans | courbe, drawdown, nombre de trades |
| 5 | hors echantillon | confirmation ou abandon |
