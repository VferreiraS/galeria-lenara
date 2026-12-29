/*
 * starlight.js — Galeria Lenara v77
 * Campo de girassóis generativo 100% original (canvas 2D, sem rede,
 * sem biblioteca, sem custo). Substitui o céu de estrelas da v65:
 * girassóis desenhados (pétalas amarelas, centro marrom com sementes)
 * em camadas de profundidade, balanço suave e parallax que acompanha
 * o movimento do celular (DeviceOrientationEvent).
 *
 * - Movimento: giroscópio (Android direto; iOS só após permissão
 *   pedida num botão discreto, via gesto — negar não trava nada),
 *   fallback mouse/caneta e movimento ambiente lento sem sensor.
 * - Calibração pela mediana das 5 primeiras leituras; zona morta,
 *   clamp e suavização (lerp) sem tremor nem salto.
 * - Performance: sprites pré-renderizados (3 variantes), throttle
 *   ~30fps, DPR limitado a 1.5, teto de pixels, pausa de verdade com
 *   aba oculta ou tela opaca/modal por cima, economia de dados.
 * - prefers-reduced-motion: quadro estático, sem chip, sem parallax.
 * - Temas claro/escuro: céu e opacidade acompanham data-theme.
 * - Posicionamento/pointer-events ficam no CSS; aria-hidden no HTML.
 *   Se canvas#starlightCanvas não existir, cria um como 1º filho.
 * - Testes: window.__starlight = { seed, regenerar([seed]), estado(),
 *   simularOrientacao(gamma, beta), recalibrar() } (só leitura de
 *   diagnóstico, sem dado pessoal; ângulos só em memória).
 */
