/*
 * SwapIt – mode soirée
 * Le meneur crée une partie, chacun la rejoint sur son téléphone, le meneur range
 * les familles et lance le tirage : tout le monde découvre son résultat en même temps.
 *
 * Confidentialité : chaque téléphone crée une paire de clés. Le meneur chiffre le
 * résultat de chacun avec la clé publique de son destinataire ; seul le bon téléphone
 * peut le lire. La base ne contient jamais le tirage en clair. Seul le téléphone
 * du meneur en garde une copie locale, pour pouvoir consulter le tirage complet.
 *
 * Structure de la base (rooms/{CODE}) :
 *   host, createdAt, status ("lobby" | "drawn"), hostOnly, drawAt, chain
 *   players/{uid}: { name, prev, pub, joinedAt }  (prev : identifiants des personnes
 *                  piochées les années précédentes, séparés par des virgules)  (pub = "manual" : ajouté par le
 *                  meneur, sans téléphone ; son tirage s'affiche chez le meneur)
 *   config: { families: {uid: n}, exclusions: {id: {a, b, both}}, options: {...} }
 *   results/{uid}: { epk, iv, ct }
 *   seen/{uid}: true
 */
import { connectBackend } from "./live-backend.js";

const $ = id => document.getElementById(id);
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // sans I ni O, faciles à confondre
const COUNTDOWN_MS = 4000;

let backend = null;
let code = null;
let room = null;
let unsubscribe = null;
let editingMe = false;
let resultStarted = false;
let lastHostRender = "";

/* ---------- Écrans ---------- */

const screens = ["screenConnecting", "screenHome", "screenJoin", "screenWaiting", "screenHost", "screenHostDone", "screenResult", "screenMissed"];

function show(id) {
  screens.forEach(s => $(s).classList.toggle("hidden", s !== id));
}

function setRoomCodeLabels() {
  document.querySelectorAll(".roomCode").forEach(el => { el.textContent = code; });
}

function showMissed(title, text) {
  $("missedTitle").textContent = title;
  $("missedText").textContent = text;
  show("screenMissed");
}

/* ---------- Stockage local ---------- */

// ?test : stockage par onglet, pour simuler plusieurs téléphones dans un même navigateur
const storage = new URLSearchParams(location.search).has("test") ? sessionStorage : localStorage;
const store = {
  get(key) {
    try { return JSON.parse(storage.getItem(key)); } catch (e) { return null; }
  },
  set(key, value) {
    try { storage.setItem(key, JSON.stringify(value)); } catch (e) { /* ignoré */ }
  }
};

/* ---------- Chiffrement (WebCrypto, ECDH P-256 + AES-GCM) ---------- */

const ECDH = { name: "ECDH", namedCurve: "P-256" };
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = str => Uint8Array.from(atob(str), c => c.charCodeAt(0));

async function getMyKeys() {
  const key = `swapit-live-keys-${code}-${backend.uid}`;
  let saved = store.get(key);
  if (!saved) {
    const pair = await crypto.subtle.generateKey(ECDH, true, ["deriveKey"]);
    saved = {
      pub: await crypto.subtle.exportKey("jwk", pair.publicKey),
      priv: await crypto.subtle.exportKey("jwk", pair.privateKey)
    };
    store.set(key, saved);
  }
  return saved;
}

async function encryptFor(pubJwkString, text) {
  const pub = await crypto.subtle.importKey("jwk", JSON.parse(pubJwkString), ECDH, false, []);
  const eph = await crypto.subtle.generateKey(ECDH, true, ["deriveKey"]);
  const aes = await crypto.subtle.deriveKey({ name: "ECDH", public: pub }, eph.privateKey,
    { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aes, new TextEncoder().encode(text));
  return {
    epk: JSON.stringify(await crypto.subtle.exportKey("jwk", eph.publicKey)),
    iv: b64(iv),
    ct: b64(ct)
  };
}

async function decryptMine(result) {
  const keys = store.get(`swapit-live-keys-${code}-${backend.uid}`);
  if (!keys) throw new Error("no-key");
  const priv = await crypto.subtle.importKey("jwk", keys.priv, ECDH, false, ["deriveKey"]);
  const epk = await crypto.subtle.importKey("jwk", JSON.parse(result.epk), ECDH, false, []);
  const aes = await crypto.subtle.deriveKey({ name: "ECDH", public: epk }, priv,
    { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(result.iv) }, aes, unb64(result.ct));
  return new TextDecoder().decode(plain);
}

/* ---------- Démarrage ---------- */

async function init() {
  show("screenConnecting");
  try {
    backend = await connectBackend();
  } catch (e) {
    $("screenConnecting").querySelector(".status-line").textContent =
      e.message.startsWith("Le mode") ? e.message : "Connexion impossible. Vérifiez votre connexion internet puis rechargez la page.";
    return;
  }
  route();
  window.addEventListener("hashchange", route);
}

function route() {
  const hash = location.hash.replace("#", "").toUpperCase();
  if (/^[A-Z]{4}$/.test(hash)) {
    if (hash !== code) enterRoom(hash);
  } else {
    leaveRoom();
    renderLedParties();
    renderMyDraws();
    show("screenHome");
  }
}

function leaveRoom() {
  if (unsubscribe) unsubscribe();
  unsubscribe = null;
  code = null;
  room = null;
  resultStarted = false;
  lastHostRender = "";
}

/* ---------- Accueil ---------- */

// « Mes tirages » : ce que ce téléphone a pioché, pour les étourdis
function renderMyDraws() {
  const history = (store.get(HISTORY_KEY) || []).slice().reverse();
  $("myDraws").classList.toggle("hidden", history.length === 0);
  const list = $("myDrawsList");
  list.innerHTML = "";
  history.slice(0, 10).forEach((h, i) => {
    const li = document.createElement("li");
    li.className = "my-draw";

    const label = document.createElement("div");
    label.className = "my-draw-label";
    const title = document.createElement("strong");
    title.textContent = h.party || `Partie ${h.code}`;
    const meta = document.createElement("small");
    const date = h.at ? new Date(h.at).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" }) : String(h.year);
    meta.textContent = h.giver ? `${date} · tu étais ${h.giver}` : date;
    label.append(title, meta);

    const name = document.createElement("span");
    name.className = "my-draw-name";
    name.id = `myDraw${i}`;
    name.hidden = true;
    name.textContent = h.receiver;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn-secondary my-draw-btn";
    btn.textContent = "Revoir";
    btn.setAttribute("aria-controls", name.id);
    btn.setAttribute("aria-expanded", "false");
    btn.addEventListener("click", () => {
      name.hidden = !name.hidden;
      btn.textContent = name.hidden ? "Revoir" : "Masquer";
      btn.setAttribute("aria-expanded", String(!name.hidden));
    });

    li.append(label, btn, name);
    list.appendChild(li);
  });
}

$("joinCodeInput").addEventListener("input", e => {
  e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, "");
});

