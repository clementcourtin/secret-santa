/*
 * SwapIt – mode soirée
 * Le meneur crée une partie, chacun la rejoint sur son téléphone, le meneur range
 * les familles et lance le tirage : tout le monde découvre son résultat en même temps.
 *
 * Confidentialité : chaque téléphone crée une paire de clés. Le meneur chiffre le
 * résultat de chacun avec la clé publique de son destinataire ; seul le bon téléphone
 * peut le lire. La base ne contient jamais le tirage en clair. Seul le téléphone
 * du meneur en garde une copie locale (historique de son groupe, voir data.js).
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
  window.addEventListener("hashchange", route);
  const params = new URLSearchParams(location.search);
  if (!/^#[A-Za-z]{4}$/.test(location.hash) && (params.has("g") || params.has("nouveau"))) {
    const groupId = params.get("g");
    params.delete("g");
    params.delete("nouveau");
    const rest = params.toString();
    history.replaceState(null, "", `${location.pathname}${rest ? "?" + rest.replace(/=(&|$)/g, "$1") : ""}`);
    createRoom(groupId);
    return;
  }
  route();
}

function route() {
  const hash = location.hash.replace("#", "").toUpperCase();
  if (/^[A-Z]{4}$/.test(hash)) {
    if (hash !== code) enterRoom(hash);
  } else {
    leaveRoom();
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

$("joinCodeInput").addEventListener("input", e => {
  e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, "");
});

$("joinCodeForm").addEventListener("submit", e => {
  e.preventDefault();
  const value = $("joinCodeInput").value.trim().toUpperCase();
  if (/^[A-Z]{4}$/.test(value)) location.hash = value;
  else $("joinCodeInput").focus();
});

$("newRoomBtn").addEventListener("click", () => createRoom(hostGroup()?.id || null));
$("newRoomBtn2").addEventListener("click", () => createRoom(hostGroup()?.id || null));

async function createRoom(groupId = null) {
  const group = groupId ? SwapData.getGroup(groupId) : null;
  show("screenConnecting");
  try {
    let newCode;
    for (let i = 0; i < 10; i++) {
      newCode = Array.from(crypto.getRandomValues(new Uint32Array(4)),
        n => CODE_LETTERS[n % CODE_LETTERS.length]).join("");
      if ((await backend.get(`rooms/${newCode}/host`)) === null) break;
    }
    const roomData = { host: backend.uid, createdAt: backend.serverTimestamp(), status: "lobby" };
    if (group) roomData.config = { name: group.name, options: group.options || {} };
    await backend.set(`rooms/${newCode}`, roomData);
    rememberHostedRoom(newCode, group?.id || null);
    cleanOldRooms();
    location.hash = newCode;
  } catch (e) {
    alertInline("Impossible de créer la partie. Vérifiez votre connexion.");
  }
}

// Le meneur garde la liste de ses parties pour pouvoir les supprimer ensuite
const HOSTED_KEY = "swapit-live-hosted";
const MAX_AGE_MS = 30 * 24 * 3600 * 1000;

function rememberHostedRoom(roomCode, groupId) {
  const list = (store.get(HOSTED_KEY) || []).filter(r => r.code !== roomCode);
  list.push({ code: roomCode, at: Date.now(), groupId });
  store.set(HOSTED_KEY, list);
}

// Groupe (sur ce téléphone) lié à la partie en cours
function hostGroup() {
  const entry = (store.get(HOSTED_KEY) || []).find(r => r.code === code);
  return entry?.groupId ? SwapData.getGroup(entry.groupId) : null;
}

function linkHostedRoom(groupId) {
  const list = store.get(HOSTED_KEY) || [];
  const entry = list.find(r => r.code === code);
  if (entry) {
    entry.groupId = groupId;
    store.set(HOSTED_KEY, list);
  }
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
  const wanted = SwapData.myPreviousReceivers(partyName());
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

/* ---------- Groupe du meneur ---------- */
/* Familles et exclusions du groupe s'appliquent à chacun dès son arrivée (une seule fois :
   le meneur peut ensuite tout modifier). */

// « C'est qui dans le groupe ? » : un participant qui a rejoint sous un autre prénom
const aliasKey = () => `swapit-live-alias-${code}`;
const aliases = () => store.get(aliasKey()) || {};

