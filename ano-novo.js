/*
 * ano-novo.js — Galeria Lenara, temporada de Ano Novo (v94)
 * Ordem do Vitor (26/12/2026): "Não quero nada com gráficos
 * estáticos" + "Cada aba do site tem que ser animada! (Tela
 * inicial, chat, configurações, tela de login, perfil.)"
 *
 * Canvas ambiente em movimento contínuo ATRÁS do conteúdo
 * (z-index 0, pointer-events none — lição v90: nunca sobre
 * texto/foto), com identidade própria por tela:
 *  - login (body.locked): fogos grandes + estrelas + contagem;
 *  - inicial: fogos + girassóis de pontinhos + pétalas caindo;
 *  - busca: constelação ligando estrelas + espirais Van Gogh;
 *  - perfil: girassóis de pontinhos florescendo + pétalas;
 *  - chat: partículas douradas subindo sem parar (sem fogos
 *    grandes, p/ não brigar com a leitura das mensagens);
 *  - configurações/notificações: estrelas + espirais sutis;
 *  - publicar: fogos suaves atrás do backdrop da folha.
 * Chat/configurações/notificações são painéis opacos (z50/55/60):
 * neles o canvas entra DENTRO do painel como primeiro filho
 * (fixed inset 0, z-index 0) e o CSS levanta os filhos do painel
 * para z-index 1 — continua atrás de todo o conteúdo da tela.
 * Foto/story em tela cheia, folhas modais e o overlay do buquê
 * pausam de verdade (sem rAF): mídia aberta não ganha enfeite
 * por cima nem gasta bateria atrás de fundo opaco.
 *
 * Determinístico no espírito HyperFrames: draw(t) é função pura
 * do tempo (PRNG com seed fixa, períodos que dividem o loop de
 * 24s) — mesmo t, mesmo quadro; loop sem salto. ~30fps, DPR
 * adaptativo (≤1,25; Save-Data reduz), pausa com aba oculta,
 * reduced-motion = um quadro bonito parado (acessibilidade;
 * o padrão é movimento contínuo). Anti-frame igual ao buquê.
 *
 * Módulo autônomo (IIFE, vanilla, custo zero, sem rede/CDN,
 * ZERO innerHTML, sem inline style — CSP forte). Preferência
 * localStorage["galeria-ano-novo"]="on"|"off" (ausente = ligado)
 * com interruptor em Configurações > Tema (#cfgAppearance).
 * Saudação em chip discreto acima da navegação inferior (nunca
 * cobre conteúdo nem toque: pointer-events none) com contagem
 * para 01/01/2027 00:00 America/Cuiaba; some após 07/01/2027.
 * API: window.GaleriaAnoNovo = { ligado, definir, estado,
 * desenhar, destruir } (estado().tela = tela detectada).
 *
 * Som ambiente 100% original via Web Audio (síntese no
 * navegador, sem arquivo/rede): celesta pentatônica esparsa,
 * estalo discreto na explosão dos fogos e tique da contagem
 * no último minuto. AudioContext só nasce após o primeiro
 * toque/clique/tecla; volume baixo (master ~0,12 + compressor).
 * Interruptor próprio em Configurações > Tema, preferência
 * localStorage["galeria-ano-novo-som"]="on"|"off" (ligado por
 * padrão; reduced-motion = desligado, salvo "on" explícito).
 * API do som: somLigado(), definirSom(on), estado().som.
 */
