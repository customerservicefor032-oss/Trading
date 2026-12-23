/**
 * Calendrier economique qui fait bouger l'or.
 *
 * Trois sources fiables, calculees sans reseau :
 *  - NFP : premier vendredi du mois, 8 h 30 heure de l'Est.
 *  - FOMC : dates officielles de la Fed, communique a 14 h heure de l'Est.
 *  - Inscriptions au chomage : chaque jeudi, 8 h 30 heure de l'Est.
 *
 * Tous les affichages sont convertis en heure de Madagascar (UTC+3).
 */

const MINUTE = 60;
const HOUR = 3600;
const DAY = 86400;

export const MADA_TZ = 'Indian/Antananarivo';

/** Heure d'ete americaine : du 2e dimanche de mars au 1er dimanche de novembre. */
function isUsDst(epochSeconds) {
  const date = new Date(epochSeconds * 1000);
  const year = date.getUTCFullYear();
  const start = nthSundayUtc(year, 2, 2) + 7 * HOUR;
  const end = nthSundayUtc(year, 10, 1) + 6 * HOUR;
  return epochSeconds >= start && epochSeconds < end;
}

function nthSundayUtc(year, monthIndex, nth) {
  const firstMs = Date.UTC(year, monthIndex, 1);
  const firstDay = new Date(firstMs).getUTCDay();
  const offset = (7 - firstDay) % 7;
  return (firstMs + (offset + (nth - 1) * 7) * 24 * HOUR * 1000) / 1000;
}

/** Date et heure de l'Est converties en epoch UTC. */
function etEpoch(year, monthIndex, day, hour, minute) {
  const base = Date.UTC(year, monthIndex, day) / 1000;
  const offsetHours = isUsDst(base + 12 * HOUR) ? 4 : 5;
  return base + (hour + offsetHours) * HOUR + minute * MINUTE;
}

/** Premier vendredi du mois a 8 h 30 heure de l'Est. */
function nfpForMonth(year, monthIndex) {
  const firstMs = Date.UTC(year, monthIndex, 1);
  const firstDay = new Date(firstMs).getUTCDay();
  const offset = (5 - firstDay + 7) % 7;
  return etEpoch(year, monthIndex, 1 + offset, 8, 30);
}

/** Communiques du FOMC : 2e jour de reunion, 14 h heure de l'Est (source Fed). */
const FOMC_DATES = [
  '2027-01-27', '2027-03-17', '2027-04-28', '2027-06-09',
  '2027-07-28', '2027-09-15', '2027-10-27', '2027-11-17',
  '2028-01-26',
];

/** Dates officielles BEA (apps.bea.gov/API/signup/release_dates.json). */
const BEA_EVENTS = [
  { iso: '2026-12-23T13:30:00+00:00', label: 'Inflation PCE' },
  { iso: '2026-12-23T13:30:00+00:00', label: 'PIB US (GDP)' },
  { iso: '2027-01-28T13:30:00+00:00', label: 'Inflation PCE' },
  { iso: '2027-01-28T13:30:00+00:00', label: 'PIB US (GDP)' },
  { iso: '2027-02-25T13:30:00+00:00', label: 'Inflation PCE' },
  { iso: '2027-02-25T13:30:00+00:00', label: 'PIB US (GDP)' },
  { iso: '2027-03-31T12:30:00+00:00', label: 'Inflation PCE' },
  { iso: '2027-03-31T12:30:00+00:00', label: 'PIB US (GDP)' },
  { iso: '2027-04-29T12:30:00+00:00', label: 'Inflation PCE' },
  { iso: '2027-04-29T12:30:00+00:00', label: 'PIB US (GDP)' },
  { iso: '2027-05-27T12:30:00+00:00', label: 'Inflation PCE' },
  { iso: '2027-05-27T12:30:00+00:00', label: 'PIB US (GDP)' },
  { iso: '2027-06-25T12:30:00+00:00', label: 'Inflation PCE' },
  { iso: '2027-06-25T12:30:00+00:00', label: 'PIB US (GDP)' },
  { iso: '2027-07-29T12:30:00+00:00', label: 'Inflation PCE' },
  { iso: '2027-07-29T12:30:00+00:00', label: 'PIB US (GDP)' },
  { iso: '2027-08-25T12:30:00+00:00', label: 'Inflation PCE' },
  { iso: '2027-08-25T12:30:00+00:00', label: 'PIB US (GDP)' },
  { iso: '2027-09-30T12:30:00+00:00', label: 'Inflation PCE' },
  { iso: '2027-09-30T12:30:00+00:00', label: 'PIB US (GDP)' },
  { iso: '2027-10-28T12:30:00+00:00', label: 'Inflation PCE' },
  { iso: '2027-10-28T12:30:00+00:00', label: 'PIB US (GDP)' },
  { iso: '2027-11-24T13:30:00+00:00', label: 'Inflation PCE' },
  { iso: '2027-11-24T13:30:00+00:00', label: 'PIB US (GDP)' },
  { iso: '2027-12-22T13:30:00+00:00', label: 'Inflation PCE' },
  { iso: '2027-12-22T13:30:00+00:00', label: 'PIB US (GDP)' },
];

