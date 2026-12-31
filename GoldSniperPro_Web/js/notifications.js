/**
 * Notifications des modules A et C.
 *
 * Une seule par signal, jamais rétroactive, jamais si la découverte du signal
 * arrive plus de quinze minutes après sa confirmation.
 * La permission n'est demandée qu'au premier clic sur un onglet de module,
 * jamais au chargement.
 */
const CLE_ENVOYEES = 'om-notif-envoyees';
const PLAFOND_HISTORIQUE = 200;

export const FRAICHEUR_SECONDES = 15 * 60;
const TOLERANCE_AVANCE = 60;

export function cleNotif(module, type, epochConfirmation) {
  return `${module}|${type}|${Number(epochConfirmation)}`;
}

/** Le signal est-il encore assez frais pour être annoncé ? */
export function estFrais(epochConfirmation, maintenant, tolerance = FRAICHEUR_SECONDES) {
  const confirmation = Number(epochConfirmation);
  const instant = Number(maintenant);
  if (!Number.isFinite(confirmation) || !Number.isFinite(instant)) return false;
  const ecart = instant - confirmation;
  return ecart >= -TOLERANCE_AVANCE && ecart <= tolerance;
}

function lireEnvoyees() {
  try {
    const brut = JSON.parse(localStorage.getItem(CLE_ENVOYEES) || '[]');
    return Array.isArray(brut) ? brut : [];
  } catch {
    return [];
  }
}

export function notifDejaEnvoyee(cle) {
  return Boolean(cle) && lireEnvoyees().includes(cle);
}

export function marquerNotif(cle) {
  if (!cle) return;
  const liste = lireEnvoyees();
  if (liste.includes(cle)) return;
  liste.push(cle);
  localStorage.setItem(CLE_ENVOYEES, JSON.stringify(liste.slice(-PLAFOND_HISTORIQUE)));
}

export function construireTexte({ module, type, direction, entry, sl, tp, exitRef, resultatR } = {}) {
  const prix = (valeur) => (Number.isFinite(Number(valeur)) ? Number(valeur).toFixed(2) : '—');
  if (module === 'ASIAN_RANGE_A') {
    return {
      titre: 'Module A · ASIAN RANGE',
      corps: `${direction} · entrée ${prix(entry)} · SL ${prix(sl)} · TP ${prix(tp)}`,
    };
  }
  if (type === 'SORTIE') {
    const resultat = Number(resultatR);
    return {
      titre: 'Module C · sortie Donchian 10',
      corps: `${direction} clôturée à ${prix(exitRef)} · ${Number.isFinite(resultat) && resultat >= 0 ? '+' : ''}${Number.isFinite(resultat) ? resultat.toFixed(2) : '—'} R brut`,
    };
  }
  return {
    titre: 'Module C · TURTLE H4',
    corps: `${direction} · entrée ${prix(entry)} · SL ${prix(sl)} · sortie Donchian 10, aucun TP`,
  };
}

/**
 * Envoie la notification si la permission est accordée et si la clé n'a jamais
 * été annoncée. Retourne false sans rien changer si ce n'est pas le cas.
 */
export function envoyer(titre, corps, cle) {
  if (typeof Notification === 'undefined') return false;
  if (Notification.permission !== 'granted') return false;
  if (!cle || notifDejaEnvoyee(cle)) return false;
  marquerNotif(cle);
  const options = { body: corps, tag: cle, icon: './icons/icon-192.png', badge: './icons/icon-192.png' };
  const service = globalThis.navigator && globalThis.navigator.serviceWorker;
  if (service && service.ready) {
    service.ready.then((enregistrement) => enregistrement.showNotification(titre, options)).catch(() => {});
    return true;
  }
  try {
    new Notification(titre, options);
    return true;
  } catch {
    return false;
  }
}

export function oublierNotifications() {
  localStorage.removeItem(CLE_ENVOYEES);
}
