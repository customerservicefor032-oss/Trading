# Plus d'occasions, mêmes règles — essai multi-instruments sur 12 mois

Aucun chiffre de ce rapport n'est affiché dans l'application. Rien n'a été
promu : le live reste étiqueté « conditions réunies · non validé ».

## 1. Méthode

Méthode identique au labo 12 mois précédent (`lab/lab3.mjs`) :

- biais : structure des deux timeframes supérieurs (deux sommets et deux creux
  croissants pour un achat) ;
- zone : dernier sommet et dernier creux confirmés du timeframe juste au-dessus ;
- déclencheur : mèche de rejet dans la zone, puis cassure de structure (BOS)
  dans les trois bougies suivantes ;
- filtre : ratio objectif/risque d'au moins 1,5 ;
- sortie : entrée à l'ouverture suivante, stop testé avant l'objectif dans
  chaque bougie, sortie à l'horizon sinon (96 bougies M15, 32 bougies M15 pour
  la variante cassure) ;
- R net = R brut − spread / distance de stop, une seule position à la fois.

Deux configurations par instrument :

1. `H4 sens / H1 zones / M15 déclencheur` — la configuration de référence,
   celle qui a donné 20 trades à +0,63 R sur l'or ;
2. `H1 sens / M15 zones / M5 déclencheur` — la règle live transposée, le
   déclencheur passant de M1 à M5 (voir §2).

Contrôle de fidélité : sur l'or, la configuration 1 redonne 20 trades,
+0,632 R net, PF 2,01, coût 0,041 R — soit la référence annoncée (20 trades,
+0,63 R). Avec la bande d'arrêt 15–25 USD du labo 3, elle redonne 8 trades,
+1,290 R, PF 3,48, exactement les chiffres du labo 3.

## 2. Ce que le flux ne fournit pas : le M1

Sondage direct (`lab/probe.mjs`) : l'historique M1 de ce flux Deriv s'arrête à
environ 1,5 jour pour le forex et l'or (1 807 à 1 868 bougies, puis plus rien),
alors que le M5 et le M15 remontent bien à 12 mois. Sur les indices de
volatilité et le bitcoin, le M1 descend plus loin (plus de 100 000 bougies,
soit environ 2,4 mois au plafond de pagination utilisé).

Conséquence : la variante « or, sens M15, zones M5, déclencheur M1 » n'est pas
mesurable sur 12 mois. Elle a été remplacée par « sens M15, zones M5,
déclencheur M5 » (une seule ligne, §4). Un vrai test M1 reste possible sur les
indices de volatilité avec un téléchargement plus long.

## 3. Spreads mesurés

Médiane de (ask − bid) sur soixante ticks du flux, `lab/spreads.mjs` :

| Instrument | Spread mesuré | Prix type |
|---|---|---|
| XAUUSD | 0,710 USD | 3 600 |
| EURUSD | 0,00010 | 1,07 |
| GBPUSD | 0,00013 | 1,24 |
| USDJPY | 0,012 | 157 |
| BTCUSD | 1,634 USD | 87 000 |
| R_10 | 0,20 | 8 000 |
| R_25 | 0,20 | 2 100 |
| R_50 | 0,008 | 70 |
| R_75 | 8 | 480 000 |
| R_100 | 0,08 | 1 000 |

## 4. Résultats, 12 mois par instrument

Règle d'écartement appliquée avant toute lecture de performance : un instrument
dont le coût du spread dépasse 0,08 R par trade est écarté, le reste n'est pas
mesuré.

| Instrument | Configuration | 4/4 | trades | /mois | stop moyen | coût R | brut R | net R | PF | 1re / 2e moitié |
|---|---|---|---|---|---|---|---|---|---|---|
| XAUUSD | H4 / H1 / M15 | 22 | 20 | 1,7 | 21,23 | 0,041 | +0,673 | **+0,632** | **2,01** | +0,43 / +0,83 |
| XAUUSD | contrôle bande 15–25 USD | 22 | 8 | 0,7 | 18,99 | 0,038 | +1,329 | +1,290 | 3,48 | +0,57 / +2,01 |
| XAUUSD | H1 / M15 / M5 | 61 | 59 | 4,9 | — | 0,089 | écarté | — | — | — |
| XAUUSD | M15 / M5 / M5 | 20 | 19 | 1,6 | — | 0,094 | écarté | — | — | — |
| XAUUSD | cassure + pullback M15 | 125 | 94 | 7,8 | 14,70 | 0,065 | +0,037 | −0,027 | 0,94 | −0,00 / −0,05 |
| XAUUSD | cassure, bande 15–25 USD | 125 | 20 | 1,7 | 18,17 | 0,040 | −0,022 | −0,062 | 0,80 | −0,05 / −0,07 |
| EURUSD | H4 / H1 / M15 | 28 | 22 | 1,8 | — | 0,097 | écarté | — | — | — |
| EURUSD | H1 / M15 / M5 | 52 | 48 | 4,0 | — | 0,174 | écarté | — | — | — |
| GBPUSD | H4 / H1 / M15 | 38 | 32 | 2,7 | — | 0,102 | écarté | — | — | — |
| GBPUSD | H1 / M15 / M5 | 53 | 48 | 4,0 | — | 0,163 | écarté | — | — | — |
| USDJPY | H4 / H1 / M15 | 37 | 28 | 2,3 | — | 0,093 | écarté | — | — | — |
| USDJPY | H1 / M15 / M5 | 51 | 44 | 3,7 | — | 0,144 | écarté | — | — | — |
| BTCUSD | H4 / H1 / M15 | 52 | 43 | 3,6 | 460,40 | 0,005 | −0,099 | −0,104 | 0,85 | −0,25 / +0,03 |
| BTCUSD | H1 / M15 / M5 | 106 | 93 | 7,8 | 214,15 | 0,011 | −0,321 | −0,332 | 0,56 | −0,25 / −0,41 |
| R_10 | H4 / H1 / M15 | 26 | 25 | 2,1 | 8,38 | 0,025 | +0,522 | **+0,498** | **1,81** | −0,21 / +1,15 |
| R_10 | H1 / M15 / M5 | 64 | 58 | 4,8 | 5,03 | 0,042 | +0,138 | +0,096 | 1,14 | +0,06 / +0,13 |
| R_25 | H4 / H1 / M15 | 22 | 20 | 1,7 | 12,93 | 0,017 | +0,106 | +0,089 | 1,14 | −0,30 / +0,48 |
| R_25 | H1 / M15 / M5 | 58 | 52 | 4,3 | 6,30 | 0,034 | −0,220 | −0,254 | 0,66 | −0,25 / −0,26 |
| R_50 | H4 / H1 / M15 | 21 | 21 | 1,8 | 0,80 | 0,012 | +0,168 | +0,156 | 1,25 | +0,39 / −0,05 |
| R_50 | H1 / M15 / M5 | 71 | 66 | 5,5 | 0,49 | 0,018 | −0,022 | −0,040 | 0,94 | −0,41 / +0,33 |
| R_75 | H4 / H1 / M15 | 20 | 20 | 1,7 | 479,82 | 0,019 | −0,103 | −0,122 | 0,83 | −0,45 / +0,20 |
| R_75 | H1 / M15 / M5 | 62 | 56 | 4,7 | 279,75 | 0,031 | −0,094 | −0,125 | 0,83 | +0,06 / −0,31 |
| R_100 | H4 / H1 / M15 | 21 | 21 | 1,8 | 9,62 | 0,010 | −0,048 | −0,058 | 0,92 | +0,13 / −0,23 |
| R_100 | H1 / M15 / M5 | 74 | 71 | 5,9 | 6,35 | 0,014 | −0,014 | −0,028 | 0,96 | −0,08 / +0,02 |

