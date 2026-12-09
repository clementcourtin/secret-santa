/*
 * Tableau du tirage complet pour le meneur, partagé par les deux modes.
 * Chaque prénom tiré est masqué : on l'affiche ligne par ligne.
 * pairs : [[qui offre, à qui], ...]
 */
(function () {
  window.renderDrawTable = function (container, pairs, { chain = false } = {}) {
    container.innerHTML = "";

    if (chain) {
      const note = document.createElement("p");
      note.className = "draw-table-note";
      note.textContent = "Grande chaîne : chacun offre à son tour, en suivant la chaîne.";
      container.appendChild(note);
    }

    const table = document.createElement("table");
    table.className = "draw-table";
    const head = document.createElement("thead");
    head.innerHTML = '<tr><th scope="col">Qui offre</th><th scope="col">À qui</th></tr>';
    table.appendChild(head);

    const body = document.createElement("tbody");
    [...pairs]
      .sort((a, b) => a[0].localeCompare(b[0], "fr"))
      .forEach(([giver, receiver]) => {
        const tr = document.createElement("tr");
        const th = document.createElement("th");
        th.scope = "row";
        th.textContent = giver;
        // Le prénom tiré reste masqué : on ne l'affiche que pour la personne qui a oublié
        const td = document.createElement("td");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "reveal-cell";
        btn.textContent = "Afficher";
        btn.setAttribute("aria-label", `Afficher à qui ${giver} offre`);
        btn.addEventListener("click", () => {
          const hidden = !btn.classList.contains("shown");
          btn.classList.toggle("shown", hidden);
          btn.textContent = hidden ? receiver : "Afficher";
          btn.setAttribute("aria-label", hidden ? `${giver} offre à ${receiver}, toucher pour masquer` : `Afficher à qui ${giver} offre`);
        });
        td.appendChild(btn);
        tr.append(th, td);
        body.appendChild(tr);
      });
    table.appendChild(body);
    container.appendChild(table);

    // Tout afficher d'un coup, après confirmation
    const all = document.createElement("button");
    all.type = "button";
    all.className = "reveal-all";
    all.textContent = "Tout afficher";
    all.addEventListener("click", () => {
      if (!all.dataset.armed) {
        all.dataset.armed = "1";
        all.textContent = "Toucher encore pour tout afficher";
        setTimeout(() => { delete all.dataset.armed; all.textContent = "Tout afficher"; }, 3000);
        return;
      }
      table.querySelectorAll(".reveal-cell:not(.shown)").forEach(b => b.click());
      all.remove();
    });
    container.appendChild(all);
  };

  // Bouton qui affiche ou masque le tableau juste sous lui
  window.bindDrawToggle = function (button, container, getData, labels = ["Voir tous les tirages", "Masquer les tirages"]) {
    button.textContent = labels[0];
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("click", () => {
      const open = container.classList.contains("hidden");
      if (open) {
        const data = getData();
        if (!data) return;
        renderDrawTable(container, data.pairs, { chain: data.chain });
      }
      container.classList.toggle("hidden", !open);
      button.textContent = labels[open ? 1 : 0];
      button.setAttribute("aria-expanded", String(open));
    });
  };

  // Referme le tableau (ex. quand on change d'écran)
  window.closeDrawToggle = function (button, container, labels = ["Voir tous les tirages", "Masquer les tirages"]) {
    container.classList.add("hidden");
    container.innerHTML = "";
    button.textContent = labels[0];
    button.setAttribute("aria-expanded", "false");
  };
})();
