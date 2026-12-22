/*
 * starlight.js — Galeria Lenara
 * Céu cósmico generativo 100% original (canvas 2D, sem rede, sem custo).
 *
 * - Nebulosas, estrelas de 4 pontas, arco de planeta com dispersão
 *   arco-íris na borda, aurora, colinas, poeira estelar e grain leve.
 * - Cada cena nasce de uma seed; a cada ~9s (tempo visível) uma nova
 *   cena entra com crossfade suave.
 * - Performance (v67):
 *   · Throttle ~30fps: o rAF segue a tela, mas só desenha quando passou
 *     1000/30 ms (tolerância de 1ms p/ não cair a 20fps em 60Hz). O
 *     relógio da cena avança pelo delta real dos quadros desenhados.
 *   · Pausa de verdade (cancelAnimationFrame) com a aba oculta e sob
 *     tela opaca/modal realmente visível (lightbox, story, foto do chat,
 *     painéis, sheets, câmera .dazz-cam, [aria-modal="true"]). Detecção
 *     por MutationObserver enxuto (hidden/class/style dos candidatos,
 *     class do body e filhos diretos do body) + computed style — o gate
 *     (body.locked) esconde esses elementos via CSS e o céu segue vivo.
 *   · Economia de dados (navigator.connection.saveData): DPR 1 e teto
 *     interno menor (~650k px, lado 1024). Ouve 'change' da conexão.
 *   · Decisão única: podeRodar() = !reduzido && !oculta && !coberta.
 * - Respeita prefers-reduced-motion (quadro estático), DPR limitado a
 *   1.5 e resolução interna limitada.
 * - Posicionamento/pointer-events ficam no CSS; aria-hidden no HTML.
 *   Se canvas#starlightCanvas não existir, cria um como 1º filho do body.
 * - Testes: window.__starlight = { seed, regenerar([seed]), estado() }
 *   (estado() é só leitura e não expõe dado pessoal).
 */
