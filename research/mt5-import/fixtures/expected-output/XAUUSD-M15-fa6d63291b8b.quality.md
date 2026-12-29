# Qualité des données — XAUUSD M15

Importé le 2026-12-20T13:31:33.078Z

## Source

| | |
|---|---|
| Fichier | `FIXTURE-XAUUSD-M15.csv` |
| SHA-256 brut | `fa6d63291b8b54a6b0101948756f19b4a3ff90d83f2e903d39238de220f1852e` |
| Séparateur | tabulation |
| En-tête | <date> | <time> | <open> | <high> | <low> | <close> | <tickvol> | <vol> | <spread> |
| Lignes rejetées | 0 |

## Série

| | |
|---|---|
| Bougies | 1996 |
| Période UTC | 2026-01-08T06:15:00.000Z → 2026-02-09T16:15:00.000Z |
| Durée | 32 jours |
| Couverture | 64.12 % |
| Décalage déclaré | 2 h (GMT+2 hiver / GMT+3 été (typique MT5)) |
| SHA-256 normalisé | `7aefcf3bcc52a0fecac3f8ac4354482768f01bcc14a698406c1f183a2d3474d2` |

## Contrôles

| Contrôle | Résultat |
|---|---|
| Doublons | 1 |
| Hors grille M15 | 0 |
| OHLC incohérentes | 0 |
| Bougies plates | 1 |
| Bougies non clôturées | 0 |
| Trous | 23 (1118 bougies absentes) |

## Spread dans le fichier

min 25 · médiane 25 · p95 25 · max 25 (unités du fichier)

## Plus grands trous

| Après | Jusqu'à | Bougies absentes |
|---|---|---|
| 2026-01-09T20:45:00.000Z | 2026-01-12T00:00:00.000Z | 204 |
| 2026-01-16T20:45:00.000Z | 2026-01-19T00:00:00.000Z | 204 |
| 2026-01-23T20:45:00.000Z | 2026-01-26T00:00:00.000Z | 204 |
| 2026-01-30T20:45:00.000Z | 2026-02-02T00:00:00.000Z | 204 |
| 2026-02-06T20:45:00.000Z | 2026-02-09T00:00:00.000Z | 204 |
| 2026-01-19T16:30:00.000Z | 2026-01-20T00:00:00.000Z | 29 |
| 2026-01-21T09:15:00.000Z | 2026-01-21T10:45:00.000Z | 5 |
| 2026-01-08T21:45:00.000Z | 2026-01-08T23:00:00.000Z | 4 |
| 2026-01-12T21:45:00.000Z | 2026-01-12T23:00:00.000Z | 4 |
| 2026-01-13T21:45:00.000Z | 2026-01-13T23:00:00.000Z | 4 |

## Ouvertures hebdomadaires observées

Révèle le fuseau réel du serveur et la présence d'un changement d'heure.

| Mois · heure UTC · jour | Occurrences |
|---|---|
| 01 00:00 j1 | 3 |
| 02 00:00 j1 | 2 |

## Verdict

**À CORRIGER AVANT TOUT BACKTEST :**

- 1 horodatage(s) en double — le fichier contient des lignes répétées
- couverture 64.1 % — trous importants