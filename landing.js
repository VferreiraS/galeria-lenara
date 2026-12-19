/* Landing Galeria Lenara — leve, sem bibliotecas. */
document.documentElement.classList.add("js");

/* Pinturas reais (art.js) */
(function () {
  var art = window.GALERIA_ART || {};
  document.querySelectorAll("[data-art]").forEach(function (img) {
    var src = art[img.getAttribute("data-art")];
    if (src) img.src = src;
  });
})();

/* Demonstração: troca de telas */
(function () {
  var notes = {
    fotos: "Fotos como telas, com legenda manuscrita.",
    textos: "Textos na mesma linha do tempo das fotos.",
    stories: "Story em tela cheia, com progresso — some em 24 horas."
  };
  var pills = document.querySelectorAll("[data-demo]");
  var screens = document.querySelectorAll("[data-screen]");
  var note = document.getElementById("demoNote");
  pills.forEach(function (pill) {
    pill.addEventListener("click", function () {
      var name = pill.getAttribute("data-demo");
      pills.forEach(function (p) { p.setAttribute("aria-pressed", String(p === pill)); });
      screens.forEach(function (s) { s.hidden = s.getAttribute("data-screen") !== name; });
      if (note) note.textContent = notes[name] || "";
    });
  });
})();

/* Entrada suave ao rolar */
(function () {
  var items = document.querySelectorAll(".reveal");
  if (!("IntersectionObserver" in window) ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    items.forEach(function (el) { el.classList.add("in"); });
    return;
  }
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
    });
  }, { threshold: 0.12 });
  items.forEach(function (el) { io.observe(el); });
})();

/* Offline também na landing */
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(function () {});
}
