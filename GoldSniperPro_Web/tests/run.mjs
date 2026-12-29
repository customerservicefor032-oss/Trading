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
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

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
ok(appSrc.includes("' · note et niveaux : moteur M5'"), 'origine des niveaux affichee');
ok(appSrc.indexOf('state.lastAlertAt = {') > appSrc.indexOf('if (!eligible) {'), 'delai consomme seulement si l alerte part');
ok(appSrc.includes('Dernier signal non envoyé'), 'motif du signal non envoye affiche');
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

ok(swSrc.includes("const CACHE = 'gsp-v63';"), 'cache gsp-v63');
ok(swSrc.includes("'./js/ui.js'"), 'ui.js dans les assets du SW');
ok(swSrc.includes("'./tests/'") === false, 'les tests ne sont pas precaches');
ok(indexHtml.includes('id="freshness"'), 'index: emplacement de l\'age');
ok(indexHtml.includes('id="storage-state"'), 'index: ligne stockage');
ok(indexHtml.includes('inputmode="decimal"'), 'index: inputmode decimal');
ok(indexHtml.includes('inputmode="numeric"'), 'index: inputmode numeric');
ok(!/id="capital"[^>]*type="number"/.test(indexHtml), 'capital n\'est plus type=number');
ok(!/id="slippage"[^>]*type="number"/.test(indexHtml), 'slippage n\'est plus type=number');
ok(indexHtml.includes('js/app.js?v=29.6.2'), 'app.js versionne v29.6.2');
    ok(indexHtml.includes('<span id="build">v29.6.2</span>'), 'bandeau de build v29.6.2');
