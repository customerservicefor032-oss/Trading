#!/usr/bin/env python3
"""Lot 8.4 — sessions réelles et structures de marché, sans donnée future.

Deux modules indépendants :

* `session_of(epoch)` : session de marché en heure de **New York**, via `zoneinfo`
  (changments d'heure gérés par la base tz). Aucune heure locale du téléphone.
* `Structure` : swings, HH/HL/LH/LL, BOS, CHOCH, retests, pullbacks, fausses cassures.

Règle absolue : un pivot n'existe qu'après `PIVOT_K` bougies de confirmation, et l'état
renvoyé à la barre j n'utilise que des informations connues à la clôture de j. Le test
`lot84_tests.py` le vérifie en comparant un calcul complet et un calcul tronqué.
"""
from dataclasses import dataclass
from datetime import datetime
from zoneinfo import ZoneInfo

NEW_YORK = ZoneInfo("America/New_York")
PIVOT_K = 2          # bougies de part et d'autre pour valider un pivot
RETEST_WINDOW = 12   # bougies pour qu'un retest arrive
FAIL_WINDOW = 3      # bougies pour invalider une cassure (fausse cassure)

# Sessions en heure de New York : c'est l'heure qui pilote l'or, pas l'heure UTC.
SESSIONS = (
    ("Asie", 19 * 60, 3 * 60),
    ("Londres", 3 * 60, 8 * 60),
    ("Chevauchement", 8 * 60, 12 * 60),
    ("New York", 12 * 60, 17 * 60),
    ("Fermé", 17 * 60, 19 * 60),
)
WEEKDAYS = ("Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche")


def new_york(epoch):
    return datetime.fromtimestamp(epoch, tz=NEW_YORK)


def minutes_of_day(epoch):
    local = new_york(epoch)
    return local.hour * 60 + local.minute


def session_of(epoch):
    minute = minutes_of_day(epoch)
    for name, start, end in SESSIONS:
        if start < end:
            if start <= minute < end:
                return name
        elif minute >= start or minute < end:
            return name
    return "Fermé"


def weekday_of(epoch):
    return WEEKDAYS[new_york(epoch).weekday()]


@dataclass
class Swing:
    index: int
    price: float
    kind: str          # 'H' ou 'L'
    confirmed_at: int


@dataclass
class State:
    """Ce qui est observable à la clôture d'une barre."""
    trend: str = "RANGE"            # BULL / BEAR / RANGE
    last_high: float | None = None
    last_low: float | None = None
    hh: bool = False
    hl: bool = False
    lh: bool = False
    ll: bool = False
    bos: str | None = None          # 'B' / 'S' : cassure confirmée à la clôture
    choch: str | None = None        # 'B' / 'S' : cassure contre la structure précédente
    bars_since_bos: int | None = None
    bos_level: float | None = None
    retest: bool = False            # retest du niveau cassé, dans le sens du BOS
    false_breakout: bool = False    # retour sous/sur le niveau cassé
    pullback: bool = False          # repli vers EMA21 puis reprise, en tendance


