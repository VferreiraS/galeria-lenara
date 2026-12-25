/*
 * natal.js — Galeria Lenara v86 (Natal) · v86
 * Módulo autônomo (IIFE, vanilla, sem rede/biblioteca/custo).
 * NÃO edita app.js nem a chave "galeria-prefs" (bell/email/dark/
 * backupEmail continuam só do app.js, padrão prefDark/#cfgAppearance).
 *
 * Preferência própria:
 *   localStorage["galeria-natal"] = "on" | "off"  (ausente = ligado)
 *   Leitura tolerante: "true"/"1"/{"on":true} ligam;
 *   "false"/"0"/{"on":false} desligam; lixo/erro de storage = ligado.
 *   Ligado  -> <html data-natal="on">  + decorações no DOM
 *   Desligado -> atributo REMOVIDO (espelha applyDarkMode, que apaga
 *   data-theme) + decorações removidas do DOM + neve parada.
 *   Sincroniza entre abas via evento "storage" e avisa a integração
 *   com CustomEvent "galeria:natal" { detail: { ligado } } no document.
 *
 * Toggle: se #cfgAppearance existir (agora ou depois — MutationObserver
 * espera), injeta uma vez:
 *   <button id="prefNatal" class="cfg-toggle natal-toggle"
 *           aria-pressed="true|false">
 *     <span class="natal-toggle-rotulo">Natal 🎄</span>
 *     <span class="natal-toggle-valor">Ligado|Desligado</span>
 *   </button> + <p class="natal-toggle-nota">…</p>
 *   (botão com aria-pressed, não checkbox: estado anunciado sozinho)
 *
 * Decorações injetadas (tudo createElement/textContent — ZERO innerHTML,
 * nenhum dado externo; nenhum handler inline; nenhum atributo style):
 *   #natalRoot.natal-root            (filho do <body>, 1 só)
 *     canvas.natal-neve              aria-hidden, neve leve (ver abaixo)
 *     div.natal-pisca                aria-hidden
 *       span.natal-fio
 *       span.natal-lampada.natal-cor-1..5   (--natal-i, --natal-atraso)
 *     div.natal-guirlanda            aria-hidden
 *       span.natal-folha ×12 (--natal-i) · span.natal-bolinha.natal-cor-*
 *       span.natal-laco "🎀"
 *     div.natal-treno                aria-hidden, spans "🦌🦌🛷🎅"
 *     button.natal-arvore[.is-acesa] aria-pressed + aria-label
 *       span.natal-estrela-topo "★" · span.natal-camada-1/2/3
 *       span.natal-bolinha.natal-cor-* · span.natal-tronco
 *       span.natal-estrelinha "✦"  (só no toque que ACENDE; some sozinha,
 *                                    --natal-x/--natal-y/--natal-atraso)
 *   Estados no root p/ o CSS: .natal-pausado (modal aberto/aba oculta:
 *   pausar animações CSS) e .natal-reduzido (prefers-reduced-motion).
 *   Únicos estilos via JS: custom properties por CSSOM
 *   (el.style.setProperty) — mesmo padrão do app.js (--ar/--mx/--a);
 *   a CSP style-src 'self' bloqueia style="" e <style>, não CSSOM.
 *   Todo o resto (posição, cor, animação) é classe no CSS da v86.
 *
 * CONTRATO p/ o CSS (frente de estilos) — sem ele nada quebra, só fica
 * sem enfeite: posicionar .natal-root fixed inset-0 pointer-events:none
 * com z-index ABAIXO de cfg(55)/bottom-nav(60)/modais e acima do fundo;
 * .natal-arvore pointer-events:auto, alvo MÍNIMO 44×44px e
 * :focus-visible visível; animações de pisca/trenó/estrelinha com
 * animation-play-state:paused em .natal-pausado; em
 * @media (prefers-reduced-motion: reduce) e .natal-reduzido: sem
 * animação (trenó parado ou escondido, pisca aceso parado).
 *
 * Neve (canvas): ≤70 flocos (≤35 com Save-Data), DPR ≤1,5 (1 com
 * Save-Data), ~30fps, pausa de verdade (sem rAF) com aba oculta, modal
 * aberto, Natal desligado ou reduced-motion (neste, 1 quadro estático).
 * Modal = seletores do starlight.js visíveis (hidden/display checados).
 *
 * Acessibilidade: decoração toda aria-hidden; só 2 controles reais
 * (toggle e árvore), ambos <button type="button"> com aria-pressed e
 * rótulo que diz a ação; árvore ≥44px pelo contrato CSS acima.
 *
 * Integração (quem publica, não esta frente): <script src="../natal.js
 * ?v=86" defer> depois do app.js + CSS + bump ?v=/cache do SW juntos.
 * API de diagnóstico/integração: window.GaleriaNatal =
 *   { ligado(), definir(on), alternar(), estado(), destruir(), iniciar() }
 *   (sem dado pessoal; destruir() remove tudo e os listeners).
 */