(function () {
  if (window.GaleriaAnoNovo || window.__galeriaFramed) return;

  const CHAVE = "galeria-ano-novo";
  const CHAVE_SOM = "galeria-ano-novo-som";
  const LOOP_MS = 24000;
  const QUADRO_MS = 1000 / 30;
  /* America/Cuiaba é UTC-4 permanente (sem horário de verão) */
  const VIRADA_MS = Date.UTC(2027, 0, 1, 4, 0, 0);
  const FIM_SAUDACAO_MS = Date.UTC(2027, 0, 7, 4, 0, 0);
  const mqReduzido = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  const economia = !!(navigator.connection && navigator.connection.saveData);
  /* v100 crash iPhone: no toque, só o starlight é ambiente; este motor
     só roda com preferência explícita gravada (toggle grava "on"). */
  const mqToque = window.matchMedia ? window.matchMedia("(pointer: coarse)") : null;
  const toque = () => !!(mqToque && mqToque.matches);
  const prefExplicita = () => { try { return localStorage.getItem(CHAVE) !== null; } catch (e) { return false; } };
  const ativo = () => ligado && (!toque() || prefExplicita());

  let ligado = lerPreferencia();
  let reduzido = !!(mqReduzido && mqReduzido.matches);
  /* som: ligado por padrão; reduced-motion desliga o padrão,
     mas preferência explícita "on"/"off" sempre vence */
  let somExplicito = false;
  let somLigado = lerPreferenciaSom();
  let interacaoSom = false;
  let audioCtx = null;
  let ganhoMestre = null;
  let bufferRuido = null;
  let timerSom = 0;
  let tocandoSom = false;
  let vozesAtivas = 0;
  let ambAudioRef = null;
  let ultimoEstaloMs = 0;
  let fasesFogos = [];
  let ultimoTiqueSeg = 0;
  const rndSom = mulberry32(20261231);
  let destruido = false;
  let tela = "inicial";
  let pausadoModal = false;
  let rodando = false;
  let rafId = 0;
  let ultimoQuadro = 0;
  let inicio = 0;
  let tPausado = 0;
  let largura = 0;
  let altura = 0;
  let timerContagem = 0;
  let contagemTexto = "";
  let temporada = "antes";
  let entidades = null;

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
    } catch (e) {
      /* storage indisponível: vale só na sessão */
    }
  }

  function lerPreferenciaSom() {
    try {
      const bruto = localStorage.getItem(CHAVE_SOM);
      if (bruto === null || bruto === "") {
        somExplicito = false;
        return !reduzido;
      }
      somExplicito = true;
      const v = String(bruto).trim().toLowerCase();
      return !(v === "off" || v === "false" || v === "0");
    } catch {
      somExplicito = false;
      return !reduzido;
    }
  }

  function salvarPreferenciaSom() {
    try {
      localStorage.setItem(CHAVE_SOM, somLigado ? "on" : "off");
    } catch {
      /* storage indisponível: vale só na sessão */
    }
  }

  /* ---------- PRNG com seed fixa (mesmo quadro p/ mesmo t) ---------- */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let x = a;
      x = Math.imul(x ^ (x >>> 15), x | 1);
      x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }

  const CORES_FOGO = ["#ffd75e", "#f7c948", "#fff3c4", "#f5b921", "#ffe08a", "#ffcf3f", "#7fb2e5"];

  function gerarEntidades() {
    const rnd = mulberry32(20270101);
    const area = largura * altura;
    let densidade = area > 700000 ? 1.1 : area > 320000 ? 0.9 : 0.7;
    if (economia) densidade *= 0.55;
    const entre = (min, max) => min + rnd() * (max - min);

    const estrelas = [];
    const totalEstrelas = Math.round(120 * densidade);
    for (let i = 0; i < totalEstrelas; i++) {
      estrelas.push({
        x: rnd(),
        y: rnd() * 0.92,
        r: entre(0.7, 2.1),
        ciclos: 6 + Math.floor(rnd() * 9),
        fase: rnd() * Math.PI * 2,
        cor: rnd() < 0.78 ? "#ffe9a8" : "#cfe0ff",
      });
    }

    const periodos = [4000, 6000, 8000, 6000, 4000, 8000, 6000, 4000];
    const fogos = [];
    for (let i = 0; i < periodos.length; i++) {
      const particulas = [];
      const total = Math.round(44 * densidade);
      for (let p = 0; p < total; p++) {
        particulas.push({
          ang: (p / total) * Math.PI * 2 + entre(-0.06, 0.06),
          vel: entre(0.55, 1),
          tam: entre(1.1, 2.4),
          fase: rnd() * Math.PI * 2,
        });
      }
      fogos.push({
        x: entre(0.12, 0.88),
        y: entre(0.13, 0.42),
        periodo: periodos[i],
        fase: Math.floor(rnd() * periodos[i]),
        cor: CORES_FOGO[i % CORES_FOGO.length],
        particulas,
      });
    }

    const girassois = [
      { x: 0.09, y: 0.2, raio: 0.085, fase: 0, dir: 1 },
      { x: 0.92, y: 0.3, raio: 0.075, fase: Math.PI, dir: -1 },
      { x: 0.86, y: 0.8, raio: 0.065, fase: Math.PI / 2, dir: 1 },
    ].map((g) => {
      const pontos = [];
      for (let petala = 0; petala < 14; petala++) {
        for (let passo = 0; passo < 5; passo++) {
          pontos.push({
            ang: (petala / 14) * Math.PI * 2 + entre(-0.05, 0.05),
            dist: 0.42 + (passo / 4) * 0.62,
            tam: entre(1.1, 2.2),
            cor: passo > 2 ? "#f7c948" : "#e89b0c",
          });
        }
      }
      for (let i = 0; i < 30; i++) {
        const t = i / 30;
        pontos.push({
          ang: t * Math.PI * 10,
          dist: 0.38 * Math.sqrt(t),
          tam: entre(1, 1.9),
          cor: rnd() < 0.6 ? "#6b4210" : "#c98a1e",
        });
      }
      return { x: g.x, y: g.y, raio: g.raio, fase: g.fase, dir: g.dir, pontos };
    });

    const petalas = [];
    const totalPetalas = Math.round(26 * densidade);
    for (let i = 0; i < totalPetalas; i++) {
      petalas.push({
        x: rnd(),
        seed: rnd(),
        voltas: 1 + Math.floor(rnd() * 2),
        tam: entre(3, 6),
        fase: rnd() * Math.PI * 2,
        giro: entre(2, 5),
      });
    }

    const subindo = [];
    const totalSubindo = Math.round(52 * densidade);
    for (let i = 0; i < totalSubindo; i++) {
      subindo.push({
        x: rnd(),
        seed: rnd(),
        voltas: 1 + Math.floor(rnd() * 2),
        tam: entre(1, 2.6),
        fase: rnd() * Math.PI * 2,
        estrela: rnd() < 0.14,
      });
    }

    const espirais = [
      { x: 0.18, y: 0.14, raio: 0.16, dir: 1, cor: "247,209,84" },
      { x: 0.84, y: 0.1, raio: 0.2, dir: -1, cor: "127,178,229" },
      { x: 0.68, y: 0.86, raio: 0.14, dir: 1, cor: "247,209,84" },
    ];

    return { estrelas, fogos, girassois, petalas, subindo, espirais, densidade };
  }

  /* identidade de cada tela: quanto de cada camada entra em cena */
  const MODOS = {
    login: { fogos: 1, estrelas: 1, espirais: 0.7, girassois: 0.5, petalas: 0.4, subindo: 0.3, constelacao: 0 },
    inicial: { fogos: 0.8, estrelas: 0.8, espirais: 0.5, girassois: 1, petalas: 1, subindo: 0.2, constelacao: 0 },
    busca: { fogos: 0.25, estrelas: 1, espirais: 1, girassois: 0.3, petalas: 0, subindo: 0.4, constelacao: 1 },
    perfil: { fogos: 0.35, estrelas: 0.6, espirais: 0.4, girassois: 1, petalas: 1, subindo: 0.3, constelacao: 0 },
    chat: { fogos: 0, estrelas: 0.35, espirais: 0.25, girassois: 0, petalas: 0, subindo: 1, constelacao: 0 },
    configuracoes: { fogos: 0, estrelas: 1, espirais: 1, girassois: 0, petalas: 0, subindo: 0.35, constelacao: 0 },
    notificacoes: { fogos: 0.3, estrelas: 0.8, espirais: 0.5, girassois: 0, petalas: 0, subindo: 0.7, constelacao: 0 },
    publicar: { fogos: 0.6, estrelas: 0.6, espirais: 0.4, girassois: 0.3, petalas: 0.4, subindo: 0.6, constelacao: 0 },
    folha: { fogos: 0, estrelas: 0.5, espirais: 0.5, girassois: 0, petalas: 0, subindo: 0.2, constelacao: 0 },
    stories: { fogos: 0, estrelas: 0.5, espirais: 0.5, girassois: 0, petalas: 0, subindo: 0.2, constelacao: 0 },
    foto: { fogos: 0, estrelas: 0.5, espirais: 0.5, girassois: 0, petalas: 0, subindo: 0.2, constelacao: 0 },
    animacoes: { fogos: 0, estrelas: 0.5, espirais: 0.5, girassois: 0, petalas: 0, subindo: 0.2, constelacao: 0 },
  };

  /* ---------- elementos (criados uma vez, entram/saem do DOM) ---------- */
  const canvas = document.createElement("canvas");
  canvas.id = "anoNovoCanvas";
  canvas.className = "ano-novo-canvas";
  canvas.setAttribute("aria-hidden", "true");
  const ctx = canvas.getContext("2d");

  const saudacao = document.createElement("div");
  saudacao.className = "ano-novo-saudacao";
  const saudacaoTitulo = document.createElement("span");
  saudacaoTitulo.className = "ano-novo-titulo";
  saudacaoTitulo.textContent = "Feliz Ano Novo, Lenara 🌻";
  const saudacaoContagem = document.createElement("span");
  saudacaoContagem.className = "ano-novo-contagem";
  saudacao.appendChild(saudacaoTitulo);
  saudacao.appendChild(saudacaoContagem);

  /* Durante a cena de abertura (showcase em tela cheia) a saudação
     some para nunca cobrir o título; volta ao rolar para o feed. */
  const hero = document.getElementById("showcase");
  if (hero && "IntersectionObserver" in window) {
    new IntersectionObserver(
      (entradas) => {
        for (const e of entradas) {
          saudacao.classList.toggle(
            "ano-novo-saudacao-hero",
            e.isIntersecting && e.intersectionRatio > 0,
          );
        }
      },
      { threshold: [0] },
    ).observe(hero);
  }

  function dimensionar() {
    const dpr = Math.min(window.devicePixelRatio || 1, economia || toque() ? 1 : 1.25);
    largura = canvas.clientWidth || window.innerWidth;
    altura = canvas.clientHeight || window.innerHeight;
    canvas.width = Math.round(largura * dpr);
    canvas.height = Math.round(altura * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    entidades = gerarEntidades();
    fasesFogos = []; /* fases novas: sem estalo fantasma no 1º quadro */
  }

  /* ---------- desenho: função pura de t (seekable) ---------- */
  function desenharEstrelas(t, escala) {
    const total = Math.ceil(entidades.estrelas.length * escala);
    for (let i = 0; i < total; i++) {
      const e = entidades.estrelas[i];
      const brilho = 0.5 + 0.5 * Math.sin((2 * Math.PI * e.ciclos * t) / LOOP_MS + e.fase);
      ctx.globalAlpha = 0.18 + 0.72 * brilho;
      ctx.fillStyle = e.cor;
      ctx.beginPath();
      ctx.arc(e.x * largura, e.y * altura, e.r * (0.8 + 0.4 * brilho), 0, Math.PI * 2);
      ctx.fill();
      if (e.r > 1.8 && brilho > 0.82) {
        const x = e.x * largura;
        const y = e.y * altura;
        const raio = e.r * 4 * brilho;
        ctx.globalAlpha = 0.35 * brilho;
        ctx.strokeStyle = e.cor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x - raio, y);
        ctx.lineTo(x + raio, y);
        ctx.moveTo(x, y - raio);
        ctx.lineTo(x, y + raio);
        ctx.stroke();
      }
    }
  }

  function desenharConstelacao(t) {
    const pontos = entidades.estrelas.slice(0, 12);
    ctx.globalAlpha = 0.14 + 0.1 * (0.5 + 0.5 * Math.sin((2 * Math.PI * 3 * t) / LOOP_MS));
    ctx.strokeStyle = "#ffe08a";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < pontos.length; i++) {
      const x = pontos[i].x * largura;
      const y = pontos[i].y * altura * 0.7;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  function desenharEspirais(t, escala) {
    const base = Math.min(largura, altura);
    const total = Math.ceil(entidades.espirais.length * escala);
    for (let i = 0; i < total; i++) {
      const s = entidades.espirais[i];
      const rot = s.dir * ((2 * Math.PI * t) / LOOP_MS);
      for (let k = 0; k < 3; k++) {
        ctx.globalAlpha = 0.1 - k * 0.025;
        ctx.strokeStyle = "rgba(" + s.cor + ",1)";
        ctx.lineWidth = 2.2 - k * 0.5;
        ctx.beginPath();
        ctx.arc(s.x * largura, s.y * altura, base * s.raio * (0.4 + 0.3 * k), rot + k * 1.1, rot + k * 1.1 + 3.8);
        ctx.stroke();
      }
    }
  }

  function desenharFogos(t, escala, intensidade) {
    const total = Math.min(entidades.fogos.length, Math.ceil(entidades.fogos.length * escala * intensidade));
    const alcance = Math.min(largura, altura) * 0.34;
    for (let i = 0; i < total; i++) {
      const f = entidades.fogos[i];
      const cx = f.x * largura;
      const cy = f.y * altura;
      const local = (t + f.fase) % f.periodo;
      const subida = f.periodo * 0.32;
      if (local < subida) {
        /* foguete subindo com rastro de faíscas */
        const p = local / subida;
        const ease = 1 - (1 - p) ** 2;
        const y = altura * 0.98 + (cy - altura * 0.98) * ease;
        const x = cx + Math.sin(p * 9 + f.fase) * 3;
        for (let rastro = 0; rastro < 6; rastro++) {
          ctx.globalAlpha = 0.75 - rastro * 0.12;
          ctx.fillStyle = rastro === 0 ? "#fff3c4" : f.cor;
          ctx.beginPath();
          ctx.arc(x, y + rastro * 7 * (1 - p * 0.5), 2.2 - rastro * 0.28, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        const e = (local - subida) / (f.periodo - subida);
        if (e > 0.78) continue;
        if (e < 0.12) {
          ctx.globalAlpha = 0.5 * (1 - e / 0.12);
          ctx.fillStyle = "#fff8e6";
          ctx.beginPath();
          ctx.arc(cx, cy, alcance * 0.16 * (0.4 + e * 5), 0, Math.PI * 2);
          ctx.fill();
        }
        const abertura = 1 - (1 - Math.min(1, e * 1.6)) ** 3;
        for (const p of f.particulas) {
          const dist = alcance * p.vel * abertura;
          const x = cx + Math.cos(p.ang) * dist;
          const y = cy + Math.sin(p.ang) * dist + altura * 0.09 * e * e;
          const cintila = 0.72 + 0.28 * Math.sin((2 * Math.PI * 12 * t) / LOOP_MS + p.fase);
          ctx.globalAlpha = (1 - e / 0.78) ** 1.4 * cintila;
          ctx.fillStyle = f.cor;
          ctx.beginPath();
          ctx.arc(x, y, p.tam * (1 - e * 0.55), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  function desenharGirassois(t, escala) {
    const base = Math.min(largura, altura);
    const total = Math.ceil(entidades.girassois.length * escala);
    for (let i = 0; i < total; i++) {
      const g = entidades.girassois[i];
      /* floresce e recolhe devagar, girando sem parar */
      const flor = 0.5 + 0.5 * Math.sin((2 * Math.PI * 2 * t) / LOOP_MS + g.fase);
      const raio = base * g.raio * (0.72 + 0.38 * flor);
      const rot = g.dir * ((2 * Math.PI * t) / LOOP_MS);
      const cx = g.x * largura;
      const cy = g.y * altura + Math.sin((2 * Math.PI * 4 * t) / LOOP_MS + g.fase) * 6;
      for (const p of g.pontos) {
        const ang = p.ang + rot;
        const dist = raio * p.dist * (0.55 + 0.45 * flor);
        ctx.globalAlpha = 0.3 + 0.7 * flor;
        ctx.fillStyle = p.cor;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist, p.tam, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function desenharPetalas(t, escala) {
    const total = Math.ceil(entidades.petalas.length * escala);
    const percurso = altura + 80;
    for (let i = 0; i < total; i++) {
      const p = entidades.petalas[i];
      const y = ((p.seed * percurso + (t / LOOP_MS) * percurso * p.voltas) % percurso) - 40;
      const x = p.x * largura + Math.sin((2 * Math.PI * 6 * t) / LOOP_MS + p.fase) * 20;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(p.fase + (2 * Math.PI * p.giro * t) / LOOP_MS);
      ctx.globalAlpha = 0.65;
      ctx.fillStyle = "#f7c948";
      ctx.beginPath();
      ctx.ellipse(0, 0, p.tam, p.tam * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function desenharSubindo(t, escala) {
    const total = Math.ceil(entidades.subindo.length * escala);
    const percurso = altura + 60;
    for (let i = 0; i < total; i++) {
      const p = entidades.subindo[i];
      const y = altura + 30 - ((p.seed * percurso + (t / LOOP_MS) * percurso * p.voltas) % percurso);
      const x = p.x * largura + Math.sin((2 * Math.PI * 6 * t) / LOOP_MS + p.fase) * 14;
      const pulso = 0.55 + 0.45 * Math.sin((2 * Math.PI * 8 * t) / LOOP_MS + p.fase);
      ctx.globalAlpha = 0.35 + 0.6 * pulso;
      ctx.fillStyle = "#ffd75e";
      if (p.estrela) {
        ctx.font = Math.round(p.tam * 6) + "px ui-monospace, monospace";
        ctx.fillText("✦", x, y);
      } else {
        ctx.beginPath();
        ctx.arc(x, y, p.tam * (0.8 + 0.4 * pulso), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function intensidadeVirada() {
    const agora = Date.now();
    /* primeira hora de 2027: céu em festa; depois volta ao ritmo */
    return agora >= VIRADA_MS && agora < VIRADA_MS + 3600000 ? 1.5 : 1;
  }

  function draw(t) {
    if (!entidades) dimensionar();
    const tempo = ((t % LOOP_MS) + LOOP_MS) % LOOP_MS;
    const modo = MODOS[tela] || MODOS.inicial;
    ctx.clearRect(0, 0, largura, altura);
    ctx.globalCompositeOperation = document.documentElement.dataset.theme === "dark" ? "lighter" : "source-over";
    if (modo.espirais > 0) desenharEspirais(tempo, modo.espirais);
    if (modo.estrelas > 0) desenharEstrelas(tempo, modo.estrelas);
    if (modo.constelacao > 0) desenharConstelacao(tempo);
    if (modo.girassois > 0) desenharGirassois(tempo, modo.girassois);
    if (modo.fogos > 0) desenharFogos(tempo, modo.fogos, intensidadeVirada());
    if (modo.petalas > 0) desenharPetalas(tempo, modo.petalas);
    if (modo.subindo > 0) desenharSubindo(tempo, modo.subindo);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    return tempo;
  }

  /* ---------- som ambiente sintetizado (Web Audio, sem arquivo) ----------
     Um único AudioContext, criado/resumido SÓ após toque/clique/tecla.
     Master baixo (0,12) + compressor + fade-in: nunca assusta.
     Não briga com o som que o app já tem: se o ambiente CC BY
     (#ambAudio), um vídeo/áudio da página, a voz do chat (botão ⏸
     na bolha) ou a barra de gravação/prévia estiverem ativos, o som
     do Ano Novo pausa de verdade (suspende + para o agendador) e
     retoma com fade quando o outro som para. MediaSession intacta. */
  const GANHO_MESTRE = 0.12;
  const TETO_VOZES = 6;
  /* pentatônica maior (Dó Ré Mi Sol Lá) — arpejo original, sem melodia de terceiro */
  const NOTAS_CELESTA = [523.25, 587.33, 659.25, 783.99, 880, 1046.5];

  function somExternoTocando() {
    const midias = document.querySelectorAll("audio, video");
    for (const el of midias) {
      if (!el.paused && !el.ended && !el.muted && el.volume > 0) return true;
    }
    /* voz do chat vive fora do DOM (new Audio() no app.js): a bolha
       mostra ⏸ enquanto toca — é o sinal visível dela */
    const botoesVoz = document.querySelectorAll(".chat-voice-btn");
    for (const btn of botoesVoz) {
      if (btn.textContent && btn.textContent.indexOf("⏸") !== -1) return true;
    }
    /* gravando/prévia de voz: microfone aberto não ganha celesta */
    const barraGravacao = document.getElementById("chatRecordBar");
    if (barraGravacao && !barraGravacao.hidden) return true;
    return false;
  }

  function deveTocarSom() {
    return (
      somLigado &&
      ligado &&
      !destruido &&
      interacaoSom &&
      !document.hidden &&
      !pausadoModal &&
      !somExternoTocando()
    );
  }

  function somPausado() {
    return !deveTocarSom() || !audioCtx || audioCtx.state !== "running";
  }

  function estadoContextoSom() {
    if (!audioCtx) return "nenhum";
    if (audioCtx.state === "running" || audioCtx.state === "closed") return audioCtx.state;
    return "suspended"; /* inclui "interrupted" do iOS */
  }

  function ignorarPromessa(resultado) {
    if (resultado && typeof resultado.catch === "function") resultado.catch(() => null);
  }

  function garantirContexto() {
    if (audioCtx) return true;
    const Construtor = window.AudioContext || window.webkitAudioContext;
    if (!Construtor) return false;
    try {
      audioCtx = new Construtor();
    } catch {
      audioCtx = null;
      return false;
    }
    ganhoMestre = audioCtx.createGain();
    ganhoMestre.gain.value = 0.0001; /* estreia sempre em fade-in */
    if (audioCtx.createDynamicsCompressor) {
      const compressor = audioCtx.createDynamicsCompressor();
      compressor.threshold.value = -24;
      compressor.knee.value = 24;
      compressor.ratio.value = 8;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.25;
      ganhoMestre.connect(compressor);
      compressor.connect(audioCtx.destination);
    } else {
      ganhoMestre.connect(audioCtx.destination);
    }
    if (audioCtx.createBuffer) {
      const taxa = audioCtx.sampleRate || 44100;
      bufferRuido = audioCtx.createBuffer(1, taxa, taxa);
      const dados = bufferRuido.getChannelData(0);
      const rndRuido = mulberry32(777);
      for (let i = 0; i < dados.length; i++) dados[i] = rndRuido() * 2 - 1;
    }
    /* iOS pode derrubar p/ interrupted/suspended: o próximo toque
       (listener armado) tenta resume; aqui só religamos o agendador */
    audioCtx.onstatechange = () => {
      if (audioCtx && audioCtx.state === "running" && deveTocarSom()) iniciarAgendadorSom();
    };
    return true;
  }

  function fadeInSom(segundos) {
    if (!audioCtx || !ganhoMestre) return;
    const agora = audioCtx.currentTime;
    ganhoMestre.gain.cancelScheduledValues(agora);
    ganhoMestre.gain.setValueAtTime(Math.max(ganhoMestre.gain.value, 0.0001), agora);
    ganhoMestre.gain.exponentialRampToValueAtTime(GANHO_MESTRE, agora + segundos);
  }

  function pararAgendadorSom() {
    if (timerSom) {
      clearTimeout(timerSom);
      timerSom = 0;
    }
  }

  function iniciarAgendadorSom() {
    if (timerSom || destruido) return;
    /* primeira nota só depois do fade-in começar: nada de susto */
    timerSom = setTimeout(passoAgendadorSom, 900 + rndSom() * 1400);
  }

  function perfilSonoro() {
    if (tela === "chat" || tela === "configuracoes") {
      return { min: 9000, max: 16000, ganho: 0.4, mult: 1, decaimento: 1.6, arpejo: 1 };
    }
    if (tela === "perfil") {
      /* celesta mais quente: uma oitava abaixo, decaimento longo */
      return { min: 6000, max: 11000, ganho: 0.75, mult: 0.5, decaimento: 2.8, arpejo: 3 };
    }
    if (tela === "login") return { min: 4500, max: 8000, ganho: 1, mult: 1, decaimento: 2.2, arpejo: 3 };
    if (tela === "inicial") return { min: 5000, max: 9000, ganho: 0.95, mult: 1, decaimento: 2.2, arpejo: 3 };
    return { min: 7000, max: 12000, ganho: 0.65, mult: 1, decaimento: 2, arpejo: 2 };
  }

  function passoAgendadorSom() {
    timerSom = 0;
    if (!deveTocarSom() || !audioCtx || audioCtx.state !== "running") return;
    tocarCelesta();
    const perfil = perfilSonoro();
    timerSom = setTimeout(passoAgendadorSom, perfil.min + rndSom() * (perfil.max - perfil.min));
  }

  function sincronizarSom() {
    if (destruido) {
      pararAgendadorSom();
      return;
    }
    if (deveTocarSom()) {
      if (!garantirContexto()) return;
      const retomando = !tocandoSom;
      tocandoSom = true;
      if (audioCtx.state !== "running") {
        try {
          ignorarPromessa(audioCtx.resume());
        } catch {
          /* resume fora de gesto pode falhar: próximo toque tenta */
        }
      }
      if (retomando) fadeInSom(1.6);
      iniciarAgendadorSom();
    } else {
      tocandoSom = false;
      pararAgendadorSom();
      if (audioCtx && audioCtx.state === "running") {
        try {
          ignorarPromessa(audioCtx.suspend());
        } catch {
          /* contexto já fechado/interrompido */
        }
      }
    }
  }

  /* teto de vozes simultâneas: nota/estalo/tique = 1 voz cada */
  function reservarVoz(limite) {
    if (vozesAtivas >= limite) return false;
    vozesAtivas++;
    return true;
  }

  function tocarNota(freq, quando, ganho, decaimento, quente) {
    if (!audioCtx || !ganhoMestre || !reservarVoz(TETO_VOZES)) return;
    const envelope = audioCtx.createGain();
    envelope.gain.setValueAtTime(0.0001, quando);
    envelope.gain.exponentialRampToValueAtTime(Math.max(ganho, 0.0002), quando + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.0001, quando + decaimento);
    envelope.connect(ganhoMestre);
    const parciais = [
      { mult: 1, ganho: 1 },
      { mult: 2, ganho: quente ? 0.18 : 0.32 },
      { mult: 4.02, ganho: quente ? 0.03 : 0.07 },
    ];
    parciais.forEach((parcial, indice) => {
      const osc = audioCtx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = freq * parcial.mult;
      const ganhoParcial = audioCtx.createGain();
      ganhoParcial.gain.value = parcial.ganho;
      osc.connect(ganhoParcial);
      ganhoParcial.connect(envelope);
      osc.onended = () => {
        osc.disconnect();
        ganhoParcial.disconnect();
        if (indice === 0) {
          envelope.disconnect();
          vozesAtivas = Math.max(0, vozesAtivas - 1);
        }
      };
      osc.start(quando);
      osc.stop(quando + decaimento + 0.05);
    });
  }

  function tocarCelesta() {
    if (audioCtx?.state !== "running") return;
    const perfil = perfilSonoro();
    const base = Math.floor(rndSom() * NOTAS_CELESTA.length);
    let quantidade = 1;
    if (perfil.arpejo > 1 && rndSom() >= 0.45) {
      quantidade = 2 + Math.floor(rndSom() * (perfil.arpejo - 1));
    }
    for (let i = 0; i < quantidade; i++) {
      const indice = Math.min(NOTAS_CELESTA.length - 1, base + i);
      const quando = audioCtx.currentTime + 0.02 + i * (0.16 + rndSom() * 0.14);
      const ganho = (0.22 * perfil.ganho) / (1 + i * 0.35);
      tocarNota(NOTAS_CELESTA[indice] * perfil.mult, quando, ganho, perfil.decaimento, perfil.mult < 1);
    }
  }

  function tocarEstalo(escala) {
    if (audioCtx?.state !== "running" || !bufferRuido || !reservarVoz(TETO_VOZES)) return;
    const agora = audioCtx.currentTime;
    const forca = Math.min(1, escala);
    /* ruído filtrado curto e baixo + baque grave discreto */
    const fonte = audioCtx.createBufferSource();
    fonte.buffer = bufferRuido;
    fonte.playbackRate.value = 0.8 + rndSom() * 0.4;
    const filtro = audioCtx.createBiquadFilter();
    filtro.type = "bandpass";
    filtro.frequency.value = 500 + rndSom() * 500;
    filtro.Q.value = 0.7;
    const ganhoRuido = audioCtx.createGain();
    ganhoRuido.gain.setValueAtTime(0.0001, agora);
    ganhoRuido.gain.exponentialRampToValueAtTime(0.26 * forca, agora + 0.012);
    ganhoRuido.gain.exponentialRampToValueAtTime(0.0001, agora + 0.32);
    fonte.connect(filtro);
    filtro.connect(ganhoRuido);
    ganhoRuido.connect(ganhoMestre);
    fonte.onended = () => {
      fonte.disconnect();
      filtro.disconnect();
      ganhoRuido.disconnect();
      vozesAtivas = Math.max(0, vozesAtivas - 1);
    };
    fonte.start(agora, rndSom() * 0.5, 0.4);
    const baque = audioCtx.createOscillator();
    baque.type = "sine";
    baque.frequency.setValueAtTime(110, agora);
    baque.frequency.exponentialRampToValueAtTime(55, agora + 0.16);
    const ganhoBaque = audioCtx.createGain();
    ganhoBaque.gain.setValueAtTime(0.0001, agora);
    ganhoBaque.gain.exponentialRampToValueAtTime(0.1 * forca, agora + 0.01);
    ganhoBaque.gain.exponentialRampToValueAtTime(0.0001, agora + 0.18);
    baque.connect(ganhoBaque);
    ganhoBaque.connect(ganhoMestre);
    baque.onended = () => {
      baque.disconnect();
      ganhoBaque.disconnect();
    };
    baque.start(agora);
    baque.stop(agora + 0.22);
  }

  /* estalo na virada subida→explosão dos fogos do canvas (só no
     quadro ao vivo; draw(t) de teste continua puro e silencioso) */
  function verificarEstalos(t) {
    const modo = MODOS[tela] || MODOS.inicial;
    if (!entidades || modo.fogos <= 0) return;
    const total = Math.min(entidades.fogos.length, Math.ceil(entidades.fogos.length * modo.fogos * intensidadeVirada()));
    let explodiu = false;
    for (let i = 0; i < total; i++) {
      const f = entidades.fogos[i];
      const local = (t + f.fase) % f.periodo;
      const subida = f.periodo * 0.32;
      const anterior = fasesFogos[i];
      fasesFogos[i] = local;
      if (anterior !== undefined && anterior < subida && local >= subida && local - anterior < 600) {
        explodiu = true;
      }
    }
    if (!explodiu || !deveTocarSom() || !audioCtx || audioCtx.state !== "running") return;
    const agoraMs = performance.now();
    const throttle = tela === "login" || tela === "inicial" ? 1400 : 2600;
    if (agoraMs - ultimoEstaloMs < throttle) return;
    ultimoEstaloMs = agoraMs;
    tocarEstalo(modo.fogos);
  }

  function tocarTique(segundos) {
    if (audioCtx?.state !== "running") return;
    const suave = segundos > 10;
    const freq = segundos <= 3 ? 1760 : suave ? 1318.51 : 1567.98;
    tocarNota(freq, audioCtx.currentTime + 0.01, suave ? 0.045 : 0.11, suave ? 0.07 : 0.12, false);
  }

  function verificarTiqueContagem(agora) {
    if (!deveTocarSom() || !audioCtx || audioCtx.state !== "running") return;
    const falta = VIRADA_MS - agora;
    if (falta <= 0) {
      if (ultimoTiqueSeg === 1) {
        /* virada: arpejo curto e suave, uma vez só */
        ultimoTiqueSeg = 0;
        [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
          tocarNota(freq, audioCtx.currentTime + 0.02 + i * 0.18, 0.18, 2.4, false);
        });
      }
      return;
    }
    const segundos = Math.ceil(falta / 1000);
    if (segundos > 60) {
      ultimoTiqueSeg = 0;
      return;
    }
    if (segundos === ultimoTiqueSeg) return;
    ultimoTiqueSeg = segundos;
    tocarTique(segundos);
  }

  /* ---------- contagem regressiva ---------- */
  function textoContagem(agora) {
    if (agora >= FIM_SAUDACAO_MS) return "";
    if (agora >= VIRADA_MS) return "2027 chegou 🎆";
    const falta = VIRADA_MS - agora;
    const segundos = Math.ceil(falta / 1000);
    if (segundos <= 10) return "Faltam " + segundos + "s 🎆";
    const dias = Math.floor(falta / 86400000);
    const horas = Math.floor((falta % 86400000) / 3600000);
    const minutos = Math.floor((falta % 3600000) / 60000);
    if (dias > 0) return "Faltam " + dias + "d " + horas + "h " + minutos + "m";
    if (horas > 0) return "Faltam " + horas + "h " + minutos + "m";
    return "Faltam " + minutos + "m " + (segundos % 60) + "s";
  }

  function atualizarContagem() {
    const agora = Date.now();
    temporada = agora >= FIM_SAUDACAO_MS ? "encerrada" : agora >= VIRADA_MS ? "depois" : "antes";
    const texto = textoContagem(agora);
    if (texto !== contagemTexto) {
      contagemTexto = texto;
      saudacaoContagem.textContent = texto;
      /* pulso a cada troca (minuto a minuto; segundo a segundo no fim) */
      saudacao.classList.remove("ano-novo-pulso");
      void saudacao.offsetWidth;
      saudacao.classList.add("ano-novo-pulso");
    }
    verificarTiqueContagem(agora);
    if (temporada === "encerrada" && saudacao.parentNode) saudacao.remove();
  }

  /* ---------- detecção da tela ativa ---------- */
  function visivel(id) {
    const el = document.getElementById(id);
    return !!el && !el.hidden;
  }

  function detectarTela() {
    if (document.body.classList.contains("locked")) return { nome: "login", pausar: false };
    if (visivel("lightbox") || visivel("chatPhotoViewer")) return { nome: "foto", pausar: true };
    if (visivel("storyViewer")) return { nome: "stories", pausar: true };
    const buque = document.querySelector(".buque-overlay");
    if (buque && !buque.hidden) return { nome: "animacoes", pausar: true };
    if (visivel("chatPanel")) return { nome: "chat", pausar: false };
    if (visivel("cfgPanel")) return { nome: "configuracoes", pausar: false };
    if (visivel("notifPanel")) return { nome: "notificacoes", pausar: false };
    if (visivel("publishSheet")) return { nome: "publicar", pausar: false };
    const folhas = ["postMenuSheet", "cropSheet", "mapSheet", "profileSheet", "backupSheet"];
    for (const id of folhas) {
      if (visivel(id)) return { nome: "folha", pausar: true };
    }
    const perfil = document.getElementById("profileView");
    const tabPerfil = document.getElementById("tabProfile");
    if ((perfil && !perfil.hidden) || (tabPerfil && tabPerfil.classList.contains("active"))) {
      return { nome: "perfil", pausar: false };
    }
    const tabBusca = document.getElementById("tabSearch");
    if (tabBusca && tabBusca.classList.contains("active")) return { nome: "busca", pausar: false };
    return { nome: "inicial", pausar: false };
  }

  const PAINEIS = { chat: "chatPanel", configuracoes: "cfgPanel", notificacoes: "notifPanel" };

  function posicionarCanvas() {
    if (!ligado) return;
    const painelId = PAINEIS[tela];
    const painel = painelId ? document.getElementById(painelId) : null;
    if (painel) {
      if (canvas.parentNode !== painel) painel.insertBefore(canvas, painel.firstChild);
    } else if (canvas.parentNode !== document.body) {
      document.body.appendChild(canvas);
    }
  }

  /* ---------- motor (~30fps, pausa real sem rAF) ---------- */
  function quadro(agora) {
    if (!rodando) return;
    rafId = requestAnimationFrame(quadro);
    if (agora - ultimoQuadro < (toque() ? 48 : QUADRO_MS)) return;
    ultimoQuadro = agora;
    draw(agora - inicio);
    verificarEstalos(agora - inicio);
  }

  function deveRodar() {
    return ativo() && !destruido && !document.hidden && !pausadoModal && !reduzido;
  }

  function sincronizarMotor() {
    if (deveRodar()) {
      if (!rodando) {
        posicionarCanvas();
        dimensionar();
        inicio = performance.now() - tPausado;
        rodando = true;
        rafId = requestAnimationFrame(quadro);
      }
    } else {
      if (rodando) {
        tPausado = (performance.now() - inicio) % LOOP_MS;
        rodando = false;
        if (rafId) cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (ativo() && reduzido && !document.hidden) {
        /* reduced-motion: um quadro bonito parado por tela */
        posicionarCanvas();
        dimensionar();
        draw(9000);
      }
    }
  }

  function aplicarTela() {
    const detectada = detectarTela();
    const mudou = detectada.nome !== tela || detectada.pausar !== pausadoModal;
    tela = detectada.nome;
    pausadoModal = detectada.pausar;
    document.documentElement.dataset.anoNovoTela = tela;
    if (mudou) {
      posicionarCanvas();
      if (ativo() && !document.hidden) dimensionar();
      if (rodando) draw(performance.now() - inicio);
    }
    sincronizarMotor();
    sincronizarSom(); /* modal/lightbox/story pausa o som também */
  }

  /* ---------- interruptores em Configurações > Tema ---------- */
  function criarInterruptor(id, rotuloTexto, ativo, aoClicar) {
    const btn = document.createElement("button");
    btn.id = id;
    btn.type = "button";
    btn.className = "cfg-toggle ano-novo-toggle";
    btn.setAttribute("aria-pressed", ativo ? "true" : "false");
    const rotulo = document.createElement("span");
    rotulo.textContent = rotuloTexto;
    const valor = document.createElement("span");
    valor.className = "ano-novo-toggle-valor";
    valor.textContent = ativo ? "Ligado" : "Desligado";
    btn.appendChild(rotulo);
    btn.appendChild(valor);
    btn.addEventListener("click", aoClicar);
    return btn;
  }

  function injetarInterruptor() {
    const caixa = document.getElementById("cfgAppearance");
    if (!caixa) return;
    let btnTema = document.getElementById("prefAnoNovo");
    if (!btnTema) {
      btnTema = criarInterruptor("prefAnoNovo", "Ano Novo 🎆", ligado, () => definir(!ligado));
      caixa.appendChild(btnTema);
    }
    if (!document.getElementById("prefSomAnoNovo")) {
      const btnSom = criarInterruptor("prefSomAnoNovo", "Som do Ano Novo 🔊", somLigado, () => definirSom(!somLigado));
      /* logo após o interruptor do tema */
      caixa.insertBefore(btnSom, btnTema.nextSibling);
    }
  }

  function sincronizarUmInterruptor(id, ativo) {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.setAttribute("aria-pressed", ativo ? "true" : "false");
    const valor = btn.querySelector(".ano-novo-toggle-valor");
    if (valor) valor.textContent = ativo ? "Ligado" : "Desligado";
  }

  function sincronizarInterruptor() {
    sincronizarUmInterruptor("prefAnoNovo", ligado);
    sincronizarUmInterruptor("prefSomAnoNovo", somLigado);
  }

  function definirSom(on) {
    somLigado = !!on;
    somExplicito = true; /* escolha manual vence o padrão reduced-motion */
    salvarPreferenciaSom();
    document.documentElement.dataset.anoNovoSom = somLigado ? "on" : "off";
    sincronizarInterruptor();
    sincronizarSom();
  }

  function definir(on) {
    ligado = !!on;
    salvarPreferencia();
    document.documentElement.dataset.anoNovo = ligado ? "on" : "off";
    sincronizarInterruptor();
    if (ligado) {
      posicionarCanvas();
      atualizarContagem();
      if (temporada !== "encerrada" && !saudacao.parentNode) {
        document.body.appendChild(saudacao);
      }
      if (!timerContagem) timerContagem = setInterval(atualizarContagem, 1000);
      aplicarTela();
    } else {
      canvas.remove();
      saudacao.remove();
      if (timerContagem) {
        clearInterval(timerContagem);
        timerContagem = 0;
      }
      sincronizarMotor();
    }
    sincronizarSom(); /* tema desligado = silêncio; religado retoma */
  }

  /* ---------- ciclo de vida ---------- */
  /* #ambAudio pode ser recriado pelo app: listeners seguem o elemento */
  function garantirListenersAmbiente() {
    const amb = document.getElementById("ambAudio");
    if (amb === ambAudioRef) return;
    if (ambAudioRef) {
      ambAudioRef.removeEventListener("play", sincronizarSom);
      ambAudioRef.removeEventListener("pause", sincronizarSom);
      ambAudioRef.removeEventListener("ended", sincronizarSom);
    }
    ambAudioRef = amb;
    if (ambAudioRef) {
      ambAudioRef.addEventListener("play", sincronizarSom);
      ambAudioRef.addEventListener("pause", sincronizarSom);
      ambAudioRef.addEventListener("ended", sincronizarSom);
    }
  }

  let verificacaoAgendada = false;
  function agendarVerificacao() {
    if (verificacaoAgendada || destruido) return;
    verificacaoAgendada = true;
    queueMicrotask(() => {
      verificacaoAgendada = false;
      injetarInterruptor();
      garantirListenersAmbiente();
      aplicarTela(); /* inclui sincronizarSom: voz ⏸/gravação via DOM */
    });
  }

  const observador = new MutationObserver(agendarVerificacao);
  observador.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["hidden", "class"],
  });

  let timerResize = 0;
  function aoRedimensionar() {
    clearTimeout(timerResize);
    timerResize = setTimeout(() => {
      if (!ligado) return;
      dimensionar();
      if (reduzido && !document.hidden) draw(9000);
      else if (rodando) draw(performance.now() - inicio);
    }, 220);
  }
  window.addEventListener("resize", aoRedimensionar, { passive: true });

  function aoMudarVisibilidade() {
    if (!document.hidden) atualizarContagem();
    sincronizarMotor();
    sincronizarSom(); /* oculta suspende; volta retoma se ligado */
  }
  document.addEventListener("visibilitychange", aoMudarVisibilidade);

  function aoMudarStorage(ev) {
    if (ev.key === CHAVE) definir(lerPreferencia());
    if (ev.key === CHAVE_SOM) {
      somLigado = lerPreferenciaSom();
      document.documentElement.dataset.anoNovoSom = somLigado ? "on" : "off";
      sincronizarInterruptor();
      sincronizarSom();
    }
  }
  window.addEventListener("storage", aoMudarStorage);

  /* contexto só nasce/resume após gesto; listener fica armado p/
     iOS interrupted/suspended voltar no próximo toque (custo zero
     se já estiver running: sincronizarSom é idempotente) */
  function aoInteragir() {
    if (destruido) return;
    interacaoSom = true;
    sincronizarSom();
  }
  window.addEventListener("pointerdown", aoInteragir, { passive: true });
  window.addEventListener("keydown", aoInteragir, { passive: true });
  window.addEventListener("click", aoInteragir, { passive: true });

  /* qualquer mídia da página (vídeo/áudio) tocando pausa o Ano Novo;
     captura pega eventos que não borbulham */
  function aoMudarMidia() {
    sincronizarSom();
  }
  document.addEventListener("play", aoMudarMidia, true);
  document.addEventListener("pause", aoMudarMidia, true);
  document.addEventListener("ended", aoMudarMidia, true);

  function aoMudarReduzido() {
    reduzido = !!mqReduzido.matches;
    if (!somExplicito) {
      somLigado = !reduzido;
      document.documentElement.dataset.anoNovoSom = somLigado ? "on" : "off";
      sincronizarInterruptor();
    }
    sincronizarMotor();
    sincronizarSom();
  }
  if (mqReduzido?.addEventListener) {
    mqReduzido.addEventListener("change", aoMudarReduzido);
  }

  document.documentElement.dataset.anoNovo = ligado ? "on" : "off";
  document.documentElement.dataset.anoNovoSom = somLigado ? "on" : "off";
  injetarInterruptor();
  garantirListenersAmbiente();
  if (ligado) {
    posicionarCanvas();
    atualizarContagem();
    if (temporada !== "encerrada") document.body.appendChild(saudacao);
    timerContagem = setInterval(atualizarContagem, 1000);
  }
  aplicarTela();

  window.GaleriaAnoNovo = {
    ligado: () => ligado,
    definir,
    somLigado: () => somLigado,
    definirSom,
    /* seek determinístico p/ testes: mesmo t = mesmo quadro */
    desenhar: (t) => {
      if (!canvas.parentNode) posicionarCanvas();
      dimensionar();
      return draw(typeof t === "number" ? t : 0);
    },
    estado: () => ({
      ligado,
      reduzido,
      tela,
      rodando,
      pausado: pausadoModal || document.hidden,
      canvasPresente: !!canvas.parentNode,
      saudacaoPresente: !!saudacao.parentNode,
      contagem: contagemTexto,
      temporada,
      loopMs: LOOP_MS,
      particulas: entidades
        ? entidades.estrelas.length +
          entidades.subindo.length +
          entidades.petalas.length +
          entidades.fogos.reduce((soma, f) => soma + f.particulas.length, 0)
        : 0,
      som: {
        ligado: somLigado,
        contexto: estadoContextoSom(),
        pausado: somPausado(),
        interacao: interacaoSom,
      },
    }),
    destruir() {
      destruido = true;
      ligado = false;
      tocandoSom = false;
      pararAgendadorSom();
      sincronizarMotor();
      if (timerContagem) clearInterval(timerContagem);
      clearTimeout(timerResize);
      observador.disconnect();
      window.removeEventListener("resize", aoRedimensionar);
      window.removeEventListener("storage", aoMudarStorage);
      window.removeEventListener("pointerdown", aoInteragir);
      window.removeEventListener("keydown", aoInteragir);
      window.removeEventListener("click", aoInteragir);
      document.removeEventListener("visibilitychange", aoMudarVisibilidade);
      document.removeEventListener("play", aoMudarMidia, true);
      document.removeEventListener("pause", aoMudarMidia, true);
      document.removeEventListener("ended", aoMudarMidia, true);
      if (mqReduzido?.removeEventListener) {
        mqReduzido.removeEventListener("change", aoMudarReduzido);
      }
      if (ambAudioRef) {
        ambAudioRef.removeEventListener("play", sincronizarSom);
        ambAudioRef.removeEventListener("pause", sincronizarSom);
        ambAudioRef.removeEventListener("ended", sincronizarSom);
        ambAudioRef = null;
      }
      if (ganhoMestre) {
        try {
          ganhoMestre.disconnect();
        } catch {
          /* já desconectado */
        }
      }
      if (audioCtx && audioCtx.state !== "closed") {
        try {
          ignorarPromessa(audioCtx.close());
        } catch {
          /* contexto já fechado */
        }
      }
      canvas.remove();
      saudacao.remove();
      const btn = document.getElementById("prefAnoNovo");
      if (btn) btn.remove();
      const btnSom = document.getElementById("prefSomAnoNovo");
      if (btnSom) btnSom.remove();
      delete window.GaleriaAnoNovo;
    },
  };
})();