ok(stylesCss.includes('font-size: 16px'), 'champs a 16 px');
ok(/min-height: 44px/.test(stylesCss), 'cibles tactiles 44 px');
ok(stylesCss.includes('.live[hidden]'), 'badge LIVE masquable');
ok(stylesCss.includes('.switch input[type="text"]'), 'champs numeriques non ecrases');
ok(stylesCss.includes('.freshness.closed'), 'age neutre quand le marche est ferme');
ok(appSrc.includes("if (status === 'CONNECTED') state.connAt = Date.now();"), 'horodatage de connexion');
ok(appSrc.includes('setInterval(tickFreshness, 1000)'), 'horloge 1 s');
ok(appSrc.includes('requestPersist()') && appSrc.includes('renderStorageState()'), 'stockage protege');
ok(/isMarketClosed, manageSignal/.test(appSrc), 'isMarketClosed importe depuis stats.js');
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
ok(appSrc.includes("['ENTRÉE RISQUÉE', 'warn']"), 'badge entree risquee');
ok(appSrc.includes("['NE PAS ENTRER', 'bad']"), 'badge ne pas entrer');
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
  modeKey: 'M5_SCALPING',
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
    eq(appSrc.split('${scalpStateCard()}${prCard()}').length - 1, 4, 'N6 seules les cartes SCALP et PULLBACK + REJET sont rendues, signal ecarte compris');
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

  /* ----------------------------------------- regime RANGE du scalp (Q) */

  section = 'Q. regime range';
  {
    const { RANGE_STATES, evaluateRangeRejet, m15Range } = await load('js/range_rejet.js');

    const zig = (pivots, leg, stepSeconds, start = 1700000000) => {
      const out = [];
      let epoch = start;
      for (let i = 0; i < pivots.length - 1; i++) {
        for (let j = 0; j < leg; j++) {
          const close = pivots[i] + ((pivots[i + 1] - pivots[i]) * j) / leg;
          out.push({ epochSeconds: epoch, open: close, high: close + 0.05, low: close - 0.05, close });
          epoch += stepSeconds;
        }
      }
      return out;
    };

    const m15Large = zig([105, 100, 110, 100, 110, 100.5], 8, 900);
    const m15Etroit = zig([101, 100, 102.5, 100, 102.5, 100.5], 8, 900);
    const flatM5 = (last) => Array.from({ length: 60 }, (_, i) => ({ epochSeconds: i, open: 105, high: 105.2, low: 104.8, close: 105 })).concat([last]);

    const box = m15Range(m15Large, 2);
    ok(Math.abs(box.support - 100) < 0.2 && Math.abs(box.resistance - 110) < 0.2, 'Q1 support et resistance M15');
    ok(Math.abs(box.mid - 105) < 0.2, 'Q2 milieu du range');

    const tendance = evaluateRangeRejet({ m5: flatM5({ epochSeconds: 99, open: 105, high: 105.2, low: 104.8, close: 105 }), m15: m15Large, adxM15: 24 });
    eq(tendance.state, RANGE_STATES.TENDANCE, 'Q3 ADX M15 >= 20 : regime tendance');

    const etroit = evaluateRangeRejet({ m5: flatM5({ epochSeconds: 99, open: 101, high: 101.2, low: 100.9, close: 101 }), m15: m15Etroit, adxM15: 14 });
    eq(etroit.state, RANGE_STATES.RANGE_ETROIT, 'Q4 range trop etroit : aucun signal');

    const veille = evaluateRangeRejet({ m5: flatM5({ epochSeconds: 99, open: 105, high: 105.4, low: 104.9, close: 105.2 }), m15: m15Large, adxM15: 14 });
    eq(veille.state, RANGE_STATES.VEILLE, 'Q5 pas de rejet : surveillance');

    const achat = evaluateRangeRejet({ m5: flatM5({ epochSeconds: 99, open: 100.9, high: 101.3, low: 100.3, close: 101.2 }), m15: m15Large, adxM15: 14 });
    eq(achat.state, RANGE_STATES.SIGNAL_BUY, 'Q6 rejet du support = BUY');
    ok(achat.levels.stopLoss < box.support, 'Q7 stop hors du range');
    ok(Math.abs(achat.levels.tp1 - box.mid) < 0.01, 'Q8 TP milieu du range');
    ok(Math.abs(achat.levels.tp2 - box.resistance) < 0.01, 'Q9 TP bord oppose');

    const vente = evaluateRangeRejet({ m5: flatM5({ epochSeconds: 99, open: 109.1, high: 109.7, low: 108.7, close: 108.8 }), m15: m15Large, adxM15: 14 });
    eq(vente.state, RANGE_STATES.SIGNAL_SELL, 'Q10 rejet de la resistance = SELL');
    ok(vente.levels.stopLoss > box.resistance, 'Q11 stop au-dessus du range');
    ok(Math.abs(vente.levels.tp2 - box.support) < 0.01, 'Q12 TP bord oppose en SELL');

    const donnees = evaluateRangeRejet({ m5: [], m15: [], adxM15: null });
    eq(donnees.state, RANGE_STATES.DONNEES, 'Q13 donnees insuffisantes signalees');

    ok(appSrc.includes('evaluateRangeRejet({ m5: state.m5'), 'Q14 module branche sur M5/M15');
    ok(appSrc.includes("const adxM15Series = adx(state.m15, 14)"), 'Q15 ADX M15 calcule sur M15');
  }

  /* ------------------------------------------------ score v2 en ombre (R) */

  section = 'R. score v2';
  {
    const { scoreV2 } = await load('js/score_v2.js');
    const settings = { rsiBuyMin: 52, rsiBuyMax: 70, rsiSellMin: 30, rsiSellMax: 48, adxMin: 20, adxHardMin: 12 };
    const snap = (over = {}) => ({
      emaFast: 101, emaSlow: 102, emaTrend: 100, m15Fast: 101, m15Slow: 100,
      macdHist: 0.4, rsi: 61, adx: 25, ...over,
    });

    const petit = scoreV2({ direction: 'BUY', atrValue: 3, m15Atr: 4, snapshot: snap({ emaSlow: 102, emaTrend: 100, m15Fast: 101, m15Slow: 100 }), settings });
    /* v1 : 2 / (1,5 x 3) = 0,44 -> 18 points ; v2 : 2 / (3 x 3) = 0,22 -> 9 points */
    eq(petit.components[0].points, 9, 'R1 tendance v2 deux fois plus dure');
    ok(petit.components[0].points < 18, 'R2 v2 ne sature plus comme v1');

    const grand = scoreV2({ direction: 'BUY', atrValue: 3, m15Atr: 4, snapshot: snap({ emaSlow: 120, emaTrend: 100, m15Fast: 112, m15Slow: 100 }), settings });
    eq(grand.components[0].points, 40, 'R3 une vraie pente remplit toujours la tendance');
    eq(grand.components[1].points, 30, 'R4 confirmation M15 pleine sur pente nette');

    const plat = scoreV2({ direction: 'BUY', atrValue: 3, m15Atr: 4, snapshot: snap({ emaSlow: 100.4, emaTrend: 100, m15Fast: 100.2, m15Slow: 100, adx: 10 }), settings });
    ok(plat.total < 30, 'R5 marche plat : note v2 basse');
    ok(plat.components.some((c) => c.label.startsWith('ADX faible')), 'R6 penalite ADX presente');

    const somme = petit.components.reduce((s, c) => s + c.points, 0);
    eq(petit.total, Math.min(Math.max(somme, 0), 100), 'R7 total = somme des composantes');
    eq(scoreV2({ direction: 'BUY', atrValue: 0, m15Atr: 4, snapshot: snap(), settings }).total, null, 'R8 ATR nul : note indisponible');

    ok(appSrc.includes('scoreV2({ direction: snap.direction, atrValue: snap.atr'), 'R9 score v2 calcule a cote de v1');
    ok(appSrc.includes("mode: 'OMBRE 65-69'"), 'R10 ombre journalisee en mode distinct');
    ok(appSrc.includes('scoreV2: view.scoreV2'), 'R11 score v2 journalise avec v1');
    ok(appSrc.includes('Score v2 (ombre)') && appSrc.includes('scoreV2: view.scoreV2'), 'R12 les deux notes affichees et journalisees');
  }

  /* ------------------------------------- notifications du scalp (S) */

  section = 'S. notifs scalp';
  {
    const { SCALP_MODES, SCALP_NOTIF_TAG, createScalpNotifState, nextScalpNotification, scalpNotificationText } = await load('js/scalp_notify.js');
    const T0 = 1700000000000;
    const MIN = 60 * 1000;
    let box = createScalpNotifState();
    let events = [];
    const step = (view, at, options) => {
      const decision = nextScalpNotification(box, view, at, options || {});
      box = decision.next;
      if (decision.notify) events.push(decision.event);
      return decision;
    };
    const potentiel = (d = 'SELL', epoch = 100) => ({ kind: 'potentiel', direction: d, triggerEpoch: epoch });
    const confirme = (d = 'SELL', epoch = 100) => ({ kind: 'confirme', direction: d, triggerEpoch: epoch });

    eq(SCALP_NOTIF_TAG, 'scalp', 'S1 tag scalp, separe de pullback-rejet');

    /* potentiel puis confirmé */
    const p1 = step(potentiel(), T0);
    ok(p1.notify && p1.event === 'potentiel', 'S2 potentiel notifie');
    const p2 = step(potentiel(), T0 + 1000);
    ok(!p2.notify, 'S3 potentiel repete : rien');
    const c1 = step(confirme(), T0 + 2000);
    ok(c1.notify && c1.event === 'confirme', 'S4 confirme notifie');
    const c2 = step(confirme(), T0 + 3000);
    ok(!c2.notify, 'S5 meme sens et meme bougie : une seule notification');
    const c3 = step(confirme('SELL', 101), T0 + 4000);
    ok(c3.event === 'expire', 'S6 nouvelle bougie : l ancien signal expire');

    /* invalidation */
    box = createScalpNotifState();
    events = [];
    step(potentiel('SELL'), T0);
    const inv = step({ kind: 'rien' }, T0 + 1000);
    ok(inv.notify && inv.event === 'invalide', 'S7 potentiel retire = annulation');
    ok(inv.next.lastDirection === 'SELL', 'S8 sens annule conserve');

    /* expiration par le temps : 3 bougies M5 */
    box = createScalpNotifState();
    step(confirme(), T0);
    const pasEncore = step({ kind: 'rien' }, T0 + 14 * MIN);
    ok(!pasEncore.notify, 'S9 pas d expiration avant 15 minutes');
    const expire = step({ kind: 'rien' }, T0 + 15 * MIN + 1);
    ok(expire.notify && expire.event === 'expire', 'S10 expiration apres 3 bougies M5');
    const apres = step({ kind: 'rien' }, T0 + 16 * MIN);
    ok(!apres.notify, 'S11 expiration notifiee une seule fois');

    /* mode confirmé seulement */
    box = createScalpNotifState();
    events = [];
    step(potentiel(), T0, { mode: SCALP_MODES.CONFIRM });
    step({ kind: 'rien' }, T0 + 1000, { mode: SCALP_MODES.CONFIRM });
    eq(events.filter((e) => e === 'potentiel' || e === 'invalide').length, 0, 'S12 mode confirmé : ni potentiel ni annulation');
    step(confirme(), T0 + 2000, { mode: SCALP_MODES.CONFIRM });
    eq(events.length, 1, 'S13 mode confirmé : une seule notification, le confirmé');

    /* oscillation = silence, le confirmé passe toujours */
    box = createScalpNotifState();
    events = [];
    /* Bascule toutes les 30 s : 4 allers-retours tiennent dans 5 minutes. */
    for (let i = 0; i < 4; i++) {
      step(potentiel(), T0 + i * MIN);
      step({ kind: 'rien' }, T0 + i * MIN + MIN / 2);
    }
    const potentiels = events.filter((e) => e === 'potentiel').length;
    ok(potentiels <= 3, 'S14 oscillation : au plus 3 potentiels avant silence');
    const silence = step(potentiel(), T0 + 4 * MIN + 30 * 1000);
    ok(!silence.notify, 'S15 oscillation au-dela de 3 : silence');
    const pendant = step(confirme(), T0 + 5 * MIN);
    ok(pendant.notify && pendant.event === 'confirme', 'S16 le confirmé passe pendant le silence');

    /* textes imposés */
    const tPot = scalpNotificationText({ event: 'potentiel', direction: 'SELL', score: 67, price: 3589.5, levels: { entry: 3589.0, stopLoss: 3591.7, tp1: 3584.9 } });
    eq(tPot.title, '👀 Potentiel SELL · note 67/100', 'S17 titre potentiel');
    ok(tPot.body.includes('prix 3589.50') && tPot.body.includes('note 67/100'), 'S18 prix et note');
    ok(tPot.body.includes('Aucune alerte contraire'), 'S19 aucune alerte contraire signalee');
    ok(!tPot.sound, 'S20 potentiel silencieux');

    const tConf = scalpNotificationText({ event: 'confirme', direction: 'SELL', score: 74, regime: 'TENDANCE', risk: 2.7, adx: 23, levels: { entry: 3589.0, stopLoss: 3591.7, tp1: 3584.9, tp2: 3580.8 } });
    eq(tConf.title, '⚠️ Conditions SELL réunies', 'S21 titre conditions reunies');
    ok(tConf.body.includes('niveaux théoriques 3589.00') && tConf.body.includes('TP1 3584.90') && tConf.body.includes('TP2 3580.80'), 'S22 niveaux theoriques');
    ok(tConf.body.includes('ADX M5 23.0') && tConf.body.includes('régime TENDANCE'), 'S23 regime et ADX etiquete');
    ok(/confirmé|entrer|signal d.entrée/i.test(`${tConf.title} ${tConf.body}`) === false, 'S23b aucun mot d entree');
    ok(tConf.sound, 'S24 confirmé avec son');

    const tInv = scalpNotificationText({ event: 'invalide', direction: 'SELL', score: 61 });
    eq(tInv.title, '❌ Potentiel SELL annulé', 'S25 titre annulation');
    ok(tInv.body.includes('61') && !tInv.sound, 'S26 score retombé, silencieux');

    const tExp = scalpNotificationText({ event: 'expire' });
    eq(tExp.title, '⏰ Niveaux périmés', 'S27 titre expiration');
    ok(tExp.body.includes('rien à faire'), 'S28 consigne');
    ok(!tExp.sound, 'S29 expiration silencieuse');

    /* carte et réglage */
    ok(appSrc.includes('data-scalp-mode="all"') && appSrc.includes('data-scalp-mode="confirm"'), 'S30 deux choix dans la carte scalp');
    ok(appSrc.includes('if (!state.settings.scalpNotifMode) state.settings.scalpNotifMode = SCALP_MODES.ALL;'), 'S31 defaut : potentiel + confirmé');
    ok(appSrc.includes('`✅ CONDITIONS RÉUNIES · NON VALIDÉ ${v.direction} ${v.score ?? \'—\'}/100`'), 'S32 conditions reunies affichees en gros');
    ok(appSrc.includes('non validé par le labo 12 mois'), 'S32b mention du labo sous les scores');
    ok(appSrc.includes('`👀 POTENTIEL ${v.direction} ${v.score ?? \'—\'}/100`'), 'S33 etat potentiel affiche en gros');
    ok(appSrc.includes('Entrée prévue'), 'S34 niveaux visibles dans la carte');
  }

  /* ------------------------------------------- contexte H4 direct (T) */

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
    const { createScalpNotifState, nextScalpNotification, scalpNotificationText } = await load('js/scalp_notify.js');
    const T0 = 1700000000000;

    /* TP milieu par defaut, bord en TP2 seulement */
    const levels = { entry: 3600, stopLoss: 3602.5, tp1: 3590 };
    const rangeText = scalpNotificationText({ event: 'range_signal', direction: 'SELL', levels: { entry: 3596, stopLoss: 3598.5, tp1: 3592, tp2: 3584 } });
    ok(rangeText.body.includes('TP1 3592.00'), 'U1 le milieu est le TP1');
    ok(rangeText.body.includes('TP2 3584.00'), 'U2 le bord oppose passe en TP2');
    ok(!rangeText.body.includes('TP milieu'), 'U3 plus de « TP milieu » comme objectif principal');

    /* expiration sur prix : 50 % du chemin entree -> TP1 */
    let box = createScalpNotifState();
    box = nextScalpNotification(box, { kind: 'confirme', direction: 'SELL', triggerEpoch: 1, levels, price: 3600 }, T0, {}).next;
    const moitie = nextScalpNotification(box, { kind: 'rien', price: 3595 }, T0 + 30000, {});
    ok(moitie.notify && moitie.event === 'expire' && moitie.why === 'prix', 'U4 50 % du chemin = signal expire');

    /* pas d'expiration avant la moitie */
    let box2 = createScalpNotifState();
    box2 = nextScalpNotification(box2, { kind: 'confirme', direction: 'SELL', triggerEpoch: 1, levels, price: 3600 }, T0, {}).next;
    const presque = nextScalpNotification(box2, { kind: 'rien', price: 3595.2 }, T0 + 30000, {});
    ok(!presque.notify, 'U5 49 % du chemin : pas encore expire');

    /* expiration si le stop est touche */
    let box3 = createScalpNotifState();
    box3 = nextScalpNotification(box3, { kind: 'confirme', direction: 'SELL', triggerEpoch: 1, levels, price: 3600 }, T0, {}).next;
    const stop = nextScalpNotification(box3, { kind: 'rien', price: 3602.5 }, T0 + 30000, {});
    ok(stop.notify && stop.why === 'prix', 'U6 stop touche = signal expire');

    /* une seule fois */
    const apres = nextScalpNotification(stop.next, { kind: 'rien', price: 3580 }, T0 + 60000, {});
    ok(!apres.notify, 'U7 expiration sur prix notifiee une seule fois');

    const textePrix = scalpNotificationText({ event: 'expire', why: 'prix' });
    eq(textePrix.title, '⏰ Niveaux périmés, prix déjà parti', 'U8 texte prix deja parti');
    const texteTemps = scalpNotificationText({ event: 'expire', why: 'temps' });
    eq(texteTemps.title, '⏰ Niveaux périmés', 'U9 texte expiration par le temps');

    /* journal : regime et mode separes */
    ok(appSrc.includes("mode: 'CONDITIONS RÉUNIES'"), 'U10 signaux journalises en mode CONDITIONS REUNIES');
    ok(appSrc.includes("regime: Number.isFinite(state.adxM15) ? (state.adxM15 < 20 ? 'RANGE' : 'TENDANCE')"), 'U11 regime ecrit dans le journal');
    ok(appSrc.includes("mode: 'OMBRE 65-69',\n    regime: view.regime"), 'U12 ombre avec regime');
    ok(appSrc.includes('Par stratégie'), 'U13 resume par strategie dans le journal');
    ok(appSrc.includes("${entry.regime || 'RÉGIME ?'} · ${entry.mode || '—'}"), 'U14 regroupement regime + mode');
    ok(appSrc.includes('regime: entry.regime ??'), 'U15 regime exporte avec le journal');
    ok(appSrc.includes('function journalRangeSignal'), 'U16 rejets en range journalises');
  }