(function () {
  "use strict";
  if (window.GaleriaNatal) return; /* carregado 2×: 1 módulo só */

  const CHAVE = "galeria-natal";
  const SELETOR_MODAL = "#lightbox, #storyViewer, #chatPhotoViewer, " +
    "#chatPanel, #notifPanel, #cfgPanel, .sheet, .dazz-cam, " +
    '[aria-modal="true"]';
  const CORES = 5;               /* .natal-cor-1..5 no CSS */
  const LAMPADAS = 24;
  const FOLHAS = 12;
  const BOLINHAS_GUIRLANDA = 8;
  const BOLINHAS_ARVORE = 9;
  const ESTRELINHAS = 10;
  const NEVE_MAX = 70;
  const NEVE_MAX_ECONOMIA = 35;
  const INTERVALO_QUADRO_MS = 1000 / 30;

  const mqReduzido = window.matchMedia
    ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

  let ligado = lerPreferencia();
  let arvoreAcesa = true;        /* estado da árvore: só na sessão */
  let reduzido = !!(mqReduzido && mqReduzido.matches);
  let modalAberto = false;
  let root = null;               /* #natalRoot */
  let neve = null;               /* canvas.natal-neve */
  let ctx = null;
  let flocos = [];
  let rafId = 0;
  let ultimoQuadro = 0;
  let timerResize = 0;
  let checagemAgendada = false;
  let observadorModal = null;
  let observadorToggle = null;
  let destruido = false;

  /* ---------- preferência (chave própria, nunca galeria-prefs) ---------- */
  function lerPreferencia() {
    try {
      const bruto = localStorage.getItem(CHAVE);
      if (bruto === null || bruto === "") return true; /* default: ligado */
      const v = String(bruto).trim().toLowerCase();
      if (v === "off" || v === "false" || v === "0") return false;
      if (v === "on" || v === "true" || v === "1") return true;
      const obj = JSON.parse(bruto);
      if (obj && typeof obj === "object") {
        if (typeof obj.on === "boolean") return obj.on;
        if (typeof obj.ligado === "boolean") return obj.ligado;
      }
      return true;
    } catch { return true; } /* storage bloqueado: default ligado */
  }
  function salvarPreferencia() {
    try { localStorage.setItem(CHAVE, ligado ? "on" : "off"); } catch {}
  }

  /* ---------- helpers DOM (sem innerHTML) ---------- */
  function el(tag, classe, texto) {
    const n = document.createElement(tag);
    if (classe) n.className = classe;
    if (texto !== undefined) n.textContent = texto;
    return n;
  }
  function decorativo(n) { n.setAttribute("aria-hidden", "true"); return n; }
  function bolinha(i) {
    return el("span", "natal-bolinha natal-cor-" + ((i % CORES) + 1));
  }

  /* ---------- construção das decorações ---------- */
  function montarPisca() {
    const caixa = decorativo(el("div", "natal-pisca"));
    caixa.appendChild(el("span", "natal-fio"));
    for (let i = 0; i < LAMPADAS; i++) {
      const lampada = el("span",
        "natal-lampada natal-cor-" + ((i % CORES) + 1));
      lampada.style.setProperty("--natal-i", String(i));
      lampada.style.setProperty("--natal-atraso",
        ((i % CORES) * 0.18).toFixed(2) + "s");
      caixa.appendChild(lampada);
    }
    return caixa;
  }
  function montarGuirlanda() {
    const caixa = decorativo(el("div", "natal-guirlanda-topo"));
    for (let i = 0; i < FOLHAS; i++) {
      const folha = el("span", "natal-folha");
      folha.style.setProperty("--natal-i", String(i));
      caixa.appendChild(folha);
    }
    for (let i = 0; i < BOLINHAS_GUIRLANDA; i++) {
      const b = bolinha(i);
      b.style.setProperty("--natal-i", String(i));
      caixa.appendChild(b);
    }
    caixa.appendChild(el("span", "natal-laco", "🎀"));
    return caixa;
  }
  function montarTreno() {
    const caixa = decorativo(el("div", "natal-treno"));
    ["🦌", "🦌", "🛷", "🎅"].forEach((g) => {
      caixa.appendChild(el("span", "natal-treno-parte", g));
    });
    return caixa;
  }
  function rotuloArvore() {
    return arvoreAcesa
      ? "Árvore de Natal acesa. Toque para apagar as luzes"
      : "Árvore de Natal apagada. Toque para acender as luzes";
  }
  function montarArvore() {
    const btn = el("button", "natal-arvore-btn");
    btn.type = "button";
    btn.setAttribute("aria-pressed", arvoreAcesa ? "true" : "false");
    btn.setAttribute("aria-label", rotuloArvore());
    btn.classList.toggle("is-acesa", arvoreAcesa);
    btn.appendChild(decorativo(el("span", "natal-estrela-topo", "★")));
    for (let c = 1; c <= 3; c++) {
      btn.appendChild(decorativo(el("span", "natal-camada-" + c)));
    }
    for (let i = 0; i < BOLINHAS_ARVORE; i++) {
      const b = decorativo(bolinha(i));
      b.style.setProperty("--natal-i", String(i));
      btn.appendChild(b);
    }
    btn.appendChild(decorativo(el("span", "natal-tronco")));
    btn.addEventListener("click", () => {
      arvoreAcesa = !arvoreAcesa;
      btn.classList.toggle("is-acesa", arvoreAcesa);
      btn.setAttribute("aria-pressed", arvoreAcesa ? "true" : "false");
      btn.setAttribute("aria-label", rotuloArvore());
      if (arvoreAcesa) soltarEstrelinhas(btn);
    });
    return btn;
  }
  function soltarEstrelinhas(btn) {
    if (reduzido) return; /* reduced-motion: acende, sem explosão */
    btn.querySelectorAll(".natal-estrelinha").forEach((n) => n.remove());
    for (let i = 0; i < ESTRELINHAS; i++) {
      const angulo = (Math.PI * 2 * i) / ESTRELINHAS;
      const distancia = 34 + (i % 3) * 12;
      const estrela = decorativo(el("span", "natal-estrelinha", "✦"));
      estrela.style.setProperty("--natal-x",
        Math.round(Math.cos(angulo) * distancia) + "px");
      estrela.style.setProperty("--natal-y",
        Math.round(Math.sin(angulo) * distancia) + "px");
      estrela.style.setProperty("--natal-atraso",
        (i * 0.03).toFixed(2) + "s");
      btn.appendChild(estrela);
      setTimeout(() => estrela.remove(), 1100);
    }
  }
  function montarRoot() {
    root = el("div", "natal-root");
    root.id = "natalRoot";
    neve = decorativo(el("canvas", "natal-neve-canvas"));
    ctx = neve.getContext ? neve.getContext("2d") : null;
    root.appendChild(neve);
    root.appendChild(montarPisca());
    root.appendChild(montarGuirlanda());
    root.appendChild(montarTreno());
    document.body.appendChild(root);
    document.body.appendChild(montarArvore()); /* v90: botão fora da root z0 */
    montarSaudacaoECartao();
    sincronizarClassesRoot();
    dimensionarNeve();
  }
  function montarSaudacaoECartao() {
    const gate = document.querySelector(".gate-hero");
    if (gate && !document.getElementById("natalSaudacao")) {
      const g = el("p", "natal-saudacao", "🎄 Feliz Natal, Vitor e Lenara 🌻");
      g.id = "natalSaudacao";
      gate.appendChild(g);
    }
    const main = document.getElementById("main");
    if (main && !document.getElementById("natalCard")) {
      const card = el("section", "natal-card");
      card.id = "natalCard";
      card.setAttribute("aria-label", "Cartão de Natal de Vitor e Lenara");
      const cena = decorativo(el("div", "natal-card-cena"));
      cena.appendChild(el("span", "natal-arvore natal-tam-g"));
      const pres = el("span", "natal-presente");
      cena.appendChild(pres);
      const pres2 = el("span", "natal-presente natal-presente--verde");
      cena.appendChild(pres2);
      cena.appendChild(el("span", "natal-sino"));
      card.appendChild(cena);
      const txt = el("div", "natal-card-texto");
      txt.appendChild(el("h2", "", "Feliz Natal, Vitor e Lenara 🎄"));
      txt.appendChild(el("p", "",
        "Pisca-pisca aceso, guirlanda na porta, presépio montado, " +
        "meias esperando o Papai Noel e panetone na ceia — " +
        "nosso Natal brasileiro, com girassóis. 🌻"));
      txt.appendChild(decorativo(el("p", "natal-card-icones",
        "🛖 presépio · 🧦 meias · 🎁 presentes · 🔔 sino · 🍞 panetone · 🦌 trenó")));
      card.appendChild(txt);
      const stories = main.querySelector(".stories-wrap");
      if (stories) main.insertBefore(card, stories);
      else main.prepend(card);
    }
  }
  function removerSaudacaoECartao() {
    const g = document.getElementById("natalSaudacao");
    if (g) g.remove();
    const c = document.getElementById("natalCard");
    if (c) c.remove();
  }
  function removerRoot() {
    removerSaudacaoECartao();
    pararNeve();
    if (root) root.remove();
    document.querySelectorAll(".natal-arvore-btn").forEach((n) => n.remove()); /* v90 */
    root = null; neve = null; ctx = null; flocos = [];
  }
  function sincronizarClassesRoot() {
    if (!root) return;
    root.classList.toggle("natal-reduzido", reduzido);
    root.classList.toggle("natal-pausado",
      modalAberto || document.hidden);
  }

  /* ---------- neve leve (canvas) ---------- */
  function economiaDados() {
    return !!(navigator.connection && navigator.connection.saveData);
  }
  function dimensionarNeve() {
    if (!neve || !ctx) return;
    const largura = window.innerWidth || 0;
    const altura = window.innerHeight || 0;
    if (!largura || !altura) return;
    const dpr = Math.min(window.devicePixelRatio || 1,
      economiaDados() ? 1 : 1.5);
    neve.width = Math.round(largura * dpr);
    neve.height = Math.round(altura * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const teto = economiaDados() ? NEVE_MAX_ECONOMIA : NEVE_MAX;
    const total = Math.max(18,
      Math.min(teto, Math.round((largura * altura) / 22000)));
    flocos = [];
    for (let i = 0; i < total; i++) {
      flocos.push({
        x: Math.random() * largura,
        y: Math.random() * altura,
        r: 1 + Math.random() * 2.2,
        vy: 18 + Math.random() * 34,       /* px/s: cai devagar */
        fase: Math.random() * Math.PI * 2,
        balanco: 6 + Math.random() * 14,
        alfa: 0.35 + Math.random() * 0.55
      });
    }
    if (reduzido) desenharNeve(0, true);   /* quadro estático */
    else agendarNeve();
  }
  function desenharNeve(agora, estatico) {
    if (!ctx || !neve) return;
    const largura = window.innerWidth || 0;
    const altura = window.innerHeight || 0;
    const dt = estatico || !ultimoQuadro
      ? 0 : Math.min(0.05, (agora - ultimoQuadro) / 1000);
    ultimoQuadro = agora;
    ctx.clearRect(0, 0, largura, altura);
    ctx.fillStyle = "#ffffff";
    for (const f of flocos) {
      if (!estatico) {
        f.y += f.vy * dt;
        f.fase += dt * 0.9;
        if (f.y - f.r > altura) { f.y = -f.r; f.x = Math.random() * largura; }
      }
      ctx.globalAlpha = f.alfa;
      ctx.beginPath();
      ctx.arc(f.x + Math.sin(f.fase) * f.balanco, f.y, f.r, 0,
        Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  function deveNevar() {
    return ligado && !destruido && !!root && !!ctx && !reduzido &&
      !document.hidden && !modalAberto;
  }
  function agendarNeve() {
    if (rafId || !deveNevar()) return;
    rafId = requestAnimationFrame(quadroNeve);
  }
  function quadroNeve(agora) {
    rafId = 0;
    if (!deveNevar()) return;              /* pausa de verdade */
    if (agora - ultimoQuadro >= INTERVALO_QUADRO_MS - 1) {
      desenharNeve(agora, false);
    }
    agendarNeve();
  }
  function pararNeve() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0; ultimoQuadro = 0;
  }

  /* ---------- modal aberto? (pausa neve + animações CSS) ---------- */
  function algumModalVisivel() {
    const candidatos = document.querySelectorAll(SELETOR_MODAL);
    for (const n of candidatos) {
      if (n.hidden || !n.getClientRects().length) continue;
      const estilo = window.getComputedStyle(n);
      if (estilo.display !== "none" && estilo.visibility !== "hidden") {
        return true;
      }
    }
    return false;
  }
  function checarModal() {
    checagemAgendada = false;
    const aberto = ligado ? algumModalVisivel() : false;
    if (aberto !== modalAberto) {
      modalAberto = aberto;
      sincronizarClassesRoot();
      if (modalAberto) pararNeve(); else agendarNeve();
    }
  }
  function agendarChecagemModal() {
    if (checagemAgendada || destruido) return;
    checagemAgendada = true;
    requestAnimationFrame(checarModal);
  }

  /* ---------- toggle em #cfgAppearance ---------- */
  function sincronizarToggle() {
    const btn = document.getElementById("prefNatal");
    if (!btn) return;
    btn.setAttribute("aria-pressed", ligado ? "true" : "false");
    btn.setAttribute("aria-label",
      ligado ? "Natal ligado. Toque para desligar as decorações"
             : "Natal desligado. Toque para ligar as decorações");
    const valor = btn.querySelector(".natal-toggle-valor");
    if (valor) valor.textContent = ligado ? "Ligado" : "Desligado";
  }
  function montarToggle() {
    const caixa = document.getElementById("cfgAppearance");
    if (!caixa) return false;
    if (!document.getElementById("prefNatal")) {
      const btn = el("button", "cfg-toggle natal-toggle");
      btn.type = "button";
      btn.id = "prefNatal";
      btn.appendChild(el("span", "natal-toggle-rotulo", "Natal 🎄"));
      btn.appendChild(el("span", "natal-toggle-valor",
        ligado ? "Ligado" : "Desligado"));
      btn.addEventListener("click", () => definir(!ligado, true));
      const nota = el("p", "natal-toggle-nota",
        "Pisca-pisca, árvore, guirlanda, neve e trenó. " +
        "A escolha fica lembrada neste aparelho.");
      caixa.appendChild(btn);
      caixa.appendChild(nota);
    }
    sincronizarToggle();
    return true;
  }
  function esperarToggle() {
    if (montarToggle() || observadorToggle || !document.body) return;
    observadorToggle = new MutationObserver(() => {
      if (montarToggle()) {
        observadorToggle.disconnect();
        observadorToggle = null;
      }
    });
    observadorToggle.observe(document.body,
      { childList: true, subtree: true });
  }

  /* ---------- aplicar estado ---------- */
  function aplicar() {
    if (ligado) document.documentElement.dataset.natal = "on";
    else delete document.documentElement.dataset.natal;
    if (ligado && document.body && !root) montarRoot();
    if (!ligado && root) removerRoot();
    sincronizarClassesRoot();
    sincronizarToggle();
    if (ligado) { agendarChecagemModal(); agendarNeve(); }
    else pararNeve();
  }
  function definir(novo, salvar) {
    const valor = !!novo;
    if (valor === ligado && !salvar) { aplicar(); return ligado; }
    ligado = valor;
    if (salvar) salvarPreferencia();
    aplicar();
    document.dispatchEvent(new CustomEvent("galeria:natal",
      { detail: { ligado: ligado } }));
    return ligado;
  }

  /* ---------- listeners ---------- */
  function aoVisibilidade() {
    sincronizarClassesRoot();
    if (document.hidden) pararNeve(); else agendarNeve();
  }
  function aoResize() {
    clearTimeout(timerResize);
    timerResize = setTimeout(dimensionarNeve, 150);
  }
  function aoStorage(e) {
    if (e.key !== CHAVE && e.key !== null) return;
    definir(lerPreferencia(), false); /* outra aba mandou: não regrava */
  }
  function aoReduzido() {
    reduzido = !!(mqReduzido && mqReduzido.matches);
    sincronizarClassesRoot();
    if (reduzido) { pararNeve(); desenharNeve(0, true); }
    else agendarNeve();
  }

  function iniciar() {
    destruido = false;
    aplicar();               /* data-natal já; root se body existir */
    esperarToggle();
    if (!observadorModal && document.body) {
      observadorModal = new MutationObserver((mutacoes) => {
        /* ignora o que nós mesmos mudamos (sem loop) */
        const relevante = mutacoes.some((m) =>
          !(root && root.contains(m.target)));
        if (relevante) agendarChecagemModal();
      });
      observadorModal.observe(document.body, {
        attributes: true, subtree: true,
        attributeFilter: ["hidden", "class", "style", "aria-modal"]
      });
    }
    document.addEventListener("visibilitychange", aoVisibilidade);
    window.addEventListener("resize", aoResize);
    window.addEventListener("storage", aoStorage);
    if (mqReduzido) {
      if (mqReduzido.addEventListener) {
        mqReduzido.addEventListener("change", aoReduzido);
      } else if (mqReduzido.addListener) mqReduzido.addListener(aoReduzido);
    }
    agendarChecagemModal();
  }
  function destruir() {
    destruido = true;
    removerRoot();
    delete document.documentElement.dataset.natal;
    const btn = document.getElementById("prefNatal");
    if (btn) {
      const nota = btn.parentElement
        ? btn.parentElement.querySelector(".natal-toggle-nota") : null;
      if (nota) nota.remove();
      btn.remove();
    }
    if (observadorModal) { observadorModal.disconnect(); observadorModal = null; }
    if (observadorToggle) { observadorToggle.disconnect(); observadorToggle = null; }
    document.removeEventListener("visibilitychange", aoVisibilidade);
    window.removeEventListener("resize", aoResize);
    window.removeEventListener("storage", aoStorage);
    if (mqReduzido && mqReduzido.removeEventListener) {
      mqReduzido.removeEventListener("change", aoReduzido);
    }
    clearTimeout(timerResize);
  }

  window.GaleriaNatal = {
    ligado: () => ligado,
    definir: (on) => definir(on, true),
    alternar: () => definir(!ligado, true),
    estado: () => ({
      ligado: ligado, arvoreAcesa: arvoreAcesa, reduzido: reduzido,
      modalAberto: modalAberto, flocos: flocos.length,
      nevando: !!rafId, montado: !!root,
      toggle: !!document.getElementById("prefNatal")
    }),
    destruir: destruir,
    iniciar: iniciar
  };

  /* data-natal antes do body (sem flash); resto quando o DOM estiver pronto */
  if (ligado) document.documentElement.dataset.natal = "on";
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", iniciar, { once: true });
  } else iniciar();
})();
