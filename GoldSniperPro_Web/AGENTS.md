# GoldSniperPro_Web — repères

PWA servie par GitHub Pages, sans build : modifier `index.html`, `styles.css`,
`js/*.js`, puis bumper le cache dans `sw.js` (`gsp-vNN`) et le numéro de build
dans `index.html` (`app.js?v=…` et `<span id="build">`).

## Tests

```
node tests/run.mjs          # suite complète, attendu 530 PASS / 0 FAIL
```

## Labo de backtest (séparé du moteur, ne pas mélanger avec `js/`)

```
node lab/probe.mjs                     # profondeur d'historique disponible par instrument
node lab/spreads.mjs                   # spread médian mesuré sur le flux Deriv
LAB_SYMBOLS=R_10,R_50 node lab/fetch_multi.mjs   # 12 mois M1/M5/M15 par instrument
node lab/lab4.mjs                      # comparatif multi-instruments, écrit lab/data/lab4.json
node lab/lab3.mjs                      # labo or de référence (H1/M15, bande 15–25 USD)
```

Les données (`lab/data/`) sont ignorées par git. Le flux Deriv ne donne que
~1,5 jour de M1 sur le forex et l'or, mais plus de 100 000 bougies M1 sur les
indices de volatilité : la règle live exacte (déclencheur M1) n'est
reproductible sur 12 mois que sur ces indices.

Résultats et limites : `lab/RAPPORT_INSTRUMENTS.md`.

## Règles à ne pas casser

Moteur de signal, score et seuils, calcul SL/TP, calcul du lot, règles de
session et journalisation restent intacts. Aucune règle de trading n'est
modifiée pour faire apparaître des signaux : un réglage non validé reste
étiqueté « non validé ».
