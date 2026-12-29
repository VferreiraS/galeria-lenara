/*
 * animacoes.js — Galeria Lenara v92 (aba só de animações)
 * Ordem do Vitor (25/12/2026): "Adicione as animações que te enviei
 * no Instagram, na galeria, na mesma aba onde já está a do buquê de
 * girassóis! Vamos fazer uma aba só de animações!!!! Precisa ser
 * idêntico aos vídeos!"
 *
 * As 7 referências foram inspecionadas pelo conector do Instagram
 * (post + media-understanding) e cada efeito foi RECRIADO com código
 * próprio em canvas — nenhum vídeo, áudio, arte ou código de
 * terceiros é baixado ou reutilizado; músicas/títulos/letreiros com
 * copyright viraram "Para Lenara"/"V & L":
 *  1. girassol — buquê de pontinhos que já existia (buque.js)
 *  2. ascii    — quarto marrom-avermelhado em caracteres, janela em
 *                arco com luz, porta, câmera vai-e-vem, frame NNN/283
 *  3. fogos    — céu noturno, ponte refletida na água, crisântemo
 *                dourado + salgueiro de brasas, código embaixo
 *  4. flores   — buquês que florescem um após o outro (rosas,
 *                peônias, girassóis, lavanda, tulipas, misto),
 *                pétalas caindo e frase grande a cada buquê
 *  5. lavanda  — partículas roxas montam buquê de lavanda com papel
 *                lilás translúcido e laço, código rolando
 *  6. onda     — onda branca de partículas pulsando que vira cena
 *                noturna (montanhas, lua, lago, barquinho), estrada
 *                entre pinheiros e volta a ser onda
 *  7. jardim   — campo de flores do pôr-do-sol à noite; vaga-lumes
 *                formam corações e "para você" no ar
 *
 * A aba mora DENTRO da tela cheia do buquê (.buque-overlay): seletor
 * em chips no rodapé, deslizar troca, ↻ repete, ✕/Esc fecha, toque
 * interage (fogo/pétalas/faíscas). Fora da aba nada muda — lição da
 * v90: animação nunca sobre texto/foto do app.
 * Performance: DPR ≤1,5 (Save-Data ≤1,25), 30–60fps por animação,
 * pausa real com aba oculta/fechada, reduced-motion = quadro final
 * estático de cada animação. ZERO innerHTML, sem inline style.
 * API: window.GaleriaAnimacoes = { selecionar, atual, lista, estado }
 */
