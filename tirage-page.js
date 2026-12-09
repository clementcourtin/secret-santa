/*
 * SwapIt – « Sur ce téléphone » : on se passe le téléphone pour découvrir son tirage.
 * La page travaille sur un groupe (SwapData) : participants, exclusions, options,
 * et chaque tirage rejoint l'historique du groupe.
 */
const $ = id => document.getElementById(id);
const groupsDiv = $("groups");
const exclusionsDiv = $("exclusions");
const namesDatalist = $("participantNames");
const participantDiv = $("participants");
const participantListDiv = $("participantList");
const progressDiv = $("progress");
const chainHint = $("chainHint");
const messageDiv = $("message");
const editorSection = $("editor");
const editBtn = $("editGroups");
const optNoReciprocal = $("optNoReciprocal");
const optChain = $("optChain");

const REVEAL_DURATION = 3000;
const CONFIRM_DURATION = 3000;

let tirage = {};
let tirageChain = false;

/* ---------- Groupe en cours ---------- */

const params = new URLSearchParams(location.search);
let group = params.get("g") ? SwapData.getGroup(params.get("g")) : null;
let persisted = !!group;
if (!group) {
  // Nouveau groupe : il n'est enregistré qu'au premier participant saisi
  group = { id: `g${Date.now().toString(36)}`, name: SwapData.defaultName(), lines: [], exclusions: [], options: {} };
}

function persist() {
  SwapData.saveGroup(group);
  if (!persisted) {
    persisted = true;
    history.replaceState(null, "", `tirage.html?g=${encodeURIComponent(group.id)}`);
  }
}

function persistIfUseful() {
  if (persisted || group.lines.some(l => l.trim())) persist();
}

/* ---------- Nom du groupe ---------- */

function renderTitle() {
  $("groupTitle").textContent = group.name;
  document.title = `${group.name} – SwapIt`;
}

$("renameGroup").addEventListener("click", () => {
  $("groupTitle").parentElement.classList.add("hidden");
  $("renameForm").classList.remove("hidden");
  $("groupNameInput").value = group.name;
  $("groupNameInput").focus();
  $("groupNameInput").select();
});

$("renameForm").addEventListener("submit", e => {
  e.preventDefault();
  const name = $("groupNameInput").value.trim();
  if (name) {
    group.name = name;
    persistIfUseful();
  }
  $("renameForm").classList.add("hidden");
  $("groupTitle").parentElement.classList.remove("hidden");
  renderTitle();
});

/* ---------- Messages intégrés ---------- */

let messageTimer = null;

function showMessage(text, type = "error") {
  clearTimeout(messageTimer);
  messageDiv.textContent = text;
  messageDiv.className = `message message-${type}`;
  messageDiv.scrollIntoView({ behavior: "smooth", block: "nearest" });
  if (type !== "error") messageTimer = setTimeout(hideMessage, 5000);
}

function hideMessage() {
  clearTimeout(messageTimer);
  messageDiv.className = "message hidden";
  messageDiv.textContent = "";
}

/* ---------- Familles (une ligne chacune) ---------- */

function addGroup(value = "") {
  const div = document.createElement("div");
  div.className = "group";

  const input = document.createElement("input");
  input.type = "text";
  input.placeholder = "Papa (Tom), Maman (Léa)";
  input.value = value;
  input.setAttribute("aria-label", "Membres de la famille, séparés par des virgules");
  input.addEventListener("input", () => {
    saveGroups();
    updateNameSuggestions();
    hideMessage();
  });

  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.textContent = "Retirer";
  deleteBtn.className = "deleteGroupBtn";
  deleteBtn.setAttribute("aria-label", "Retirer cette famille");
  deleteBtn.addEventListener("click", () => {
    div.remove();
    saveGroups();
    updateNameSuggestions();
  });

  div.append(input, deleteBtn);
  groupsDiv.appendChild(div);
  return input;
}

const getGroupInputs = () => [...groupsDiv.querySelectorAll(".group input")];

function saveGroups() {
  group.lines = getGroupInputs().map(i => i.value);
  persistIfUseful();
  renderPreviousInfo();
}

$("addGroup").addEventListener("click", () => { addGroup().focus(); saveGroups(); });

function currentNames() {
  const names = [];
  getGroupInputs().forEach(i => SwapData.parseLine(i.value).forEach(e => names.push(e.name)));
  return names;
}

// Propose les prénoms déjà saisis quand on remplit une exclusion
function updateNameSuggestions() {
  namesDatalist.innerHTML = "";
  [...new Set(currentNames())].forEach(name => {
    const option = document.createElement("option");
    option.value = name;
    namesDatalist.appendChild(option);
  });
}

// Tirages des années précédentes de ce groupe, évités automatiquement
function renderPreviousInfo() {
  const pairs = persisted ? SwapData.previousPairs(group, currentNames()) : [];
  const info = $("previousInfo");
  info.classList.toggle("hidden", pairs.length === 0);
  info.textContent = `✓ ${pairs.length} tirage${pairs.length > 1 ? "s" : ""} des années précédentes de ce groupe ${pairs.length > 1 ? "seront évités" : "sera évité"} automatiquement, en plus des parenthèses.`;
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
  group.exclusions = getExclusionRows().filter(e => e.a.trim() || e.b.trim());
  persistIfUseful();
  renderSummaries();
}

