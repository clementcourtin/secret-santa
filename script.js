const groupsDiv = document.getElementById("groups");
const exclusionsDiv = document.getElementById("exclusions");
const namesDatalist = document.getElementById("participantNames");
const participantDiv = document.getElementById("participants");
const participantListDiv = document.getElementById("participantList");
const progressDiv = document.getElementById("progress");
const chainHint = document.getElementById("chainHint");
const messageDiv = document.getElementById("message");
const addGroupBtn = document.getElementById("addGroup");
const addExclusionBtn = document.getElementById("addExclusion");
const drawBtn = document.getElementById("draw");
const editBtn = document.getElementById("editGroups");
const lastYearBox = document.getElementById("lastYear");
const editorSection = document.getElementById("editor");
const optNoReciprocal = document.getElementById("optNoReciprocal");
const optChain = document.getElementById("optChain");

addGroupBtn.addEventListener("click", () => { addGroup().focus(); saveGroups(); });
addExclusionBtn.addEventListener("click", () => { addExclusion().focus(); saveExclusions(); });
drawBtn.addEventListener("click", draw);
editBtn.addEventListener("click", showEditor);
[optNoReciprocal, optChain].forEach(el => el.addEventListener("change", () => {
  saveOptions();
  hideMessage();
}));

const STORAGE_GROUPS = "swapit-groups";
const STORAGE_EXCLUSIONS = "swapit-exclusions";
const STORAGE_OPTIONS = "swapit-options";
const STORAGE_LAST_DRAW = "swapit-last-draw";
const REVEAL_DURATION = 3000;
const CONFIRM_DURATION = 3000;

let tirage = {};

/* ---------- Stockage local (protégé : peut être indisponible) ---------- */

function storageGet(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    /* stockage indisponible (navigation privée, etc.) : on ignore */
  }
}

/* ---------- Messages intégrés (remplacent alert) ---------- */

let messageTimer = null;

function showMessage(text, type = "error") {
  clearTimeout(messageTimer);
  messageDiv.textContent = text;
  messageDiv.className = `message message-${type}`;
  messageDiv.scrollIntoView({ behavior: "smooth", block: "nearest" });
  if (type !== "error") {
    messageTimer = setTimeout(hideMessage, 5000);
  }
}

function hideMessage() {
  clearTimeout(messageTimer);
  messageDiv.className = "message hidden";
  messageDiv.textContent = "";
}

/* ---------- Utilitaires ---------- */

