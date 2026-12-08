/*
 * Tableau du tirage complet pour le meneur, partagé par les deux modes.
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
        const td = document.createElement("td");
        td.textContent = receiver;
        tr.append(th, td);
        body.appendChild(tr);
      });
    table.appendChild(body);
    container.appendChild(table);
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
