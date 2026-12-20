/**
 * Laboratoire de données — point d'entrée.
 *
 * Écran séparé du moteur GOLD. N'importe ni analysis.js, ni engine.js,
 * ni alerts.js, ni push.js : aucune alerte, aucun signal, aucun ordre.
 *
 * Monté dans la section [data-tab="labo"] fournie par index.html.
 */

import { TIMEFRAMES, parseCsv } from './csv.js';
import { analyse, isBlocking } from './quality.js';
import {
  canonicalHash, listDatasets, loadSpecs, removeDataset,
  requestPersistence, saveDataset, saveSpecs, sha256Hex,
} from './store.js';
import { FIELDS, computeLot, estimateMargin, evaluate } from './specs.js';
import { badge, button, card, field, formatBytes, formatDate, h, kv, notice, table } from './ui.js';
import { renderResearch } from './research.js';

const PANELS = [
  { id: 'import', label: 'Import' },
  { id: 'quality', label: 'Qualité' },
  { id: 'specs', label: 'Spécifications' },
  { id: 'research', label: 'Recherche' },
];

const state = {
  panel: 'import',
  lastImport: null,
  datasets: [],
  specs: null,
  message: null,
};

let root = null;

function setMessage(text, kind = 'muted') {
  state.message = text ? { text, kind } : null;
}

/* ---------------------------------------------------------------- import */

function renderImport() {
  const fileInput = h('input', { type: 'file', accept: '.csv,text/csv', id: 'lab-file' });
  const tfSelect = h('select', { id: 'lab-tf' },
    ...Object.keys(TIMEFRAMES).map((tf) => h('option', { value: tf, text: tf })));
  const tzInput = h('input', { type: 'number', id: 'lab-tz', step: '0.5', inputmode: 'decimal', placeholder: 'ex. 2' });
  const tzName = h('input', { type: 'text', id: 'lab-tzname', placeholder: 'ex. GMT+2 hiver / GMT+3 été' });
  const symbolInput = h('input', { type: 'text', id: 'lab-symbol', value: 'XAUUSD' });

  const run = async () => {
    setMessage(null);
    const file = fileInput.files && fileInput.files[0];
    if (!file) { setMessage('Choisissez un fichier CSV exporté depuis MT5.', 'bad'); renderBody(); return; }
    if (tzInput.value === '' || !Number.isFinite(Number(tzInput.value))) {
      setMessage('Indiquez le décalage horaire du serveur. MT5 exporte en heure serveur, pas en UTC. Aucune valeur n\'est devinée.', 'bad');
      renderBody();
      return;
    }

    const tf = tfSelect.value;
    const tfSeconds = TIMEFRAMES[tf];
    const tzOffsetHours = Number(tzInput.value);

    try {
      setMessage('Lecture du fichier…', 'muted');
      renderBody();
      const buffer = await file.arrayBuffer();
      const text = new TextDecoder('utf-8').decode(buffer);
      const rawSha256 = await sha256Hex(buffer);
      const parsed = parseCsv(text, { tfSeconds, tzOffsetHours });

      if (parsed.meta.error) { setMessage(parsed.meta.error, 'bad'); renderBody(); return; }
      if (!parsed.candles.length) { setMessage('Aucune bougie exploitable dans ce fichier.', 'bad'); renderBody(); return; }

      const report = analyse(parsed.candles, tfSeconds, { rejected: parsed.rejected });
      const canonical = await canonicalHash(parsed.candles);

      state.lastImport = {
        file: file.name,
        size: file.size,
        symbol: symbolInput.value.trim().toUpperCase() || 'XAUUSD',
        tf,
        tfSeconds,
        tzOffsetHours,
        tzName: tzName.value.trim() || null,
        rawSha256,
        canonicalSha256: canonical,
        meta: parsed.meta,
        rejected: parsed.rejected,
        report,
        candles: parsed.candles,
      };
      state.panel = 'quality';
      setMessage(null);
      renderBody();
    } catch (error) {
      setMessage(`Échec de l'analyse : ${error.message}`, 'bad');
      renderBody();
    }
  };

  return h('div', {},
    card('IMPORT CSV MT5',
      notice('Un fichier par unité de temps. Les trous ne sont jamais comblés : ils sont mesurés et affichés.'),
      field('Fichier CSV', fileInput),
      field('Symbole', symbolInput),
      field('Unité de temps', tfSelect),
      field('Décalage horaire du serveur (heures)', tzInput),
      field('Nom du fuseau (facultatif)', tzName),
      h('div', { class: 'row-buttons' }, button('Analyser', { kind: 'primary', onClick: run })),
      notice('Sans le décalage du serveur, les sessions et les horaires seraient faux. Le champ est obligatoire.')),
    renderDatasetList());
}

