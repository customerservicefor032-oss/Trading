#!/usr/bin/env python3
"""Lot 8.5 — simulateur de sorties en **prix d'exécution**, séquence conservatrice.

Conventions, identiques pour toutes les stratégies (seule la sortie change) :

1. Entrée au close de la bougie de signal, **au prix d'exécution** :
   achat = close + spread/2 ; vente = close - spread/2.
2. Toute sortie se fait au prix d'exécution opposé : niveau - spread/2 - slippage
   (achat) ou niveau + spread/2 + slippage (vente).
   Le coût total d'un aller-retour vaut donc (spread + slippage) / R, exactement comme dans
   les lots 8.2 à 8.4 : les chiffres de la référence E0 restent comparables.
3. R = max(1,2 × ATR ; 2 × spread), la règle du moteur, inchangée.
4. **Stop et cible touchés dans la même bougie → le stop est retenu.** Hypothèse
   conservatrice, jamais l'inverse.
5. Un déplacement de stop (break-even) n'est effectif qu'à la **clôture** de la bougie où
   le seuil est atteint : une mèche qui revient dans la même bougie touche l'ancien stop.
6. Le break-even est placé à **entrée + coût** (prix d'exécution + spread + slippage), donc
   une sortie à ce niveau vaut 0 R net. Le placer au prix d'entrée serait une perte de frais.
"""
from dataclasses import dataclass


@dataclass(frozen=True)
class Policy:
    name: str
    final_tp_r: float = 1.0            # cible du solde restant, en R
    tp1_r: float | None = None         # prise partielle
    tp1_fraction: float = 0.0          # part clôturée à tp1_r
    be_trigger_r: float | None = None  # déplacement du stop à break-even
    time_exit_bars: int | None = None  # sortie temporelle
    time_exit_min_r: float = 0.30      # seulement si le trade n'a pas avancé


@dataclass
class Result:
    r_net: float
    bars: int
    reason: str
    mfe: float
    mae: float


def simulate(m5, j, direction, atr, spread, slippage, policy, horizon=24):
    sign = 1.0 if direction == "B" else -1.0
    half = spread / 2.0
    close = m5[j]["close"]
    risk = max(1.2 * atr, 2.0 * spread)
    fill_entry = close + sign * half
    cost_price = half + slippage          # ce que coûte une sortie, en prix

    def net_of(level):
        """R net d'une sortie au niveau demandé, frais de sortie inclus."""
        return sign * (level - sign * cost_price - fill_entry) / risk

    stop = close - sign * risk                     # niveau de stop (prix du marché)
    be_level = close + sign * (spread + slippage)  # sortie à 0 R net
    target = close + sign * policy.final_tp_r * risk
    tp1_level = None if policy.tp1_r is None else close + sign * policy.tp1_r * risk

    closed = 0.0
    realized = 0.0
    be_done = False
    mfe = mae = 0.0

    last = min(j + horizon, len(m5) - 1)
    for t in range(j + 1, last + 1):
        bar = m5[t]
        high, low, cl = bar["high"], bar["low"], bar["close"]
        mfe = max(mfe, net_of(high if sign > 0 else low))
        mae = min(mae, net_of(low if sign > 0 else high))

        # 1. le stop d'abord : hypothèse conservatrice
        if (low <= stop) if sign > 0 else (high >= stop):
            return Result(realized + (1.0 - closed) * net_of(stop), t - j,
                          "BE" if be_done else "SL", mfe, mae)

        # 2. prise partielle
        if tp1_level is not None and closed == 0.0:
            if (high >= tp1_level) if sign > 0 else (low <= tp1_level):
                realized += policy.tp1_fraction * net_of(tp1_level)
                closed = policy.tp1_fraction
                if closed >= 1.0:
                    return Result(realized, t - j, "TP1", mfe, mae)
                stop = max(stop, be_level) if sign > 0 else min(stop, be_level)
                be_done = True

        # 3. cible finale
        if (high >= target) if sign > 0 else (low <= target):
            return Result(realized + (1.0 - closed) * net_of(target), t - j, "TP", mfe, mae)

        # 4. break-even, effectif à la clôture
        if policy.be_trigger_r is not None and not be_done:
            if sign * (cl - close) / risk >= policy.be_trigger_r:
                stop = max(stop, be_level) if sign > 0 else min(stop, be_level)
                be_done = True

        # 5. sortie temporelle
        if policy.time_exit_bars is not None and t - j >= policy.time_exit_bars:
            if abs(sign * (cl - close) / risk) < policy.time_exit_min_r:
                return Result(realized + (1.0 - closed) * net_of(cl), t - j, "TEMPS", mfe, mae)

    return Result(realized + (1.0 - closed) * net_of(m5[last]["close"]), last - j,
                  "HORIZON", mfe, mae)
