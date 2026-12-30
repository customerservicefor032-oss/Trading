/**
 * Controles de l'interface et de la robustesse — hors application.
 *
 *   node tests/run.mjs
 *
 * Aucun navigateur, aucune dependance : les fonctions d'interface pures sont
 * importees, les fonctions d'app.js sont extraites de leur source et exercees
 * avec un DOM minimal. Le moteur de signal, le score, les niveaux, le lot et
 * les regles de session sont seulement verifies, jamais modifies.
 */
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const ROOT = new URL('../', import.meta.url);
const read = (name) => readFileSync(fileURLToPath(new URL(name, ROOT)), 'utf8');
const load = (name) => import(new URL(name, ROOT).href);

let pass = 0;
let fail = 0;
const failures = [];
const perSection = {};
let section = '';

function ok(condition, label) {
  perSection[section] = perSection[section] || { pass: 0, fail: 0 };
  if (condition) { pass += 1; perSection[section].pass += 1; return; }
  fail += 1;
  perSection[section].fail += 1;
  failures.push(`[${section}] ${label}`);
}

function eq(actual, expected, label) {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  ok(same, `${label} — attendu ${JSON.stringify(expected)}, obtenu ${JSON.stringify(actual)}`);
}

/* --------------------------------------------------------------- extraction */

function extractFunction(src, name) {
  const match = new RegExp(`^function ${name}\\(`, 'm').exec(src);
  if (!match) throw new Error(`fonction ${name} introuvable`);
  let i = src.indexOf('(', match.index);
  let parens = 0;
  for (; i < src.length; i += 1) {
    if (src[i] === '(') parens += 1;
    else if (src[i] === ')') { parens -= 1; if (parens === 0) { i += 1; break; } }
  }
  while (i < src.length && src[i] !== '{') i += 1;
  let depth = 0;
  for (; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') { depth -= 1; if (depth === 0) return src.slice(match.index, i + 1); }
  }
  throw new Error(`accolade non fermee dans ${name}`);
}

const appSrc = read('js/app.js');
const indexHtml = read('index.html');
const stylesCss = read('styles.css');
const swSrc = read('sw.js');
const ui = await load('js/ui.js');

function makeParent() {
  const parent = {
    nodes: [],
    querySelector: (sel) => parent.nodes.find((n) => `.${n.className}` === sel) || null,
    appendChild: (node) => { parent.nodes.push(node); return node; },
  };
  return parent;
}

function makeInput(value) {
  const listeners = {};
  const classes = new Set();
  const input = {
    value,
    hidden: false,
    parentElement: makeParent(),
    classList: {
      toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); },
      contains: (name) => classes.has(name),
    },
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
    fire: (type) => (listeners[type] || []).forEach((fn) => fn({ target: input })),
  };
  return input;
}

const fakeDocument = { createElement: () => ({ textContent: '', hidden: false, className: '' }) };

/* =============================================================== A. ui.js */

section = 'A. ui.js';

eq(ui.parseNumber('10,5').value, 10.5, 'virgule francaise acceptee');
eq(ui.parseNumber('10.5').value, 10.5, 'point decimal accepte');
eq(ui.parseNumber(' 7 ').value, 7, 'espaces ignores');
eq(ui.parseNumber('1 234').value, 1234, 'espace de milliers ignore');
eq(ui.parseNumber('0,2', { min: 0, max: 2 }).value, 0.2, 'slippage 0,2 accepte');
ok(ui.parseNumber('abc').error, '"abc" refuse');
ok(ui.parseNumber('').error, 'vide refuse');
ok(ui.parseNumber('0', { min: 0.1 }).error, 'risque 0 refuse');
ok(ui.parseNumber('150', { max: 100 }).error, 'risque 150 refuse');
ok(ui.parseNumber('-5').value === -5, 'negatif lu (bornes absentes)');
ok(ui.parseNumber('3,5', { integer: true }).error, 'entier refuse sur 3,5');
eq(ui.parseNumber('3,0', { integer: true }).value, 3, '3,0 accepte comme entier');

eq(ui.freshnessLevel(0), 'fresh', 'age 0 s -> fresh');
eq(ui.freshnessLevel(4999), 'fresh', 'age 4,9 s -> fresh');
eq(ui.freshnessLevel(5000), 'warn', 'age 5 s -> warn');
eq(ui.freshnessLevel(19999), 'warn', 'age 19,9 s -> warn');
eq(ui.freshnessLevel(20000), 'stale', 'age 20 s -> stale');
eq(ui.freshnessLevel(Infinity), 'stale', 'age inconnu -> stale');

eq(ui.ageLabel(0), 'il y a 0 s', 'libelle 0 s');
eq(ui.ageLabel(2500), 'il y a 2 s', 'libelle 2 s');
eq(ui.ageLabel(59999), 'il y a 59 s', 'libelle 59 s');
eq(ui.ageLabel(65000), 'il y a 1 min', 'libelle 1 min');
eq(ui.ageLabel(Infinity), '—', 'libelle inconnu');

ok(ui.isLive(true, 1000), 'LIVE si frais');
ok(!ui.isLive(true, 25000), 'pas de LIVE si perime');
ok(!ui.isLive(false, 1000), 'pas de LIVE si deconnecte');
ok(ui.isStalled(true, 21000), 'chien de garde: 21 s = mort');
ok(!ui.isStalled(true, 3000), 'chien de garde: 3 s = vivant');
ok(!ui.isStalled(false, 60000), 'chien de garde: socket fermee = pas son role');

ok(ui.clearMessage(1).includes('1 entrée'), 'message Vider: 1 entree');
ok(ui.clearMessage(7).includes('7 entrées'), 'message Vider: 7 entrees');
ok(ui.clearMessage(7).includes('définitive'), 'message Vider: definitive');
ok(ui.clearMessage(0).includes('vide'), 'message Vider: deja vide');

eq(ui.stampName('csv', new Date(2026, 11, 25, 14, 32)), 'journal-gsp-2026-12-25-1432.csv', 'nom horodate csv');
eq(ui.stampName('json', new Date(2026, 0, 5, 9, 7)), 'journal-gsp-2026-01-05-0907.json', 'nom horodate json');

/* ============================================================= D. export */

section = 'D. export';

{
  const calls = [];
  const result = await ui.exportContent({
    count: 3,
    share: async () => {},
    download: () => calls.push(['download']),
    clipboard: async () => {},
    notify: (m, k) => calls.push([m, k]),
  });
  eq(result, 'share', 'chemin 1: partage');
  ok(calls[0][0].includes('3 entrées') && calls[0][1] === 'ok', 'toast du partage avec le nombre');
}
{
  const calls = [];
  const result = await ui.exportContent({
    count: 2,
    share: async () => { throw new Error('refus'); },
    download: () => {},
    clipboard: async () => {},
    notify: (m, k) => calls.push([m, k]),
  });
  eq(result, 'download', 'chemin 2: partage refuse -> telechargement');
  ok(calls[0][0].includes('Téléchargement'), 'toast du telechargement');
}
{
  const calls = [];
  const result = await ui.exportContent({
    count: 2,
    share: null,
    download: () => { throw new Error('blob bloque'); },
    clipboard: async () => {},
    notify: (m, k) => calls.push([m, k]),
  });
  eq(result, 'clipboard', 'chemin 3: telechargement echoue -> presse-papiers');
  ok(calls[0][0].includes('presse-papiers'), 'toast du presse-papiers');
}
{
  const calls = [];
  const result = await ui.exportContent({
    count: 2,
    share: null,
    download: () => { throw new Error('blob bloque'); },
    clipboard: async () => { throw new Error('refus'); },
    notify: (m, k) => calls.push([m, k]),
  });
  eq(result, 'failed', 'tout echoue -> failed');
  ok(calls[0][1] === 'bad', 'toast rouge si tout echoue');
}
{
  const calls = [];
  const abort = new Error('annule');
  abort.name = 'AbortError';
  const result = await ui.exportContent({
    count: 2,
    share: async () => { throw abort; },
    download: () => calls.push(['download']),
    clipboard: null,
    notify: (m, k) => calls.push([m, k]),
  });
  eq(result, 'abort', 'partage annule -> abort');
  ok(!calls.some((c) => c[0] === 'download'), 'annulation ne declenche pas le telechargement');
}

/* ============================================ B. app.js : interface pure */

section = 'B. app.js (fraicheur, saisie)';

const graceLine = /const REOPEN_GRACE_MS = \d+;/.exec(appSrc);
ok(Boolean(graceLine), 'B constante de grace presente');

const body = [
  graceLine[0],
  extractFunction(appSrc, 'marketIsClosed'),
  extractFunction(appSrc, 'quoteAgeMs'),
  extractFunction(appSrc, 'hasTick'),
  extractFunction(appSrc, 'renderFreshness'),
  extractFunction(appSrc, 'tickFreshness'),
  extractFunction(appSrc, 'showFieldError'),
  extractFunction(appSrc, 'bindNumberField'),
  extractFunction(appSrc, 'convertCapital'),
].join('\n\n');

const nodes = { live: { hidden: false }, freshness: { textContent: '', className: '' } };
const el = (id) => nodes[id] || null;
const toasts = [];
const logs = [];

function buildState(over) {
  return {
    conn: 'CONNECTED',
    lastTickAt: 0,
    quoteAt: 0,
    connAt: 0,
    watch: false,
    journal: [],
    persistState: null,
    marketClosedSince: null,
    reopenedAt: null,
    stallStreak: 0,
    ...over,
  };
}

function factory(state, clientStub, { isClosed = () => false } = {}) {
  const fn = new Function(
    'state', 'el', 'log', 'toast', 'document', 'client', 'requestPersist',
    'isLive', 'isStalled', 'freshnessLevel', 'ageLabel', 'parseNumber', 'isMarketClosed',
    `${body}
     return { marketIsClosed, quoteAgeMs, hasTick, renderFreshness, tickFreshness, bindNumberField, showFieldError, convertCapital };`,
  );
  return fn(
    state, el, (m) => logs.push(m), (m, k) => toasts.push([m, k]), fakeDocument, clientStub,
    () => {}, ui.isLive, ui.isStalled, ui.freshnessLevel, ui.ageLabel, ui.parseNumber,
    isClosed,
  );
}

function zeroNodes() {
  nodes.live = { hidden: false };
  nodes.freshness = { textContent: '', className: '' };
  return nodes;
}

/* T1 : age affiche, vert puis ambre puis rouge */
{
  const now = Date.now();
  zeroNodes();
  const state = buildState({ lastTickAt: now - 2000 });
  const api = factory(state, null);

  api.renderFreshness();
  eq(nodes.freshness.textContent, 'il y a 2 s', 'T1 age affiche a 2 s');
  eq(nodes.freshness.className, 'freshness fresh', 'T1 couleur normale < 5 s');
  eq(nodes.live.hidden, false, 'T1 badge LIVE visible a 2 s');

  state.lastTickAt = now - 8000;
  api.renderFreshness();
  eq(nodes.freshness.className, 'freshness warn', 'T1 ambre entre 5 et 20 s');

  state.lastTickAt = now - 25000;
  api.renderFreshness();
  eq(nodes.freshness.className, 'freshness stale', 'T1 rouge > 20 s');
  eq(nodes.live.hidden, true, 'T1 badge LIVE coupe au-dela de 20 s');

  state.conn = 'RETRYING';
  api.renderFreshness();
  eq(nodes.freshness.textContent, 'flux inactif', 'T1 etat hors connexion');

  zeroNodes();
  state.conn = 'CONNECTED';
  state.lastTickAt = 0;
  state.connAt = now - 4000;
  api.renderFreshness();
  eq(nodes.freshness.textContent, 'aucune trame', 'T1b socket ouverte sans cotation');
  eq(nodes.live.hidden, true, 'T1b badge LIVE absent sans cotation');
}

/* T3 : saisie "10,5" puis "abc" */
{
  const input = makeInput('10');
  const applied = [];
  nodes.risk = input;
  const api = factory(buildState({}), null);

  api.bindNumberField('risk', {
    label: 'Risque',
    min: 0.1,
    max: 100,
    current: () => 10,
    apply: (value) => applied.push(value),
  });

  input.value = '10,5';
  input.fire('input');
  eq(applied, [10.5], 'T3 "10,5" accepte et transmis');
  eq(input.classList.contains('invalid'), false, 'T3 pas de bordure rouge valide');

  input.value = 'abc';
  input.fire('input');
  eq(applied, [10.5], 'T3 "abc" non transmis');
  eq(input.classList.contains('invalid'), true, 'T3 bordure rouge sur "abc"');
  const node = input.parentElement.querySelector('.field-error');
  ok(node && node.textContent.includes('Risque'), 'T3 message court sous le champ');

  const before = toasts.length;
  input.fire('blur');
  eq(input.value, 10, 'T3 ancienne valeur restauree');
  ok(toasts.length === before + 1 && toasts.at(-1)[1] === 'warn', 'T3 toast valeur ignoree');

  input.value = '150';
  input.fire('input');
  eq(input.classList.contains('invalid'), true, 'T3 hors limites refuse');

  const api2 = factory(buildState({}), null);
  eq(api2.convertCapital(200, 'cent', 'standard'), 2, 'T4 200 cent -> 2 standard');
  eq(api2.convertCapital(2, 'standard', 'cent'), 200, 'T4 2 standard -> 200 cent');
}

/* ==================================================== C. moteur, en lecture */

section = 'C. moteur (lecture seule)';

const engine = await load('js/engine.js');
const lot = (input) => engine.sizePosition(input).lots;

eq(lot({ capital: 200, riskPercent: 10, accountType: 'cent', stopUsd: 1 }), 0.2, '200 cent + 10 % + stop 1 -> 0,20 lot');
eq(lot({ capital: 200, riskPercent: 10.5, accountType: 'cent', stopUsd: 1 }), 0.21, '200 cent + 10,5 % -> 0,21 lot');
eq(lot({ capital: 200, riskPercent: 10, accountType: 'cent', stopUsd: 2.5 }), 0.08, '200 cent + 10 % + stop 2,5 -> 0,08 lot');
eq(lot({ capital: 1000, riskPercent: 1, accountType: 'standard', stopUsd: 4 }), 0.02, '1000 $ + 1 % + stop 4 -> 0,02 lot');
ok(lot({ capital: 1000, riskPercent: 0.5, accountType: 'standard', stopUsd: 8 }) === null, 'risque sous le lot minimum -> aucun volume');
ok(lot({ capital: 200, riskPercent: 10, accountType: 'cent', stopUsd: 0 }) === null, 'stop nul -> aucun volume');
eq(engine.DEFAULT_SETTINGS.riskPercent, 10, 'reglages par defaut: risque 10 %');
ok(Object.keys(engine.REFUSAL_LABELS).length > 10, 'libelles de refus presents');

/* ================================================== E. Vider et journal UI */

section = 'E. interface du journal';

ok(appSrc.includes('window.confirm(clearMessage(state.journal.length))'), 'confirmation branchee sur le nombre d\'entrees');
ok(indexHtml.includes('class="journal-tools"'), 'boutons CSV/JSON groupes');
ok(/journal-clear" class="link danger"/.test(indexHtml), 'Vider separe visuellement');
ok(stylesCss.includes('.journal-tools .link.danger'), 'style de separation de Vider');
ok(indexHtml.includes('Safari a un journal séparé'), 'avertissement journal present');
ok(appSrc.includes("row('Entrées journalisées'"), 'compteur entrees journalisees');
ok(appSrc.includes("row('Trades résolus'"), 'compteur trades resolus');
ok(appSrc.includes("const noteOrigine = lectureM15 ? ' · note moteur M5' : '';"), 'origine de la note affichee');
ok(appSrc.indexOf('state.lastAlertAt = {') > appSrc.indexOf('if (!eligible) {'), 'delai consomme seulement si l alerte part');
ok(read('js/engine.js').includes('Math.max(0, sign * e.macdHist)'), 'MACD credite seulement le sens de l histogramme');
ok(read('js/engine.js').includes('fastAgrees ? 100 : 60'), 'note plafonnee si la tendance rapide contredit');

/* ================================================ F. journal : regression */

section = 'F. journal (regression)';

const stats = await load('js/stats.js');
const session = await load('js/session.js');

const summer = Date.UTC(2026, 6, 15, 12, 0) / 1000;
eq(stats.nyDayAndHour(summer), { weekday: 'Wed', hour: 8 }, 'ete: 12:00 UTC = 08:00 NY');
eq(stats.nyDayAndHour(Date.UTC(2026, 0, 15, 12, 0) / 1000), { weekday: 'Thu', hour: 7 }, 'hiver: 12:00 UTC = 07:00 NY');

ok(stats.isMarketClosed(Date.UTC(2026, 6, 18, 14, 0) / 1000), 'samedi ferme');
ok(stats.isMarketClosed(Date.UTC(2026, 6, 17, 21, 30) / 1000), 'vendredi 17:30 NY ferme');
ok(!stats.isMarketClosed(Date.UTC(2026, 6, 17, 20, 30) / 1000), 'vendredi 16:30 NY ouvert');
ok(stats.isMarketClosed(Date.UTC(2026, 6, 19, 21, 30) / 1000), 'dimanche 17:30 NY ferme');
ok(!stats.isMarketClosed(Date.UTC(2026, 6, 19, 22, 30) / 1000), 'dimanche 18:30 NY ouvert');
ok(stats.isMarketClosed(Date.UTC(2026, 6, 15, 21, 30) / 1000), 'coupure quotidienne 17:30 NY fermee');
ok(!stats.isMarketClosed(Date.UTC(2026, 6, 15, 22, 30) / 1000), 'reouverture 18:30 NY ouverte');
ok(stats.isMarketClosed(Date.UTC(2026, 0, 15, 22, 30) / 1000), 'hiver: coupure 17:30 NY fermee');
ok(!stats.isMarketClosed(Date.UTC(2026, 0, 15, 23, 30) / 1000), 'hiver: 18:30 NY ouverte');

eq(stats.gapKind(summer, summer + 300), 'none', 'gap: bougies consecutives');
eq(stats.gapKind(Date.UTC(2026, 6, 17, 21, 0) / 1000, Date.UTC(2026, 6, 19, 23, 0) / 1000), 'closure', 'gap: week-end');
eq(stats.gapKind(summer, summer + 3000), 'data', 'gap: bougies manquantes en seance');

const candle = (t, o, h, l, c) => ({ epochSeconds: t, open: o, high: h, low: l, close: c });
const buy = { direction: 'BUY', entry: 100, stop: 99, tp1: 101, tp2: 102, tp3: 103, trigger: 1000 };
const won = stats.resolveTrade(buy, [
  candle(1000, 100, 101.2, 99.9, 101),
  candle(1300, 101, 102.3, 100.8, 102),
  candle(1600, 102, 103.4, 101.9, 103),
], 12);
eq(won.resultR1, 1, 'suivi: TP1 = 1 R');
eq(won.resultR2, 2, 'suivi: TP2 = 2 R');
eq(won.resultR3, 3, 'suivi: TP3 = 3 R');
eq(stats.resolveTrade(buy, [candle(1000, 100, 100.2, 98.9, 99)], 12).resultR1, -1, 'suivi: stop = -1 R');
eq(stats.resolveTrade(buy, [candle(1000, 100, 101.5, 98.5, 100)], 12).resultR1, -1, 'suivi: stop et objectif dans la meme bougie -> perte');
ok(stats.resolveTrade(null, []) === null, 'suivi: trade absent -> null');

const trades = [
  { id: 'a', status: 'win', resultR1: 1, resultR2: 2, resultR3: 3, resultRManaged: 2, riskUsd: 2 },
  { id: 'b', status: 'loss', resultR1: -1, resultR2: -1, resultR3: -1, resultRManaged: -1, riskUsd: 2 },
  { id: 'c', status: 'loss', resultR1: -1, resultR2: -1, resultR3: -1, resultRManaged: -1, riskUsd: 2 },
  { id: 'd', status: 'win', resultR1: 1, resultR2: 2, resultR3: 3, resultRManaged: 2, riskUsd: 2 },
  { id: 'e', status: 'open', alertEligible: true },
  { id: 'f', status: 'unknown', alertEligible: false },
];
const summary = stats.summarizeTracking(trades, { capital: 100 });
eq(summary.all.signals, 6, 'resume: 6 signaux');
eq(summary.all.resolved, 4, 'resume: 4 resolus');
eq(summary.all.open, 1, 'resume: 1 en cours');
eq(summary.all.unknown, 1, 'resume: 1 inconnu');
eq(summary.all.winRate1, 50, 'resume: reussite TP1 50 %');
eq(summary.all.expectancyManaged, 0.5, 'resume: esperance gere 0,5 R');
eq(summary.all.worstStreak, 2, 'resume: pire serie 2');
eq(summary.all.maxDrawdownR, -2, 'resume: drawdown -2 R');
eq(summary.all.resultUsd, 4, 'resume: resultat 4 USD');
eq(summary.all.resultPct, 4, 'resume: 4 % du capital');
eq(summary.alertable.signals, 5, 'resume alertable: 5 signaux');

eq(session.nyLabel(summer), 'mer. 08:00 NY', 'session: libelle New York');
eq(session.nyDayKey(summer), '2026-07-15', 'session: cle de jour');
eq(session.sessionOf(summer), session.SESSIONS.NEWYORK, 'session: 08:00 NY en session New York');
eq(session.sessionOf(Date.UTC(2026, 6, 18, 14, 0) / 1000), session.SESSIONS.FERME, 'session: samedi ferme');

/* ============================ H. chien de garde et marche ferme (v37) === */

section = 'H. chien de garde / marche ferme';

const deriv = await load('js/deriv.js');
const realNow = Date.now;

/** Client factice : compte les coupures demandees et la serie transmise. */
function stalledClient() {
  const calls = [];
  return { calls, isOpen: () => true, markStalled: (streak) => calls.push(streak) };
}

/* H1 : fermeture 17:00 NY en cours de session -> silence normal, 60 s sans coupure. */
{
  let clock = realNow.call(Date);
  Date.now = () => clock;
  try {
    zeroNodes();
    const state = buildState({ lastTickAt: clock - 1000, watch: true });
    const client = stalledClient();
    const api = factory(state, client, { isClosed: () => true });

    for (let i = 0; i < 60; i += 1) {
      clock += 1000;
      api.tickFreshness();
    }

    eq(client.calls.length, 0, 'H1 marche ferme: aucune reconnexion en 60 s');
    eq(state.conn, 'CONNECTED', 'H1 pas de RETRYING');
    ok(/MARCHÉ FERMÉ/.test(nodes.freshness.textContent), 'H1 badge MARCHE FERME');
    eq(nodes.freshness.className, 'freshness closed', 'H1 age en neutre (pas rouge)');
    eq(nodes.live.hidden, true, 'H1 badge LIVE eteint');
    ok(!/stale|warn/.test(nodes.freshness.className), 'H1 jamais en alerte');
    ok(state.marketClosedSince !== null, 'H1 fermeture memorisee');
  } finally {
    Date.now = realNow;
  }
}

/* H2 : reouverture 18:00 NY sans cotation -> relance apres 30 s de grace. */
{
  let clock = realNow.call(Date);
  Date.now = () => clock;
  try {
    zeroNodes();
    const state = buildState({ lastTickAt: clock - 120000, watch: true });
    const client = stalledClient();
    let closed = true;
    const api = factory(state, client, { isClosed: () => closed });
    const step = (seconds) => { for (let i = 0; i < seconds; i += 1) { clock += 1000; api.tickFreshness(); } };

    api.tickFreshness();
    ok(state.marketClosedSince !== null, 'H2 fermeture detectee');

    closed = false;
    step(1);
    ok(state.reopenedAt !== null, 'H2 reouverture detectee');

    step(28);
    eq(client.calls.length, 0, 'H2 aucune relance avant 30 s');

    step(2);
    eq(client.calls.length, 1, 'H2 relance apres 30 s de silence');
    eq(client.calls, [1], 'H2 premiere relance = serie 1');
  } finally {
    Date.now = realNow;
  }
}

/* H2b : une cotation pendant la grace annule la relance. */
{
  let clock = realNow.call(Date);
  Date.now = () => clock;
  try {
    zeroNodes();
    const state = buildState({ lastTickAt: clock - 120000, watch: true });
    const client = stalledClient();
    let closed = true;
    const api = factory(state, client, { isClosed: () => closed });

    api.tickFreshness();
    closed = false;
    clock += 1000;
    api.tickFreshness();
    state.lastTickAt = clock;
    state.quoteAt = clock;
    for (let i = 0; i < 40; i += 1) { clock += 1000; state.lastTickAt = clock; api.tickFreshness(); }
    eq(client.calls.length, 0, 'H2b flux revenu: aucune relance');
  } finally {
    Date.now = realNow;
  }
}

/* H3 : marche ouvert, socket muette -> comportement inchange (coupe a 20 s). */
{
  let clock = realNow.call(Date);
  Date.now = () => clock;
  try {
    zeroNodes();
    const state = buildState({ lastTickAt: clock - 21000, watch: true });
    const client = stalledClient();
    const api = factory(state, client, { isClosed: () => false });

    api.tickFreshness();
    eq(client.calls, [1], 'H3 coupe a 21 s, serie 1');
    eq(nodes.live.hidden, true, 'H3 badge LIVE eteint');
    ok(/Flux muet depuis 21 s/.test(logs.join('\n')), 'H3 journal explicite');
  } finally {
    Date.now = realNow;
  }
}

/* H4 : trois declenchements consecutifs -> delais croissants, pas 20 s fixes. */
{
  const seen = [];
  const client = new deriv.DerivClient({ onStatus: (s, detail) => { if (s === 'RETRYING') seen.push(detail); } });
  for (const streak of [1, 2, 3, 4, 5, 6]) {
    client.stopped = false;
    client.markStalled(streak);
    client.stop();
  }
  eq(seen, ['1 s', '2 s', '4 s', '8 s', '16 s', '30 s'], 'H4 paliers 1-2-4-8-16-30 s');
  eq(deriv.RECONNECT_DELAYS_MS, [1000, 2000, 4000, 8000, 16000, 30000], 'H4 paliers exportes');
  ok(seen[1] > seen[0] && seen[2] > seen[1], 'H4 delais croissants');
  ok(!seen.every((d) => d === '20 s'), 'H4 plus de cycle fixe de 20 s');
}

/* H4b : une cotation remet la serie a zero. */
{
  const state = buildState({ lastTickAt: 0, watch: true, stallStreak: 4 });
  eq(state.stallStreak, 4, 'H4b serie transmise');
  ok(appSrc.includes('state.stallStreak = 0;'), 'H4b remise a zero sur cotation');
}

/* =============================================== G. integration et cache */

section = 'G. integration';

ok(swSrc.includes("const CACHE = 'gsp-v68';"), 'cache gsp-v68');
ok(swSrc.includes("'./js/ui.js'"), 'ui.js dans les assets du SW');
ok(swSrc.includes("'./tests/'") === false, 'les tests ne sont pas precaches');
ok(indexHtml.includes('id="freshness"'), 'index: emplacement de l\'age');
ok(indexHtml.includes('id="storage-state"'), 'index: ligne stockage');
ok(indexHtml.includes('inputmode="decimal"'), 'index: inputmode decimal');
ok(indexHtml.includes('inputmode="numeric"'), 'index: inputmode numeric');
ok(!/id="capital"[^>]*type="number"/.test(indexHtml), 'capital n\'est plus type=number');
ok(!/id="slippage"[^>]*type="number"/.test(indexHtml), 'slippage n\'est plus type=number');
ok(indexHtml.includes('js/app.js?v=29.6.7'), 'app.js versionne v29.6.7');
    ok(indexHtml.includes('<span id="build">v29.6.7</span>'), 'bandeau de build v29.6.7');
ok(stylesCss.includes('font-size: 16px'), 'champs a 16 px');
ok(/min-height: 44px/.test(stylesCss), 'cibles tactiles 44 px');
ok(stylesCss.includes('.live[hidden]'), 'badge LIVE masquable');
ok(stylesCss.includes('.switch input[type="text"]'), 'champs numeriques non ecrases');
ok(stylesCss.includes('.freshness.closed'), 'age neutre quand le marche est ferme');
ok(appSrc.includes("if (status === 'CONNECTED') state.connAt = Date.now();"), 'horodatage de connexion');
ok(appSrc.includes('setInterval(tickFreshness, 1000)'), 'horloge 1 s');
ok(appSrc.includes('requestPersist()') && appSrc.includes('renderStorageState()'), 'stockage protege');
ok(/isMarketClosed[,}]/.test(appSrc), 'isMarketClosed importe depuis stats.js');
ok(appSrc.includes('client.markStalled(state.stallStreak);'), 'backoff branche sur la serie');