(function () {
  'use strict';

  var INTERVALO_MS = 9000;      // tempo de cada cena
  var CROSSFADE_MS = 1800;      // duração da transição entre cenas
  var DPR_MAX = 1.5;
  var MAX_PIXELS = 1150000;     // teto de pixels internos (~1.15 MP)
  var MAX_LADO = 1440;          // teto de largura/altura internos
  var FPS_ALVO = 30;
  var INTERVALO_QUADRO_MS = 1000 / 30; // ~33,3ms entre quadros desenhados
  var TOLERANCIA_QUADRO_MS = 1;        // arredondamento de timestamp do rAF
  // Modo economia de dados (navigator.connection.saveData === true)
  var DPR_MAX_ECONOMIA = 1;
  var MAX_PIXELS_ECONOMIA = 650000;
  var MAX_LADO_ECONOMIA = 1024;
  // Telas opacas/modais que escondem o céu (só contam se visíveis de fato).
  var SELETOR_COBERTURA = '#lightbox, #storyViewer, #chatPhotoViewer, #chatPanel, ' +
    '#notifPanel, #cfgPanel, .sheet, .dazz-cam, [aria-modal="true"]';
  var ATRIBUTOS_COBERTURA = ['hidden', 'class', 'style', 'aria-modal'];

  /* ---------------- RNG com seed (mulberry32) ---------------- */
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
  function escolha(rng, lista) { return lista[Math.floor(rng() * lista.length) % lista.length]; }
  function fract(n) { return n - Math.floor(n); }
  function clamp(n, min, max) { return n < min ? min : (n > max ? max : n); }

  /* ---------------- Paletas cósmicas originais ---------------- */
  // hue = matiz base; sat/luz variam por elemento na hora de desenhar.
  var PALETAS = [
    { // índigo profundo + turquesa + rosa
      ceu: ['#05071f', '#0b1038', '#1b1e4e'],
      nebulosa: [258, 190, 322, 222],
      aurora: [160, 190, 280],
      colina: ['#0a0d2b', '#060818', '#03040f'],
      planeta: ['#141a4d', '#070a26'],
      estrela: 230
    },
    { // violeta + âmbar (noite estrelada quente)
      ceu: ['#0a0620', '#1c0f3d', '#33185c'],
      nebulosa: [276, 318, 42, 250],
      aurora: [150, 265, 330],
      colina: ['#150b33', '#0d0622', '#060313'],
      planeta: ['#241257', '#0d0629'],
      estrela: 45
    },
    { // petróleo + verde-água + lilás
      ceu: ['#02131f', '#06283d', '#0b3d4a'],
      nebulosa: [190, 160, 272, 205],
      aurora: [140, 175, 250],
      colina: ['#06222e', '#04161f', '#020c12'],
      planeta: ['#0a3547', '#041a26'],
      estrela: 185
    },
    { // vinho cósmico + coral + azul gelo
      ceu: ['#14051f', '#2b0a33', '#45123f'],
      nebulosa: [322, 12, 205, 282],
      aurora: [165, 300, 200],
      colina: ['#220a2a', '#16061d', '#0b0312'],
      planeta: ['#38104a', '#180726'],
      estrela: 330
    },
    { // azul meia-noite + dourado suave
      ceu: ['#030816', '#0a1730', '#14264a'],
      nebulosa: [222, 48, 265, 200],
      aurora: [155, 210, 285],
      colina: ['#0a152c', '#060e1f', '#030712'],
      planeta: ['#16294f', '#081226'],
      estrela: 50
    }
  ];

  /* ---------------- Geração de cena (coords normalizadas 0..1) ---------------- */
  function gerarCena(seed) {
    var rng = rngDe(seed);
    var paleta = escolha(rng, PALETAS);
    var i;

    var nebulosas = [];
    var nNeb = 8 + Math.floor(rng() * 4);
    for (i = 0; i < nNeb; i++) {
      nebulosas.push({
        x: faixa(rng, -0.1, 1.1),
        y: faixa(rng, -0.05, 0.72),
        r: faixa(rng, 0.16, 0.46),
        hue: escolha(rng, paleta.nebulosa) + faixa(rng, -16, 16),
        alfa: faixa(rng, 0.10, 0.26),
        achatamento: faixa(rng, 0.45, 0.8),
        angulo: faixa(rng, 0, Math.PI)
      });
    }

    // Poeira de fundo: pontinhos com cintilação própria.
    var pontos = [];
    for (i = 0; i < 230; i++) {
      pontos.push({
        x: rng(),
        y: Math.pow(rng(), 1.25) * 0.92,
        r: faixa(rng, 0.4, 1.5),
        fase: faixa(rng, 0, Math.PI * 2),
        velocidade: faixa(rng, 0.4, 1.8),
        hue: paleta.estrela + faixa(rng, -45, 45),
        quente: rng() < 0.22
      });
    }

    // Estrelas de 4 pontas (brilho com espículas).
    var estrelas = [];
    var nEst = 22 + Math.floor(rng() * 10);
    for (i = 0; i < nEst; i++) {
      estrelas.push({
        x: faixa(rng, 0.02, 0.98),
        y: Math.pow(rng(), 1.35) * 0.8,
        tamanho: faixa(rng, 5, 17) * (rng() < 0.14 ? 1.7 : 1),
        fase: faixa(rng, 0, Math.PI * 2),
        velocidade: faixa(rng, 0.5, 1.4),
        hue: paleta.estrela + faixa(rng, -35, 35),
        giro: faixa(rng, -0.16, 0.16)
      });
    }

    // Poeira estelar à deriva (primeiro plano, movimento lento).
    var poeira = [];
    for (i = 0; i < 85; i++) {
      poeira.push({
        x: rng(),
        y: rng(),
        r: faixa(rng, 0.5, 2.1),
        vx: faixa(rng, -0.0045, 0.0045),
        vy: faixa(rng, -0.0028, 0.0012),
        fase: faixa(rng, 0, Math.PI * 2),
        hue: escolha(rng, paleta.nebulosa) + faixa(rng, -20, 20)
      });
    }

    // Faixas de aurora: senoides com fases próprias.
    var auroras = [];
    var nAur = 2 + Math.floor(rng() * 2);
    for (i = 0; i < nAur; i++) {
      auroras.push({
        baseY: faixa(rng, 0.10, 0.34),
        amplitude: faixa(rng, 0.02, 0.055),
        frequencia: faixa(rng, 2.2, 4.6),
        fase: faixa(rng, 0, Math.PI * 2),
        deriva: faixa(rng, 0.05, 0.14) * (rng() < 0.5 ? -1 : 1),
        espessura: faixa(rng, 0.10, 0.20),
        hue: escolha(rng, paleta.aurora),
        alfa: faixa(rng, 0.10, 0.20)
      });
    }

    // Colinas: camadas de senoides somadas (silhueta suave).
    var colinas = [];
    for (i = 0; i < 3; i++) {
      colinas.push({
        baseY: 0.80 + i * 0.065 + faixa(rng, -0.012, 0.012),
        ondas: [
          { amp: faixa(rng, 0.012, 0.034), freq: faixa(rng, 1.4, 2.6), fase: faixa(rng, 0, 6.28) },
          { amp: faixa(rng, 0.006, 0.018), freq: faixa(rng, 3.2, 5.6), fase: faixa(rng, 0, 6.28) },
          { amp: faixa(rng, 0.003, 0.009), freq: faixa(rng, 7, 11), fase: faixa(rng, 0, 6.28) }
        ],
        cor: paleta.colina[i]
      });
    }

    return {
      seed: seed,
      paleta: paleta,
      nebulosas: nebulosas,
      pontos: pontos,
      estrelas: estrelas,
      poeira: poeira,
      auroras: auroras,
      colinas: colinas,
      // Arco de planeta: círculo enorme com centro abaixo do horizonte,
      // de modo que só a borda curva aparece sobre as colinas.
      planeta: {
        cx: faixa(rng, 0.28, 0.72),
        cy: faixa(rng, 1.55, 2.15),       // em unidades da largura
        raio: faixa(rng, 0.95, 1.45),     // idem
        luzAngulo: faixa(rng, -0.5, 0.5),
        dispersao: faixa(rng, 0.75, 1.25) // força do arco-íris na borda
      },
      meteoro: {
        inicio: faixa(rng, 2.5, 6.5),     // segundo (tempo da cena) em que cai
        x: faixa(rng, 0.15, 0.8),
        y: faixa(rng, 0.06, 0.3),
        angulo: faixa(rng, 0.5, 0.85) * (rng() < 0.5 ? 1 : -1),
        comprimento: faixa(rng, 0.16, 0.3)
      }
    };
  }

  /* ---------------- Estado ---------------- */
  var canvas = null;
  var ctx = null;
  var largura = 0;
  var altura = 0;
  var cenaAtual = null;
  var cenaNova = null;        // destino do crossfade (ou null)
  var fadeInicio = 0;         // tempo visível (ms) em que o fade começou
  var tempoCena = 0;          // ms visíveis desde o início da cena atual
  var tempoTotal = 0;         // ms visíveis acumulados (relógio da animação)
  var rafId = 0;
  var ultimoTs = 0;
  var rodando = false;
  var grainTile = null;
  var grainPadrao = null;
  var coberta = false;          // tela opaca/modal visível por cima do céu
  var precisaRedesenho = false; // mudou algo enquanto não dava p/ desenhar
  var quadrosDesenhados = 0;    // diagnóstico (estado())
  var ticksRaf = 0;             // diagnóstico: callbacks de rAF recebidos

  var mqReduzido = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false };
  function movimentoReduzido() { return !!mqReduzido.matches; }

  var conexao = (typeof navigator !== 'undefined' && navigator.connection) || null;
  function economiaDados() { return !!(conexao && conexao.saveData === true); }

  // Única regra de "pode animar": usada por loop, aba, reduced-motion e observer.
  function podeRodar() { return !movimentoReduzido() && !document.hidden && !coberta; }
  // Pode desenhar um quadro avulso (estático) agora?
  function podeDesenharAgora() { return !document.hidden && !coberta; }

  function novaSeed() {
    var s = (Math.random() * 4294967296) >>> 0;
    if (cenaAtual && s === cenaAtual.seed) s = (s + 1) >>> 0;
    return s;
  }

  /* ---------------- Canvas: encontra ou cria ---------------- */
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
    if (document.body) {
      document.body.insertBefore(criado, document.body.firstChild);
    }
    return criado;
  }

  function redimensionar() {
    if (!canvas) return;
    var vw = window.innerWidth || document.documentElement.clientWidth || 360;
    var vh = window.innerHeight || document.documentElement.clientHeight || 640;
    var economia = economiaDados();
    var dpr = Math.min(window.devicePixelRatio || 1, economia ? DPR_MAX_ECONOMIA : DPR_MAX);
    var maxPixels = economia ? MAX_PIXELS_ECONOMIA : MAX_PIXELS;
    var maxLado = economia ? MAX_LADO_ECONOMIA : MAX_LADO;
    var escala = dpr;
    // Teto de pixels e de lado: nunca renderiza em resolução cheia de tela grande.
    escala = Math.min(escala, Math.sqrt(maxPixels / Math.max(1, vw * vh)));
    escala = Math.min(escala, maxLado / Math.max(vw, vh));
    escala = Math.max(escala, 0.35); // piso p/ não borrar demais em tela gigante
    var w = Math.max(2, Math.round(vw * escala));
    var h = Math.max(2, Math.round(vh * escala));
    if (w !== canvas.width || h !== canvas.height) {
      canvas.width = w;
      canvas.height = h;
    }
    largura = w;
    altura = h;
  }

  /* ---------------- Grain leve (tile pré-renderizado) ---------------- */
  function criarGrain() {
    var lado = 144;
    var tile = document.createElement('canvas');
    tile.width = lado;
    tile.height = lado;
    var tctx = tile.getContext('2d');
    var img = tctx.createImageData(lado, lado);
    var rng = rngDe(0x9e3779b9);
    for (var i = 0; i < img.data.length; i += 4) {
      var v = Math.floor(rng() * 255);
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    tctx.putImageData(img, 0, 0);
    grainTile = tile;
    grainPadrao = ctx.createPattern(tile, 'repeat');
  }

  /* ---------------- Desenho de uma cena ---------------- */
  function desenharCena(cena, tSeg, tempoCenaSeg) {
    var W = largura;
    var H = altura;
    var menor = Math.min(W, H);
    var paleta = cena.paleta;
    var i, j;

    // Céu
    var ceu = ctx.createLinearGradient(0, 0, 0, H);
    ceu.addColorStop(0, paleta.ceu[0]);
    ceu.addColorStop(0.55, paleta.ceu[1]);
    ceu.addColorStop(1, paleta.ceu[2]);
    ctx.fillStyle = ceu;
    ctx.fillRect(0, 0, W, H);

    // Nebulosas (aditivas, elípticas)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (i = 0; i < cena.nebulosas.length; i++) {
      var neb = cena.nebulosas[i];
      var nx = neb.x * W;
      var ny = neb.y * H;
      var nr = neb.r * Math.max(W, H);
      ctx.save();
      ctx.translate(nx, ny);
      ctx.rotate(neb.angulo);
      ctx.scale(1, neb.achatamento);
      var grad = ctx.createRadialGradient(0, 0, 0, 0, 0, nr);
      grad.addColorStop(0, 'hsla(' + neb.hue + ', 85%, 62%, ' + neb.alfa + ')');
      grad.addColorStop(0.45, 'hsla(' + (neb.hue + 24) + ', 80%, 48%, ' + (neb.alfa * 0.45) + ')');
      grad.addColorStop(1, 'hsla(' + neb.hue + ', 80%, 40%, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, nr, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    // Aurora: faixas onduladas translúcidas
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (i = 0; i < cena.auroras.length; i++) {
      var aur = cena.auroras[i];
      var passos = 42;
      ctx.beginPath();
      for (j = 0; j <= passos; j++) {
        var fx = j / passos;
        var fy = aur.baseY
          + Math.sin(fx * aur.frequencia * Math.PI * 2 + aur.fase + tSeg * aur.deriva) * aur.amplitude
          + Math.sin(fx * aur.frequencia * 5.1 + aur.fase * 2 - tSeg * aur.deriva * 0.6) * aur.amplitude * 0.35;
        if (j === 0) ctx.moveTo(fx * W, fy * H);
        else ctx.lineTo(fx * W, fy * H);
      }
      for (j = passos; j >= 0; j--) {
        var gx = j / passos;
        var gy = aur.baseY + aur.espessura
          + Math.sin(gx * aur.frequencia * Math.PI * 2 + aur.fase + tSeg * aur.deriva) * aur.amplitude;
        ctx.lineTo(gx * W, gy * H);
      }
      ctx.closePath();
      var aurGrad = ctx.createLinearGradient(0, (aur.baseY - 0.04) * H, 0, (aur.baseY + aur.espessura) * H);
      aurGrad.addColorStop(0, 'hsla(' + aur.hue + ', 90%, 65%, 0)');
      aurGrad.addColorStop(0.35, 'hsla(' + aur.hue + ', 90%, 62%, ' + aur.alfa + ')');
      aurGrad.addColorStop(1, 'hsla(' + (aur.hue + 40) + ', 85%, 55%, 0)');
      ctx.fillStyle = aurGrad;
      ctx.fill();
    }
    ctx.restore();

    // Pontinhos de fundo cintilando
    for (i = 0; i < cena.pontos.length; i++) {
      var p = cena.pontos[i];
      var cintila = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(tSeg * p.velocidade * 2 + p.fase));
      ctx.fillStyle = p.quente
        ? 'hsla(42, 95%, 82%, ' + (0.85 * cintila) + ')'
        : 'hsla(' + p.hue + ', 80%, 88%, ' + (0.8 * cintila) + ')';
      ctx.beginPath();
      ctx.arc(p.x * W, p.y * H, p.r * (menor / 700 + 0.55), 0, Math.PI * 2);
      ctx.fill();
    }

    // Meteoro ocasional (um por cena, breve)
    var met = cena.meteoro;
    var metT = (tempoCenaSeg - met.inicio) / 1.15;
    if (metT >= 0 && metT <= 1) {
      var mx = (met.x + Math.sin(met.angulo) * metT * 0.22) * W;
      var my = (met.y + Math.cos(met.angulo) * metT * 0.22) * H;
      var cauda = met.comprimento * menor;
      var tx = mx - Math.sin(met.angulo) * cauda;
      var ty = my - Math.cos(met.angulo) * cauda;
      var metGrad = ctx.createLinearGradient(tx, ty, mx, my);
      var metAlfa = Math.sin(metT * Math.PI) * 0.8;
      metGrad.addColorStop(0, 'hsla(210, 100%, 85%, 0)');
      metGrad.addColorStop(1, 'hsla(210, 100%, 92%, ' + metAlfa + ')');
      ctx.strokeStyle = metGrad;
      ctx.lineWidth = Math.max(1, menor / 420);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(mx, my);
      ctx.stroke();
    }

    desenharPlaneta(cena, W, H, menor);

    // Estrelas de 4 pontas
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (i = 0; i < cena.estrelas.length; i++) {
      var e = cena.estrelas[i];
      var pulso = 0.72 + 0.28 * Math.sin(tSeg * e.velocidade * 2 + e.fase);
      desenharEstrela4(e.x * W, e.y * H, e.tamanho * pulso * (menor / 760 + 0.5), e.hue, e.giro, pulso);
    }
    ctx.restore();

    // Colinas em camadas
    for (i = 0; i < cena.colinas.length; i++) {
      var col = cena.colinas[i];
      ctx.beginPath();
      ctx.moveTo(0, H);
      var seg = 56;
      for (j = 0; j <= seg; j++) {
        var cx = j / seg;
        var cy = col.baseY;
        for (var k = 0; k < col.ondas.length; k++) {
          var onda = col.ondas[k];
          cy += Math.sin(cx * onda.freq * Math.PI * 2 + onda.fase) * onda.amp;
        }
        ctx.lineTo(cx * W, cy * H);
      }
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fillStyle = col.cor;
      ctx.fill();
    }

    // Poeira estelar à deriva (frente, bem leve)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (i = 0; i < cena.poeira.length; i++) {
      var d = cena.poeira[i];
      var dx = fract(d.x + d.vx * tSeg + Math.sin(tSeg * 0.24 + d.fase) * 0.006) * W;
      var dy = fract(d.y + d.vy * tSeg + Math.cos(tSeg * 0.19 + d.fase) * 0.005) * H;
      var dAlfa = 0.16 + 0.22 * (0.5 + 0.5 * Math.sin(tSeg * 0.9 + d.fase));
      ctx.fillStyle = 'hsla(' + d.hue + ', 85%, 80%, ' + dAlfa + ')';
      ctx.beginPath();
      ctx.arc(dx, dy, d.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Vinheta suave
    var vin = ctx.createRadialGradient(W / 2, H * 0.42, menor * 0.35, W / 2, H * 0.55, Math.max(W, H) * 0.85);
    vin.addColorStop(0, 'rgba(0,0,0,0)');
    vin.addColorStop(1, 'rgba(0,0,10,0.42)');
    ctx.fillStyle = vin;
    ctx.fillRect(0, 0, W, H);
  }

  // Arco de planeta com dispersão arco-íris na borda (rim light espectral).
  function desenharPlaneta(cena, W, H, menor) {
    var pl = cena.planeta;
    var cx = pl.cx * W;
    var cy = pl.cy * W;
    var raio = pl.raio * W;
    var paleta = cena.paleta;

    // Halo atmosférico atrás da borda
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var halo = ctx.createRadialGradient(cx, cy, raio * 0.96, cx, cy, raio * 1.09);
    halo.addColorStop(0, 'hsla(215, 90%, 70%, 0)');
    halo.addColorStop(0.55, 'hsla(215, 90%, 72%, ' + (0.16 * pl.dispersao) + ')');
    halo.addColorStop(1, 'hsla(215, 90%, 70%, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, raio * 1.09, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Corpo do planeta (escuro, luz vindo de cima)
    var corpo = ctx.createRadialGradient(
      cx + Math.sin(pl.luzAngulo) * raio * 0.25, cy - raio * 1.02, raio * 0.08,
      cx, cy, raio
    );
    corpo.addColorStop(0, paleta.planeta[0]);
    corpo.addColorStop(0.35, paleta.planeta[1]);
    corpo.addColorStop(1, '#02030c');
    ctx.fillStyle = corpo;
    ctx.beginPath();
    ctx.arc(cx, cy, raio, 0, Math.PI * 2);
    ctx.fill();

    // Dispersão: arcos concêntricos deslocados, um por cor do espectro.
    // Só o trecho visível acima do horizonte (ângulos em torno do topo).
    var topo = -Math.PI / 2;
    var abertura = Math.acos(clamp((cy - H * 0.98) / raio, -1, 1));
    var ini = topo - abertura;
    var fim = topo + abertura;
    var cores = [0, 32, 55, 130, 200, 262, 318]; // vermelho → violeta
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (var i = 0; i < cores.length; i++) {
      var desloc = (i - (cores.length - 1) / 2) * Math.max(1.1, menor / 520) * pl.dispersao;
      // Brilho largo e fraco + fio fino e forte, por cor.
      ctx.strokeStyle = 'hsla(' + cores[i] + ', 95%, 65%, ' + (0.10 * pl.dispersao) + ')';
      ctx.lineWidth = Math.max(4, menor / 90);
      ctx.beginPath();
      ctx.arc(cx, cy, raio + desloc, ini, fim);
      ctx.stroke();
      ctx.strokeStyle = 'hsla(' + cores[i] + ', 98%, 74%, ' + (0.5 * pl.dispersao) + ')';
      ctx.lineWidth = Math.max(1, menor / 620);
      ctx.beginPath();
      ctx.arc(cx, cy, raio + desloc, ini, fim);
      ctx.stroke();
    }
    // Fio branco central da borda
    ctx.strokeStyle = 'hsla(220, 100%, 92%, 0.75)';
    ctx.lineWidth = Math.max(1, menor / 760);
    ctx.beginPath();
    ctx.arc(cx, cy, raio, ini, fim);
    ctx.stroke();
    ctx.restore();
  }

  // Estrela de 4 pontas: núcleo + espículas afiladas (vertical/horizontal).
  function desenharEstrela4(x, y, tamanho, hue, giro, intensidade) {
    var longo = tamanho * 2.6;
    var curto = tamanho * 0.34;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(giro);

    // Halo
    var halo = ctx.createRadialGradient(0, 0, 0, 0, 0, tamanho * 1.5);
    halo.addColorStop(0, 'hsla(' + hue + ', 90%, 85%, ' + (0.35 * intensidade) + ')');
    halo.addColorStop(1, 'hsla(' + hue + ', 90%, 70%, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, tamanho * 1.5, 0, Math.PI * 2);
    ctx.fill();

    // Espículas: losangos afilados nos dois eixos
    ctx.fillStyle = 'hsla(' + hue + ', 95%, 90%, ' + (0.85 * intensidade) + ')';
    ctx.beginPath();
    ctx.moveTo(0, -longo);
    ctx.quadraticCurveTo(curto * 0.32, -curto * 0.32, longo, 0);
    ctx.quadraticCurveTo(curto * 0.32, curto * 0.32, 0, longo);
    ctx.quadraticCurveTo(-curto * 0.32, curto * 0.32, -longo, 0);
    ctx.quadraticCurveTo(-curto * 0.32, -curto * 0.32, 0, -longo);
    ctx.closePath();
    ctx.fill();

    // Núcleo branco
    ctx.fillStyle = 'hsla(0, 0%, 100%, ' + (0.95 * intensidade) + ')';
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(0.8, tamanho * 0.17), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function desenharGrain(tSeg) {
    if (!grainPadrao) return;
    ctx.save();
    ctx.globalAlpha = 0.045;
    var ox = Math.floor(fract(tSeg * 7.31) * 144);
    var oy = Math.floor(fract(tSeg * 5.77 + 0.37) * 144);
    ctx.translate(-ox, -oy);
    ctx.fillStyle = grainPadrao;
    ctx.fillRect(0, 0, largura + 144, altura + 144);
    ctx.restore();
  }

  function desenharQuadro() {
    if (!ctx || !cenaAtual || largura < 2) return;
    quadrosDesenhados++;
    precisaRedesenho = false;
    var tSeg = tempoTotal / 1000;
    desenharCena(cenaAtual, tSeg, tempoCena / 1000);
    if (cenaNova) {
      var p = clamp((tempoTotal - fadeInicio) / CROSSFADE_MS, 0, 1);
      var suave = p * p * (3 - 2 * p); // smoothstep
      ctx.save();
      ctx.globalAlpha = suave;
      desenharCena(cenaNova, tSeg, (tempoTotal - fadeInicio) / 1000);
      ctx.restore();
    }
    desenharGrain(tSeg);
  }

  /* ---------------- Ciclo (throttle ~30fps) ---------------- */
  function quadro(ts) {
    if (!rodando) return;
    rafId = window.requestAnimationFrame(quadro);
    ticksRaf++;
    var delta;
    var decorrido;
    if (!ultimoTs) {
      delta = 0; // 1º tick após (re)iniciar: desenha sem avançar o relógio
    } else {
      decorrido = ts - ultimoTs;
      // Ainda não deu o intervalo de ~33,3ms: pula este rAF (sem desenhar).
      if (decorrido < INTERVALO_QUADRO_MS - TOLERANCIA_QUADRO_MS) return;
      delta = Math.min(decorrido, 100); // teto: sem saltos ao voltar
    }
    ultimoTs = ts;
    tempoTotal += delta;
    tempoCena += delta;

    if (cenaNova && tempoTotal - fadeInicio >= CROSSFADE_MS) {
      cenaAtual = cenaNova;
      cenaNova = null;
      api.seed = cenaAtual.seed;
    } else if (!cenaNova && tempoCena >= INTERVALO_MS) {
      iniciarTransicao(novaSeed());
    }

    desenharQuadro();
  }

  function iniciarTransicao(seed) {
    cenaNova = gerarCena(seed);
    fadeInicio = tempoTotal;
    tempoCena = 0;
    api.seed = seed; // a seed vigente já é a da cena que está entrando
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

  // Aplica podeRodar(): liga/desliga o loop uma vez só. Parado e visível
  // (reduced-motion), desenha o quadro estático se algo mudou no escuro.
  function atualizarCiclo() {
    if (podeRodar()) {
      iniciarLoop();
      return;
    }
    pararLoop();
    if (movimentoReduzido() && cenaNova) { cenaAtual = cenaNova; cenaNova = null; }
    if (precisaRedesenho && podeDesenharAgora()) desenharQuadro();
  }

  // Desenho avulso (resize/regenerar/saveData) só se o céu está à vista.
  function desenharSeVisivel() {
    if (podeDesenharAgora()) desenharQuadro();
    else precisaRedesenho = true;
  }

  /* ---------------- Cobertura por tela opaca/modal ---------------- */
  function elementoVisivel(el) {
    if (!el || el.hidden || !el.isConnected) return false;
    var cs = window.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    // Ancestral com display:none zera as caixas do elemento.
    return el.getClientRects().length > 0;
  }

  function calcularCoberta() {
    var lista = document.querySelectorAll(SELETOR_COBERTURA);
    var i;
    for (i = 0; i < lista.length; i++) {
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
    var i;
    for (i = 0; i < lista.length; i++) {
      // Observar de novo o mesmo nó só substitui as opções (sem duplicar).
      observadorAtributos.observe(lista[i], { attributes: true, attributeFilter: ATRIBUTOS_COBERTURA });
    }
  }

  function iniciarObservadores() {
    if (typeof window.MutationObserver !== 'function' || !document.body) return;
    observadorAtributos = new window.MutationObserver(reavaliarCobertura);
    observarCandidatos();
    // class do body: body.locked liga/desliga o display:none forçado pelo CSS.
    observadorAtributos.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    // Filhos diretos do body: overlay .dazz-cam entra/sai (sem subtree).
    observadorBody = new window.MutationObserver(function () {
      observarCandidatos();
      reavaliarCobertura();
    });
    observadorBody.observe(document.body, { childList: true });
  }

  /* ---------------- API pública p/ testes ---------------- */
  function regenerar(seedOpcional) {
    var seed = (typeof seedOpcional === 'number' && isFinite(seedOpcional))
      ? (seedOpcional >>> 0)
      : novaSeed();
    if (movimentoReduzido() || !rodando) {
      // Parado (estático, coberto ou aba oculta): troca na hora; só
      // desenha se o céu estiver à vista, senão desenha ao retomar.
      cenaAtual = gerarCena(seed);
      cenaNova = null;
      tempoCena = 0;
      api.seed = seed;
      desenharSeVisivel();
    } else {
      if (cenaNova) { cenaAtual = cenaNova; cenaNova = null; }
      iniciarTransicao(seed);
    }
    return seed;
  }

  // Diagnóstico somente leitura (sem dado pessoal).
  function estado() {
    return {
      seed: api.seed,
      rodando: rodando,
      coberta: coberta,
      reduzido: movimentoReduzido(),
      oculto: !!document.hidden,
      economiaDados: economiaDados(),
      fpsAlvo: FPS_ALVO,
      quadrosDesenhados: quadrosDesenhados,
      ticksRaf: ticksRaf,
      largura: largura,
      altura: altura
    };
  }

  var api = { seed: 0, regenerar: regenerar, estado: estado };
  window.__starlight = api;

  /* ---------------- Boot ---------------- */
  function iniciar() {
    if (canvas) return; // idempotente
    canvas = obterCanvas();
    ctx = canvas.getContext('2d');
    if (!ctx) return;
    redimensionar();
    criarGrain();
    cenaAtual = gerarCena(novaSeed());
    api.seed = cenaAtual.seed;
    tempoTotal = 12300; // começa num instante já "vivo" da cena
    tempoCena = 0;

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
        if (movimentoReduzido()) precisaRedesenho = true;
        atualizarCiclo();
      });
    }

    if (conexao && typeof conexao.addEventListener === 'function') {
      conexao.addEventListener('change', function () {
        redimensionar(); // mudar o tamanho limpa o canvas
        if (!rodando) desenharSeVisivel();
      });
    }

    coberta = calcularCoberta();
    iniciarObservadores();

    desenharQuadro(); // primeiro quadro mesmo antes do loop (fundo do gate)
    iniciarLoop();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar, { once: true });
  } else {
    iniciar();
  }
})();