/** CPI, PPI et ventes au detail 2027 (BLS + Census, heures Mada converties en UTC). */
const US_EXTRA_EVENTS = [
  { iso: '2027-01-13T13:30:00Z', label: 'CPI · inflation US' },
  { iso: '2027-01-14T13:30:00Z', label: 'PPI · prix producteurs' },
  { iso: '2027-01-15T13:30:00Z', label: 'Ventes au detail US' },
  { iso: '2027-02-11T13:30:00Z', label: 'CPI · inflation US' },
  { iso: '2027-02-12T13:30:00Z', label: 'PPI · prix producteurs' },
  { iso: '2027-02-17T13:30:00Z', label: 'Ventes au detail US' },
  { iso: '2027-03-10T13:30:00Z', label: 'CPI · inflation US' },
  { iso: '2027-03-12T13:30:00Z', label: 'PPI · prix producteurs' },
  { iso: '2027-03-16T12:30:00Z', label: 'Ventes au detail US' },
  { iso: '2027-04-13T12:30:00Z', label: 'CPI · inflation US' },
  { iso: '2027-04-14T12:30:00Z', label: 'PPI · prix producteurs' },
  { iso: '2027-04-16T12:30:00Z', label: 'Ventes au detail US' },
  { iso: '2027-05-12T12:30:00Z', label: 'CPI · inflation US' },
  { iso: '2027-05-13T12:30:00Z', label: 'PPI · prix producteurs' },
  { iso: '2027-05-14T12:30:00Z', label: 'Ventes au detail US' },
  { iso: '2027-06-10T12:30:00Z', label: 'CPI · inflation US' },
  { iso: '2027-06-11T12:30:00Z', label: 'PPI · prix producteurs' },
  { iso: '2027-06-16T12:30:00Z', label: 'Ventes au detail US' },
  { iso: '2027-07-14T12:30:00Z', label: 'CPI · inflation US' },
  { iso: '2027-07-15T12:30:00Z', label: 'PPI · prix producteurs' },
  { iso: '2027-07-16T12:30:00Z', label: 'Ventes au detail US' },
  { iso: '2027-08-10T12:30:00Z', label: 'PPI · prix producteurs' },
  { iso: '2027-08-11T12:30:00Z', label: 'CPI · inflation US' },
  { iso: '2027-08-16T12:30:00Z', label: 'Ventes au detail US' },
  { iso: '2027-09-10T12:30:00Z', label: 'PPI · prix producteurs' },
  { iso: '2027-09-14T12:30:00Z', label: 'CPI · inflation US' },
  { iso: '2027-09-16T12:30:00Z', label: 'Ventes au detail US' },
  { iso: '2027-10-14T12:30:00Z', label: 'CPI · inflation US' },
  { iso: '2027-10-15T12:30:00Z', label: 'PPI · prix producteurs' },
  { iso: '2027-10-15T12:30:00Z', label: 'Ventes au detail US' },
  { iso: '2027-11-10T13:30:00Z', label: 'CPI · inflation US' },
  { iso: '2027-11-12T13:30:00Z', label: 'PPI · prix producteurs' },
  { iso: '2027-11-16T13:30:00Z', label: 'Ventes au detail US' },
  { iso: '2027-12-10T13:30:00Z', label: 'CPI · inflation US' },
  { iso: '2027-12-15T13:30:00Z', label: 'PPI · prix producteurs' },
  { iso: '2027-12-15T13:30:00Z', label: 'Ventes au detail US' },
];

export function upcomingEvents(fromEpochSeconds, count = 5) {
  const events = [];
  const from = new Date(fromEpochSeconds * 1000);
  const year = from.getUTCFullYear();

  for (let month = -1; month <= 4; month += 1) {
    const cursor = new Date(Date.UTC(year, from.getUTCMonth() + month, 1));
    events.push({
      key: `nfp-${cursor.getUTCFullYear()}-${cursor.getUTCMonth() + 1}`,
      label: 'NFP · emploi US',
      epochSeconds: nfpForMonth(cursor.getUTCFullYear(), cursor.getUTCMonth()),
      impact: 'high',
    });
  }

  for (const iso of FOMC_DATES) {
    const [y, m, d] = iso.split('-').map(Number);
    events.push({
      key: `fomc-${iso}`,
      label: 'FOMC · taux US',
      epochSeconds: etEpoch(y, m - 1, d, 14, 0),
      impact: 'high',
    });
  }

  for (let i = 0; i < 70; i += 1) {
    const day = new Date((fromEpochSeconds + i * DAY) * 1000);
    if (day.getUTCDay() !== 4) continue;
    events.push({
      key: `claims-${day.toISOString().slice(0, 10)}`,
      label: 'Chomage US (hebdo)',
      epochSeconds: etEpoch(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 8, 30),
      impact: 'medium',
    });
  }

  for (const item of BEA_EVENTS) {
    events.push({
      key: `bea-${item.iso}`,
      label: item.label,
      epochSeconds: Math.floor(Date.parse(item.iso) / 1000),
      impact: 'high',
    });
  }

  for (const item of US_EXTRA_EVENTS) {
    events.push({
      key: `extra-${item.iso}`,
      label: item.label,
      epochSeconds: Math.floor(Date.parse(item.iso) / 1000),
      impact: 'high',
    });
  }
  return events
    .filter((event) => event.epochSeconds > fromEpochSeconds)
    .sort((a, b) => a.epochSeconds - b.epochSeconds)
    .slice(0, count);
}

/** Renvoie l'annonce en cours si on est dans la fenetre sensible. */
export function blackoutAt(epochSeconds, minutes = 30) {
  const window = minutes * MINUTE;
  for (const event of upcomingEvents(epochSeconds - 6 * HOUR, 6)) {
    if (Math.abs(event.epochSeconds - epochSeconds) <= window) return event;
  }
  return null;
}

export function formatCountdown(seconds) {
  if (seconds <= 0) return 'en cours';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `dans ${days} j ${hours} h`;
  if (hours > 0) return `dans ${hours} h ${String(minutes).padStart(2, '0')} min`;
  return `dans ${minutes} min`;
}

/** Date et heure de Madagascar (UTC+3). */
export function stampMada(epochSeconds) {
  if (epochSeconds == null) return '—';
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: MADA_TZ,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(new Date(epochSeconds * 1000))
    .replace(',', '');
}