$("addExclusion").addEventListener("click", () => { addExclusion().focus(); saveExclusions(); });

/* ---------- Options ---------- */

function saveOptions() {
  group.options = { noReciprocal: optNoReciprocal.checked, singleChain: optChain.checked };
  persistIfUseful();
  renderSummaries();
}

[optNoReciprocal, optChain].forEach(el => el.addEventListener("change", () => { saveOptions(); hideMessage(); }));

// Résumé affiché sur les sections repliées
function renderSummaries() {
  const n = getExclusionRows().filter(e => e.a.trim() && e.b.trim()).length;
  $("exclusionsSummary").textContent = n ? `${n} exclusion${n > 1 ? "s" : ""}` : "Aucune";
  const opts = [];
  if (optNoReciprocal.checked) opts.push("Pas d'échange croisé");
  if (optChain.checked) opts.push("Grande chaîne");
  $("optionsSummary").textContent = opts.length ? opts.join(" · ") : "Aucune";
}

/* ---------- Lecture des saisies ---------- */

function parseInputs() {
  const groupes = [];
  const previousDraw = {};
  const nameMap = {};

  getGroupInputs().forEach(input => {
    const fam = [];
    SwapData.parseLine(input.value).forEach(({ name, prev }) => {
      const n = normalize(name);
      if (nameMap[n] !== undefined) {
        const other = nameMap[n];
        throw new Error(
          other === name
            ? `« ${name} » apparaît plusieurs fois. Chaque participant ne doit être saisi qu'une seule fois.`
            : `« ${other} » et « ${name} » sont considérés comme la même personne. Ajoutez une initiale pour les distinguer (ex. « ${name} B. »).`
        );
      }
      nameMap[n] = name;
      fam.push(n);
      if (prev) previousDraw[n] = normalize(prev);
    });
    if (fam.length) groupes.push(fam);
  });

  const exclusions = [];
  getExclusionRows().forEach(({ a, b, both }) => {
    if (!a.trim() || !b.trim()) return;
    const na = normalize(a);
    const nb = normalize(b);
    [[a, na], [b, nb]].forEach(([original, n]) => {
      if (nameMap[n] === undefined) {
        throw new Error(`Exclusion : « ${original.trim()} » ne fait partie d'aucune famille. Vérifiez l'orthographe.`);
      }
    });
    if (na === nb) {
      throw new Error(`Exclusion : « ${a.trim()} » apparaît des deux côtés. Choisissez deux personnes différentes.`);
    }
    exclusions.push([na, nb]);
    if (both) exclusions.push([nb, na]);
  });

  // Tirages des années précédentes du groupe : à sens unique
  if (persisted) {
    SwapData.previousPairs(group, Object.values(nameMap)).forEach(([a, b]) => {
      exclusions.push([normalize(a), normalize(b)]);
    });
  }

  return { groupes, previousDraw, exclusions, nameMap };
}

/* ---------- Lancer le tirage ---------- */

function draw() {
  hideMessage();
  const options = { noReciprocal: optNoReciprocal.checked, singleChain: optChain.checked };
  let parsed;
  try {
    parsed = parseInputs();
    const result = secretSanta(parsed.groupes, parsed.previousDraw, parsed.exclusions, options);
    tirage = {};
    Object.entries(result).forEach(([d, r]) => { tirage[parsed.nameMap[d]] = parsed.nameMap[r]; });
  } catch (e) {
    showMessage(e.message, "error");
    return;
  }

  persist();
  SwapData.addHistory({
    groupId: group.id,
    groupName: group.name,
    mode: "classique",
    chain: options.singleChain,
    pairs: Object.entries(tirage)
  });

  tirageChain = options.singleChain;
  chainHint.classList.toggle("hidden", !options.singleChain);
  startSecretMode(parsed.groupes.flat().map(p => parsed.nameMap[p]));
}

$("draw").addEventListener("click", draw);
editBtn.addEventListener("click", showEditor);

// Le meneur peut voir tout le tirage (au cas où quelqu'un oublie)
const recapBtn = $("recapBtn");
const recapTable = $("recapTable");
bindDrawToggle(recapBtn, recapTable, () => ({ pairs: Object.entries(tirage), chain: tirageChain }));

/* ---------- Mode révélation « un par un » ---------- */

function showEditor() {
  closeDrawToggle(recapBtn, recapTable);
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

renderTitle();
(group.lines.length ? group.lines : [""]).forEach(line => addGroup(line));
(group.exclusions || []).forEach(e => addExclusion(e.a || "", e.b || "", e.both !== false));
optNoReciprocal.checked = !!group.options?.noReciprocal;
optChain.checked = !!group.options?.singleChain;
updateNameSuggestions();
renderSummaries();
renderPreviousInfo();
