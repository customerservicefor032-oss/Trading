/**
 * Journal forward test du module « Pullback + Rejet ».
 *
 * On enregistre ce que le module affiche (3/4 et 4/4) puis on mesure ce que le
 * marché en fait. Aucune règle n'est modifiée ici : ni le stop, ni l'objectif,
 * ni le ratio. Le journal accumule, il ne règle rien.
 *
 * Logique pure : ni DOM, ni horloge implicite, ni stockage. L'appelant fournit
 * l'instant d'enregistrement et les bougies clôturées.
 */

export const PR_FORWARD_MAX = 400;

/** Une entrée par sens et par zone : la même zone ne se journalise qu'une fois
    à 3/4 et une fois à 4/4. */
export const prForwardId = (result) => {
  if (!result || !result.direction || !result.zone) return null;
  const { support, resistance } = result.zone;
  if (!Number.isFinite(support) || !Number.isFinite(resistance)) return null;
  const count = [result.checklist?.sensH1, result.checklist?.zone, result.checklist?.rejet, result.checklist?.bos]
    .filter(Boolean).length;
  return `${result.direction}|${support.toFixed(2)}|${resistance.toFixed(2)}|${count}`;
};

/**
 * Enregistre un 3/4 ou un 4/4. Rend null en dessous de 3/4, sans niveaux ou
 * sans sens : rien à mesurer.
 */
export function prForwardRecord(result, at, session = null) {
  const id = prForwardId(result);
  const levels = result?.levels;
  if (!id || !levels || !Number.isFinite(levels.entry) || !Number.isFinite(levels.stopLoss) || !Number.isFinite(levels.tp)) {
    return null;
  }
  const count = Number(id.split('|').pop());
  if (!(count >= 3)) return null;
  const price = Number.isFinite(result.price) ? result.price : Number.isFinite(result.m1) ? result.m1 : levels.entry;
  return {
    id,
    at,
    count,
    state: result.state,
    direction: result.direction,
    price,
    zone: {
      support: result.zone.support,
      resistance: result.zone.resistance,
      buy: [...result.zone.buy],
      sell: [...result.zone.sell],
    },
    entry: levels.entry,
    stop: levels.stopLoss,
    tp: levels.tp,
    risk: levels.risk,
    ratio: levels.ratio,
    session: session || '—',
    status: 'open',
    resultR: null,
    exitAt: null,
    exitPrice: null,
  };
}

/**
 * Résout une entrée ouverte au premier TP ou SL touché par une bougie clôturée
 * postérieure à l'enregistrement. Le stop est testé en premier dans chaque
 * bougie : on ne s'attribue jamais le meilleur des deux.
 */
export function prForwardResolve(entry, candles, horizon = 96) {
  if (!entry || entry.status !== 'open' || !Array.isArray(candles) || !candles.length) return entry;
  const risk = Math.abs(entry.entry - entry.stop);
  if (!risk) return entry;
  const buy = entry.direction === 'BUY';
  const forward = candles.filter((c) => Number.isFinite(c.epochSeconds) && c.epochSeconds > entry.at).slice(0, horizon);
  for (const candle of forward) {
    if (buy ? candle.low <= entry.stop : candle.high >= entry.stop) {
      return { ...entry, status: 'sl', resultR: -1, exitAt: candle.epochSeconds, exitPrice: entry.stop };
    }
    if (buy ? candle.high >= entry.tp : candle.low <= entry.tp) {
      return {
        ...entry,
        status: 'tp',
        resultR: Math.abs(entry.tp - entry.entry) / risk,
        exitAt: candle.epochSeconds,
        exitPrice: entry.tp,
      };
    }
  }
  return entry;
}

const pad = (v) => String(v).padStart(2, '0');

export const prForwardStamp = (epochSeconds) => {
  if (!Number.isFinite(epochSeconds)) return '—';
  const d = new Date(epochSeconds * 1000);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const r2 = (v) => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(2)} R` : '—');

/**
 * Export texte : une ligne par enregistrement, puis le bilan. Destiné à être
 * copié tel quel dans un tableur ou un message.
 */
export function prForwardText(entries, nowEpoch = null) {
  const list = Array.isArray(entries) ? entries : [];
  const head = [
    'FORWARD TEST — PULLBACK + REJET',
    `Export du ${prForwardStamp(nowEpoch ?? Math.floor(Date.now() / 1000))}`,
    '3/4 = sens H1 + zone M15 + rejet M1 · 4/4 = + BOS M1',
    'TP = zone opposée · résultat en R (TP = ratio du signal, SL = -1 R)',
    '',
  ];
  if (!list.length) return [...head, 'Aucun enregistrement.'].join('\n');

  const rows = list.map((e, i) => {
    const zone = e.zone ? `${e.zone.support.toFixed(2)}–${e.zone.resistance.toFixed(2)}` : '—';
    const outcome = e.status === 'open' ? 'en cours' : `${r2(e.resultR)} (${e.status === 'tp' ? 'TP' : 'SL'})`;
    return [
      String(i + 1).padStart(2, ' '),
      prForwardStamp(e.at),
      `${e.count}/4`,
      e.direction.padEnd(4),
      Number.isFinite(e.price) ? e.price.toFixed(2) : '—',
      zone.padEnd(17),
      Number.isFinite(e.stop) ? e.stop.toFixed(2) : '—',
      Number.isFinite(e.tp) ? e.tp.toFixed(2) : '—',
      (e.session || '—').padEnd(8),
      outcome,
    ].join('  ');
  });

  const done = list.filter((e) => e.status === 'tp' || e.status === 'sl');
  const total = done.reduce((sum, e) => sum + (Number.isFinite(e.resultR) ? e.resultR : 0), 0);
  const tp = done.filter((e) => e.status === 'tp').length;
  const sl = done.filter((e) => e.status === 'sl').length;
  const summary = done.length
    ? `Bilan : ${list.length} enregistrements · ${done.length} terminés (${tp} TP / ${sl} SL) · ${list.length - done.length} en cours · ` +
      `cumul ${r2(total)} · moyenne ${r2(total / done.length)}`
    : `Bilan : ${list.length} enregistrement(s), aucun terminé pour le moment.`;

  return [
    ...head,
    ['# ', 'date       ', 'état', 'sens', 'prix  ', 'zone             ', 'SL    ', 'TP    ', 'session ', 'résultat'].join('  '),
    ...rows,
    '',
    summary,
  ].join('\n');
}