// Normalisation : minuscules + suppression accents + trim
function normalize(name) {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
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

// Découpe "Papa (Tom), Maman" en [{ name: "Papa", prev: "Tom" }, { name: "Maman" }]
function parseGroupValue(value) {
  return value
    .split(/\s*,\s*/)
    .map(e => e.trim())
    .filter(e => e !== "")
    .map(entry => {
      const match = entry.match(/^(.+?)(?:\s*\((.*)\))?$/);
      return match ? { name: match[1].trim(), prev: match[2]?.trim() || "" } : null;
    })
    .filter(e => e && normalize(e.name) !== "");
}

/* ---------- Gestion des groupes ---------- */

function addGroup(value = "") {
  const div = document.createElement("div");
  div.className = "group";

  const input = document.createElement("input");
  input.type = "text";
  input.placeholder = "Papa (Maman), Maman";
  input.value = value;
  input.setAttribute("aria-label", "Membres du groupe, séparés par des virgules");
  input.addEventListener("input", () => {
    saveGroups();
    updateNameSuggestions();
    hideMessage();
  });

  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.textContent = "Retirer";
  deleteBtn.className = "deleteGroupBtn";
  deleteBtn.setAttribute("aria-label", "Retirer ce groupe");
  deleteBtn.addEventListener("click", () => {
    div.remove();
    saveGroups();
    updateNameSuggestions();
  });

  div.appendChild(input);
  div.appendChild(deleteBtn);
  groupsDiv.appendChild(div);
  return input;
}

function getGroupInputs() {
  return [...groupsDiv.querySelectorAll(".group input")];
}

function saveGroups() {
  storageSet(STORAGE_GROUPS, getGroupInputs().map(i => i.value));
}

function loadGroups() {
  const saved = storageGet(STORAGE_GROUPS);
  if (Array.isArray(saved)) {
    saved.forEach(v => addGroup(typeof v === "string" ? v : ""));
  }
}

// Propose les prénoms déjà saisis quand on remplit une exclusion
function updateNameSuggestions() {
  const names = [];
  getGroupInputs().forEach(input => {
    parseGroupValue(input.value).forEach(e => names.push(e.name));
  });
  namesDatalist.innerHTML = "";
  [...new Set(names)].forEach(name => {
    const option = document.createElement("option");
    option.value = name;
    namesDatalist.appendChild(option);
  });
}

/* ---------- Gestion des exclusions ---------- */

function setDirection(btn, both) {
  btn.dataset.both = both ? "1" : "0";
  btn.textContent = both ? "↔" : "→";
  btn.setAttribute(
    "aria-label",
    both ? "Dans les deux sens (toucher pour un seul sens)" : "Dans un seul sens (toucher pour les deux sens)"
  );
  btn.title = both ? "Ne se piochent pas entre eux" : "Le premier ne pioche pas le second";
}

function addExclusion(a = "", b = "", both = true) {
  const row = document.createElement("div");
  row.className = "exclusion";

  const makeInput = (value, label) => {
    const input = document.createElement("input");
    input.type = "text";
    input.value = value;
    input.placeholder = "Prénom";
    input.setAttribute("list", "participantNames");
    input.setAttribute("aria-label", label);
    input.autocomplete = "off";
    input.addEventListener("input", () => { saveExclusions(); hideMessage(); });
    return input;
  };

  const inputA = makeInput(a, "Personne qui ne doit pas piocher");
  const inputB = makeInput(b, "Personne à ne pas piocher");

  const dirBtn = document.createElement("button");
  dirBtn.type = "button";
  dirBtn.className = "directionBtn";
  setDirection(dirBtn, both);
  dirBtn.addEventListener("click", () => {
    setDirection(dirBtn, dirBtn.dataset.both !== "1");
    saveExclusions();
  });

  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "deleteExclusionBtn";
  deleteBtn.textContent = "×";
  deleteBtn.setAttribute("aria-label", "Retirer cette exclusion");
  deleteBtn.addEventListener("click", () => {
    row.remove();
    saveExclusions();
  });

  row.append(inputA, dirBtn, inputB, deleteBtn);
  exclusionsDiv.appendChild(row);
  return inputA;
}

function getExclusionRows() {
  return [...exclusionsDiv.querySelectorAll(".exclusion")].map(row => {
    const [a, b] = row.querySelectorAll("input");
    return { a: a.value, b: b.value, both: row.querySelector(".directionBtn").dataset.both === "1" };
  });
}

function saveExclusions() {
  storageSet(STORAGE_EXCLUSIONS, getExclusionRows());
}

function loadExclusions() {
  const saved = storageGet(STORAGE_EXCLUSIONS);
  if (Array.isArray(saved)) {
    saved.forEach(e => addExclusion(e.a || "", e.b || "", e.both !== false));
  }
}

/* ---------- Options ---------- */

function saveOptions() {
  storageSet(STORAGE_OPTIONS, {
    noReciprocal: optNoReciprocal.checked,
    singleChain: optChain.checked
  });
}

function loadOptions() {
  const saved = storageGet(STORAGE_OPTIONS) || {};
  optNoReciprocal.checked = !!saved.noReciprocal;
  optChain.checked = !!saved.singleChain;
}

/* ---------- Lecture des saisies ---------- */

// Retourne { groupes, previousDraw, exclusions, nameMap, unknown } ou lève une erreur lisible
function parseInputs() {
  const groupes = [];
  const previousDraw = {};
  const nameMap = {};

  getGroupInputs().forEach(input => {
    const group = [];

    parseGroupValue(input.value).forEach(({ name, prev }) => {
      const normName = normalize(name);

      if (nameMap[normName] !== undefined) {
        const other = nameMap[normName];
        throw new Error(
          other === name
            ? `« ${name} » apparaît plusieurs fois. Chaque participant ne doit être saisi qu'une seule fois.`
            : `« ${other} » et « ${name} » sont considérés comme la même personne. Ajoutez une initiale pour les distinguer (ex. « ${name} B. »).`
        );
      }

      nameMap[normName] = name;
      group.push(normName);
      if (prev) previousDraw[normName] = normalize(prev);
    });

    if (group.length > 0) groupes.push(group);
  });

  // Un tirage précédent qui ne correspond à aucun participant est simplement ignoré
  const unknown = Object.entries(previousDraw)
    .filter(([, r]) => nameMap[r] === undefined)
    .map(([d]) => nameMap[d]);

  // Exclusions : les lignes incomplètes sont ignorées, les noms inconnus signalés
  const exclusions = [];
  getExclusionRows().forEach(({ a, b, both }) => {
    if (!a.trim() || !b.trim()) return;
    const na = normalize(a);
    const nb = normalize(b);
    [[a, na], [b, nb]].forEach(([original, norm]) => {
      if (nameMap[norm] === undefined) {
        throw new Error(`Exclusion : « ${original.trim()} » ne fait partie d'aucun groupe. Vérifiez l'orthographe.`);
      }
    });
    if (na === nb) {
      throw new Error(`Exclusion : « ${a.trim()} » apparaît des deux côtés. Choisissez deux personnes différentes.`);
    }
    exclusions.push([na, nb]);
    if (both) exclusions.push([nb, na]);
  });

  return { groupes, previousDraw, exclusions, nameMap, unknown };
}

/* ---------- Algorithme du tirage ---------- */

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

/* ---------- Lancer le tirage ---------- */

function draw() {
  hideMessage();
  let parsed;
  const options = { noReciprocal: optNoReciprocal.checked, singleChain: optChain.checked };
  try {
    parsed = parseInputs();
    const normResult = secretSanta(parsed.groupes, parsed.previousDraw, parsed.exclusions, options);
    tirage = {};
    Object.entries(normResult).forEach(([d, r]) => {
      tirage[parsed.nameMap[d]] = parsed.nameMap[r];
    });
  } catch (e) {
    showMessage(e.message, "error");
    return;
  }

  // On garde le tirage pour le proposer comme « tirage précédent » l'an prochain
  storageSet(STORAGE_LAST_DRAW, { year: new Date().getFullYear(), draw: tirage });

  chainHint.classList.toggle("hidden", !options.singleChain);
  startSecretMode(parsed.groupes.flat().map(p => parsed.nameMap[p]));

  if (parsed.unknown.length > 0) {
    showMessage(
      `Tirage de l'an dernier ignoré pour : ${parsed.unknown.join(", ")} (nom entre parenthèses introuvable).`,
      "info"
    );
  }
}

/* ---------- Tirage de l'année précédente ---------- */

function setupLastYear() {
  const saved = storageGet(STORAGE_LAST_DRAW);
  const currentYear = new Date().getFullYear();
  if (!saved || !saved.draw || !(saved.year < currentYear)) return;

  lastYearBox.querySelector(".lastYearText").textContent =
    `Vous avez fait un tirage en ${saved.year} sur cet appareil.`;
  lastYearBox.classList.remove("hidden");

  lastYearBox.querySelector("button").addEventListener("click", () => {
    const previous = {};
    Object.entries(saved.draw).forEach(([d, r]) => { previous[normalize(d)] = r; });

    let added = 0;
    getGroupInputs().forEach(input => {
      const parts = input.value.split(/\s*,\s*/).filter(e => e.trim() !== "");
      input.value = parts.map(entry => {
        if (/\(.*\)/.test(entry)) return entry.trim(); // déjà renseigné
        const prev = previous[normalize(entry)];
        if (!prev) return entry.trim();
        added++;
        return `${entry.trim()} (${prev})`;
      }).join(", ");
    });
    saveGroups();
    lastYearBox.classList.add("hidden");
    showMessage(
      added > 0
        ? `Tirage de ${saved.year} ajouté pour ${added} participant${added > 1 ? "s" : ""}.`
        : `Aucun participant actuel ne figurait dans le tirage de ${saved.year}.`,
      "info"
    );
  });
}

/* ---------- Mode révélation « un par un » ---------- */

function showEditor() {
  editorSection.classList.remove("hidden");
  editBtn.classList.add("hidden");
  participantDiv.classList.add("hidden"); // on masque l'ancien tirage
  participantListDiv.innerHTML = "";
  tirage = {};
  hideMessage();
}

function startSecretMode(names) {
  editorSection.classList.add("hidden");
  editBtn.classList.remove("hidden");
  participantDiv.classList.remove("hidden");
  lastYearBox.classList.add("hidden");

  participantListDiv.innerHTML = "";
  names.forEach(name => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "participantBtn";
    btn.dataset.name = name;

    const front = document.createElement("div");
    front.className = "front";
    setFront(front, name);

    const back = document.createElement("div");
    back.className = "back";
    back.setAttribute("aria-live", "polite");

    btn.appendChild(front);
    btn.appendChild(back);
    btn.addEventListener("click", () => onParticipantClick(btn));
    participantListDiv.appendChild(btn);
  });

  updateProgress();
  participantDiv.scrollIntoView({ behavior: "smooth", block: "start" });
}