// Prénom sous lequel le groupe connaît ce participant
function groupNameOf(uid, players = room?.players || {}) {
  return aliases()[uid] || players[uid]?.name || "";
}

// Membres du groupe qui ne correspondent (encore) à personne dans la partie
function unmatchedMembers(exceptUid) {
  const group = hostGroup();
  if (!group) return [];
  const taken = new Set(Object.keys(room.players || {}).filter(uid => uid !== exceptUid).map(uid => normalize(groupNameOf(uid))));
  return SwapData.members(group).filter(n => !taken.has(normalize(n)));
}

function applyGroup() {
  const group = hostGroup();
  if (!group) return;
  const key = `swapit-live-applied-${code}`;
  const done = new Set(store.get(key) || []);
  const players = room.players || {};
  const uidByName = {};
  Object.keys(players).forEach(uid => { uidByName[normalize(groupNameOf(uid, players))] = uid; });
  const updates = {};

  let familyNumber = 0;
  (group.lines || []).forEach(line => {
    const names = SwapData.parseLine(line).map(e => normalize(e.name));
    if (names.length < 2) return; // une personne seule n'a pas de famille
    familyNumber++;
    names.forEach(n => {
      const uid = uidByName[n];
      if (uid && !done.has(`f:${n}`)) {
        done.add(`f:${n}`);
        if (!families()[uid]) updates[`config/families/${uid}`] = familyNumber;
      }
    });
  });

  (group.exclusions || []).forEach(({ a, b, both }) => {
    const na = normalize(a || "");
    const nb = normalize(b || "");
    const k = `x:${na}|${nb}`;
    if (uidByName[na] && uidByName[nb] && !done.has(k)) {
      done.add(k);
      updates[`config/exclusions/g${Math.random().toString(36).slice(2, 10)}`] = { a: uidByName[na], b: uidByName[nb], both: both !== false };
    }
  });

  if (Object.keys(updates).length) {
    store.set(key, [...done]);
    backend.update(`rooms/${code}`, updates).catch(() => {});
  }
}

// Après le lancement : le groupe garde les réglages de la soirée et le tirage rejoint l'historique
function saveToGroup(players, pairs, options) {
  let group = hostGroup() || (partyName() && SwapData.findGroupByName(partyName())) || SwapData.createGroup(partyName());
  if (partyName()) group.name = partyName();
  Object.entries(aliases()).forEach(([uid, oldName]) => {
    if (players[uid]) SwapData.renameMember(group, oldName, players[uid].name);
  });
  const nameOf = uid => players[uid].name;

  // Familles de la soirée (une ligne par famille, une par personne seule)
  const fam = families();
  const byFamily = {};
  const lines = [];
  Object.keys(players).forEach(uid => {
    if (fam[uid]) (byFamily[fam[uid]] ||= []).push(nameOf(uid));
    else lines.push([nameOf(uid)]);
  });
  const newLines = Object.values(byFamily).concat(lines);

  // Les absents de cette année restent dans le groupe, avec leur famille si elle était là
  const present = new Set(Object.values(players).map(p => normalize(p.name)));
  (group.lines || []).forEach(line => {
    const names = SwapData.parseLine(line).map(e => e.name);
    const absent = names.filter(n => !present.has(normalize(n)));
    if (!absent.length) return;
    const here = names.find(n => present.has(normalize(n)));
    const target = here && newLines.find(l => l.some(n => normalize(n) === normalize(here)));
    if (target) target.push(...absent);
    else newLines.push(absent);
  });
  group.lines = newLines.map(l => l.join(", "));

  group.exclusions = Object.values(exclusions())
    .filter(({ a, b }) => players[a] && players[b] && a !== b)
    .map(({ a, b, both }) => ({ a: nameOf(a), b: nameOf(b), both: !!both }));
  group.options = options;
  SwapData.saveGroup(group);
  linkHostedRoom(group.id);

  SwapData.addHistory({ groupId: group.id, groupName: group.name, mode: "soiree", code, chain: options.singleChain, pairs });
}