$("joinCodeForm").addEventListener("submit", e => {
  e.preventDefault();
  const value = $("joinCodeInput").value.trim().toUpperCase();
  if (/^[A-Z]{4}$/.test(value)) location.hash = value;
  else $("joinCodeInput").focus();
});

$("createRoomBtn").addEventListener("click", createRoom);
$("newRoomBtn").addEventListener("click", createRoom);
$("newRoomBtn2").addEventListener("click", createRoom);

async function createRoom() {
  const btn = $("createRoomBtn");
  btn.disabled = true;
  try {
    let newCode;
    for (let i = 0; i < 10; i++) {
      newCode = Array.from(crypto.getRandomValues(new Uint32Array(4)),
        n => CODE_LETTERS[n % CODE_LETTERS.length]).join("");
      if ((await backend.get(`rooms/${newCode}/host`)) === null) break;
    }
    await backend.set(`rooms/${newCode}`, {
      host: backend.uid,
      createdAt: backend.serverTimestamp(),
      status: "lobby"
    });
    rememberHostedRoom(newCode);
    cleanOldRooms();
    location.hash = newCode;
  } catch (e) {
    alertInline("Impossible de créer la partie. Vérifiez votre connexion.");
  } finally {
    btn.disabled = false;
  }
}

// Le meneur garde la liste de ses parties pour pouvoir les supprimer ensuite
const HOSTED_KEY = "swapit-live-hosted";
const MAX_AGE_MS = 30 * 24 * 3600 * 1000;

function rememberHostedRoom(roomCode) {
  const list = (store.get(HOSTED_KEY) || []).filter(r => r.code !== roomCode);
  list.push({ code: roomCode, at: Date.now() });
  store.set(HOSTED_KEY, list);
}

// Supprime de la base les parties de plus de 30 jours créées sur ce téléphone
function cleanOldRooms() {
  const list = store.get(HOSTED_KEY) || [];
  const keep = [];
  list.forEach(r => {
    if (Date.now() - r.at > MAX_AGE_MS) backend.remove(`rooms/${r.code}`).catch(() => {});
    else keep.push(r);
  });
  store.set(HOSTED_KEY, keep);
}

async function deleteRoom(btn) {
  if (!btn.dataset.armed) {
    btn.dataset.armed = "1";
    btn.dataset.label = btn.textContent;
    btn.textContent = "Toucher encore pour supprimer";
    setTimeout(() => {
      delete btn.dataset.armed;
      btn.textContent = btn.dataset.label;
    }, 3000);
    return;
  }
  const old = code;
  try {
    storage.removeItem(`swapit-live-template-${old}`);
  } catch (e) { /* ignoré */ }
  store.set(HOSTED_KEY, (store.get(HOSTED_KEY) || []).filter(r => r.code !== old));
  leaveRoom();
  await backend.remove(`rooms/${old}`).catch(() => {});
  location.hash = "";
  show("screenHome");
}

$("deleteRoomBtn").addEventListener("click", e => deleteRoom(e.currentTarget));
$("deleteRoomBtn2").addEventListener("click", e => deleteRoom(e.currentTarget));

function alertInline(text) {
  const p = $("screenConnecting").querySelector(".status-line");
  p.textContent = text;
  show("screenConnecting");
}

/* ---------- Entrée dans une partie ---------- */

function enterRoom(newCode) {
  leaveRoom();
  code = newCode;
  setRoomCodeLabels();
  show("screenConnecting");
  unsubscribe = backend.onValue(`rooms/${code}`, value => {
    room = value;
    render();
  });
}

const isHost = () => room && room.host === backend.uid;
const me = () => room?.players?.[backend.uid] || null;

function render() {
  if (!room) {
    if (resultStarted) return; // partie supprimée après la découverte : on garde l'écran
    const cached = store.get(`swapit-live-result-${code}-${backend.uid}`);
    if (cached?.name) {
      // La partie a été supprimée du serveur, mais ce téléphone a gardé le tirage
      resultStarted = true;
      $("resultName").textContent = cached.name;
      $("hostSeenBlock").classList.add("hidden");
      show("screenResult");
      $("resultTag").classList.add("revealed");
      $("resultHint").textContent = "Ton tirage, gardé sur ce téléphone.";
      return;
    }
    showMissed("Partie introuvable", `Aucune partie ne porte le code ${code}. Vérifiez-le auprès du meneur.`);
    return;
  }

  renderPartyName();

  if (room.status === "drawn") {
    if (room.results?.[backend.uid]) {
      startResult();
      if (isHost()) {
        renderSeen($("seenList2"), document.querySelector(".seenCount2"), $("hostSeenBlock"));
        renderManualReveal();
      }
    } else if (isHost()) {
      show("screenHostDone");
      renderSeen($("seenList"), $("seenCount"));
      renderManualReveal();
    } else if (!resultStarted) {
      showMissed("Tirage déjà fait", "Ce tirage a été lancé sans toi. Demande au meneur de créer une nouvelle partie.");
    }
    return;
  }

  // Salle d'attente
  if (isHost()) {
    const hostReady = me() || room.hostOnly;
    if (!hostReady || editingMe) {
      showJoinForm(true);
    } else {
      show("screenHost");
      renderHost();
    }
  } else if (!me() || editingMe) {
    showJoinForm(false);
  } else {
    show("screenWaiting");
    renderWaiting();
  }
}