function renderDatasetList() {
  if (!state.datasets.length) {
    return card('JEUX ENREGISTRÉS', notice('Aucun historique enregistré pour le moment.'));
  }
  return card('JEUX ENREGISTRÉS',
    h('div', { class: 'lab-list' }, ...state.datasets.map((d) => h('div', { class: 'lab-item' },
      h('div', {},
        h('strong', { text: `${d.symbol} ${d.tf}` }),
        h('div', { class: 'tiny muted', text: `${d.count} bougies · ${formatDate(d.from)} → ${formatDate(d.to)} · couverture ${d.coveragePercent} %` })),
      button('Supprimer', {
        onClick: async () => {
          await removeDataset(d.key);
          await refreshDatasets();
          setMessage(`Jeu ${d.symbol} ${d.tf} supprimé.`, 'muted');
          renderBody();
        },
      })))));
}

/* --------------------------------------------------------------- qualité */

function renderQuality() {
  if (!state.lastImport) {
    return card('RAPPORT DE QUALITÉ', notice('Analysez d\'abord un fichier dans l\'onglet Import.'));
  }
  const { report, meta } = state.lastImport;
  const blocking = isBlocking(report);

  const verdict = blocking
    ? badge('À CORRIGER', 'bad')
    : badge('CONFORME', 'ok');

  const rows = [
    ['Bougies', report.candles],
    ['Période UTC', `${formatDate(report.from)} → ${formatDate(report.to)}`],
    ['Durée', `${report.days} jours`],
    ['Couverture', `${report.coveragePercent} %`, report.coveragePercent < 80 ? 'bad' : ''],
    ['Doublons', report.duplicates, report.duplicates ? 'bad' : ''],
    ['Hors grille', report.misaligned, report.misaligned ? 'bad' : ''],
    ['OHLC incohérentes', report.incoherentOhlc, report.incoherentOhlc ? 'bad' : ''],
    ['Bougies plates', report.flatCandles],
    ['Non clôturées', report.unclosed, report.unclosed ? 'warn' : ''],
    ['Trous', `${report.gaps} (${report.missingBarsTotal} bougies absentes)`],
    ['Lignes rejetées', state.lastImport.rejected.length, state.lastImport.rejected.length ? 'warn' : ''],
  ];

  const save = async () => {
    try {
      await requestPersistence();
      await saveDataset({
        symbol: state.lastImport.symbol,
        tf: state.lastImport.tf,
        tfSeconds: state.lastImport.tfSeconds,
        tzOffsetHours: state.lastImport.tzOffsetHours,
        tzName: state.lastImport.tzName,
        rawSha256: state.lastImport.rawSha256,
        canonicalSha256: state.lastImport.canonicalSha256,
        report: state.lastImport.report,
        candles: state.lastImport.candles,
      });
      await refreshDatasets();
      setMessage(`Jeu ${state.lastImport.symbol} ${state.lastImport.tf} enregistré avec son empreinte.`, 'muted');
      renderBody();
    } catch (error) {
      setMessage(`Échec de l'enregistrement : ${error.message}`, 'bad');
      renderBody();
    }
  };

  return h('div', {},
    card('RAPPORT DE QUALITÉ',
      h('div', { class: 'card-head' }, h('h3', { text: `${state.lastImport.symbol} ${state.lastImport.tf}` }), verdict),
      kv(rows),
      h('div', { class: 'row-buttons' },
        button('Enregistrer dans le navigateur', { kind: 'primary', onClick: save, disabled: blocking })),
      blocking
        ? notice('Enregistrement bloqué : corrigez les défauts à la source en réexportant depuis MT5. Les données ne sont jamais complétées ici.', 'bad')
        : notice('Aucun défaut bloquant. L\'enregistrement conserve l\'empreinte, pas le fichier brut.')),
    card('SOURCE',
      kv([
        ['Fichier', state.lastImport.file],
        ['Taille', formatBytes(state.lastImport.size)],
        ['Séparateur', meta.delimiter],
        ['En-tête', meta.header],
        ['Décalage déclaré', `${state.lastImport.tzOffsetHours} h${state.lastImport.tzName ? ` (${state.lastImport.tzName})` : ''}`],
        ['SHA-256 brut', state.lastImport.rawSha256.slice(0, 32) + '…'],
        ['SHA-256 normalisé', state.lastImport.canonicalSha256.slice(0, 32) + '…'],
      ])),
    report.largestGaps.length
      ? card('PLUS GRANDS TROUS',
        table(['Après', 'Jusqu\'à', 'Bougies absentes'],
          report.largestGaps.map((g) => [formatDate(g.after), formatDate(g.until), g.missingBars])))
      : null,
    Object.keys(report.weeklyOpenPattern).length
      ? card('OUVERTURES HEBDOMADAIRES',
        notice('Si l\'heure change en cours d\'année, le serveur applique un changement d\'heure : un décalage fixe introduira une heure d\'erreur sur une partie de l\'historique.'),
        table(['Mois · heure UTC · jour', 'Occurrences'],
          Object.entries(report.weeklyOpenPattern).sort().map(([k, v]) => [k, v])))
      : null,
    report.spread
      ? card('SPREAD DANS LE FICHIER',
        kv([
          ['Minimum', report.spread.min],
          ['Médiane', report.spread.median],
          ['95e centile', report.spread.p95],
          ['Maximum', report.spread.max],
        ]),
        notice('Unités du fichier : MT5 exporte le spread en points, pas en dollars.'))
      : null);
}

