/*
 * SwapIt – accueil : les deux modes, rejoindre une partie, Mes groupes, Historique.
 * Vues : accueil (#), choix du groupe (#choisir/classique | #choisir/soiree), groupe (#groupe/ID).
 */
(function () {
  const $ = id => document.getElementById(id);
  const MODE_LABEL = { classique: "Sur ce téléphone", soiree: "Chacun son téléphone" };
  const HISTORY_PREVIEW = 3;
  let liveEnabled = false;
  let historyExpanded = false;

  const fmtDate = ts => new Date(ts).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
  const plural = (n, word) => `${n} ${word}${n > 1 ? "s" : ""}`;

  function modeUrl(mode, groupId) {
    const page = mode === "soiree" ? "live.html" : "tirage.html";
    return groupId ? `${page}?g=${encodeURIComponent(groupId)}` : `${page}?nouveau`;
  }

  /* ---------- Vues ---------- */

  function show(view) {
    ["viewHome", "viewChoose", "viewGroup"].forEach(v => $(v).classList.toggle("hidden", v !== view));
    window.scrollTo(0, 0);
  }

  function route() {
    const hash = decodeURIComponent(location.hash.replace(/^#/, ""));
    if (hash.startsWith("choisir/")) {
      const mode = hash.split("/")[1] === "soiree" ? "soiree" : "classique";
      if (mode === "soiree" && !liveEnabled) { location.hash = ""; return; }
      if (SwapData.groups().length === 0) { location.href = modeUrl(mode); return; }
      renderChoose(mode);
      show("viewChoose");
    } else if (hash.startsWith("groupe/")) {
      const group = SwapData.getGroup(hash.slice("groupe/".length));
      if (!group) { location.hash = ""; return; }
      renderGroup(group);
      show("viewGroup");
    } else {
      renderHome();
      show("viewHome");
    }
  }

  /* ---------- Lignes réutilisables ---------- */

  function groupRow(group, href) {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.className = "row-main";
    a.href = href;
    const title = document.createElement("span");
    title.className = "row-title";
    title.textContent = group.name;
    const meta = document.createElement("span");
    meta.className = "row-meta";
    const count = SwapData.members(group).length;
    const last = SwapData.historyFor(group)[0];
    meta.textContent = [count ? plural(count, "personne") : "Aucun participant", last ? `dernier tirage le ${fmtDate(last.at)}` : ""]
      .filter(Boolean).join(" · ");
    const chev = document.createElement("span");
    chev.className = "chev";
    chev.setAttribute("aria-hidden", "true");
    chev.textContent = "›";
    a.append(title, meta, chev);
    li.appendChild(a);
    return li;
  }

  // Un tirage de l'historique : on touche pour le déplier
  function historyRow(entry, { showGroup = true } = {}) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "row-main";
    btn.setAttribute("aria-expanded", "false");

    const title = document.createElement("span");
    title.className = "row-title";
    title.textContent = showGroup ? entry.groupName : fmtDate(entry.at);
    const meta = document.createElement("span");
    meta.className = "row-meta";
    const who = entry.pairs ? plural(entry.pairs.length, "personne") : "vous avez participé";
    meta.textContent = [showGroup ? fmtDate(entry.at) : "", MODE_LABEL[entry.mode] || "", who].filter(Boolean).join(" · ");
    const chev = document.createElement("span");
    chev.className = "chev";
    chev.setAttribute("aria-hidden", "true");
    chev.textContent = "›";
    btn.append(title, meta, chev);

    const detail = document.createElement("div");
    detail.className = "row-detail hidden";

    btn.addEventListener("click", () => {
      const open = detail.classList.contains("hidden");
      if (open && !detail.childElementCount) fillHistoryDetail(detail, entry, li);
      detail.classList.toggle("hidden", !open);
      btn.setAttribute("aria-expanded", String(open));
      li.classList.toggle("open", open);
    });

    li.append(btn, detail);
    return li;
  }

  function fillHistoryDetail(detail, entry, li) {
    if (entry.pairs) {
      const box = document.createElement("div");
      box.className = "draw-table-box";
      renderDrawTable(box, entry.pairs, { chain: entry.chain });
      detail.appendChild(box);
    } else if (entry.mine) {
      const p = document.createElement("p");
      p.className = "mine-line";
      const verb = new Date(entry.at).getFullYear() === new Date().getFullYear() ? "offres" : "offrais";
      p.append(`${entry.mine.giver ? entry.mine.giver + ", tu" : "Tu"} ${verb} à `);
      const strong = document.createElement("strong");
      strong.textContent = entry.mine.receiver;
      p.appendChild(strong);
      detail.appendChild(p);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "btn-text";
    remove.textContent = "Retirer de l'historique";
    remove.addEventListener("click", () => {
      if (!remove.dataset.armed) {
        remove.dataset.armed = "1";
        remove.textContent = "Toucher encore pour retirer";
        setTimeout(() => { delete remove.dataset.armed; remove.textContent = "Retirer de l'historique"; }, 3000);
        return;
      }
      SwapData.removeHistory(entry.id);
      li.remove();
      route();
    });
    detail.appendChild(remove);
  }

  /* ---------- Accueil ---------- */

  function renderHome() {
    const groups = SwapData.groups();
    const list = $("groupList");
    list.innerHTML = "";
    groups.forEach(g => list.appendChild(groupRow(g, `#groupe/${encodeURIComponent(g.id)}`)));
    $("groupsEmpty").classList.toggle("hidden", groups.length > 0);

    const history = SwapData.history();
    const hList = $("historyList");
    hList.innerHTML = "";
    const visible = historyExpanded ? history : history.slice(0, HISTORY_PREVIEW);
    visible.forEach(h => hList.appendChild(historyRow(h)));
    $("historyEmpty").classList.toggle("hidden", history.length > 0);
    const more = $("historyMore");
    more.classList.toggle("hidden", history.length <= HISTORY_PREVIEW);
    more.textContent = historyExpanded ? "Afficher moins" : `Tout l'historique (${history.length})`;
  }

  $("historyMore").addEventListener("click", () => {
    historyExpanded = !historyExpanded;
    renderHome();
  });

  /* ---------- Choix du groupe ---------- */

  let chooseMode = "classique";

  function renderChoose(mode) {
    chooseMode = mode;
    $("chooseTitle").textContent = MODE_LABEL[mode];
    const list = $("chooseList");
    list.innerHTML = "";
    SwapData.groups().forEach(g => list.appendChild(groupRow(g, modeUrl(mode, g.id))));
  }

  $("chooseNew").addEventListener("click", () => { location.href = modeUrl(chooseMode); });

  /* ---------- Groupe ---------- */

  let currentGroup = null;

  function renderGroup(group) {
    currentGroup = group;
    $("groupName").textContent = group.name;
    $("groupRenameForm").classList.add("hidden");
    $("groupName").parentElement.classList.remove("hidden");
    renderGroupSettings(group);
    $("groupClassic").href = modeUrl("classique", group.id);
    $("groupEdit").href = modeUrl("classique", group.id);
    $("groupLive").href = modeUrl("soiree", group.id);
    $("groupLive").classList.toggle("hidden", !liveEnabled);
    document.querySelector(".group-modes").classList.toggle("two", liveEnabled);

    const entries = SwapData.historyFor(group);
    const list = $("groupHistory");
    list.innerHTML = "";
    entries.forEach(h => list.appendChild(historyRow(h, { showGroup: false })));
    $("groupHistoryEmpty").classList.toggle("hidden", entries.length > 0);
    resetDelete();
  }

  // Familles, exclusions, options et tirages évités, d'un coup d'œil
  function renderGroupSettings(group) {
    const box = $("groupFamilies");
    box.innerHTML = "";
    const lines = (group.lines || []).map(l => SwapData.parseLine(l).map(e => e.name)).filter(l => l.length);
    if (!lines.length) {
      const p = document.createElement("p");
      p.className = "empty-in-sheet";
      p.textContent = "Aucun participant pour l'instant.";
      box.appendChild(p);
    }
    lines.forEach(names => {
      const row = document.createElement("div");
      row.className = "family-line";
      const label = document.createElement("span");
      label.className = "family-label";
      label.textContent = names.length > 1 ? "Famille" : "Seul(e)";
      const who = document.createElement("span");
      who.textContent = names.join(", ");
      row.append(label, who);
      box.appendChild(row);
    });

    const ex = (group.exclusions || []).filter(e => e.a && e.b);
    $("groupExclusions").textContent = ex.length
      ? ex.map(e => e.both !== false ? `${e.a} et ${e.b} ne se piochent pas` : `${e.a} ne pioche pas ${e.b}`).join(" · ")
      : "Aucune";
    const opts = [];
    if (group.options?.noReciprocal) opts.push("Pas d'échange croisé");
    if (group.options?.singleChain) opts.push("Une seule grande chaîne");
    $("groupOptions").textContent = opts.length ? opts.join(" · ") : "Aucune";

    const avoided = SwapData.previousPairs(group, SwapData.members(group)).length;
    $("groupAvoided").classList.toggle("hidden", avoided === 0);
    $("groupAvoided").textContent = `✓ ${avoided} tirage${avoided > 1 ? "s" : ""} des années précédentes ${avoided > 1 ? "seront évités" : "sera évité"} au prochain tirage, dans les deux modes.`;
  }

  $("groupRename").addEventListener("click", () => {
    $("groupName").parentElement.classList.add("hidden");
    $("groupRenameForm").classList.remove("hidden");
    $("groupRenameInput").value = currentGroup.name;
    $("groupRenameInput").focus();
    $("groupRenameInput").select();
  });

  $("groupRenameForm").addEventListener("submit", e => {
    e.preventDefault();
    const name = $("groupRenameInput").value.trim();
    if (name) {
      currentGroup.name = name;
      SwapData.saveGroup(currentGroup);
    }
    renderGroup(currentGroup);
  });

  function resetDelete() {
    const btn = $("groupDelete");
    delete btn.dataset.armed;
    btn.textContent = "Supprimer ce groupe";
  }

  $("groupDelete").addEventListener("click", () => {
    const btn = $("groupDelete");
    if (!btn.dataset.armed) {
      btn.dataset.armed = "1";
      btn.textContent = "Toucher encore : le groupe et ses tirages seront supprimés";
      setTimeout(resetDelete, 3500);
      return;
    }
    SwapData.deleteGroup(currentGroup.id);
    location.hash = "";
  });

  /* ---------- Rejoindre une partie ---------- */

  $("joinCode").addEventListener("input", e => {
    e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, "");
  });

  $("joinForm").addEventListener("submit", e => {
    e.preventDefault();
    const code = $("joinCode").value.trim().toUpperCase();
    if (/^[A-Z]{4}$/.test(code)) location.href = `live.html#${code}`;
    else $("joinCode").focus();
  });

  /* ---------- Démarrage ---------- */

  window.enableLiveMode = function () {
    liveEnabled = true;
    $("modeLive").classList.remove("hidden");
    $("joinForm").classList.remove("hidden");
    document.querySelector(".modes").classList.add("two");
    route();
  };

  window.addEventListener("hashchange", route);
  window.addEventListener("pageshow", e => { if (e.persisted) route(); });
  route();
})();
