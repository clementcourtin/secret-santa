/*
 * Récapitulatif du tirage pour le meneur, partagé par les deux modes.
 * Produit une page HTML autonome (s'ouvre sur téléphone comme sur ordinateur)
 * où chaque ligne est masquée : on n'affiche que la personne qui a oublié.
 */
(function () {
  const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[c]);

  function buildRecapHtml({ pairs, chain, date, label }) {
    const dateText = date.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
    const rows = [...pairs]
      .sort((a, b) => a[0].localeCompare(b[0], "fr"))
      .map(([giver, receiver], i) => `
      <tr>
        <th scope="row">${escapeHtml(giver)}</th>
        <td>
          <button type="button" class="reveal" aria-controls="r${i}" aria-expanded="false">Afficher</button>
          <span id="r${i}" class="name" hidden>${escapeHtml(receiver)}</span>
        </td>
      </tr>`).join("");

    return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SwapIt – Tirage du ${escapeHtml(dateText)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px 16px; background: #17352b; color: #1e2a25;
    font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif; }
  main { max-width: 560px; margin: 0 auto; background: #faf8f3; border-radius: 6px 6px 18px 18px; padding: 26px 22px; }
  h1 { font-family: Georgia, serif; font-weight: 400; font-size: 30px; margin: 0 0 6px; }
  p { color: #5d6a63; font-size: 14px; line-height: 1.5; margin: 0 0 18px; }
  table { width: 100%; border-collapse: collapse; }
  caption { text-align: left; font-size: 13px; color: #8a8478; padding-bottom: 6px; }
  th, td { text-align: left; padding: 11px 4px; border-top: 1px dashed #d8d2c4; font-size: 16px; }
  th { font-weight: 600; width: 50%; }
  .name { font-family: Georgia, serif; font-size: 18px; color: #b3263e; }
  .reveal, .all { font: inherit; font-size: 14px; border: 1px solid #c9c1ae; background: #fff; color: #234b3d;
    border-radius: 8px; padding: 5px 10px; cursor: pointer; }
  .all { margin-top: 18px; background: transparent; }
  .chain { background: #f3ecdc; border-left: 3px solid #d6a84f; padding: 10px 12px; border-radius: 4px 10px 10px 4px; color: #6b5328; }
  @media print { body { background: #fff; padding: 0; } main { box-shadow: none; } .reveal, .all { display: none; } .name[hidden] { display: inline; } }
</style>
</head>
<body>
<main>
  <h1>Tirage SwapIt</h1>
  <p>${escapeHtml(label)} · ${escapeHtml(dateText)} · ${pairs.length} participants.<br>
  Chaque destinataire est masqué : touchez «\u00a0Afficher\u00a0» seulement pour la personne qui a oublié.</p>
  ${chain ? '<p class="chain">Tirage en une seule grande chaîne : chacun offre à son tour, en suivant la chaîne.</p>' : ""}
  <table>
    <caption>Qui offre à qui</caption>
    <thead><tr><th scope="col">Qui offre</th><th scope="col">À qui</th></tr></thead>
    <tbody>${rows}
    </tbody>
  </table>
  <button type="button" class="all">Tout afficher</button>
</main>
<script>
  document.querySelectorAll(".reveal").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var name = document.getElementById(btn.getAttribute("aria-controls"));
      var open = name.hidden;
      name.hidden = !open;
      btn.textContent = open ? "Masquer" : "Afficher";
      btn.setAttribute("aria-expanded", String(open));
    });
  });
  document.querySelector(".all").addEventListener("click", function () {
    if (!confirm("Afficher tout le tirage ?")) return;
    document.querySelectorAll(".reveal").forEach(function (btn) {
      if (document.getElementById(btn.getAttribute("aria-controls")).hidden) btn.click();
    });
  });
</script>
</body>
</html>`;
  }

  // pairs : [[donneur, receveur], ...]
  window.downloadRecap = function ({ pairs, chain = false, date = new Date(), label = "Tirage" }) {
    const html = buildRecapHtml({ pairs, chain, date, label });
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const iso = date.toISOString().slice(0, 10);
    a.href = url;
    a.download = `SwapIt tirage ${iso}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
})();