function renderHost() {
  renderQr();
  applyGroup();
  renderFoldSummaries();
  $("hostPrevBlock").classList.toggle("hidden", !me());
  if (me()) {
    renderPrevPicker($("hostPrevPicker"), backend.uid);
    autoSelectPrev(document.querySelector("#hostPrevBlock .prev-auto"));
  }

  // On ne reconstruit la liste que si quelque chose a changé (évite de perdre le focus)
  const key = JSON.stringify([room.players, room.config, room.hostOnly, aliases()]);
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
    // Inconnu du groupe alors qu'un membre manque : peut-être le même, sous un autre prénom
    let aliasWrap = null;
    const group = hostGroup();
    if (group) {
      const known = SwapData.members(group).some(n => normalize(n) === normalize(p.name));
      const free = unmatchedMembers(uid);
      const alias = aliases()[uid];
      if (!known && (free.length || alias)) {
        const wrap = document.createElement("label");
        wrap.className = "alias-row";
        const text = document.createElement("span");
        text.textContent = "Dans le groupe :";
        const sel = document.createElement("select");
        sel.setAttribute("aria-label", `${p.name} est-il un membre du groupe sous un autre prénom ?`);
        const opt = (value, label) => {
          const o = document.createElement("option");
          o.value = value;
          o.textContent = label;
          sel.appendChild(o);
        };
        opt("", "Nouveau");
        [...new Set([alias, ...free].filter(Boolean))].forEach(n => opt(n, `C'est ${n}`));
        sel.value = alias || "";
        sel.addEventListener("change", () => {
          const map = aliases();
          if (sel.value) map[uid] = sel.value; else delete map[uid];
          store.set(aliasKey(), map);
          // on laisse le groupe réappliquer la famille de ce membre
          const done = new Set(store.get(`swapit-live-applied-${code}`) || []);
          if (sel.value) done.delete(`f:${normalize(sel.value)}`);
          store.set(`swapit-live-applied-${code}`, [...done]);
          lastHostRender = "";
          renderHost();
        });
        wrap.append(text, sel);
        aliasWrap = wrap;
      } else if (!known) {
        const badge = document.createElement("small");
        badge.className = "new-badge";
        badge.textContent = "Nouveau dans le groupe";
        info.appendChild(badge);
      }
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
    if (aliasWrap) row.appendChild(aliasWrap);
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

  // Tirages des années précédentes enregistrés sur ce téléphone pour ce groupe
  const group = hostGroup() || (partyName() && SwapData.findGroupByName(partyName()));
  if (group) {
    const uidByName = {};
    ids.forEach(uid => { uidByName[normalize(groupNameOf(uid, players))] = uid; });
    SwapData.previousPairs(group, ids.map(uid => groupNameOf(uid, players))).forEach(([a, b]) => {
      pairs.push([uidByName[normalize(a)], uidByName[normalize(b)]]);
    });
  }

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
    // Copie gardée uniquement sur le téléphone du meneur (groupe + historique)
    saveToGroup(players, ids.map(uid => [players[uid].name, players[draw[uid]].name]), options);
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
      // Ajouté à l'historique de ce téléphone (le meneur y a déjà le tirage complet)
      SwapData.addHistory({
        groupId: (isHost() && hostGroup()?.id) || SwapData.findGroupByName(partyName())?.id || null,
        groupName: partyName() || `Partie ${code}`,
        mode: "soiree",
        code,
        chain: !!room.chain,
        mine: { giver: me()?.name || "", receiver: name }
      });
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

document.querySelectorAll(".recapBtn").forEach(btn => {
  bindDrawToggle(btn, btn.nextElementSibling, () => SwapData.history().find(h => h.code === code && h.pairs) || null);
});

// Résumé affiché sur les sections repliées
function renderFoldSummaries() {
  const n = Object.values(exclusions()).filter(e => e.a && e.b).length;
  $("liveExclusionsSummary").textContent = n ? `${n} exclusion${n > 1 ? "s" : ""}` : "Aucune";
  const opts = [];
  if (config().options?.noReciprocal) opts.push("Pas d'échange croisé");
  if (config().options?.singleChain) opts.push("Grande chaîne");
  $("liveOptionsSummary").textContent = opts.length ? opts.join(" · ") : "Aucune";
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