/* ------------------------------------ arbitrage de regime, flux, position (V) */
{
  section = 'V. arbitrage de regime';
  const { arbitrate, regimeFor, ARBITRATION, CONFLIT_TEXTE, ADX_M15_SEUIL } = await load('js/regime_arbiter.js');
  const { createScalpNotifState, nextScalpNotification } = await load('js/scalp_notify.js');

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

  /* V5 : aucune notification d'entree sur un conflit, meme en injectant l'etat brut. */
  const notif = nextScalpNotification(
    createScalpNotifState(),
    { kind: 'rien', direction: null, price: 3615.5 },
    Date.UTC(2026, 11, 29, 6, 17),
    {},
  );
  ok(!notif.notify, 'V5 conflit : aucune notification d entree');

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

  /* V26 : le scalp ne notifie pas en conflit ni en flux inactif. */
  ok(appSrc.includes('function blockReason'), 'V26 les blocages ont une seule source');
  ok(appSrc.includes("if (view.kind === 'conflit') return 'conflit de régime"), 'V26b conflit muet et journalise');
  ok(appSrc.includes("if (view.kind === 'bloque') return 'flux inactif'"), 'V26c flux inactif muet');
  ok(appSrc.includes("return 'signal de tendance en régime range'"), 'V26d tendance en range muette');
  ok(appSrc.includes("return 'signal de range en régime tendance'"), 'V26e range en tendance muet');
  ok(appSrc.includes("return 'position suivie en cours'"), 'V26f position suivie en cours muette');
  ok(appSrc.includes('if (blocked) journalBlock(view, blocked)'), 'V26g chaque blocage est journalise');
  ok(appSrc.includes('if (!view.feedActive) return;'), 'V27 aucune notification si flux inactif');
  ok(appSrc.includes('if (!feedActiveNow()) return;'), 'V28 notifications PR coupees si flux inactif');
  ok(appSrc.includes("kind = 'conflit';"), 'V29 vue scalp : etat conflit');
  ok(appSrc.includes("kind = 'bloque';"), 'V30 vue scalp : etat bloque');

  /* V31 : conflit journalise, une fois par bougie. */
  ok(appSrc.includes('function journalConflict'), 'V31 conflit journalise');
  ok(appSrc.includes("mode: 'CONFLIT'"), 'V32 mode CONFLIT au journal');
  ok(appSrc.includes('conflit de r'), 'V33 motif du conflit journalise');

  /* V34 : ADX toujours etiquete. */
  ok(appSrc.includes('ADX M15 '), 'V34 ADX M15 etiquete');
  ok(appSrc.includes('ADX M5'), 'V35 ADX M5 etiquete');
  ok(appSrc.includes('function refusalLabel'), 'V36 refus ADX etiquete');
  ok(appSrc.includes('const tagReasons'), 'V37 raisons du moteur etiquetees');
  ok(!/row\('ADX', snapshot\.adx/.test(appSrc), 'V38 plus d ADX sans timeframe');

  /* V39 : position suivie — bouton visible, reinitialisation, expiration 4 h. */
  ok(appSrc.includes('id="reset-tracking"'), 'V39 bouton de reinitialisation present');
  ok(appSrc.includes('POSITION SUIVIE</button>'), 'V40 libelle du bouton');
  ok(appSrc.includes('const TRACK_EXPIRY_SECONDS = 4 * 3600;'), 'V41 expiration a 4 h');
  ok(appSrc.includes("trade.status = 'expired'"), 'V42 expiration ecrite au suivi');
  ok(appSrc.includes('Position suivie en cours'), 'V43 motif de blocage affiche');
  ok(appSrc.includes('function openAgeLabel'), 'V44 age de la position affiche');
  ok(appSrc.includes('state.lastAlertKey = null;'), 'V45 reset libere le slot');

  /* V48 : en range, le moteur tendance ne s'affiche jamais comme confirme. */
  ok(appSrc.includes("const trendSuppressed = regimeFor(state.adxM15) === REGIMES.RANGE && snapshot.state === 'CONFIRMÉ';"), 'V48 badge confirme masque en range');
  ok(appSrc.includes("if (trendSuppressed) return ['DIAGNOSTIC · RANGE', 'warn'];"), 'V49 badge diagnostic en range');
  ok(appSrc.includes('non retenu en range'), 'V50 note directionnelle en range');

  /* V51 : la carte signaux affiche le total du score, pas un tiret. */
  ok(appSrc.includes("const signalScore = (s) => (s && s.score && typeof s.score === 'object' ? s.score.total : s && s.score);"), 'V51 score du signal lu sur son total');
  ok(appSrc.includes('score ${scoreLabel(signalScore(s))}/100'), 'V52 carte signaux : score lisible');

  /* V53 : en range, les niveaux et la gestion du moteur tendance ne s'affichent pas. */
  ok(appSrc.includes('Niveaux du moteur tendance non retenus en range'), 'V53 niveaux tendance masques en range');
  ok(appSrc.includes("snapshot.state !== 'CONFIRMÉ' || trendSuppressed"), 'V54 gestion masquee en range');

  /* ------------------------------------------------- W. etiquette labo */
  section = 'W. etiquette labo';
  ok(appSrc.includes("const RANGE_LAB_VERDICT = 'NON VALIDÉ · labo 12 mois : -0,168 R/trade';"), 'W1 libelle du labo exact');
  ok(appSrc.includes('RANGE_LAB_VERDICT}</div>'), 'W2 etiquette affichee sur le signal range');
  ok(stylesCss.includes('.pr-state.unvalidated'), 'W3 style de l etiquette');
  ok(appSrc.includes("typeof state.settings.rangeNotif !== 'boolean') state.settings.rangeNotif = false"), 'W4 notifications range coupees par defaut');
  ok(appSrc.includes('data-range-notif="1"'), 'W5 bascule manuelle presente');
  ok(appSrc.includes('state.settings.rangeNotif = !state.settings.rangeNotif'), 'W6 bascule reversible');

  /* Une notification de range non validee n'est jamais envoyee : l'app la
     ramene a l'etat muet avant de decider. */
  {
    const { createScalpNotifState, nextScalpNotification } = await load('js/scalp_notify.js');
    const box = createScalpNotifState();
    const muted = nextScalpNotification(
      box,
      { kind: 'rien', direction: 'BUY', triggerEpoch: 1000, price: 3617, levels: null },
      Date.now(),
      { mode: 'all' },
    );
    eq(muted.notify, false, 'W7 range non validee : aucune notification');
  }

  /* V46 : Pullback+Rejet intact. */
  ok(appSrc.includes("from './pullback_rejet.js';"), 'V46 Pullback+Rejet toujours branche');
  ok(appSrc.includes('function prCard'), 'V47 carte Pullback+Rejet intacte');
}

/* --------------------------- vocabulaire, cassure, forward test (X, Y, Z) */

section = 'X. vocabulaire sans mot d entree';
{
  const { scalpNotificationText } = await load('js/scalp_notify.js');
  const forbidden = /confirmé|entrer|signal d.entrée/i;
  const events = [
    { event: 'potentiel', direction: 'BUY', score: 66, price: 3600, regime: 'TENDANCE', adxM15: 24, adx: 21, levels: { entry: 3600, stopLoss: 3598, tp1: 3604 } },
    { event: 'confirme', direction: 'SELL', score: 78, price: 3600, regime: 'TENDANCE', adxM15: 24, adx: 21, levels: { entry: 3600, stopLoss: 3602, tp1: 3596, tp2: 3592 } },
    { event: 'invalide', direction: 'SELL', score: 61 },
    { event: 'expire' },
    { event: 'expire', why: 'prix' },
    { event: 'range_signal', direction: 'BUY', score: 72, price: 3600, regime: 'RANGE', adxM15: 14.4, levels: { entry: 3600, stopLoss: 3598, tp1: 3603, tp2: 3606 } },
  ];
  for (const view of events) {
    const text = scalpNotificationText(view);
    ok(!forbidden.test(`${text.title} ${text.body}`), `X1 ${view.event}${view.why ? ` ${view.why}` : ''} : aucun mot d entree`);
  }
  const t = scalpNotificationText(events[1]);
  eq(t.title, '⚠️ Conditions SELL réunies', 'X2 titre impose');
  ok(t.body.includes('prix 3600.00') && t.body.includes('note 78/100'), 'X3 prix et score dans le corps');
  ok(t.body.includes('ADX M15 24.0') && t.body.includes('ADX M5 21.0'), 'X4 ADX etiquete M15 et M5');
  ok(t.body.includes('régime TENDANCE'), 'X5 regime nomme');
  ok(t.body.includes('Non validé par le labo 12 mois'), 'X6 verdict du labo rappele');

  const alerte = scalpNotificationText({
    ...events[1],
    alerts: ['résistance opposé à 1.20 USD (3601.20)', 'H1 neutre', 'momentum 7/20', 'session Asie, liquidité mince'],
  });
  ok(alerte.body.includes('Alertes contraires :'), 'X7 les alertes contraires sont listees');
  ok(alerte.body.includes('résistance opposé à 1.20 USD') && alerte.body.includes('H1 neutre') &&
    alerte.body.includes('momentum 7/20') && alerte.body.includes('session Asie'), 'X8 chaque alerte est reprise');
  ok(appSrc.includes('function contraryAlerts'), 'X9 calcul des alertes contraires present');
}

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

  /* Cas C : BUY reprise, stop sous le pullback de reprise et non sous le swing. */
  const m5C = flat(37);
  m5C.push({ epochSeconds: m5Epoch(37, 39), open: 3586, high: 3591, low: 3584, close: 3586 });
  m5C.push({ epochSeconds: m5Epoch(38, 39), open: 3588, high: 3593, low: 3588, close: 3592.90 });
  const C = run(m5C, 3592.90, 'SCALP');
  eq(C.label, plan.PLAN_STATES.SIGNAL_BUY_SCALP, 'AA20 BUY scalp de reprise');
  eq(C.direction, 'BUY', 'AA21 direction BUY');
  eq(C.level, 3591, 'AA22 niveau de reprise affiche');
  eq(C.levels.entry, 3592.90, 'AA23 entree au prix de cloture');
  ok(C.levels.stopLoss > 3586 && C.levels.stopLoss < 3589, 'AA24 stop pres du pullback, pas du swing 3584');
  ok(Math.abs(C.levels.stopLoss - 3587.5) < 0.5, 'AA25 stop autour de 3587,50');
  eq(C.levels.tp1R, 1, 'AA26 TP1 scalp vaut 1,00 R');
  ok(Math.abs(C.levels.tp1 - 3598) < 1, 'AA27 TP1 autour de 3598');
  ok(Math.abs(C.levels.tp2 - 3602.95) < 0.01, 'AA28 TP2 sur la resistance');
  eq(C.maxCandles, 3, 'AA29 expiration scalp a 3 bougies M5');

  /* Cas C bis : cloture sous le niveau de reprise, aucun BUY. */
  const m5Cbis = flat(37);
  m5Cbis.push({ epochSeconds: m5Epoch(37, 39), open: 3586, high: 3591, low: 3584, close: 3586 });
  m5Cbis.push({ epochSeconds: m5Epoch(38, 39), open: 3588, high: 3590.5, low: 3588, close: 3589 });
  eq(run(m5Cbis, 3589, 'SCALP').label, plan.PLAN_STATES.REPRISE, 'AA30 sous le niveau : attente de reprise');

  /* Cas D : montee en cours de bougie puis cloture sous le niveau. */
  const m5D = flat(37);
  m5D.push({ epochSeconds: m5Epoch(37, 39), open: 3586, high: 3593, low: 3584, close: 3592 });
  m5D.push({ epochSeconds: m5Epoch(38, 39), open: 3593, high: 3593.5, low: 3588.5, close: 3589 });
  const D = run(m5D, 3593.4, 'SCALP');
  ok(D.phase !== 'SIGNAL', 'AA31 faux signal : aucun BUY valide');
  ok(D.label !== plan.PLAN_STATES.SIGNAL_BUY_SCALP, 'AA32 libelle sans BUY');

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

  /* Cas H : expiration 3 bougies scalp, 6 bougies PR. */
  const apres = (n) => Array.from({ length: n }, (_, i) => ({ epochSeconds: m5Epoch(38, 39) + 300 + i * 300, open: 3593, high: 3593.5, low: 3592, close: 3593 }));
  eq(plan.advancePlan(C, apres(1)).remaining, 2, 'AA50 2 bougies restantes apres 1 bougie');
  eq(plan.advancePlan(C, apres(1)).phase, 'SIGNAL', 'AA51 scalp encore valide apres 1 bougie');
  eq(plan.advancePlan(C, apres(2)).remaining, 1, 'AA52 1 bougie restante');
  eq(plan.advancePlan(C, apres(3)).phase, 'EXPIRE', 'AA53 scalp expire apres 3 bougies');
  eq(plan.advancePlan(B, apres(3)).phase, 'SIGNAL', 'AA54 PR toujours valide apres 3 bougies');
  eq(plan.advancePlan(B, apres(6)).phase, 'EXPIRE', 'AA55 PR expire apres 6 bougies');
  const bougieStop = [{ epochSeconds: m5Epoch(38, 39) + 300, open: 3592, high: 3592.5, low: 3585, close: 3586 }];
  eq(plan.advancePlan(C, bougieStop).phase, 'INVALIDE', 'AA56 cloture sous le stop : invalide');

  /* Branchement dans l'application, journal intact. */
  ok(appSrc.includes("from './plan.js'"), 'AA57 app.js importe le module de plan');
  ok(appSrc.includes('updatePlan(nowSeconds, mid);'), 'AA58 plan calcule a chaque recompute');
  ok(appSrc.includes("planBlock('PR')") && appSrc.includes("planBlock('SCALP')"), 'AA59 deux cartes, deux plans');
  ok(appSrc.includes('setInterval(tickPlanClock, 1000);'), 'AA60 compte a rebours rafraichi chaque seconde');
  ok(read('index.html').includes('id="lot-manuel"'), 'AA61 champ lot manuel present');
  ok(/placeholder="0,01"/.test(read('index.html')) && /value="0,01"/.test(read('index.html')), 'AA62 lot par defaut 0,01 propose');
  ok(read('sw.js').includes("'./js/plan.js'"), 'AA63 plan.js dans le cache hors ligne');
  ok(!/localStorage|buildJournalEntry|state\.journal/.test(read('js/plan.js')), 'AA64 le module de plan ne touche pas au journal');

  /* Carte complete : tous les champs exiges par l'analyse manuelle. */
  const nf2 = (value, digits = 2) => (value == null || Number.isNaN(value) ? '—' : Number(value).toFixed(digits).replace('.', ','));
  const stampStub = (epoch) => new Date(epoch * 1000).toISOString();
  const planBlock = new Function('state', 'nf', 'stamp', `${extractFunction(appSrc, 'planBlock')}\n return planBlock;`)(
    { plan: { PR: B, SCALP: C }, quote: { bid: 3601, ask: 3601.2 } }, nf2, stampStub,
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
  ok(planBlock('SCALP').includes('3 bougies M5'), 'AA71 expiration scalp sur sa carte');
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
  ok(/if \(state\.journal\.some\(\(e\) => e && e\.id === id\)\) return;/.test(enregistre), 'AB10 journalisation idempotente');
  ok(/if \(tp\.direction && tp\.plan\) recordTrendJournal\(tp, nowSeconds\);/.test(src), 'AB11 journal écrit seulement sur signal validé');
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
  ok(/id="scalp" hidden/.test(html) && !/data-go="scalp"/.test(html), 'AB75 module scalp caché, plus aucun onglet');
  ok(src.includes('Extension zone'), 'AB76 extension de zone affichée');
  ok(src.includes('BLOC INSUFFISANT'), 'AB77 bloc fautif affiché sur la carte');
  ok(read('sw.js').includes('gsp-v63'), 'AB78 cache gsp-v63');
  ok(html.includes('v29.6.2'), 'AB79 build v29.6.2');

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

}/* -------------------------------------------------------------- resultat */

for (const [name, counts] of Object.entries(perSection)) {
  console.log(`  ${name.padEnd(38)} ${counts.pass} PASS / ${counts.fail} FAIL`);
}
console.log(`\n  ${pass} PASS / ${fail} FAIL`);
if (fail) {
  console.log('\n  Echecs :');
  for (const line of failures) console.log(`   - ${line}`);
  process.exit(1);
}