/* ---------- Formulaire participant ---------- */

function showJoinForm(asHost) {
  const wasVisible = !$("screenJoin").classList.contains("hidden");
  show("screenJoin");
  $("hostOnlyRow").classList.toggle("hidden", !asHost);
  if (!wasVisible) {
    const current = me();
    $("playerName").value = current?.name || store.get("swapit-live-name") || "";
    $("hostOnly").checked = !!room.hostOnly;
    syncHostOnly();
  }
}

/* ---------- Historique des tirages de ce téléphone ---------- */

const HISTORY_KEY = "swapit-live-history";

function rememberDraw(receiver) {
  const history = (store.get(HISTORY_KEY) || []).filter(h => h.code !== code);
  history.push({ code, year: new Date().getFullYear(), party: partyName(), giver: me()?.name || "", receiver, at: Date.now() });
  store.set(HISTORY_KEY, history.slice(-20));
}

// Prénoms (normalisés) piochés sur ce téléphone les 3 années précédentes, hors année en cours.
// Si la partie porte un nom (« Noël famille »), seuls les tirages de ce nom comptent.
function previousYearsSuggestion() {
  const year = new Date().getFullYear();
  const party = normalize(partyName());
  const names = (store.get(HISTORY_KEY) || [])
    .filter(h => h.year < year && h.year >= year - 3)
    .filter(h => !party || normalize(h.party || "") === party)
    .sort((a, b) => b.year - a.year)
    .map(h => h.receiver);
  return [...new Set(names.map(n => normalize(n)))];
}

/* ---------- Personnes piochées les années précédentes ---------- */
/* On les choisit parmi les participants présents : pas de faute de frappe ni d'homonyme. */

const MAX_PREV = 6;

// Identifiants piochés par ce participant (accepte aussi d'anciens prénoms en clair)
function resolvePrev(p, players = room?.players || {}) {
  const byName = {};
  Object.entries(players).forEach(([uid, q]) => { byName[normalize(q.name)] = uid; });
  const ids = [];
  (p?.prev || "").split(",").map(t => t.trim()).filter(Boolean).forEach(token => {
    const uid = players[token] ? token : byName[normalize(token)];
    if (uid && !ids.includes(uid)) ids.push(uid);
  });
  return ids;
}

function setPrev(ownerId, ids) {
  return backend.set(`rooms/${code}/players/${ownerId}/prev`, ids.slice(0, MAX_PREV).join(","));
}

// Liste de boutons à cocher : les autres participants de la partie
function renderPrevPicker(container, ownerId) {
  const owner = room.players?.[ownerId];
  if (!owner) return;
  const selected = resolvePrev(owner);
  const others = sortedPlayers().filter(([uid]) => uid !== ownerId);
  const signature = JSON.stringify([others.map(([uid, p]) => uid + p.name), selected]);
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;
  container.innerHTML = "";

  if (others.length === 0) {
    const empty = document.createElement("p");
    empty.className = "prev-empty";
    empty.textContent = "Personne d'autre pour l'instant : la liste se remplit au fur et à mesure que les autres rejoignent.";
    container.appendChild(empty);
    return;
  }

  others.forEach(([uid, p]) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "prev-chip";
    const on = selected.includes(uid);
    chip.setAttribute("aria-pressed", String(on));
    chip.textContent = p.name;
    chip.disabled = !on && selected.length >= MAX_PREV;
    chip.addEventListener("click", () => {
      const next = on ? selected.filter(id => id !== uid) : [...selected, uid];
      setPrev(ownerId, next).catch(() => {});
    });
    container.appendChild(chip);
  });
}

// Coche automatiquement, une seule fois, les personnes piochées l'an dernier sur ce téléphone
function autoSelectPrev(autoNote) {
  const mine = me();
  if (!mine || room.status !== "lobby") return;
  const key = `swapit-live-prevauto-${code}-${backend.uid}`;
  const done = new Set(store.get(key) || []);
  const wanted = previousYearsSuggestion();
  const current = resolvePrev(mine);
  const added = [];
  sortedPlayers().forEach(([uid, p]) => {
    const n = normalize(p.name);
    if (uid !== backend.uid && wanted.includes(n) && !done.has(n)) {
      done.add(n);
      if (!current.includes(uid)) added.push(uid);
    }
  });
  if (done.size !== (store.get(key) || []).length) store.set(key, [...done]);
  if (added.length) setPrev(backend.uid, [...current, ...added]).catch(() => {});
  const shown = current.concat(added).some(uid => wanted.includes(normalize(room.players[uid]?.name || "")));
  autoNote.classList.toggle("hidden", !shown);
}

function syncHostOnly() {
  const hostOnly = $("hostOnly").checked && !$("hostOnlyRow").classList.contains("hidden");
  $("playerName").required = !hostOnly;
  $("playerName").closest(".field").classList.toggle("disabled", hostOnly);
}
$("hostOnly").addEventListener("change", syncHostOnly);

