/**
 * Sessions de marché calculées en heure de New York, heure d'été et d'hiver
 * gérées par le fuseau America/New_York (pas de décalage codé en dur).
 */

export const SESSIONS = {
  ASIE: 'Asie',
  LONDRES: 'Londres',
  NEWYORK: 'New York',
  FERME: 'Fermé',
};

export const NY_SESSION = { startHour: 8, endHour: 17 };

const TIME_ZONE = 'America/New_York';
let formatter = null;

function nyParts(epochSeconds) {
  formatter ||= new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(new Date(epochSeconds * 1000));
  const read = (type) => parts.find((part) => part.type === type)?.value;
  return {
    weekday: read('weekday'),
    // Minuit peut sortir en « 24 » selon les moteurs.
    hour: Number(read('hour')) % 24,
    minute: Number(read('minute')),
  };
}

let dayFormatter = null;

/** Date civile de New York (AAAA-MM-JJ) : sert à découper la journée de trading. */
export function nyDayKey(epochSeconds) {
  dayFormatter ||= new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return dayFormatter.format(new Date(epochSeconds * 1000));
}

/** Heure locale de New York, pour l'affichage et les tests. */
export function nyClock(epochSeconds) {
  return nyParts(epochSeconds);
}

export function sessionOf(epochSeconds) {
  const { weekday, hour } = nyParts(epochSeconds);
  if (weekday === 'Sat') return SESSIONS.FERME;
  if (weekday === 'Sun' && hour < 17) return SESSIONS.FERME;
  if (weekday === 'Fri' && hour >= 17) return SESSIONS.FERME;
  if (hour >= NY_SESSION.startHour && hour < NY_SESSION.endHour) return SESSIONS.NEWYORK;
  if (hour >= 3 && hour < NY_SESSION.startHour) return SESSIONS.LONDRES;
  return SESSIONS.ASIE;
}

export function isNewYorkSession(epochSeconds) {
  return sessionOf(epochSeconds) === SESSIONS.NEWYORK;
}

/** Texte lisible : « 14:35 heure de New York ». */
export function nyLabel(epochSeconds) {
  const { weekday, hour, minute } = nyParts(epochSeconds);
  const days = { Sun: 'dim.', Mon: 'lun.', Tue: 'mar.', Wed: 'mer.', Thu: 'jeu.', Fri: 'ven.', Sat: 'sam.' };
  return `${days[weekday] || weekday} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} NY`;
}
