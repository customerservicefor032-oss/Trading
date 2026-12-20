/**
 * Interface de recherche et de backtest — séparée du moteur GOLD.
 *
 * Ce module n'importe ni analysis.js, ni engine.js, ni alerts.js.
 * Il ne produit aucun signal, n'envoie aucune alerte, ne passe aucun ordre.
 *
 * Aucun backtest n'est exécuté : le bouton reste désactivé tant que la
 * qualité des données et les spécifications broker ne sont pas validées.
 */

import { decode, loadDataset } from './store.js';
import { badge, button, card, formatDate, h, kv, notice, table } from './ui.js';

const PLANNED = [
  ['Données', 'jeu importé, en UTC'],
  ['Découpage', 'développement / validation / test chronologique'],
  ['Frais', 'spread, slippage et commission issus des spécifications'],
  ['Placebo', 'entrées aléatoires comparées au signal'],
  ['Correction', 'tests multiples (Bonferroni)'],
];

export function renderResearch(datasets, setMessage, renderBody) {
  if (!datasets.length) {
    return card('RECHERCHE', notice('Aucun jeu de données enregistré. Importez d\'abord un historique.'));
  }

  const select = h('select', {},
    ...datasets.map((d) => h('option', { value: d.key, text: `${d.symbol} ${d.tf} · ${d.count} bougies` })));

  const container = h('div', {});
  let current = datasets[0];

  const showSummary = async (key) => {
    current = datasets.find((d) => d.key === key) || datasets[0];
    container.replaceChildren();
    const record = await loadDataset(current.key).catch(() => null);
    if (!record) { container.append(notice('Jeu introuvable.', 'bad')); return; }

    const candles = decode(record.series);
    const head = candles.slice(0, 3);
    const tail = candles.slice(-3);

    container.append(
      card('JEU SÉLECTIONNÉ',
        kv([
          ['Symbole', current.symbol],
          ['Unité de temps', current.tf],
          ['Bougies', current.count],
          ['Période UTC', `${formatDate(current.from)} → ${formatDate(current.to)}`],
          ['Couverture', `${current.coveragePercent} %`],
          ['Trous', `${current.quality.gaps} (${current.quality.missingBarsTotal} bougies)`],
          ['Doublons', current.quality.duplicates],
          ['Décalage déclaré', `${current.tzOffsetHours} h${current.tzName ? ` (${current.tzName})` : ''}`],
          ['Empreinte brute', `${current.rawSha256.slice(0, 24)}…`],
          ['Empreinte normalisée', `${current.canonicalSha256.slice(0, 24)}…`],
          ['Enregistré le', formatDate(current.savedAt)],
        ])),
      card('APERÇU (6 bougies)',
        table(['Horodatage UTC', 'Ouverture', 'Haut', 'Bas', 'Clôture'],
          [...head, ...tail].map((c) => [
            formatDate(new Date(c.epoch * 1000).toISOString()),
            c.open, c.high, c.low, c.close,
          ]))),
      card('PROTOCOLE PRÉVU',
        table(['Étape', 'Règle'], PLANNED.map(([a, b]) => [a, b]))),
      card('EXÉCUTION',
        h('div', { class: 'card-head' }, h('h3', { text: 'Backtest' }), badge('NON DISPONIBLE', 'warn')),
        notice('Aucun backtest ne sera exécuté avant validation de la qualité des données et des spécifications broker.'),
        h('div', { class: 'row-buttons' },
          button('Lancer', { kind: 'primary', disabled: true }),
          button('Exporter le résumé', {
            onClick: () => {
              const blob = new Blob([JSON.stringify(current, null, 2)], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              const link = h('a', { href: url, download: `${current.symbol}-${current.tf}-resume.json` });
              link.click();
              URL.revokeObjectURL(url);
            },
          }))));
  };

  select.addEventListener('change', () => { showSummary(select.value).catch(() => {}); });
  showSummary(datasets[0].key).catch(() => {});

  return h('div', {},
    card('RECHERCHE — SÉPARÉE DU MOTEUR GOLD',
      notice('Cet écran est étanche : il ne lit ni n\'écrit dans le moteur de signaux, les alertes ou le robot.'),
      h('label', { class: 'field' }, h('span', { text: 'Jeu de données' }), select)),
    container);
}
