/*
 * Algorithme de tirage SwapIt, partagé par le mode « un seul téléphone »
 * (script.js) et le mode soirée (live.js).
 */

// Normalisation : minuscules + suppression accents + trim
function normalize(name) {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

// Mélange de Fisher-Yates (vraiment uniforme, contrairement à sort(random))
function shuffle(array) {
  const a = [...array];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const IMPOSSIBLE_MESSAGE =
  "Aucun tirage possible avec ces contraintes. Essayez d'ajouter des participants ou de retirer une contrainte (tirage de l'an dernier, exclusion ou option).";

/*
 * groupes      : tableaux de noms normalisés
 * previousDraw : { donneur: receveur de l'an dernier }
 * exclusions   : liste de paires [donneur, receveur] interdites
 * options      : { noReciprocal, singleChain }
 * Retourne { donneur: receveur }.
 *
 * On tente d'abord des tirages uniformes (tous les résultats valides sont équiprobables),
 * puis, si les contraintes sont très fortes, une recherche exhaustive qui trouve
 * un tirage dès qu'il en existe un.
 */
function secretSanta(groupes, previousDraw = {}, exclusions = [], options = {}) {
  const participants = groupes.flat();
  const n = participants.length;
  if (n < 2) throw new Error("Il faut au moins 2 participants.");
  if (n === 2 && options.noReciprocal) {
    throw new Error("Avec seulement 2 participants, chacun offre forcément à l'autre : désactivez l'option « Pas d'échange croisé ».");
  }

  const groupOf = {};
  groupes.forEach((g, gi) => g.forEach(p => { groupOf[p] = gi; }));
  const forbidden = new Set(exclusions.map(([d, r]) => `${d}\u0000${r}`));

  const allowed = (d, r) =>
    d !== r &&
    groupOf[d] !== groupOf[r] &&
    previousDraw[d] !== r &&
    !forbidden.has(`${d}\u0000${r}`);

  if (options.singleChain) return drawSingleChain(participants, allowed, options);
  return drawPermutation(participants, allowed, options);
}

// Tirage « classique » : chacun offre à une personne, chacun reçoit une fois
function drawPermutation(participants, allowed, options) {
  const isValid = res =>
    participants.every(d => allowed(d, res[d]) && !(options.noReciprocal && res[res[d]] === d));

  // 1) Échantillonnage uniforme
  for (let essai = 0; essai < 3000; essai++) {
    const receivers = shuffle(participants);
    const res = {};
    participants.forEach((d, i) => { res[d] = receivers[i]; });
    if (isValid(res)) return res;
  }

  // 2) Couplage parfait (algorithme de Kuhn) : prouve s'il existe un tirage
  const options_ = {};
  participants.forEach(d => {
    options_[d] = shuffle(participants.filter(r => allowed(d, r)));
  });

  const giverOf = {};
  function tryAssign(d, visited) {
    for (const r of options_[d]) {
      if (visited.has(r)) continue;
      visited.add(r);
      if (giverOf[r] === undefined || tryAssign(giverOf[r], visited)) {
        giverOf[r] = d;
        return true;
      }
    }
    return false;
  }
  for (const d of shuffle(participants)) {
    if (!tryAssign(d, new Set())) throw new Error(IMPOSSIBLE_MESSAGE);
  }

  const matching = {};
  Object.entries(giverOf).forEach(([r, d]) => { matching[d] = r; });
  if (!options.noReciprocal || isValid(matching)) return matching;

  // 3) Sans échange croisé : recherche par retour arrière
  const res = {};
  const taken = new Set();
  const givers = [...participants].sort((a, b) => options_[a].length - options_[b].length);
  let steps = 0;

  function backtrack(i) {
    if (i === givers.length) return true;
    if (++steps > 300000) return false;
    const d = givers[i];
    for (const r of options_[d]) {
      if (taken.has(r) || res[r] === d) continue;
      res[d] = r;
      taken.add(r);
      if (backtrack(i + 1)) return true;
      taken.delete(r);
      delete res[d];
    }
    return false;
  }

  if (backtrack(0)) return res;
  throw new Error(IMPOSSIBLE_MESSAGE);
}

// Tirage « grande chaîne » : une seule boucle qui passe par tout le monde
function drawSingleChain(participants, allowed) {
  const n = participants.length;
  const fromOrder = order => {
    const res = {};
    order.forEach((d, i) => { res[d] = order[(i + 1) % n]; });
    return res;
  };

  // 1) Ordres aléatoires uniformes
  for (let essai = 0; essai < 3000; essai++) {
    const order = shuffle(participants);
    if (order.every((d, i) => allowed(d, order[(i + 1) % n]))) return fromOrder(order);
  }

  // 2) Recherche par retour arrière (cycle hamiltonien)
  const next = {};
  participants.forEach(d => { next[d] = shuffle(participants.filter(r => allowed(d, r))); });

  const start = participants[Math.floor(Math.random() * n)];
  const path = [start];
  const used = new Set([start]);
  let steps = 0;

  function extend() {
    if (path.length === n) return allowed(path[n - 1], start);
    if (++steps > 300000) return false;
    const last = path[path.length - 1];
    // on essaie d'abord les personnes qui ont le moins de possibilités restantes
    const candidates = next[last]
      .filter(r => !used.has(r))
      .sort((a, b) =>
        next[a].filter(x => !used.has(x)).length - next[b].filter(x => !used.has(x)).length
      );
    for (const r of candidates) {
      path.push(r);
      used.add(r);
      if (extend()) return true;
      path.pop();
      used.delete(r);
    }
    return false;
  }

  if (extend()) return fromOrder(path);
  throw new Error(IMPOSSIBLE_MESSAGE);
}
