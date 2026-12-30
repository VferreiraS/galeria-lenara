/* Landing Galeria Lenara — leve, sem bibliotecas. */
/* Pinturas reais (art.js, ~780 KB): carregadas fora do caminho crítico,
   para a landing aparecer rápido no celular (v57). */
(function () {
  function assign() {
    const art = window.GALERIA_ART || {};
    document.querySelectorAll("[data-art]").forEach(function (img) {
      const src = art[img.getAttribute("data-art")];
      if (src && !img.getAttribute("src")) img.src = src;
    });
  }
  if (window.GALERIA_ART) { assign(); return; }
  function load() {
    const s = document.createElement("script");
    s.src = "art.js"; s.async = true; s.onload = assign;
    document.head.appendChild(s);
  }
  if ("requestIdleCallback" in window) requestIdleCallback(load, { timeout: 800 });
  else setTimeout(load, 200);
})();

/* Demonstração: troca de telas */
(function () {
  const notes = {
    fotos: "Fotos como telas, com legenda manuscrita.",
    textos: "Textos na mesma linha do tempo das fotos.",
    stories: "Story em tela cheia, com progresso — some em 24 horas."
  };
  const pills = document.querySelectorAll("[data-demo]");
  const screens = document.querySelectorAll("[data-screen]");
  const note = document.getElementById("demoNote");
  pills.forEach(function (pill) {
    pill.addEventListener("click", function () {
      const name = pill.getAttribute("data-demo");
      pills.forEach(function (p) { p.setAttribute("aria-pressed", String(p === pill)); });
      screens.forEach(function (s) { s.hidden = s.getAttribute("data-screen") !== name; });
      if (note) note.textContent = notes[name] || "";
    });
  });
})();

/* Offline também na landing; versão nova recarrega UMA vez (v18) */
if ("serviceWorker" in navigator) {
  var hadController = !!navigator.serviceWorker.controller;
  var reloading = false; /* v100: trava em memória + localStorage */
  var reloadTimer = null;
  /* v106: trava anti-loop não descarta o reload — reagenda até liberar */
  function queueReload() {
    if (reloading) return;
    var espera = 0;
    try {
      var last = Number(localStorage.getItem("galeria-sw-reloaded-at") || 0);
      espera = 60000 - (Date.now() - last);
    } catch (e) {}
    if (espera > 0) {
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(queueReload, espera + 250);
      return;
    }
    try { localStorage.setItem("galeria-sw-reloaded-at", String(Date.now())); } catch (e) {}
    reloading = true;
    location.reload();
  }
  navigator.serviceWorker.addEventListener("controllerchange", function () {
    if (!hadController) { hadController = true; return; }
    queueReload();
  });
  /* v100 crash iPhone: sem reg.update() a cada abertura. */
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(function () {});
}
