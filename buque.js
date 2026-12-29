/*
 * buque.js — Galeria Lenara v92 (buquê de girassóis de pontinhos)
 * Ordem do Vitor (24/12/2026): "Quero que o app todo tenha
 * EXATAMENTE ESSA ANIMAÇÃO" — a do vídeo de referência: buquê só de
 * pontinhos/caracteres brilhantes com glow sobre fundo escuro,
 * girassol central se montando partícula a partícula, caules/folhas
 * verdes de pontinhos, laço + etiqueta "Para Lenara", outros
 * girassóis florescendo ao redor, pétalas caindo, textos em
 * sequência, código rolando embaixo, loop suave de 16s.
 *
 * Duas camadas, mesmo motor de partículas (código próprio):
 *  1. Ambiente: canvas fixo no app TODO (entrada, feed, perfil,
 *     chat, poesias), pointer-events:none, opacidade baixa p/ não
 *     brigar com o texto, temas claro/escuro.
 *  2. Tela cheia: botão 🌻 na topbar abre o momento especial com
 *     etiqueta, frases e código rolando; ✕/Esc fecha, ↻ repete,
 *     toque solta pétalas.
 *
 * Módulo autônomo (IIFE, vanilla, sem rede/biblioteca/custo/dado do
 * casal). ZERO innerHTML (createElement/textContent), sem inline
 * style (CSP style-src 'self'), preferência própria
 * localStorage["galeria-buque"]="on"|"off" (ausente = ligado) com
 * interruptor em Configurações > Tema, padrão da casa.
 * Performance: ~30fps, DPR ≤1,25 ambiente / ≤1,5 tela cheia,
 * partículas adaptativas (Save-Data reduz), pausa real sem rAF com
 * aba oculta ou tela cheia aberta (ambiente), reduced-motion =
 * quadro final estático. Anti-frame: nem inicia se emoldurado.
 * API: window.GaleriaBuque = { ligado, definir, abrir, fechar,
 * estado, destruir } (diagnóstico/testes, sem dado pessoal).
 */