(function () {
  "use strict";
  if (window.GaleriaAnimacoes || window.__galeriaFramed) return;
  const overlay = document.querySelector(".buque-overlay");
  if (!overlay || !window.GaleriaBuque) return;

  const mqReduzido = window.matchMedia
    ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  const economia = !!(navigator.connection && navigator.connection.saveData);
  const mqToque = window.matchMedia ? window.matchMedia("(pointer: coarse)") : null;
  const toque = () => !!(mqToque && mqToque.matches);
  let reduzido = !!(mqReduzido && mqReduzido.matches);

  /* ---------- utilidades ---------- */
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const suave = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  const easeOut = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  function rng(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }
  const cacheCor = {};
  function rgb(cor) {
    if (!cacheCor[cor]) {
      if (cor.charAt(0) === "#") {
        cacheCor[cor] = [
          parseInt(cor.slice(1, 3), 16),
          parseInt(cor.slice(3, 5), 16),
          parseInt(cor.slice(5, 7), 16),
        ];
      } else {
        const partes = cor.match(/[\d.]+/g) || [0, 0, 0];
        cacheCor[cor] = [Number(partes[0]), Number(partes[1]), Number(partes[2])];
      }
    }
    return cacheCor[cor];
  }
  function mistura(a, b, t, alfa) {
    const ca = rgb(a);
    const cb = rgb(b);
    const r = Math.round(lerp(ca[0], cb[0], t));
    const g = Math.round(lerp(ca[1], cb[1], t));
    const bl = Math.round(lerp(ca[2], cb[2], t));
    return "rgba(" + r + "," + g + "," + bl + "," + (alfa === undefined ? 1 : alfa) + ")";
  }
  function fundoGradiente(ctx, w, h, topo, base) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, topo);
    g.addColorStop(1, base);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  function brilhoRadial(ctx, x, y, raio, cor, alfa) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, raio);
    g.addColorStop(0, mistura(cor, cor, 0, alfa));
    g.addColorStop(1, mistura(cor, cor, 0, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x - raio, y - raio, raio * 2, raio * 2);
  }
  function ponto(ctx, x, y, r, cor, alfa) {
    ctx.globalAlpha = alfa === undefined ? 1 : alfa;
    ctx.fillStyle = cor;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  function estrelas(ctx, lista, agora, alfaMax) {
    for (const e of lista) {
      const tw = 0.45 + 0.55 * Math.abs(Math.sin(agora / 900 + e.fase));
      ponto(ctx, e.x, e.y, e.r, "#fff8e6", alfaMax * tw);
    }
  }
  function fazerEstrelas(w, h, n, seed, yMax) {
    const r = rng(seed);
    const lista = [];
    for (let i = 0; i < n; i++) {
      lista.push({ x: r() * w, y: r() * h * (yMax || 0.6), r: 0.6 + r() * 1.5, fase: r() * 6.28 });
    }
    return lista;
  }


  /* ---------- v92: realismo (GitHub) + toque ---------- */
  /* simplex-noise 4.0.3 (MIT) vendorizado em vendor/ — movimento
     orgânico (água, vento, vaga-lumes) em vez de soma de senos.
     canvas-confetti 1.9.4 (ISC) vendorizado — pétalas com
     tombamento 3D no toque. Sem CDN, CSP/offline intactos. */
  const ruido2D = (window.SimplexNoise && window.SimplexNoise.createNoise2D)
    ? window.SimplexNoise.createNoise2D(rng(20261225))
    : (x, y) => Math.sin(x * 1.7 + y * 2.3) * 0.6 + Math.sin(x * 0.6 - y * 1.1) * 0.4;
  const easeOutBack = (t) => { t = clamp(t, 0, 1); const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
  const spritesBrilho = {};
  function brilhoSprite(ctx, x, y, raio, cor, alfa) {
    if (alfa <= 0.003 || raio <= 0) return;
    let sp = spritesBrilho[cor];
    if (!sp) {
      sp = document.createElement("canvas");
      sp.width = sp.height = 64;
      const c = sp.getContext("2d");
      const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, mistura(cor, "#ffffff", 0.55, 1));
      g.addColorStop(0.35, mistura(cor, cor, 0, 0.55));
      g.addColorStop(1, mistura(cor, cor, 0, 0));
      c.fillStyle = g;
      c.fillRect(0, 0, 64, 64);
      spritesBrilho[cor] = sp;
    }
    ctx.globalAlpha = clamp(alfa, 0, 1);
    ctx.drawImage(sp, x - raio, y - raio, raio * 2, raio * 2);
    ctx.globalAlpha = 1;
  }
  let graoCanvas = null;
  function vinhetaGrao(ctx, w, h, t) {
    const g = ctx.createRadialGradient(w / 2, h * 0.46, Math.min(w, h) * 0.42, w / 2, h * 0.52, Math.max(w, h) * 0.78);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, "rgba(0,0,0,0.42)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    if (economia) return;
    if (!graoCanvas) {
      graoCanvas = document.createElement("canvas");
      graoCanvas.width = graoCanvas.height = 128;
      const c = graoCanvas.getContext("2d");
      const img = c.createImageData(128, 128);
      const r = rng(777);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = Math.floor(r() * 255);
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
        img.data[i + 3] = 14;
      }
      c.putImageData(img, 0, 0);
    }
    ctx.save();
    ctx.globalAlpha = 0.5;
    const ox = Math.floor((t / 90) % 128);
    for (let x = -ox; x < w; x += 128) {
      for (let y = 0; y < h; y += 128) ctx.drawImage(graoCanvas, x, y);
    }
    ctx.restore();
  }
  /* estado de interação compartilhado por animação */
  function novoInter() {
    return { x: 0, y: 0, ativo: false, segurando: false, forca: 0, vento: 0, pulso: 0, pulsoX: 0, pulsoY: 0, extra: 0, ondulas: [] };
  }

  /* ---------- 2. quarto ASCII ---------- */
  const RAMPA = " .·:;+xX#%@";
  function brilhoQuarto(u, v, dolly, ruid, inter, t) {
    /* u,v em 0..1; parede do fundo encolhe/cresce com a câmera */
    const mx = 0.5 + (u - 0.5) * dolly;
    const my = 0.46 + (v - 0.46) * dolly;
    let b = 0.16 + 0.1 * (1 - v); /* parede */
    /* janela em arco à esquerda */
    const jx = (mx - 0.23) / 0.16;
    const jy = (my - 0.36) / 0.27;
    const noArco = Math.abs(jx) < 1 && my > 0.1 && my < 0.63 &&
      (my > 0.24 || (jx * jx + Math.pow((my - 0.24) / 0.14, 2)) < 1);
    if (noArco) {
      b = 0.95 - 0.35 * Math.abs(jy) - 0.2 * Math.abs(jx);
      if (Math.abs(mx - 0.23) < 0.008 || Math.abs(my - 0.38) < 0.008) b = 0.25; /* caixilho */
    }
    /* feixe volumétrico: estratos com ruído simplex + sombra do caixilho */
    const luzX = inter && inter.ativo ? inter.x : 0.3;
    const feixe = (v - 0.5) * 0.85 + (u - (0.18 + luzX * 0.24));
    if (v > 0.42 && Math.abs(feixe) < 0.3) {
      const estrato = 0.72 + 0.28 * ruido2D(u * 6, v * 3 - t / 2600);
      const sombra = Math.abs(feixe) < 0.018 ? 0.45 : 1;
      b += 0.42 * Math.pow(1 - Math.abs(feixe) / 0.3, 1.6) * (1 - (v - 0.42) * 0.9) * estrato * sombra;
    }
    /* poça de luz no piso */
    const poca = Math.hypot((u - 0.52) / 0.3, (v - 0.9) / 0.09);
    if (poca < 1) b += 0.3 * (1 - poca);
    /* porta à direita */
    if (mx > 0.66 && mx < 0.89 && my > 0.18 && my < 0.8) {
      b = 0.1;
      if (mx < 0.685 || mx > 0.865 || my < 0.205 || my > 0.775) b = 0.58; /* batente com luz */
      const mac = Math.hypot(mx - 0.845, (my - 0.52) * 1.6);
      if (mac < 0.02) b = 0.9; /* maçaneta */
      if (Math.abs(mx - 0.872) < 0.004 && my > 0.22) b = 0.82; /* fresta de luz da porta */
    }
    /* chão com tábuas em perspectiva */
    if (v > 0.8) {
      b = 0.2 + 0.12 * Math.sin(u * 40 + v * 6);
      if (Math.abs(((v - 0.8) * 14) % 1) < 0.12) b *= 0.55;
    }
    /* vinheta + ruído de textura */
    const vin = 1 - 0.55 * Math.pow(Math.hypot(u - 0.5, v - 0.46) * 1.5, 2);
    return clamp(b * vin + (ruid - 0.5) * 0.07, 0, 1);
  }
  const animAscii = {
    duracao: 12000, fps: 30, estatico: 6000,
    codigo: [
      "const quarto = ascii.renderizar({ janela: 'arco', luz: 'tarde' });",
      "camera.avancar(suave(t)); camera.recuar(suave(t));",
      "particulas.drift(['#', '%', '*']);",
      "// renderizado em caracteres, para Lenara",
      "return quarto.paraSempre();",
    ],
    iniciar(w, h) {
      const r = rng(42);
      const poeira = [];
      for (let i = 0; i < 46; i++) {
        poeira.push({ x: r() * w, y: r() * h * 0.8, v: 4 + r() * 9, fase: r() * 6.28, ch: "#%*"[i % 3] });
      }
      return { poeira, ruido: rng(7), inter: novoInter() };
    },
    desenhar(ctx, w, h, t, dt, S) {
      fundoGradiente(ctx, w, h, "#170b06", "#2a130a");
      S.inter.forca = clamp(S.inter.forca + (S.inter.segurando ? 0.012 : -0.02), 0, 1);
      const dolly = 1 + 0.07 * Math.sin((t / 12000) * Math.PI * 2) + S.inter.forca * 0.16;
      const cols = economia ? 40 : 54;
      const celW = w / cols;
      const celH = celW * 1.55;
      const rows = Math.ceil((h * 0.86) / celH);
      ctx.font = "700 " + Math.round(celW * 1.5) + "px ui-monospace, Menlo, monospace";
      ctx.textBaseline = "middle";
      const ruid = rng(7);
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const u = (i + 0.5) / cols;
          const v = ((j + 0.5) * celH) / h;
          const b = Math.pow(brilhoQuarto(u, v, dolly, ruid(), S.inter, t), 0.82);
          if (b < 0.05) continue;
          const ch = RAMPA[Math.min(RAMPA.length - 1, Math.floor(b * RAMPA.length))];
          ctx.fillStyle = b > 0.62
            ? mistura("#e8a04c", "#fff3d6", (b - 0.62) / 0.38)
            : mistura("#4a2110", "#c96a2e", b / 0.62);
          ctx.fillText(ch, i * celW, (j + 0.5) * celH);
        }
      }
      /* poeira de caracteres derivando na luz */
      ctx.font = "700 13px ui-monospace, monospace";
      for (const p of S.poeira) {
        p.y -= p.v * dt;
        p.x += Math.sin(t / 1400 + p.fase) * 6 * dt;
        if (p.y < -10) { p.y = h * 0.82; p.x = Math.random() * w; }
        const noFeixe = clamp(1 - Math.abs((p.y / h - 0.5) * 0.85 + (p.x / w - 0.3)) / 0.3, 0, 1);
        ctx.fillStyle = "rgba(255,243,214," + (0.16 + noFeixe * 0.8).toFixed(2) + ")";
        ctx.fillText(p.ch, p.x, p.y);
      }
      /* contador de quadro + strum, igual ao vídeo */
      const quadro = 2 + Math.floor((t / 12000) * 281);
      const strum = 1 + (Math.floor(t / 3000) % 4);
      ctx.font = "600 12px ui-monospace, monospace";
      ctx.fillStyle = "rgba(255,243,214,0.85)";
      ctx.fillText("frame " + String(quadro).padStart(3, "0") + "/283 · strum " + strum, 16, h - 148);
      ctx.fillText("para Lenara", 16, 96);
    },
    tocar(S, x, y, w, h) {
      S.inter.x = x / w; S.inter.y = y / h; S.inter.ativo = true;
      for (let i = 0; i < 12; i++) {
        S.poeira.push({ x: x + (Math.random() - 0.5) * 60, y, v: 10 + Math.random() * 16, fase: Math.random() * 6.28, ch: "#%*"[i % 3] });
      }
      if (S.poeira.length > 110) S.poeira.splice(0, S.poeira.length - 110);
    },
    arrastar(S, x, y, w, h) { S.inter.x = x / w; S.inter.y = y / h; S.inter.ativo = true; },
    segurar(S, x, y, w, h) { S.inter.segurando = true; S.inter.x = x / w; S.inter.y = y / h; S.inter.ativo = true; },
    soltar(S) { S.inter.segurando = false; },
  };

  /* ---------- 3. fogos ASCII ---------- */
  function explodir(S, x, y, corBase, cores, escala) {
    if (S.particulas.length > 900) return;
    const n = economia ? 110 : 190;
    for (let i = 0; i < n; i++) {
      /* casca em esfera de Fibonacci: crisântemo uniforme, não disco */
      const ga = i * 2.399963;
      const zz = 1 - (i / Math.max(1, n - 1)) * 2;
      const rr = Math.sqrt(Math.max(0, 1 - zz * zz));
      const ang = Math.atan2(Math.sin(ga) * rr, Math.cos(ga) * rr);
      const vel = (0.82 + Math.random() * 0.18) * 285 * escala * (0.55 + rr * 0.45);
      S.particulas.push({
        x, y, px: x, py: y,
        vx: Math.cos(ang) * vel, vy: Math.sin(ang) * vel,
        vida: 0, max: 1.9 + Math.random() * 1.3,
        cor: Math.random() < 0.72 ? corBase : cores[i % cores.length],
        r: 1.2 + Math.random() * 1.7, salgueiro: false,
      });
    }
    /* salgueiro: brasas longas que caem devagar */
    for (let i = 0; i < (economia ? 26 : 44); i++) {
      const ang = Math.random() * Math.PI * 2;
      const vel = (0.5 + Math.random() * 0.5) * 195 * escala;
      S.particulas.push({
        x, y, px: x, py: y,
        vx: Math.cos(ang) * vel, vy: Math.sin(ang) * vel - 30,
        vida: 0, max: 3.4 + Math.random() * 1.6,
        cor: "#ffd75e", r: 1.3 + Math.random(), salgueiro: true,
      });
    }
    S.flashes.push({ x, y, vida: 0, cor: corBase });
    for (let i = 0; i < 14; i++) {
      S.fumaca.push({ x: x + (Math.random() - 0.5) * 60, y: y + (Math.random() - 0.5) * 40, vx: (Math.random() - 0.5) * 14, vy: -8 - Math.random() * 12, vida: 0, max: 2.6 + Math.random() * 2, r: 16 + Math.random() * 30, cor: corBase });
    }
    if (S.fumaca.length > 90) S.fumaca.splice(0, S.fumaca.length - 90);
  }
  const animFogos = {
    duracao: 14000, fps: 60, estatico: 5200,
    codigo: [
      "ceu = NoiteEstrelada(); ponte.refletir(agua);",
      "fogo.subir(centro); fogo.explodir('crisantemo dourado');",
      "brasas.cairDevagar(comoSalgueiro);",
      "# para Lenara, o ceu inteiro",
      "return ceu.brilhar();",
    ],
    iniciar(w, h) {
      return {
        estrelas: fazerEstrelas(w, h, economia ? 70 : 130, 99, 0.58),
        particulas: [], foguetes: [], flashes: [], fumaca: [], disparados: new Set(), inter: novoInter(), ultimoMini: 0,
        lancamentos: [
          { t: 500, x: 0.5, y: 0.3, cor: "#ffd75e", cores: ["#ff9d5c", "#fff3d6", "#ff7eb6"], escala: 1.15 },
          { t: 5100, x: 0.3, y: 0.24, cor: "#ffb3d9", cores: ["#ffd75e", "#fff3d6", "#c39bff"], escala: 0.9 },
          { t: 9500, x: 0.7, y: 0.27, cor: "#8be9d9", cores: ["#ffd75e", "#fff3d6", "#7ec8ff"], escala: 0.95 },
        ],
      };
    },
    desenhar(ctx, w, h, t, dt, S) {
      fundoGradiente(ctx, w, h, "#020617", "#0a1c38");
      estrelas(ctx, S.estrelas, t, 0.9);
      ponto(ctx, w * 0.86, h * 0.12, 17, "#f4ead0", 0.95);
      ponto(ctx, w * 0.845, h * 0.105, 15, "#071426", 0.55);
      const horizonte = h * 0.63;
      /* água */
      fundoGradiente(ctx, w, h - horizonte, "#0a2247", "#04101f");
      ctx.save();
      ctx.translate(0, horizonte);
      ctx.fillStyle = "rgba(10,34,71,0.9)";
      ctx.fillRect(0, 0, w, h - horizonte);
      ctx.restore();
      /* ponte iluminada + reflexo */
      const desenharPonte = (espelho) => {
        ctx.save();
        if (espelho) {
          ctx.translate(0, horizonte * 2);
          ctx.scale(1, -1);
          ctx.globalAlpha = 0.32;
        }
        ctx.strokeStyle = espelho ? "rgba(29,58,99,0)" : "#1d3a63";
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(-10, horizonte - 6);
        ctx.quadraticCurveTo(w / 2, horizonte - h * 0.055, w + 10, horizonte - 6);
        ctx.stroke();
        ctx.lineWidth = 3;
        for (const tx of [0.24, 0.76]) {
          ctx.beginPath();
          ctx.moveTo(w * tx, horizonte - h * 0.02);
          ctx.lineTo(w * tx, horizonte - h * 0.21);
          ctx.stroke();
        }
        if (!espelho) {
          ctx.strokeStyle = "rgba(120,160,220,0.22)";
          ctx.lineWidth = 1.4;
          for (const tx of [0.24, 0.76]) {
            for (const destino of [0.02, 0.5, 0.98]) {
              ctx.beginPath();
              ctx.moveTo(w * tx, horizonte - h * 0.21);
              ctx.quadraticCurveTo(w * (tx + destino) / 2, horizonte - h * 0.1, w * destino, horizonte - 8);
              ctx.stroke();
            }
          }
        }
        for (let i = 0; i <= 26; i++) {
          const u = i / 26;
          const x = u * w;
          const y = horizonte - 6 - Math.sin(u * Math.PI) * h * 0.026;
          const trem = espelho ? Math.sin(t / 300 + i * 1.7) * 2.4 : 0;
          ponto(ctx, x + trem, y, 2.1, "#ffd75e", 0.95);
          if (i % 3 === 0) ponto(ctx, x, y + h * 0.035, 1.4, "#ffb35c", 0.8);
        }
        ctx.restore();
      };
      desenharPonte(true);
      desenharPonte(false);
      /* lançamentos do roteiro */
      for (const l of S.lancamentos) {
        if (t >= l.t && !S.disparados.has(l.t)) {
          S.disparados.add(l.t);
          S.foguetes.push({
            x: l.x * w, y: horizonte - 8, alvoY: l.y * h,
            cor: l.cor, cores: l.cores, escala: l.escala,
          });
        }
      }
      /* foguetes subindo com rastro de caracteres */
      ctx.font = "700 12px ui-monospace, monospace";
      for (let i = S.foguetes.length - 1; i >= 0; i--) {
        const f = S.foguetes[i];
        f.y -= 340 * dt;
        ctx.fillStyle = "rgba(255,215,94,0.9)";
        ctx.fillText("|!|", f.x - 8, f.y + 16);
        ponto(ctx, f.x, f.y, 2.6, "#fff3d6", 1);
        if (f.y <= f.alvoY) {
          explodir(S, f.x, f.y, f.cor, f.cores, f.escala);
          S.foguetes.splice(i, 1);
        }
      }
      for (let i = S.fumaca.length - 1; i >= 0; i--) {
        const f = S.fumaca[i];
        f.vida += dt;
        if (f.vida > f.max) { S.fumaca.splice(i, 1); continue; }
        f.x += (f.vx + ruido2D(f.x * 0.01, t / 3000) * 10) * dt;
        f.y += f.vy * dt;
        brilhoSprite(ctx, f.x, f.y, f.r * (1 + f.vida * 0.35), f.cor, 0.05 * (1 - f.vida / f.max));
      }
      /* flashes da explosão */
      for (let i = S.flashes.length - 1; i >= 0; i--) {
        const f = S.flashes[i];
        f.vida += dt;
        if (f.vida > 0.45) { S.flashes.splice(i, 1); continue; }
        brilhoSprite(ctx, f.x, f.y, 190 * (0.4 + f.vida), f.cor || "#ffd75e", 0.55 * (1 - f.vida / 0.45));
      }
      /* partículas + reflexo na água */
      ctx.globalCompositeOperation = "lighter";
      for (let i = S.particulas.length - 1; i >= 0; i--) {
        const p = S.particulas[i];
        p.vida += dt;
        if (p.vida > p.max) { S.particulas.splice(i, 1); continue; }
        p.px = p.x; p.py = p.y;
        const arrasto = p.salgueiro ? 0.55 : 0.82;
        p.vx *= Math.pow(arrasto, dt * 3);
        p.vy = p.vy * Math.pow(arrasto, dt * 3) + (p.salgueiro ? 42 : 88) * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        let alfa = clamp(1 - p.vida / p.max, 0, 1);
        if (p.y > horizonte) alfa *= clamp(1 - (p.y - horizonte) / 46, 0, 1);
        ctx.strokeStyle = mistura(p.cor, p.cor, 0, alfa * 0.85);
        ctx.lineWidth = p.r;
        ctx.beginPath();
        ctx.moveTo(p.px - p.vx * 0.045, p.py - p.vy * 0.045);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
        if (alfa > 0.45) brilhoSprite(ctx, p.x, p.y, p.r * 5.2, p.cor, alfa * 0.32);
        if (p.vida > p.max * 0.72 && Math.random() < 0.08) ponto(ctx, p.x, p.y, 1.6, "#ffffff", alfa); /* crackle */
        if (p.y < horizonte) {
          const ry = horizonte * 2 - p.y + Math.sin(t / 260 + p.x * 0.05) * 2;
          ponto(ctx, p.x, ry, p.r * 0.8, p.cor, alfa * 0.28);
        }
      }
      ctx.globalCompositeOperation = "source-over";
    },
    tocar(S, x, y, w, h) {
      if (S.foguetes.length >= 3) return;
      S.foguetes.push({
        x, y: h * 0.63 - 8, alvoY: clamp(y, h * 0.08, h * 0.58),
        cor: "#ffd75e", cores: ["#ff9d5c", "#fff3d6", "#ff7eb6"], escala: 1.05,
      });
    },
    arrastar(S, x, y, w, h) {
      const agora = performance.now();
      if (agora - S.ultimoMini < 130 || S.foguetes.length >= 4) return;
      S.ultimoMini = agora;
      S.foguetes.push({ x, y: h * 0.63 - 8, alvoY: clamp(y, h * 0.1, h * 0.56), cor: ["#ffd75e", "#ffb3d9", "#8be9d9"][Math.floor(Math.random() * 3)], cores: ["#fff3d6", "#ff9d5c"], escala: 0.62 });
    },
    segurar(S, x, y, w, h) { S.inter.segurando = true; S.inter.x = x; S.inter.y = y; },
    soltar(S, x, y, w, h) {
      if (!S.inter.segurando) return;
      S.inter.segurando = false;
      explodir(S, clamp(x, 20, w - 20), clamp(y, h * 0.08, h * 0.56), "#ffd75e", ["#ff7eb6", "#8be9d9", "#fff3d6"], 1.45);
    },
  };

  /* ---------- 4. buquês que florescem ---------- */
  const BUQUES = [
    { tipo: "rosa", nome: "rosas", fundo: "#2b0a12", brilho: "#7a1f33", frase1: "AMOR EM PLENA", frase2: "floração.", petala: "#e5486c" },
    { tipo: "peonia", nome: "peônias", fundo: "#2e1020", brilho: "#8a3a5e", frase1: "SUAVIDADE EM", frase2: "cada pétala.", petala: "#f2a7c3" },
    { tipo: "girassol", nome: "girassóis", fundo: "#241a05", brilho: "#8a6414", frase1: "SOL EM UM", frase2: "pequeno buquê.", petala: "#f7c948" },
    { tipo: "lavanda", nome: "lavanda", fundo: "#17102e", brilho: "#4b3485", frase1: "CALMA EM", frase2: "cada flor.", petala: "#b79ced" },
    { tipo: "tulipa", nome: "tulipas", fundo: "#0d2417", brilho: "#2c6e49", frase1: "BELEZA EM", frase2: "silêncio.", petala: "#ff8fa3" },
    { tipo: "misto", nome: "misto", fundo: "#200d1e", brilho: "#6e2a63", frase1: "DEIXE O SENTIMENTO", frase2: "florescer.", petala: "#f2a7c3" },
  ];
  function desenharFlor(ctx, tipo, x, y, r, abertura, giro) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(giro);
    ctx.scale(abertura, abertura);
    if (tipo === "girassol") {
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        ctx.save();
        ctx.rotate(a);
        ctx.fillStyle = i % 2 ? "#f7c948" : "#e89b0c";
        ctx.beginPath();
        ctx.ellipse(r * 0.72, 0, r * 0.55, r * 0.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ponto(ctx, 0, 0, r * 0.42, "#6b3f0e", 1);
      ponto(ctx, 0, 0, r * 0.3, "#8a5a1a", 1);
    } else if (tipo === "lavanda") {
      ctx.strokeStyle = "#3f7d4a";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(0, r * 1.5);
      ctx.lineTo(0, -r * 0.4);
      ctx.stroke();
      for (let i = 0; i < 16; i++) {
        const yy = -r * 1.15 + (i / 16) * r * 1.15;
        const larg = r * 0.34 * Math.sin(Math.PI * (i / 16) * 0.85 + 0.2);
        ponto(ctx, -larg * 0.6, yy, r * 0.17, i % 2 ? "#8b6fd8" : "#a78bfa", 0.95);
        ponto(ctx, larg * 0.6, yy + r * 0.08, r * 0.17, i % 2 ? "#a78bfa" : "#7c5cd6", 0.95);
        ponto(ctx, 0, yy - r * 0.05, r * 0.15, "#c4b5fd", 0.95);
      }
    } else if (tipo === "tulipa") {
      const cores = ["#e5486c", "#ff8fa3", "#f7c948"];
      ctx.fillStyle = cores[Math.abs(Math.round(giro * 10)) % 3];
      ctx.beginPath();
      ctx.moveTo(-r * 0.62, -r * 0.5);
      ctx.quadraticCurveTo(-r * 0.62, r * 0.55, 0, r * 0.72);
      ctx.quadraticCurveTo(r * 0.62, r * 0.55, r * 0.62, -r * 0.5);
      ctx.quadraticCurveTo(r * 0.3, -r * 0.18, 0, -r * 0.62);
      ctx.quadraticCurveTo(-r * 0.3, -r * 0.18, -r * 0.62, -r * 0.5);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.22)";
      ctx.beginPath();
      ctx.ellipse(-r * 0.2, 0, r * 0.14, r * 0.5, 0.15, 0, Math.PI * 2);
      ctx.fill();
    } else {
      /* rosa / peônia / misto: pétalas em camadas */
      const base = tipo === "rosa" ? ["#c22e52", "#e5486c", "#f27d9b"] : ["#e58bb1", "#f2a7c3", "#f9c9da"];
      for (let camada = 0; camada < 4; camada++) {
        const n = 8 - camada;
        const rr = r * (1 - camada * 0.22);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + camada * 0.55;
          ctx.save();
          ctx.rotate(a);
          const g = ctx.createRadialGradient(rr * 0.15, -rr * 0.12, rr * 0.05, rr * 0.55, 0, rr * 0.75);
          g.addColorStop(0, mistura(base[Math.min(2, camada + 1)], "#ffffff", 0.35));
          g.addColorStop(0.55, base[Math.min(2, camada)]);
          g.addColorStop(1, mistura(base[0], "#000000", 0.28));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(rr * 0.08, 0);
          ctx.bezierCurveTo(rr * 0.35, -rr * 0.52, rr * 0.95, -rr * 0.42, rr * 1.02, 0);
          ctx.bezierCurveTo(rr * 0.95, rr * 0.42, rr * 0.35, rr * 0.52, rr * 0.08, 0);
          ctx.fill();
          ctx.strokeStyle = "rgba(255,255,255,0.28)";
          ctx.lineWidth = Math.max(0.6, rr * 0.03);
          ctx.beginPath();
          ctx.moveTo(rr * 0.18, 0);
          ctx.quadraticCurveTo(rr * 0.6, -rr * 0.08, rr * 0.94, 0);
          ctx.stroke();
          ctx.restore();
        }
      }
      ponto(ctx, 0, 0, r * 0.2, tipo === "rosa" ? "#8f1d3d" : "#d96f9e", 1);
      if (tipo === "misto") ponto(ctx, 0, 0, r * 0.1, "#ffd75e", 1);
    }
    ctx.restore();
  }
  const animFlores = {
    duracao: 18000, fps: 30, estatico: 7500, semCodigo: true,
    iniciar(w, h) {
      const r = rng(1234);
      const flores = [];
      for (let i = 0; i < 27; i++) {
        const ang = r() * Math.PI * 2;
        const dist = Math.sqrt(r());
        flores.push({
          dx: Math.cos(ang) * dist * 0.32, dy: Math.sin(ang) * dist * 0.15 - 0.03,
          r: 0.055 + r() * 0.05, atraso: r() * 0.45, giro: (r() - 0.5) * 0.7,
          tipoAlt: i % 3,
        });
      }
      const petalas = [];
      for (let i = 0; i < (economia ? 22 : 40); i++) {
        petalas.push({
          x: r() * w, y: r() * h, vy: 16 + r() * 26, vx: -8 + r() * 16,
          rot: r() * 6.28, vr: -1 + r() * 2, tam: 4 + r() * 6, fase: r() * 6.28,
        });
      }
      return { flores, petalas, inter: novoInter() };
    },
    desenhar(ctx, w, h, t, dt, S) {
      const seg = Math.floor(t / 3000) % 6;
      const local = (t % 3000) / 3000;
      const b = BUQUES[seg];
      const prox = BUQUES[(seg + 1) % 6];
      const transicao = suave((local - 0.86) / 0.14);
      fundoGradiente(ctx, w, h, mistura(b.fundo, prox.fundo, transicao), "#0a0508");
      brilhoRadial(ctx, w / 2, h * 0.46, w * 0.72, mistura(b.brilho, prox.brilho, transicao), 0.55);
      const alfaCena = Math.min(suave(local / 0.12), 1 - transicao * 0.92);
      /* frase grande elegante, como no site que floresce */
      ctx.save();
      ctx.globalAlpha = alfaCena;
      ctx.fillStyle = "rgba(255,248,230,0.94)";
      ctx.font = "600 " + Math.round(w * 0.042) + "px Georgia, 'Times New Roman', serif";
      ctx.fillText(b.frase1.split("").join(" "), 28, h * 0.15);
      ctx.fillStyle = "#ffd75e";
      ctx.font = "italic 700 " + Math.round(w * 0.115) + "px Georgia, 'Times New Roman', serif";
      ctx.fillText(b.frase2, 26, h * 0.15 + w * 0.13);
      ctx.font = "600 12px Georgia, serif";
      ctx.fillStyle = "rgba(255,248,230,0.75)";
      ctx.fillText("buquê de " + b.nome + " · para Lenara", 28, h * 0.15 + w * 0.13 + 30);
      /* sombra de contato + halo */
      brilhoSprite(ctx, w / 2, h * 0.5, w * 0.46, b.petala, 0.16 * alfaCena);
      ctx.save();
      ctx.globalAlpha = alfaCena * 0.5;
      ctx.fillStyle = "#000000";
      ctx.beginPath();
      ctx.ellipse(w / 2, h * 0.83, w * 0.3, 18, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      /* caules + papel + laço */
      const cx = w / 2;
      const cy = h * 0.5;
      const baseY = h * 0.76;
      ctx.strokeStyle = "rgba(74,160,90,0.9)";
      ctx.lineWidth = 2.4;
      for (const f of S.flores) {
        ctx.beginPath();
        ctx.moveTo(cx + f.dx * w, cy + f.dy * h);
        ctx.quadraticCurveTo(cx + f.dx * w * 0.4, h * 0.66, cx, baseY);
        ctx.stroke();
      }
      const papelG = ctx.createLinearGradient(cx - w * 0.27, h * 0.62, cx + w * 0.27, baseY);
      papelG.addColorStop(0, "rgba(255,246,226,0.34)");
      papelG.addColorStop(0.5, "rgba(255,240,214,0.13)");
      papelG.addColorStop(1, "rgba(120,80,60,0.3)");
      ctx.fillStyle = papelG;
      ctx.strokeStyle = "rgba(255,240,214,0.55)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx - w * 0.27, h * 0.62);
      ctx.lineTo(cx + w * 0.27, h * 0.62);
      ctx.lineTo(cx + w * 0.07, baseY + 26);
      ctx.lineTo(cx - w * 0.07, baseY + 26);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      /* flores florescendo em cascata */
      const ordem = [...S.flores].sort((a, c) => a.dy - c.dy);
      for (const f of ordem) {
        const abertura = easeOut((local * 1.5 - f.atraso) / 0.55);
        if (abertura <= 0) continue;
        S.inter.vento *= 0.985;
        const flutua = Math.sin(t / 900 + f.giro * 9) * 4 + ruido2D(f.dx * 8, t / 1800) * 3;
        const distPulso = Math.hypot(cx + f.dx * w - S.inter.pulsoX, cy + f.dy * h - S.inter.pulsoY);
        const pulsoFlor = S.inter.pulso > 0 && distPulso < w * 0.34 ? 1 + S.inter.pulso * 0.22 * (1 - distPulso / (w * 0.34)) : 1;
        S.inter.pulso = Math.max(0, S.inter.pulso - dt * 1.6);
        let tipo = b.tipo;
        if (tipo === "misto") tipo = ["rosa", "peonia", "girassol"][f.tipoAlt];
        desenharFlor(ctx, tipo, cx + f.dx * w + S.inter.vento * 26, cy + f.dy * h + flutua, f.r * w * pulsoFlor, Math.min(1.15, abertura * pulsoFlor), f.giro + S.inter.vento * 0.12);
      }
      /* laço de cetim */
      ctx.fillStyle = "#e8b4c8";
      for (const lado of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(cx + lado * 30, baseY + 8, 30, 15, lado * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ponto(ctx, cx, baseY + 8, 9, "#d98bb0", 1);
      ctx.restore();
      /* pétalas caindo o tempo todo */
      for (const p of S.petalas) {
        p.y += p.vy * dt;
        p.x += (p.vx + Math.sin(t / 800 + p.fase) * 16 + ruido2D(p.x * 0.008, t / 1600) * 26 + S.inter.vento * 130) * dt;
        if (S.inter.segurando) { p.x += (S.inter.x - p.x) * dt * 2.4; p.y += (S.inter.y - p.y) * dt * 2.4; }
        p.rot += p.vr * dt;
        if (p.y > h + 16) { p.y = -16; p.x = Math.random() * w; }
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = 0.8;
        ctx.fillStyle = mistura(b.petala, prox.petala, transicao);
        ctx.beginPath();
        ctx.ellipse(0, 0, p.tam, p.tam * 0.45, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    },
    tocar(S, x, y) {
      S.inter.pulso = 1; S.inter.pulsoX = x; S.inter.pulsoY = y;
      for (let i = 0; i < 14; i++) {
        S.petalas.push({
          x: x + (Math.random() - 0.5) * 70, y: y + (Math.random() - 0.5) * 30,
          vy: 22 + Math.random() * 34, vx: -24 + Math.random() * 48,
          rot: Math.random() * 6.28, vr: -2 + Math.random() * 4,
          tam: 4 + Math.random() * 6, fase: Math.random() * 6.28,
        });
      }
      if (S.petalas.length > 90) S.petalas.splice(0, S.petalas.length - 90);
    },
    arrastar(S, x, y, w, h, dx) {
      S.inter.vento = clamp(S.inter.vento + dx / Math.max(60, w * 0.3), -1, 1);
      S.petalas.push({ x, y, vy: 18 + Math.random() * 26, vx: dx * 2.2, rot: Math.random() * 6.28, vr: -2 + Math.random() * 4, tam: 4 + Math.random() * 6, fase: Math.random() * 6.28 });
      if (S.petalas.length > 100) S.petalas.splice(0, S.petalas.length - 100);
    },
    segurar(S, x, y) { S.inter.segurando = true; S.inter.x = x; S.inter.y = y; },
    soltar(S) { S.inter.segurando = false; S.inter.pulso = 1; },
  };

  /* ---------- 5. buquê de lavanda de partículas ---------- */
  const animLavanda = {
    duracao: 14000, fps: 30, estatico: 11500,
    codigo: [
      "lavanda = Buque(particulas=6000, cor='lilas');",
      "for florzinha in lavanda: florzinha.voarAteSeuLugar();",
      "papel.translucido(); laco.amarrar();",
      "# um buque que nunca murcha, para Lenara",
      "return lavanda.paraSempre();",
    ],
    iniciar(w, h) {
      const r = rng(555);
      const alvos = [];
      const cx = w / 2;
      const baseY = h * 0.8;
      const densidade = economia ? 0.55 : 1;
      /* hastes de lavanda em leque */
      const hastes = 26;
      for (let i = 0; i < hastes; i++) {
        const u = i / (hastes - 1) - 0.5;
        const topoX = cx + u * w * 0.72;
        const topoY = h * (0.2 + Math.abs(u) * 0.22) + (r() - 0.5) * 18;
        const nCaule = Math.round(26 * densidade);
        for (let j = 0; j < nCaule; j++) {
          const tt = j / nCaule;
          alvos.push({
            x: lerp(cx, topoX, tt) + (r() - 0.5) * 5,
            y: lerp(baseY, topoY + h * 0.16, tt) + (r() - 0.5) * 4,
            cor: r() < 0.5 ? "#3f9e4d" : "#2e7d3b",
            tam: 1 + r(), atraso: 600 + tt * 1400 + Math.abs(u) * 700,
          });
        }
        const nFlor = Math.round(46 * densidade);
        for (let j = 0; j < nFlor; j++) {
          const tt = j / nFlor;
          const larg = w * 0.028 * Math.sin(Math.PI * (0.15 + tt * 0.8));
          alvos.push({
            x: topoX + (r() - 0.5) * 2 * larg,
            y: topoY + tt * h * 0.17 + (r() - 0.5) * 5,
            cor: ["#8b6fd8", "#a78bfa", "#c4b5fd", "#7c5cd6"][Math.floor(r() * 4)],
            tam: 1.3 + r() * 1.5, atraso: 1800 + tt * 1600 + Math.abs(u) * 900,
          });
        }
      }
      /* papel lilás translúcido (contorno de pontinhos) */
      const papel = [
        [cx - w * 0.34, h * 0.56], [cx + w * 0.34, h * 0.56],
        [cx + w * 0.09, baseY + 30], [cx - w * 0.09, baseY + 30],
      ];
      for (let lado = 0; lado < 4; lado++) {
        const a = papel[lado];
        const b = papel[(lado + 1) % 4];
        const n = Math.round(70 * densidade);
        for (let j = 0; j < n; j++) {
          const tt = j / n;
          alvos.push({
            x: lerp(a[0], b[0], tt) + (r() - 0.5) * 6,
            y: lerp(a[1], b[1], tt) + (r() - 0.5) * 6,
            cor: "#d8ccff", tam: 1 + r() * 1.2, atraso: 4600 + tt * 900,
          });
        }
      }
      /* laço */
      for (let i = 0; i < Math.round(200 * densidade); i++) {
        const lado = i % 2 ? 1 : -1;
        const ang = r() * Math.PI * 2;
        alvos.push({
          x: cx + lado * (34 + Math.cos(ang) * 30) + (r() - 0.5) * 4,
          y: baseY + 12 + Math.sin(ang) * 15 + (r() - 0.5) * 4,
          cor: r() < 0.5 ? "#e8b4c8" : "#c4b5fd",
          tam: 1.1 + r() * 1.1, atraso: 5800 + r() * 700,
        });
      }
      const particulas = alvos.map((a) => ({
        tx: a.x, ty: a.y, cor: a.cor, tam: a.tam, atraso: a.atraso,
        sx: cx + (r() - 0.5) * w * 0.9, sy: h * 0.52 + (r() - 0.5) * h * 0.6,
        fase: r() * 6.28,
      }));
      const faiscas = [];
      for (let i = 0; i < 70; i++) {
        faiscas.push({ x: r() * w, y: r() * h * 0.85, fase: r() * 6.28, r: 0.8 + r() * 1.6 });
      }
      return { particulas, faiscas, papel, inter: novoInter() };
    },
    desenhar(ctx, w, h, t, dt, S) {
      S.inter.vento *= 0.98;
      fundoGradiente(ctx, w, h, "#07040f", "#000000");
      brilhoRadial(ctx, w / 2, h * 0.42, w * 0.75, "#6d4fc2", 0.34);
      /* papel translúcido aparece depois que as flores montam */
      const alfaPapel = suave((t - 4600) / 1600) * 0.16;
      if (alfaPapel > 0) {
        ctx.fillStyle = "rgba(196,181,253," + alfaPapel + ")";
        ctx.beginPath();
        S.papel.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalCompositeOperation = "lighter";
      const fadeLoop = t > 12600 ? clamp((14000 - t) / 1400, 0, 1) : 1;
      for (const p of S.particulas) {
        const local = t - p.atraso;
        if (local < 0) continue;
        const prog = easeOutBack(local / 2400);
        let x = lerp(p.sx, p.tx, prog) + ruido2D(p.tx * 0.01, t / 2200 + p.fase) * 2.2 * clamp(prog, 0, 1) + S.inter.vento * 18 * clamp(prog, 0, 1);
        let y = lerp(p.sy, p.ty, prog) + Math.cos(t / 1200 + p.fase) * 1.2 * clamp(prog, 0, 1);
        if (S.inter.segurando) { x = lerp(x, S.inter.x, 0.34); y = lerp(y, S.inter.y, 0.34); }
        const brilho = 0.7 + 0.3 * Math.sin(t / 460 + p.fase);
        ponto(ctx, x, y, p.tam, p.cor, clamp(prog * 1.7, 0, 1) * brilho * fadeLoop);
      }
      for (const f of S.faiscas) {
        const tw = Math.abs(Math.sin(t / 700 + f.fase));
        ponto(ctx, f.x, f.y, f.r, "#e9e2ff", tw * 0.8 * fadeLoop);
      }
      ctx.globalCompositeOperation = "source-over";
      /* etiqueta */
      const alfaTag = suave((t - 7600) / 900) * fadeLoop;
      if (alfaTag > 0) {
        ctx.save();
        ctx.globalAlpha = alfaTag;
        ctx.translate(w / 2, h * 0.855);
        ctx.rotate(-0.06);
        ctx.fillStyle = "#f3efff";
        const tw = 168;
        ctx.beginPath();
        ctx.roundRect(-tw / 2, -19, tw, 38, 8);
        ctx.fill();
        ctx.fillStyle = "#4b3485";
        ctx.font = "800 16px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("Para Lenara 💜", 0, 1);
        ctx.restore();
      }
    },
    tocar(S, x, y) {
      S.inter.pulso = 1;
      for (let i = 0; i < 16; i++) {
        S.faiscas.push({
          x: x + (Math.random() - 0.5) * 90, y: y + (Math.random() - 0.5) * 90,
          fase: Math.random() * 6.28, r: 1 + Math.random() * 2,
        });
      }
      if (S.faiscas.length > 160) S.faiscas.splice(0, S.faiscas.length - 160);
    },
    arrastar(S, x, y, w, h, dx) {
      S.inter.vento = clamp(S.inter.vento + dx / Math.max(60, w * 0.35), -1, 1);
      S.faiscas.push({ x, y, fase: Math.random() * 6.28, r: 1.2 + Math.random() * 1.8 });
      if (S.faiscas.length > 170) S.faiscas.splice(0, S.faiscas.length - 170);
    },
    segurar(S, x, y) { S.inter.segurando = true; S.inter.x = x; S.inter.y = y; },
    soltar(S) { S.inter.segurando = false; },
  };

  /* ---------- 6. onda que vira cena noturna ---------- */
  function cenaMontanhas(ctx, w, h, t, alfa) {
    ctx.save();
    ctx.globalAlpha = alfa;
    fundoGradiente(ctx, w, h, "#030712", "#0a1830");
    estrelas(ctx, fazerEstrelas(w, h, 90, 31, 0.5), t, 0.9);
    brilhoSprite(ctx, w * 0.74, h * 0.2, w * 0.24, "#f4ead0", 0.5);
    ponto(ctx, w * 0.74, h * 0.2, w * 0.085, "#f4ead0", 1);
    ponto(ctx, w * 0.74, h * 0.2, w * 0.07, "#e9dfc4", 1);
    ponto(ctx, w * 0.72, h * 0.185, w * 0.014, "#cbbd97", 0.8);
    ponto(ctx, w * 0.765, h * 0.215, w * 0.01, "#cbbd97", 0.7);
    ponto(ctx, w * 0.735, h * 0.228, w * 0.008, "#cbbd97", 0.6);
    const horizonte = h * 0.58;
    /* montanhas pixel com neve */
    const montanha = (base, altura, cor, seed) => {
      const r = rng(seed);
      ctx.fillStyle = cor;
      ctx.beginPath();
      ctx.moveTo(-10, horizonte);
      let x = -10;
      const picos = [];
      while (x < w + 10) {
        const px = x + 40 + r() * 70;
        const py = horizonte - altura * (0.45 + r() * 0.55);
        ctx.lineTo(px, py);
        picos.push([px, py]);
        x = px + 30 + r() * 50;
        ctx.lineTo(x, horizonte - altura * 0.18 * r());
      }
      ctx.lineTo(w + 10, horizonte);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "rgba(244,234,208,0.92)";
      for (const [px, py] of picos) {
        ctx.beginPath();
        ctx.moveTo(px - 13, py + 20);
        ctx.lineTo(px, py);
        ctx.lineTo(px + 13, py + 20);
        ctx.lineTo(px + 4, py + 14);
        ctx.lineTo(px, py + 20);
        ctx.lineTo(px - 5, py + 13);
        ctx.closePath();
        ctx.fill();
      }
      return base;
    };
    montanha(0, h * 0.34, "#12294d", 5);
    montanha(0, h * 0.24, "#0a1a33", 9);
    /* lago + reflexo da lua */
    ctx.fillStyle = "#061426";
    ctx.fillRect(0, horizonte, w, h - horizonte);
    for (let i = 0; i < 42; i++) {
      const yy = horizonte + 8 + i * ((h - horizonte - 90) / 42);
      const larg = 8 + i * 1.5 + Math.sin(t / 400 + i) * 6;
      ctx.fillStyle = "rgba(244,234,208," + (0.34 - i * 0.006) + ")";
      ctx.fillRect(w * 0.74 - larg / 2, yy, larg, 2.4);
    }
    /* barquinho atravessando */
    const bx = ((t / 9000) % 1.3 - 0.15) * w;
    const by = horizonte + h * 0.1 + Math.sin(t / 600) * 3;
    ctx.fillStyle = "#f4ead0";
    ctx.beginPath();
    ctx.moveTo(bx, by - 44);
    ctx.lineTo(bx, by - 4);
    ctx.lineTo(bx + 30, by - 4);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#c9b98f";
    ctx.beginPath();
    ctx.moveTo(bx - 4, by - 38);
    ctx.lineTo(bx - 4, by - 4);
    ctx.lineTo(bx - 24, by - 4);
    ctx.closePath();
    ctx.fill();
    brilhoSprite(ctx, bx + 8, by - 16, 34, "#ffd75e", 0.75);
    ponto(ctx, bx + 8, by - 16, 3.2, "#ffd75e", 1);
    ctx.fillStyle = "#3a2a16";
    ctx.beginPath();
    ctx.moveTo(bx - 30, by);
    ctx.lineTo(bx + 36, by);
    ctx.lineTo(bx + 24, by + 12);
    ctx.lineTo(bx - 18, by + 12);
    ctx.closePath();
    ctx.fill();
    ctx.font = "700 11px ui-monospace, monospace";
    ctx.fillStyle = "rgba(255,248,230,0.85)";
    ctx.fillText("PARA LENARA", w * 0.08, horizonte + h * 0.2);
    ctx.restore();
  }
  function cenaEstrada(ctx, w, h, t, alfa) {
    ctx.save();
    ctx.globalAlpha = alfa;
    fundoGradiente(ctx, w, h, "#030712", "#0a1830");
    estrelas(ctx, fazerEstrelas(w, h, 80, 77, 0.42), t, 0.9);
    ponto(ctx, w * 0.82, h * 0.14, w * 0.055, "#f4ead0", 1);
    const horizonte = h * 0.46;
    /* montanhas ao fundo */
    ctx.fillStyle = "#10264a";
    ctx.beginPath();
    ctx.moveTo(0, horizonte);
    ctx.lineTo(w * 0.22, horizonte - h * 0.2);
    ctx.lineTo(w * 0.42, horizonte - h * 0.08);
    ctx.lineTo(w * 0.62, horizonte - h * 0.24);
    ctx.lineTo(w * 0.82, horizonte - h * 0.1);
    ctx.lineTo(w, horizonte);
    ctx.closePath();
    ctx.fill();
    /* chão + estrada em perspectiva */
    ctx.fillStyle = "#071527";
    ctx.fillRect(0, horizonte, w, h - horizonte);
    const curva = Math.sin(t / 2600) * w * 0.06;
    ctx.fillStyle = "#16283f";
    ctx.beginPath();
    ctx.moveTo(w * 0.5 + curva - 8, horizonte);
    ctx.lineTo(w * 0.5 + curva + 8, horizonte);
    ctx.lineTo(w * 0.92, h);
    ctx.lineTo(w * 0.08, h);
    ctx.closePath();
    ctx.fill();
    /* faixa central vindo em nossa direção */
    for (let i = 0; i < 9; i++) {
      const u = ((i / 9) + (t / 1400) % (1 / 9)) % 1;
      const y = horizonte + Math.pow(u, 1.8) * (h - horizonte);
      const larg = 2 + u * 10;
      const alt = 3 + u * 30;
      const x = lerp(w * 0.5 + curva, w * 0.5, Math.pow(u, 1.8));
      ctx.fillStyle = "rgba(255,215,94,0.9)";
      ctx.fillRect(x - larg / 2, y, larg, alt);
    }
    /* pinheiros dos dois lados passando */
    const pinheiro = (x, y, s) => {
      ctx.fillStyle = "#0d3320";
      for (let i = 0; i < 3; i++) {
        const yy = y - i * s * 0.5;
        const larg = s * (1 - i * 0.26);
        ctx.beginPath();
        ctx.moveTo(x - larg / 2, yy);
        ctx.lineTo(x, yy - s * 0.85);
        ctx.lineTo(x + larg / 2, yy);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = "#3a2a16";
      ctx.fillRect(x - 2, y, 4, s * 0.3);
    };
    for (let i = 0; i < 12; i++) {
      const u = ((i / 12) + (t / 5200) % (1 / 12)) % 1;
      const y = horizonte + Math.pow(u, 1.7) * (h - horizonte) * 0.98;
      const s = 8 + Math.pow(u, 1.7) * 74;
      const afast = lerp(14, w * 0.46, Math.pow(u, 1.7));
      pinheiro(w * 0.5 + curva * (1 - u) - afast, y, s);
      pinheiro(w * 0.5 + curva * (1 - u) + afast, y, s);
    }
    /* placa V & L */
    const placaX = w * 0.78;
    const placaY = h * 0.62;
    ctx.fillStyle = "#5a4632";
    ctx.fillRect(placaX - 3, placaY, 6, 64);
    ctx.fillStyle = "#123524";
    ctx.strokeStyle = "#f4ead0";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(placaX - 52, placaY - 44, 104, 46, 7);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fff8e6";
    ctx.font = "800 19px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("V & L", placaX, placaY - 14);
    ctx.textAlign = "left";
    ctx.restore();
  }
  const animOnda = {
    duracao: 16000, fps: 60, estatico: 8200,
    codigo: [
      "onda = Particulas(1200); onda.pulsar(beat);",
      "onda.virarCena('montanhas, lua e lago');",
      "estrada.entrePinheiros('V & L');",
      "// musica renderizada em codigo, para Lenara",
      "return onda.voltar();",
    ],
    iniciar(w, h) {
      const r = rng(2024);
      const pontos = [];
      const n = economia ? 520 : 900;
      for (let i = 0; i < n; i++) {
        pontos.push({ u: r(), fase: r() * 6.28, desvio: (r() - 0.5) * 2, tam: 0.9 + r() * 1.7 });
      }
      return { pontos, pulso: 0, inter: novoInter() };
    },
    desenhar(ctx, w, h, t, dt, S) {
      fundoGradiente(ctx, w, h, "#000000", "#05070d");
      const alfaCena = suave((t - 4200) / 1400) * (1 - suave((t - 14200) / 1400));
      if (alfaCena > 0) {
        if (t < 10200) cenaMontanhas(ctx, w, h, t, alfaCena);
        else cenaEstrada(ctx, w, h, t, alfaCena);
      }
      /* onda de partículas (some quando a cena entra, volta no fim) */
      const alfaOnda = 1 - alfaCena * 0.94;
      S.pulso = Math.max(0, S.pulso - dt * 1.4);
      const batida = Math.pow(Math.max(0, Math.sin(t / 500 * Math.PI)), 3);
      const amp = h * (0.1 + batida * 0.13 + S.pulso * 0.12);
      ctx.globalCompositeOperation = "lighter";
      for (const p of S.pontos) {
        const x = p.u * w;
        const envelope = Math.sin(p.u * Math.PI);
        let y = h * 0.46 +
          Math.sin(p.u * 22 + t / 320) * amp * envelope +
          ruido2D(p.u * 9, t / 900 + p.fase) * amp * 0.5 * envelope +
          p.desvio * (5 + batida * 17) * envelope;
        for (const o of S.inter.ondulas) {
          const d = Math.abs(x - o.x);
          y += Math.sin(d * 0.06 - o.idade * 9) * 26 * Math.exp(-d / 130) * Math.exp(-o.idade * 1.8);
        }
        const prof = 0.55 + Math.abs(p.desvio) * 0.45;
        ponto(ctx, x, y, p.tam * prof, "#ffffff", alfaOnda * (0.3 + envelope * 0.7));
        ponto(ctx, x, h * 0.92 - (y - h * 0.46) * 0.55, p.tam * 0.8, "#9fd8ff", alfaOnda * 0.16 * envelope);
      }
      for (let i = S.inter.ondulas.length - 1; i >= 0; i--) {
        S.inter.ondulas[i].idade += dt;
        if (S.inter.ondulas[i].idade > 1.6) S.inter.ondulas.splice(i, 1);
      }
      ctx.globalCompositeOperation = "source-over";
      /* bar/beat no topo, igual ao vídeo */
      const bar = 1 + Math.floor(t / 2000);
      const beat = 1 + (Math.floor(t / 500) % 4);
      ctx.font = "600 13px ui-monospace, monospace";
      ctx.fillStyle = "rgba(255,248,230,0.9)";
      ctx.fillText("bar " + bar + " · beat " + beat, 16, 92);
      ctx.fillText("para Lenara", 16, 114);
    },
    tocar(S, x, y) { S.pulso = 1; S.inter.ondulas.push({ x, y, idade: 0 }); },
    arrastar(S, x, y, w, h, dx, dy) {
      S.pulso = clamp(S.pulso + Math.abs(dx) / 90, 0, 1.4);
      if (!S.inter.ondulas.length || Math.abs(x - S.inter.ondulas[S.inter.ondulas.length - 1].x) > 46) {
        S.inter.ondulas.push({ x, y, idade: 0 });
      }
    },
    segurar(S, x, y) { S.inter.segurando = true; S.inter.x = x; S.inter.y = y; S.pulso = 1.4; },
    soltar(S, x, y) { S.inter.segurando = false; S.pulso = 1.6; S.inter.ondulas.push({ x, y, idade: 0 }); },
  };

  /* ---------- 7. jardim que anoitece ---------- */
  function alvosTexto(w, h) {
    const fora = document.createElement("canvas");
    fora.width = 640;
    fora.height = 190;
    const c = fora.getContext("2d");
    c.font = "italic 700 104px 'Segoe Script', 'Brush Script MT', cursive";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = "#fff";
    c.fillText("para você", 320, 98);
    const dados = c.getImageData(0, 0, 640, 190).data;
    const pontos = [];
    for (let y = 0; y < 190; y += 4) {
      for (let x = 0; x < 640; x += 4) {
        if (dados[(y * 640 + x) * 4 + 3] > 120) pontos.push([x / 640, y / 190]);
      }
    }
    const r = rng(88);
    const escolhidos = [];
    const total = economia ? 130 : 210;
    for (let i = 0; i < total && pontos.length; i++) {
      const p = pontos[Math.floor(r() * pontos.length)];
      escolhidos.push({
        x: w * 0.1 + p[0] * w * 0.8,
        y: h * 0.13 + p[1] * h * 0.17,
      });
    }
    /* dois corações ao lado do texto */
    for (const cxh of [0.14, 0.86]) {
      for (let i = 0; i < 34; i++) {
        const a = (i / 34) * Math.PI * 2;
        const hx = 16 * Math.pow(Math.sin(a), 3);
        const hy = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a);
        escolhidos.push({ x: w * cxh + hx * w * 0.0035, y: h * 0.2 - hy * w * 0.0035 });
      }
    }
    return escolhidos;
  }
  const animJardim = {
    duracao: 18000, fps: 30, estatico: 16800,
    codigo: [
      "// espiralando para dentro do jardim dela",
      "grama.crescer(200000); flores.plantar(950);",
      "// por-do-sol -> noite: estrelas e lua subindo",
      "vagaLumes.escrever('para voce'); coracoes.formar();",
      "jardim.nuncaMurcha = true;",
    ],
    iniciar(w, h) {
      const r = rng(31415);
      const flores = [];
      const n = economia ? 260 : 460;
      const cores = ["#f27d9b", "#f7c948", "#b79ced", "#fff3d6", "#e5486c", "#ff9d5c"];
      for (let i = 0; i < n; i++) {
        flores.push({
          u: r(), z: Math.pow(r(), 1.6), cor: cores[Math.floor(r() * cores.length)],
          fase: r() * 6.28, tam: 0.7 + r(),
        });
      }
      flores.sort((a, b) => b.z - a.z);
      const alvos = alvosTexto(w, h);
      const vagaLumes = alvos.map((a) => ({
        tx: a.x, ty: a.y,
        sx: r() * w, sy: h * 0.45 + r() * h * 0.5,
        fase: r() * 6.28,
      }));
      return { flores, vagaLumes, estrelas: fazerEstrelas(w, h, 130, 606, 0.44), espalhar: 0, inter: novoInter(), extras: [] };
    },
    desenhar(ctx, w, h, t, dt, S) {
      if (S.inter.segurando) S.inter.extra = Math.min(9000, S.inter.extra + dt * 3200);
      t = Math.min(17900, t + S.inter.extra);
      const noite = suave((t - 6000) / 6000);
      const horizonte = h * (0.44 - 0.03 * Math.sin(t / 5000));
      /* céu: pôr-do-sol -> crepúsculo -> noite */
      const g = ctx.createLinearGradient(0, 0, 0, horizonte);
      g.addColorStop(0, mistura(mistura("#7ec8e3", "#5a3a7a", noite), "#050a1e", noite * noite));
      g.addColorStop(0.65, mistura(mistura("#ffb35c", "#8a4a7a", noite), "#0a1830", noite * noite));
      g.addColorStop(1, mistura(mistura("#ff8a5c", "#3a2a5e", noite), "#0d1f3c", noite * noite));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, horizonte + 2);
      if (noite > 0.25) estrelas(ctx, S.estrelas, t, (noite - 0.25) / 0.75);
      /* sol descendo */
      const solY = lerp(h * 0.3, horizonte + 30, suave(t / 9500));
      if (solY < horizonte + 24) {
        brilhoRadial(ctx, w * 0.36, solY, w * 0.42, "#ffb35c", 0.55 * (1 - noite));
        ponto(ctx, w * 0.36, solY, w * 0.075, "#ffd75e", 1 - noite * 0.7);
      }
      /* lua subindo */
      const luaProg = suave((t - 9500) / 4500);
      if (luaProg > 0) {
        const luaY = lerp(horizonte, h * 0.16, luaProg);
        brilhoRadial(ctx, w * 0.8, luaY, w * 0.3, "#f4ead0", 0.3 * luaProg);
        ponto(ctx, w * 0.8, luaY, w * 0.052, "#f4ead0", luaProg);
      }
      /* nuvens tingidas pelo entardecer (ruído simplex) */
      for (let i = 0; i < 7; i++) {
        const nx = ((i * 0.19 + t / 90000 + ruido2D(i * 3, t / 8000) * 0.03) % 1.2 - 0.1) * w;
        const ny = h * (0.08 + (i % 3) * 0.07);
        brilhoSprite(ctx, nx, ny, w * 0.2, mistura("#ffffff", "#ff9d7a", 1 - noite), 0.13 + noite * 0.04);
      }
      /* campo em perspectiva com balanço de câmera */
      const chao = ctx.createLinearGradient(0, horizonte, 0, h);
      chao.addColorStop(0, mistura("#4a8a3f", "#0d2b1a", noite));
      chao.addColorStop(1, mistura("#2e6e2a", "#05170d", noite));
      ctx.fillStyle = chao;
      ctx.fillRect(0, horizonte, w, h - horizonte);
      const balanco = Math.sin(t / 3400) * w * 0.02 + S.inter.vento * w * 0.05;
      S.inter.vento *= 0.985;
      /* grama em lote */
      ctx.strokeStyle = mistura("#3f9e4d", "#0d3320", noite);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      const rGrama = rng(4242);
      for (let i = 0; i < (economia ? 90 : 180); i++) {
        const gx = rGrama() * w;
        const gy = horizonte + Math.pow(rGrama(), 1.6) * (h - horizonte);
        const gs = 4 + ((gy - horizonte) / Math.max(1, h - horizonte)) * 16;
        ctx.moveTo(gx, gy);
        ctx.quadraticCurveTo(gx + Math.sin(t / 800 + gx) * 2, gy - gs * 0.6, gx + gs * 0.24, gy - gs);
      }
      ctx.stroke();
      for (const f of S.flores) {
        const prof = 1 - f.z;
        const y = horizonte + Math.pow(prof, 1.9) * (h - horizonte);
        const espalha = lerp(0.62, 1.25, prof);
        const x = w / 2 + (f.u - 0.5) * w * espalha + balanco * prof +
          Math.sin(t / 900 + f.fase) * 2 * prof;
        if (x < -20 || x > w + 20) continue;
        const s = (1.4 + prof * 6.4) * f.tam;
        ctx.strokeStyle = mistura("#2e7d3b", "#0d3320", noite);
        ctx.lineWidth = Math.max(1, s * 0.16);
        ctx.beginPath();
        ctx.moveTo(x, y + s * 1.6);
        ctx.lineTo(x, y);
        ctx.stroke();
        if (noite > 0.55) {
          ctx.globalCompositeOperation = "lighter";
          ponto(ctx, x, y, s * 0.85, f.cor, (noite - 0.55) * 0.55);
          ctx.globalCompositeOperation = "source-over";
        }
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2 + f.fase;
          ponto(ctx, x + Math.cos(a) * s * 0.5, y + Math.sin(a) * s * 0.5, s * 0.42, f.cor, 0.95);
        }
        ponto(ctx, x, y, s * 0.34, "#ffd75e", 1);
      }
      /* vaga-lumes: vagam e depois escrevem no ar */
      const forma = suave((t - 12500) / 3200);
      S.espalhar = Math.max(0, S.espalhar - dt * 0.7);
      if (t > 10500) {
        ctx.globalCompositeOperation = "lighter";
        for (const v of S.vagaLumes) {
          const vagaX = v.sx + Math.sin(t / 1100 + v.fase) * 26;
          const vagaY = v.sy + Math.cos(t / 900 + v.fase * 2) * 18;
          const k = forma * (1 - S.espalhar * 0.75);
          const x = lerp(vagaX, v.tx, k);
          const y = lerp(vagaY, v.ty, k);
          const tw = 0.55 + 0.45 * Math.sin(t / 380 + v.fase * 3);
          ponto(ctx, x, y, 2.1, "#ffe98a", clamp((t - 10500) / 1200, 0, 1) * tw);
          ponto(ctx, x, y, 5.2, "#ffd75e", clamp((t - 10500) / 1200, 0, 1) * tw * 0.16);
        }
        ctx.globalCompositeOperation = "source-over";
      }
      if (S.extras.length) {
        ctx.globalCompositeOperation = "lighter";
        for (let i = S.extras.length - 1; i >= 0; i--) {
          const e = S.extras[i];
          e.vida += dt;
          if (e.vida > 2.6) { S.extras.splice(i, 1); continue; }
          e.x += (e.vx + ruido2D(e.x * 0.02, t / 700 + e.fase) * 30) * dt;
          e.y += e.vy * dt;
          e.vy *= 0.985;
          const tw = 0.5 + 0.5 * Math.sin(t / 300 + e.fase * 4);
          brilhoSprite(ctx, e.x, e.y, 15, "#ffd75e", 0.5 * tw * (1 - e.vida / 2.6));
          ponto(ctx, e.x, e.y, 2, "#ffe98a", tw * (1 - e.vida / 2.6));
        }
        ctx.globalCompositeOperation = "source-over";
      }
    },
    tocar(S, x, y) {
      S.espalhar = 1;
      S.inter.pulso = 1; S.inter.pulsoX = x; S.inter.pulsoY = y;
      for (let i = 0; i < 12; i++) {
        S.extras.push({ x: x + (Math.random() - 0.5) * 50, y: y + (Math.random() - 0.5) * 50, vx: (Math.random() - 0.5) * 36, vy: -16 - Math.random() * 30, vida: 0, fase: Math.random() * 6.28 });
      }
      if (S.extras.length > 60) S.extras.splice(0, S.extras.length - 60);
    },
    arrastar(S, x, y, w, h, dx) {
      S.inter.vento = clamp(S.inter.vento + dx / Math.max(60, w * 0.3), -1, 1);
      S.extras.push({ x, y, vx: dx * 1.6, vy: -22, vida: 0, fase: Math.random() * 6.28 });
      if (S.extras.length > 70) S.extras.splice(0, S.extras.length - 70);
    },
    segurar(S, x, y) { S.inter.segurando = true; S.inter.x = x; S.inter.y = y; },
    soltar(S) { S.inter.segurando = false; },
  };

  /* ---------- catálogo da aba ---------- */
  const ANIMACOES = [
    { id: "girassol", nome: "Buquê 🌻", titulo: "Buquê de girassóis" },
    { id: "ascii", nome: "Quarto", titulo: "Quarto em caracteres", anim: animAscii },
    { id: "fogos", nome: "Fogos 🎆", titulo: "Fogos sobre a ponte", anim: animFogos },
    { id: "flores", nome: "Flores 🌸", titulo: "Buquês que florescem", anim: animFlores },
    { id: "lavanda", nome: "Lavanda 💜", titulo: "Buquê de lavanda", anim: animLavanda },
    { id: "onda", nome: "Onda 🌊", titulo: "Onda em código", anim: animOnda },
    { id: "jardim", nome: "Jardim 🌙", titulo: "Jardim que nunca murcha", anim: animJardim },
  ];

  /* ---------- DOM da aba (dentro da tela cheia do buquê) ---------- */
  overlay.classList.add("com-aba");
  const canvasBuque = overlay.querySelector("canvas");
  const etiqueta = overlay.querySelector(".buque-etiqueta");
  const textos = overlay.querySelector(".buque-textos");
  const codigoBuque = overlay.querySelector(".buque-codigo");

  const canvas = document.createElement("canvas");
  canvas.className = "anim-canvas";
  canvas.setAttribute("aria-hidden", "true");
  canvas.hidden = true;
  overlay.insertBefore(canvas, canvasBuque.nextSibling);
  const ctx = canvas.getContext("2d");

  const titulo = document.createElement("p");
  titulo.className = "anim-titulo";
  titulo.setAttribute("aria-hidden", "true");
  overlay.appendChild(titulo);

  const codigo = document.createElement("div");
  codigo.className = "anim-codigo";
  codigo.setAttribute("aria-hidden", "true");
  codigo.hidden = true;
  const codigoInner = document.createElement("div");
  codigoInner.className = "anim-codigo-inner";
  codigo.appendChild(codigoInner);
  codigo.hidden = true; /* v97: sem código decorativo sobre a cena */

  const seletor = document.createElement("nav");
  seletor.className = "anim-seletor";
  seletor.setAttribute("aria-label", "Escolher animação");
  const chips = {};
  for (const item of ANIMACOES) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "anim-chip";
    chip.dataset.anim = item.id;
    chip.setAttribute("aria-pressed", item.id === "girassol" ? "true" : "false");
    chip.setAttribute("aria-label", item.nome + " — animação " + item.titulo);
    chip.textContent = item.nome;
    chip.addEventListener("click", () => selecionar(item.id));
    seletor.appendChild(chip);
    chips[item.id] = chip;
  }
  overlay.appendChild(seletor);

  const anuncio = document.createElement("p");
  anuncio.className = "sr-only";
  anuncio.setAttribute("role", "status");
  overlay.appendChild(anuncio);

  const canvasConfete = document.createElement("canvas");
  canvasConfete.className = "anim-confete";
  canvasConfete.setAttribute("aria-hidden", "true");
  overlay.appendChild(canvasConfete);
  let confete = null;
  let formaPetala = null;
  if (window.confetti && window.confetti.create) {
    try {
      confete = window.confetti.create(canvasConfete, { resize: true, useWorker: false, disableForReducedMotion: true });
      if (window.confetti.shapeFromPath) {
        formaPetala = window.confetti.shapeFromPath({ path: "M0,-10 C7,-6 9,3 0,12 C-9,3 -7,-6 0,-10 Z" });
      }
    } catch (e) { confete = null; }
  }
  function explodirPetalas(x, y, cores) {
    if (!confete || reduzido) return;
    confete({
      particleCount: economia || toque() ? 22 : 38, spread: 68, startVelocity: 26, gravity: 0.55,
      scalar: 0.95, ticks: 150, colors: cores,
      shapes: formaPetala ? [formaPetala, "circle"] : ["circle"],
      origin: { x: x / Math.max(1, largura), y: y / Math.max(1, altura) },
    });
  }
  const dica = document.createElement("p");
  dica.className = "anim-dica";
  dica.textContent = "toque, arraste e segure ✨";
  overlay.appendChild(dica);
  let dicaVista = false;
  function esconderDica() {
    if (dicaVista) return;
    dicaVista = true;
    dica.classList.add("sumiu");
  }
  setTimeout(esconderDica, 4000);

  const btnBuque = document.getElementById("buqueBtn");
  if (btnBuque) btnBuque.setAttribute("aria-label", "Abrir animações para Lenara");

  /* ---------- motor ---------- */
  let atual = "girassol";
  let estado = null;
  let rafId = 0;
  let rodando = false;
  let inicio = 0;
  let ultimoQuadro = 0;
  let ultimoT = 0;
  let largura = 0;
  let altura = 0;

  function itemAtual() {
    return ANIMACOES.find((a) => a.id === atual) || ANIMACOES[0];
  }
  function dimensionar() {
    const dpr = Math.min(window.devicePixelRatio || 1, toque() ? 1 : economia ? 1.25 : 1.5);
    largura = canvas.clientWidth || window.innerWidth;
    altura = canvas.clientHeight || window.innerHeight;
    canvas.width = Math.round(largura * dpr);
    canvas.height = Math.round(altura * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function preparar() {
    dimensionar();
    const item = itemAtual();
    estado = item.anim ? item.anim.iniciar(largura, altura) : null;
    inicio = performance.now();
    ultimoT = 0;
  }
  function desenharEm(t, dt) {
    const item = itemAtual();
    if (!item.anim || !estado) return;
    ctx.clearRect(0, 0, largura, altura);
    item.anim.desenhar(ctx, largura, altura, t, dt, estado);
    vinhetaGrao(ctx, largura, altura, t);
  }
  function quadro(agora) {
    if (!rodando) return;
    rafId = requestAnimationFrame(quadro);
    const item = itemAtual();
    if (!item.anim) return;
    const intervalo = toque() ? 48 : 1000 / (item.anim.fps || 30);
    if (agora - ultimoQuadro < intervalo) return;
    const dt = Math.min(0.05, (agora - ultimoQuadro) / 1000 || 0.016);
    ultimoQuadro = agora;
    const bruto = agora - inicio;
    const t = ((bruto % item.anim.duracao) + item.anim.duracao) % item.anim.duracao;
    if (t < ultimoT) estado = item.anim.iniciar(largura, altura); /* loop recomeça limpo */
    ultimoT = t;
    desenharEm(t, dt);
  }
  function iniciarMotor() {
    pararMotor();
    const item = itemAtual();
    if (!item.anim || overlay.hidden) return;
    preparar();
    if (reduzido) {
      /* quadro final estático: avança a simulação até o momento bonito */
      const alvo = item.anim.estatico || 0;
      const passos = Math.ceil(alvo / 50);
      for (let i = 1; i <= passos; i++) desenharEm((alvo / passos) * i, 0.05);
      return;
    }
    rodando = true;
    ultimoQuadro = 0;
    rafId = requestAnimationFrame(quadro);
  }
  function pararMotor() {
    rodando = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }

  function selecionar(id) {
    const item = ANIMACOES.find((a) => a.id === id) || ANIMACOES[0];
    atual = item.id;
    for (const a of ANIMACOES) {
      chips[a.id].setAttribute("aria-pressed", a.id === atual ? "true" : "false");
      chips[a.id].tabIndex = a.id === atual ? 0 : -1;
    }
    if (!overlay.hidden) {
      const pos = ANIMACOES.findIndex((a) => a.id === atual) + 1;
      anuncio.textContent = "Animação " + pos + " de " + ANIMACOES.length + ": " + item.titulo;
    }
    titulo.textContent = item.titulo;
    overlay.setAttribute("aria-label", "Animações para Lenara — " + item.titulo);
    const ehBuque = atual === "girassol";
    canvas.hidden = ehBuque;
    if (canvasBuque) canvasBuque.hidden = !ehBuque;
    if (etiqueta) etiqueta.hidden = !ehBuque;
    if (textos) textos.hidden = !ehBuque;
    if (codigoBuque) codigoBuque.hidden = true; /* v97 */
    codigo.hidden = true; /* v97: código decorativo fora da cena */
    if (overlay.hidden) return;
    if (ehBuque) {
      pararMotor();
      if (window.GaleriaBuque.retomarCheio) window.GaleriaBuque.retomarCheio();
    } else {
      if (window.GaleriaBuque.pausarCheio) window.GaleriaBuque.pausarCheio();
      iniciarMotor();
    }
    chips[atual].scrollIntoView({ block: "nearest", inline: "center", behavior: reduzido ? "auto" : "smooth" });
  }
  function vizinha(passo) {
    const i = ANIMACOES.findIndex((a) => a.id === atual);
    const prox = ANIMACOES[(i + passo + ANIMACOES.length) % ANIMACOES.length];
    selecionar(prox.id);
  }

  /* abrir/fechar a tela cheia liga/desliga o motor da aba */
  const observador = new MutationObserver(() => {
    if (overlay.hidden) pararMotor();
    else selecionar(atual);
  });
  observador.observe(overlay, { attributes: true, attributeFilter: ["hidden"] });

  /* ↻ repete a animação atual (o buquê já tem o dele) */
  const btnRepetir = overlay.querySelector(".buque-repetir");
  if (btnRepetir) {
    btnRepetir.setAttribute("aria-label", "Repetir a animação");
    btnRepetir.addEventListener("click", () => {
      if (atual !== "girassol" && !overlay.hidden) {
        if (window.GaleriaBuque.pausarCheio) window.GaleriaBuque.pausarCheio();
        iniciarMotor();
      }
    });
  }

  /* v92: toque rico — tap interage, arrastar devagar mexe na cena,
     segurar carrega/reúne, deslize rápido troca (só nascendo no canvas) */
  let gesto = null;
  let interacoes = 0;
  function alvoCanvas(ev) {
    return ev.target === canvas || ev.target === canvasBuque;
  }
  function chamar(acao, ev, dx, dy) {
    const item = itemAtual();
    if (item.anim && item.anim[acao] && estado) {
      item.anim[acao](estado, ev.clientX, ev.clientY, largura, altura, dx || 0, dy || 0);
      interacoes++;
    } else if (atual === "girassol" && window.GaleriaBuque && window.GaleriaBuque.interagir) {
      window.GaleriaBuque.interagir(acao, ev.clientX, ev.clientY, dx || 0, dy || 0);
      interacoes++;
    }
  }
  overlay.addEventListener("pointerdown", (ev) => {
    if (overlay.hidden || !alvoCanvas(ev) || gesto) return;
    gesto = {
      id: ev.pointerId, x: ev.clientX, y: ev.clientY,
      ultimoX: ev.clientX, ultimoY: ev.clientY,
      quando: performance.now(), segurou: false, arrastou: false, timer: 0,
    };
    gesto.timer = setTimeout(() => {
      if (!gesto || gesto.arrastou) return;
      gesto.segurou = true;
      esconderDica();
      chamar("segurar", ev);
    }, 450);
  });
  overlay.addEventListener("pointermove", (ev) => {
    if (!gesto || ev.pointerId !== gesto.id || overlay.hidden) return;
    const dxTotal = ev.clientX - gesto.x;
    const dyTotal = ev.clientY - gesto.y;
    const dx = ev.clientX - gesto.ultimoX;
    const dy = ev.clientY - gesto.ultimoY;
    gesto.ultimoX = ev.clientX;
    gesto.ultimoY = ev.clientY;
    const dtMs = Math.max(1, performance.now() - gesto.quando);
    /* deslize rápido e horizontal = troca de animação */
    if (!gesto.segurou && dtMs < 600 && Math.abs(dxTotal) > 72 &&
        Math.abs(dxTotal) > Math.abs(dyTotal) * 1.7 && Math.abs(dxTotal) / dtMs > 0.55) {
      clearTimeout(gesto.timer);
      const passo = dxTotal < 0 ? 1 : -1;
      gesto = null;
      vizinha(passo);
      return;
    }
    if (Math.hypot(dxTotal, dyTotal) > 12) {
      if (!gesto.arrastou) { gesto.arrastou = true; clearTimeout(gesto.timer); }
      esconderDica();
      chamar("arrastar", ev, dx, dy);
    }
  });
  function fimGesto(ev, cancelado) {
    if (!gesto || ev.pointerId !== gesto.id) return;
    clearTimeout(gesto.timer);
    const g = gesto;
    gesto = null;
    if (overlay.hidden || cancelado) {
      if (g.segurou) chamar("soltar", ev);
      return;
    }
    if (g.segurou) {
      chamar("soltar", ev);
      return;
    }
    if (!g.arrastou && performance.now() - g.quando <= 450) {
      esconderDica();
      chamar("tocar", ev);
      if (atual === "flores") explodirPetalas(ev.clientX, ev.clientY, ["#f27d9b", "#f7c948", "#fff3d6"]);
      else if (atual === "lavanda") explodirPetalas(ev.clientX, ev.clientY, ["#a78bfa", "#c4b5fd", "#e8b4c8"]);
      else if (atual === "jardim") explodirPetalas(ev.clientX, ev.clientY, ["#ffe98a", "#f27d9b", "#b79ced"]);
      else if (atual === "girassol") explodirPetalas(ev.clientX, ev.clientY, ["#f7c948", "#e89b0c", "#fff3d6"]);
      if (reduzido && atual !== "girassol") {
        const item = itemAtual();
        if (item.anim) desenharEm(item.anim.estatico || 0, 0.05);
      }
    }
  }
  overlay.addEventListener("pointerup", (ev) => fimGesto(ev, false));
  overlay.addEventListener("pointercancel", (ev) => fimGesto(ev, true));
  document.addEventListener("keydown", (ev) => {
    if (overlay.hidden) return;
    const noSeletor = document.activeElement && document.activeElement.classList &&
      document.activeElement.classList.contains("anim-chip");
    if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") {
      vizinha(ev.key === "ArrowRight" ? 1 : -1);
      if (noSeletor) chips[atual].focus();
    }
    if (noSeletor && (ev.key === "Home" || ev.key === "End")) {
      selecionar(ANIMACOES[ev.key === "Home" ? 0 : ANIMACOES.length - 1].id);
      chips[atual].focus();
    }
  });

  let timerResize = 0;
  window.addEventListener("resize", () => {
    clearTimeout(timerResize);
    timerResize = setTimeout(() => {
      if (!overlay.hidden && atual !== "girassol") iniciarMotor();
    }, 220);
  }, { passive: true });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pararMotor();
    else if (!overlay.hidden && atual !== "girassol") iniciarMotor();
  });

  if (mqReduzido && mqReduzido.addEventListener) {
    mqReduzido.addEventListener("change", () => {
      reduzido = !!mqReduzido.matches;
      if (!overlay.hidden && atual !== "girassol") iniciarMotor();
    });
  }

  selecionar("girassol");

  window.GaleriaAnimacoes = {
    selecionar,
    atual: () => atual,
    lista: () => ANIMACOES.map((a) => a.id),
    estado: () => ({
      atual, reduzido, rodando, aberta: !overlay.hidden, interacoes,
      dpr: Math.min(window.devicePixelRatio || 1, toque() ? 1 : economia ? 1.25 : 1.5),
      libs: { simplex: !!window.SimplexNoise, confetti: !!confete },
    }),
  };
})();