// 1er appui : demande de confirmation ; 2e appui : révélation
function onParticipantClick(btn) {
  if (btn.classList.contains("flipped")) return;
  const name = btn.dataset.name;
  const front = btn.querySelector(".front");

  if (!btn.classList.contains("armed")) {
    participantListDiv.querySelectorAll(".participantBtn.armed").forEach(disarm);
    btn.classList.add("armed");
    setFront(front, name, "C'est toi ? Touche encore");
    btn._armTimer = setTimeout(() => disarm(btn), CONFIRM_DURATION);
    return;
  }

  disarm(btn);
  revealRecipientFlip(btn);
}

function disarm(btn) {
  clearTimeout(btn._armTimer);
  btn.classList.remove("armed");
  setFront(
    btn.querySelector(".front"),
    btn.dataset.name,
    btn.classList.contains("seen") ? "✓ déjà vu" : ""
  );
}

// Contenu de la face avant d'une étiquette : prénom + petite mention facultative
function setFront(front, name, note = "") {
  front.textContent = name;
  if (note) {
    const small = document.createElement("small");
    small.textContent = note;
    front.appendChild(small);
  }
}

function revealRecipientFlip(btn) {
  const back = btn.querySelector(".back");
  back.textContent = "";
  const label = document.createElement("small");
  label.textContent = "tu offres à";
  back.appendChild(label);
  back.appendChild(document.createTextNode(tirage[btn.dataset.name]));
  btn.classList.add("flipped");

  setTimeout(() => {
    btn.classList.remove("flipped");
    back.textContent = "";
    btn.classList.add("seen");
    disarm(btn);
    updateProgress();
  }, REVEAL_DURATION);
}

function updateProgress() {
  const all = participantListDiv.querySelectorAll(".participantBtn").length;
  const seen = participantListDiv.querySelectorAll(".participantBtn.seen").length;
  progressDiv.textContent =
    seen === all && all > 0
      ? "🎉 Tout le monde a vu son tirage !"
      : `${seen} / ${all} ont vu leur tirage`;
}

/* ---------- Démarrage ---------- */

loadGroups();
loadExclusions();
loadOptions();
updateNameSuggestions();
setupLastYear();
