# Archive — module BTCUSD v1 (Hybrid Adaptive)

**Statut : abandonné. Ne pas réactiver.**

Ce dossier contient le module BTCUSD v1 et la bascule d'instrument, sortis de
`GoldSniperPro_Web/` le 2026-12-20 pour que le site publié ne contienne plus
aucun fichier BTC.

## Pourquoi

- Backtest sur 365 jours : espérance brute +0,049 R/trade, t = 1,12 — non significative.
- Après frais modérés : -38,8 R. Out-of-sample : 49,6 % de réussite, -2 R.
- Contrôle placebo : indiscernable d'entrées aléatoires (Welch t = 0,75).
- Stratégie v2 (Trend Breakout) : également NON VALIDÉE sur fenêtre scellée
  (5 critères sur 6 échouent, placebo supérieur à la stratégie).

## Contenu

```
js/btc/activation.js   verrou (toujours actif : isBtcEnabled() renvoie false)
js/btc/alerts.js       construction d'alertes, neutralisée par le verrou
js/btc/analysis.js     moteur Hybrid Adaptive
js/btc/feed.js         client WebSocket Deriv
js/btc/profile.js      spécifications broker (champs null, jamais validées)
js/btc/risk.js         dimensionnement
js/instrument-switch.js  bascule Gold/BTC, refuse désormais BTC
```

## Dépendance

`js/btc/analysis.js` importe les indicateurs purs de
`GoldSniperPro_Web/js/engine.js` (lecture seule). C'est le seul lien avec le
code de production, et il ne modifie rien.

## Preuves

- `tests/btc/run.mjs` — 45 tests
- `tests/btc/disable.test.mjs` — 19 tests de blocage
- `research/btc/` — données, comparaison d'approches, rapport de validation

Ces scripts ne sont pas chargés par le site : ils ne servent qu'à documenter.