/* --------------------------------------------------------- spécifications */

function renderSpecs() {
  const specs = state.specs || {};
  const inputs = {};
  const form = h('div', { class: 'lab-form' });

  for (const f of FIELDS) {
    const input = h('input', {
      type: 'number',
      step: 'any',
      inputmode: 'decimal',
      value: specs[f.key] === null || specs[f.key] === undefined ? '' : String(specs[f.key]),
      placeholder: '—',
    });
    inputs[f.key] = input;
    form.append(field(`${f.label}${f.unit ? ` (${f.unit})` : ''}${f.required ? ' *' : ''}`, input));
  }

  const collect = () => {
    const out = { symbol: 'XAUUSD' };
    for (const f of FIELDS) {
      const raw = inputs[f.key].value.trim();
      out[f.key] = raw === '' ? null : Number(raw);
    }
    return out;
  };

  const save = async () => {
    const next = collect();
    state.specs = next;
    await saveSpecs(next);
    setMessage('Spécifications enregistrées.', 'muted');
    renderBody();
  };

  const check = evaluate(specs);
  const budgetInput = h('input', { type: 'number', step: '0.01', inputmode: 'decimal', value: '10' });
  const stopInput = h('input', { type: 'number', step: '0.01', inputmode: 'decimal', placeholder: 'ex. 13.13' });
  const priceInput = h('input', { type: 'number', step: '0.01', inputmode: 'decimal', placeholder: 'ex. 3650' });

  const compute = () => {
    const result = computeLot(collect(), Number(stopInput.value), Number(budgetInput.value));
    if (!result.ok) {
      setMessage(result.reason === 'fiche incomplète'
        ? `Calcul impossible : ${result.missing.map((m) => m.label).join(', ')} manquant(s).`
        : `Calcul impossible : ${result.reason}.`, 'bad');
      renderBody();
      return;
    }
    const margin = estimateMargin(result.lots, result.contract, Number(priceInput.value), result.leverage);
    setMessage(
      `Volume ${result.lots} lot · risque réel ${result.riskUsd.toFixed(2)} USD · `
      + `risque pour 1 lot ${result.riskPerLot.toFixed(2)} USD · `
      + (margin === null ? 'marge non calculée (prix manquant)' : `marge estimée ${margin.toFixed(2)} USD`),
      'muted');
    renderBody();
  };

  return h('div', {},
    card('SPÉCIFICATIONS XAUUSD — WELTRADE',
      notice('Recopiez les valeurs affichées par MT5 : Observateur du marché → clic droit sur XAUUSD → Spécification. Un champ laissé vide reste vide et bloque le calcul. Aucune valeur n\'est pré-remplie.'),
      form,
      h('div', { class: 'row-buttons' }, button('Enregistrer', { kind: 'primary', onClick: save }))),
    card('CONTRÔLE',
      kv(check.rows.map((r) => [r.label, r.display, r.value === null ? 'bad' : (r.required ? '' : 'muted')])),
      check.complete
        ? notice('Fiche complète.', 'ok')
        : notice(`${check.missing.length} champ(s) obligatoire(s) manquant(s) : ${check.missing.map((m) => m.label).join(', ')}.`, 'bad'),
      check.consistent === false
        ? notice('Incohérence : la valeur du tick ne correspond pas à la taille du contrat. Vérifiez les deux valeurs dans MT5.', 'bad')
        : null,
      check.usdPerDollarPerLot !== null
        ? notice(`Valeur d'un mouvement de 1,00 USD sur l'or, pour 1 lot : ${check.usdPerDollarPerLot.toFixed(2)} USD.`)
        : null),
    card('DIMENSIONNEMENT',
      notice('Le budget est votre risque maximal en dollars, pas une spécification broker. 10 USD = 1 % de 1 000 USD.'),
      field('Budget de risque (USD)', budgetInput),
      field('Distance au stop (USD par once)', stopInput),
      field('Prix de l\'or (USD/oz, pour la marge)', priceInput),
      h('div', { class: 'row-buttons' }, button('Calculer', { onClick: compute })),
      notice('La marge réelle est calculée par le broker : elle dépend du prix et du levier appliqué au moment de l\'ordre.')));
}