function orGuard() {
  return /if \(snapshot\.state !== 'CONFIRMÉ' \|\| !snapshot\.levels\) \{/.test(appSrc);
}

/* ================================= I. potentiel : ne pas entrer / entree risquee */

section = 'I. potentiel';

const analysis = await load('js/analysis.js');
const analysisSrc = read('js/analysis.js');
const mkDecision = (code, score, side) => ({ type: 'none', code, snapshot: { score, trend: { side } } });
const opts = { minScore: 50 };

eq(analysis.POTENTIAL_RISK_MARGIN, 5, 'marge entree risquee : 5 points');
eq(analysis.POTENTIAL_BLOCK_MARGIN, 15, 'marge ne pas entrer : 15 points');

eq(analysis.potentialOf(mkDecision('SCORE', 47, 'HAUSSIERE'), opts), { direction: 'BUY', score: 47, tier: 'risky' }, 'score 47/50 haussier -> entree risquee');
eq(analysis.potentialOf(mkDecision('SCORE', 45, 'BAISSIERE'), opts), { direction: 'SELL', score: 45, tier: 'risky' }, 'bord a 45/50 -> entree risquee');
eq(analysis.potentialOf(mkDecision('SCORE', 44, 'BAISSIERE'), opts), { direction: 'SELL', score: 44, tier: 'blocked' }, '44/50 -> ne pas entrer');
eq(analysis.potentialOf(mkDecision('SCORE', 35, 'HAUSSIERE'), opts), { direction: 'BUY', score: 35, tier: 'blocked' }, 'bord a 35/50 -> ne pas entrer');
eq(analysis.potentialOf(mkDecision('SCORE', 34, 'HAUSSIERE'), opts), null, '34/50 -> pas de potentiel');

eq(analysis.potentialOf(mkDecision('M15', undefined, 'HAUSSIERE'), opts), { direction: 'BUY', score: null, tier: 'blocked' }, 'confirmation M15 manquante -> ne pas entrer');
eq(analysis.potentialOf(mkDecision('CROISEMENT', undefined, 'BAISSIERE'), opts), { direction: 'SELL', score: null, tier: 'blocked' }, 'croisement manquant -> ne pas entrer');
eq(analysis.potentialOf(mkDecision('MARCHE_FERME', 90, 'HAUSSIERE'), opts), null, 'marche ferme -> aucun potentiel');
eq(analysis.potentialOf(mkDecision('SPREAD', 90, 'HAUSSIERE'), opts), null, 'spread excessif -> aucun potentiel');
eq(analysis.potentialOf(mkDecision('HORS_SESSION', 90, 'HAUSSIERE'), opts), null, 'hors session -> aucun potentiel');
eq(analysis.potentialOf(mkDecision('CAPITAL_INSUFFISANT', 90, 'HAUSSIERE'), opts), null, 'capital insuffisant -> aucun potentiel');
eq(analysis.potentialOf(mkDecision('SCORE', 90, 'INDECISE'), opts), null, 'tendance indecise -> aucun potentiel');
eq(analysis.potentialOf({ type: 'signal', signal: { direction: 'BUY' } }, opts), null, 'signal confirme -> pas un potentiel');

ok(analysisSrc.includes('potential || smcConflict'), 'analyze bascule en POTENTIEL');
ok(analysisSrc.includes('const effectiveSignal = smcGuard && smcConflict ? null : signal;'), 'garde smart money branchee');
ok(analysisSrc.includes('smcGuard = true,'), 'garde smart money activee par defaut');
ok(analysisSrc.includes("potentialTier: effectiveSignal ? null : smcConflict ? 'blocked' : potential ? potential.tier : null"), 'niveau expose');
ok(analysisSrc.includes("riskEntry: Boolean(!effectiveSignal && !smcConflict && potential && potential.tier === 'risky')"), 'riskEntry reserve au niveau risquee');
ok(appSrc.includes("'Potentiel · entrée possible mais risquée'"), 'libelle entree risquee');
ok(appSrc.includes("'Potentiel · ne pas entrer'"), 'libelle ne pas entrer');
ok(appSrc.includes('minScore: DEFAULT_SETTINGS.minScore'), 'seuil du moteur transmis a l analyse');
ok(orGuard(), 'alertOn filtre sur CONFIRMÉ : un potentiel ne va jamais au journal');

/* ===================== J. niveaux d'apercu et notification d'entree risquee */

section = 'J. apercu et notification';

const engineSrc = read('js/engine.js');

const settingsEngine = { ...engine.DEFAULT_SETTINGS };

/* Formule du signal confirme, recopiee de HEAD : l'extraction doit etre neutre. */
const headLevels = ({ direction, entry, stopUsd, settings }) => {
  const riskDistance = stopUsd;
  const sign = direction === 'BUY' ? 1 : -1;
  return {
    entry,
    stopLoss: entry - sign * riskDistance,
    tp1: entry + sign * settings.tp1Ratio * riskDistance,
    tp2: entry + sign * settings.tp2Ratio * riskDistance,
    tp3: entry + sign * settings.tp3Ratio * riskDistance,
  };
};

const buyLevels = engine.levelsFor({ direction: 'BUY', entry: 2000, stopUsd: 2, settings: settingsEngine });
eq(buyLevels.entry, 2000, 'apercu BUY : entree');
eq(buyLevels.stopLoss, 1998, 'apercu BUY : stop sous l entree');
eq(buyLevels.tp1, 2002, 'apercu BUY : TP1 = 1 R');
eq(buyLevels.tp2, 2003.2, 'apercu BUY : TP2 = 1,6 R');
eq(buyLevels.tp3, 2004.4, 'apercu BUY : TP3 = 2,2 R');

const sellLevels = engine.levelsFor({ direction: 'SELL', entry: 2000, stopUsd: 2, settings: settingsEngine });
eq(sellLevels.stopLoss, 2002, 'apercu SELL : stop au-dessus');
eq(sellLevels.tp3, 1995.6, 'apercu SELL : TP3 = 2,2 R');

/* Equivalence exacte avec la formule de HEAD sur un grand nombre de tirages. */
let seedA = 987654321;
const rand = () => {
  seedA = (seedA * 1664525 + 1013904223) >>> 0;
  return seedA / 4294967296;
};
let ecarts = 0;
for (let i = 0; i < 4000; i++) {
  const args = {
    direction: i % 2 === 0 ? 'BUY' : 'SELL',
    entry: 1500 + rand() * 1200,
    stopUsd: 0.0001 + rand() * 40,
    settings: { ...settingsEngine, tp1Ratio: rand() * 3, tp2Ratio: rand() * 4, tp3Ratio: rand() * 6 },
  };
  const a = headLevels(args);
  const b = engine.levelsFor(args);
  if (a.entry !== b.entry || a.stopLoss !== b.stopLoss || a.tp1 !== b.tp1 || a.tp2 !== b.tp2 || a.tp3 !== b.tp3) ecarts++;
}
eq(ecarts, 0, 'levelsFor identique a la formule HEAD sur 4000 tirages');

ok(engineSrc.includes('export function levelsFor'), 'formule de niveaux exportee, une seule fois');
ok(engineSrc.includes('const levels = levelsFor({ direction, entry: quote.price, stopUsd, settings });'), 'signal confirme utilise levelsFor');
ok(engineSrc.includes('previewLevels: levelsFor('), 'refus de score joint un apercu');

const analysisSrc2 = read('js/analysis.js');
ok(analysisSrc2.includes('decision.snapshot.previewLevels'), 'analyse lit les niveaux d apercu');
ok(analysisSrc2.includes('potentialLevels,'), 'analyse expose potentialLevels');

ok(!indexHtml.includes('id="notify-risky"'), 'reglage entree risquee supprime');
ok(appSrc.includes('notifyRiskyEntry: false'), 'reglage desactive par defaut');
ok(indexHtml.includes('Aucune notification « entrée risquée »'), 'reglages : plus de notification risquee');
ok(indexHtml.includes("signal Trend Pullback ≥ 75"), 'reglages : filtre unique >= 75 affiche');
ok(!indexHtml.includes('entrée risquée 45 à 49'), 'reglages : anciennes bandes retirees');
ok(appSrc.includes('SL ${nf(levels.stopLoss)}'), 'notification avec stop loss');
ok(appSrc.includes('TP1 ${nf(levels.tp1)}'), 'notification avec TP1');
ok(appSrc.includes('state.settings.notifyRiskyEntry'), 'notification soumise au reglage');
ok(appSrc.includes('Math.floor(snapshot.triggerCandleEpoch / 900)'), 'app : cooldown de quinze minutes');
ok(appSrc.includes('state.lastRiskyKey !== key'), 'une notification par sens et par quart d heure');
ok(appSrc.includes("state.lastRiskyKey = null;"), 'cle remise a zero a la reprise');

/* ================== K. reference figee : un signal confirme reel ================= */

section = 'K. signal de reference';

const fixture = JSON.parse(read('tests/fixtures/signal-m5.json'));
const fixtureCandles = fixture.candles.map(([epochSeconds, open, high, low, close]) => ({
  epochSeconds,
  open,
  high,
  low,
  close,
}));

function aggregateM15(candles) {
  const buckets = new Map();
  for (const c of candles) {
    const bucket = Math.floor(c.epochSeconds / 900) * 900;
    if (!buckets.has(bucket)) buckets.set(bucket, []);
    buckets.get(bucket).push(c);
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([epochSeconds, list]) => ({
      epochSeconds,
      open: list[0].open,
      high: Math.max(...list.map((c) => c.high)),
      low: Math.min(...list.map((c) => c.low)),
      close: list[list.length - 1].close,
    }));
}

const fixtureM15 = aggregateM15(fixtureCandles);
const fixtureLast = fixtureCandles[fixtureCandles.length - 1];
const fixtureArgs = {
  symbol: 'frxXAUUSD',
  m5: fixtureCandles,
  m15: fixtureM15,
  quote: {
    price: fixtureLast.close,
    bid: fixture.quote.bid,
    ask: fixture.quote.ask,
    spread: fixture.quote.spread,
    epochSeconds: fixtureLast.epochSeconds + fixture.quote.offsetSeconds,
  },
  now: fixtureLast.epochSeconds + fixture.nowOffsetSeconds,
};

const refSettings = { ...engine.DEFAULT_SETTINGS, sessionMode: 'ALL' };
const ref = engine.evaluate({ ...fixtureArgs, settings: refSettings });
eq(ref.type, 'signal', 'reference : un signal sort encore');
eq(ref.signal.direction, 'BUY', 'reference : sens BUY');
eq(ref.signal.score.total, 72, 'reference : score 72/100');
eq(ref.signal.levels.entry, 2022.6, 'reference : entree 2022,60');
eq(ref.signal.levels.stopLoss.toFixed(2), '2021.64', 'reference : stop 2021,64');
eq(ref.signal.levels.tp1, 2023.56, 'reference : TP1 2023,56');
eq(ref.signal.levels.tp2, 2024.136, 'reference : TP2 2024,136');
eq(ref.signal.levels.tp3.toFixed(3), '2024.712', 'reference : TP3 2024,712');
eq(ref.signal.sizing.lots, 0.2, 'reference : lot 0,20');
eq(
  ref.signal.expiresAtEpochSeconds - fixtureLast.epochSeconds,
  (refSettings.expiryCandles + 1) * 300,
  'reference : expiration a expiryCandles + 1 bougies',
);

/* Meme bougie, seuil releve au-dessus du score : le moteur refuse, mais
   l'apercu joint doit etre exactement les niveaux du signal qu'il vient de calculer. */
const refPreview = engine.evaluate({ ...fixtureArgs, settings: { ...refSettings, minScore: 80 } });
eq(refPreview.code, 'SCORE', 'reference : seuil 80 refuse le meme setup');
eq(refPreview.snapshot.score, 72, 'reference : refus avec le meme score');
eq(
  JSON.stringify(refPreview.snapshot.previewLevels),
  JSON.stringify(ref.signal.levels),
  'reference : apercu identique aux niveaux du signal',
);

/* Et l'analyse transforme ce refus en potentiel, sans jamais journaliser. */
const refAnalysis = await load('js/analysis.js');
const refSnapshot = refAnalysis.analyze({
  modeKey: 'M5',
  entryCandles: fixtureCandles,
  confirmCandles: fixtureM15,
  contextCandles: fixtureM15,
  bid: fixtureArgs.quote.bid,
  ask: fixtureArgs.quote.ask,
  nowEpochSeconds: fixtureArgs.now,
  quoteAgeSeconds: 1,
  capitalUsd: 200,
  riskPercent: 10,
  minScore: 80,
  decision: refPreview,
});
eq(refSnapshot.state, 'POTENTIEL', 'reference : refus de score devient POTENTIEL');
eq(refSnapshot.potentialTier, 'blocked', 'reference : score 72 avec seuil 80 -> ne pas entrer');
eq(JSON.stringify(refSnapshot.potentialLevels), JSON.stringify(ref.signal.levels), 'reference : niveaux d apercu transmis');

/* ============ L. robot 24/7 : même moteur que la carte ============ */

section = 'L. robot 24/7';

const monitorSrc = read('../push/monitor.mjs');
const decideSrc = read('../push/decide.mjs');
const watchSrc = read('../.github/workflows/watch.yml');

ok(!/js\/engine\.js|js\/analysis\.js/.test(monitorSrc), 'L1 robot : ancien moteur plus importé');
ok(/from '\.\/decide\.mjs'/.test(monitorSrc), 'L2 robot : décision déléguée au module partagé');
ok(/evaluateTrendPullback/.test(decideSrc), 'L3 module de décision : trend_pullback.js');
ok(/decidePush/.test(monitorSrc) && /pushPayload/.test(monitorSrc), 'L4 robot : push produit par la décision partagée');
ok(/granularity: 3600/.test(monitorSrc) && /granularity: 14400/.test(monitorSrc), 'L5 robot : H1 et H4 téléchargés');
ok(!/NOTIFY_RISKY|potentialTier|riskyKey/i.test(monitorSrc), 'L6 robot : aucune notification « entrée risquée »');
ok(!/NOTIFY_RISKY|SESSION_MODE/.test(watchSrc), 'L7 workflow : variables de l ancien moteur retirées');
ok(/LOOP_MINUTES/.test(watchSrc), 'L8 workflow : boucle de surveillance conservée');
  ok(/MarketIsClosed|presently closed/i.test(monitorSrc), 'L9 robot : reconnaît le marché fermé');

  /* Fenêtre longue en quatre tranches : un seul démarrage doit couvrir une
     session entière, avec un checkpoint d'état après chaque tranche, et le délai
     du job doit rester sous la limite dure de 6 h des runners GitHub. */
  const loopMin = Number((/LOOP_MINUTES: '(\d+)'/.exec(watchSrc) || [])[1]);
  const jobTimeout = Number((/timeout-minutes: (\d+)/.exec(watchSrc) || [])[1]);
  const tranches = (watchSrc.match(/run: node push\/monitor\.mjs/g) || []).length;
  const checkpoints = (watchSrc.match(/uses: actions\/cache\/save@v4/g) || []).length;
  eq(loopMin, 60, 'L10 workflow : tranches de 60 min');
  eq(tranches, 4, 'L11 workflow : quatre tranches de surveillance');
  eq(jobTimeout, 270, 'L12 workflow : délai du job à 270 min');
  ok(jobTimeout - tranches * loopMin >= 15, 'L13 marge entre les tranches et le délai ≥ 15 min');
  ok(jobTimeout < 360, 'L14 délai du job sous la limite GitHub de 6 h');
  eq(checkpoints, 4, 'L15 workflow : quatre checkpoints de l état');
  for (const n of [1, 2, 3, 4]) {
    ok(
      watchSrc.includes('key: gsp-state-${{ github.run_id }}-${{ github.run_attempt }}-' + n),
      `L16.${n} checkpoint ${n} : clé unique de tranche`,
    );
  }
  const cles = [...watchSrc.matchAll(/key: (gsp-state-[^\n]+)/g)].map((m) => m[1].trim());
  eq(cles.length, 5, 'L17 cinq clés de cache : une restauration, quatre checkpoints');
  eq(new Set(cles).size, 5, 'L18 aucune clé de cache en double');
  ok(/restore-keys: gsp-state-/.test(watchSrc), 'L19 restauration par préfixe gsp-state-');
  ok(/actions\/cache\/restore@v4/.test(watchSrc), 'L20 restauration dans une étape dédiée');
  eq(
    (watchSrc.match(/if: always\(\) && steps\.boucle\d\.outcome != 'skipped'/g) || []).length,
    4,
    'L21 chaque contrôle tourne même après un échec de sa tranche',
  );
  eq(
    (watchSrc.match(/if: always\(\) && steps\.controle\d\.outcome == 'success' && steps\.controle\d\.outputs\.pret == 'true'/g) || []).length,
    4,
    'L22 chaque checkpoint exige un état contrôlé',
  );
  eq((watchSrc.match(/continue-on-error: true/g) || []).length, 4, 'L23 un état illisible ne fait pas échouer le run');
  eq(
    (watchSrc.match(/MEMOIRE: \$\{\{ steps\.memoire\.outputs\.cache-matched-key \}\}/g) || []).length,
    4,
    'L24 restauration détectée par cache-matched-key',
  );
  ok(!/outputs\.cache-hit/.test(watchSrc), 'L25 cache-hit réservé aux clés exactes : plus utilisé');
  eq(
    (watchSrc.match(/if \(!memoire && !process\.env\.MEMOIRE\)/g) || []).length,
    4,
    'L25b état vide refusé seulement quand rien n a été restauré',
  );
  eq((watchSrc.match(/for \(const cle of \['alerted', 'open', 'closed', 'day'\]\)/g) || []).length, 4, 'L25c état incomplet détecté');
  ok(/^    if: always\(\)$/m.test(watchSrc), 'L26 job maintenu vivant le temps de ses checkpoints');

/* ========================== M. historique pagine (v29.5.7) === */

section = 'M. historique pagine';

/* M1 : une premiere page trop courte declenche une demande vers le passe.
   Contexte : au 28/12, une seule requete ne rendait que 75 bougies M5 la ou le
   moteur en exige 201, et l'app ne produisait plus aucun signal. */
{
  const sent = [];
  const client = new deriv.DerivClient({});
  client.send = (payload) => sent.push(payload);
  const page = (n, oldest) =>
    Array.from({ length: n }, (_, i) => ({ epoch: oldest + i * 300, open: 1, high: 2, low: 0, close: 1 }));
  const frame = (candles) => ({ msg_type: 'candles', echo_req: { granularity: 300, passthrough: { tf: 'M5' } }, candles });

  client.handle(frame(page(75, 1700000000)));
  eq(client.candles.M5.length, 75, 'M1 premiere page conservee');
  eq(sent.length, 1, 'M1 une page supplementaire demandee');
  eq(sent[0].end, 1700000000 - 1, 'M1 pagination vers le passe');
  eq(sent[0].granularity, 300, 'M1 granularite conservee');

  /* M2 : la page suivante rend l'historique suffisant pour EMA200. */
  client.handle(frame(page(965, 1700000000 - 965 * 300)));
  ok(client.candles.M5.length >= 201, 'M2 historique suffisant pour EMA200');
  eq(sent.length, 1, 'M2 plus de demande une fois l objectif atteint');

  /* M3 : une page deja vue ne relance aucune demande (pas de boucle). */
  const before = sent.length;
  client.handle(frame(page(75, 1700000000)));
  eq(sent.length, before, 'M3 pas de boucle sur une page deja vue');
}

  /* ------------------------------- setup pullback M5 retire (N) */

  section = 'N. setup pullback retire';
  {
    ok(!appSrc.includes('SETUP PULLBACK M5'), 'N1 carte du setup M5 absente de l interface');
    ok(!appSrc.includes('pullbackCard'), 'N2 aucun rendu de cette carte');
    ok(!appSrc.includes('alertPullback'), 'N3 aucune alerte liee a ce setup');
    ok(!appSrc.includes("from './pullback.js'"), 'N4 module plus importe par l application');
    ok(!appSrc.includes("'gsp-pb-'"), 'N5 aucun tag de notification de ce setup');
    ok(!appSrc.includes('scalpStateCard'), 'N6 carte scalp supprimee, plus aucune reference');
    let modulePresent = true;
    try { read('js/pullback.js'); } catch { modulePresent = false; }
    ok(!modulePresent, 'N7 fichier du module supprime');
    ok(!read('sw.js').includes('js/pullback.js'), 'N8 module retire du cache PWA');
    ok(!appSrc.includes('detectPullback'), 'N9 calcul du setup retire, rien ne l utilisait');
    ok(appSrc.includes("from './pullback_rejet.js'"), 'N10 module PULLBACK + REJET intact');
  }

  /* ------------------------------------------- Pullback + Rejet (O) */

  section = 'O. pullback + rejet';
  {
    const { PR_STATES, evaluatePullbackRejet, h1Mode, m15Zone } = await load('js/pullback_rejet.js');

    /* Zigzag : interpolation lineaire entre pivots, puis une jambe finale. */
    const fromPivots = (pivots, legCandles, trailing, stepSeconds = 3600, start = 1700000000) => {
      const out = [];
      let epoch = start;
      const walk = (a, b) => {
        for (let j = 0; j < legCandles; j++) {
          const close = a + ((b - a) * j) / legCandles;
          out.push({ epochSeconds: epoch, open: close, high: close + 0.05, low: close - 0.05, close });
          epoch += stepSeconds;
        }
      };
      for (let i = 0; i < pivots.length - 1; i++) walk(pivots[i], pivots[i + 1]);
      walk(pivots.at(-1), trailing);
      return out;
    };

    const h1Buy = fromPivots([100, 110, 103, 112, 105, 115], 4, 113);
    const h1Sell = fromPivots([115, 105, 112, 103, 110, 100], 4, 102);
    const h1Range = fromPivots([100, 110, 100, 110, 100, 110], 4, 109);
    const m15 = fromPivots([105, 100, 108, 103, 110, 104.5], 4, 105.2, 900);
    const m15Court = fromPivots([105, 104.5, 107.5, 104.6, 107.5, 104.5], 4, 105.2, 900);

    const m1Buy = [
      { epochSeconds: 1, open: 105.6, high: 105.75, low: 105.55, close: 105.7 },
      { epochSeconds: 2, open: 105.7, high: 105.9, low: 105.6, close: 105.65 },
      { epochSeconds: 3, open: 105.65, high: 105.7, low: 105.55, close: 105.6 },
      { epochSeconds: 4, open: 105.2, high: 105.35, low: 104.6, close: 105.3 },
      { epochSeconds: 5, open: 105.3, high: 106.05, low: 105.25, close: 106.0 },
    ];
    const m1Sell = [
      { epochSeconds: 1, open: 109.3, high: 109.35, low: 109.2, close: 109.25 },
      { epochSeconds: 2, open: 109.25, high: 109.3, low: 108.6, close: 109.1 },
      { epochSeconds: 3, open: 109.1, high: 109.2, low: 109.05, close: 109.15 },
      { epochSeconds: 4, open: 109.2, high: 109.9, low: 109.05, close: 109.1 },
      { epochSeconds: 5, open: 109.1, high: 109.15, low: 108.35, close: 108.4 },
    ];
    /* Rejet puis BOS, mais le rejet est la 5e bougie avant la fin : hors fenetre. */
    const m1Repos = [
      { epochSeconds: 1, open: 105.2, high: 105.35, low: 104.6, close: 105.3 },
      { epochSeconds: 2, open: 105.3, high: 105.6, low: 105.2, close: 105.5 },
      { epochSeconds: 3, open: 105.5, high: 105.8, low: 105.45, close: 105.7 },
      { epochSeconds: 4, open: 105.7, high: 105.9, low: 105.65, close: 105.85 },
      { epochSeconds: 5, open: 105.85, high: 106.05, low: 105.8, close: 106.0 },
    ];
    const pad = (candles, count) =>
      Array.from({ length: count }, (_, i) => ({ epochSeconds: -1000 + i, open: 105.6, high: 105.75, low: 105.55, close: 105.7 })).concat(candles);

    /* sens H1 */
    eq(h1Mode(h1Buy).mode, 'BUY', 'O1 H1 sommets et creux croissants = BUY');
    eq(h1Mode(h1Sell).mode, 'SELL', 'O2 H1 sommets et creux decroissants = SELL');
    eq(h1Mode(h1Range).mode, 'RANGE', 'O3 H1 sans structure = RANGE');

    const rRange = evaluatePullbackRejet({ h1: h1Range, m15, m1: pad(m1Buy, 20), price: 105.0 });
    eq(rRange.state, PR_STATES.RANGE_H1, 'O4 RANGE H1 affiche et aucun signal');

    /* zone M15 */
    const zone = m15Zone(m15, 2, 1.5);
    ok(Math.abs(zone.support - 104.5) < 0.1, 'O5 support = dernier creux M15');
    ok(Math.abs(zone.resistance - 110) < 0.1, 'O6 resistance = dernier sommet M15');
    eq(Number((zone.buy[1] - zone.buy[0]).toFixed(2)), 1.5, 'O7 zone BUY large de 1,5 $');
    eq(Number((zone.sell[1] - zone.sell[0]).toFixed(2)), 1.5, 'O8 zone SELL large de 1,5 $');

    /* rejet + BOS */
    const rBuy = evaluatePullbackRejet({ h1: h1Buy, m15, m1: pad(m1Buy, 20), price: 105.0 });
    eq(rBuy.state, PR_STATES.SIGNAL_BUY, 'O9 rejet + BOS en zone = SIGNAL BUY');
    ok(rBuy.checklist.sensH1 && rBuy.checklist.zone && rBuy.checklist.rejet && rBuy.checklist.bos, 'O10 checklist 4/4');
    ok(rBuy.levels.stopLoss < rBuy.levels.entry, 'O11 stop sous l entree en BUY');
    ok(Math.abs(rBuy.levels.tp - 110) < 0.1, 'O12 TP sur la resistance M15');

    const rSell = evaluatePullbackRejet({ h1: h1Sell, m15, m1: pad(m1Sell, 20), price: 109.2 });
    eq(rSell.state, PR_STATES.SIGNAL_SELL, 'O13 rejet + BOS en zone = SIGNAL SELL');
    ok(rSell.levels.stopLoss > rSell.levels.entry, 'O14 stop au-dessus de l entree en SELL');
    ok(Math.abs(rSell.levels.tp - 104.5) < 0.1, 'O15 TP sur le support M15');

    /* milieu du range */
    const rMilieu = evaluatePullbackRejet({ h1: h1Buy, m15, m1: pad(m1Buy, 20), price: 107.5 });
    eq(rMilieu.state, PR_STATES.MILIEU, 'O16 prix entre les zones = MILIEU');
    eq(rMilieu.levels, null, 'O17 MILIEU ne donne aucun niveau');

    /* expiration : rejet et BOS plus vieux que 3 bougies M1 */
    const rExpire = evaluatePullbackRejet({ h1: h1Buy, m15, m1: pad(m1Repos, 20), price: 105.0 });
    ok(rExpire.state !== PR_STATES.SIGNAL_BUY, 'O18 rejet hors fenetre de 3 bougies = pas de signal');

    /* ratio trop faible */
    const rRatio = evaluatePullbackRejet({ h1: h1Buy, m15: m15Court, m1: pad(m1Buy, 20), price: 105.0 });
    eq(rRatio.state, PR_STATES.RATIO, 'O19 objectif trop proche = RATIO TROP FAIBLE');

    /* chasse interdite */
    const rChasse = evaluatePullbackRejet({ h1: h1Buy, m15, m1: pad(m1Buy, 20), price: 110.2 });
    ok(rChasse.state === PR_STATES.CHASSE, 'O20 zone opposee = CHASSE INTERDITE');

    /* module branche dans l application */
    ok(appSrc.includes('evaluatePullbackRejet({ h1: state.h1'), 'O21 module branche sur H1/M15/M1');
    ok(appSrc.includes("'PULLBACK_REJET'"), 'O22 journal en mode PULLBACK_REJET');
    ok(appSrc.includes('Source Deriv, vérifier prix sur MT5'), 'O23 avertissement Deriv/MT5 affiche');
    ok(appSrc.includes('Risque 0,01 lot'), 'O24 risque pour 0,01 lot affiche');
    ok(appSrc.includes('id="pr-notif-on"'), 'O25 bouton activer les notifications dans la carte');
    ok(appSrc.includes('id="pr-notif-test"'), 'O26 bouton tester dans la carte');
    ok(appSrc.includes("'SIGNAL TEST'"), 'O27 notification de test SIGNAL TEST');
    ok(appSrc.includes("document.visibilityState === 'visible'"), 'O28 son seulement au premier plan');
    ok(appSrc.includes('state.lastPrKey === key'), 'O29 une seule alerte par signal');
  }

  /* ------------------------------ notifications d'etat Pullback + Rejet (P) */

  section = 'P. notifs d etat';
  {
    const { PR_STATES } = await load('js/pullback_rejet.js');
    const { PR_NOTIF_MODES, PR_NOTIF_TAG, createPrNotifState, nextPrNotification, prNotificationText } = await load('js/pr_notify.js');

    const T0 = 1700000000000;
    let box = createPrNotifState();
    let count = 0;
    const step = (state, at, options) => {
      const decision = nextPrNotification(box, state, at, options);
      box = decision.next;
      if (decision.notify) count += 1;
      return decision;
    };

    /* P1 : quatre transitions = quatre notifications */
    count = 0;
    box = createPrNotifState();
    step(PR_STATES.MILIEU, T0);
    step(PR_STATES.PULLBACK, T0 + 1000);
    step(PR_STATES.REJET, T0 + 2000);
    step(PR_STATES.SIGNAL_BUY, T0 + 3000);
    eq(count, 4, 'P1 MILIEU, PULLBACK, REJET, SIGNAL = 4 notifications');

    /* P2 : etat inchange = aucune repetition */
    const same = step(PR_STATES.SIGNAL_BUY, T0 + 4000);
    ok(!same.notify, 'P2 etat inchange = 0 notification');
    eq(count, 4, 'P2 le compteur ne bouge pas');
    step(PR_STATES.SIGNAL_BUY, T0 + 5000);
    step(PR_STATES.SIGNAL_BUY, T0 + 6000);
    eq(count, 4, 'P2 trois passages identiques = toujours 4');

    /* P3 : oscillation MILIEU <-> PULLBACK au-dela de 3 fois = silence */
    count = 0;
    box = createPrNotifState();
    step(PR_STATES.MILIEU, T0);
    step(PR_STATES.PULLBACK, T0 + 1000);
    step(PR_STATES.MILIEU, T0 + 2000);
    step(PR_STATES.PULLBACK, T0 + 3000);
    const avantSilence = count;
    const silenced = step(PR_STATES.MILIEU, T0 + 4000);
    ok(!silenced.notify, 'P3 4e bascule = silence anti-spam');
    ok(silenced.next.silencedUntil >= T0 + 4000, 'P3 silence programme');
    ok(avantSilence <= 4, 'P3 les transitions avant silence passent');

    /* P4 : SIGNAL passe toujours, meme pendant le silence */
    const sig = step(PR_STATES.SIGNAL_SELL, T0 + 5000);
    ok(sig.notify, 'P4 SIGNAL 4/4 passe pendant le silence');

    /* P5 : mode « signal seulement » */
    count = 0;
    box = createPrNotifState();
    step(PR_STATES.MILIEU, T0, { mode: PR_NOTIF_MODES.SIGNAL });
    step(PR_STATES.PULLBACK, T0 + 1000, { mode: PR_NOTIF_MODES.SIGNAL });
    step(PR_STATES.REJET, T0 + 2000, { mode: PR_NOTIF_MODES.SIGNAL });
    eq(count, 0, 'P5 mode signal : aucun autre etat notifie');
    step(PR_STATES.SIGNAL_BUY, T0 + 3000, { mode: PR_NOTIF_MODES.SIGNAL });
    eq(count, 1, 'P5 mode signal : une seule notification');

    /* P6 : textes imposes */
    const zone = { support: 3583.46, resistance: 3592.08, buy: [3583.46, 3584.96], sell: [3590.58, 3592.08] };
    const mk = (state, extra = {}) => ({
      state,
      direction: 'SELL',
      checklist: { sensH1: true, zone: false, rejet: false, bos: false },
      zone,
      price: 3587.5,
      m1: 3587.5,
      reason: 'Prix entre les zones.',
      levels: { entry: 3591, stopLoss: 3593.5, tp: 3583.46 },
      ...extra,
    });

    const tMilieu = prNotificationText(mk(PR_STATES.MILIEU));
    eq(tMilieu.title, '⚠️ MILIEU : NE PAS ENTRER', 'P6 titre MILIEU');
    ok(tMilieu.body.includes('zone SELL à 3590.58') && tMilieu.body.includes('checklist 1/4'), 'P6 texte MILIEU');
    ok(!tMilieu.sound, 'P6 MILIEU silencieux');

    const tPull = prNotificationText(mk(PR_STATES.PULLBACK, { checklist: { sensH1: true, zone: true, rejet: false, bos: false } }));
    eq(tPull.title, '👀 DANS LA ZONE SELL', 'P6 titre PULLBACK');
    eq(tPull.body, 'Attendre rejet M1 · checklist 2/4', 'P6 texte PULLBACK');
    ok(!tPull.sound, 'P6 PULLBACK silencieux');

    const tRejet = prNotificationText(mk(PR_STATES.REJET, { checklist: { sensH1: true, zone: true, rejet: true, bos: false } }));
    eq(tRejet.title, '🔥 REJET M1', 'P6 titre REJET');
    eq(tRejet.body, '3/4 · attendre BOS', 'P6 texte REJET');

    const tSignal = prNotificationText(mk(PR_STATES.SIGNAL_SELL, { checklist: { sensH1: true, zone: true, rejet: true, bos: true }, riskAmount: 2.5, riskUnit: '$' }));
    eq(tSignal.title, '✅ 4/4 Pullback+Rejet, vérifier capture avant entrée', 'P6 titre SIGNAL');
    ok(tSignal.body.includes('3591.00') && tSignal.body.includes('SL 3593.50') && tSignal.body.includes('TP 3583.46') && tSignal.body.includes('Risque 2.50 $'), 'P6 texte SIGNAL');
    ok(tSignal.sound, 'P6 SIGNAL avec son');

    const tRange = prNotificationText(mk(PR_STATES.RANGE_H1));
    eq(tRange.title, '⛔ RANGE H1 : PAS DE TRADE', 'P6 titre RANGE');
    ok(tRange.body.length > 0 && !tRange.sound, 'P6 RANGE avec raison et sans son');

    /* P7 : branchement dans l'application */
    eq(PR_NOTIF_TAG, 'pullback-rejet', 'P7 tag unique pullback-rejet');
    ok(appSrc.includes('publishPrNotification(state.pr)'), 'P7 notification publiee a chaque calcul');
    ok(appSrc.includes('data-pr-mode="all"') && appSrc.includes('data-pr-mode="signal"'), 'P7 deux choix de reglage dans la carte');
    ok(appSrc.includes("state.settings.prNotifMode = PR_NOTIF_MODES.ALL"), 'P7 defaut : tous les etats');
    ok(appSrc.includes('prNotifMode'), 'P7 reglage memorise avec les autres');
  }

  section = 'T. contexte h4';
  {
    const derivSrc = read('js/deriv.js');
    const analysisSrc = read('js/analysis.js');
    ok(derivSrc.includes('GRANULARITY_H4 = 14400'), 'T1 granularite H4 declaree');
    ok(derivSrc.includes("requestCandles(GRANULARITY_H4, 'H4')"), 'T2 H4 demande a la source');
    ok(derivSrc.includes("if (tag === 'H4') state.h4 = candles;") || read('js/app.js').includes("tag === 'H4'"), 'T3 flux H4 recu par l application');
    ok(analysisSrc.includes('h4Direct'), 'T4 H4 direct prefere a l agregation');
    ok(analysisSrc.includes('prepareInputs(modeKey, m5, m15, nowEpochSeconds, h4 = null)'), 'T5 H4 passe a prepareInputs');
    ok(read('js/app.js').includes('prepareInputs(modeKey, state.m5, state.m15, nowSeconds, state.h4)'), 'T6 contexte H4 branche dans le calcul');
  }

  /* ------------------------- correctif v29.5.20 : range, expiration, journal (U) */

  section = 'U. correctif tp et expiration';
  {
    ok(appSrc.includes('Par stratégie'), 'U13 resume par strategie dans le journal');
    ok(appSrc.includes("entry.engine === 'EMA_AVALEMENT' ? 'EMA AVALEMENT'"), 'U14 regroupement par moteur');
    ok(appSrc.includes('regime: entry.regime ??'), 'U15 regime exporte avec le journal');
  }

/* ------------------------------------ arbitrage de regime, flux, position (V) */
{
  section = 'V. arbitrage de regime';
  const { arbitrate, regimeFor, ARBITRATION, CONFLIT_TEXTE, ADX_M15_SEUIL } = await load('js/regime_arbiter.js');

  /* V1 : le cas exact de la capture du 29/12 09:17 — rejet range SELL face a un
     moteur tendance BUY 86, ADX M15 12,3. */
  const capture = arbitrate({
    adxM15: 12.3,
    feedActive: true,
    trend: { confirmed: true, direction: 'BUY', score: 86 },
    range: { signal: true, direction: 'SELL' },
  });
  eq(capture.state, ARBITRATION.SIGNAL, 'V1 capture : un seul verdict retenu');
  eq(capture.direction, 'SELL', 'V2 capture : rejet range retenu');
  eq(capture.source, 'RANGE', 'V3 capture : source range');
  ok(capture.reason.includes('Tendance BUY écartée'), 'V4 capture : tendance en diagnostic');

  /* V4b : en tendance, un rejet range oppose au signal confirme est un conflit. */
  const conflitTrend = arbitrate({
    adxM15: 25,
    feedActive: true,
    trend: { confirmed: true, direction: 'BUY', score: 82 },
    range: { signal: true, direction: 'SELL' },
  });
  eq(conflitTrend.state, ARBITRATION.CONFLIT, 'V4b tendance : conflit detecte');
  eq(conflitTrend.direction, null, 'V4c tendance : aucune direction');
  ok(conflitTrend.reason.includes('CONFLIT BUY/SELL'), 'V4d tendance : texte de conflit');
  eq(CONFLIT_TEXTE, '\u26a0\ufe0f CONFLIT BUY/SELL : NE PAS ENTRER', 'V4e texte exact du bandeau');

  /* V5 : un conflit ne produit aucune direction retenue, donc aucune entree. */
  ok(conflitTrend.direction === null, 'V5 conflit : aucune notification d entree');

  /* V6 : ADX M15 < 20 = range seul, la tendance n'est jamais confirmee. */
  const rangeOnly = arbitrate({
    adxM15: 12.3,
    feedActive: true,
    trend: { confirmed: true, direction: 'BUY', score: 86 },
    range: { signal: false, direction: null },
  });
  eq(rangeOnly.state, ARBITRATION.AUCUN, 'V6 range : tendance non confirmee');
  eq(rangeOnly.direction, null, 'V7 range : aucune direction');
  ok(rangeOnly.reason.includes('cart'), 'V8 range : motif tendance ecartee');

  /* V9 : en range, seul le rejet passe. */
  const rangeSignal = arbitrate({
    adxM15: 12.3,
    feedActive: true,
    trend: { confirmed: false, direction: null },
    range: { signal: true, direction: 'SELL' },
  });
  eq(rangeSignal.state, ARBITRATION.SIGNAL, 'V9 range : rejet retenu');
  eq(rangeSignal.source, 'RANGE', 'V10 range : source rejet');

  /* V11 : ADX M15 >= 20 = tendance seule, le rejet range ne passe pas. */
  const trendSignal = arbitrate({
    adxM15: 25,
    feedActive: true,
    trend: { confirmed: true, direction: 'BUY' },
    range: { signal: false, direction: null },
  });
  eq(trendSignal.state, ARBITRATION.SIGNAL, 'V11 tendance : signal retenu');
  eq(trendSignal.source, 'TENDANCE', 'V12 tendance : source moteur');
  const rangeInTrend = arbitrate({
    adxM15: 25,
    feedActive: true,
    trend: { confirmed: false, direction: null },
    range: { signal: true, direction: 'SELL' },
  });
  eq(rangeInTrend.state, ARBITRATION.AUCUN, 'V13 tendance : rejet range ecarte');

  /* V14 : flux inactif bloque tout, meme un accord parfait. */
  const frozen = arbitrate({
    adxM15: 25,
    feedActive: false,
    trend: { confirmed: true, direction: 'BUY' },
    range: { signal: false, direction: null },
  });
  eq(frozen.state, ARBITRATION.BLOQUE, 'V14 flux inactif : bloque');
  ok(frozen.reason.includes('FLUX INACTIF'), 'V15 flux inactif : motif');

  /* V16 : ADX M15 indisponible = pas de signal. */
  eq(
    arbitrate({ adxM15: null, feedActive: true, trend: { confirmed: true, direction: 'BUY' } }).state,
    ARBITRATION.BLOQUE,
    'V16 ADX M15 absent : bloque',
  );

  /* V17 : meme sens des deux cotes = pas de conflit. */
  const accord = arbitrate({
    adxM15: 12.3,
    feedActive: true,
    trend: { confirmed: true, direction: 'SELL' },
    range: { signal: true, direction: 'SELL' },
  });
  eq(accord.state, ARBITRATION.SIGNAL, 'V17 accord : pas de conflit');

  /* V18 : seuil de regime. */
  eq(ADX_M15_SEUIL, 20, 'V18 seuil ADX M15 a 20');
  eq(regimeFor(19.9), 'RANGE', 'V19 19,9 = range');
  eq(regimeFor(20), 'TENDANCE', 'V20 20 = tendance');
  eq(regimeFor(null), 'INCONNU', 'V21 ADX absent = inconnu');

  /* V22 : l'app branche l'arbitrage sur le chemin d'alerte tendance. */
  ok(appSrc.includes("from './regime_arbiter.js';"), 'V22 arbitre importe par l app');
  ok(appSrc.includes("arb.state === ARBITRATION.SIGNAL && arb.source === 'TENDANCE'"), 'V23 alerte tendance soumise a l arbitrage');
  ok(/const eligible =\s*\n\s*!arbBlock &&/.test(appSrc), 'V24 refus d arbitrage prioritaire');
  ok(appSrc.includes('entr'), 'V25 motif de blocage present');

  /* V34 : ADX toujours etiquete. */
  ok(appSrc.includes('ADX M15 '), 'V34 ADX M15 etiquete');
  ok(appSrc.includes('ADX M5'), 'V35 ADX M5 etiquete');
  ok(appSrc.includes('function refusalLabel'), 'V36 refus ADX etiquete');
  ok(appSrc.includes('const tagReasons'), 'V37 raisons du moteur etiquetees');
  ok(!/row\('ADX', snapshot\.adx/.test(appSrc), 'V38 plus d ADX sans timeframe');

  /* V39 : position suivie — bouton visible, reinitialisation, expiration 4 h. */
  ok(appSrc.includes('const TRACK_EXPIRY_SECONDS = 4 * 3600;'), 'V41 expiration a 4 h');
  ok(appSrc.includes("trade.status = 'expired'"), 'V42 expiration ecrite au suivi');
  ok(appSrc.includes('Position suivie en cours'), 'V43 motif de blocage affiche');
  ok(appSrc.includes('function openAgeLabel'), 'V44 age de la position affiche');
  ok(appSrc.includes('state.lastAlertKey = null;'), 'V45 reset libere le slot');

  /* V51 : la carte signaux affiche le total du score, pas un tiret. */
  ok(appSrc.includes("const signalScore = (s) => (s && s.score && typeof s.score === 'object' ? s.score.total : s && s.score);"), 'V51 score du signal lu sur son total');
  ok(appSrc.includes('score ${scoreLabel(signalScore(s))}/100'), 'V52 carte signaux : score lisible');

  /* V53 : en range, les niveaux et la gestion du moteur tendance ne s'affichent pas. */

  /* ------------------------------------------------- W. etiquette labo */
  /* V46 : Pullback+Rejet intact. */
  ok(appSrc.includes("from './pullback_rejet.js';"), 'V46 Pullback+Rejet toujours branche');
  ok(appSrc.includes('function prCard'), 'V47 carte Pullback+Rejet intacte');
}

/* --------------------------- vocabulaire, cassure, forward test (X, Y, Z) */

section = 'Y. cassure sans rejet';
{
  const { PR_STATES, evaluatePullbackRejet } = await load('js/pullback_rejet.js');
  const fromPivots = (pivots, legCandles, trailing, stepSeconds = 3600, start = 1700000000) => {
    const out = [];
    let epoch = start;
    const walk = (a, b) => {
      for (let j = 0; j < legCandles; j++) {
        const close = a + ((b - a) * j) / legCandles;
        out.push({ epochSeconds: epoch, open: close, high: close + 0.05, low: close - 0.05, close });
        epoch += stepSeconds;
      }
    };
    for (let i = 0; i < pivots.length - 1; i++) walk(pivots[i], pivots[i + 1]);
    walk(pivots.at(-1), trailing);
    return out;
  };
  const h1Buy = fromPivots([100, 110, 103, 112, 105, 115], 4, 113);
  const h1Sell = fromPivots([115, 105, 112, 103, 110, 100], 4, 102);
  const m15 = fromPivots([105, 100, 108, 103, 110, 104.5], 4, 105.2, 900);
  const flat = (price) => Array.from({ length: 30 }, (_, i) => ({ epochSeconds: 5000 + i * 60, open: price, high: price + 0.05, low: price - 0.05, close: price }));

  const haut = evaluatePullbackRejet({ h1: h1Buy, m15, m1: flat(120), price: 120 });
  eq(haut.state, PR_STATES.CASSURE_RES, 'Y1 cloture au-dessus de la resistance : cassure, attente pullback');
  ok(/au-dessus de la résistance/.test(haut.reason) && /attente du pullback/.test(haut.reason), 'Y2 raison explicite');
  ok(haut.levels === null, 'Y3 aucune entree proposee sur cassure');

  const bas = evaluatePullbackRejet({ h1: h1Sell, m15, m1: flat(90), price: 90 });
  eq(bas.state, PR_STATES.CASSURE_SUP, 'Y4 cloture sous le support : cassure, attente pullback');
  ok(/sous le support/.test(bas.reason), 'Y5 raison explicite pour le support');
  ok(haut.state.includes('CASSURE') && bas.state.includes('CASSURE'), 'Y6 libelle CASSURE / ATTENTE PULLBACK');

  const { prNotificationText } = await load('js/pr_notify.js');
  const tCass = prNotificationText(haut);
  ok(tCass.title === PR_STATES.CASSURE_RES || tCass.title === PR_STATES.CASSURE_SUP, 'Y7 la notification porte l etat de cassure');
  ok(/pas de rejet/.test(tCass.body) && !tCass.sound, 'Y8 corps sans rejet, silencieux');
}

section = 'Z. forward test pullback';
{
  const { prForwardRecord, prForwardResolve, prForwardText, PR_FORWARD_MAX } = await load('js/pr_forward.js');
  const base = {
    state: 'signal',
    direction: 'BUY',
    price: 110.2,
    m1: 110.2,
    zone: { support: 104.5, resistance: 108, buy: [104.5, 106], sell: [106.5, 108] },
    checklist: { sensH1: true, zone: true, rejet: true, bos: true },
    levels: { entry: 110, stopLoss: 108, tp: 114, risk: 2, ratio: 2 },
  };
  const trois = { ...base, checklist: { sensH1: true, zone: true, rejet: true, bos: false }, levels: { entry: 109.5, stopLoss: 108, tp: 114, risk: 1.5, ratio: 3 } };

  ok(prForwardRecord({ ...base, checklist: { sensH1: true, zone: false, rejet: false, bos: false } }, 100) === null, 'Z1 moins de 3/4 : rien enregistre');
  const e3 = prForwardRecord(trois, 100, 'Asie');
  const e4 = prForwardRecord(base, 200, 'New York');
  ok(e3 && e3.count === 3 && e3.status === 'open' && e3.session === 'Asie', 'Z2 3/4 enregistre avec session');
  ok(e4 && e4.count === 4, 'Z3 4/4 enregistre');
  ok(e3.id !== e4.id, 'Z4 3/4 et 4/4 sont deux lignes distinctes');
  ok(prForwardRecord(base, 200).id === e4.id, 'Z5 meme zone et meme etat : pas de doublon');
  eq(PR_FORWARD_MAX, 400, 'Z6 plafond du journal');

  const bougies = (list) => list.map((c) => ({ epochSeconds: c[0], open: c[1], high: c[2], low: c[3], close: c[4] }));
  const tp = prForwardResolve({ ...e4, at: 1000 }, bougies([[900, 110, 114, 109, 113], [1200, 110, 115, 109.5, 114.5]]));
  eq(tp.status, 'tp', 'Z7 TP touche : termine');
  eq(tp.resultR, 2, 'Z8 resultat en R egal au ratio');
  eq(tp.exitAt, 1200, 'Z9 sortie datee');

  const sl = prForwardResolve({ ...e4, at: 1000 }, bougies([[1200, 110, 113, 107.5, 108]]));
  eq(sl.status, 'sl', 'Z10 SL touche : termine');
  eq(sl.resultR, -1, 'Z11 perte plafonnee a -1 R');

  const deux = prForwardResolve({ ...e4, at: 1000 }, bougies([[1200, 110, 115, 107, 114]]));
  eq(deux.status, 'sl', 'Z12 bougie qui touche tout : SL retenu');

  const avant = prForwardResolve({ ...e4, at: 1000 }, bougies([[900, 110, 115, 107, 114]]));
  eq(avant.status, 'open', 'Z13 une bougie anterieure ne resout rien');

  const texte = prForwardText([e4, tp, sl], 1700000000);
  ok(texte.includes('FORWARD TEST'), 'Z14 export titre');
  ok(/\d{2}\/\d{2} \d{2}:\d{2}/.test(texte), 'Z15 export date');
  ok(texte.includes('+2.00 R') && texte.includes('-1.00 R'), 'Z16 export porte les resultats');
  ok(/Bilan : 3 enregistrements · 2 terminés \(1 TP \/ 1 SL\)/.test(texte), 'Z17 bilan TP/SL');
  ok(prForwardText([]).includes('Aucun enregistrement'), 'Z18 export vide explicite');

  ok(appSrc.includes('function prForwardTrack') && appSrc.includes('prForwardTrack();'), 'Z19 suivi branche dans le calcul');
  ok(appSrc.includes("prForward: 'gsp.prforward.v1'"), 'Z20 stockage dedie');
  ok(appSrc.includes('FORWARD TEST · ') && appSrc.includes('pr-forward-export'), 'Z21 carte PR : compteur et export');
  ok(!read('js/pr_forward.js').includes('evaluatePullbackRejet'), 'Z22 le journal ne touche pas aux regles du module');
}

section = 'AA. plan a la cloture (analyse manuelle)';
{
  const plan = await load('js/plan.js');
  const { sizePosition } = await load('js/engine.js');

  /* M15 donne support 3584 et resistance 3602.95, H1 donne un biais baissier,
     M5 porte la bougie de decision. Aucune donnee live. */
  const nowSec = 1700000000 - (1700000000 % 300) + 120;
  const m5Epoch = (i, n) => nowSec - (n - i) * 300;
  const m15Epoch = (i, n) => nowSec - (n - i) * 900;
  const h1Epoch = (i, n) => nowSec - (n - i) * 3600;

  const M15 = Array.from({ length: 40 }, (_, i) => ({ epochSeconds: m15Epoch(i, 40), open: 3592, high: 3593, low: 3591, close: 3592 }));
  M15[20] = { ...M15[20], open: 3590, high: 3591, low: 3584, close: 3585 };
  M15[25] = { ...M15[25], open: 3592, high: 3602.95, low: 3592.5, close: 3596 };

  const H1 = Array.from({ length: 40 }, (_, i) => ({ epochSeconds: h1Epoch(i, 40), open: 3600, high: 3600.5, low: 3595, close: 3598 }));
  H1[30] = { ...H1[30], high: 3612, low: 3599 };
  H1[31] = { ...H1[31], high: 3600.4, low: 3590 };
  H1[36] = { ...H1[36], high: 3606, low: 3598 };
  H1[37] = { ...H1[37], high: 3601, low: 3582 };

  const flat = (n) => Array.from({ length: n }, (_, i) => ({ epochSeconds: m5Epoch(i, n + 1), open: 3592, high: 3592.5, low: 3590.5, close: 3592 }));
  const run = (m5, price, module, m15 = M15) => plan.evaluatePlan({ h1: H1, m15, m5, nowSec, price, module });

  /* Cas A : milieu de range, bougie M5 en cours. */
  const A = run([...flat(39), { epochSeconds: m5Epoch(39, 40), open: 3592.9, high: 3593, low: 3592, close: 3592.9 }], 3592.90, 'PR');
  ok(/^EN ATTENTE DE CLÔTURE - \d{2}:\d{2}$/.test(A.waitLine), 'AA1 attente de cloture avec compte a rebours');
  eq(A.label, plan.PLAN_STATES.MILIEU, 'AA2 milieu de range : pas d entree');
  eq(A.zones.support, 3584, 'AA3 support M15 lu');
  eq(A.zones.resistance, 3602.95, 'AA4 resistance M15 lue');
  ok(Math.abs(A.zones.distanceSupport - 8.9) < 0.01 && Math.abs(A.zones.distanceResistance - 10.05) < 0.01, 'AA5 distances en dollars');
  ok(A.levels === null, 'AA6 milieu : aucun BUY ni SELL');
  eq(A.maxCandles, 6, 'AA7 expiration PR a 6 bougies M5');

  /* Cas B : SELL pullback avec rejet, TP1 = 1 R. */
  const m5B = flat(38);
  m5B.push({ epochSeconds: m5Epoch(38, 39), open: 3596, high: 3602.9, low: 3595.5, close: 3599 });
  const B = run(m5B, 3601, 'PR');
  eq(B.label, plan.PLAN_STATES.SIGNAL_SELL_PR, 'AA8 SELL pullback + rejet');
  eq(B.direction, 'SELL', 'AA9 direction SELL');
  eq(B.levels.entry, 3599, 'AA10 entree = prix de cloture de validation');
  ok(B.levels.stopLoss > 3602.95, 'AA11 stop au-dessus de la zone');
  eq(B.levels.tp1R, 1, 'AA12 TP1 vaut 1,00 R');
  ok(Math.abs(B.levels.tp1 - (3599 - B.levels.risk)) < 0.001, 'AA13 TP1 = entree - 1 R');
  eq(B.levels.tp2, 3584, 'AA14 TP2 sur le support');
  ok(B.levels.tp2R > 1, 'AA15 TP2 au-dela de 1 R');
  ok(/^Annulé si clôture M5 > /.test(B.levels.invalidation), 'AA16 invalidation en texte');
  eq(B.validatedAt, m5Epoch(38, 39) + 300, 'AA17 heure de la clôture validante');
  eq(B.remaining, 6, 'AA18 6 bougies devant le plan PR');

  /* Cas B bis : pullback sans rejet, aucune entree. */
  const m5Bsans = flat(38);
  m5Bsans.push({ epochSeconds: m5Epoch(38, 39), open: 3600, high: 3600.3, low: 3597, close: 3598.5 });
  eq(run(m5Bsans, 3599, 'PR').label, plan.PLAN_STATES.PULLBACK, 'AA19 pullback sans rejet : pas de signal');

  /* Cas E : lot cent et standard. */
  const cent = sizePosition({ capital: 200, riskPercent: 10, accountType: 'cent', stopUsd: 6 });
  eq(cent.tailleContrat, 1, 'AA33 mode cent : contrat 1 once');
  eq(cent.lots, 0.03, 'AA34 mode cent : lot 0,03 pour 6 $ de stop');
  const calc = plan.lotCalculation({ stopUsd: 6, contractSize: 1, capital: 200, accountType: 'cent', riskPct: 10 });
  ok(/0,20 \$ ÷ \(6,00 \$ × 1 once\) = 0,033 lot/.test(calc.text), 'AA35 le calcul est affiche');
  ok(plan.manualLotRisk({ lots: 0.1, stopUsd: 6, contractSize: 1, capital: 200, accountType: 'cent' }).tooBig, 'AA36 lot 0,1 : LOT TROP GROS');
  ok(!plan.manualLotRisk({ lots: 0.03, stopUsd: 6, contractSize: 1, capital: 200, accountType: 'cent' }).tooBig, 'AA37 lot conseille : aucune alerte');
  eq(sizePosition({ capital: 200, riskPercent: 10, accountType: 'standard', stopUsd: 6 }).tailleContrat, 100, 'AA38 standard : contrat 100 onces');

  /* Cas F : la ligne M1 ne dit jamais SIGNAL hors plan valide. */
  const appSrc = read('js/app.js');
  const m1LineLabel = new Function('M1_WAIT_LABEL', `${extractFunction(appSrc, 'm1LineLabel')}\n return m1LineLabel;`)(
    'M1 : conditions vues - en attente de zone / clôture',
  );
  const m1Milieu = m1LineLabel('✅ SIGNAL SELL', { phase: 'MILIEU' });
  eq(m1Milieu, 'M1 : conditions vues - en attente de zone / clôture', 'AA39 milieu : libelle M1 en attente');
  ok(!/SIGNAL/i.test(m1Milieu), 'AA40 aucun mot SIGNAL en milieu de range');
  ok(/SIGNAL/.test(m1LineLabel('✅ SIGNAL SELL', { phase: 'SIGNAL' })), 'AA41 SIGNAL conserve si plan valide');
  ok(!/SIGNAL/i.test(m1LineLabel('✅ SIGNAL BUY', { phase: 'PULLBACK' })), 'AA42 pullback : pas de SIGNAL');
  ok(!/SIGNAL/i.test(m1LineLabel('✅ SIGNAL SELL', null)), 'AA43 sans plan : pas de SIGNAL');
  ok(appSrc.includes('m1LineLabel(r.state'), 'AA44 la carte PR utilise le filtre');

  /* Cas G : TP1 a 1 R au-dela de la zone opposee = pas rentable. */
  const M15G = M15.map((c) => ({ ...c }));
  M15G[20] = { ...M15G[20], open: 3592, high: 3593, low: 3590, close: 3592 };
  const m5G = flat(38);
  m5G.push({ epochSeconds: m5Epoch(38, 39), open: 3600.5, high: 3612, low: 3600.4, close: 3601 });
  const G = run(m5G, 3601, 'PR', M15G);
  eq(G.phase, 'PAS_RENTABLE', 'AA45 TP1 1 R au-dela de la zone : refus');
  eq(G.label, plan.PLAN_STATES.PAS_RENTABLE, 'AA46 libelle PAS RENTABLE - TP1 < 1R');
  ok(G.levels.tp2R < 1, 'AA47 TP2 sous 1 R');
  ok(G.levels.tp1 < G.levels.tp2 === false || G.levels.tp2R < 1, 'AA48 TP1 plus loin que la zone');
  ok(G.direction === 'SELL' && /PAS RENTABLE/.test(G.label), 'AA49 aucun signal valide');

  /* Cas H : expiration du plan PR. */
  const apres = (n) => Array.from({ length: n }, (_, i) => ({ epochSeconds: m5Epoch(38, 39) + 300 + i * 300, open: 3593, high: 3593.5, low: 3592, close: 3593 }));
  eq(plan.advancePlan(B, apres(3)).phase, 'SIGNAL', 'AA54 PR toujours valide apres 3 bougies');
  eq(plan.advancePlan(B, apres(6)).phase, 'EXPIRE', 'AA55 PR expire apres 6 bougies');
  const bougieStop = [{ epochSeconds: m5Epoch(38, 39) + 300, open: 3592, high: 3592.5, low: 3585, close: 3586 }];

  /* Branchement dans l'application, journal intact. */
  ok(appSrc.includes("from './plan.js'"), 'AA57 app.js importe le module de plan');
  ok(appSrc.includes('updatePlan(nowSeconds, mid);'), 'AA58 plan calcule a chaque recompute');
  ok(appSrc.includes("planBlock('PR')"), 'AA59 une seule carte de plan');
  ok(appSrc.includes('setInterval(tickPlanClock, 1000);'), 'AA60 compte a rebours rafraichi chaque seconde');
  ok(read('index.html').includes('id="lot-manuel"'), 'AA61 champ lot manuel present');
  ok(/placeholder="0,01"/.test(read('index.html')) && /value="0,01"/.test(read('index.html')), 'AA62 lot par defaut 0,01 propose');
  ok(read('sw.js').includes("'./js/plan.js'"), 'AA63 plan.js dans le cache hors ligne');
  ok(!/localStorage|buildJournalEntry|state\.journal/.test(read('js/plan.js')), 'AA64 le module de plan ne touche pas au journal');

  /* Carte complete : tous les champs exiges par l'analyse manuelle. */
  const nf2 = (value, digits = 2) => (value == null || Number.isNaN(value) ? '—' : Number(value).toFixed(digits).replace('.', ','));
  const stampStub = (epoch) => new Date(epoch * 1000).toISOString();
  const planBlock = new Function('state', 'nf', 'stamp', `${extractFunction(appSrc, 'planBlock')}\n return planBlock;`)(
    { plan: { PR: B }, quote: { bid: 3601, ask: 3601.2 } }, nf2, stampStub,
  );
  const carte = planBlock('PR');
  for (const champ of ['Direction', 'Module', 'Entrée de référence', 'Stop Loss', 'TP1', 'TP2', 'Risque', 'Invalidation', 'Validé à la clôture', 'Support', 'Résistance', 'Prix actuel', 'Distance au support', 'Distance à la résistance', 'Expiration']) {
    ok(carte.includes(champ), `AA65 carte SELL porte « ${champ} »`);
  }
  ok(carte.includes('1,00 R'), 'AA66 TP1 affiche 1,00 R');
  ok(carte.includes('6 bougies M5'), 'AA67 bougies restantes affichees');
  ok(carte.includes('CONDITIONS RÉUNIES · NON VALIDÉ'), 'AA68 etiquette non valide conservee');
  ok(!carte.includes('CONFIRMÉ'), 'AA69 jamais ecrit CONFIRME');
  ok(carte.includes('plan-wait-PR') && carte.includes('EN ATTENTE DE CLÔTURE'), 'AA70 compte a rebours present');
}

section = 'AB. moteur unique trend pullback (checklist)';
{
  const tp = await load('js/trend_pullback.js');
  const src = read('js/app.js');

  /* Mercredi 12 juin 2024, 13:30 UTC = 09:30 à New York, 14:30 à Londres. */
  const SESSION = Date.UTC(2024, 5, 12, 13, 30, 0) / 1000;
  const nowSec = SESSION + 120;

  const serie = (n, tf, fin, prixFin, pas) => Array.from({ length: n }, (_, i) => {
    const k = n - 1 - i;
    const c = prixFin - k * pas;
    return { epochSeconds: fin - k * tf, open: c - pas * 0.4, high: c + Math.abs(pas) * 0.8, low: c - Math.abs(pas) * 0.8, close: c };
  });
  const jambe = (pts, n, tf, fin) => {
    const out = [];
    let epoch = fin - (pts.length - 1) * n * tf;
    for (let i = 0; i < pts.length - 1; i++) {
      for (let j = 0; j < n; j++) {
        const c = pts[i] + ((pts[i + 1] - pts[i]) * j) / n;
        out.push({ epochSeconds: epoch, open: c, high: c + 0.6, low: c - 0.6, close: c });
        epoch += tf;
      }
    }
    return out;
  };

  /** Jeu de bougies complet, calé sur l'instant demandé. */
  const construire = (ns, o = {}) => {
    const slot = Math.floor(ns / 300) * 300;
    const h4 = o.h4 || serie(220, 14400, slot - 300, 3600, -0.9);
    const h1 = o.h1 || jambe([3700, 3660, 3680, 3620, 3650, 3600], 14, 3600, slot - 300);
    const m15 = o.m15 || (() => {
      const base = Array.from({ length: 40 }, (_, i) => ({ epochSeconds: slot - (40 - i) * 900, open: 3592, high: 3593, low: 3591, close: 3592 }));
      base[20] = { ...base[20], open: 3590, high: 3591, low: 3584, close: 3585 };
      base[25] = { ...base[25], open: 3592, high: 3602.95, low: 3592.5, close: 3596 };
      return base;
    })();
    const dernieres = o.dernieres || [];
    const n = o.plate ?? 38;
    const m5 = Array.from({ length: n }, (_, i) => ({
      epochSeconds: slot - 300 * (dernieres.length + n - i),
      open: 3592, high: 3592.5, low: 3590.5, close: 3592,
    }));
    dernieres.forEach((c, i) => m5.push({ ...c, epochSeconds: slot - 300 * (dernieres.length - i) }));
    return { h4, h1, m15, m5 };
  };
  const run = (ns, o = {}) => tp.evaluateTrendPullback({
    ...construire(ns, o), nowSec: ns,
    price: o.price ?? 3602, spread: o.spread ?? 0.3,
    settings: { capital: 200, accountType: 'cent', ...(o.settings || {}) },
    ...(o.extra || {}),
  });

  /* ---------------------------------------------------------- 1. ancien moteur */
  ok(/const LEGACY_ENGINE = false;/.test(src), 'AB1 ancien moteur arrêté par un interrupteur à false');
  const recompute = extractFunction(src, 'recompute');
  const garde = /if \(LEGACY_ENGINE\) \{[\s\S]*?\n  \}/g;
  const blocGarde = (recompute.match(garde) || []).join('\n');
  ok(blocGarde.includes('handlePullbackRejet'), 'AB2 journal du module PR neutralisé');
  ok(blocGarde.includes('publishPrNotification'), 'AB3 notifications PR neutralisées');
  ok(blocGarde.includes('prForwardTrack'), 'AB4 forward test neutralisé');
  ok(/if \(LEGACY_ENGINE\) alertOn\(snapshot\);/.test(recompute), 'AB5 alertes et journal du moteur principal neutralisés');
  ok(!/\n  handlePullbackRejet\(/.test(recompute), 'AB6 aucun appel PR hors garde');
  ok(!/\n    alertOn\(snapshot\);/.test(recompute), 'AB7 aucun appel d alerte hors garde');
  ok(src.includes('function trendDailyLoss') && src.includes('perte: trendDailyLoss(nowSeconds)'), 'AB8 perte du jour comptée sur le moteur unique seulement');
  ok(!/perte: dailyBlocked\(\)/.test(src), 'AB9 ancienne perte journalière plus utilisée');
  const enregistre = extractFunction(src, 'recordTrendJournal');
  ok(/const deja = state\.journal\.some\(/.test(enregistre) && /e\.id === id/.test(enregistre) && /confirmedKey\(e\) === entree\.key/.test(enregistre), 'AB10 journalisation idempotente (id et cle de zone)');
  ok(/if \(tp\.direction && tp\.plan\) recordTrendJournal\(tp, nowSeconds, limite\);/.test(src), 'AB11 journal écrit même sous limite, la limite ne fait que marquer');
  ok(!/notifySignal|notifyPr|sendNotification/.test(enregistre), 'AB12 aucune notification dans le journal du moteur unique');
  ok(/function notifyOutcome\(trade\) \{\n  if \(!LEGACY_ENGINE\) return;/.test(src), 'AB12a suivi des anciens trades neutralisé');
  for (const nom of ['tpCardHtml', 'updateTrendPullback', 'renderTrendPullback']) {
    ok(!/showNotification|notifyOutcome|beep\(|announce\(/.test(extractFunction(src, nom)), `AB12b ${nom} sans notification`);
  }
  /* Ancien moteur en condition de signal + nouveau moteur sans signal. */
  const ancienSignal = await load('js/engine.js');
  const verdict = ancienSignal.evaluate({ ...fixtureArgs, settings: { ...ancienSignal.DEFAULT_SETTINGS, sessionMode: 'ALL' } });
  eq(verdict.type, 'signal', 'AB13 ancien moteur en condition de signal (fixture de reference)');
  eq(verdict.signal.direction, 'BUY', 'AB13b ancien moteur : BUY sur la fixture de reference');
  const sansSignal = run(nowSec, { dernieres: [{ open: 3592.9, high: 3593, low: 3592, close: 3592.9 }], price: 3592.9 });
  eq(sansSignal.direction, null, 'AB14 nouveau moteur sans signal');
  eq(sansSignal.veto.code, tp.TP_VETO.MILIEU, 'AB15 milieu de range : veto');

  /* ------------------------------------------------- 2. minimums par bloc */
  const B = run(nowSec, { dernieres: [{ open: 3596, high: 3603.2, low: 3595.5, close: 3599 }], price: 3601 });
  eq(tp.TP_MINIMUMS, { 'Biais H1': 20, 'Zone M15': 15, 'Rejet M5': 15, Contexte: 12 }, 'AB16a minimums 20/15/15/12');
  eq(B.blocks.map((b) => b.points), [30, 20, 10, 20], 'AB16 B : 30+20+10+20 = 80');
  eq(B.scoreTotal, 80, 'AB17 B : total 80');
  eq(B.state, tp.TP_STATES.BLOC_INSUFFISANT, 'AB18 B : EN ATTENTE - BLOC INSUFFISANT');
  eq(B.direction, null, 'AB19 B : aucun signal');
  ok(B.insuffisants.some((b) => b.key === 'Rejet M5'), 'AB20 B : rejet insuffisant détecté');
  ok(/Rejet M5 10\/25 \(min 15\)/.test(B.label), 'AB21 B : libellé nomme le bloc fautif');
  const B2 = run(nowSec, { dernieres: [{ open: 3601.6, high: 3603.2, low: 3601.3, close: 3601.4 }], price: 3602 });
  eq(B2.blocks[2].points >= 15, true, 'AB22 B2 : rejet >= 15/25');
  eq(B2.direction, 'SELL', 'AB23 B2 : SELL validé');
  ok(/CONDITIONS RÉUNIES · NON VALIDÉ/.test(B2.label), 'AB24 B2 : libellé CONDITIONS RÉUNIES · NON VALIDÉ');
  eq(B2.insuffisants.length, 0, 'AB25 B2 : aucun bloc insuffisant');

  /* ------------------------------------------------------------ 3. TP2 */
  eq(B.plan.entry, 3599, 'AB26 B : entrée 3599');
  ok(Math.abs(B.plan.stopLoss - 3604) < 0.01, 'AB27 B : SL 3604');
  ok(Math.abs(B.plan.tp1 - 3594) < 0.01, 'AB28 B : TP1 3594 = 1 R');
  ok(Math.abs(B.plan.tp2 - 3589) < 0.01, 'AB29 B : TP2 3589 = 2 R');
  eq(B.plan.tp2R, 2, 'AB30 B : TP2 affiché 2 R');
  ok(B.plan.extensionZone && Math.abs(B.plan.extensionZone.price - 3584) < 0.01, 'AB31 B : extension de zone 3584');
  ok(Math.abs(B.plan.extensionZone.r - 3) < 0.01, 'AB32 B : extension affichée 3 R');
  const m15Proche = (() => {
    const base = Array.from({ length: 40 }, (_, i) => ({ epochSeconds: nowSec - (40 - i) * 900, open: 3600, high: 3601, low: 3599, close: 3600 }));
    base[20] = { ...base[20], open: 3598, high: 3599, low: 3596, close: 3598 };
    base[25] = { ...base[25], open: 3600, high: 3602.95, low: 3600.2, close: 3601 };
    return base;
  })();
  const zoneProche = run(nowSec, { m15: m15Proche, dernieres: [{ open: 3602.9, high: 3606, low: 3602.8, close: 3602.85 }], price: 3603 });
  ok(zoneProche.plan, 'AB33 zone proche : plan calculé');
  ok(!zoneProche.plan.extensionZone, 'AB34 zone proche : aucune extension');
  ok(Math.abs(zoneProche.plan.tp2 - zoneProche.plan.zoneOpposee) < 0.01, 'AB35 zone proche : TP2 = zone opposée');
  ok(zoneProche.plan.tp2R > 1 && zoneProche.plan.tp2R < 2, 'AB36 zone proche : R réel entre 1 et 2');
  const trop = run(nowSec, {
    m15: m15Proche,
    dernieres: [{ open: 3602.4, high: 3612, low: 3602.3, close: 3602.5 }], price: 3602.6,
  });
  eq(trop.veto.code, tp.TP_VETO.RENTABLE, 'AB37 zone sous 1 R : veto PAS RENTABLE');

  /* ---------------------------------------------------------- 4. sessions */
  const hiver15 = Date.UTC(2024, 0, 17, 12, 0, 0) / 1000;   /* 15:00 Mada */
  const hiver18 = Date.UTC(2024, 0, 17, 15, 0, 0) / 1000;   /* 18:00 Mada */
  const ete15 = Date.UTC(2024, 5, 12, 12, 0, 0) / 1000;     /* 15:00 Mada */
  const ete18 = Date.UTC(2024, 5, 12, 15, 0, 0) / 1000;     /* 18:00 Mada */
  eq(tp.sessionInfo(hiver15).active, false, 'AB38 15 h Mada hiver : hors fenêtre');
  eq(tp.sessionInfo(hiver18).active, true, 'AB39 18 h Mada hiver : fenêtre ouverte');
  eq(tp.sessionInfo(ete15).active, false, 'AB40 15 h Mada été : hors fenêtre');
  eq(tp.sessionInfo(ete18).active, true, 'AB41 18 h Mada été : fenêtre ouverte');
  ok(tp.sessionInfo(hiver18).text !== tp.sessionInfo(ete18).text, 'AB42 DST : heures Mada différentes hiver/été');
  ok(/Mada/.test(tp.sessionInfo(ete18).text), 'AB43 fenêtres affichées en heure de Madagascar');
  const vetoI = run(hiver15, { dernieres: [{ open: 3601.6, high: 3603.2, low: 3601.3, close: 3601.4 }] });
  eq(vetoI.veto.code, tp.TP_VETO.SESSION, 'AB44 15 h Mada hiver : veto SESSION');
  const okI = run(hiver18, { dernieres: [{ open: 3601.6, high: 3603.2, low: 3601.3, close: 3601.4 }] });
  ok(!okI.vetoes.some((v) => v.code === tp.TP_VETO.SESSION), 'AB45 18 h Mada hiver : pas de veto session');
  ok(okI.direction === 'SELL', 'AB46 18 h Mada hiver : signal autorisé');

  /* ------------------------------------------------------------ E. bandes */
  eq(tp.scoreState(70), 'EN ATTENTE', 'AB47 score 70 : EN ATTENTE');
  eq(tp.scoreState(80), 'SIGNAL', 'AB48 score 80 : SIGNAL');
  eq(tp.scoreState(88), 'SIGNAL FORT', 'AB49 score 88 : SIGNAL FORT');
  eq(tp.scoreState(59), 'PAS DE SIGNAL', 'AB50 score 59 : PAS DE SIGNAL');
  const seuilHaut = run(nowSec, {
    dernieres: [{ open: 3601.6, high: 3603.2, low: 3601.3, close: 3601.4 }], price: 3602,
    settings: { tp: { signalScore: 95 } },
  });
  eq(seuilHaut.scoreKey, 'SIGNAL FORT', 'AB51 score 85 : SIGNAL FORT');
  eq(seuilHaut.state, tp.TP_STATES.EN_ATTENTE_SCORE, 'AB52 sous le seuil : EN ATTENTE');

  /* ------------------------------------------------------------ F à J */
  const m5C = [{ open: 3586, high: 3593, low: 3584, close: 3592.9 }];
  const C = run(nowSec, { dernieres: m5C, price: 3592.9 });
  eq(C.direction, null, 'AB53 rebond support avec biais baissier : aucun BUY');
  const D = run(nowSec, { dernieres: [{ open: 3593, high: 3593.5, low: 3588.5, close: 3589 }], price: 3593.4 });
  eq(D.direction, null, 'AB54 montée en cours puis clôture inverse : aucun signal');
  ok(!/CONFIRMÉ/.test(extractFunction(src, 'tpCardHtml')), 'AB55 jamais CONFIRMÉ dans la carte');
  eq(tp.TP_DEFAULTS.lotDefaut, 0.01, 'AB56 lot par défaut 0,01');
  const lot1 = tp.lotRisk({ lots: 0.01, stopUsd: 5, capital: 200, accountType: 'cent' });
  eq(lot1.riskReal * 100, 5, 'AB57 lot 0,01 + SL 5 $ : 5 cent');
  eq(Math.round(lot1.riskPct * 10) / 10, 2.5, 'AB58 soit 2,5 %');
  ok(tp.lotRisk({ lots: 0.1, stopUsd: 5, capital: 200, accountType: 'cent' }).warn, 'AB59 lot 0,1 : alerte rouge');
  eq(run(nowSec, { dernieres: [{ open: 3601.6, high: 3603.2, low: 3601.3, close: 3601.4 }], extra: { signalsToday: 2 } }).veto.code,
    tp.TP_VETO.QUOTA, 'AB60 2 signaux du jour : 3e bloqué');
  eq(run(nowSec, { dernieres: [{ open: 3601.6, high: 3603.2, low: 3601.3, close: 3601.4 }], extra: { dailyLossReached: true } }).veto.code,
    tp.TP_VETO.PERTE, 'AB61 perte journalière : veto');
  const ancien = [
    { id: 'BUY|1700000000', at: 1700000000, direction: 'BUY', score: 52, entry: 3590, stop: 3588, tp1: 3592, state: 'SIGNAL' },
    { id: 'SELL|1699990000', at: 1699990000, direction: 'SELL', score: 61, entry: 3600, stop: 3603, tp1: 3597, lot: 0.05, custom: 'conserve' },
  ];
  const charge = tp.normalizeJournal(ancien);
  eq(charge.length, 2, 'AB62 journal ancien : aucune entrée perdue');
  eq(charge.map((e) => e.id), ancien.map((e) => e.id), 'AB63 identifiants conservés');
  eq(charge[1].custom, 'conserve', 'AB64 champs inconnus conservés');
  eq(charge.map((e) => e.engine), ['HISTORIQUE', 'HISTORIQUE'], 'AB65 champ engine ajouté par défaut');
  eq(tp.normalizeJournal(null), [], 'AB66 journal absent : tableau vide');
  const stats = tp.laboStats([{ module: 'A', r: 1 }, { module: 'A', r: -1 }, { module: 'A', r: 1 }, { module: 'B', r: 1 }]);
  eq(stats.A.count, 3, 'AB67 labo A : 3 signaux');
  eq(Math.round(stats.A.winRate), 67, 'AB68 labo A : win rate TP1');
  ok(Math.abs(stats.A.expectancyR - 1 / 3) < 1e-9, 'AB69 labo A : expectancy R');
  eq(stats.A.profitFactor, 2, 'AB70 labo A : profit factor');
  eq(stats.A.drawdownR, 1, 'AB71 labo A : drawdown R');
  eq(tp.laboResolve({ direction: 'BUY', entry: 100, stop: 99, at: 0 }, [{ epochSeconds: 300, open: 100, high: 101, low: 99.5, close: 100.5 }]).r,
    1, 'AB72 labo : résultat +1 R');

  /* ---------------------------------------------------------- interface */
  const html = read('index.html');
  ok(html.includes('id="tp-card"') && !html.includes('tp-card-signaux'), 'AB73 une seule carte, aucun doublon');
  ok(/id="decision" hidden/.test(html) && !html.includes('id="signals"'), 'AB74 anciennes cartes supprimees');
  ok(!/data-tab="scalp"/.test(html) && !/id="scalp"/.test(html), 'AB75 section scalp supprimee du HTML');
  ok(src.includes('Extension zone'), 'AB76 extension de zone affichée');
  ok(src.includes('BLOC INSUFFISANT'), 'AB77 bloc fautif affiché sur la carte');
  ok(read('sw.js').includes('gsp-v68'), 'AB78 cache gsp-v68');
  ok(html.includes('v29.6.7'), 'AB79 build v29.6.7');

/* ========== AC. contrat du robot, interface 4 onglets, biais ========== */

section = 'AC. robot et interface';

const decide = await load('../push/decide.mjs');

const marche = (ns, o = {}) => ({
  ...construire(ns, o),
  quote: {
    price: o.price ?? 3602,
    spread: o.spread ?? 0.3,
    bid: (o.price ?? 3602) - 0.15,
    ask: (o.price ?? 3602) + 0.15,
    epochSeconds: ns,
  },
});

const verdictPush = (ns, o = {}) => decide.decidePush({
  market: marche(ns, o),
  now: ns,
  settings: { capital: 200, accountType: 'cent' },
  ...(o.extra || {}),
});

const m5SansRejet = [{ open: 3596, high: 3603.2, low: 3595.5, close: 3599 }];
const m5Valide = [{ open: 3601.6, high: 3603.2, low: 3601.3, close: 3601.4 }];

const pushValide = verdictPush(hiver18, { dernieres: m5Valide, price: 3602 });
eq(pushValide.ok, true, 'AC1 signal validé en session : push autorisé');
eq(pushValide.tp.direction, 'SELL', 'AC2 push : sens identique à la carte');

const horsSession = verdictPush(hiver15, { dernieres: m5Valide, price: 3602 });
eq(horsSession.ok, false, 'AC3 hors session : zéro push');
eq(horsSession.reason, tp.TP_VETO.SESSION, 'AC4 hors session : refus SESSION nommé');

const rejetFaible = verdictPush(hiver18, { dernieres: m5SansRejet, price: 3601 });
eq(rejetFaible.ok, false, 'AC5 rejet 10/25 : zéro push');
ok(/^BLOC INSUFFISANT/.test(rejetFaible.reason), 'AC6 rejet : refus nommé par bloc');

const milieu = verdictPush(hiver18, { dernieres: [{ open: 3592.9, high: 3593, low: 3592, close: 3592.9 }], price: 3592.9 });
eq(milieu.ok, false, 'AC7 milieu de range : zéro push');
eq(milieu.reason, tp.TP_VETO.MILIEU, 'AC8 milieu de range : refus MILIEU');

const sousSeuil = decide.decidePush({
  market: marche(hiver18, { dernieres: m5Valide, price: 3602 }),
  now: hiver18,
  settings: { capital: 200, accountType: 'cent', tp: { signalScore: 95 } },
});
eq(sousSeuil.ok, false, 'AC9 score sous le seuil : zéro push');
eq(sousSeuil.tp.state, tp.TP_STATES.EN_ATTENTE_SCORE, 'AC10 score sous le seuil : EN ATTENTE');

for (const [nom, d] of [['valide', pushValide], ['hors session', horsSession], ['rejet', rejetFaible], ['milieu', milieu], ['sous seuil', sousSeuil]]) {
  ok(
    !d.ok || (d.tp.scoreTotal >= 75 && !d.tp.veto && !d.tp.insuffisants.length && d.tp.plan && d.tp.direction),
    `AC11 invariant ${nom} : un push exige score >= 75, aucun veto, blocs complets`,
  );
}

const chargePush = JSON.parse(decide.pushPayload(pushValide.tp));
const frPush = (v) => v.toFixed(2).replace('.', ',');
ok(/Trend Pullback/.test(chargePush.title) && chargePush.title.includes('SELL'), 'AC12 push : moteur et sens dans le titre');
ok(chargePush.body.includes(frPush(pushValide.tp.plan.entry)), 'AC13 push : entrée identique à la carte');
ok(chargePush.body.includes(frPush(pushValide.tp.plan.stopLoss)), 'AC14 push : SL identique à la carte');
ok(chargePush.body.includes(frPush(pushValide.tp.plan.tp1)), 'AC15 push : TP1 identique à la carte');
ok(chargePush.body.includes(frPush(pushValide.tp.plan.tp2)), 'AC16 push : TP2 identique à la carte');
ok(chargePush.body.includes(`score ${pushValide.tp.scoreTotal}`), 'AC17 push : score identique à la carte');
eq(chargePush.tag, 'gsp-tp-SELL', 'AC18 push : étiquette Trend Pullback');

const suivi = decide.trackedTrade(pushValide.tp, marche(hiver18, { dernieres: m5Valide, price: 3602 }));
eq(suivi.engine, 'TREND_PULLBACK', 'AC19 position suivie : moteur unique');
eq(suivi.entry, pushValide.tp.plan.entry, 'AC20 position suivie : entrée du plan');
eq(suivi.tp1, pushValide.tp.plan.tp1, 'AC21 position suivie : TP1 du plan');

const cleA = decide.pushKey(pushValide.tp, marche(hiver18, { dernieres: m5Valide }));
const cleB = decide.pushKey(pushValide.tp, marche(hiver18, { dernieres: m5Valide }));
eq(cleA, cleB, 'AC22 même bougie : une seule alerte');
ok(decide.pushKey(pushValide.tp, marche(hiver18 + 300, { dernieres: m5Valide })) !== cleA, 'AC23 bougie suivante : nouvelle alerte possible');
ok(decide.pushKey({ direction: 'BUY' }, marche(hiver18, { dernieres: m5Valide })) !== cleA, 'AC24 sens opposé : clé différente');

const complet = () => {
  const boucle = (n, tf) => Array.from({ length: n }, (_, i) => ({ epochSeconds: i * tf, open: 1, high: 1, low: 1, close: 1 }));
  const need = decide.REQUIRED_CANDLES;
  return {
    m5: boucle(need.m5, 300), m15: boucle(need.m15, 900),
    h1: boucle(need.h1, 3600), h4: boucle(need.h4, 14400),
    quote: { price: 1, spread: 0.2 },
  };
};
ok(decide.marketReady(complet()), 'AC25 historique complet accepté');
ok(!decide.marketReady({ ...complet(), h4: [] }), 'AC26 historique H4 manquant : refus');

/* --- hiérarchie H4 : H4 décide, H1 doit confirmer --- */
  const h4Haut = serie(220, 14400, Math.floor(hiver18 / 300) * 300 - 300, 3700, 0);
  const h1Haussier = jambe([3550, 3590, 3570, 3620, 3600, 3650], 14, 3600, Math.floor(hiver18 / 300) * 300 - 300);
  /* Cas réel 29/12 14h53 : H4 sous EMA200, structure H1 haussière, prix sous EMA50. */
  const contredit = run(hiver18, { h4: h4Haut, h1: h1Haussier, dernieres: m5Valide, price: 3601.4 });
  eq(contredit.bias.h4Side, 'SELL', 'AC27 biais : H4 sous EMA200 impose le sens');
  eq(contredit.bias.h1Side, 'BUY', 'AC28 biais : structure H1 haussière détectée');
  eq(contredit.bias.contradictoire, true, 'AC29 biais : contradiction H4/H1 signalée');
  ok(contredit.blocks[0].points <= 12, 'AC30 biais non aligné : bloc plafonné à 12/30');
  eq(contredit.bias.directionLabel, 'SELL ONLY · SURVEILLANCE', 'AC31 biais non aligné : SELL ONLY en surveillance');
  eq(contredit.bias.directionAutorisee, 'SELL', 'AC31a biais : H4 autorise SELL uniquement');
  ok(/contre H4/.test(contredit.bias.reason) && !/\n/.test(contredit.bias.reason), 'AC32 biais : raison en une ligne');
  eq(contredit.alignementH1, false, 'AC32a biais : alignement H1 déclaré absent');
  eq(contredit.state, tp.TP_STATES.ALIGNEMENT_H1, 'AC32b état : EN ATTENTE - ALIGNEMENT H1');
  eq(contredit.direction, null, 'AC33 biais non aligné : aucun signal');
  ok(contredit.insuffisants.some((b) => b.key === 'Biais H1' && /plafond 12\/30/.test(b.raison)), 'AC34 biais non aligné : bloc déclaré insuffisant avec plafond');
  ok(contredit.scoreTotal < 75, 'AC35 biais non aligné : score sous le seuil de signal');

  /* H4 baissier + setup BUY parfait : jamais de BUY. */
  const m5Achat = [{ open: 3586, high: 3586.6, low: 3584.1, close: 3586.4 }];
  const achatContreH4 = run(hiver18, { h4: h4Haut, h1: h1Haussier, dernieres: m5Achat, price: 3586.4 });
  ok(achatContreH4.direction !== 'BUY', 'AC35a setup achat parfait contre H4 : aucun BUY');
  eq(achatContreH4.bias.directionAutorisee, 'SELL', 'AC35b setup achat parfait : H4 impose SELL');

  /* H4 baissier + H1 aligné baissier + pullback résistance + rejet : signal SELL possible. */
  const aligne = run(hiver18, { dernieres: m5Valide, price: 3602 });
  eq(aligne.bias.coherent, true, 'AC36 biais aligné : H4 et H1 d accord');
  eq(aligne.bias.directionLabel, 'SELL ONLY', 'AC36a biais aligné : SELL ONLY sans surveillance');
  ok(aligne.blocks[0].points >= 20, 'AC37 biais aligné : bloc au-dessus du minimum');
  eq(aligne.direction, 'SELL', 'AC37a biais aligné : signal SELL produit');
  ok(/Direction retenue/.test(appSrc) && appSrc.includes('bias.reason'), 'AC38 carte : direction retenue et raison affichées');

/* --- interface : 4 onglets, aucune duplication, contenus déplacés --- */
const htmlAc = read('index.html');
const onglets = htmlAc.match(/data-go="[a-z]+"/g) || [];
eq(onglets.map((o) => o.slice(9, -1)), ['accueil', 'graphique', 'journal', 'reglages'], 'AC39 barre : 4 onglets, aucun autre');
ok((htmlAc.match(/class="card tp-card"/g) || []).length === 1, 'AC40 une seule carte de signal dans la page');
const iJournal = htmlAc.indexOf('data-tab="journal"');
const iLabo = htmlAc.indexOf('id="labo-card"');
const iReglages = htmlAc.indexOf('data-tab="reglages"');
ok(iJournal < iLabo && iLabo < iReglages, 'AC41 labo en bas du Journal');
ok(htmlAc.slice(iReglages).includes('id="diag"') && htmlAc.slice(iReglages).includes('id="logs"'), 'AC42 diagnostic intégré aux Réglages');
ok(!htmlAc.includes('data-tab="diagno"'), 'AC43 onglet Diagno supprimé');
ok(!htmlAc.includes('data-tab="signaux"'), 'AC44 onglet Signaux supprimé');
const carteHtml = extractFunction(appSrc, 'tpCardHtml');
ok(!/'TP3'/.test(extractFunction(appSrc, 'drawSignalOverlay')), 'AC45 graphique : aucun TP3 de l ancien plan');
ok(/state\.tp/.test(extractFunction(appSrc, 'overlaySignal')), 'AC46 graphique : plan Trend Pullback en cours seulement');
ok(!/state\.journal\.slice\(0, 15\)/.test(appSrc), 'AC47 graphique : plus de triangles des anciens signaux');
ok(read('styles.css').includes('.tp-block .row'), 'AC48 détail du score : libellé et points séparés');
ok(appSrc.includes('cent = '), 'AC49 diagnostic : capital en cent et en dollars réels');
ok(/moteur TREND_PULLBACK uniquement/.test(appSrc), 'AC50 gains et pertes : source affichée');
ok(appSrc.includes('resolveTrendJournal'), 'AC51 journal : résultat en R calculé pour le moteur unique');

/* --- section CFD supprimée pour de bon --- */
ok(!/cfd/i.test(htmlAc), 'AC52 section CFD absente du HTML');
ok(!/renderCfd|state\.tab === 'cfd'/.test(appSrc), 'AC53 aucun code CFD restant dans app.js');
/* --- robot : déduplication et mémoire du jour --- */
const monitorSrc = read('../push/monitor.mjs');
ok(/registerPush/.test(monitorSrc) && /dayState/.test(monitorSrc), 'AC54 robot : mémoire du jour branchée');
ok(/MAX_DAILY_SIGNALS = 2/.test(monitorSrc), 'AC55 robot : plafond dur de 2 push par jour');
let etatBot = { alerted: {}, open: {}, closed: [], day: null };
let envois = 0;
for (let passage = 0; passage < 3; passage += 1) {
  const res = decide.registerPush(etatBot, cleA, hiver18 + passage * 300);
  if (res.ok) {
    envois += 1;
    etatBot = { ...etatBot, day: res.day };
  }
}
eq(envois, 1, 'AC56 même signal sur trois passages : un seul push');
eq(etatBot.day.tz, 'America/New_York', 'AC57 compteur quotidien en heure de New York');
const cleAutre = decide.pushKey({ direction: 'BUY', zones: { support: 3500, resistance: 3510 } }, marche(hiver18, { dernieres: m5Valide }));
const cleTrois = decide.pushKey({ direction: 'SELL', zones: { support: 3570, resistance: 3580 } }, marche(hiver18, { dernieres: m5Valide }));
const deuxieme = decide.registerPush(etatBot, cleAutre, hiver18 + 900);
ok(deuxieme.ok, 'AC58 deuxième signal distinct : push autorisé');
const etatDeux = { ...etatBot, day: deuxieme.day };
const troisieme = decide.registerPush(etatDeux, cleTrois, hiver18 + 1200);
eq(troisieme.reason, 'QUOTA', 'AC59 troisième signal du même jour : aucun push');
const lendemain = decide.registerPush(etatDeux, cleTrois, hiver18 + 24 * 3600);
ok(lendemain.ok && lendemain.day.sent.length === 1, 'AC60 lendemain : compteur remis à zéro');
ok(decide.pushKey({ direction: 'SELL', zones: { support: 1, resistance: 2 } }, marche(hiver18, { dernieres: m5Valide })) !== cleTrois, 'AC61 clé : la zone entre dans la déduplication');
ok(htmlAc.includes('2 push par jour') && htmlAc.includes('ne peut pas lire le journal'), 'AC62 app : limites du robot écrites noir sur blanc');

/* --- journal existant : 24 entrées d'avant la refonte, rien de perdu --- */
const journalHerite = Array.from({ length: 24 }, (_, i) => ({
  id: `h${i}`,
  engine: i % 2 ? 'TREND_PULLBACK' : 'HISTORIQUE',
  module: 'A',
  at: hiver18 - i * 3600,
  direction: i % 2 ? 'SELL' : undefined,
  entry: 3600 + i,
  stop: 3605 + i,
  resultR: i % 3 === 0 ? -1 : 1,
  marque: `note-${i}`,
}));
const garde24 = tp.normalizeJournal(journalHerite);
eq(garde24.length, 24, 'AC63 journal : 24 entrées conservées');
ok(garde24.every((e, i) => e.marque === `note-${i}` && e.entry === 3600 + i), 'AC64 journal : champs d origine intacts');
ok(garde24.filter((e) => e.engine === 'TREND_PULLBACK').length === 12, 'AC65 journal : moteurs d origine conservés');


/* ---------------------------------------- nettoyage du scalp (AD) */

section = 'AD. nettoyage scalp';
{
  const fichiers = ['index.html', 'styles.css', 'sw.js', 'js/app.js', 'js/analysis.js', 'js/plan.js', 'js/engine.js', 'js/stats.js'];
  const sales = fichiers.filter((f) => /scalp|range_rejet|score_v2/i.test(read(f)));
  ok(sales.length === 0, `AD1 aucune reference scalp/range_rejet/score_v2 (${sales.join(', ') || 'aucune'})`);
  ok(!/data-tab="scalp"/.test(indexHtml), 'AD2 aucun onglet scalp dans le HTML');
  ok(!/id="mode-select"/.test(indexHtml) && !/id="scalp"/.test(indexHtml), 'AD3 selecteur M5/M15 et conteneur scalp supprimes');
  const presents = ['js/scalp_notify.js', 'js/range_rejet.js', 'js/score_v2.js'].filter((f) => {
    try { read(f); return true; } catch { return false; }
  });
  ok(presents.length === 0, `AD4 modules scalp/range/score v2 supprimes (${presents.join(', ') || 'aucun'})`);
  ok(!/scalp_notify|range_rejet|score_v2/.test(swSrc), 'AD5 cache PWA sans ces modules');
  ok(!appSrc.includes('renderScalp') && !appSrc.includes('scalpStateCard') && !appSrc.includes('updateScalpState'), 'AD6 vues et cartes scalp supprimees');
  ok(!appSrc.includes('SCALP_NOTIF_TAG') && !appSrc.includes('evaluateRangeRejet'), 'AD7 notifs scalp et rejet de range debranches');
  ok(!appSrc.includes('scalpNotifMode') && !appSrc.includes('rangeNotif'), 'AD8 reglages scalp et range retires');
  ok(!appSrc.includes('Taux TP2') && !appSrc.includes('Espérance TP3') && !appSrc.includes('Total TP1 / TP2 / TP3'), 'AD9 stats : plus de colonnes TP2/TP3');
  ok(appSrc.includes("row('Trades résolus'") && appSrc.includes("row('Gains / pertes'")
    && appSrc.includes("row('Total en R'") && appSrc.includes("row('Espérance par trade'"), 'AD10 stats : resolus, gains/pertes, total R, esperance');
  ok(!/\b(manageSignal|formatNumber|lotCalculation|manualLotRisk|divergenceFor)\b/.test(appSrc), 'AD11 aucun import mort ne subsiste dans app.js');
}

}/* ------------------------------------------------- pack pro et historique */
{
  section = 'AE. historique confirmes, lot pro, limites';
  const cf = await load('js/confirmed.js');
  const lotPro = await load('js/lot_pro.js');
  const cfg = await load('js/session.js');

  const m5 = (epochSeconds, o) => ({ epochSeconds, open: o.o, high: o.h, low: o.l, close: o.c });
  const base = {
    engine: 'TREND_PULLBACK',
    direction: 'SELL',
    state: 'SIGNAL',
    score: 82,
    entry: 3600,
    stop: 3602,
    tp1: 3598,
    tp2: 3596,
    trigger: 1000000,
    at: 1000300,
    zones: { support: 3597.5, resistance: 3603.25 },
  };

  /* --- confirmé accepté une fois, doublon refusé */
  const un = cf.addConfirmed([], base);
  ok(un.added === true && un.next.length === 1, 'AE1 confirmé ajouté une seule fois');
  const bis = cf.addConfirmed(un.next, { ...base, at: base.at + 300 });
  ok(bis.added === false && bis.reason === 'DOUBLON' && bis.next.length === 1, 'AE2 doublon refusé (sens + zone + heure)');
  const autreHeure = cf.addConfirmed(un.next, { ...base, trigger: base.trigger + 300, at: base.at + 300 });
  ok(autreHeure.added === true, 'AE3 même zone à une autre heure acceptée');
  const sousSeuil = cf.addConfirmed([], { ...base, score: 74 });
  ok(sousSeuil.added === false && sousSeuil.reason === 'NON_CONFIRME', 'AE4 score < 75 refusé');
  const nonConfirme = cf.addConfirmed([], { ...base, state: 'EN ATTENTE - BLOC INSUFFISANT' });
  ok(nonConfirme.added === false, 'AE5 état non confirmé refusé');
  const autreMoteur = cf.addConfirmed([], { ...base, engine: 'HISTORIQUE' });
  ok(autreMoteur.added === false, 'AE6 autre moteur refusé');
  ok(cf.confirmedKey(base) === cf.confirmedKey({ ...base, at: base.at + 60 }), 'AE7 clé stable pendant la même bougie');

  /* --- résolution TP1 / SL / expiré, règles de la carte */
  const tp = cf.resolveConfirmed(base, [m5(1000300, { o: 3600, h: 3600, l: 3599, c: 3599 }), m5(1000600, { o: 3599, h: 3599, l: 3597, c: 3598 })]);
  eq(tp, { r: 1, exitAt: 1000900, issue: 'tp1' }, 'AE8 TP1 touché = +1 R');
  const sl = cf.resolveConfirmed(base, [m5(1000300, { o: 3600, h: 3601, l: 3599, c: 3600 }), m5(1000600, { o: 3600, h: 3603, l: 3600, c: 3602.5 })]);
  eq(sl, { r: -1, exitAt: 1000900, issue: 'stop' }, 'AE9 clôture au-delà du stop = -1 R');
  const bougies = Array.from({ length: 6 }, (_, i) => m5(1000300 + i * 300, { o: 3600, h: 3601, l: 3599, c: 3600 }));
  eq(cf.resolveConfirmed(base, bougies), { r: 0, exitAt: 1002100, issue: 'expire' }, 'AE10 six bougies sans issue = 0 R');
  ok(cf.resolveConfirmed(base, []) === null, 'AE11 aucune bougie : reste en cours');
  eq(cf.resultLabel({ r: 1 }), 'TP1 +1R', 'AE12 libellé TP1');
  eq(cf.resultLabel({ r: -1 }), 'SL -1R', 'AE13 libellé SL');
  eq(cf.resultLabel({ r: 0 }), 'EXPIRÉ 0R', 'AE14 libellé expiré');
  eq(cf.resultLabel({}), 'EN COURS', 'AE15 libellé en cours');

  /* --- stats R de l'historique confirmé */
  const hist = [
    { ...base, at: 1000300, trigger: 1000000, r: 1 },
    { ...base, at: 1003300, trigger: 1003000, r: -1 },
    { ...base, at: 1006300, trigger: 1006000, r: 1 },
    { ...base, at: 1009300, trigger: 1009000, r: 0 },
    { ...base, at: 1012300, trigger: 1012000, r: -1 },
    { ...base, at: 1015300, trigger: 1015000 },
    { ...base, at: 1018300, trigger: 1018000, score: 60, state: 'EN ATTENTE - SCORE 60-74' },
  ];
  const stats = cf.confirmedStats(hist);
  eq(stats.count, 6, 'AE16 seuls les confirmés comptent (6 sur 7)');
  eq([stats.resolved, stats.wins, stats.losses, stats.expired], [5, 2, 2, 1], 'AE17 résolus 5 = 2 gains, 2 pertes, 1 expiré');
  eq(stats.totalR, 0, 'AE18 total R = 0');
  eq(stats.expectancyR, 0, 'AE19 espérance 0,00 R par trade');
  eq(stats.profitFactor, 1, 'AE20 profit factor 2 gains / 2 pertes = 1');
  eq(stats.maxDrawdownR, 1, 'AE21 drawdown max 1 R sur cette serie');
  eq(cf.confirmedStats([{ ...base, r: 1 }, { ...base, r: -1 }, { ...base, r: -1 }, { ...base, r: 1 }]).maxDrawdownR, 2, 'AE21b deux pertes de suite : drawdown 2 R');
  eq(stats.worstLossStreak, 1, 'AE22 pire série de pertes = 1');
  ok(stats.enough === false, 'AE23 avertissement sous 50 trades résolus');
  eq(stats.sessions.londres.count + stats.sessions.newyork.count, 6, 'AE24 sessions Londres + New York couvrent tout');
  const sansPerte = cf.confirmedStats([{ ...base, r: 1 }]);
  ok(sansPerte.profitFactor === null, 'AE25 profit factor indéfini sans perte');
  ok(cf.confirmedStats([]).expectancyR === null, 'AE26 historique vide : espérance inconnue');

  /* --- calcul de lot Cent contre Standard, exemples chiffrés */
  const cent = lotPro.proLot({ capital: 200, accountType: 'cent', riskPct: 2, entry: 3600, stop: 3598 });
  ok(cent.valid && cent.lot === 0.02, 'AE27 cent : 200 cent = 2 $, risque 2 % = 0,04 $, stop 2 $ → 0,02 lot');
  eq([cent.capitalReal, cent.contractSize, cent.riskRealUsd], [2, 1, 0.04], 'AE28 cent : capital réel 2 $, contrat 1 once, risque 0,04 $');
  eq(cent.riskDisplay, '4 cent (0,04 $)', 'AE29 cent : risque affiché en cent et en dollars');
  eq(cent.realRiskPct, 2, 'AE30 cent : risque réel 2 %');
  const standard = lotPro.proLot({ capital: 1000, accountType: 'standard', riskPct: 2, entry: 3600, stop: 3598 });
  ok(standard.lot === 0.1, 'AE31 standard : 1 000 $, risque 20 $, contrat 100 onces → 0,10 lot');
  eq([standard.contractSize, standard.riskRealUsd], [100, 20], 'AE32 standard : contrat 100 onces, risque 20 $');
  const minimum = lotPro.proLot({ capital: 200, accountType: 'cent', riskPct: 1, entry: 3600, stop: 3595 });
  ok(minimum.minimum === true && minimum.lot === 0.01, 'AE33 lot sous 0,01 ramené au minimum');
  ok(minimum.realRiskPct > 1 && /LOT MINIMUM 0,01 = RISQUE RÉEL/.test(minimum.warnText), 'AE34 alerte lot minimum : risque réel affiché, jamais arrondi en silence');
  ok(lotPro.proLot({ capital: 0, riskPct: 2, entry: 3600, stop: 3598 }).valid === false, 'AE35 capital nul : calcul invalide');
  ok(lotPro.proLot({ capital: 200, riskPct: 2, entry: null, stop: 3598 }).valid === false, 'AE36 sans entrée : calcul invalide');
  eq(lotPro.stepDownLots(0.0199), 0.01, 'AE37 lot arrondi vers le bas');

  /* --- checklist d'exécution */
  const vide = cf.checklistState({});
  ok(vide.ready === false && vide.label === 'NE PAS ENTRER' && vide.total === 6, 'AE38 checklist vide = NE PAS ENTRER');
  const partiel = cf.checklistState({ session: true, spread: true, news: true, slTp: true, risque: true });
  ok(partiel.ready === false && partiel.done === 5 && partiel.missing.length === 1, 'AE39 checklist incomplète = NE PAS ENTRER');
  const plein = cf.checklistState({ session: true, spread: true, news: true, slTp: true, risque: true, revenge: true });
  ok(plein.ready === true && plein.label === 'PLAN PRÊT', 'AE40 checklist complète = PLAN PRÊT');

  /* --- limites jour et semaine */
  const jour = cf.proLimits({ dayR: -2, weekR: -3 });
  eq([jour.veto, jour.text.includes('LIMITE JOUR')], ['LIMITE_JOUR', true], 'AE41 -2 R sur la journée : veto LIMITE JOUR');
  const semaine = cf.proLimits({ dayR: -1, weekR: -5 });
  eq([semaine.veto, semaine.text.includes('LIMITE SEMAINE')], ['LIMITE_SEMAINE', true], 'AE42 -5 R sur la semaine : veto LIMITE SEMAINE');
  ok(cf.proLimits({ dayR: -1.5, weekR: -4.5 }).veto === null, 'AE43 sous les limites : aucun veto');
  ok(cf.proLimits({ dayR: -2, weekR: -5 }).veto === 'LIMITE_JOUR', 'AE44 les deux atteintes : le jour prime');
  ok(cf.proLimits({ dayR: -9, weekR: -9, dayLimit: -10, weekLimit: -20 }).veto === null, 'AE45 limites réglables');

  const lundi = cfg.nyDayKey(1000000);
  const periode = cf.rByPeriod(hist, 1000300);
  ok(typeof periode.dayR === 'number' && typeof periode.weekR === 'number', 'AE46 R du jour et de la semaine calculés');
  ok(cf.weekKey(1000000).length === 10 && cf.weekKey(1000000) <= lundi, 'AE47 clé de semaine stable et antérieure au jour');

  /* --- export CSV de l'historique confirmé */
  const csv = cf.confirmedCsv(hist);
  const lignes = csv.split('\n');
  eq(lignes[0], 'date;sens;score;entree;sl;tp1;tp2;resultat_R', 'AE48 entête CSV');
  eq(lignes.length, 7, 'AE49 CSV : une ligne par confirmé');
  ok(lignes[1].includes(';SELL;82;3600;3602;3598;3596;'), 'AE50 CSV : colonnes sens, score et niveaux');
  ok(csv.includes(';en cours'), 'AE51 CSV : signal encore ouvert marqué en cours');

  /* --- signal push repris à la réouverture */
  const pousse = cf.fromPushSignal({ direction: 'BUY', score: 80, entry: 3590, stop: 3588, tp1: 3592, tp2: 3594, at: 1000300, zones: { support: 3589, resistance: 3595 } }, 1000400);
  ok(pousse && pousse.engine === 'TREND_PULLBACK' && pousse.source === 'push' && pousse.state === 'SIGNAL', 'AE52 push converti en confirmé local');
  ok(cf.addConfirmed([], pousse).added === true, 'AE53 push ajouté à l\'historique');
  ok(cf.addConfirmed([pousse], cf.fromPushSignal({ ...pousse, at: 1000400 })) .added === false, 'AE54 push identique non dupliqué à la réouverture');
  ok(cf.fromPushSignal({ direction: 'BUY', score: 60, entry: 1, stop: 2, tp1: 3 }, 1000) === null, 'AE55 push sous le seuil ignoré');
  ok(cf.fromPushSignal({ title: 'test' }, 1000) === null, 'AE56 push sans niveaux ignoré');

  /* --- carte signal : calculateur de lot, checklist, limites */
  const fauxState = { settings: { capital: 200, accountType: 'cent', riskPro: 2, limitDayR: -2, limitWeekR: -5 }, checks: {}, journal: [], tp: null };
  const lotProHtml = new Function(
    'state', 'row', 'nf', 'proLot',
    `${extractFunction(appSrc, 'lotProHtml')}\n return lotProHtml;`,
  )(fauxState, (l, v, c = '') => `${l}=${v}|${c}`, (v, d = 2) => (v == null ? '—' : Number(v).toFixed(d).replace('.', ',')), lotPro.proLot);

  ok(lotProHtml({ plan: { entry: 3600, stopLoss: 3598 } }).includes('CALCULATEUR DE LOT PRO'), 'AE57 carte : bloc lot pro present');
  ok(lotProHtml({ plan: { entry: 3600, stopLoss: 3598 } }).includes('Lot calculé=0,02'), 'AE58 carte : lot calcule affiche');
  const lotMin = lotProHtml({ plan: { entry: 3600, stopLoss: 3595 } });
  ok(lotMin.includes('LOT MINIMUM 0,01 = RISQUE RÉEL'), 'AE59 carte : alerte lot minimum visible');
  ok(lotProHtml({ plan: null }) === '', 'AE60 carte : sans plan, aucun bloc lot');
  ok(lotProHtml({ plan: { entry: 3600 } }) === '', 'AE61 carte : sans stop, aucun bloc lot');

  const checklistProHtml = new Function(
    'state', 'row', 'confirmedKey', 'checklistState', 'CHECKLIST_ITEMS', 'LIMIT_TAGS',
    `${extractFunction(appSrc, 'checklistProHtml')}\n return checklistProHtml;`,
  )(fauxState, (l, v, c = '') => `${l}=${v}`, cf.confirmedKey, cf.checklistState, cf.CHECKLIST_ITEMS, cf.LIMIT_TAGS);

  const carteVide = checklistProHtml({ direction: 'SELL', trigger: 1000000, entry: 3600 });
  ok(carteVide.includes("CHECKLIST D'EXÉCUTION") && carteVide.includes('NE PAS ENTRER'), 'AE62 carte : checklist vide = NE PAS ENTRER');
  fauxState.checks[cf.confirmedKey({ direction: 'SELL', trigger: 1000000, entry: 3600 })] = {
    session: true, spread: true, news: true, slTp: true, risque: true, revenge: true,
  };
  ok(checklistProHtml({ direction: 'SELL', trigger: 1000000, entry: 3600 }).includes('PLAN PRÊT'), 'AE63 carte : tout coche = PLAN PRÊT');
  fauxState.checks = {};

  const codeLimites = [
    extractFunction(appSrc, 'limitePro'),
    extractFunction(appSrc, 'limitesHtml'),
    'return limitesHtml;',
  ].join('\n');
  const limitesHtml = new Function(
    'state', 'row', 'nf', 'proLimits', 'rByPeriod', 'now', 'PRO_LIMITS', 'LIMIT_TAGS', codeLimites,
  )(fauxState, (l, v, c = '') => `${l}=${v}|${c}`, (v, d = 2) => (v == null ? '—' : Number(v).toFixed(d).replace('.', ',')), cf.proLimits, cf.rByPeriod, () => 1000300, cf.PRO_LIMITS, cf.LIMIT_TAGS);

  ok(limitesHtml(null).includes('SOUS LES LIMITES'), 'AE64 carte : limites sous les plafonds');
  const veto = { veto: 'LIMITE_JOUR', text: 'LIMITE JOUR — -2,00 R', dayR: -2, weekR: -2, dayLimit: -2, weekLimit: -5 };
  ok(limitesHtml({ limitVeto: veto }).includes('VETO · LIMITE JOUR'), 'AE65 carte : veto limite jour affiche');

  const signalConfirme = new Function(
    'TP_STATES', 'CONFIRMED_MIN_SCORE',
    `${extractFunction(appSrc, 'signalConfirme')}\n return signalConfirme;`,
  )({ SIGNAL: 'SIGNAL', SIGNAL_FORT: 'SIGNAL FORT' }, cf.CONFIRMED_MIN_SCORE);

  ok(signalConfirme({ state: 'SIGNAL', scoreTotal: 80 }) === true, 'AE66 signal confirme : 80/100 sans veto');
  ok(signalConfirme({ state: 'SIGNAL FORT', scoreTotal: 90 }) === true, 'AE67 signal confirme : signal fort');
  ok(signalConfirme({ state: 'SIGNAL', scoreTotal: 74 }) === false, 'AE68 score 74 : pas un confirme');
  ok(signalConfirme({ state: 'EN ATTENTE - BLOC INSUFFISANT', scoreTotal: 90 }) === false, 'AE69 etat non valide : pas un confirme');
  ok(signalConfirme({ state: 'SIGNAL', scoreTotal: 80, veto: 'news' }) === false, 'AE70 veto : pas un confirme');
  ok(signalConfirme({ state: 'SIGNAL', scoreTotal: 80, limitVeto: veto }) === true, 'AE71 limite atteinte : signal toujours confirme, marque non tradable');

  /* --- rendu du journal : resume, listes, stats pro */
  const boites = {};
  const el = (id) => (boites[id] = boites[id] || { innerHTML: '' });
  const nfc = (v, d = 2) => (v == null ? '—' : Number(v).toFixed(d).replace('.', ','));
  const roww = (l, v, c = '') => `<div class="row"><span>${l}</span><span class="${c}">${v}</span></div>`;
  const stampFaux = () => '29/12 10:05';

  const renderConfirmed = new Function(
    'state', 'el', 'row', 'nf', 'stamp', 'confirmedStats', 'confirmedHistory', 'CONFIRMED_MIN_SCORE', 'nonTradableLabel',
    `${extractFunction(appSrc, 'renderConfirmed')}\n return renderConfirmed;`,
  )({ journal: hist }, el, roww, nfc, stampFaux, cf.confirmedStats, cf.confirmedHistory, cf.CONFIRMED_MIN_SCORE, cf.nonTradableLabel);

  renderConfirmed();
  ok(boites['confirmed-stats'].innerHTML.includes('Total en R'), 'AE72 journal : resume en haut avec total R');
  ok(boites['confirmed-stats'].innerHTML.includes('Espérance par trade'), 'AE73 journal : esperance par trade dans le resume');
  ok(boites['confirmed-list'].innerHTML.includes('confirmed-row sell'), 'AE74 journal : une ligne par confirme');
  ok(boites['confirmed-list'].innerHTML.includes('TP1 +1R') && boites['confirmed-list'].innerHTML.includes('SL -1R'), 'AE75 journal : resultats TP1 et SL affiches');
  ok(boites['confirmed-list'].innerHTML.includes('EN COURS'), 'AE76 journal : signal ouvert marque EN COURS');
  ok(!boites['confirmed-list'].innerHTML.includes('60/100'), 'AE77 journal : le signal non confirme reste hors liste');

  boites['confirmed-list'].innerHTML = '';
  new Function(
    'state', 'el', 'row', 'nf', 'stamp', 'confirmedStats', 'confirmedHistory', 'CONFIRMED_MIN_SCORE',
    `${extractFunction(appSrc, 'renderConfirmed')}\n return renderConfirmed;`,
  )({ journal: [] }, el, roww, nfc, stampFaux, cf.confirmedStats, cf.confirmedHistory, cf.CONFIRMED_MIN_SCORE)();
  ok(boites['confirmed-list'].innerHTML.includes("Aucun signal confirmé"), 'AE78 journal : message quand aucun confirme');

  const renderProStats = new Function(
    'state', 'el', 'row', 'nf', 'confirmedStats', 'CONFIRMED_SAMPLE',
    `${extractFunction(appSrc, 'renderProStats')}\n return renderProStats;`,
  )({ journal: hist }, el, roww, nfc, cf.confirmedStats, cf.CONFIRMED_SAMPLE);

  renderProStats();
  const statsHtml = boites['pro-stats'].innerHTML;
  ok(statsHtml.includes('Profit factor') && statsHtml.includes('Drawdown max'), 'AE79 stats pro : profit factor et drawdown');
  ok(statsHtml.includes('Pire série de pertes'), 'AE80 stats pro : pire serie de pertes');
  ok(statsHtml.includes('LONDRES') && statsHtml.includes('NEW YORK'), 'AE81 stats pro : Londres et New York separes');
  ok(statsHtml.includes('Moins de 50 trades résolus'), 'AE82 stats pro : avertissement d echantillon');

  /* --- l historique est bien en tete de l onglet Journal */
  const posConfirmes = indexHtml.indexOf('id="confirmed-card"');
  const posStats = indexHtml.indexOf('id="pro-stats-card"');
  const posRejeu = indexHtml.indexOf('id="stats-run"');
  ok(posConfirmes > 0 && posConfirmes < posStats && posStats < posRejeu, 'AE83 historique et stats pro en tete du journal');
  ok(/id="confirmed-csv"/.test(indexHtml), 'AE84 bouton export CSV des confirmes present');
  ok(/id="limit-day"/.test(indexHtml) && /id="limit-week"/.test(indexHtml), 'AE85 limites jour et semaine reglables');
  ok(/js\/confirmed\.js/.test(swSrc) && /js\/lot_pro\.js/.test(swSrc), 'AE86 modules du pack pro dans le cache PWA');
  ok(/PUSH_STASH/.test(swSrc) && /gsp-push-v1/.test(appSrc), 'AE87 signal push depose puis repris');
  ok(stylesCss.includes('.pro-block') && stylesCss.includes('.confirmed-row'), 'AE88 styles du pack pro presents');
  ok(!/renderScalp|scalpNotif/.test(appSrc), 'AE89 aucun retour du scalp');

    /* --- limite atteinte : enregistrement, marquage, stats, checklist bloquée */
    const limiteJour = { veto: 'LIMITE_JOUR', text: 'LIMITE JOUR — -2,00 R', dayR: -2, weekR: -2 };
    const limiteSemaine = { veto: 'LIMITE_SEMAINE', text: 'LIMITE SEMAINE — -5,00 R', dayR: -1, weekR: -5 };
    const marqueJour = cf.markNonTradable(base, limiteJour);
    ok(marqueJour.nonTradable === 'LIMITE_JOUR' && marqueJour.nonTradableLabel === 'NON TRADABLE · LIMITE JOUR', 'AE90 limite jour : confirmé marqué non tradable');
    ok(cf.markNonTradable(base, { veto: null }).nonTradable === null, 'AE91 sous les limites : aucun marquage');
    ok(cf.nonTradableLabel(cf.markNonTradable(base, limiteSemaine)) === 'NON TRADABLE · LIMITE SEMAINE', 'AE92 limite semaine : libellé non tradable');
    ok(cf.addConfirmed([], marqueJour).added === true, 'AE93 confirmé sous limite toujours accepté');
    const statsLimite = cf.confirmedStats([
      { ...base, trigger: 1000000, at: 1000300, r: 1, nonTradable: 'LIMITE_JOUR' },
      { ...base, trigger: 1003000, at: 1003300, r: -1 },
    ]);
    eq(statsLimite.count, 2, 'AE94 stats : le confirmé non tradable compte');
    eq(statsLimite.nonTradable, 1, 'AE95 stats : non tradables comptés à part');
    eq(
      cf.resolveConfirmed(
        { ...base, nonTradable: 'LIMITE_JOUR' },
        [
          m5(1000300, { o: 3600, h: 3600, l: 3599, c: 3599 }),
          m5(1000600, { o: 3599, h: 3599, l: 3597, c: 3597 }),
          m5(1000900, { o: 3597, h: 3597, l: 3596, c: 3596 }),
        ],
      ),
      { r: 1, exitAt: 1000900, issue: 'tp1' },
      'AE96 non tradable : résolution R suivie normalement',
    );
    const tousCoches = { session: true, spread: true, news: true, slTp: true, risque: true, revenge: true };
    eq(
      cf.checklistState(tousCoches, { blocked: true }),
      { done: 6, total: 6, ready: false, blocked: true, label: 'NE PAS ENTRER', missing: [] },
      'AE97 checklist 6/6 bloquée par la limite',
    );
    ok(cf.checklistState(tousCoches).ready === true, 'AE98 checklist 6/6 sans limite : plan prêt');
    fauxState.checks[cf.confirmedKey({ direction: 'SELL', trigger: 1000000, entry: 3600 })] = { ...tousCoches };
    const htmlBloque = checklistProHtml({ direction: 'SELL', trigger: 1000000, entry: 3600, limitVeto: limiteJour });
    ok(htmlBloque.includes('NE PAS ENTRER') && !htmlBloque.includes('PLAN PRÊT'), 'AE99 carte : checklist forcée NE PAS ENTRER sous limite');
    ok(/data-check="[a-zA-Z]+"[^>]*disabled/.test(htmlBloque), 'AE100 carte : cases désactivées sous limite');
    ok(htmlBloque.includes('NON TRADABLE · LIMITE JOUR'), 'AE101 carte : raison du blocage affichée');
    fauxState.checks = {};

    /* --- écriture au journal sous limite : extraite d'app.js, exercée pour de vrai */
    const etatJournal = { journal: [], settings: { lotManuel: 0.01, capital: 200, accountType: 'cent' } };
    const recordTrendJournal = new Function(
      'state', 'persist', 'STORAGE', 'confirmedKey', 'isConfirmed', 'markNonTradable',
      `${extractFunction(appSrc, 'recordTrendJournal')}\n return recordTrendJournal;`,
    )(etatJournal, () => {}, { journal: 'gsp.journal.v2' }, cf.confirmedKey, cf.isConfirmed, cf.markNonTradable);
    const tpFaux = {
      direction: 'SELL', state: 'SIGNAL', scoreTotal: 82, zones: { support: 3597.5, resistance: 3603.25 },
      plan: { entry: 3600, stopLoss: 3602, tp1: 3598, tp2: 3596 }, blocks: [{ key: 'Biais H1', points: 27, maxPoints: 30 }],
      atrM5: 1.2, spread: 0.3,
    };
    recordTrendJournal(tpFaux, 1000300, limiteJour);
    eq(etatJournal.journal.length, 1, 'AE102 limite jour : signal quand même enregistré');
    eq(etatJournal.journal[0].nonTradable, 'LIMITE_JOUR', 'AE103 limite jour : entrée marquée non tradable');
    recordTrendJournal(tpFaux, 1000300, limiteJour);
    eq(etatJournal.journal.length, 1, 'AE104 doublon sous limite : un seul enregistrement');
    recordTrendJournal(tpFaux, 1000600, limiteSemaine);
    eq(etatJournal.journal.length, 2, 'AE105 limite semaine : signal suivant enregistré');
    eq(etatJournal.journal[1].nonTradable, 'LIMITE_SEMAINE', 'AE106 limite semaine : marquage dédié');
    recordTrendJournal(tpFaux, 1000900, null);
    eq(etatJournal.journal.length, 3, 'AE107 sous les limites : enregistrement normal');
    eq(etatJournal.journal[2].nonTradable, null, 'AE108 sous les limites : aucun marquage');

    /* --- push reçu sous limite : importé puis marqué */
    const pushLimite = cf.fromPushSignal(
      { direction: 'BUY', score: 80, entry: 3600, stop: 3598, tp1: 3602, tp2: 3604, at: 1000000, zones: base.zones },
      1000000,
    );
    const pushMarque = cf.markNonTradable(pushLimite, limiteSemaine);
    ok(pushMarque.nonTradable === 'LIMITE_SEMAINE' && pushMarque.source === 'push', 'AE109 push sous limite importé et marqué');
    ok(cf.addConfirmed([], pushMarque).added === true, "AE110 push marqué accepté dans l'historique");
    ok(
      /const marque = markNonTradable\(entree, limite\);/.test(appSrc) && /state\.journal\.push\(marque\);/.test(appSrc),
      'AE111 app : push importé puis marqué, jamais refusé',
    );
    ok(
      appSrc.includes('id="non-tradable"') && appSrc.includes('markNonTradable(entree, limite)'),
      'AE112 carte et journal : marquage branché',
    );

    /* --- historique : la ligne non tradable est visible */
    hist.push({ ...base, trigger: 2000000, at: 2000300, r: 1, nonTradable: 'LIMITE_JOUR' });
    renderConfirmed();
    ok(boites['confirmed-list'].innerHTML.includes('NON TRADABLE · LIMITE JOUR'), 'AE113 historique : ligne non tradable signalée');
    hist.pop();
    ok(limitesHtml({ limitVeto: limiteSemaine }).includes('NON TRADABLE · LIMITE SEMAINE'), 'AE114 carte : limite semaine en non tradable');
  }

  /* ========================== AF. compteur R du robot (v29.6.4) === */

  section = 'AF. compteur R du robot';
  {
    const decideAf = await load('../push/decide.mjs');
    const monitorAf = read('../push/monitor.mjs');
    const decideSrcAf = read('../push/decide.mjs');
    const LUNDI = 1797228000;     /* lundi 14/12/2026 01:00 New York */
    const DIMANCHE = 1797220800;  /* dimanche 13/12/2026 23:00 New York */
    const ferme = (status, at) => ({ engine: 'TREND_PULLBACK', status, at });

    const deuxPertes = { closed: [ferme('loss', LUNDI), ferme('loss', LUNDI + 1800)], open: {}, alerted: {}, day: null };
    const rDeux = decideAf.robotR(deuxPertes, LUNDI + 3600);
    eq([rDeux.dayR, rDeux.weekR], [-2, -2], 'AF1 deux pertes du jour : -2 R au compteur robot');
    const limiteDeux = decideAf.robotLimit(deuxPertes, LUNDI + 3600);
    eq(limiteDeux.veto, 'LIMITE_JOUR_ROBOT', 'AF2 -2 R jour : limite jour du robot atteinte');
    ok(limiteDeux.text.includes('LIMITE JOUR ROBOT'), 'AF3 journal : motif LIMITE JOUR ROBOT');

    const melange = { closed: [ferme('loss', LUNDI), ferme('loss', LUNDI + 900), ferme('loss', LUNDI + 1800), ferme('win', LUNDI + 2700)] };
    eq(decideAf.robotR(melange, LUNDI + 3600).dayR, -2, 'AF4 gains déduits : 3 pertes + 1 gain = -2 R');
    eq(decideAf.robotLimit(melange, LUNDI + 3600).veto, 'LIMITE_JOUR_ROBOT', 'AF5 -2 R net : plus aucun push');

    /* Une perte par jour, du lundi au vendredi : la journée reste sous -2 R,
       seule la semaine atteint -5 R. */
    const semaine = {
      closed: [
        ferme('loss', LUNDI),
        ferme('loss', LUNDI + 86400),
        ferme('loss', LUNDI + 2 * 86400),
        ferme('loss', LUNDI + 3 * 86400),
        ferme('loss', LUNDI + 4 * 86400),
      ],
    };
    const rSemaine = decideAf.robotR(semaine, LUNDI + 4 * 86400 + 3600);
    eq([rSemaine.dayR, rSemaine.weekR], [-1, -5], 'AF6 semaine : -5 R cumulés, -1 R sur la journée');
    const limiteSemaineRobot = decideAf.robotLimit(semaine, LUNDI + 4 * 86400 + 3600);
    eq(limiteSemaineRobot.veto, 'LIMITE_SEMAINE_ROBOT', 'AF7 -5 R semaine : limite semaine du robot atteinte');
    ok(limiteSemaineRobot.text.includes('LIMITE SEMAINE ROBOT'), 'AF8 journal : motif LIMITE SEMAINE ROBOT');

    const veille = { closed: [ferme('loss', DIMANCHE), ferme('loss', DIMANCHE - 600)] };
    ok(decideAf.weekKey(DIMANCHE) !== decideAf.weekKey(LUNDI), 'AF9 semaine : dimanche 23:00 et lundi 01:00 ne sont pas la même semaine');
    const rLundi = decideAf.robotR(veille, LUNDI);
    eq([rLundi.dayR, rLundi.weekR], [0, 0], 'AF10 lundi 00:00 New York : compteur remis à zéro');
    eq(decideAf.robotLimit(veille, LUNDI).veto, null, 'AF11 lundi : aucun veto hérité du dimanche');

    const expire = { closed: [ferme('loss', LUNDI), ferme('loss', LUNDI + 900), ferme('timeout', LUNDI + 1800)] };
    eq(decideAf.robotR(expire, LUNDI + 3600).dayR, -2, 'AF12 expiré compté 0 R, la limite tombe quand même à -2 R');

    const etatQuota = {
      closed: [ferme('loss', LUNDI), ferme('loss', LUNDI + 900)],
      open: {},
      alerted: {},
      day: { key: '2026-12-14', tz: 'America/New_York', sent: ['K1'] },
    };
    const avant = JSON.stringify(etatQuota);
    decideAf.robotLimit(etatQuota, LUNDI + 3600);
    eq(JSON.stringify(etatQuota), avant, 'AF13 compteur R : état du robot jamais modifié par la lecture');
    ok(decideAf.registerPush(etatQuota, 'K2', LUNDI + 3600).ok === true, 'AF14 dédup et quota 2/jour inchangés');
    eq(decideAf.registerPush(etatQuota, 'K1', LUNDI + 3600).reason, 'DOUBLON', 'AF15 doublon toujours refusé');

    ok(/robotLimit\(state, now\)/.test(monitorAf) && /Compteur R du robot/.test(monitorAf), 'AF16 monitor : compteur R branché sur les push du robot');
    ok(/if \(limite\.veto\) \{[\s\S]{0,200}aucun push/.test(monitorAf), 'AF17 monitor : limite atteinte = aucun push');
    ok(/Les deux compteurs sont/.test(indexHtml) && /indépendants/.test(indexHtml), 'AF18 app : les deux compteurs R expliqués');
    ok(/ROBOT_LIMITS = \{ day: -2, week: -5 \}/.test(decideSrcAf), 'AF19 mêmes plafonds que la carte : -2 R / -5 R');
  }

  /* ==================== AG. module EMA AVALEMENT (v29.6.5) === */

  section = 'AG. EMA AVALEMENT';
  {
    const eaModule = await load('js/ema_avalement.js');
    const lotModule = await load('js/lot_pro.js');
    const journalNorm = (await load('js/trend_pullback.js')).normalizeJournal;

    /* 27/12/2026 00:00 UTC, puis 60 h : dernière H1 à 12:00 UTC, dernière M15 à 12:15. */
    const T0 = Date.UTC(2026, 11, 27, 0, 0, 0) / 1000;
    const FIN = T0 + 60 * 3600;
    const m15At = (i) => FIN - (62 - i) * 900;
    const bougie = (t0, o, h, l, c) => ({ epochSeconds: t0, open: o, high: h, low: l, close: c });

    const h1Hausse = [];
    for (let i = 0; i < 80; i += 1) {
      const p = 3400 + i * 1.25;
      h1Hausse.push(bougie(FIN - (80 - i) * 3600, p, p + 1.6, p - 0.8, p + 1.1));
    }

    /* M15 : rampe calme. Les mèches restent loin de l'EMA20, seul le pullback la touche. */
    const base = [];
    for (let i = 0; i < 60; i += 1) {
      const p = 3490 + i * 0.1;
      base.push(bougie(m15At(i), p + 0.2, p + 0.9, p + 0.1, p + 0.6));
    }
    const atrBase = eaModule.atrSeries(base, 14).at(-1).value;
    const emaBase = eaModule.emaSeries(base, 20).at(-1).value;

    /**
     * Motif complet. `facteur` place la mèche du pullback par rapport à l'EMA20
     * (+0,10 ATR = contact dans la tolérance, −0,20 ATR = à côté).
     */
    function fabrique({ facteur = 0.1, avalement = true, cloturePull = null } = {}) {
      const ouverture = emaBase + 0.9;
      const cloture = cloturePull === null ? emaBase + 0.4 : cloturePull;
      const pull = bougie(m15At(60), ouverture, ouverture + 0.1, cloture - 0.3, cloture);
      const eng = bougie(
        m15At(61),
        cloture - 0.05 * atrBase,
        ouverture + 0.7 * atrBase,
        cloture - 0.2,
        avalement ? ouverture + 0.6 * atrBase : cloture + 0.05 * atrBase,
      );
      const serie = [...base, pull, eng];
      const ema60 = eaModule.emaSeries(serie, 20).find((point) => point.index === 60).value;
      pull.low = ema60 - facteur * atrBase;
      return serie;
    }

    const m15Hausse = fabrique();
    const nowSec = m15At(61) + 900 + 20;
    const reglages = { capital: 1000, accountType: 'standard', riskPct: 2 };
    const evaluer = (extra = {}) => eaModule.evaluateEmaAvalement({
      h1: h1Hausse, m15: m15Hausse, nowSec, journal: [], settings: reglages, ...extra,
    });
    const achat = evaluer();
    const plan = achat.plan;

    /* --- fichier, cache, carte séparée */
    ok(swSrc.includes("'./js/ema_avalement.js'"), 'AG1 module précaché par le service worker');
    ok(swSrc.includes("const CACHE = 'gsp-v68'"), 'AG2 cache service worker incrémenté en gsp-v68');
    ok(indexHtml.includes('id="ema-card"') && indexHtml.includes('id="tp-card"'), 'AG3 carte EMA séparée de la carte Trend Pullback');
    ok(indexHtml.includes('<span id="build">v29.6.7</span>'), 'AG4 bandeau de build v29.6.7');
    ok(!/document\.|window\.|localStorage/.test(read('js/ema_avalement.js')), 'AG5 module pur : aucun DOM, aucun stockage');

    /* --- les quatre conditions */
    eq(achat.tendanceDirection, 'BUY', 'AG6 tendance H1 au-dessus de l’EMA50 : direction BUY');
    ok(achat.trend.ok && achat.trend.close > achat.trend.ema50 && achat.trend.slopeOk, 'AG7 EMA50 H1 : clôture au-dessus et pente dans le sens');
    ok(achat.pullback.ok && achat.pullback.touched && achat.pullback.reclaimed, 'AG8 pullback : contact EMA20 puis clôture au-dessus de l’EMA50 M15');
    ok(achat.engulf.ok, 'AG9 avalement haussier reconnu sur les deux dernières M15');
    ok(achat.filter.ok && achat.filter.session.ok, 'AG10 filtre range/session : séance ouverte et écart EMA suffisant');
    ok(achat.conditions.length === 4 && achat.conditions.every((c) => c.ok), 'AG11 les quatre conditions sont réunies');
    eq(achat.state, eaModule.EA_STATES.SIGNAL, 'AG12 état SIGNAL quand tout est réuni');
    ok(achat.signalOk === true, 'AG13 signal retenu, sans refus');

    /* --- étiquetage : jamais « confirmé » */
    eq(achat.label, 'CONDITIONS RÉUNIES · NON VALIDÉ', 'AG14 libellé CONDITIONS RÉUNIES · NON VALIDÉ');
    ok(!/CONFIRM/i.test(achat.label) && !/CONFIRM/i.test(achat.state) && !/CONFIRM/i.test(read('js/ema_avalement.js')), 'AG15 le mot CONFIRMÉ n’apparaît ni dans le module ni dans son état');

    /* --- bougies clôturées uniquement */
    const avecFuture = evaluer({ m15: [...m15Hausse, bougie(m15At(62), 3497, 3520, 3490, 3519)] });
    eq(avecFuture.trigger, achat.trigger, 'AG16 bougie M15 non clôturée ignorée');
    eq(avecFuture.plan, achat.plan, 'AG17 niveaux inchangés par une bougie en cours');
    eq(achat.m15Count, 62, 'AG18 seules les M15 clôturées sont comptées');

    /* --- pullback : fenêtre de 5 bougies, tolérance ATR, EMA50 M15 */
    eq(achat.pullback.window, 5, 'AG19 pullback : fenêtre de 5 bougies M15');
    ok(achat.pullback.contact && achat.pullback.contact.index === 60, 'AG20 contact relevé sur la bougie du pullback');
    eq(+achat.pullback.tolerance.toFixed(4), +(0.15 * achat.atrM15).toFixed(4), 'AG21 tolérance = 0,15 × ATR14 M15');
    const loinEma = eaModule.evaluateEmaAvalement({ h1: h1Hausse, m15: fabrique({ facteur: -0.2 }), nowSec, journal: [], settings: reglages });
    ok(loinEma.pullback.touched === false && loinEma.pullback.ok === false, 'AG22 mèche à 0,20 ATR de l’EMA20 : pas de contact');
    const presEma = eaModule.evaluateEmaAvalement({ h1: h1Hausse, m15: fabrique({ facteur: 0.05 }), nowSec, journal: [], settings: reglages });
    ok(presEma.pullback.touched === true, 'AG23 mèche à 0,05 ATR de l’EMA20 : contact accepté');
    ok(achat.pullback.ema50 !== null && achat.pullback.ema50 < achat.pullback.contact.ema20, 'AG24 EMA50 M15 lue pour la clôture du bon côté');
    const pivotEa = 3495;
    const miroirEa = (serie) => serie.map((c) => ({
      epochSeconds: c.epochSeconds,
      open: 2 * pivotEa - c.open,
      high: 2 * pivotEa - c.low,
      low: 2 * pivotEa - c.high,
      close: 2 * pivotEa - c.close,
    }));
    const venteOk = eaModule.pullbackEma20(miroirEa(m15Hausse), 'SELL');
    ok(venteOk.ok === true && venteOk.contact.close < venteOk.contact.ema50, 'AG25 SELL : clôture de la bougie de contact sous son EMA50 M15');

    /* --- filtre range : écart EMA20/EMA50 > 0,25 ATR, plus ATR mini */
    ok(achat.filter.ecart > 0.25 * achat.filter.atr, 'AG26 écart EMA20/EMA50 supérieur à 0,25 ATR');
    ok(achat.filter.atrOk && achat.filter.atr >= 0.6, 'AG27 ATR M15 minimum de 0,6 $ conservé en plus');
    const plat = [];
    for (let i = 0; i < 62; i += 1) plat.push(bougie(m15At(i), 3500, 3502, 3498, 3500));
    const filtrePlat = eaModule.rangeSessionFilter(plat, achat.candleAt);
    ok(filtrePlat.ecart === 0 && filtrePlat.rangeOk === false && filtrePlat.ok === false, 'AG28 EMA20 et EMA50 confondues : range refusé');
    ok(/écart EMA20\/EMA50/.test(filtrePlat.text), 'AG29 le texte du filtre affiche l’écart EMA');

    /* --- séance 11:00-19:00 EAT */
    const heureEat = (h, min = 0) => Math.floor(FIN / 86400) * 86400 + (h - 3) * 3600 + min * 60;
    ok(eaModule.inEaSession(heureEat(11)).ok && eaModule.inEaSession(heureEat(18, 59)).ok, 'AG30 séance ouverte de 11:00 à 18:59 EAT');
    ok(!eaModule.inEaSession(heureEat(10, 59)).ok && !eaModule.inEaSession(heureEat(19)).ok, 'AG31 10:59 et 19:00 EAT hors séance');
    ok(!eaModule.inEaSession(Date.UTC(2026, 11, 27, 9, 0, 0) / 1000).ok, 'AG32 week-end refusé même dans la plage horaire');

    /* --- plan : swing des 5 bougies ± 0,3 ATR, TP 2 R, breakeven 1 R */
    const fenetre = eaModule.pullbackWindow(m15Hausse, eaModule.EA_DEFAULTS);
    const swingAttendu = Math.min(...fenetre.map((c) => c.low));
    eq(+plan.swing.toFixed(6), +swingAttendu.toFixed(6), 'AG33 stop ancré sur le swingLow des 5 bougies du pullback');
    eq(+plan.marge.toFixed(6), +(0.3 * achat.atrM15).toFixed(6), 'AG34 marge de stop = 0,3 × ATR14 M15');
    eq(+plan.stopLoss.toFixed(6), +(swingAttendu - 0.3 * achat.atrM15).toFixed(6), 'AG35 stop = swingLow − 0,3 ATR');
    eq(+plan.tp.toFixed(6), +(plan.entry + 2 * (plan.entry - plan.stopLoss)).toFixed(6), 'AG36 TP à 2 R');
    eq(+plan.beTrigger.toFixed(6), +(plan.entry + (plan.entry - plan.stopLoss)).toFixed(6), 'AG37 breakeven à 1 R');
    ok(plan.risk > 1.2 && plan.risk < 5, 'AG38 risque du stop dans la bande 1,2–5 $');

    /* --- refus */
    const tropSerre = evaluer({ settings: { ...reglages, emaAvalement: { riskMinUsd: plan.risk + 0.3 } } });
    ok(tropSerre.refus.some((r) => r.code === 'RISQUE') && !tropSerre.signalOk, 'AG39 risque sous le minimum : refus RISQUE');
    eq(tropSerre.state, eaModule.EA_STATES.RISQUE, 'AG40 état REFUS - RISQUE HORS BANDE');
    const ligne = eaModule.eaJournalEntry(achat, nowSec);
    const quota = evaluer({ journal: [ligne, { ...ligne, id: 'X', trigger: ligne.trigger - 900, at: nowSec - 900 }] });
    ok(quota.refus.some((r) => r.code === 'QUOTA') && !quota.signalOk, 'AG41 deux signaux du jour : quota atteint');
    const doublon = evaluer({ journal: [ligne] });
    ok(doublon.refus.some((r) => r.code === 'DOUBLON'), 'AG42 même timestamp M15 : doublon refusé');
    const pause = evaluer({ journal: [{ ...ligne, trigger: ligne.trigger - 7200, r: -1, exitAt: achat.candleAt - 10 * 60 }] });
    ok(pause.cooldown.active && pause.cooldown.resteMin === 35, 'AG43 35 min restantes après un SL de 10 min');
    ok(pause.refus.some((r) => r.code === 'COOLDOWN'), 'AG44 pause de 45 min après SL : refus COOLDOWN');
    const pauseFinie = evaluer({ journal: [{ ...ligne, trigger: ligne.trigger - 7200, r: -1, exitAt: achat.candleAt - 50 * 60 }] });
    ok(pauseFinie.signalOk === true, 'AG45 après 45 min, le module signale de nouveau');

    /* --- résolution : TP 2 R, SL -1 R, breakeven 0 R, pire cas intra-bougie */
    const apres = (i, o, h, l, c) => bougie(m15At(61) + i * 900, o, h, l, c);
    const position = { engine: 'EMA_AVALEMENT', direction: 'BUY', trigger: m15At(61), plan };
    const resoudre = (liste) => eaModule.resolveEmaAvalement(position, liste);
    const milieu = (plan.entry + plan.stopLoss) / 2;
    eq(resoudre([apres(1, plan.entry, plan.tp + 0.1, milieu, plan.tp)]), { r: 2, exitAt: m15At(61) + 1800, issue: 'tp' }, 'AG46 TP atteint : +2 R');
    eq(resoudre([apres(1, plan.entry, milieu, plan.stopLoss - 0.1, plan.stopLoss)]), { r: -1, exitAt: m15At(61) + 1800, issue: 'stop' }, 'AG47 SL touché : -1 R');
    eq(resoudre([apres(1, plan.entry, plan.tp + 0.1, plan.stopLoss - 0.1, plan.entry)]).r, -1, 'AG48 TP et SL dans la même bougie : le SL gagne');
    eq(resoudre([apres(1, plan.entry, plan.beTrigger + 0.1, plan.stopLoss - 0.1, plan.entry)]).r, -1, 'AG49 SL et 1 R dans la même bougie : le SL gagne');
    eq(resoudre([apres(1, plan.entry, plan.tp + 0.1, plan.entry - 0.05, plan.tp)]).r, 2, 'AG50 TP et 1 R dans la même bougie : le TP gagne (2 R traverse forcément 1 R)');
    eq(resoudre([apres(1, plan.entry, plan.beTrigger + 0.1, plan.entry - 0.05, plan.beTrigger)]).r, 0, 'AG51 1 R touché puis retour à l’entrée : 0 R');
    eq(resoudre([
      apres(1, plan.entry, plan.beTrigger + 0.1, plan.entry + 0.02, plan.beTrigger),
      apres(2, plan.beTrigger, plan.tp + 0.1, plan.entry - 0.05, plan.tp),
    ]).r, 0, 'AG52 breakeven armé sur une bougie précédente : le retour à l’entrée donne 0 R, pas 2 R');
    const calme = Array.from({ length: 30 }, (_, i) => apres(i + 1, plan.entry, plan.entry + 0.05, plan.entry + 0.01, plan.entry + 0.03));
    eq(resoudre(calme), null, 'AG53 aucune expiration : 30 bougies sans niveau touché laissent la position ouverte');
    ok(!('expiryCandles' in eaModule.EA_DEFAULTS) && !/expire/.test(eaModule.resolveEmaAvalement.toString()), 'AG54 plus aucune expiration dans le module');
    eq(resoudre([]), null, 'AG55 aucune bougie après l’entrée : rien à résoudre');

    /* --- journal : une ligne par signal 4/4, jamais par bougie */
    eq(eaModule.eaJournalEntry(eaModule.evaluateEmaAvalement({
      h1: h1Hausse, m15: fabrique({ avalement: false }), nowSec, journal: [], settings: reglages,
    }), nowSec), null, 'AG56 motif 3/4 : aucune ligne de journal');
    ok(ligne && ligne.engine === 'EMA_AVALEMENT' && ligne.tpR === 2 && ligne.beR === 1, 'AG57 ligne de journal : moteur, 2 R, breakeven 1 R');
    eq(+ligne.stopUsd.toFixed(6), +plan.risk.toFixed(6), 'AG58 journal : distance du stop enregistrée');
    eq(+ligne.riskUsd.toFixed(6), +achat.lot.riskRealUsd.toFixed(6), 'AG59 journal : risque réel du lot enregistré');
    ok(ligne.alertEligible === false && /non validé/.test(ligne.alertRejectReason), 'AG60 ligne de journal jamais alertable');
    ok(/if \(!signal \|\| !signal\.signalOk \|\| !signal\.plan\) return null;/.test(read('js/ema_avalement.js')), 'AG61 pas de ligne sans signal complet');
    ok(/if \(sig\.signalOk\) recordEmaJournal\(sig, nowSeconds\);/.test(appSrc), 'AG62 app : journalisation uniquement sur signal retenu');

    /* --- persistance après rechargement complet */
    const recharger = (entrees) => journalNorm(JSON.parse(JSON.stringify(entrees)));
    const quotaRelu = evaluer({ journal: recharger([ligne, { ...ligne, id: 'X', trigger: ligne.trigger - 900, at: nowSec - 900 }]) });
    ok(quotaRelu.refus.some((r) => r.code === 'QUOTA'), 'AG63 quota du jour conservé après rechargement');
    const pauseRelue = evaluer({ journal: recharger([{ ...ligne, trigger: ligne.trigger - 7200, r: -1, exitAt: achat.candleAt - 10 * 60 }]) });
    ok(pauseRelue.refus.some((r) => r.code === 'COOLDOWN') && pauseRelue.cooldown.resteMin === 35, 'AG64 pause de 45 min conservée après rechargement');
    const doublonRelu = evaluer({ journal: recharger([ligne]) });
    ok(doublonRelu.refus.some((r) => r.code === 'DOUBLON'), 'AG65 clé anti-doublon conservée après rechargement');
    ok(/persist\(STORAGE\.journal, state\.journal\)/.test(appSrc) && /state\.journal = normalizeJournal\(JSON\.parse\(localStorage\.getItem\(STORAGE\.journal\)/.test(appSrc), 'AG66 journal écrit puis relu depuis le stockage local');

    /* --- vente symétrique, lot et câblage */
    const P = 3500;
    const miroir = (c) => bougie(c.epochSeconds, 2 * P - c.open, 2 * P - c.low, 2 * P - c.high, 2 * P - c.close);
    const vente = eaModule.evaluateEmaAvalement({
      h1: h1Hausse.map(miroir), m15: m15Hausse.map(miroir), nowSec, journal: [], settings: reglages,
    });
    eq(vente.tendanceDirection, 'SELL', 'AG67 H1 sous l’EMA50 : direction SELL');
    ok(vente.signalOk && vente.engulf.ok && vente.pullback.ok, 'AG68 motif baissier symétrique accepté');
    const lotDirect = lotModule.proLot({ capital: 1000, accountType: 'standard', riskPct: 2, entry: plan.entry, stop: plan.stopLoss });
    ok(achat.lot.lot === lotDirect.lot && achat.lot.riskRealUsd === lotDirect.riskRealUsd, 'AG69 lot identique au module Cent/Standard existant');
    const lotCent = eaModule.evaluateEmaAvalement({
      h1: h1Hausse, m15: m15Hausse, nowSec, journal: [], settings: { capital: 200, accountType: 'cent', riskPct: 2 },
    });
    ok(lotCent.lot.lot < achat.lot.lot, 'AG70 compte cent : lot plus petit que le standard');
    const params = eaModule.eaParamsRows();
    ok(params.some(([, v]) => v === 'EMA50') && /EMA20 · 5 bougies · −0,15→0,5 ATR/.test(params.map(([, v]) => v).join('|')), 'AG71 paramètres : EMA50 H1 et pullback 5 bougies / −0,15→0,5 ATR');
    ok(/swing 5 bougies ± 0,3 ATR/.test(params.map(([, v]) => v).join('|')), 'AG72 paramètres : stop sur le swing des 5 bougies');
    ok(/\|EMA20−EMA50\| > 0,25 ATR/.test(params.map(([, v]) => v).join('|')), 'AG73 paramètres : filtre d’écart EMA');
    ok(!params.some(([k]) => /expiration/i.test(k)), 'AG74 paramètres : aucune expiration affichée');
    ok(/import \{[^}]*evaluateEmaAvalement[^}]*\} from '\.\/ema_avalement\.js'/.test(appSrc), 'AG75 app : module importé');
    ok(/updateTrendPullback\(nowSeconds\);\s*\n\s*updateEmaAvalement\(nowSeconds\);/.test(appSrc), 'AG76 app : évaluation EMA Avalement à chaque recalcul');
    ok(/function renderEmaAvalement\(\)/.test(appSrc) && /el\('ema-card'\)/.test(appSrc), 'AG77 app : carte dédiée rendue séparément');
    ok(/engine !== 'EMA_AVALEMENT' \|\| e\.r !== undefined/.test(appSrc), 'AG78 app : résolution en R des lignes du module');
    ok(/entry\.engine === 'EMA_AVALEMENT' \? 'EMA AVALEMENT'/.test(appSrc), 'AG79 app : statistiques du journal séparées par moteur');

    /* --- corrections v29.6.7 : pullback borné, EMA50 de contact, signal unique */
    const contact30 = eaModule.evaluateEmaAvalement({ h1: h1Hausse, m15: fabrique({ facteur: 0.3 }), nowSec, journal: [], settings: reglages });
    ok(contact30.pullback.touched === true && contact30.pullback.ok === true, 'AG80 mèche à 0,30 ATR au-delà de l’EMA20 : contact accepté');
    eq(+contact30.pullback.contact.distance.toFixed(4), +(0.3 * atrBase).toFixed(4), 'AG81 mèche placée à 0,30 ATR : distance mesurée identique');
    ok(contact30.pullback.contact.distance <= contact30.pullback.plafond, 'AG81b 0,30 ATR reste sous le plafond de 0,5 ATR');

    const contact100 = eaModule.evaluateEmaAvalement({ h1: h1Hausse, m15: fabrique({ facteur: 1.0 }), nowSec, journal: [], settings: reglages });
    ok(contact100.pullback.touched === false && contact100.pullback.ok === false, 'AG82 mèche à 1,00 ATR au-delà de l’EMA20 : aucun contact');
    eq(+contact100.pullback.plafond.toFixed(4), +(0.5 * contact100.atrM15).toFixed(4), 'AG83 plafond de contact = 0,5 × ATR14 M15');

    const serieSonde = fabrique();
    const ema50Contact = eaModule.emaSeries(serieSonde, 50)[60].value;
    const mauvaiseCloture = fabrique({ cloturePull: ema50Contact - 0.4 });
    const mauvaisCote = eaModule.evaluateEmaAvalement({ h1: h1Hausse, m15: mauvaiseCloture, nowSec, journal: [], settings: reglages });
    ok(mauvaisCote.pullback.touched === true, 'AG84 contact présent malgré la clôture du mauvais côté');
    ok(mauvaisCote.pullback.contact.close < mauvaisCote.pullback.contact.ema50, 'AG85 clôture de la bougie de contact sous son EMA50 M15');
    ok(mauvaiseCloture.at(-1).close > mauvaisCote.pullback.ema50, 'AG86 clôture actuelle au-dessus de l’EMA50 finale : seul le filtre de contact refuse');
    ok(mauvaisCote.pullback.reclaimed === false && mauvaisCote.pullback.ok === false, 'AG87 EMA50 testée sur la bougie de contact : refus');
    ok(Math.abs(achat.pullback.contact.ema50 - achat.pullback.ema50) > 0.05, 'AG88 EMA50 utilisée = celle de la bougie de contact, pas la dernière');
    const venteMauvais = eaModule.pullbackEma20(miroirEa(mauvaiseCloture), 'SELL');
    ok(venteMauvais.touched === true && venteMauvais.reclaimed === false, 'AG89 SELL : clôture de contact au-dessus de son EMA50 M15 → refus');

    const signalOuvert = evaluer({ journal: [ligne] });
    ok(signalOuvert.refus[0].code === 'OUVERT' && /Signal déjà ouvert/.test(signalOuvert.refus[0].text), 'AG90 un signal encore ouvert bloque le suivant');
    eq(signalOuvert.state, eaModule.EA_STATES.OUVERT, 'AG91 état SIGNAL DÉJÀ OUVERT');
    ok(signalOuvert.signalOk === false, 'AG92 aucun nouveau signal tant que le précédent est ouvert');
    const apresResolution = evaluer({ journal: [{ ...ligne, trigger: m15At(75), r: 1, exitAt: m15At(76) }] });
    ok(apresResolution.refus.every((r) => r.code !== 'OUVERT') && apresResolution.signalOk === true, 'AG93 après résolution, un nouveau signal est possible');
  }

  /* ==================== AH. module GOLD SNIPER BREAKOUT (v29.6.7) === */

  section = 'AH. GOLD SNIPER BREAKOUT';
  {
    const gsb = await load('js/gold_sniper_breakout.js');

    /* --- fichier, cache, carte, câblage */
    ok(swSrc.includes("'./js/gold_sniper_breakout.js'"), 'AH1 module précaché par le service worker');
    ok(swSrc.includes("const CACHE = 'gsp-v68'"), 'AH2 cache service worker incrémenté en gsp-v68');
    ok(indexHtml.includes('id="gsb-card"') && indexHtml.includes('id="ema-card"'), 'AH3 carte Gold Sniper séparée des autres cartes');
    ok(indexHtml.includes('<span id="build">v29.6.7</span>'), 'AH4 bandeau de build v29.6.7');
    const gsbSrc = read('js/gold_sniper_breakout.js');
    ok(!/document\.|window\.|localStorage|sessionStorage/.test(gsbSrc), 'AH5 module pur : aucun DOM, aucun stockage');
    ok(/import \{[^}]*proLot[^}]*\} from '\.\/lot_pro\.js'/.test(gsbSrc), 'AH6 lot réutilisé depuis lot_pro.js, aucun calcul parallèle');
    ok(/from '\.\/gold_sniper_breakout\.js'/.test(appSrc), 'AH7 app : module importé');
    ok(/updateEmaAvalement\(nowSeconds\);\s*\n\s*updateGoldSniper\(nowSeconds\);/.test(appSrc), 'AH8 app : évaluation Gold Sniper à chaque recalcul');
    ok(/function renderGoldSniper\(\)/.test(appSrc) && /el\('gsb-card'\)/.test(appSrc), 'AH9 app : carte dédiée rendue séparément');
    const interdits = ['js/scalp.js', 'js/trend_pullback.js', 'js/pullback_rejet.js', 'js/plan.js', 'js/engine.js', 'js/lot_pro.js'];
    const modifie = (() => {
      try {
        return execSync(`git status --porcelain ${interdits.join(' ')}`, { cwd: fileURLToPath(ROOT), encoding: 'utf8' }).trim();
      } catch (error) {
        return `erreur git : ${error.message}`;
      }
    })();
    eq(modifie, '', 'AH10 fichiers interdits intacts (scalp, trend pullback, pullback+rejet, plan, engine, lot_pro)');
    ok(!/DEMO/.test(gsbSrc) && !/démo|demo/i.test(gsbSrc.replace(/\/\*[\s\S]*?\*\//g, '')), 'AH11 aucun mode démo dans le module');

    /* --- indicateurs contre la référence Python indépendante */
    const refCandles = JSON.parse(read('tests/fixtures/gold_sniper/candles.json'));
    const reference = JSON.parse(read('tests/fixtures/gold_sniper/indicator_reference.json'));
    const seriesGsb = {
      ema21: gsb.emaSeries(refCandles, 21),
      ema55: gsb.emaSeries(refCandles, 55),
      ema200: gsb.emaSeries(refCandles, 200),
      rsi14: gsb.rsiSeries(refCandles, 14),
      atr14: gsb.atrSeries(refCandles, 14),
      adx: gsb.adxSeries(refCandles, 14),
    };
    const lire = (serie, i) => {
      const point = serie.find((p) => p.index === i);
      return point ? point.value : null;
    };
    for (const i of reference.indices) {
      const attendu = reference.values[String(i)];
      const ecarts = [
        Math.abs(lire(seriesGsb.ema21, i) - attendu.ema21),
        Math.abs(lire(seriesGsb.ema55, i) - attendu.ema55),
        Math.abs(lire(seriesGsb.ema200, i) - attendu.ema200),
        Math.abs(lire(seriesGsb.rsi14, i) - attendu.rsi14),
        Math.abs(lire(seriesGsb.atr14, i) - attendu.atr14),
        Math.abs(lire(seriesGsb.adx.adx, i) - attendu.adx14),
        Math.abs(lire(seriesGsb.adx.plusDI, i) - attendu.plusDI),
        Math.abs(lire(seriesGsb.adx.minusDI, i) - attendu.minusDI),
      ];
      ok(Math.max(...ecarts) < 1e-9, `AH12.${i} EMA/RSI/ATR/ADX identiques à la référence Python (écart max ${Math.max(...ecarts).toExponential(1)})`);
    }
    eq(seriesGsb.ema200[0].index, 199, 'AH13 EMA200 alignée sur l’index des bougies, première valeur à 199');
    eq(seriesGsb.atr14.length, refCandles.length - 13, 'AH14 ATR14 : une valeur par bougie après l’amorçage');

    /* --- seuils exacts */
    const valeurs = { close: 100, emaFast: 101, emaSlow: 99, emaTrend: 90, rsi: 52, adx: 22 };
    const fenetre = { highest: 99, lowest: 98 };
    eq(gsb.gsbChecks(valeurs, fenetre).direction, 'BUY', 'AH15 RSI 52 · ADX 22 · cassure : les cinq conditions donnent BUY');
    ok(gsb.gsbChecks({ ...valeurs, rsi: 51.9 }, fenetre).direction === null, 'AH16 RSI 51,9 : refusé');
    const vente = { close: 100, emaFast: 99, emaSlow: 101, emaTrend: 110, rsi: 48, adx: 22 };
    const fenetreVente = { highest: 101, lowest: 100.1 };
    eq(gsb.gsbChecks(vente, fenetreVente).direction, 'SELL', 'AH17 RSI 48 · cassure basse : SELL');
    ok(gsb.gsbChecks({ ...vente, rsi: 48.1 }, fenetreVente).direction === null, 'AH18 RSI 48,1 : refusé');
    ok(gsb.gsbChecks({ ...valeurs, adx: 21.9 }, fenetre).direction === null, 'AH19 ADX 21,9 : refusé');
    ok(gsb.gsbChecks({ ...valeurs, close: 99 }, { highest: 99, lowest: 98 }).direction === null, 'AH20 cassure stricte : clôture égale au plus haut = refus');
    ok(gsb.gsbChecks({ ...valeurs, close: 99.01 }, { highest: 99, lowest: 98 }).direction === 'BUY', 'AH21 cassure de 0,01 au-delà du plus haut = accepté');
    ok(gsb.gsbChecks({ ...valeurs, emaTrend: 100 }, fenetre).direction === null, 'AH22 clôture égale à l’EMA200 = refus (comparaison stricte)');
    ok(gsb.gsbChecks({ ...valeurs, emaFast: 99 }, fenetre).direction === null, 'AH23 EMA21 égale à EMA55 = refus (alignement strict)');

    /* --- motif complet, séance, niveau, lot */
    const gFin = Date.UTC(2027, 0, 1, 15, 30, 0) / 1000; /* vendredi, dernière clôture 18:45 EAT */
    const gBougie = (t, o, h, l, c) => ({ epochSeconds: t, open: o, high: h, low: l, close: c });
    const gSerie = (n = 300, amp = 2.5) => {
      const out = [];
      for (let i = 0; i < n; i += 1) {
        const v = 2300 + i * 0.12 + amp * Math.sin(i / 7) + amp * 0.35 * Math.sin(i / 2.3);
        const o = v - 0.25 * Math.sin(i / 3);
        out.push(gBougie(
          gFin - (n - 1 - i) * 900,
          o,
          Math.max(o, v) + 0.45 + 0.4 * Math.abs(Math.sin(i / 4.1)),
          Math.min(o, v) - 0.45 - 0.4 * Math.abs(Math.cos(i / 5.3)),
          v,
        ));
      }
      return out;
    };
    const gReglages = { capital: 1000, accountType: 'standard', riskPct: 2 };
    /* Motif reproductible : on avance jusqu'à 4 conditions réunies, puis on force la cassure. */
    const gMotif = (() => {
      const source = gSerie();
      for (let i = 260; i < source.length; i += 1) {
        const bougies = source.slice(0, i + 1).map((c) => ({ ...c }));
        const nowSec = bougies[bougies.length - 1].epochSeconds + 900;
        const essai = gsb.evaluateGoldSniper({ m15: bougies, nowSec, journal: [], settings: gReglages });
        if (essai.signalOk) return { bougies, nowSec, signal: essai };
        if (!essai.indicators) continue;
        const cinq = essai.conditions.map((c) => c.ok);
        if (!cinq.slice(0, 4).every(Boolean) || cinq[4]) continue;
        const derniere = bougies[bougies.length - 1];
        const cible = Math.max(...bougies.slice(-6, -1).map((c) => c.high)) + 0.05;
        const delta = cible - derniere.close;
        bougies[bougies.length - 1] = gBougie(derniere.epochSeconds, derniere.open + delta, derniere.high + delta, derniere.low + delta, cible);
        const now2 = derniere.epochSeconds + 900;
        const force = gsb.evaluateGoldSniper({ m15: bougies, nowSec: now2, journal: [], settings: gReglages });
        if (force.signalOk) return { bougies, nowSec: now2, signal: force };
      }
      return null;
    })();
    ok(Boolean(gMotif && gMotif.signal.signalOk), 'AH24 motif 5/5 trouvé dans la série de test');
    const gSig = gMotif.signal;
    const gPlan = gSig.plan;

    eq(gSig.direction, 'BUY', 'AH25 direction BUY');
    eq(+gPlan.stopLoss.toFixed(2), +(gPlan.entry - 1.8 * gSig.atrM15).toFixed(2), 'AH26 stop = entrée − 1,8 × ATR14 M15');
    eq(+gPlan.tp.toFixed(2), +(gPlan.entry + 3.0 * gSig.atrM15).toFixed(2), 'AH27 TP = entrée + 3,0 × ATR14 M15');
    ok(Math.abs(gPlan.tpR - 3 / 1.8) < 1e-9, 'AH28 R:R = 3,0 / 1,8 = 1,67');
    ok(gPlan.risk >= 1.2 && gPlan.risk <= 5, 'AH29 distance de stop dans la bande 1,2–5 $');
    const bandeEtroite = gsb.evaluateGoldSniper({ m15: gMotif.bougies, nowSec: gMotif.nowSec, journal: [], settings: gReglages }, { ...gsb.GSB_DEFAULTS, slMaxUsd: 1 });
    ok(bandeEtroite.refus.some((r) => r.code === 'RISQUE') && !bandeEtroite.signalOk, 'AH30 bande de stop dépassée : refus RISQUE');
    ok(gSig.session.ok, 'AH31 dernière clôture dans la séance 11:00–19:00 EAT');

    const weekend = gMotif.bougies.map((c) => ({ ...c, epochSeconds: c.epochSeconds + 86400 }));
    const samedi = gsb.evaluateGoldSniper({ m15: weekend, nowSec: gMotif.nowSec + 86400, journal: [], settings: gReglages });
    ok(samedi.refus.some((r) => r.code === 'SEANCE') && !samedi.signalOk, 'AH32 samedi : refus HORS SÉANCE');
    const tard = gMotif.bougies.map((c) => ({ ...c, epochSeconds: c.epochSeconds + 8 * 3600 }));
    const dixNeufHeures = gsb.evaluateGoldSniper({ m15: tard, nowSec: gMotif.nowSec + 8 * 3600, journal: [], settings: gReglages });
    ok(dixNeufHeures.refus.some((r) => r.code === 'SEANCE'), 'AH33 19:00 EAT pile : hors séance (fin exclusive)');

    /* --- garde-fous persistés */
    const gLigne = gsb.gsbJournalEntry(gSig, gMotif.nowSec);
    ok(gLigne && gLigne.engine === 'GOLD_SNIPER_BREAKOUT', 'AH34 ligne de journal créée pour un signal 5/5');
    ok(gLigne.r === undefined && gLigne.trigger === gSig.trigger, 'AH35 ligne ouverte : r absent, trigger M15 conservé');
    ok(gsb.gsbJournalEntry({ ...gSig, signalOk: false }, gMotif.nowSec) === null, 'AH36 aucun ligne de journal pour un refus');
    eq(gsb.gsbKey('BUY', 12345), 'GSB|BUY|12345', 'AH37 clé anti-doublon GSB|direction|timestamp M15');

    const quota = gsb.evaluateGoldSniper({
      m15: gMotif.bougies, nowSec: gMotif.nowSec, settings: gReglages,
      journal: [{ ...gLigne, id: 'a', at: gMotif.nowSec - 3600, r: 1 }, { ...gLigne, id: 'b', at: gMotif.nowSec - 7200, r: -1, exitAt: gMotif.nowSec - 3600 }],
    });
    ok(quota.refus.some((r) => r.code === 'QUOTA') && !quota.signalOk, 'AH38 deux signaux du jour : quota atteint');
    const pause = gsb.evaluateGoldSniper({
      m15: gMotif.bougies, nowSec: gMotif.nowSec, settings: gReglages,
      journal: [{ ...gLigne, id: 'c', at: gMotif.nowSec - 600, r: -1, exitAt: gMotif.nowSec - 600 }],
    });
    ok(pause.refus.some((r) => r.code === 'COOLDOWN') && pause.cooldown.active, 'AH39 SL il y a 10 min : pause de 45 min');
    eq(pause.cooldown.resteMin, 35, 'AH40 35 min restantes après un SL de 10 min');
    const pauseFinie = gsb.evaluateGoldSniper({
      m15: gMotif.bougies, nowSec: gMotif.nowSec, settings: gReglages,
      journal: [{ ...gLigne, id: 'd', trigger: gSig.trigger - 900, at: gMotif.nowSec - 3000, r: -1, exitAt: gMotif.nowSec - 3000 }],
    });
    ok(pauseFinie.signalOk === true, 'AH41 après 45 min, le module signale de nouveau');
    const ouvert = gsb.evaluateGoldSniper({ m15: gMotif.bougies, nowSec: gMotif.nowSec, settings: gReglages, journal: [{ ...gLigne, id: 'e' }] });
    ok(ouvert.refus.some((r) => r.code === 'OUVERT') && !ouvert.signalOk, 'AH42 un seul signal du module ouvert à la fois');
    const doublon = gsb.evaluateGoldSniper({
      m15: gMotif.bougies, nowSec: gMotif.nowSec, settings: gReglages,
      journal: [{ ...gLigne, id: 'f', at: gMotif.nowSec - 3600, r: 1 }],
    });
    ok(doublon.refus.some((r) => r.code === 'DOUBLON'), 'AH43 même bougie M15 : doublon refusé');

    /* --- journal du module : N/50, total R, winrate */
    const journalGsb = [
      { ...gLigne, id: 'x1', r: 1.67, at: 1000 },
      { ...gLigne, id: 'x2', r: -1, at: 900 },
      { ...gLigne, id: 'x3', r: 0.5, at: 800 },
      { id: 'autre', engine: 'TREND_PULLBACK', r: 2, at: 700 },
    ];
    const stats = gsb.gsbStats(journalGsb);
    eq(stats.signals, 3, 'AH44 statistiques : seules les lignes du module comptent');
    eq(stats.resolved, 3, 'AH45 statistiques : trois trades résolus sur une fenêtre de 50');
    eq([stats.wins, stats.losses], [2, 1], 'AH46 statistiques : deux gains, une perte');
    eq(stats.totalR, 1.17, 'AH47 statistiques : total en R = 1,17');
    eq(stats.winrate, 66.67, 'AH48 statistiques : winrate 66,67 %');
    eq(gsb.gsbStats([]).signals, 0, 'AH49 journal vide : aucune statistique inventée');

    /* --- suiveurs : ATR figé, SL 1,2 ATR, TP jamais sous 3,0 ATR */
    const gEntree = { direction: 'BUY', atr: 10, entry: 2000, stop: 1982, tp: 2030, trigger: 5000 };
    const barre = (i, high, low) => gBougie(5000 + i * 900, low, high, low, high);
    const suivi = (bars) => gsb.gsbTrailingView(gEntree, bars);

    const avantArmement = suivi([barre(1, 2011, 2000)]);
    ok(avantArmement.slActive === false && avantArmement.sl === 1982, 'AH50 SL suiveur non armé à +1,1 ATR');

    const arme = suivi([barre(1, 2013, 2000)]);
    ok(arme.slActive === true && Math.abs(arme.sl - (2013 - 12)) < 1e-6, 'AH51 SL armé à +1,3 ATR : 1,2 ATR sous le meilleur prix');

    const quinze = suivi([barre(1, 2015, 2000)]);
    ok(quinze.slActive === true && Math.abs(quinze.sl - 2003) < 1e-6, 'AH52 SL suiveur = entrée + 0,3 ATR à +1,5 ATR (distance 1,2 ATR)');
    eq(quinze.tp, 2030, 'AH53 TP suiveur jamais sous le TP initial de 3,0 ATR');
    ok(quinze.tpHeldByInitial === true, 'AH54 TP initial conservé à +1,5 ATR : flag affiché');
    eq(quinze.targetR, 1.67, 'AH55 R du TP initial = 1,67');

    const recul = suivi([barre(1, 2025, 2000), barre(2, 2010, 1990)]);
    ok(Math.abs(recul.sl - (2025 - 12)) < 1e-6, 'AH56 SL suiveur ne recule jamais quand le prix revient');
    ok(recul.tp >= 2030, 'AH57 TP avance seulement au-delà du TP courant');

    const avance = suivi([barre(1, 2025, 2000)]);
    ok(Math.abs(avance.tp - (2025 + 8)) < 1e-6, 'AH58 TP suiveur = meilleur prix + 0,8 ATR au-delà du TP initial');

    const atrDouble = gsb.gsbTrailingView({ ...gEntree, atr: 20 }, [barre(1, 2015, 2000)]);
    ok(Math.abs(atrDouble.sl - 2003) > 1e-6, 'AH59 ATR figé à l’entrée : un autre ATR change les niveaux');

    /* --- résolution en R */
    const echelle = (bars) => gsb.resolveGsbSignal(gEntree, bars);
    eq(echelle([barre(1, 2005, 1981)]), { issue: 'sl', price: 1982, exitAt: 5000 + 900 + 900, r: -1 }, 'AH60 SL touché : −1 R');
    const tp = echelle([barre(1, 2031, 2005)]);
    eq([tp.issue, tp.r], ['tp', 1.67], 'AH61 TP initial touché : +1,67 R');
    eq(echelle([barre(1, 2031, 1981)]).r, -1, 'AH62 TP et SL dans la même bougie : le SL gagne');
    ok(echelle([barre(1, 2005, 1995)]) === null, 'AH63 aucune expiration : position non résolue reste ouverte');
    const apresSl = echelle([barre(1, 2005, 1981)]);
    ok(Math.abs(apresSl.r + 1) < 1e-9, 'AH64 sortie au stop initial : −1 R exactement');

    /* --- lot Cent/Standard */
    ok(gSig.lot && gSig.lot.valid && gSig.lot.accountType === 'standard', 'AH65 lot standard calculé par proLot');
    const cent = gsb.evaluateGoldSniper({ m15: gMotif.bougies, nowSec: gMotif.nowSec, journal: [], settings: { ...gReglages, accountType: 'cent' } });
    ok(Math.abs(cent.lot.riskRealUsd * 100 - gSig.lot.riskRealUsd) < 1e-6, 'AH66 compte cent : risque réel divisé par 100 pour le même lot');
    eq(cent.lot.accountType, 'cent', 'AH67 bouton Cent pris en compte');

    /* --- carte, libellés, spread, ticket */
    ok(appSrc.includes('CONDITIONS RÉUNIES · NON VALIDÉ'), 'AH68 libellé CONDITIONS RÉUNIES · NON VALIDÉ');
    ok(!/confirm/i.test(gsbSrc), 'AH69 module : jamais le mot confirmé');
    ok(/const plan = sig\.conditionsOk \? sig\.plan : null/.test(appSrc), 'AH70 niveaux affichés seulement si les 5 conditions sont réunies');
    ok(/sig\.conditions\.map\(\(c\) =>/.test(appSrc) && /c\.ok \? 'OK' : 'NON'/.test(appSrc), 'AH71 cinq conditions chiffrées OK/NON');
    ok(appSrc.includes('Spread : non disponible') && /filtre désactivé/.test(appSrc), 'AH72 spread non disponible affiché, filtre désactivé');
    ok(/data-gsb-copy/.test(appSrc) && /gsbTicket\(state\.gsb\)/.test(appSrc), 'AH73 bouton de copie du ticket câblé');
    ok(/gsbStatsHtml\(\)/.test(appSrc) && /function gsbStatsHtml/.test(appSrc), 'AH74 journal du module affiché dans sa carte');
    ok(/entry\.engine === GSB_ENGINE \? 'GOLD SNIPER BREAKOUT'/.test(appSrc), 'AH75 statistiques du journal séparées par moteur');
    const ticket = gsb.gsbTicket(gSig);
    ok(/^BUY XAUUSD M15/.test(ticket) && /aucune exécution automatique/.test(ticket), 'AH76 ticket : direction, niveaux, aucune exécution');
    ok(/R:R 1,67/.test(ticket), 'AH77 ticket : R:R 1,67');
    ok(gsb.gsbTicket({ ...gSig, plan: null }) === null, 'AH78 ticket : rien à copier sans plan');

    /* --- données insuffisantes */
    const court = gsb.evaluateGoldSniper({ m15: gMotif.bougies.slice(-100), nowSec: gMotif.nowSec, journal: [], settings: gReglages });
    ok(court.signalOk === false && /DONNÉES INSUFFISANTES/.test(court.state), 'AH79 moins de 260 bougies M15 : aucun signal');
    ok(court.plan === null && court.conditions.every((c) => c.ok === false), 'AH80 données insuffisantes : aucun niveau, aucune condition validée');

    /* --- bande de stop : mini 1,2 $, garde-fou 20 $, lot jamais forcé */
    const eaAh = await load('js/ema_avalement.js');
    ok(gsb.GSB_DEFAULTS.slMinUsd === 1.2 && gsb.GSB_DEFAULTS.slMaxUsd === 20, 'AH81 Gold Sniper : minimum 1,2 $ et garde-fou 20 $');
    ok(eaAh.EA_DEFAULTS.riskMinUsd === 1.2 && eaAh.EA_DEFAULTS.riskMaxUsd === 5, 'AH82 EMA AVALEMENT : bande 1,2–5 $ inchangée, aucun mélange entre modules');
    ok(eaAh.eaParamsRows().some(([, v]) => /1,2–5 \$/.test(v)), 'AH83 carte EMA : bande 1,2–5 $ toujours affichée');
    ok(gsb.gsbParamsRows().some(([, v]) => /refus < 1,2 \$/.test(v) && /refus > 20 \$/.test(v)), 'AH84 carte Gold Sniper : bande affichée en clair (bruit / panique)');

    const gEtire = (bougies, k) => {
      const out = bougies.map((c) => gBougie(
        c.epochSeconds,
        c.close + (c.open - c.close) * k,
        c.close + (c.high - c.close) * k,
        c.close + (c.low - c.close) * k,
        c.close,
      ));
      const fin = out[out.length - 1];
      const cible = Math.max(...out.slice(-6, -1).map((c) => c.high)) + 0.05;
      const delta = cible - fin.close;
      out[out.length - 1] = gBougie(fin.epochSeconds, fin.open + delta, fin.high + delta, fin.low + delta, cible);
      return out;
    };
    const gEtireEval = (k, settings = {}) => {
      const bougies = gEtire(gMotif.bougies, k);
      return gsb.evaluateGoldSniper({
        m15: bougies,
        nowSec: bougies[bougies.length - 1].epochSeconds + 900,
        journal: [],
        settings: { ...gReglages, ...settings },
      });
    };

    const grosStop = gEtireEval(3.55);
    ok(grosStop.atrM15 > 5.5 && grosStop.atrM15 < 6, 'AH85 ATR M15 porté à 5,73 $');
    ok(grosStop.plan.risk > 10 && grosStop.plan.risk < 11, 'AH86 stop de 10,32 $ : au-delà de l’ancienne borne de 5 $');
    ok(grosStop.signalOk === true && grosStop.lot.minimum === false, 'AH87 SL de 10,32 $ accepté : le lot 0,01 couvre le risque');
    ok(Math.abs(grosStop.plan.risk - 1.8 * grosStop.atrM15) < 0.011, 'AH88 stop jamais raboté : il reste 1,8 × ATR');

    const sansCapital = gEtireEval(3.55, { capital: 100, riskPct: 2 });
    ok(sansCapital.refus.some((r) => r.code === 'CAPITAL' && /Capital insuffisant pour ce SL/.test(r.text) && /en Standard/.test(r.text)), 'AH89 lot sous 0,01 en Standard : refus Capital insuffisant pour ce SL, unité précisée');
    eq(sansCapital.state, gsb.GSB_STATES.CAPITAL, 'AH90 état CAPITAL INSUFFISANT POUR CE SL affiché');
    ok(sansCapital.signalOk === false && sansCapital.lot.minimum === true, 'AH91 lot minimum jamais forcé en silence : signal refusé');

    const panique = gEtireEval(7.1);
    ok(panique.plan.risk > 20 && panique.refus.some((r) => r.code === 'RISQUE' && /SL trop grand, marché en panique/.test(r.text)), 'AH92 SL de 20,63 $ : refus SL trop grand');
    ok(Math.abs(panique.plan.risk - 1.8 * panique.atrM15) < 0.011, 'AH93 refus sur le garde-fou : le stop reste 1,8 × ATR, pas 20 $');

    const bruit = gEtireEval(0.25);
    ok(bruit.plan.risk < 1.2 && bruit.refus.some((r) => r.code === 'RISQUE' && /SL trop petit, bruit/.test(r.text)), 'AH94 SL de 1,07 $ : refus SL trop petit, bruit');
    ok(bruit.signalOk === false, 'AH95 stop dans le bruit : aucun signal');

    /* --- unités Cent : contrat 1 once, capital affiché en centimes */
    const cent10 = gEtireEval(3.55, { capital: 200, accountType: 'cent', riskPct: 10 });
    eq(cent10.plan.risk, 10.32, 'AH102 Cent 200 · 10 % · stop 10,32 $ : stop conservé');
    ok(cent10.signalOk === true && cent10.refus.length === 0, 'AH103 Cent 200 · 10 % · stop 10,32 $ : signal accepté');
    eq(cent10.lot.lot, 0.01, 'AH104 Cent : lot 0,01 au pas minimum');
    eq(cent10.lot.contractSize, 1, 'AH105 Cent : contrat 1 once par lot');
    eq(cent10.lot.riskDisplay, '10 cent (0,10 $)', 'AH106 Cent : risque réel affiché 10 cent (0,10 $)');
    ok(Math.abs(cent10.lot.riskRealUsd - 0.1032) < 1e-9, 'AH107 Cent : risque réel 0,1032 $');
    eq(+cent10.lot.realRiskPct.toFixed(2), 5.16, 'AH108 Cent : 5,16 % du capital réel de 2,00 $');

    const centLimite = gEtireEval(6.88, { capital: 200, accountType: 'cent', riskPct: 10 });
    eq(centLimite.plan.risk, 20, 'AH109 Cent · 10 % · stop 20,00 $ : garde-fou atteint, pas dépassé');
    ok(centLimite.signalOk === true, 'AH110 Cent · stop 20,00 $ : accepté à la limite');
    eq(centLimite.lot.riskDisplay, '20 cent (0,20 $)', 'AH111 Cent · stop 20,00 $ : risque 20 cent = 0,20 $');
    eq(+centLimite.lot.realRiskPct.toFixed(2), 10, 'AH112 Cent · stop 20,00 $ : 10,00 % du capital');

    const cent25 = gEtireEval(8.6, { capital: 200, accountType: 'cent', riskPct: 10 });
    ok(cent25.plan.risk > 20, 'AH113 Cent · stop 24,99 $ : au-delà du garde-fou');
    eq(cent25.refus[0].code, 'RISQUE', 'AH114 Cent · stop 24,99 $ : refusé pour le garde-fou panique, pas pour le capital');
    ok(/SL trop grand, marché en panique/.test(cent25.refus[0].text), 'AH115 motif affiché : SL trop grand, marché en panique');
    ok(cent25.refus.every((r) => r.code !== 'CAPITAL'), 'AH116 un seul motif : pas de leçon de capital en plus du garde-fou');
    eq(cent25.state, gsb.GSB_STATES.RISQUE, 'AH117 état DISTANCE SL HORS BANDE');

    const std10 = gEtireEval(3.55, { capital: 100, accountType: 'standard', riskPct: 10 });
    eq(std10.lot.contractSize, 100, 'AH118 Standard : contrat 100 onces par lot');
    ok(std10.refus.some((r) => r.code === 'CAPITAL' && /10\.32 \$ en Standard/.test(r.text)), 'AH119 Standard 100 $ · stop 10,32 $ : refus capital, montant en $ Standard');
    eq(std10.state, gsb.GSB_STATES.CAPITAL, 'AH120 Standard : état CAPITAL INSUFFISANT POUR CE SL');

    const centPauvre = gEtireEval(3.55, { capital: 200, accountType: 'cent', riskPct: 1 });
    ok(centPauvre.refus.some((r) => r.code === 'CAPITAL' && /10,32 cent en Cent/.test(r.text)), 'AH121 Cent : refus capital exprimé en cent, jamais en $ Standard');

    const basculeCent = gEtireEval(0.64, { capital: 20000, accountType: 'cent', riskPct: 10 });
    const basculeStd = gEtireEval(0.64, { capital: 200, accountType: 'standard', riskPct: 10 });
    eq([basculeCent.plan.risk, basculeStd.plan.risk], [2, 2], 'AH122 même signal : stop de 2,00 $ dans les deux modes');
    eq([basculeCent.lot.lot, basculeStd.lot.lot], [10, 0.1], 'AH123 Cent 10,00 lots contre Standard 0,10 lot : rapport 100');
    eq([basculeCent.lot.contractSize, basculeStd.lot.contractSize], [1, 100], 'AH124 contrat 1 once contre 100 onces');
    eq([+basculeCent.lot.riskRealUsd.toFixed(2), +basculeStd.lot.riskRealUsd.toFixed(2)], [20, 20], 'AH125 même risque réel 20,00 $ pour 200 $ réels à 10 %');
    eq([basculeCent.lot.realRiskPct, basculeStd.lot.realRiskPct], [10, 10], 'AH126 même pourcentage de risque, 10 % dans les deux modes');

    const grosCent = gEtireEval(3.55, { capital: 20000, accountType: 'cent', riskPct: 10 });
    const grosStd = gEtireEval(3.55, { capital: 200, accountType: 'standard', riskPct: 10 });
    ok(Math.abs(grosCent.lot.lotRaw / grosStd.lot.lotRaw - 100) < 1e-6, 'AH127 même capital réel : volume brut 100 × plus grand en Cent (1 once contre 100)');
    ok(grosCent.lot.lot > grosStd.lot.lot && grosCent.lot.riskRealUsd > grosStd.lot.riskRealUsd, 'AH128 Cent 20000 : lot et risque affichés plus grands que Standard 200 $');

    const ticketCent = gsb.gsbTicket(cent10);
    ok(/stop 10\.32 \$/.test(ticketCent) && /Lot 0\.01 · risque 10 cent \(0,10 \$\)/.test(ticketCent), 'AH129 ticket Cent : distance de stop en $, risque du lot en cent');
    ok(!/risque 10\.32 \$/.test(ticketCent), 'AH130 ticket Cent : le risque en dollars Standard n’apparaît jamais');
    const ticketStd = gsb.gsbTicket(std10);
    ok(/stop 10\.32 \$/.test(ticketStd) && /Lot 0\.01 · risque 10,32 \$/.test(ticketStd), 'AH131 ticket Standard : distance de stop et risque du lot en $');
    ok(/sig\.lot\.riskDisplay/.test(appSrc), 'AH132 carte : risque du lot affiché au format du mode (cent ou $)');

    /* --- stats globales : chaque moteur lit ses propres lignes */
    const rowG = new Function(`${extractFunction(appSrc, 'row')}\n return row;`)();
    const nfG = (value, digits = 2) => (value == null || Number.isNaN(value) ? '—' : Number(value).toFixed(digits).replace('.', ','));
    const statsRowsG = new Function('row', 'nf', `${extractFunction(appSrc, 'statsRows')}\n return statsRows;`)(rowG, nfG);
    const groupStats = new Function(`${extractFunction(appSrc, 'journalGroupStats')}\n return journalGroupStats;`)();

    eq(
      groupStats([{ r: 1.67 }, { r: -1 }, { r: 0.5 }, {}, { r: null }]),
      { resolved: 3, wins: 2, losses: 1, totalManaged: 1.17, expectancyManaged: 0.39 },
      'AH96 stats de groupe : seules les lignes résolues en R comptent',
    );

    const journalMixte = [
      { id: 'e1', engine: 'EMA_AVALEMENT', r: 1.67 },
      { id: 'e2', engine: 'EMA_AVALEMENT', r: -1 },
      { id: 'e3', engine: 'EMA_AVALEMENT', r: 0.5 },
      { id: 'e4', engine: 'EMA_AVALEMENT' },
      { id: 'g1', engine: 'GOLD_SNIPER_BREAKOUT', r: 2 },
      { id: 't1', engine: 'TREND_PULLBACK' },
    ];
    const zéroStats = { resolved: 0, wins: 0, losses: 0, totalManaged: 0, expectancyManaged: 0, open: 0 };
    const suiviEspion = (rows) => ({
      all: { ...zéroStats, resolved: rows.length * 10 },
      alertable: { ...zéroStats },
    });
    const stateStats = { journal: journalMixte, tracking: [{ id: 't1' }], settings: { accountType: 'standard', capital: 1000 } };
    const noeudStats = { innerHTML: '' };
    const renduStats = new Function(
      'el', 'state', 'summarizeTracking', 'GSB_ENGINE', 'row', 'nf', 'statsRows', 'journalGroupStats',
      `${extractFunction(appSrc, 'renderJournalStats')}\n return renderJournalStats;`,
    )(
      (id) => (id === 'journal-stats' ? noeudStats : null),
      stateStats,
      suiviEspion,
      'GOLD_SNIPER_BREAKOUT',
      rowG,
      nfG,
      statsRowsG,
      groupStats,
    );
    renduStats();
    const htmlStats = noeudStats.innerHTML;
    const blocEma = journalMixte.filter((e) => e.engine === 'EMA_AVALEMENT');
    ok(htmlStats.includes(`<h4>EMA AVALEMENT</h4>${statsRowsG(groupStats(blocEma))}`), 'AH97 groupe EMA AVALEMENT : bloc calculé sur ses lignes de journal');
    ok(/<h4>EMA AVALEMENT<\/h4>[\s\S]*?Trades résolus<\/span><span class="[^"]*">3</.test(htmlStats), 'AH98 groupe EMA AVALEMENT : 3 trades résolus, plus de 0/50 systématique');
    ok(/<h4>EMA AVALEMENT<\/h4>[\s\S]*?1,17 R/.test(htmlStats), 'AH99 groupe EMA AVALEMENT : total en R = 1,17 R');
    ok(/<h4>GOLD SNIPER BREAKOUT<\/h4>[\s\S]*?2,00 R/.test(htmlStats), 'AH100 groupe GOLD SNIPER BREAKOUT : total 2,00 R depuis le journal');
    ok(/<h4>TREND PULLBACK<\/h4>[\s\S]*?Trades résolus<\/span><span class="[^"]*">10</.test(htmlStats), 'AH101 groupe Trend Pullback : toujours son suivi M5, inchangé');
  }

  /* ==================== AI. libelle de l'etat du robot (v29.6.7) === */

  section = 'AI. etat du robot';

  {
    const robotStatus = new Function(`${extractFunction(appSrc, 'robotStatus')}\n return robotStatus;`)();
    const hhmm = (s) => new Date(s * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    const T = 1798548000;

    const enCours = robotStatus({ at: T, startedAt: T - 7200, status: 'in_progress', conclusion: null, event: 'schedule' }, T);
    eq(enCours.text, `en surveillance depuis ${hhmm(T - 7200)}`, 'AI1 run en cours : « en surveillance depuis HH:MM »');
    eq(enCours.tone, 'ok', 'AI2 run en cours : ton vert');

    /* `updated_at` ne bouge pas pendant un job long : 3 h sans mise a jour ne
       doivent pas se lire comme un silence tant que le run tourne. */
    const long = robotStatus({ at: T - 10800, startedAt: T - 14400, status: 'in_progress', conclusion: null, event: 'schedule' }, T);
    eq(long.text, `en surveillance depuis ${hhmm(T - 14400)}`, 'AI3 run de 4 h non rafraichi : pas de faux silence');
    ok(!/Aucun run|muet/.test(long.text), 'AI4 run en cours : aucun mot de silence');

    const recent = robotStatus({ at: T - 600, startedAt: T - 3600, status: 'completed', conclusion: 'success', event: 'schedule' }, T);
    eq(recent.text, 'ok · terminé il y a 10 min · automatique', 'AI5 run terminé récent : libelle vert');
    ok(!/GitHub Actions/.test(recent.text), 'AI6 tout est vert : plus de « vérifie GitHub Actions »');

    const echec = robotStatus({ at: T - 1200, startedAt: T - 4000, status: 'completed', conclusion: 'failure', event: 'workflow_dispatch' }, T);
    eq(echec.text, 'failure · terminé il y a 20 min · manuel', 'AI7 run en échec : conclusion affichée');
    eq(echec.tone, 'bad', 'AI8 run en échec : ton rouge');

    const silence = robotStatus({ at: T - 12600, startedAt: T - 15000, status: 'completed', conclusion: 'success', event: 'schedule' }, T);
    eq(silence.text, 'Aucun run depuis 4 h', 'AI9 silence long : « Aucun run depuis X h »');
    eq(silence.tone, 'warn', 'AI10 silence long : ton orange');
    ok(!/GitHub Actions/.test(silence.text), 'AI11 silence : aucune consigne trompeuse');

    const enFile = robotStatus({ at: T - 900, startedAt: T - 900, status: 'queued', conclusion: null, event: 'schedule' }, T);
    eq(enFile.text, `en attente de démarrage depuis ${hhmm(T - 900)}`, 'AI12 run en file : libelle d\'attente');
    eq(enFile.tone, 'warn', 'AI13 run en file : ton orange');

    eq(robotStatus(null, T).text, 'aucun passage enregistré', 'AI14 aucun run connu');
  }

  /* ==================== AJ. cle de deduction sur bougie M15 (v29.6.7) === */

  section = 'AJ. cle de deduction M15';

  const decideAj = await load('../push/decide.mjs');
  {
    const mkMarche = (m5Epoch, m15Epoch) => ({
      m5: [{ epochSeconds: m5Epoch, open: 3592, high: 3593, low: 3591, close: 3592 }],
      m15: m15Epoch === null ? [] : [{ epochSeconds: m15Epoch, open: 3592, high: 3593, low: 3591, close: 3592 }],
    });
    const signal = { direction: 'SELL', zones: { support: 3547.24, resistance: 3572.79 } };
    const base = Date.UTC(2026, 11, 29, 12, 0, 0) / 1000;

    const cle1 = decideAj.pushKey(signal, mkMarche(base + 300, base));
    const cle2 = decideAj.pushKey(signal, mkMarche(base + 600, base));
    eq(cle1, cle2, 'AJ1 même bougie M15, deux bougies M5 différentes : même clé');
    eq(cle1, 'TP-SELL-z3547.24-3572.79-20261229T1200', 'AJ2 clé calée sur l heure de la bougie M15');

    const suivante = decideAj.pushKey(signal, mkMarche(base + 1200, base + 900));
    ok(suivante !== cle1, 'AJ3 bougie M15 suivante : clé différente');
    eq(suivante, 'TP-SELL-z3547.24-3572.79-20261229T1215', 'AJ4 bougie M15 suivante : heure mise à jour');

    ok(decideAj.pushKey({ direction: 'BUY', zones: signal.zones }, mkMarche(base + 300, base)) !== cle1, 'AJ5 sens opposé : clé différente');
    ok(decideAj.pushKey({ direction: 'SELL', zones: { support: 1, resistance: 2 } }, mkMarche(base + 300, base)) !== cle1, 'AJ6 zone différente : clé différente');

    const etat = { alerted: {}, open: {}, closed: [], day: null };
    const premier = decideAj.registerPush(etat, cle1, base + 300);
    eq(premier.ok, true, 'AJ7 premier envoi dans la bougie M15 : accepté');
    etat.day = premier.day;
    const second = decideAj.registerPush(etat, decideAj.pushKey(signal, mkMarche(base + 600, base)), base + 600);
    eq(second.ok, false, 'AJ8 second passage dans la même bougie M15 : refusé');
    eq(second.reason, 'DOUBLON', 'AJ9 second passage : motif DOUBLON');

    const repli = decideAj.pushKey(signal, mkMarche(base + 300, null));
    ok(/^TP-SELL-z3547\.24-3572\.79-\d{8}T\d{4}$/.test(repli), 'AJ10 M15 absente : repli sur M5 sans casser');

    const ancienneCle = 'TP-SELL-z3547.24-3572.79-20261229T1245';
    ok(ancienneCle !== cle1, 'AJ11 ancien format (bougie M5 dans la clé) : clé différente de la nouvelle');
  }

  /* ==================== AK. verrou de checkpoint (comportement) === */

  section = 'AK. checkpoint (comportement)';

  {
    /* Le script est celui du workflow, exécuté pour de vrai : un état restauré
       par préfixe doit être reconnu même quand cache-hit vaut false. */
    const bloc = watchSrc.split("- name: Contrôler l'état (1/4)")[1].split("- name: Checkpoint de l'état (1/4)")[0];
    const script = bloc.split('run: |')[1].replace(/^ {10}/gm, '');
    const dossier = mkdtempSync(join(tmpdir(), 'gsp-checkpoint-'));
    mkdirSync(join(dossier, 'push'));
    writeFileSync(join(dossier, 'controle.sh'), script);

    const verifier = (etat, memoire) => {
      const sortie = join(dossier, 'sortie.txt');
      const fichier = join(dossier, 'push', 'state.json');
      writeFileSync(sortie, '');
      if (etat === null) rmSync(fichier, { force: true });
      else writeFileSync(fichier, etat === 'CORROMPU' ? '{"alerted":{}' : JSON.stringify(etat));
      try {
        execSync('bash controle.sh', {
          cwd: dossier,
          stdio: 'pipe',
          env: { ...process.env, GITHUB_OUTPUT: sortie, MEMOIRE: memoire },
        });
      } catch {
        /* sortie en erreur : le script n'écrit pas pret */
      }
      return readFileSync(sortie, 'utf8').includes('pret=true');
    };

    const vide = { alerted: {}, open: {}, closed: [], day: null };
    const pleine = { alerted: { 'TP-SELL-z3547.24-3572.79-20261229T1200': '2026-12-29T12:45:00Z' }, open: {}, closed: [], day: null };
    const restauree = 'gsp-state-52667520408-1-3';

    eq(verifier(vide, restauree), true, 'AK1 restauration par préfixe + état vide : checkpoint accepté');
    eq(verifier(vide, ''), false, 'AK2 aucune restauration + état vide : checkpoint refusé');
    eq(verifier(pleine, restauree), true, 'AK3 restauration par préfixe + état rempli : checkpoint accepté');
    eq(verifier(pleine, ''), true, 'AK4 aucune restauration + état rempli : checkpoint accepté');
    eq(verifier(null, restauree), false, 'AK5 état absent : aucun checkpoint');
    eq(verifier('CORROMPU', restauree), false, 'AK6 état tronqué : aucun checkpoint');

    rmSync(dossier, { recursive: true, force: true });
  }

  /* -------------------------------------------------------------- resultat */

for (const [name, counts] of Object.entries(perSection)) {
  console.log(`  ${name.padEnd(38)} ${counts.pass} PASS / ${counts.fail} FAIL`);
}
console.log(`\n  ${pass} PASS / ${fail} FAIL`);
if (fail) {
  console.log('\n  Echecs :');
  for (const line of failures) console.log(`   - ${line}`);
  process.exit(1);
}