(function () {
  'use strict';

  var DPR_MAX = 1.5;
  var MAX_PIXELS = 1150000;
  var MAX_LADO = 1440;
  var FPS_ALVO = 30;
  var INTERVALO_QUADRO_MS = 1000 / 30;
  var TOLERANCIA_QUADRO_MS = 1;
  var DPR_MAX_ECONOMIA = 1;
  var MAX_PIXELS_ECONOMIA = 650000;
  var MAX_LADO_ECONOMIA = 1024;
  var SELETOR_COBERTURA = '#lightbox, #storyViewer, #chatPhotoViewer, #chatPanel, ' +
    '#notifPanel, #cfgPanel, .sheet, .dazz-cam, [aria-modal="true"]';
  var ATRIBUTOS_COBERTURA = ['hidden', 'class', 'style', 'aria-modal'];
  /* v100 crash iPhone: toque = economia (DPR 1, teto menor) e ~20fps. */
  var mqToque = window.matchMedia ? window.matchMedia('(pointer: coarse)') : { matches: false };
  function toque() { return !!mqToque.matches; }

  // Parallax: amplitude máxima (px CSS) na camada da frente.
  var AMP_X = 26;
  var AMP_Y = 16;
  var FAIXA_X = 18;      // graus laterais p/ deflexão total
  var FAIXA_Y = 14;      // graus frente/trás p/ deflexão total
  var ZONA_MORTA = 1.2;  // graus ignorados (tremor da mão)
  var TAU_MS = 110;      // constante de tempo da suavização

  function rngDe(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function faixa(rng, min, max) { return min + rng() * (max - min); }
  function clamp(n, min, max) { return n < min ? min : (n > max ? max : n); }

  /* ---------------- Tema ---------------- */
  function temaEscuro() {
    return document.documentElement.getAttribute('data-theme') === 'dark';
  }
  var PALETAS = {
    claro: {
      ceu: ['#bfe3f7', '#e8f4d8', '#fdf3cf'],
      sol: 'rgba(255, 214, 90, 0.55)',
      colina: ['#a8c686', '#7fae5a', '#5d8a44'],
      vinheta: 'rgba(90, 70, 10, 0.10)',
      veu: 'rgba(10, 20, 45, 0.34)'
    },
    escuro: {
      ceu: ['#0a1430', '#12264a', '#1d3350'],
      sol: 'rgba(255, 190, 70, 0.28)',
      colina: ['#1d3a2a', '#142b1f', '#0c1d15'],
      vinheta: 'rgba(0, 0, 12, 0.42)',
      veu: 'rgba(2, 6, 18, 0.34)'
    }
  };

  /* ---------------- Cena: girassóis em camadas ---------------- */
  // profundidade 0..1: fundo pequeno/claro/desloca pouco; frente
  // grande/desloca mais com o celular.
  var CAMADAS = [
    { profundidade: 0.3, quantidade: 13, raioMin: 13, raioMax: 24, alfa: 0.5 },
    { profundidade: 0.6, quantidade: 10, raioMin: 24, raioMax: 42, alfa: 0.72 },
    { profundidade: 1.0, quantidade: 7, raioMin: 44, raioMax: 78, alfa: 0.92 }
  ];

  function gerarCena(seed) {
    var rng = rngDe(seed);
    var flores = [];
    var c, i;
    for (c = 0; c < CAMADAS.length; c++) {
      var camada = CAMADAS[c];
      for (i = 0; i < camada.quantidade; i++) {
        flores.push({
          x: faixa(rng, -0.06, 1.06),
          y: faixa(rng, -0.04, 1.02),
          raio: faixa(rng, camada.raioMin, camada.raioMax),
          profundidade: camada.profundidade,
          alfa: camada.alfa * faixa(rng, 0.85, 1),
          variante: Math.floor(rng() * 3) % 3,
          giro: faixa(rng, -0.35, 0.35),
          fase: faixa(rng, 0, Math.PI * 2),
          balanco: faixa(rng, 0.5, 1.1)
        });
      }
    }
    // Pétalas soltas à deriva (leves, poucas).
    var petalas = [];
    for (i = 0; i < 16; i++) {
      petalas.push({
        x: rng(), y: rng(),
        r: faixa(rng, 3, 7),
        vx: faixa(rng, 0.004, 0.012),
        vy: faixa(rng, 0.006, 0.016),
        fase: faixa(rng, 0, Math.PI * 2),
        profundidade: faixa(rng, 0.4, 1)
      });
    }
    var colinas = [];
    for (i = 0; i < 3; i++) {
      colinas.push({
        baseY: 0.84 + i * 0.055 + faixa(rng, -0.01, 0.01),
        ondas: [
          { amp: faixa(rng, 0.010, 0.026), freq: faixa(rng, 1.2, 2.2), fase: faixa(rng, 0, 6.28) },
          { amp: faixa(rng, 0.004, 0.012), freq: faixa(rng, 3, 5), fase: faixa(rng, 0, 6.28) }
        ]
      });
    }
    return { seed: seed, flores: flores, petalas: petalas, colinas: colinas };
  }

  /* ---------------- Sprites de girassol (pré-render) ---------------- */
  // Desenha uma vez por variante; por quadro só drawImage com
  // rotação/escala — nada de redesenhar pétala a pétala a 30fps.
  var SPRITE_LADO = 220; // px do sprite; raio da flor = 100
  var sprites = [];

  function desenharGirassolSprite(variante) {
    var lado = SPRITE_LADO;
    var tela = document.createElement('canvas');
    tela.width = lado;
    tela.height = lado;
    var x = tela.getContext('2d');
    var cx = lado / 2;
    var cy = lado / 2;
    var rng = rngDe(0x51ab + variante * 7919);
    var tons = [
      ['#ffcf3f', '#f5a623', '#e8890c'],
      ['#ffd94d', '#ffb52e', '#f08c00'],
      ['#ffc61a', '#f59e0b', '#d97706']
    ][variante];

    // Duas fileiras de pétalas (trás mais escura e maior).
    var fileiras = [
      { n: 16, comp: 98, larg: 21, cor: tons[2], giro: 0 },
      { n: 14, comp: 88, larg: 23, cor: tons[1], giro: Math.PI / 14 },
      { n: 12, comp: 74, larg: 21, cor: tons[0], giro: Math.PI / 7 }
    ];
    var f, i;
    for (f = 0; f < fileiras.length; f++) {
      var fileira = fileiras[f];
      for (i = 0; i < fileira.n; i++) {
        var ang = fileira.giro + (i / fileira.n) * Math.PI * 2 + faixa(rng, -0.03, 0.03);
        var comp = fileira.comp * faixa(rng, 0.92, 1.05);
        x.save();
        x.translate(cx, cy);
        x.rotate(ang);
        x.fillStyle = fileira.cor;
        x.beginPath();
        // Pétala afilada: da base no centro até a ponta arredondada.
        x.moveTo(18, 0);
        x.quadraticCurveTo(comp * 0.55, -fileira.larg, comp, 0);
        x.quadraticCurveTo(comp * 0.55, fileira.larg, 18, 0);
        x.closePath();
        x.fill();
        // Nervura central suave.
        x.strokeStyle = 'rgba(146, 64, 14, 0.25)';
        x.lineWidth = 2;
        x.beginPath();
        x.moveTo(24, 0);
        x.lineTo(comp * 0.9, 0);
        x.stroke();
        x.restore();
      }
    }

    // Centro marrom com anel dourado e sementes.
    var centro = x.createRadialGradient(cx - 12, cy - 14, 6, cx, cy, 46);
    centro.addColorStop(0, '#8a5a1e');
    centro.addColorStop(0.55, '#6b3e12');
    centro.addColorStop(1, '#452607');
    x.fillStyle = centro;
    x.beginPath();
    x.arc(cx, cy, 44, 0, Math.PI * 2);
    x.fill();
    x.strokeStyle = 'rgba(255, 183, 3, 0.65)';
    x.lineWidth = 3;
    x.beginPath();
    x.arc(cx, cy, 43, 0, Math.PI * 2);
    x.stroke();
    // Sementes em espiral (pontinhos claros/escuros).
    for (i = 0; i < 130; i++) {
      var t = i / 130;
      var raioS = 40 * Math.sqrt(t);
      var angS = i * 2.39996; // ângulo áureo
      var sx = cx + Math.cos(angS) * raioS;
      var sy = cy + Math.sin(angS) * raioS;
      x.fillStyle = i % 3 === 0 ? 'rgba(255, 214, 120, 0.75)' : 'rgba(30, 16, 4, 0.55)';
      x.beginPath();
      x.arc(sx, sy, 1.9, 0, Math.PI * 2);
      x.fill();
    }
    return tela;
  }

  function criarSprites() {
    sprites = [desenharGirassolSprite(0), desenharGirassolSprite(1), desenharGirassolSprite(2)];
  }

  /* ---------------- Estado ---------------- */
  var canvas = null;
  var ctx = null;
  var largura = 0;
  var altura = 0;
  var escalaCss = 1; // px internos por px CSS
  var cenaAtual = null;
  var tempoTotal = 0;
  var rafId = 0;
  var ultimoTs = 0;
  var rodando = false;
  var coberta = false;
  var precisaRedesenho = false;
  var quadrosDesenhados = 0;
  var ticksRaf = 0;

  var mqReduzido = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false };
  function movimentoReduzido() { return !!mqReduzido.matches; }

  var conexao = (typeof navigator !== 'undefined' && navigator.connection) || null;
  function economiaDados() { return !!(conexao && conexao.saveData === true); }

  function podeRodar() { return !movimentoReduzido() && !document.hidden && !coberta; }
  function podeDesenharAgora() { return !document.hidden && !coberta; }

  function novaSeed() {
    var s = (Math.random() * 4294967296) >>> 0;
    if (cenaAtual && s === cenaAtual.seed) s = (s + 1) >>> 0;
    return s;
  }

  /* ---------------- Parallax (giroscópio/mouse/ambiente) ---------------- */
  var alvo = { x: 0, y: 0 };
  var atual = { x: 0, y: 0 };
  var fonte = 'ambiente'; // 'giro' | 'ponteiro' | 'ambiente' | 'nenhuma'
  var base = null;        // calibração {gamma, beta}
  var amostras = [];      // leituras p/ mediana da calibração
  var ultimaLeituraGiro = 0;
  var ultimaLeituraPonteiro = 0;
  var simulacaoAte = 0;
  var temAPI = typeof window.DeviceOrientationEvent === 'function' ||
    'DeviceOrientationEvent' in window;
  var precisaPermissao = temAPI &&
    typeof window.DeviceOrientationEvent.requestPermission === 'function';
  var permissao = precisaPermissao ? 'aguardando-gesto' : 'nao-precisa';
  var botaoMovimento = null;

  function normalizarDelta(delta, faixaGraus) {
    if (Math.abs(delta) < ZONA_MORTA) return 0;
    return clamp(delta / faixaGraus, -1, 1);
  }

  function mediana(valores) {
    var ordenados = valores.slice().sort(function (a, b) { return a - b; });
    return ordenados[Math.floor(ordenados.length / 2)];
  }

  function compensarRotacao(dG, dB) {
    var angulo = 0;
    if (window.screen && window.screen.orientation &&
        typeof window.screen.orientation.angle === 'number') {
      angulo = window.screen.orientation.angle;
    } else if (typeof window.orientation === 'number') {
      angulo = window.orientation;
    }
    angulo = ((angulo % 360) + 360) % 360;
    if (angulo === 90) return { x: dB, y: -dG };
    if (angulo === 180) return { x: -dG, y: -dB };
    if (angulo === 270) return { x: -dB, y: dG };
    return { x: dG, y: dB };
  }

  function processarOrientacao(gamma, beta) {
    if (!isFinite(gamma) || !isFinite(beta)) return;
    ultimaLeituraGiro = performance.now();
    if (!base) {
      amostras.push({ gamma: gamma, beta: beta });
      if (amostras.length >= 5) {
        base = {
          gamma: mediana(amostras.map(function (a) { return a.gamma; })),
          beta: mediana(amostras.map(function (a) { return a.beta; }))
        };
        amostras = [];
      }
      return;
    }
    var dG = gamma - base.gamma;
    var dB = ((beta - base.beta + 540) % 360) - 180;
    var d = compensarRotacao(dG, dB);
    // Sinal invertido: inclinar p/ direita desloca camadas p/ esquerda
    // (efeito janela); a frente desloca mais que o fundo.
    alvo.x = -normalizarDelta(d.x, FAIXA_X);
    alvo.y = -normalizarDelta(d.y, FAIXA_Y);
    fonte = 'giro';
  }

  function aoOrientar(evento) {
    if (!evento || evento.gamma === null || evento.beta === null) return;
    processarOrientacao(evento.gamma, evento.beta);
  }

  var ouvindoGiro = false;
  function ouvirGiro() {
    if (ouvindoGiro || movimentoReduzido()) return;
    ouvindoGiro = true;
    window.addEventListener('deviceorientation', aoOrientar, { passive: true });
  }

  function mostrarBotaoMovimento() {
    if (botaoMovimento || !precisaPermissao || movimentoReduzido() || window.__galeriaFramed) return;
    if (document.body && document.body.classList.contains('locked')) {
      /* v97: chip só dentro do app; volta ao destravar */
      var obs = new MutationObserver(function () {
        if (!document.body.classList.contains('locked')) {
          obs.disconnect();
          mostrarBotaoMovimento();
        }
      });
      obs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
      return;
    }
    if (permissao !== 'aguardando-gesto' || !document.body) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'girassolMovimentoBtn';
    btn.className = 'girassol-movimento-btn';
    btn.textContent = '🌻 Mover';
    btn.setAttribute('aria-label',
      'Permitir que os girassóis do fundo se movam junto com o celular');
    btn.addEventListener('click', function () {
      // requestPermission só dentro do gesto (regra do iOS).
      var pedido;
      try {
        pedido = window.DeviceOrientationEvent.requestPermission();
      } catch (e) {
        permissao = 'negado';
        esconderBotaoMovimento();
        return;
      }
      Promise.resolve(pedido).then(function (resposta) {
        if (resposta === 'granted') {
          permissao = 'concedido';
          ouvirGiro();
        } else {
          permissao = 'negado'; // fallback ambiente segue, sem travar
        }
        esconderBotaoMovimento();
      }).catch(function () {
        permissao = 'negado';
        esconderBotaoMovimento();
      });
    });
    document.body.appendChild(btn);
    botaoMovimento = btn;
  }

  function esconderBotaoMovimento() {
    if (botaoMovimento && botaoMovimento.parentNode) {
      botaoMovimento.parentNode.removeChild(botaoMovimento);
    }
    botaoMovimento = null;
  }

  function iniciarParallax() {
    if (movimentoReduzido()) { fonte = 'nenhuma'; return; }
    // Mouse/caneta (desktop): segue o ponteiro, sem bloquear nada
    // (o canvas tem pointer-events:none).
    window.addEventListener('pointermove', function (evento) {
      if (evento.pointerType !== 'mouse' && evento.pointerType !== 'pen') return;
      if (fonte === 'giro' && performance.now() - ultimaLeituraGiro < 2000) return;
      ultimaLeituraPonteiro = performance.now();
      fonte = 'ponteiro';
      alvo.x = clamp((evento.clientX / Math.max(1, window.innerWidth)) * 2 - 1, -1, 1);
      alvo.y = clamp((evento.clientY / Math.max(1, window.innerHeight)) * 2 - 1, -1, 1);
    }, { passive: true });

    if (!temAPI) return; // sem API: ambiente assume
    if (precisaPermissao) mostrarBotaoMovimento(); // iOS: espera o gesto
    else ouvirGiro(); // Android e demais: direto, sem pedir nada
  }

  // Fonte ativa por recência; ambiente é o estado inicial e o
  // fallback de quem negou/sem sensor — o fundo nunca fica morto.
  function atualizarAlvoAmbiente(tSeg) {
    var agora = performance.now();
    if (fonte === 'giro' && agora - ultimaLeituraGiro < 2000) return;
    if (fonte === 'ponteiro' && agora - ultimaLeituraPonteiro < 4000) return;
    fonte = 'ambiente';
    alvo.x = 0.35 * Math.sin(tSeg * Math.PI * 2 / 14);
    alvo.y = 0.22 * Math.sin(tSeg * Math.PI * 2 / 19 + 1.3);
  }

  /* ---------------- Canvas ---------------- */
  function obterCanvas() {
    var existente = document.getElementById('starlightCanvas');
    if (existente) return existente;
    var criado = document.createElement('canvas');
    criado.id = 'starlightCanvas';
    criado.setAttribute('aria-hidden', 'true');
    criado.style.width = '100%';
    criado.style.height = '100%';
    criado.style.display = 'block';
    criado.style.pointerEvents = 'none';
    if (document.body) document.body.insertBefore(criado, document.body.firstChild);
    return criado;
  }

  function redimensionar() {
    if (!canvas) return;
    var vw = window.innerWidth || document.documentElement.clientWidth || 360;
    var vh = window.innerHeight || document.documentElement.clientHeight || 640;
    var economia = economiaDados() || toque();
    var dpr = Math.min(window.devicePixelRatio || 1, economia ? DPR_MAX_ECONOMIA : DPR_MAX);
    var maxPixels = economia ? MAX_PIXELS_ECONOMIA : MAX_PIXELS;
    var maxLado = economia ? MAX_LADO_ECONOMIA : MAX_LADO;
    var escala = dpr;
    escala = Math.min(escala, Math.sqrt(maxPixels / Math.max(1, vw * vh)));
    escala = Math.min(escala, maxLado / Math.max(vw, vh));
    escala = Math.max(escala, 0.35);
    var w = Math.max(2, Math.round(vw * escala));
    var h = Math.max(2, Math.round(vh * escala));
    if (w !== canvas.width || h !== canvas.height) {
      canvas.width = w;
      canvas.height = h;
    }
    largura = w;
    altura = h;
    escalaCss = w / vw;
  }

  /* ---------------- Desenho ---------------- */
  function desenharCena(cena, tSeg) {
    var W = largura;
    var H = altura;
    var paleta = temaEscuro() ? PALETAS.escuro : PALETAS.claro;
    var i, j;

    // Céu (com margem p/ parallax não abrir faixa vazia).
    var ceu = ctx.createLinearGradient(0, 0, 0, H);
    ceu.addColorStop(0, paleta.ceu[0]);
    ceu.addColorStop(0.55, paleta.ceu[1]);
    ceu.addColorStop(1, paleta.ceu[2]);
    ctx.fillStyle = ceu;
    ctx.fillRect(0, 0, W, H);

    // Brilho de sol suave atrás das flores (desloca pouco).
    var solX = W * 0.78 + atual.x * AMP_X * 0.15 * escalaCss;
    var solY = H * 0.16 + atual.y * AMP_Y * 0.15 * escalaCss;
    var sol = ctx.createRadialGradient(solX, solY, 0, solX, solY, Math.max(W, H) * 0.55);
    sol.addColorStop(0, paleta.sol);
    sol.addColorStop(1, 'rgba(255, 214, 90, 0)');
    ctx.fillStyle = sol;
    ctx.fillRect(0, 0, W, H);

    // Girassóis por camada (fundo → frente), com balanço e parallax.
    for (i = 0; i < cena.flores.length; i++) {
      var flor = cena.flores[i];
      var deslX = atual.x * AMP_X * flor.profundidade * escalaCss;
      var deslY = atual.y * AMP_Y * flor.profundidade * escalaCss;
      var balanco = Math.sin(tSeg * flor.balanco + flor.fase) * 0.045;
      var flutua = Math.sin(tSeg * flor.balanco * 0.7 + flor.fase * 1.7) *
        4 * flor.profundidade * escalaCss;
      var fx = flor.x * W + deslX;
      var fy = flor.y * H + deslY + flutua;
      var raio = flor.raio * escalaCss *
        (1 + Math.sin(tSeg * flor.balanco * 0.5 + flor.fase) * 0.015);
      var lado = raio * (SPRITE_LADO / 100);
      ctx.save();
      ctx.globalAlpha = flor.alfa;
      ctx.translate(fx, fy);
      ctx.rotate(flor.giro + balanco + atual.x * 0.05 * flor.profundidade);
      ctx.drawImage(sprites[flor.variante], -lado / 2, -lado / 2, lado, lado);
      ctx.restore();
    }

    // Pétalas soltas à deriva.
    ctx.save();
    for (i = 0; i < cena.petalas.length; i++) {
      var p = cena.petalas[i];
      var px = ((p.x + p.vx * tSeg) % 1.1) * W +
        atual.x * AMP_X * p.profundidade * escalaCss;
      var py = ((p.y + p.vy * tSeg) % 1.1) * H +
        atual.y * AMP_Y * p.profundidade * escalaCss;
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.translate(px, py);
      ctx.rotate(tSeg * 0.6 + p.fase);
      ctx.fillStyle = '#ffcf3f';
      ctx.beginPath();
      ctx.ellipse(0, 0, p.r * escalaCss, p.r * 0.45 * escalaCss, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    // Colinas/campo em camadas (deslocam com profundidade média).
    for (i = 0; i < cena.colinas.length; i++) {
      var col = cena.colinas[i];
      var deslColX = atual.x * AMP_X * (0.35 + i * 0.2) * escalaCss;
      var deslColY = atual.y * AMP_Y * (0.35 + i * 0.2) * escalaCss;
      ctx.beginPath();
      ctx.moveTo(-AMP_X * escalaCss, H + AMP_Y * escalaCss);
      var seg = 48;
      for (j = 0; j <= seg; j++) {
        var cx = j / seg;
        var cy = col.baseY;
        for (var k = 0; k < col.ondas.length; k++) {
          var onda = col.ondas[k];
          cy += Math.sin(cx * onda.freq * Math.PI * 2 + onda.fase) * onda.amp;
        }
        ctx.lineTo(cx * (W + AMP_X * 2 * escalaCss) - AMP_X * escalaCss + deslColX,
          cy * H + deslColY);
      }
      ctx.lineTo(W + AMP_X * escalaCss, H + AMP_Y * escalaCss);
      ctx.closePath();
      ctx.fillStyle = paleta.colina[i];
      ctx.globalAlpha = 0.85;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // Véu escuro sobre as flores: texto claro pequeno do feed/gate
    // continua legível mesmo com pétala amarela atrás (contraste).
    ctx.fillStyle = paleta.veu;
    ctx.fillRect(0, 0, W, H);

    // Vinheta suave p/ leitura do conteúdo por cima.
    var menor = Math.min(W, H);
    var vin = ctx.createRadialGradient(
      W / 2, H * 0.42, menor * 0.35, W / 2, H * 0.55, Math.max(W, H) * 0.85);
    vin.addColorStop(0, 'rgba(0,0,0,0)');
    vin.addColorStop(1, paleta.vinheta);
    ctx.fillStyle = vin;
    ctx.fillRect(0, 0, W, H);
  }

  function desenharQuadro() {
    if (!ctx || !cenaAtual || largura < 2 || !sprites.length) return;
    quadrosDesenhados++;
    precisaRedesenho = false;
    desenharCena(cenaAtual, tempoTotal / 1000);
    if (canvas.dataset) canvas.dataset.parallaxFonte = fonte;
  }

  /* ---------------- Ciclo (throttle ~30fps) ---------------- */
  function quadro(ts) {
    if (!rodando) return;
    rafId = window.requestAnimationFrame(quadro);
    ticksRaf++;
    var delta;
    if (!ultimoTs) {
      delta = 0;
    } else {
      var decorrido = ts - ultimoTs;
      if (decorrido < (toque() ? 48 : INTERVALO_QUADRO_MS) - TOLERANCIA_QUADRO_MS) return;
      delta = Math.min(decorrido, 100);
    }
    ultimoTs = ts;
    tempoTotal += delta;

    atualizarAlvoAmbiente(tempoTotal / 1000);
    // Suavização independente de fps.
    var k = delta > 0 ? 1 - Math.exp(-delta / TAU_MS) : 0;
    atual.x += (alvo.x - atual.x) * k;
    atual.y += (alvo.y - atual.y) * k;

    desenharQuadro();
  }

  function iniciarLoop() {
    if (rodando || !ctx || !podeRodar()) return;
    rodando = true;
    ultimoTs = 0;
    rafId = window.requestAnimationFrame(quadro);
  }

  function pararLoop() {
    rodando = false;
    if (rafId) window.cancelAnimationFrame(rafId);
    rafId = 0;
    ultimoTs = 0;
  }

  function atualizarCiclo() {
    if (podeRodar()) {
      iniciarLoop();
      return;
    }
    pararLoop();
    if (precisaRedesenho && podeDesenharAgora()) desenharQuadro();
  }

  function desenharSeVisivel() {
    if (podeDesenharAgora()) desenharQuadro();
    else precisaRedesenho = true;
  }

  /* ---------------- Cobertura por tela opaca/modal ---------------- */
  function elementoVisivel(el) {
    if (!el || el.hidden || !el.isConnected) return false;
    var cs = window.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    return el.getClientRects().length > 0;
  }

  function calcularCoberta() {
    var lista = document.querySelectorAll(SELETOR_COBERTURA);
    for (var i = 0; i < lista.length; i++) {
      if (elementoVisivel(lista[i])) return true;
    }
    return false;
  }

  function reavaliarCobertura() {
    var agora = calcularCoberta();
    if (agora === coberta) return;
    coberta = agora;
    atualizarCiclo();
  }

  var observadorAtributos = null;
  var observadorBody = null;

  function observarCandidatos() {
    if (!observadorAtributos) return;
    var lista = document.querySelectorAll(SELETOR_COBERTURA);
    for (var i = 0; i < lista.length; i++) {
      observadorAtributos.observe(lista[i],
        { attributes: true, attributeFilter: ATRIBUTOS_COBERTURA });
    }
  }

  function iniciarObservadores() {
    if (typeof window.MutationObserver !== 'function' || !document.body) return;
    observadorAtributos = new window.MutationObserver(reavaliarCobertura);
    observarCandidatos();
    observadorAtributos.observe(document.body,
      { attributes: true, attributeFilter: ['class'] });
    observadorBody = new window.MutationObserver(function () {
      observarCandidatos();
      reavaliarCobertura();
    });
    observadorBody.observe(document.body, { childList: true });
    // Tema claro/escuro: redesenha com a paleta nova.
    var observadorTema = new window.MutationObserver(function () {
      if (!rodando) desenharSeVisivel();
    });
    observadorTema.observe(document.documentElement,
      { attributes: true, attributeFilter: ['data-theme'] });
  }

  /* ---------------- API pública p/ testes ---------------- */
  function regenerar(seedOpcional) {
    var seed = (typeof seedOpcional === 'number' && isFinite(seedOpcional))
      ? (seedOpcional >>> 0)
      : novaSeed();
    cenaAtual = gerarCena(seed);
    api.seed = seed;
    desenharSeVisivel();
    return seed;
  }

  function simularOrientacao(gamma, beta) {
    if (gamma === null || gamma === undefined) {
      simulacaoAte = 0;
      return;
    }
    simulacaoAte = performance.now() + 5000; // expira sozinha
    processarOrientacao(gamma, beta);
  }

  function recalibrar() {
    base = null;
    amostras = [];
  }

  function estado() {
    return {
      seed: api.seed,
      rodando: rodando,
      coberta: coberta,
      reduzido: movimentoReduzido(),
      oculto: !!document.hidden,
      economiaDados: economiaDados(),
      fpsAlvo: toque() ? 20 : FPS_ALVO,
      quadrosDesenhados: quadrosDesenhados,
      ticksRaf: ticksRaf,
      largura: largura,
      altura: altura,
      tema: temaEscuro() ? 'escuro' : 'claro',
      girassois: cenaAtual ? cenaAtual.flores.length : 0,
      parallax: {
        suporte: temAPI ? 'api' : 'sem-api',
        permissao: permissao,
        fonte: movimentoReduzido() ? 'nenhuma' : fonte,
        calibrado: !!base,
        alvo: { x: alvo.x, y: alvo.y },
        atual: { x: atual.x, y: atual.y }
      }
    };
  }

  var api = {
    seed: 0,
    regenerar: regenerar,
    estado: estado,
    simularOrientacao: simularOrientacao,
    recalibrar: recalibrar
  };
  window.__starlight = api;

  /* ---------------- Boot ---------------- */
  function iniciar() {
    if (canvas) return;
    canvas = obterCanvas();
    ctx = canvas.getContext('2d');
    if (!ctx) return;
    redimensionar();
    criarSprites();
    cenaAtual = gerarCena(novaSeed());
    api.seed = cenaAtual.seed;
    tempoTotal = 4200; // começa num instante já "vivo" do campo

    var resizeTimer = 0;
    window.addEventListener('resize', function () {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(function () {
        redimensionar();
        if (!rodando) desenharSeVisivel();
      }, 120);
    }, { passive: true });

    document.addEventListener('visibilitychange', atualizarCiclo);

    if (mqReduzido.addEventListener) {
      mqReduzido.addEventListener('change', function () {
        if (movimentoReduzido()) {
          precisaRedesenho = true;
          alvo.x = 0; alvo.y = 0; atual.x = 0; atual.y = 0;
          fonte = 'nenhuma';
          esconderBotaoMovimento();
        } else {
          fonte = 'ambiente';
          iniciarParallax();
        }
        atualizarCiclo();
      });
    }

    if (conexao && typeof conexao.addEventListener === 'function') {
      conexao.addEventListener('change', function () {
        redimensionar();
        if (!rodando) desenharSeVisivel();
      });
    }

    coberta = calcularCoberta();
    iniciarObservadores();
    iniciarParallax();

    desenharQuadro();
    iniciarLoop();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar, { once: true });
  } else {
    iniciar();
  }
})();