$("joinForm").addEventListener("submit", async e => {
  e.preventDefault();
  const asHost = isHost();
  const hostOnly = asHost && $("hostOnly").checked;
  const submit = e.submitter || $("joinForm").querySelector("button[type=submit]");
  submit.disabled = true;

  try {
    if (hostOnly) {
      await backend.remove(`rooms/${code}/players/${backend.uid}`);
      await backend.set(`rooms/${code}/hostOnly`, true);
    } else {
      const name = $("playerName").value.replace(/,/g, " ").trim().replace(/\s+/g, " ");
      if (!name) return;

      const taken = Object.entries(room.players || {})
        .some(([uid, p]) => uid !== backend.uid && normalize(p.name) === normalize(name));
      if (taken) {
        joinError(`« ${name} » est déjà dans la partie. Ajoute une initiale (ex. « ${name} B. »).`);
        return;
      }

      const keys = await getMyKeys();
      store.set("swapit-live-name", name);
      await backend.set(`rooms/${code}/players/${backend.uid}`, {
        name,
        prev: me()?.prev || "",
        pub: JSON.stringify(keys.pub),
        joinedAt: me()?.joinedAt || backend.serverTimestamp()
      });
      if (asHost && room.hostOnly) await backend.set(`rooms/${code}/hostOnly`, false);
    }
    editingMe = false;
    clearJoinError();
    render();
  } catch (err) {
    joinError(room?.status === "drawn"
      ? "Le tirage a déjà été lancé."
      : "Impossible de rejoindre la partie. Vérifiez votre connexion.");
  } finally {
    submit.disabled = false;
  }
});

function joinError(text) {
  let el = $("joinForm").querySelector(".message");
  if (!el) {
    el = document.createElement("div");
    el.className = "message message-error";
    el.setAttribute("role", "alert");
    $("joinForm").insertBefore(el, $("joinForm").querySelector("button[type=submit]"));
  }
  el.textContent = text;
}

function clearJoinError() {
  $("joinForm").querySelector(".message")?.remove();
}

$("editMeBtn").addEventListener("click", () => {
  editingMe = true;
  render();
});

/* ---------- Salle d'attente participant ---------- */

function sortedPlayers() {
  return Object.entries(room.players || {})
    .sort(([, a], [, b]) => (a.joinedAt || 0) - (b.joinedAt || 0));
}

function renderWaiting() {
  const list = $("waitingList");
  list.innerHTML = "";
  const players = sortedPlayers();
  players.forEach(([uid, p]) => {
    const li = document.createElement("li");
    li.textContent = p.name + (uid === backend.uid ? " (toi)" : "");
    list.appendChild(li);
  });
  document.querySelectorAll(".playerCount").forEach(el => { el.textContent = `· ${players.length}`; });
  renderPrevPicker($("myPrevPicker"), backend.uid);
  autoSelectPrev(document.querySelector(".prev-card .prev-auto"));
}

/* ---------- Salle d'attente meneur ---------- */

function shareUrl() {
  return `${location.origin}${location.pathname}${location.search}#${code}`;
}

async function renderQr() {
  const target = $("qr");
  if (target.dataset.code === code) return;
  const { default: qrcode } = await import("./vendor/qrcode.js");
  const qr = qrcode(0, "M");
  qr.addData(shareUrl());
  qr.make();
  target.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  target.dataset.code = code;
}

