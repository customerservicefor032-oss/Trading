/**
 * Audit des résultats PWA mesurés, modules A et C.
 *
 * Les montants sont en dollars par once : la PWA n'a aucun calcul de lot, donc
 * aucun notionnel. Le R reste la mesure principale, le dollar la suit.
 * Un trade est compté le jour et le mois de sa clôture, en heure de Madagascar.
 */
const DECALAGE_EAT = 3 * 3600;

const dateEat = (epochSeconds) => new Date((Number(epochSeconds) + DECALAGE_EAT) * 1000).toISOString().slice(0, 10);
const nombre = (valeur) => (Number.isFinite(Number(valeur)) ? Number(valeur) : 0);

/** Prépare les entrées clôturées : résultat, dollar par once, jour et mois EAT. */
export function enrichir(entrees = []) {
  return (entrees || [])
    .filter((e) => e && e.statut !== 'en cours')
    .map((e) => {
      const resultatR = nombre(e.resultatR);
      const risque = nombre(e.riskDistance);
      const quand = nombre(e.closLe) || nombre(e.epochBougie);
      const jourEat = quand ? dateEat(quand) : '';
      return {
        direction: e.direction,
        statut: e.statut,
        resultatR,
        netDollar: resultatR * risque,
        jourEat,
        moisEat: jourEat.slice(0, 7),
        quand,
      };
    })
    .sort((a, b) => a.quand - b.quand);
}

function agreger(liste) {
  const n = liste.length;
  const gagnants = liste.filter((t) => t.resultatR > 0).length;
  const perdants = liste.filter((t) => t.resultatR < 0).length;
  const netR = liste.reduce((somme, t) => somme + t.resultatR, 0);
  const netDollar = liste.reduce((somme, t) => somme + t.netDollar, 0);
  const gains = liste.filter((t) => t.netDollar > 0).reduce((somme, t) => somme + t.netDollar, 0);
  const pertes = Math.abs(liste.filter((t) => t.netDollar < 0).reduce((somme, t) => somme + t.netDollar, 0));
  let profitFactor = null;
  if (pertes > 0) profitFactor = gains / pertes;
  else if (gains > 0) profitFactor = Infinity;
  return {
    n,
    gagnants,
    perdants,
    breakeven: n - gagnants - perdants,
    winrate: n ? (gagnants / n) * 100 : null,
    netR,
    netDollar,
    profitFactor,
  };
}

/** Plus longue série de pertes consécutives. */
export function plusLongueSerieDePertes(liste) {
  let courant = 0;
  let pire = 0;
  for (const trade of liste) {
    if (trade.resultatR < 0) {
      courant += 1;
      pire = Math.max(pire, courant);
    } else {
      courant = 0;
    }
  }
  return pire;
}

/** Drawdown maximal en R, du plus haut cumulé au plus bas suivant. */
export function drawdownMaxR(liste) {
  let cumul = 0;
  let sommet = 0;
  let pire = 0;
  for (const trade of liste) {
    cumul += trade.resultatR;
    sommet = Math.max(sommet, cumul);
    pire = Math.min(pire, cumul - sommet);
  }
  return Math.abs(pire);
}

const clePlusPetit = (liste, champ) => liste.reduce((pire, e) => (!pire || e[champ] < pire[champ] ? e : pire), null);
const clePlusGrand = (liste, champ) => liste.reduce((meilleur, e) => (!meilleur || e[champ] > meilleur[champ] ? e : meilleur), null);

export function rapportAudit(entrees = []) {
  const trades = enrichir(entrees);

  const jours = new Map();
  const mois = new Map();
  for (const trade of trades) {
    if (!trade.jourEat) continue;
    if (!jours.has(trade.jourEat)) jours.set(trade.jourEat, []);
    jours.get(trade.jourEat).push(trade);
    if (!mois.has(trade.moisEat)) mois.set(trade.moisEat, []);
    mois.get(trade.moisEat).push(trade);
  }

  const parJour = [...jours.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([jour, liste]) => ({ jour, ...agreger(liste) }));

  const parMois = [...mois.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([moisEat, liste]) => {
      const agregat = agreger(liste);
      const pireJour = clePlusPetit(parJour.filter((j) => j.jour.startsWith(moisEat)), 'netR');
      return {
        mois: moisEat,
        ...agregat,
        pireJour: pireJour ? pireJour.jour : null,
        pireJourNetR: pireJour ? pireJour.netR : null,
        plusLongueSerie: plusLongueSerieDePertes(liste),
      };
    });

  const total = agreger(trades);
  const moisPositifs = parMois.filter((m) => m.netR > 0).length;
  const moisNegatifs = parMois.filter((m) => m.netR < 0).length;
  const pireMois = clePlusPetit(parMois, 'netR');
  const meilleurMois = clePlusGrand(parMois, 'netR');

  return {
    trades,
    parJour,
    parMois,
    total: {
      ...total,
      drawdownMaxR: drawdownMaxR(trades),
      plusLongueSerieDePertes: plusLongueSerieDePertes(trades),
      moisPositifs,
      moisNegatifs,
      pireMois: pireMois ? pireMois.mois : null,
      pireMoisNetR: pireMois ? pireMois.netR : null,
      meilleurMois: meilleurMois ? meilleurMois.mois : null,
      meilleurMoisNetR: meilleurMois ? meilleurMois.netR : null,
    },
    buy: agreger(trades.filter((t) => t.direction === 'BUY')),
    sell: agreger(trades.filter((t) => t.direction === 'SELL')),
  };
}
