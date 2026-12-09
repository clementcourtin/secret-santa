/*
 * SwapIt – données communes aux deux modes (tout reste sur ce téléphone).
 *
 *  Groupe   : « Noël famille », « Amis de prépa »… avec ses familles (une ligne par
 *             foyer), ses exclusions et ses options.
 *  Historique : chaque tirage, quel que soit le mode :
 *             - complet (pairs) quand on l'a fait sur ce téléphone ou mené en soirée ;
 *             - personnel (mine) quand on a participé à une soirée menée par quelqu'un d'autre.
 *
 * Les tirages des années précédentes d'un groupe sont évités automatiquement.
 * Dépend de normalize() (tirage.js).
 */
(function () {
  const KEY = "swapit-data";
  const MAX_HISTORY = 200;
  const PREVIOUS_YEARS = 3;

  // ?test (mode soirée) : stockage par onglet pour simuler plusieurs téléphones
  const storage = new URLSearchParams(location.search).has("test") ? sessionStorage : localStorage;

  const read = key => {
    try { return JSON.parse(storage.getItem(key)); } catch (e) { return null; }
  };
  const write = (key, value) => {
    try { storage.setItem(key, JSON.stringify(value)); } catch (e) { /* stockage indisponible */ }
  };

  const uid = prefix => `${prefix}${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  const norm = s => normalize(String(s || ""));
  const yearOf = ts => new Date(ts).getFullYear();

  let data = null;

  function load() {
    if (data) return data;
    data = read(KEY);
    if (!data || !data.groups || !Array.isArray(data.history)) {
      data = { version: 1, groups: {}, history: [] };
      migrate();
      save();
    }
    return data;
  }

  function save() {
    data.history.sort((a, b) => b.at - a.at);
    data.history = data.history.slice(0, MAX_HISTORY);
    write(KEY, data);
  }

  /* ---------- Lignes « Papa (Tom), Maman » ↔ familles ---------- */

  // Une ligne = un foyer ; « (Tom) » = personne piochée l'an dernier (saisie manuelle)
  function parseLine(line) {
    return String(line || "")
      .split(/\s*,\s*/)
      .map(e => e.trim())
      .filter(Boolean)
      .map(entry => {
        const m = entry.match(/^(.+?)(?:\s*\((.*)\))?$/);
        return m ? { name: m[1].trim(), prev: (m[2] || "").trim() } : null;
      })
      .filter(e => e && norm(e.name));
  }

  function members(group) {
    const names = [];
    (group.lines || []).forEach(line => parseLine(line).forEach(e => names.push(e.name)));
    return names;
  }

  /* ---------- Groupes ---------- */

  function groups() {
    return Object.values(load().groups).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  function getGroup(id) {
    return load().groups[id] || null;
  }

  function findGroupByName(name) {
    const n = norm(name);
    return n ? groups().find(g => norm(g.name) === n) || null : null;
  }

  function defaultName() {
    const base = "Nouveau groupe";
    let name = base;
    let i = 2;
    while (findGroupByName(name)) name = `${base} ${i++}`;
    return name;
  }

  function createGroup(name) {
    const g = {
      id: uid("g"),
      name: (name || "").trim() || defaultName(),
      lines: [],
      exclusions: [],
      options: {},
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    load().groups[g.id] = g;
    save();
    return g;
  }

  function saveGroup(group) {
    group.updatedAt = Date.now();
    load().groups[group.id] = group;
    save();
    return group;
  }

  // Supprime le groupe et son historique
  function deleteGroup(id) {
    const g = getGroup(id);
    if (!g) return;
    delete data.groups[id];
    data.history = data.history.filter(h => h.groupId !== id);
    save();
  }

  /* ---------- Historique ---------- */

  function history() {
    return load().history.slice();
  }

  function historyFor(group) {
    const n = norm(group.name);
    return history().filter(h => h.groupId === group.id || (!h.groupId && n && norm(h.groupName) === n));
  }

  // entry : { groupId?, groupName, mode: "classique" | "soiree", pairs? | mine?, code?, chain? }
  function addHistory(entry) {
    load();
    const e = { id: uid("h"), at: Date.now(), ...entry };
    if (e.code) {
      const same = data.history.find(h => h.code === e.code);
      if (same) {
        if (same.pairs && !e.pairs) return same; // on garde le tirage complet
        data.history = data.history.filter(h => h !== same);
      }
    }
    // Tirage refait le même jour sur ce téléphone : on remplace le précédent
    if (e.mode === "classique" && e.groupId) {
      const today = new Date().toDateString();
      data.history = data.history.filter(h =>
        !(h.mode === "classique" && h.groupId === e.groupId && new Date(h.at).toDateString() === today));
    }
    data.history.push(e);
    save();
    return e;
  }

  function removeHistory(id) {
    load();
    data.history = data.history.filter(h => h.id !== id);
    save();
  }

  // Paires [donneur, receveur] des années précédentes (hors année en cours) pour ce groupe,
  // limitées aux prénoms présents. Les prénoms sont comparés sans accents ni majuscules.
  function previousPairs(group, names) {
    const year = new Date().getFullYear();
    const present = {};
    names.forEach(n => { present[norm(n)] = n; });
    const pairs = [];
    const seen = new Set();
    historyFor(group)
      .filter(h => yearOf(h.at) < year && yearOf(h.at) >= year - PREVIOUS_YEARS)
      .forEach(h => {
        const list = h.pairs || (h.mine ? [[h.mine.giver, h.mine.receiver]] : []);
        list.forEach(([g, r]) => {
          const a = present[norm(g)];
          const b = present[norm(r)];
          const key = `${norm(g)}>${norm(r)}`;
          if (a && b && a !== b && !seen.has(key)) {
            seen.add(key);
            pairs.push([a, b]);
          }
        });
      });
    return pairs;
  }

  // Personnes que ce téléphone a piochées les années précédentes pour une partie de ce nom
  function myPreviousReceivers(groupName) {
    const year = new Date().getFullYear();
    const n = norm(groupName);
    return [...new Set(history()
      .filter(h => yearOf(h.at) < year && yearOf(h.at) >= year - PREVIOUS_YEARS)
      .filter(h => !n || norm(h.groupName) === n)
      .map(h => h.mine?.receiver)
      .filter(Boolean)
      .map(norm))];
  }

  /* ---------- Reprise des données des versions précédentes ---------- */

  function migrate() {
    const display = {}; // prénom normalisé → prénom tel qu'écrit
    const remember = name => { if (name && !display[norm(name)]) display[norm(name)] = name; };
    const pretty = n => display[n] || n.charAt(0).toUpperCase() + n.slice(1);

    // 1) Mode classique : listes enregistrées (et la toute première version à liste unique)
    let profiles = read("swapit-tirages");
    if (!profiles?.list) {
      const old = read("swapit-groups");
      if (Array.isArray(old) && old.length) {
        profiles = { list: { t1: {
          name: "Ma liste", groups: old,
          exclusions: read("swapit-exclusions") || [], options: read("swapit-options") || {},
          lastDraw: read("swapit-last-draw")
        } } };
      }
    }
    Object.values(profiles?.list || {}).forEach(p => {
      const g = {
        id: uid("g"),
        name: (p.name && p.name !== "Mon tirage" ? p.name : "Ma liste"),
        lines: (p.groups || []).filter(l => typeof l === "string" && l.trim()),
        exclusions: (p.exclusions || []).filter(e => e.a && e.b),
        options: p.options || {},
        createdAt: Date.now(),
        updatedAt: p.lastDraw?.at || Date.now() - 1
      };
      if (!g.lines.length && !p.lastDraw) return;
      data.groups[g.id] = g;
      members(g).forEach(remember);
      if (p.lastDraw?.draw) {
        data.history.push({
          id: uid("h"), groupId: g.id, groupName: g.name, mode: "classique",
          at: p.lastDraw.at || new Date(p.lastDraw.year, 11, 24).getTime(),
          chain: !!p.lastDraw.chain, pairs: Object.entries(p.lastDraw.draw)
        });
      }
    });

    // 2) Mode soirée : parties menées (tirages complets)
    (read("swapit-live-led") || []).forEach(p => {
      (p.pairs || []).forEach(([a, b]) => { remember(a); remember(b); });
      data.history.push({
        id: uid("h"), groupId: null, groupName: p.name || `Partie ${p.code}`, mode: "soiree",
        at: p.at || Date.now(), code: p.code, chain: !!p.chain, pairs: p.pairs || []
      });
    });

    // 3) Mode soirée : tirages personnels
    (read("swapit-live-history") || []).forEach(h => {
      if (data.history.some(e => e.code && e.code === h.code)) return;
      data.history.push({
        id: uid("h"), groupId: null, groupName: h.party || `Partie ${h.code}`, mode: "soiree",
        at: h.at || new Date(h.year, 11, 24).getTime(), code: h.code,
        mine: { giver: h.giver || "", receiver: h.receiver }
      });
    });

    // 4) Mode soirée : réglages enregistrés → groupes (ou fusion avec un groupe du même nom)
    Object.values(read("swapit-live-templates") || {}).forEach(t => {
      if (!t.name) return;
      const fams = {};
      Object.entries(t.families || {}).forEach(([n, f]) => (fams[f] ||= []).push(pretty(n)));
      const lines = Object.values(fams).map(f => f.join(", "));
      const existing = Object.values(data.groups).find(g => norm(g.name) === norm(t.name));
      const g = existing || {
        id: uid("g"), name: t.name, lines: [], exclusions: [], options: {},
        createdAt: Date.now(), updatedAt: t.savedAt || Date.now()
      };
      if (!existing) {
        g.lines = lines;
        g.exclusions = (t.exclusions || []).map(e => ({ a: pretty(e.a), b: pretty(e.b), both: !!e.both }));
        g.options = t.options || {};
        data.groups[g.id] = g;
      }
      // rattache l'historique de ce nom au groupe
      data.history.forEach(h => { if (!h.groupId && norm(h.groupName) === norm(g.name)) h.groupId = g.id; });
      // les personnes « seules » n'étaient pas enregistrées : on les retrouve dans l'historique
      if (!existing) {
        const known = new Set(members(g).map(norm));
        data.history.filter(h => h.groupId === g.id && h.pairs).forEach(h => h.pairs.forEach(([a]) => {
          if (!known.has(norm(a))) { known.add(norm(a)); g.lines.push(a); }
        }));
      }
    });
  }

  // Un membre change de prénom (« Maman » rejoint en tant que « Sophie ») :
  // le groupe et son historique suivent, pour que ses anciens tirages restent évités.
  function renameMember(group, oldName, newName) {
    const o = norm(oldName);
    if (!o || !newName || o === norm(newName)) return;
    const swap = n => (norm(n) === o ? newName : n);
    group.lines = (group.lines || []).map(line => line
      .split(/\s*,\s*/)
      .map(entry => {
        const m = entry.match(/^(.+?)(\s*\(.*\))?$/);
        return m && norm(m[1]) === o ? newName + (m[2] || "") : entry;
      })
      .join(", "));
    group.exclusions = (group.exclusions || []).map(e => ({ ...e, a: swap(e.a), b: swap(e.b) }));
    load().history.forEach(h => {
      if (h.groupId !== group.id) return;
      if (h.pairs) h.pairs = h.pairs.map(([g, r]) => [swap(g), swap(r)]);
      if (h.mine) h.mine = { giver: swap(h.mine.giver), receiver: swap(h.mine.receiver) };
    });
    saveGroup(group);
  }

  window.SwapData = {
    renameMember,
    parseLine, members,
    groups, getGroup, findGroupByName, createGroup, saveGroup, deleteGroup, defaultName,
    history, historyFor, addHistory, removeHistory,
    previousPairs, myPreviousReceivers
  };
})();
