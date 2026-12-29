/* Landing Galeria Lenara — leve, sem bibliotecas. */
document.documentElement.classList.add("js");

/* Pinturas reais (art.js, ~780 KB): carregadas fora do caminho crítico,
   para a landing aparecer e animar rápido no celular (v57). */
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

/* Animação premium: stagger 80ms, parallax, pausa oculta */
(function(){
 const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
 const items=document.querySelectorAll(".reveal");
 if(reduced||!("IntersectionObserver" in window)){items.forEach(function(e){e.classList.add("in")});return;}
 var io=new IntersectionObserver(function(es){es.forEach(function(e,i){
  if(e.isIntersecting){e.target.style.setProperty("--d",(i%6)*80+"ms");
   e.target.classList.add("in");io.unobserve(e.target);}});},{threshold:.12});
 items.forEach(function(e){io.observe(e)});
 /* v97: conteúdo nunca fica escondido se o IO falhar/atrasar */
 setTimeout(function(){items.forEach(function(e){e.classList.add("in")});},1600);
 let px=document.querySelectorAll("[data-parallax]"),tick=false;
 addEventListener("scroll",function(){if(tick)return;tick=true;
  requestAnimationFrame(function(){tick=false;const y=scrollY;
   px.forEach(function(e){const m=+e.dataset.parallax||20;
    e.style.transform="translateY("+Math.max(-m,Math.min(m,y*.04))+"px)";});});
 },{passive:true});
 document.addEventListener("visibilitychange",function(){
  document.body.classList.toggle("paused",document.hidden);});
})();

/* Offline também na landing; versão nova recarrega UMA vez (v18) */
if ("serviceWorker" in navigator) {
  var hadController = !!navigator.serviceWorker.controller;
  var reloading = false; /* v100: trava em memória + localStorage */
  navigator.serviceWorker.addEventListener("controllerchange", function () {
    if (!hadController) { hadController = true; return; }
    if (reloading) return;
    try {
      var last = Number(localStorage.getItem("galeria-sw-reloaded-at") || 0);
      if (Date.now() - last < 60000) return; // proteção contra loop
      localStorage.setItem("galeria-sw-reloaded-at", String(Date.now()));
    } catch (e) {}
    reloading = true;
    location.reload();
  });
  /* v100 crash iPhone: sem reg.update() a cada abertura. */
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(function () {});
}
