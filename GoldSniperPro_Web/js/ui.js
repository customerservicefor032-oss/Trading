/* Utilitaires d'interface : purs, sans DOM, testables hors navigateur.
   Aucun calcul de signal, de score, de niveau ou de lot ici. */

/* Seuils de fraîcheur de la cotation. */
export const FRESH_OK_MS = 5000;
export const FRESH_STALE_MS = 20000;

/**
 * Lit un nombre saisi à la française ("10,5") ou à l'anglaise ("10.5").
 * Retourne { value, error } : error est un texte court, ou null si la valeur est bonne.
 */
export function parseNumber(raw, { min = -Infinity, max = Infinity, integer = false, label = 'Valeur' } = {}) {
  const text = String(raw ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (text === '') return { value: null, error: `${label} : valeur vide` };

  const value = Number(text);
  if (!Number.isFinite(value)) return { value: null, error: `${label} : nombre attendu` };
  if (integer && !Number.isInteger(value)) return { value: null, error: `${label} : nombre entier attendu` };

  if (value < min || value > max) {
    const bounds = Number.isFinite(min) && Number.isFinite(max)
      ? `entre ${min} et ${max}`
      : Number.isFinite(min) ? `au moins ${min}` : `au plus ${max}`;
    return { value: null, error: `${label} : ${bounds}` };
  }

  return { value, error: null };
}

export function ageLabel(ageMs) {
  if (!Number.isFinite(ageMs) || ageMs < 0) return '—';
  const seconds = Math.floor(ageMs / 1000);
  if (seconds < 60) return `il y a ${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `il y a ${minutes} min`;
  return `il y a ${Math.floor(minutes / 60)} h`;
}

/** 'fresh' (< 5 s), 'warn' (5-20 s), 'stale' (> 20 s ou inconnu). */
export function freshnessLevel(ageMs) {
  if (!Number.isFinite(ageMs) || ageMs < 0) return 'stale';
  if (ageMs < FRESH_OK_MS) return 'fresh';
  if (ageMs < FRESH_STALE_MS) return 'warn';
  return 'stale';
}

export function isLive(connected, ageMs) {
  return Boolean(connected) && Number.isFinite(ageMs) && ageMs >= 0 && ageMs < FRESH_STALE_MS;
}

/** Socket sensée être ouverte mais muette : la connexion est morte. */
export function isStalled(connected, ageMs) {
  if (!connected) return false;
  return !Number.isFinite(ageMs) || ageMs < 0 || ageMs >= FRESH_STALE_MS;
}

export function clearMessage(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (!n) return 'Le journal est déjà vide.';
  return `Supprimer ${n} entrée${n > 1 ? 's' : ''} du journal ? `
    + 'Le suivi des trades et les compteurs de refus seront aussi effacés. Action définitive.';
}

/** Nom de fichier horodaté : journal-gsp-2026-12-25-1432.csv */
export function stampName(extension, date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}`;
  return `journal-gsp-${day}-${time}.${extension}`;
}

/**
 * Exporte un contenu en essayant successivement : partage natif, téléchargement, presse-papiers.
 * Chaque tentative est injectée pour rester testable. notify(kind) est toujours appelé.
 * Retourne 'share' | 'download' | 'clipboard' | 'abort' | 'failed'.
 */
export async function exportContent({ count, share, download, clipboard, notify, log = () => {} }) {
  const label = `${count} entrée${count > 1 ? 's' : ''}`;

  if (share) {
    try {
      await share();
      notify(`Export partagé : ${label}.`, 'ok');
      return 'share';
    } catch (error) {
      if (error && error.name === 'AbortError') {
        notify('Export annulé.', 'warn');
        return 'abort';
      }
      log(`Partage impossible : ${error && error.message}`);
    }
  }

  if (download) {
    try {
      download();
      notify(`Téléchargement lancé : ${label}.`, 'ok');
      return 'download';
    } catch (error) {
      log(`Téléchargement impossible : ${error && error.message}`);
    }
  }

  if (clipboard) {
    try {
      await clipboard();
      notify(`${label} copiées dans le presse-papiers.`, 'ok');
      return 'clipboard';
    } catch (error) {
      log(`Presse-papiers impossible : ${error && error.message}`);
    }
  }

  notify('Export impossible : partage, téléchargement et presse-papiers refusés.', 'bad');
  return 'failed';
}