class Structure:
    """Détecteur de structure en une passe, strictement causal."""

    def __init__(self, m5, atr=None, k=PIVOT_K):
        self.m5 = m5
        self.atr = atr or [None] * len(m5)
        self.k = k
        self.swings = []
        self.trend = "RANGE"
        self.bos_dir = None
        self.bos_level = None
        self.bos_index = None
        self.retest_ok = False
        self.failed = False
        self.states = []
        self._run()

    # ---------------------------------------------------------------- pivots
    def _is_pivot(self, i):
        k = self.k
        if i - k < 0 or i + k >= len(self.m5):
            return None
        bar = self.m5[i]
        highs = [self.m5[x]["high"] for x in range(i - k, i + k + 1) if x != i]
        lows = [self.m5[x]["low"] for x in range(i - k, i + k + 1) if x != i]
        if all(bar["high"] > h for h in highs):
            return "H"
        if all(bar["low"] < l for l in lows):
            return "L"
        return None

    def _update_structure_flags(self, state):
        highs = [s.price for s in self.swings if s.kind == "H"][-2:]
        lows = [s.price for s in self.swings if s.kind == "L"][-2:]
        if len(highs) == 2:
            state.hh = highs[1] > highs[0]
            state.lh = highs[1] < highs[0]
        if len(lows) == 2:
            state.hl = lows[1] > lows[0]
            state.ll = lows[1] < lows[0]
        if state.hh and state.hl:
            self.trend = "BULL"
        elif state.lh and state.ll:
            self.trend = "BEAR"
        state.trend = self.trend

    # ------------------------------------------------------------------ run
    def _run(self):
        for j, bar in enumerate(self.m5):
            # 1. un pivot de la barre j-k devient connu maintenant, pas avant
            i = j - self.k
            if i >= self.k:
                kind = self._is_pivot(i)
                if kind:
                    self.swings.append(Swing(i, self.m5[i]["high" if kind == "H" else "low"], kind, j))

            state = State()
            self._update_structure_flags(state)
            last_high = next((s for s in reversed(self.swings) if s.kind == "H"), None)
            last_low = next((s for s in reversed(self.swings) if s.kind == "L"), None)
            state.last_high = last_high.price if last_high else None
            state.last_low = last_low.price if last_low else None

            # 2. cassure confirmée à la clôture, sur un pivot déjà confirmé
            close = bar["close"]
            if last_high and close > last_high.price and (self.bos_index != j - 1 or self.bos_dir != "B"):
                if self.bos_level != last_high.price or self.bos_dir != "B":
                    previous = self.trend
                    self.bos_dir, self.bos_level, self.bos_index = "B", last_high.price, j
                    self.retest_ok, self.failed = False, False
                    self.trend = "BULL"
                    state.choch = "B" if previous == "BEAR" else None
            elif last_low and close < last_low.price:
                if self.bos_level != last_low.price or self.bos_dir != "S":
                    previous = self.trend
                    self.bos_dir, self.bos_level, self.bos_index = "S", last_low.price, j
                    self.retest_ok, self.failed = False, False
                    self.trend = "BEAR"
                    state.choch = "S" if previous == "BULL" else None

            # 3. retest et fausse cassure, mesurés après coup mais sur des barres passées
            if self.bos_index is not None:
                age = j - self.bos_index
                atr_now = self.atr[j] or 0.0
                tolerance = 0.10 * atr_now
                level = self.bos_level
                if age <= FAIL_WINDOW and not self.retest_ok:
                    if (self.bos_dir == "B" and close < level - tolerance) or \
                       (self.bos_dir == "S" and close > level + tolerance):
                        self.failed = True
                if not self.failed and not self.retest_ok and 0 < age <= RETEST_WINDOW:
                    touched = bar["low"] <= level + tolerance if self.bos_dir == "B" \
                        else bar["high"] >= level - tolerance
                    held = close > level if self.bos_dir == "B" else close < level
                    if touched and held:
                        self.retest_ok = True
                if age > RETEST_WINDOW:
                    self.bos_index = self.bos_index  # on garde l'historique du niveau

            state.bos = self.bos_dir if self.bos_index is not None and j - self.bos_index <= RETEST_WINDOW else None
            state.choch = state.choch or (self.bos_dir if state.choch is None and self.bos_index == j else None)
            state.bars_since_bos = None if self.bos_index is None else j - self.bos_index
            state.bos_level = self.bos_level
            state.retest = self.retest_ok and self.bos_index is not None and j - self.bos_index <= RETEST_WINDOW
            state.false_breakout = self.failed and self.bos_index is not None and j - self.bos_index <= RETEST_WINDOW
            self.states.append(state)

    # --------------------------------------------------------------- lecture
    def state_at(self, j):
        return self.states[j]

    def pullback_at(self, j, e21, e50):
        """Repli en tendance : mèche vers EMA21/EMA50 puis clôture du bon côté."""
        state = self.states[j]
        bar = self.m5[j]
        atr_now = self.atr[j] or 0.0
        e21j, e50j = e21[j], e50[j]
        if e21j is None or e50j is None:
            return False
        tolerance = 0.20 * atr_now
        if state.trend == "BULL" and e21j > e50j:
            touched = bar["low"] <= e21j + tolerance
            held = bar["close"] > e21j
            return bool(touched and held)
        if state.trend == "BEAR" and e21j < e50j:
            touched = bar["high"] >= e21j - tolerance
            held = bar["close"] < e21j
            return bool(touched and held)
        return False
