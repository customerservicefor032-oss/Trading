# Patch — stop suiveur (NON APPLIQUÉ)

Décision : **ne pas appliquer en l'état.** Deux raisons techniques, pas une
hésitation de principe.

## Blocage 1 — le robot 24/7 partage le moteur

`push/monitor.mjs:10` importe `analyze` depuis `GoldSniperPro_Web/js/analysis.js`.
Toute modification du moteur change **aussi** les alertes du robot GitHub,
sans possibilité de les tester avant publication.

## Blocage 2 — l'échelle de TP est utilisée à 6 endroits

| Fichier | Ligne | Usage |
|---|---|---|
| `js/analysis.js` | `levels()` | calcule tp1 / tp2 / tp3 |
| `js/app.js` | 682 | affiche TP1 · TP2 · TP3 |
| `js/app.js` | 753-755 | affiche TP1, TP2, TP3 |
| `js/app.js` | 842-843 | affiche TP1 et son multiple R |
| `js/alerts.js` | 43-44 | texte de la notification |
| `js/alerts.js` | 48 | objectif annoncé |

Remplacer l'échelle par un suiveur impose de modifier 3 fichiers figés,
dont celui qui produit tes notifications.

---

## Le patch, si tu décides de l'appliquer

### 1. `js/analysis.js` — ajouter un niveau, sans rien retirer

Dans `levels()`, après le calcul de `risk` :

```js
// Stop suiveur : ne descend jamais, ne monte qu'avec le prix.
const trail = atrValue * 2;
```

Puis dans l'objet retourné :

```js
trailingStop: stop,          // valeur initiale = stop normal
trailingAtr: trail,
```

### 2. `js/analysis.js` — mise à jour à chaque bougie

Après l'appel à `levels()`, en disposant des bougies d'entrée et de
`triggerCandleEpoch` :

```js
if (snap.levels && snap.direction !== NEUTRE) {
  const sign = snap.direction === BUY ? 1 : -1;
  const trigger = entry.findIndex((c) => c.epochSeconds === snap.triggerCandleEpoch);
  if (trigger >= 0) {
    const since = entry.slice(trigger);
    const extreme = sign === 1
      ? Math.max(...since.map((c) => c.high))
      : Math.min(...since.map((c) => c.low));
    const candidate = extreme - sign * 2 * atrValue;
    snap.levels.trailingStop = sign === 1
      ? Math.max(snap.levels.stopLoss, candidate)
      : Math.min(snap.levels.stopLoss, candidate);
  }
}
```

### 3. `js/app.js` — afficher la ligne

Après la ligne `TP3` (vers 755) :

```js
<div class="row"><span>Stop suiveur (2 ATR)</span><span class="ok">${nf(s.levels.trailingStop)}</span></div>
```

### 4. Ne pas toucher à `alerts.js`

La notification continue d'annoncer TP1. Le stop suiveur est une information
de sortie, pas un objectif.

---

## Vérification obligatoire avant tout déploiement

1. `node -e "import('./GoldSniperPro_Web/js/analysis.js')"` — le module se charge.
2. Backtest : le stop suiveur recalculé bougie par bougie doit reproduire
   +44 R sur le M5 (contre -23 R aujourd'hui).
3. Régression navigateur des 9 onglets.
4. Comparer une notification réelle du robot avant/après sur le même signal.

## Ce que ce patch ne fait pas

Il n'améliore pas l'entrée. Il ne rend pas le signal prédictif. Il change
seulement la façon dont on sort — le seul levier mesuré, et non prouvé
(t = 1,65 pour un seuil de 2,9).
