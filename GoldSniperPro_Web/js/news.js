/**
 * Annonces économiques qui font bouger l'or.
 *
 * Le NFP (Non-Farm Payrolls) tombe le premier vendredi du mois à 8 h 30 heure de
 * l'Est des États-Unis, soit 13 h 30 UTC en hiver et 12 h 30 UTC en été.
 * Autour de cette heure, le spread s'écarte et les mèches deviennent imprévisibles :
 * l'app refuse alors les nouvelles entrées.
 */

const MINUTE = 60;
const HOUR = 3600;

/** Heure d'été américaine : du 2e dimanche de mars au 1er dimanche de novembre. */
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

/** Premier vendredi du mois à 8 h 30 heure de l'Est. */
function nfpForMonth(year, monthIndex) {
  const firstMs = Date.UTC(year, monthIndex, 1);
  const firstDay = new Date(firstMs).getUTCDay();
  const offset = (5 - firstDay + 7) % 7;
  const day = firstMs / 1000 + offset * 24 * HOUR;
  const atNoonEt = day + 12 * HOUR;
  const offsetHours = isUsDst(atNoonEt) ? 4 : 5;
  return day + (8 + offsetHours) * HOUR + 30 * MINUTE;
}

export function upcomingEvents(fromEpochSeconds, count = 3) {
  const date = new Date(fromEpochSeconds * 1000);
  const year = date.getUTCFullYear();
  const events = [];
  for (let month = -1; month <= 2; month += 1) {
    const cursor = new Date(Date.UTC(year, date.getUTCMonth() + month, 1));
    const epoch = nfpForMonth(cursor.getUTCFullYear(), cursor.getUTCMonth());
    if (epoch > fromEpochSeconds) {
      events.push({
        key: `nfp-${cursor.getUTCFullYear()}-${cursor.getUTCMonth() + 1}`,
        label: 'NFP · emploi américain',
        epochSeconds: epoch,
      });
    }
  }
  return events.sort((a, b) => a.epochSeconds - b.epochSeconds).slice(0, count);
}

/** Renvoie l'annonce en cours si on est dans la fenêtre sensible. */
export function blackoutAt(epochSeconds, minutes = 30) {
  const window = minutes * MINUTE;
  for (const event of upcomingEvents(epochSeconds - 6 * HOUR, 4)) {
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
