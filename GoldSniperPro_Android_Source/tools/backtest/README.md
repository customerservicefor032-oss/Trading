# Banc de mesure du moteur (lot 8)

Ce dossier ne fait pas partie de l'application : il sert à **mesurer** une règle avant
de l'implémenter en Kotlin.

## Pourquoi

Le moteur affiche des scores et des refus ; sans mesure, impossible de savoir si une
règle supplémentaire améliore la sélection ou ne fait que réduire le nombre de signaux.
`engine_backtest.py` est un portage fidèle de `SignalEngine.kt` (mêmes indicateurs, même
ordre de filtres) : les chiffres produits sont donc comparables à ce que fait l'app.

## Utilisation

```bash
pip install websocket-client

# 1. récupérer l'historique public (aucun identifiant)
python3 fetch_history.py --granularity 300 --pages 12 --out candles_m5.json
python3 fetch_history.py --granularity 900 --pages 5  --out candles_m15.json
python3 fetch_history.py --granularity 3600 --pages 2 --out candles_h1.json

# 2. comparer les variantes de règle de tendance
python3 engine_backtest.py --m5 candles_m5.json --m15 candles_m15.json
python3 engine_backtest.py --m5 candles_m5.json --m15 candles_m15.json --spread 1.24
```

## Ce que le banc ne fait pas

- pas de slippage, pas de commission : seul un spread constant est déduit ;
- sorties simulées (SL 1,2 ATR, TP 1R/1,6R/2,2R, horizon 24 bougies), pas les règles
  réelles du suivi de position ;
- un seul symbole, une seule période : les chiffres ne sont pas une prévision ;
- aucune optimisation de paramètres : modifier un seuil pour « faire monter » le taux
  de réussite est du surapprentissage, et ce n'est pas le but.
