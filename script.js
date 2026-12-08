const groupsDiv = document.getElementById("groups");
const participantDiv = document.getElementById("participants");
const participantListDiv = document.getElementById("participantList");
const progressDiv = document.getElementById("progress");
const messageDiv = document.getElementById("message");
const addGroupBtn = document.getElementById("addGroup");
const drawBtn = document.getElementById("draw");
const editBtn = document.getElementById("editGroups");
const lastYearBox = document.getElementById("lastYear");
const editorSection = document.getElementById("editor");

addGroupBtn.addEventListener("click", () => { addGroup(); saveGroups(); });
drawBtn.addEventListener("click", draw);
editBtn.addEventListener("click", showEditor);

const STORAGE_GROUPS = "swapit-groups";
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
    messageTimer = setTimeout(hideMessage, 4000);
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
    hideMessage();
  });

  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.textContent = "Retirer";
  deleteBtn.setAttribute("aria-label", "Retirer ce groupe");
  deleteBtn.className = "deleteGroupBtn";
  deleteBtn.addEventListener("click", () => {
    div.remove();
    saveGroups();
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

/* ---------- Lecture des saisies ---------- */

// Retourne { groupes, previousDraw, nameMap } ou lève une erreur lisible
function parseInputs() {
  const groupes = [];
  const previousDraw = {};
  const nameMap = {};

  getGroupInputs().forEach(input => {
    const entries = input.value.split(/\s*,\s*/).map(e => e.trim()).filter(e => e !== "");
    const group = [];

    entries.forEach(entry => {
      const match = entry.match(/^(.+?)(?:\s*\((.*)\))?$/);
      if (!match) return;

      const originalName = match[1].trim();
      const prevOriginal = match[2]?.trim();
      const normName = normalize(originalName);
      if (!normName) return;

      if (nameMap[normName] !== undefined) {
        const other = nameMap[normName];
        throw new Error(
          other === originalName
            ? `« ${originalName} » apparaît plusieurs fois. Chaque participant ne doit être saisi qu'une seule fois.`
            : `« ${other} » et « ${originalName} » sont considérés comme la même personne. Ajoutez une initiale pour les distinguer (ex. « ${originalName} B. »).`
        );
      }

      nameMap[normName] = originalName;
      group.push(normName);
      if (prevOriginal) previousDraw[normName] = normalize(prevOriginal);
    });

    if (group.length > 0) groupes.push(group);
  });

  // Un tirage précédent qui ne correspond à aucun participant est simplement ignoré
  const unknown = Object.entries(previousDraw)
    .filter(([, r]) => nameMap[r] === undefined)
    .map(([d]) => nameMap[d]);

  return { groupes, previousDraw, nameMap, unknown };
}

/* ---------- Algorithme du tirage ---------- */

/*
 * groupes : tableaux de noms normalisés.
 * Retourne un objet { donneurNormalisé: receveurNormalisé }.
 * 1) On tente d'abord des mélanges uniformes (tous les tirages valides sont équiprobables).
 * 2) Si les contraintes sont très fortes, on bascule sur une recherche exhaustive
 *    (couplage par chemins augmentants) : elle trouve toujours un tirage s'il en existe un.
 */
function secretSanta(groupes, previousDraw = {}) {
  const participants = groupes.flat();
  const n = participants.length;
  if (n < 2) throw new Error("Il faut au moins 2 participants.");

  const groupOf = {};
  groupes.forEach((g, gi) => g.forEach(p => { groupOf[p] = gi; }));

  const allowed = (d, r) =>
    d !== r && groupOf[d] !== groupOf[r] && previousDraw[d] !== r;

  // 1) Échantillonnage uniforme
  for (let essai = 0; essai < 2000; essai++) {
    const receivers = shuffle(participants);
    if (participants.every((d, i) => allowed(d, receivers[i]))) {
      const res = {};
      participants.forEach((d, i) => { res[d] = receivers[i]; });
      return res;
    }
  }

  // 2) Couplage parfait (algorithme de Kuhn) avec ordre aléatoire
  const options = {};
  participants.forEach(d => {
    options[d] = shuffle(participants.filter(r => allowed(d, r)));
  });

  const giverOf = {}; // receveur -> donneur

  function tryAssign(d, visited) {
    for (const r of options[d]) {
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
    if (!tryAssign(d, new Set())) {
      throw new Error(
        "Aucun tirage possible avec ces contraintes. Essayez d'ajouter des participants ou de retirer un tirage de l'an dernier."
      );
    }
  }

  const res = {};
  Object.entries(giverOf).forEach(([r, d]) => { res[d] = r; });
  return res;
}

/* ---------- Lancer le tirage ---------- */

function draw() {
  hideMessage();
  let parsed;
  try {
    parsed = parseInputs();
    const normResult = secretSanta(parsed.groupes, parsed.previousDraw);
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
    // désarmer les autres boutons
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
setupLastYear();