Répartition par session des lignes qui passent le filtre de coût (part des
trades) :

| Instrument | Configuration | Asie | Londres | New York | Hors session |
|---|---|---|---|---|---|
| XAUUSD | H4 / H1 / M15 | 20 % | 20 % | 10 % | 50 % |
| XAUUSD | cassure + pullback | 20 % | 28 % | 33 % | 19 % |
| BTCUSD | H4 / H1 / M15 | 33 % | 23 % | 14 % | 30 % |
| R_10 | H4 / H1 / M15 | 20 % | 16 % | 28 % | 36 % |
| R_25 | H4 / H1 / M15 | 20 % | 20 % | 20 % | 40 % |
| R_50 | H4 / H1 / M15 | 33 % | 5 % | 14 % | 48 % |
| R_75 | H4 / H1 / M15 | 35 % | 20 % | 10 % | 35 % |
| R_100 | H4 / H1 / M15 | 19 % | 14 % | 33 % | 33 % |

## 5. Lecture

1. Les occasions existent ailleurs : jusqu'à 106 signaux 4/4 par an sur le
   bitcoin et 74 sur le R_100, contre 22 sur l'or. L'objectif « plus
   d'occasions » est atteignable en nombre.
2. Le spread les tue sur le forex. Le stop naturel du forex est de quelques
   pips ; un spread de 1 à 1,3 pip coûte 0,09 à 0,17 R par trade, au-delà du
   plafond de 0,08 R. Ces quatre instruments sont écartés d'office, comme
   demandé, et leur performance n'est pas lue.
3. Sur les instruments qui passent le filtre de coût, deux seulement gardent un
   avantage : l'or (+0,632 R, PF 2,01) et le R_10 (+0,498 R, PF 1,81). Le R_50
   est marginal (+0,156 R) avec une seconde moitié négative. Le R_25, le R_75,
   le R_100 et le bitcoin sont négatifs ou nuls.
4. Le déclencheur M5 multiplie la fréquence par 2,5 à 3 mais divise le
   R/trade par deux à cinq. Sur l'or, il fait passer le coût du spread de
   0,041 R à 0,089 R : écarté.
5. La variante cassure + pullback donne 94 trades par an sur l'or, huit fois
   plus que la règle actuelle, mais son espérance est nulle (−0,027 R, PF 0,94)
   et le reste avec la bande d'arrêt du labo 3 (−0,062 R). Elle n'apporte pas
   d'avantage en l'état.
6. Aucune configuration ne réunit les quatre critères du labo (100 trades,
   +0,15 R, PF 1,3, seconde moitié positive). Le R_10 en est le plus proche
   (25 trades, +0,498 R, PF 1,81) mais sa première moitié est négative : c'est
   une piste à mettre en suivi, pas une promotion.

## 6. Prochaine étape utile

Le seul levier qui augmente vraiment les occasions sans dégrader le R/trade est
le déclencheur M1 d'origine, absent du flux sur 12 mois. Il est disponible en
profondeur sur les indices de volatilité (plus de 100 000 bougies M1 déjà
téléchargées). Le test honnête suivant est donc : règle live exacte
(H1 sens, M15 zones, M1 déclencheur) sur R_10 et R_50, sur la profondeur M1
réellement disponible, avec le même protocole.

## 7. Reproductibilité

```
node lab/probe.mjs          # profondeur d'historique par instrument
node lab/spreads.mjs        # spread médian mesuré
LAB_SYMBOLS=... node lab/fetch_multi.mjs   # 12 mois M1/M5/M15 par instrument
node lab/lab4.mjs           # comparatif complet, écrit lab/data/lab4.json
```

Les données téléchargées restent dans `lab/data/multi/`, ignoré par git.