/* ------------------------------------------------------------------ rendu */

function renderBody() {
  if (!root) return;
  const body = root.querySelector('#lab-body');
  if (!body) return;
  body.replaceChildren();

  if (state.message) body.append(h('p', { class: `tiny ${state.message.kind}`.trim(), text: state.message.text }));

  if (state.panel === 'import') body.append(renderImport());
  else if (state.panel === 'quality') body.append(renderQuality());
  else if (state.panel === 'specs') body.append(renderSpecs());
  else if (state.panel === 'research') body.append(renderResearch(state.datasets, setMessage, renderBody));

  const nav = root.querySelector('#lab-nav');
  if (nav) for (const b of nav.children) b.classList.toggle('active', b.dataset.panel === state.panel);
}

async function refreshDatasets() {
  try {
    state.datasets = await listDatasets();
  } catch {
    state.datasets = [];
  }
}

function mount() {
  root = document.querySelector('[data-tab="labo"]');
  if (!root || root.dataset.mounted === '1') return;
  root.dataset.mounted = '1';

  const nav = h('div', { class: 'segmented', id: 'lab-nav' },
    ...PANELS.map((p) => h('button', {
      type: 'button',
      dataset: { panel: p.id },
      onclick: () => { state.panel = p.id; state.message = null; renderBody(); },
    }, p.label)));

  root.append(nav, h('div', { id: 'lab-body' }));

  refreshDatasets().then(async () => {
    state.specs = await loadSpecs('XAUUSD').catch(() => null);
    renderBody();
  }).catch(() => renderBody());

  renderBody();
}

/* Le PWA garde app.js intact : on s'accroche au bouton de navigation. */
function hookNavigation() {
  const target = document.querySelector('nav button[data-go="labo"]');
  if (!target) return;
  target.addEventListener('click', () => {
    if (!root) mount();
    refreshDatasets().then(() => renderBody()).catch(() => renderBody());
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => { mount(); hookNavigation(); });
} else {
  mount();
  hookNavigation();
}