$("shareBtn").addEventListener("click", async () => {
  const url = shareUrl();
  if (navigator.share) {
    try {
      await navigator.share({ title: "SwapIt", text: `Rejoins le tirage au sort SwapIt (code ${code})`, url });
      return;
    } catch (e) {
      if (e.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    hostMessage("Lien copié. Collez-le dans votre groupe de discussion.", "info");
  } catch (e) {
    hostMessage(`Lien à partager : ${url}`, "info");
  }
});

const config = () => room?.config || {};
const partyName = () => (config().name || "").trim();

let nameTimer = null;
$("partyName").addEventListener("input", () => {
  clearTimeout(nameTimer);
  const value = $("partyName").value.trim().slice(0, 40);
  nameTimer = setTimeout(() => backend.set(`rooms/${code}/config/name`, value || null), 400);
});

function renderPartyName() {
  if (document.activeElement !== $("partyName")) $("partyName").value = partyName();
  document.querySelectorAll(".partyNameLabel").forEach(el => {
    el.textContent = partyName() ? ` · ${partyName()}` : "";
  });
}
const families = () => config().families || {};
const exclusions = () => config().exclusions || {};

/* ---------- Réglages de la partie précédente (meneur) ---------- */

const TEMPLATES_KEY = "swapit-live-templates";

// Réglages de toutes les parties menées sur ce téléphone, rangés par nom de partie
function loadTemplates() {
  let templates = store.get(TEMPLATES_KEY);
  if (!templates) {
    templates = {};
    const old = store.get("swapit-live-template"); // ancienne version : une seule partie
    if (old) templates[old.code] = { ...old, name: "" };
    store.set(TEMPLATES_KEY, templates);
  }
  return templates;
}

// Enregistré au lancement : familles et exclusions par prénom, plus les options
function saveTemplate(players) {
  const fam = families();
  const nameOf = uid => normalize(players[uid].name);
  const name = partyName();
  const template = {
    code, name, savedAt: Date.now(), count: Object.keys(players).length,
    families: {}, exclusions: [], options: config().options || {}
  };
  Object.keys(players).forEach(uid => { if (fam[uid]) template.families[nameOf(uid)] = fam[uid]; });
  Object.values(exclusions()).forEach(({ a, b, both }) => {
    if (players[a] && players[b]) template.exclusions.push({ a: nameOf(a), b: nameOf(b), both: !!both });
  });
  const templates = loadTemplates();
  // Une même partie nommée remplace sa version précédente ; sans nom, chaque partie est gardée
  const key = name ? `n:${normalize(name)}` : `c:${code}`;
  templates[key] = template;
  // On garde les 15 plus récentes
  const keys = Object.keys(templates).sort((a, b) => templates[b].savedAt - templates[a].savedAt);
  keys.slice(15).forEach(k => delete templates[k]);
  store.set(TEMPLATES_KEY, templates);
}

const templateStateKey = () => `swapit-live-template-${code}`;
const templateLabel = t => {
  const date = new Date(t.savedAt).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
  return `${t.name || "Partie sans nom"} · ${date} · ${t.count || "?"} pers.`;
};

function renderTemplateBox() {
  const templates = Object.entries(loadTemplates())
    .filter(([, t]) => t.code !== code)
    .sort(([, a], [, b]) => b.savedAt - a.savedAt);
  const state = store.get(templateStateKey());
  const offer = templates.length > 0 && !state;
  $("templateBox").classList.toggle("hidden", !offer);
  if (!offer) return;
  const select = $("templateSelect");
  const signature = templates.map(([k]) => k).join();
  if (select.dataset.signature === signature) return;
  select.dataset.signature = signature;
  select.innerHTML = "";
  templates.forEach(([key, t]) => {
    const o = document.createElement("option");
    o.value = key;
    o.textContent = templateLabel(t);
    select.appendChild(o);
  });
}

$("templateApply").addEventListener("click", () => {
  const key = $("templateSelect").value;
  const template = loadTemplates()[key];
  if (!template) return;
  store.set(templateStateKey(), { applied: true, key, done: [] });
  const updates = {};
  if (template.options) updates["config/options"] = template.options;
  if (template.name && !partyName()) updates["config/name"] = template.name;
  if (Object.keys(updates).length) backend.update(`rooms/${code}`, updates).catch(() => {});
  $("templateBox").classList.add("hidden");
  lastHostRender = "";
  render();
});

$("templateDismiss").addEventListener("click", () => {
  store.set(templateStateKey(), { applied: false });
  $("templateBox").classList.add("hidden");
});

// Applique familles et exclusions aux participants reconnus par leur prénom.
// Chaque réglage n'est appliqué qu'une fois : le meneur peut ensuite le modifier.
function applyTemplate() {
  const state = store.get(templateStateKey());
  const template = state?.key ? loadTemplates()[state.key] : null;
  if (!state?.applied || !template) return;
  const done = new Set(state.done || []);
  const players = room.players || {};
  const uidByName = {};
  Object.entries(players).forEach(([uid, p]) => { uidByName[normalize(p.name)] = uid; });
  const updates = {};

  Object.entries(template.families || {}).forEach(([name, n]) => {
    const uid = uidByName[name];
    const key = `f:${name}`;
    if (uid && !done.has(key)) {
      done.add(key);
      if (!families()[uid]) updates[`config/families/${uid}`] = n;
    }
  });

  (template.exclusions || []).forEach(({ a, b, both }) => {
    const key = `x:${a}|${b}`;
    if (uidByName[a] && uidByName[b] && !done.has(key)) {
      done.add(key);
      const id = `t${Math.random().toString(36).slice(2, 10)}`;
      updates[`config/exclusions/${id}`] = { a: uidByName[a], b: uidByName[b], both };
    }
  });

  if (Object.keys(updates).length) {
    store.set(templateStateKey(), { ...state, done: [...done] });
    backend.update(`rooms/${code}`, updates).catch(() => {});
  }
}

function renderHost() {
  renderQr();
  renderTemplateBox();
  applyTemplate();
  $("hostPrevBlock").classList.toggle("hidden", !me());
  if (me()) {
    renderPrevPicker($("hostPrevPicker"), backend.uid);
    autoSelectPrev(document.querySelector("#hostPrevBlock .prev-auto"));
  }

  // On ne reconstruit la liste que si quelque chose a changé (évite de perdre le focus)
  const key = JSON.stringify([room.players, room.config, room.hostOnly]);
  if (key === lastHostRender) return;
  lastHostRender = key;

  const players = sortedPlayers();
  document.querySelectorAll(".playerCount").forEach(el => { el.textContent = `· ${players.length}`; });

  $("liveNoReciprocal").checked = !!config().options?.noReciprocal;
  $("liveChain").checked = !!config().options?.singleChain;

  // Participants, regroupés par famille
  const fam = families();
  const maxFamily = Math.max(0, ...Object.values(fam).filter(n => players.some(([uid]) => fam[uid] === n)));
  const container = $("hostPlayers");
  container.innerHTML = "";

  if (players.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "Personne pour l'instant. Partagez le code ou le QR code.";
    container.appendChild(empty);
  }

  const ordered = [...players].sort(([ua], [ub]) => (fam[ua] || 999) - (fam[ub] || 999));
  ordered.forEach(([uid, p]) => {
    const row = document.createElement("div");
    row.className = "player-row";

    const info = document.createElement("div");
    info.className = "player-info";
    const name = document.createElement("strong");
    name.textContent = p.name + (uid === backend.uid ? " (vous)" : "");
    info.appendChild(name);
    if (isManual(p)) {
      const badge = document.createElement("small");
      badge.className = "manual-badge";
      badge.textContent = "Sans téléphone";
      info.appendChild(badge);
    }
    const prevNames = resolvePrev(p).map(id => room.players[id]?.name).filter(Boolean);
    if (prevNames.length) {
      const prev = document.createElement("small");
      prev.textContent = `Les années précédentes : ${prevNames.join(", ")}`;
      info.appendChild(prev);
    }
    if (isManual(p)) {
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "btn-link small-link";
      const open = openManualPrev.has(uid);
      edit.textContent = open ? "Fermer" : "Années précédentes";
      edit.setAttribute("aria-expanded", String(open));
      edit.addEventListener("click", () => {
        if (openManualPrev.has(uid)) openManualPrev.delete(uid); else openManualPrev.add(uid);
        lastHostRender = "";
        renderHost();
      });
      info.appendChild(edit);
    }

    const select = document.createElement("select");
    select.setAttribute("aria-label", `Famille de ${p.name}`);
    const addOption = (value, label) => {
      const o = document.createElement("option");
      o.value = value;
      o.textContent = label;
      select.appendChild(o);
    };
    addOption("0", "Seul(e)");
    for (let n = 1; n <= maxFamily; n++) addOption(String(n), `Famille ${n}`);
    addOption(String(maxFamily + 1), "Nouvelle famille");
    select.value = String(fam[uid] || 0);
    select.classList.toggle("in-family", !!fam[uid]);
    select.addEventListener("change", () => {
      const v = Number(select.value);
      backend.set(`rooms/${code}/config/families/${uid}`, v || null);
    });

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "deleteExclusionBtn";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `Retirer ${p.name} de la partie`);
    remove.addEventListener("click", () => {
      if (confirmRemove(remove)) backend.remove(`rooms/${code}/players/${uid}`);
    });

    row.append(info, select, remove);
    if (fam[uid]) row.dataset.family = fam[uid];
    container.appendChild(row);

    if (isManual(p) && openManualPrev.has(uid)) {
      const box = document.createElement("div");
      box.className = "manual-prev";
      const label = document.createElement("p");
      label.className = "hint";
      label.textContent = `${p.name} a pioché les années précédentes :`;
      const picker = document.createElement("div");
      picker.className = "prev-picker";
      box.append(label, picker);
      container.appendChild(box);
      renderPrevPicker(picker, uid);
    }
  });

  renderHostExclusions(players);
}

/* ---------- Personnes sans téléphone (ajoutées par le meneur) ---------- */

const MANUAL = "manual";
const openManualPrev = new Set(); // personnes sans téléphone dont le choix est ouvert
const isManual = p => p?.pub === MANUAL;

function toggleManualForm(open) {
  $("manualForm").classList.toggle("hidden", !open);
  $("addManualBtn").classList.toggle("hidden", open);
  if (open) {
    $("manualName").value = "";
    $("manualName").focus();
  }
  hideHostMessage();
}

$("addManualBtn").addEventListener("click", () => toggleManualForm(true));
$("manualCancel").addEventListener("click", () => toggleManualForm(false));

$("manualForm").addEventListener("submit", async e => {
  e.preventDefault();
  const name = $("manualName").value.replace(/,/g, " ").trim().replace(/\s+/g, " ");
  if (!name) { $("manualName").focus(); return; }
  const taken = Object.values(room.players || {}).some(p => normalize(p.name) === normalize(name));
  if (taken) {
    hostMessage(`« ${name} » est déjà dans la partie. Ajoutez une initiale (ex. « ${name} B. »).`);
    return;
  }
  const id = `m${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  try {
    await backend.set(`rooms/${code}/players/${id}`, {
      name,
      prev: "",
      pub: MANUAL,
      joinedAt: backend.serverTimestamp()
    });
    toggleManualForm(false);
    openManualPrev.add(id); // on propose tout de suite de choisir ses tirages passés
    lastHostRender = "";
    if (room.players?.[id]) renderHost();
  } catch (err) {
    hostMessage("Impossible d'ajouter cette personne. Vérifiez votre connexion.");
  }
});

// Après le tirage : étiquettes à retourner sur le téléphone du meneur
const manualKey = () => `swapit-live-manual-${code}`;

function renderManualReveal() {
  const results = store.get(manualKey()) || {};
  const ids = Object.keys(results).filter(id => room.players?.[id]);
  document.querySelectorAll(".manualReveal").forEach(block => {
    block.classList.toggle("hidden", ids.length === 0);
    const grid = block.querySelector(".manualTags");
    if (grid.dataset.signature === ids.join()) {
      grid.querySelectorAll(".participantBtn").forEach(btn => {
        if (room.seen?.[btn.dataset.id] && !btn.classList.contains("seen")) {
          btn.classList.add("seen");
          disarmTag(btn);
        }
      });
      return;
    }
    grid.dataset.signature = ids.join();
    grid.innerHTML = "";
    ids.forEach(id => grid.appendChild(makeManualTag(id, room.players[id].name, results[id])));
  });
}

function makeManualTag(id, name, receiver) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "participantBtn";
  btn.dataset.id = id;
  btn.dataset.name = name;
  if (room.seen?.[id]) btn.classList.add("seen");

  const front = document.createElement("div");
  front.className = "front";
  const back = document.createElement("div");
  back.className = "back";
  back.setAttribute("aria-live", "polite");
  btn.append(front, back);
  disarmTag(btn);

  btn.addEventListener("click", () => {
    if (btn.classList.contains("flipped")) return;
    if (!btn.classList.contains("armed")) {
      document.querySelectorAll(".manualTags .participantBtn.armed").forEach(disarmTag);
      btn.classList.add("armed");
      setTagFront(front, name, "C'est toi ? Touche encore");
      btn._armTimer = setTimeout(() => disarmTag(btn), 3000);
      return;
    }
    disarmTag(btn);
    back.textContent = "";
    const label = document.createElement("small");
    label.textContent = "tu offres à";
    back.append(label, document.createTextNode(receiver));
    btn.classList.add("flipped");
    setTimeout(() => {
      btn.classList.remove("flipped");
      back.textContent = "";
      btn.classList.add("seen");
      disarmTag(btn);
      backend.set(`rooms/${code}/seen/${id}`, true).catch(() => {});
    }, 3000);
  });
  return btn;
}

function setTagFront(front, name, note = "") {
  front.textContent = name;
  if (note) {
    const small = document.createElement("small");
    small.textContent = note;
    front.appendChild(small);
  }
}

function disarmTag(btn) {
  clearTimeout(btn._armTimer);
  btn.classList.remove("armed");
  setTagFront(btn.querySelector(".front"), btn.dataset.name, btn.classList.contains("seen") ? "✓ déjà vu" : "");
}

// Double appui pour retirer quelqu'un (évite les erreurs sans boîte de dialogue)
function confirmRemove(btn) {
  if (btn.dataset.armed) return true;
  btn.dataset.armed = "1";
  btn.textContent = "Retirer ?";
  btn.classList.add("armed");
  setTimeout(() => {
    delete btn.dataset.armed;
    btn.textContent = "×";
    btn.classList.remove("armed");
  }, 2500);
  return false;
}

function renderHostExclusions(players) {
  const container = $("hostExclusions");
  container.innerHTML = "";
  Object.entries(exclusions()).forEach(([id, ex]) => {
    const row = document.createElement("div");
    row.className = "exclusion";

    const makeSelect = (value, field, label) => {
      const s = document.createElement("select");
      s.setAttribute("aria-label", label);
      const blank = document.createElement("option");
      blank.value = "";
      blank.textContent = "Choisir…";
      s.appendChild(blank);
      players.forEach(([uid, p]) => {
        const o = document.createElement("option");
        o.value = uid;
        o.textContent = p.name;
        s.appendChild(o);
      });
      s.value = players.some(([uid]) => uid === value) ? value : "";
      s.addEventListener("change", () => backend.set(`rooms/${code}/config/exclusions/${id}/${field}`, s.value));
      return s;
    };

    const dir = document.createElement("button");
    dir.type = "button";
    dir.className = "directionBtn";
    dir.textContent = ex.both ? "↔" : "→";
    dir.setAttribute("aria-label", ex.both ? "Dans les deux sens (toucher pour un seul sens)" : "Dans un seul sens (toucher pour les deux sens)");
    dir.addEventListener("click", () => backend.set(`rooms/${code}/config/exclusions/${id}/both`, !ex.both));

    const del = document.createElement("button");
    del.type = "button";
    del.className = "deleteExclusionBtn";
    del.textContent = "×";
    del.setAttribute("aria-label", "Retirer cette exclusion");
    del.addEventListener("click", () => backend.remove(`rooms/${code}/config/exclusions/${id}`));

    row.append(makeSelect(ex.a, "a", "Personne qui ne doit pas piocher"), dir,
      makeSelect(ex.b, "b", "Personne à ne pas piocher"), del);
    container.appendChild(row);
  });
}

$("hostAddExclusion").addEventListener("click", () => {
  const id = `x${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  backend.set(`rooms/${code}/config/exclusions/${id}`, { a: "", b: "", both: true });
});

["liveNoReciprocal", "liveChain"].forEach(id => {
  $(id).addEventListener("change", () => {
    backend.set(`rooms/${code}/config/options`, {
      noReciprocal: $("liveNoReciprocal").checked,
      singleChain: $("liveChain").checked
    });
    hideHostMessage();
  });
});

function hostMessage(text, type = "error") {
  const el = $("hostMessage");
  el.textContent = text;
  el.className = `message message-${type}`;
  el.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function hideHostMessage() {
  $("hostMessage").className = "message hidden";
}

/* ---------- Lancement du tirage ---------- */

$("launchBtn").addEventListener("click", async () => {
  hideHostMessage();
  const players = room.players || {};
  const ids = Object.keys(players);
  if (ids.length < 2) {
    hostMessage("Il faut au moins 2 participants pour lancer le tirage.");
    return;
  }

  // Familles → groupes ; les personnes seules forment chacune leur groupe
  const fam = families();
  const byFamily = {};
  const groupes = [];
  ids.forEach(uid => {
    if (fam[uid]) (byFamily[fam[uid]] ||= []).push(uid);
    else groupes.push([uid]);
  });
  groupes.push(...Object.values(byFamily));

  // Tirages des années précédentes → exclusions à sens unique
  const pairs = [];
  ids.forEach(uid => {
    resolvePrev(players[uid], players).forEach(other => {
      if (other !== uid) pairs.push([uid, other]);
    });
  });
  Object.values(exclusions()).forEach(({ a, b, both }) => {
    if (!players[a] || !players[b] || a === b) return;
    pairs.push([a, b]);
    if (both) pairs.push([b, a]);
  });

  const options = {
    noReciprocal: !!config().options?.noReciprocal,
    singleChain: !!config().options?.singleChain
  };

  let draw;
  try {
    draw = secretSanta(groupes, {}, pairs, options);
  } catch (e) {
    hostMessage(e.message);
    return;
  }

  const btn = $("launchBtn");
  btn.disabled = true;
  btn.textContent = "Tirage en cours…";
  try {
    const results = {};
    const manual = {};
    for (const uid of ids) {
      if (isManual(players[uid])) manual[uid] = players[draw[uid]].name; // reste sur ce téléphone
      else results[uid] = await encryptFor(players[uid].pub, players[draw[uid]].name);
    }
    store.set(manualKey(), manual);
    // Copie gardée uniquement sur le téléphone du meneur, pour qu'il puisse voir le tirage complet
    rememberLedParty(ids.map(uid => [players[uid].name, players[draw[uid]].name]), options.singleChain);
    saveTemplate(players);
    draw = null;
    await backend.update(`rooms/${code}`, {
      results,
      status: "drawn",
      chain: options.singleChain,
      drawAt: backend.serverTimestamp()
    });
  } catch (e) {
    hostMessage("Le tirage n'a pas pu être envoyé. Vérifiez votre connexion et réessayez.");
  } finally {
    btn.disabled = false;
    btn.textContent = "Tirer au sort";
  }
});

/* ---------- Découverte du résultat ---------- */

async function startResult() {
  if (resultStarted) return;
  resultStarted = true;

  const cacheKey = `swapit-live-result-${code}-${backend.uid}`;
  let name = store.get(cacheKey)?.name;
  if (!name) {
    try {
      name = await decryptMine(room.results[backend.uid]);
      store.set(cacheKey, { name });
      rememberDraw(name);
    } catch (e) {
      showMissed("Tirage illisible", "Ce tirage ne peut être lu que sur le téléphone qui a rejoint la partie.");
      return;
    }
  }

  $("resultName").textContent = name;
  $("chainHintLive").classList.toggle("hidden", !room.chain);
  $("hostSeenBlock").classList.toggle("hidden", !isHost());

  const revealAt = (room.drawAt || backend.serverNow()) + COUNTDOWN_MS;
  const remaining = revealAt - backend.serverNow();
  const alreadySeen = !!room.seen?.[backend.uid];

  if (remaining > -2000 && !alreadySeen) {
    await runCountdown(remaining);
    show("screenResult");
    revealTag(true);
  } else {
    show("screenResult");
    $("revealBtn").classList.remove("hidden");
    $("resultHint").textContent = alreadySeen ? "Touche le bouton pour revoir ton tirage." : "Le tirage a été lancé !";
  }
}

$("revealBtn").addEventListener("click", () => {
  $("revealBtn").classList.add("hidden");
  revealTag(false);
});

function runCountdown(ms) {
  return new Promise(resolve => {
    const overlay = $("countdown");
    const number = $("countdownNumber");
    overlay.classList.remove("hidden");
    const end = performance.now() + Math.max(ms, 0);
    let shown = null;

    const tick = () => {
      const left = end - performance.now();
      if (left <= 0) {
        overlay.classList.add("hidden");
        resolve();
        return;
      }
      const n = Math.min(3, Math.ceil(left / 1000));
      const label = left > 3000 ? "Prêts ?" : String(n);
      if (label !== shown) {
        shown = label;
        number.textContent = label;
        number.classList.toggle("word", label === "Prêts ?");
        number.classList.remove("pop");
        void number.offsetWidth; // relance l'animation
        number.classList.add("pop");
      }
      requestAnimationFrame(tick);
    };
    tick();
  });
}

function revealTag(withEntrance) {
  const tag = $("resultTag");
  tag.classList.remove("entering", "revealed");
  void tag.offsetWidth;
  if (withEntrance) tag.classList.add("entering");
  setTimeout(() => {
    tag.classList.add("revealed");
    burst(tag);
    $("resultHint").textContent = "Garde le secret !";
    backend.set(`rooms/${code}/seen/${backend.uid}`, true).catch(() => {});
  }, withEntrance ? 900 : 150);
}

// Quelques étoiles dorées qui jaillissent au moment de la révélation
function burst(target) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (let i = 0; i < 10; i++) {
    const s = document.createElement("span");
    s.className = "spark";
    s.textContent = "✦";
    const angle = (Math.PI * 2 * i) / 10 + Math.random() * 0.4;
    const dist = 110 + Math.random() * 70;
    s.style.setProperty("--dx", `${Math.cos(angle) * dist}px`);
    s.style.setProperty("--dy", `${Math.sin(angle) * dist}px`);
    s.style.animationDelay = `${Math.random() * 80}ms`;
    target.appendChild(s);
    setTimeout(() => s.remove(), 1200);
  }
}

/* ---------- Tirage complet (meneur) ---------- */

const LED_KEY = "swapit-live-led";

// Parties menées depuis ce téléphone, avec leur tirage complet (les 20 dernières)
function loadLedParties() {
  let list = store.get(LED_KEY);
  if (!list) {
    list = [];
    // Reprise des copies de la version précédente
    try {
      Object.keys(storage).filter(k => k.startsWith("swapit-live-recap-")).forEach(k => {
        const r = JSON.parse(storage.getItem(k));
        if (r?.pairs) list.push({ code: k.slice("swapit-live-recap-".length), name: "", at: r.at, chain: !!r.chain, pairs: r.pairs });
        storage.removeItem(k);
      });
    } catch (e) { /* ignoré */ }
    store.set(LED_KEY, list);
  }
  return list;
}

function rememberLedParty(pairs, chain) {
  const list = loadLedParties().filter(p => p.code !== code);
  list.push({ code, name: partyName(), at: Date.now(), chain: !!chain, pairs });
  store.set(LED_KEY, list.slice(-20));
}

const ledParty = c => loadLedParties().find(p => p.code === c) || null;

document.querySelectorAll(".recapBtn").forEach(btn => {
  bindDrawToggle(btn, btn.nextElementSibling, () => ledParty(code));
});

function renderLedParties() {
  const list = loadLedParties().slice().reverse();
  $("ledParties").classList.toggle("hidden", list.length === 0);
  const ul = $("ledList");
  ul.innerHTML = "";
  list.forEach(party => {
    const li = document.createElement("li");
    li.className = "my-draw";

    const label = document.createElement("div");
    label.className = "my-draw-label";
    const title = document.createElement("strong");
    title.textContent = party.name || `Partie ${party.code}`;
    const meta = document.createElement("small");
    const date = new Date(party.at).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
    meta.textContent = `${date} · ${party.pairs.length} participants`;
    label.append(title, meta);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn-secondary my-draw-btn";

    const box = document.createElement("div");
    box.className = "draw-table-box hidden";

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "btn-text led-remove";
    remove.textContent = "Retirer de la liste";
    remove.addEventListener("click", () => {
      if (!remove.dataset.armed) {
        remove.dataset.armed = "1";
        remove.textContent = "Toucher encore pour retirer";
        setTimeout(() => { delete remove.dataset.armed; remove.textContent = "Retirer de la liste"; }, 3000);
        return;
      }
      store.set(LED_KEY, loadLedParties().filter(p => p.code !== party.code));
      renderLedParties();
    });

    li.append(label, btn, box);
    bindDrawToggle(btn, box, () => party, ["Voir", "Masquer"]);
    btn.addEventListener("click", () => remove.classList.toggle("hidden", box.classList.contains("hidden")));
    remove.classList.add("hidden");
    li.appendChild(remove);
    ul.appendChild(li);
  });
}

/* ---------- Qui a découvert son tirage (meneur) ---------- */

function renderSeen(list, counter, block) {
  if (block) block.classList.remove("hidden");
  const players = sortedPlayers();
  const seen = room.seen || {};
  list.innerHTML = "";
  players.forEach(([uid, p]) => {
    const li = document.createElement("li");
    li.textContent = p.name;
    li.classList.toggle("done", !!seen[uid]);
    list.appendChild(li);
  });
  const count = players.filter(([uid]) => seen[uid]).length;
  counter.textContent = `· ${count} / ${players.length}`;
}

init();
