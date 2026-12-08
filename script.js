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
let tirageChain = false;

document.getElementById("recapBtn").addEventListener("click", () => {
  downloadRecap({ pairs: Object.entries(tirage), chain: tirageChain, label: "Tirage sur un seul téléphone" });
});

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
/* normalize, shuffle et secretSanta sont dans tirage.js */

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

  tirageChain = options.singleChain;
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
