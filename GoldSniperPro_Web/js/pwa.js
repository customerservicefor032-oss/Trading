/* Compléments PWA : installation, état réseau, mise à jour.
   Module autonome : il ne touche pas à app.js et n'exporte rien. */

const installBtn = document.getElementById('install-btn');
const netBanner = document.getElementById('net-banner');
const updateBanner = document.getElementById('update-banner');
const updateBtn = document.getElementById('update-btn');

/* ---------- 1. Installation ---------- */

let installPrompt = null;

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installPrompt = event;
  if (installBtn) installBtn.hidden = false;
});

if (installBtn) {
  installBtn.addEventListener('click', async () => {
    if (!installPrompt) {
      // Safari iOS ne fournit pas d'invite : on explique le chemin manuel.
      showBanner(netBanner, 'Sur iPhone : Partager → Sur l’écran d’accueil', 6000);
      return;
    }
    installPrompt.prompt();
    try {
      await installPrompt.userChoice;
    } catch {
      /* l'utilisateur a fermé l'invite */
    }
    installPrompt = null;
    installBtn.hidden = true;
  });
}

window.addEventListener('appinstalled', () => {
  if (installBtn) installBtn.hidden = true;
  installPrompt = null;
});

/* ---------- 2. État réseau ---------- */

function refreshNetwork() {
  if (!netBanner) return;
  if (navigator.onLine) {
    netBanner.hidden = true;
  } else {
    netBanner.textContent = 'Hors ligne — dernières données en cache';
    netBanner.hidden = false;
  }
}

window.addEventListener('online', refreshNetwork);
window.addEventListener('offline', refreshNetwork);
refreshNetwork();

/* ---------- 3. Mise à jour ---------- */

let bannerTimer = null;

function showBanner(node, text, ms) {
  if (!node) return;
  if (text) node.firstChild && (node.firstChild.textContent = text);
  node.hidden = false;
  clearTimeout(bannerTimer);
  if (ms) {
    bannerTimer = setTimeout(() => {
      node.hidden = true;
    }, ms);
  }
}

function offerUpdate() {
  if (!updateBanner) return;
  updateBanner.hidden = false;
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistration()
    .then((registration) => {
      if (!registration) return;

      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          // Un nouveau worker est prêt alors qu'un ancien contrôle la page.
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            offerUpdate();
          }
        });
      });

      // Une mise à jour déjà en attente au chargement de la page.
      if (registration.waiting && navigator.serviceWorker.controller) offerUpdate();
    })
    .catch(() => {});

  if (updateBtn) {
    updateBtn.addEventListener('click', () => {
      location.reload();
    });
  }
}