(function () {
  "use strict";
  if (window.GaleriaBuque || window.__galeriaFramed) return;

  const CHAVE = "galeria-buque";
  const LOOP_MS = 16000;
  const QUADRO_MS = 1000 / 30;
  const mqReduzido = window.matchMedia
    ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  const economia = !!(navigator.connection && navigator.connection.saveData);
  /* v100 crash iPhone: no toque, só o starlight é ambiente; este motor
     só roda com preferência explícita gravada (toggle grava "on"). */
  const mqToque = window.matchMedia ? window.matchMedia("(pointer: coarse)") : null;
  const toque = () => !!(mqToque && mqToque.matches);
  const prefExplicita = () => { try { return localStorage.getItem(CHAVE) !== null; } catch (e) { return false; } };
  const ambientePermitido = () => ligado && (!toque() || prefExplicita());

  let ligado = lerPreferencia();
  let reduzido = !!(mqReduzido && mqReduzido.matches);
  let destruido = false;
  let ultimoFoco = null;

  function lerPreferencia() {
    try {
      const bruto = localStorage.getItem(CHAVE);
      if (bruto === null || bruto === "") return true;
      const v = String(bruto).trim().toLowerCase();
      return !(v === "off" || v === "false" || v === "0");
    } catch (e) {
      return true;
    }
  }

  function salvarPreferencia() {
    try {
      localStorage.setItem(CHAVE, ligado ? "on" : "off");
    } catch (e) { /* storage indisponível: vale só na sessão */ }
  }

  /* ---------- geometria do buquê (pontos-alvo) ---------- */
  function aleatorio(min, max) {
    return min + Math.random() * (max - min);
  }

  function pontosFlor(cx, cy, raio, atraso, saida, densidade) {
    /* pétalas: elipses alongadas ao redor do miolo */
    const petalas = 18;
    const porPetala = Math.round(44 * densidade);
    for (let p = 0; p < petalas; p++) {
      const ang = (p / petalas) * Math.PI * 2 + aleatorio(-0.05, 0.05);
      const dx = Math.cos(ang);
      const dy = Math.sin(ang);
      for (let i = 0; i < porPetala; i++) {
        const t = Math.random();
        const dist = raio * (0.3 + t * 0.95);
        const largura = raio * 0.13 * Math.sin(Math.PI * Math.min(1, t * 1.15));
        const off = aleatorio(-largura, largura);
        saida.push({
          x: cx + dx * dist - dy * off,
          y: cy + dy * dist + dx * off,
          cor: t > 0.72 ? "#f7c948" : (Math.random() < 0.5 ? "#e89b0c" : "#d97706"),
          tam: aleatorio(1.1, 2.3),
          atraso: atraso + t * 500,
        });
      }
    }
    /* miolo: espiral marrom/dourada */
    const miolo = Math.round(190 * densidade);
    for (let i = 0; i < miolo; i++) {
      const t = i / miolo;
      const ang = t * Math.PI * 14;
      const dist = raio * 0.36 * Math.sqrt(t);
      saida.push({
        x: cx + Math.cos(ang) * dist + aleatorio(-1.5, 1.5),
        y: cy + Math.sin(ang) * dist + aleatorio(-1.5, 1.5),
        cor: Math.random() < 0.62 ? "#4a2a08" : "#8a5a1a",
        tam: aleatorio(1.1, 2.1),
        atraso: atraso + 250 + t * 400,
      });
    }
  }

  function pontosCaule(x0, y0, x1, y1, curva, atraso, saida, densidade) {
    const n = Math.round(90 * densidade);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const mx = (x0 + x1) / 2 + curva;
      const my = (y0 + y1) / 2;
      const x = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * mx + t * t * x1;
      const y = (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * my + t * t * y1;
      saida.push({
        x: x + aleatorio(-2.4, 2.4),
        y: y + aleatorio(-1.4, 1.4),
        cor: Math.random() < 0.5 ? "#3f9e4d" : "#2e7d3b",
        tam: aleatorio(1.1, 2),
        atraso: atraso + t * 700,
      });
    }
    /* folha no meio do caule */
    const lado = curva >= 0 ? 1 : -1;
    const fx = (x0 + x1) / 2 + curva * 0.6;
    const fy = (y0 + y1) / 2 + 14;
    const folha = Math.round(38 * densidade);
    for (let i = 0; i < folha; i++) {
      const t = Math.random();
      const largura = 26 * Math.sin(Math.PI * t);
      saida.push({
        x: fx + lado * t * 42 + aleatorio(-4, 4),
        y: fy - t * 22 + aleatorio(-largura * 0.32, largura * 0.32),
        cor: Math.random() < 0.5 ? "#46b356" : "#2e7d3b",
        tam: aleatorio(1.1, 2),
        atraso: atraso + 500 + t * 400,
      });
    }
  }

  function pontosLaco(cx, cy, escala, atraso, saida, densidade) {
    const n = Math.round(240 * densidade);
    for (let i = 0; i < n; i++) {
      const lado = i % 2 === 0 ? -1 : 1;
      const t = Math.random() * Math.PI * 2;
      const rx = 52 * escala;
      const ry = 26 * escala;
      saida.push({
        x: cx + lado * (rx * 0.72 + Math.cos(t) * rx * 0.62) + aleatorio(-2, 2),
        y: cy + Math.sin(t) * ry + aleatorio(-2, 2),
        cor: Math.random() < 0.5 ? "#e8e4da" : "#ffd75e",
        tam: aleatorio(1.1, 2.1),
        atraso: atraso + Math.random() * 500,
      });
    }
    for (let i = 0; i < Math.round(46 * densidade); i++) {
      saida.push({
        x: cx + aleatorio(-9, 9) * escala,
        y: cy + aleatorio(-8, 8) * escala,
        cor: "#ffd75e",
        tam: aleatorio(1.2, 2.2),
        atraso: atraso + Math.random() * 400,
      });
    }
  }

  function montarAlvos(w, h, densidade, cheia) {
    const saida = [];
    const base = Math.min(w, h);
    const cx = w / 2;
    const topo = h * 0.3;
    const flores = cheia ? [
      { x: cx, y: topo, r: base * 0.17, atraso: 0 },
      { x: cx - base * 0.28, y: topo + base * 0.11, r: base * 0.125, atraso: 2600 },
      { x: cx + base * 0.28, y: topo + base * 0.11, r: base * 0.125, atraso: 3400 },
      { x: cx - base * 0.17, y: topo - base * 0.18, r: base * 0.105, atraso: 4200 },
      { x: cx + base * 0.17, y: topo - base * 0.18, r: base * 0.105, atraso: 5000 },
      { x: cx - base * 0.4, y: topo - base * 0.05, r: base * 0.09, atraso: 5800 },
      { x: cx + base * 0.4, y: topo - base * 0.05, r: base * 0.09, atraso: 6600 },
    ] : [
      { x: w * 0.5, y: h * 0.2, r: base * 0.19, atraso: 0 },
      { x: w * 0.16, y: h * 0.34, r: base * 0.14, atraso: 2600 },
      { x: w * 0.84, y: h * 0.34, r: base * 0.14, atraso: 3400 },
      { x: w * 0.3, y: h * 0.1, r: base * 0.11, atraso: 4200 },
      { x: w * 0.7, y: h * 0.1, r: base * 0.11, atraso: 5000 },
      { x: w * 0.08, y: h * 0.56, r: base * 0.1, atraso: 5800 },
      { x: w * 0.92, y: h * 0.56, r: base * 0.1, atraso: 6600 },
    ];
    const lacoY = cheia ? h * 0.71 : h * 0.88;
    for (const f of flores) {
      pontosCaule(f.x, f.y + f.r * 0.5, cx, lacoY, (cx - f.x) * 0.22, f.atraso + 900, saida, densidade);
    }
    for (const f of flores) pontosFlor(f.x, f.y, f.r, f.atraso, saida, densidade);
    pontosLaco(cx, lacoY, Math.max(0.7, base / 520), 7800, saida, densidade);
    return saida;
  }

  /* ---------- motor de partículas (um por canvas) ---------- */
  function criarMotor(canvas, opcoes) {
    const ctx = canvas.getContext("2d");
    let particulas = [];
    let petalas = [];
    let rafId = 0;
    let ultimoQuadro = 0;
    let inicio = 0;
    let rodando = false;
    let largura = 0;
    let altura = 0;
    const inter = { vento: 0, segurando: false, x: 0, y: 0, pulso: 0 };

    function dimensionar() {
      const dpr = Math.min(window.devicePixelRatio || 1, toque() ? 1 : opcoes.dprMax);
      largura = canvas.clientWidth || window.innerWidth;
      altura = canvas.clientHeight || window.innerHeight;
      canvas.width = Math.round(largura * dpr);
      canvas.height = Math.round(altura * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const area = largura * altura;
      let densidade = area > 700000 ? 1.15 : area > 320000 ? 0.9 : 0.68;
      if (economia) densidade *= 0.55;
      if (!opcoes.cheia) densidade *= 0.95;
      if (toque()) densidade = Math.min(densidade, 0.15); /* v100: teto ~1,2k partículas no celular */
      const alvos = montarAlvos(largura, altura, densidade, opcoes.cheia);
      particulas = alvos.map((a) => ({
        tx: a.x,
        ty: a.y,
        sx: largura / 2 + aleatorio(-largura * 0.55, largura * 0.55),
        sy: altura * 0.42 + aleatorio(-altura * 0.5, altura * 0.5),
        cor: a.cor,
        tam: a.tam,
        atraso: a.atraso,
        fase: Math.random() * Math.PI * 2,
        caractere: Math.random() < 0.06,
      }));
      petalas = [];
      const totalPetalas = economia || toque() ? 16 : 34;
      for (let i = 0; i < totalPetalas; i++) {
        petalas.push(novaPetala(true));
      }
    }

    function novaPetala(espalhada) {
      return {
        x: Math.random() * largura,
        y: espalhada ? Math.random() * altura : -12,
        vy: aleatorio(14, 34),
        vx: aleatorio(-9, 9),
        rot: Math.random() * Math.PI * 2,
        vr: aleatorio(-0.9, 0.9),
        tam: aleatorio(3.2, 6.4),
        fase: Math.random() * Math.PI * 2,
      };
    }

    function desenhar(agora) {
      const t = (agora - inicio) % LOOP_MS;
      ctx.clearRect(0, 0, largura, altura);
      ctx.globalCompositeOperation = opcoes.cheia || document.documentElement.dataset.theme === "dark" ? "lighter" : "source-over";
      for (const p of particulas) {
        const local = t - p.atraso;
        if (local < 0) continue;
        const progresso = Math.min(1, local / 2300);
        const ease = 1 - Math.pow(1 - progresso, 3);
        const fadeLoop = t > LOOP_MS - 1600 ? Math.max(0, (LOOP_MS - t) / 1600) : 1;
        const brilho = 0.72 + 0.28 * Math.sin(agora / 420 + p.fase);
        let x = p.sx + (p.tx - p.sx) * ease + Math.sin(agora / 900 + p.fase) * 1.1 * ease + inter.vento * 22 * ease;
        let y = p.sy + (p.ty - p.sy) * ease + Math.cos(agora / 1100 + p.fase) * 1.1 * ease;
        if (inter.segurando && opcoes.cheia) { x += (inter.x - x) * 0.3; y += (inter.y - y) * 0.3; }
        ctx.globalAlpha = Math.min(1, progresso * 1.6) * brilho * fadeLoop;
        ctx.fillStyle = p.cor;
        if (p.caractere) {
          ctx.font = Math.round(p.tam * 5) + "px ui-monospace, monospace";
          ctx.fillText("✦", x, y);
        } else {
          ctx.beginPath();
          ctx.arc(x, y, p.tam, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      /* pétalas caindo (só depois que o buquê floresce) */
      if (t > 5200) {
        const dt = toque() ? 1 / 20 : 1 / 30;
        for (let i = 0; i < petalas.length; i++) {
          const q = petalas[i];
          q.y += q.vy * dt;
          q.x += (q.vx + Math.sin(agora / 700 + q.fase) * 14) * dt;
          q.rot += q.vr * dt;
          if (q.y > altura + 14) petalas[i] = novaPetala(false);
          ctx.save();
          ctx.translate(q.x, q.y);
          ctx.rotate(q.rot);
          ctx.globalAlpha = 0.75;
          ctx.fillStyle = "#f7c948";
          ctx.beginPath();
          ctx.ellipse(0, 0, q.tam, q.tam * 0.42, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
      inter.vento *= 0.985;
      inter.pulso = Math.max(0, inter.pulso - 0.03);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    }

    function quadro(agora) {
      if (!rodando) return;
      rafId = requestAnimationFrame(quadro);
      if (agora - ultimoQuadro < (toque() ? 48 : QUADRO_MS)) return;
      ultimoQuadro = agora;
      desenhar(agora);
    }

    return {
      iniciar() {
        if (rodando || destruido) return;
        dimensionar();
        inicio = performance.now();
        if (reduzido) {
          desenhar(inicio + 11000);
          return;
        }
        rodando = true;
        rafId = requestAnimationFrame(quadro);
      },
      parar() {
        rodando = false;
        if (rafId) cancelAnimationFrame(rafId);
        rafId = 0;
      },
      reiniciar() {
        this.parar();
        this.iniciar();
      },
      redimensionar() {
        if (rodando || reduzido) {
          const estava = rodando;
          this.parar();
          dimensionar();
          if (reduzido) desenhar(inicio + 11000);
          else if (estava) {
            rodando = true;
            rafId = requestAnimationFrame(quadro);
          }
        }
      },
      soltarPetalas(x, y) {
        for (let i = 0; i < 14; i++) {
          const q = novaPetala(false);
          q.x = x + aleatorio(-26, 26);
          q.y = y + aleatorio(-10, 10);
          q.vy = aleatorio(26, 58);
          petalas.push(q);
        }
        const tetoPetalas = toque() ? 48 : 90;
        if (petalas.length > tetoPetalas) petalas.splice(0, petalas.length - tetoPetalas);
      },
      interagir(acao, x, y, dx) {
        if (acao === "tocar") { this.soltarPetalas(x, y); inter.pulso = 1; }
        else if (acao === "arrastar") {
          inter.vento = Math.max(-1, Math.min(1, inter.vento + (dx || 0) / 90));
          this.soltarPetalas(x, y);
        } else if (acao === "segurar") { inter.segurando = true; inter.x = x; inter.y = y; }
        else if (acao === "soltar") { inter.segurando = false; this.soltarPetalas(x, y); }
      },
      get rodando() {
        return rodando;
      },
      get total() {
        return particulas.length;
      },
    };
  }

  /* ---------- camada ambiente (app todo) ---------- */
  const canvasAmbiente = document.createElement("canvas");
  canvasAmbiente.id = "buqueCanvas";
  canvasAmbiente.setAttribute("aria-hidden", "true");
  document.body.appendChild(canvasAmbiente);
  const motorAmbiente = criarMotor(canvasAmbiente, { dprMax: 1.25, cheia: false });

  /* ---------- tela cheia especial ---------- */
  const overlay = document.createElement("section");
  overlay.className = "buque-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Buquê de girassóis para Lenara");
  overlay.hidden = true;

  const canvasCheio = document.createElement("canvas");
  canvasCheio.setAttribute("aria-hidden", "true");
  overlay.appendChild(canvasCheio);
  const motorCheio = criarMotor(canvasCheio, { dprMax: 1.5, cheia: true });

  const etiqueta = document.createElement("p");
  etiqueta.className = "buque-etiqueta";
  etiqueta.textContent = "Para Lenara 🌻";
  overlay.appendChild(etiqueta);

  const textos = document.createElement("div");
  textos.className = "buque-textos";
  const frase1 = document.createElement("p");
  frase1.className = "buque-frase";
  frase1.textContent = "Flores de verdade murcham. Essas não.";
  const frase2 = document.createElement("p");
  frase2.className = "buque-frase buque-frase-2";
  frase2.textContent = "Pra você, Lenara — para sempre. ♥";
  textos.appendChild(frase1);
  textos.appendChild(frase2);
  overlay.appendChild(textos);

  const codigo = document.createElement("div");
  codigo.className = "buque-codigo";
  codigo.setAttribute("aria-hidden", "true");
  const codigoInner = document.createElement("div");
  codigoInner.className = "buque-codigo-inner";
  const linhasCodigo = [
    "const buque = florescer({ para: 'Lenara', flores: 'girassol' });",
    "particulas.forEach(p => p.voarAteSeuLugar());",
    "while (amor) { petalas.cairDevagar(); }",
    "// flores de verdade murcham. essas não.",
    "buque.etiqueta = 'Para Lenara 🌻';",
    "return buque.paraSempre();",
  ];
  codigoInner.textContent = (linhasCodigo.join("\n") + "\n").repeat(4);
  codigo.appendChild(codigoInner);
  codigo.hidden = true; /* v97: código decorativo ilegível fora da cena */

  const btnFechar = document.createElement("button");
  btnFechar.type = "button";
  btnFechar.className = "buque-fechar";
  btnFechar.setAttribute("aria-label", "Fechar o buquê");
  btnFechar.textContent = "✕";
  overlay.appendChild(btnFechar);

  const btnRepetir = document.createElement("button");
  btnRepetir.type = "button";
  btnRepetir.className = "buque-repetir";
  btnRepetir.setAttribute("aria-label", "Florescer de novo");
  btnRepetir.textContent = "↻";
  overlay.appendChild(btnRepetir);
  document.body.appendChild(overlay);

  let timersTexto = [];
  function sequenciaTextos() {
    for (const id of timersTexto) clearTimeout(id);
    timersTexto = [];
    etiqueta.classList.remove("visivel");
    frase1.classList.remove("visivel");
    frase2.classList.remove("visivel");
    if (reduzido) {
      etiqueta.classList.add("visivel");
      frase1.classList.add("visivel");
      frase2.classList.add("visivel");
      return;
    }
    timersTexto.push(setTimeout(() => etiqueta.classList.add("visivel"), 700));
    timersTexto.push(setTimeout(() => frase1.classList.add("visivel"), 1400));
    timersTexto.push(setTimeout(() => frase2.classList.add("visivel"), 2600));
  }

  function abrir() {
    if (!overlay.hidden) return;
    ultimoFoco = document.activeElement;
    overlay.hidden = false;
    motorAmbiente.parar();
    motorCheio.reiniciar();
    sequenciaTextos();
    btnFechar.focus();
  }

  function fechar() {
    if (overlay.hidden) return;
    overlay.hidden = true;
    motorCheio.parar();
    for (const id of timersTexto) clearTimeout(id);
    timersTexto = [];
    if (ambientePermitido() && !document.hidden) motorAmbiente.iniciar();
    if (ultimoFoco && ultimoFoco.focus) ultimoFoco.focus();
  }

  btnFechar.addEventListener("click", fechar);
  btnRepetir.addEventListener("click", () => {
    motorCheio.reiniciar();
    sequenciaTextos();
  });
  /* v92: toque/arrastar/segurar é da máquina de gestos em animacoes.js */
  document.addEventListener("keydown", (ev) => {
    if (overlay.hidden) return;
    if (ev.key === "Escape") fechar();
    if (ev.key === "Tab") {
      /* v91: inclui os chips da aba de animações no ciclo de foco */
      const focaveis = [...overlay.querySelectorAll("button:not([hidden])")]
        .filter((b) => b.offsetParent !== null && b.tabIndex >= 0);
      const atual = focaveis.indexOf(document.activeElement);
      ev.preventDefault();
      const proximo = ev.shiftKey
        ? focaveis[(atual <= 0 ? focaveis.length : atual) - 1]
        : focaveis[(atual + 1) % focaveis.length];
      proximo.focus();
    }
  });

  /* ---------- botão 🌻 na topbar + interruptor nas configurações ---------- */
  function injetarBotao() {
    const acoes = document.querySelector(".top-actions");
    if (!acoes || document.getElementById("buqueBtn")) return;
    const btn = document.createElement("button");
    btn.id = "buqueBtn";
    btn.type = "button";
    btn.className = "bell-btn buque-btn";
    btn.setAttribute("aria-label", "Abrir o buquê de girassóis para Lenara");
    btn.textContent = "🌻";
    btn.addEventListener("click", abrir);
    acoes.insertBefore(btn, acoes.firstChild);
  }

  function injetarInterruptor() {
    const caixa = document.getElementById("cfgAppearance");
    if (!caixa || document.getElementById("prefBuque")) return;
    const btn = document.createElement("button");
    btn.id = "prefBuque";
    btn.type = "button";
    btn.className = "cfg-toggle buque-toggle";
    btn.setAttribute("aria-pressed", ligado ? "true" : "false");
    const rotulo = document.createElement("span");
    rotulo.textContent = "Buquê de pontinhos 🌻";
    const valor = document.createElement("span");
    valor.className = "buque-toggle-valor";
    valor.textContent = ligado ? "Ligado" : "Desligado";
    btn.appendChild(rotulo);
    btn.appendChild(valor);
    btn.addEventListener("click", () => definir(!ligado));
    caixa.appendChild(btn);
  }

  function sincronizarInterruptor() {
    const btn = document.getElementById("prefBuque");
    if (!btn) return;
    btn.setAttribute("aria-pressed", ligado ? "true" : "false");
    const valor = btn.querySelector(".buque-toggle-valor");
    if (valor) valor.textContent = ligado ? "Ligado" : "Desligado";
  }

  function definir(on) {
    ligado = !!on;
    salvarPreferencia();
    document.documentElement.dataset.buque = ligado ? "on" : "off";
    sincronizarInterruptor();
    if (ambientePermitido() && overlay.hidden && !document.hidden) motorAmbiente.iniciar();
    if (!ambientePermitido()) motorAmbiente.parar();
  }

  /* ---------- ciclo de vida ---------- */
  let timerResize = 0;
  window.addEventListener("resize", () => {
    clearTimeout(timerResize);
    timerResize = setTimeout(() => {
      motorAmbiente.redimensionar();
      if (!overlay.hidden) motorCheio.redimensionar();
    }, 220);
  }, { passive: true });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      motorAmbiente.parar();
      motorCheio.parar();
    } else if (!overlay.hidden) {
      motorCheio.iniciar();
    } else if (ambientePermitido()) {
      motorAmbiente.iniciar();
    }
  });

  window.addEventListener("storage", (ev) => {
    if (ev.key === CHAVE) definir(lerPreferencia());
  });

  if (mqReduzido && mqReduzido.addEventListener) {
    mqReduzido.addEventListener("change", () => {
      reduzido = !!mqReduzido.matches;
      if (ambientePermitido() && overlay.hidden) motorAmbiente.reiniciar(); else motorAmbiente.parar();
      if (!overlay.hidden) {
        motorCheio.reiniciar();
        sequenciaTextos();
      }
    });
  }

  const observador = new MutationObserver(() => {
    injetarBotao();
    injetarInterruptor();
  });
  observador.observe(document.body, { childList: true, subtree: true });

  document.documentElement.dataset.buque = ligado ? "on" : "off";
  injetarBotao();
  injetarInterruptor();
  if (ambientePermitido() && !document.hidden) motorAmbiente.iniciar();

  window.GaleriaBuque = {
    ligado: () => ligado,
    definir,
    abrir,
    fechar,
    /* v91: a aba de animações pausa/retoma o motor do buquê ao trocar */
    pausarCheio: () => motorCheio.parar(),
    interagir: (acao, x, y, dx, dy) => motorCheio.interagir(acao, x, y, dx, dy),
    retomarCheio: () => {
      if (overlay.hidden) return;
      motorCheio.reiniciar();
      sequenciaTextos();
    },
    estado: () => ({
      ligado,
      reduzido,
      ambienteRodando: motorAmbiente.rodando,
      particulas: motorAmbiente.total,
      telaCheiaAberta: !overlay.hidden,
    }),
    destruir() {
      destruido = true;
      motorAmbiente.parar();
      motorCheio.parar();
      observador.disconnect();
      canvasAmbiente.remove();
      overlay.remove();
      const btn = document.getElementById("buqueBtn");
      if (btn) btn.remove();
      delete window.GaleriaBuque;
    },
  };
})();
