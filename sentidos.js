/*
 * sentidos.js — Galeria Lenara v95, Frente 4 (sentidos).
 * Três sentidos novos, módulo autônomo (IIFE, vanilla, custo
 * zero, sem rede/CDN, zero HTML via string, sem inline style — CSP
 * forte), no mesmo espírito de ano-novo.js/buque.js:
 *
 * 1. Poesia do dia em voz alta: botão "🔊 Ouvir a poesia"
 *    injetado no #poesiaCard quando ele tem texto (o cartão é
 *    recriado pelo app.js a cada render — MutationObserver
 *    recoloca o botão). SpeechSynthesis pt-BR (voz pt-BR se
 *    houver, rate 0.95), botão vira "⏹ Parar". Para ao sair
 *    da tela (cartão some/esconde/sai da viewport), ao fechar
 *    (pagehide) e com a aba oculta. Sem suporte, sem botão.
 *    Lê SÓ o texto visível do cartão do dia (título, texto,
 *    acróstico e assinatura) — nunca o arquivo de poesias
 *    anteriores nem qualquer outro texto da página.
 *
 * 2. Balançar o celular = chuva de confete dourado/girassol
 *    (DeviceMotionEvent, limiar + cooldown de 2,5s, canvas-
 *    confetti vendorizado window.confetti em canvas próprio,
 *    useWorker:false). Interruptor "Balançar = confete 🎉"
 *    em Configurações > Tema (#cfgAppearance); no iOS o
 *    requestPermission só é pedido no gesto de ligar.
 *    Preferência localStorage["galeria-confete"]="on"|"off"
 *    (ausente = ligado, salvo reduced-motion ou iOS ainda sem
 *    permissão — aí nasce desligado esperando a ligação
 *    manual). Reduced-motion desliga o padrão; a ligação
 *    manual explícita vence (inclusive no confetti: nesse
 *    caso disableForReducedMotion vai false, senão a lib
 *    bloquearia o que a pessoa acabou de pedir).
 *
 * 3. Wake Lock na virada: faltando ≤10min para 01/01 00:00
 *    America/Cuiaba (UTC-4 permanente) e durante 00:00–00:10,
 *    navigator.wakeLock.request("screen") com a aba visível,
 *    re-pede ao voltar visível e libera depois da janela.
 *    Sem suporte = silêncio. Sentinel próprio: não briga com
 *    o wakeLock que o app.js usa na conversão de vídeo.
 *
 * API: window.GaleriaSentidos = { estado, confete, pararVoz,
 * destruir }. Gancho de teste (só leitura): se
 * window.__GaleriaSentidosAgoraMs for número/função, ele é o
 * "agora" do wake lock — produção nunca define isso.
 */
(function () {
  if (window.GaleriaSentidos || window.__galeriaFramed) return;

  const CHAVE_CONFETE = "galeria-confete";
  const COOLDOWN_MS = 2500;
  const LIMIAR_BALANCO = 18; /* m/s² de aceleração (sem gravidade) */
  const LIMIAR_DELTA = 15; /* variação do vetor com gravidade */
  const JANELA_VIRADA_MS = 10 * 60 * 1000;
  const mqReduzido = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

  let destruido = false;
  let reduzido = !!(mqReduzido && mqReduzido.matches);

  /* ---------- 1. voz da poesia ---------- */
  const vozSuportada =
    "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance === "function";
  let falando = false;
  let geracaoVoz = 0; /* invalida onend de falas canceladas */
  let btnVoz = null;
  let cartaoObservado = null;
  let observadorViewport = null;

  /* ---------- 2. balanço = confete ---------- */
  const movimentoSuportado = "DeviceMotionEvent" in window;
  const precisaPermissao =
    movimentoSuportado && typeof window.DeviceMotionEvent.requestPermission === "function";
  let permissaoMovimento = precisaPermissao ? "pendente" : "nao-precisa";
  let confeteExplicito = false;
  let confeteLigado = lerPreferenciaConfete();
  let ouvindoMovimento = false;
  let ultimoBalançoMs = 0;
  let ultimoVetor = null;
  let canvasConfete = null;
  let confeteFn = null;
  let confeteComReduzido = null; /* valor de disableForReducedMotion da instância */
  const timersConfete = [];

  /* ---------- 3. wake lock da virada ---------- */
  let sentinel = null;
  let pedindoWakeLock = false;
  let timerWakeLock = 0;

  function lerPreferenciaConfete() {
    try {
      const bruto = localStorage.getItem(CHAVE_CONFETE);
      if (bruto === null || bruto === "") {
        confeteExplicito = false;
        /* padrão ligado; reduced-motion ou iOS sem permissão
           ainda: desligado até a ligação manual no interruptor */
        return !reduzido && !precisaPermissao;
      }
      confeteExplicito = true;
      const v = String(bruto).trim().toLowerCase();
      return !(v === "off" || v === "false" || v === "0");
    } catch {
      confeteExplicito = false;
      return !reduzido && !precisaPermissao;
    }
  }

  function salvarPreferenciaConfete() {
    try {
      localStorage.setItem(CHAVE_CONFETE, confeteLigado ? "on" : "off");
    } catch {
      /* storage indisponível: vale só na sessão */
    }
  }

  /* ================= voz ================= */

  function textoDoCartao(cartao) {
    /* Só o cartão do dia: título, texto, acróstico, assinatura.
       O arquivo (.poesia-arquivo, poesias anteriores) nunca entra. */
    const partes = [];
    const titulo = cartao.querySelector("h2");
    const texto = cartao.querySelector(".poesia-texto");
    const acrostico = cartao.querySelector(".poesia-acrostico");
    const assinatura = cartao.querySelector(".poesia-assinatura");
    if (titulo || texto) {
      [titulo, texto, acrostico, assinatura].forEach((el) => {
        if (!el) return;
        const t = (el.innerText || el.textContent || "").trim();
        if (t) partes.push(t);
      });
      return partes.join(". ").replace(/\s+/g, " ").trim();
    }
    /* cartão sem a estrutura conhecida: texto visível dele,
       fora botão e arquivo */
    const clone = cartao.cloneNode(true);
    clone.querySelectorAll(".sentidos-voz-btn, .poesia-arquivo").forEach((el) => { el.remove(); });
    return (clone.innerText || clone.textContent || "").replace(/\s+/g, " ").trim();
  }

  function cartaoComTexto() {
    const cartao = document.getElementById("poesiaCard");
    if (!cartao || cartao.hidden) return null;
    return textoDoCartao(cartao) ? cartao : null;
  }

  function sincronizarBotaoVoz() {
    if (!btnVoz) return;
    /* escrita só quando muda: reescrever igual dispararia o
       MutationObserver em loop de microtask */
    const rotulo = falando ? "⏹ Parar" : "🔊 Ouvir a poesia";
    if (btnVoz.textContent !== rotulo) btnVoz.textContent = rotulo;
    const pressionado = falando ? "true" : "false";
    if (btnVoz.getAttribute("aria-pressed") !== pressionado) {
      btnVoz.setAttribute("aria-pressed", pressionado);
    }
    const descricao = falando ? "Parar de ouvir a poesia" : "Ouvir a poesia do dia em voz alta";
    if (btnVoz.getAttribute("aria-label") !== descricao) btnVoz.setAttribute("aria-label", descricao);
    btnVoz.classList.toggle("sentidos-falando", falando);
  }

  function pararVoz() {
    geracaoVoz += 1;
    if (falando && vozSuportada) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* síntese indisponível no meio: só reseta o estado */
      }
    }
    falando = false;
    sincronizarBotaoVoz();
  }

  function escolherVoz() {
    try {
      const vozes = window.speechSynthesis.getVoices() || [];
      const normalizar = (v) => String(v.lang || "").replace("_", "-").toLowerCase();
      return (
        vozes.find((v) => normalizar(v) === "pt-br") ||
        vozes.find((v) => normalizar(v).indexOf("pt") === 0) ||
        null
      );
    } catch {
      return null;
    }
  }

  /* Frases curtas em fila: utterance longa trava/pausa em
     alguns navegadores; pedaços de ~180 caracteres não. */
  function pedacos(texto) {
    const frases = texto.match(/[^.!?…\n]+[.!?…]?/g) || [texto];
    const lista = [];
    let atual = "";
    frases.forEach((frase) => {
      const f = frase.trim();
      if (!f) return;
      if (atual && (atual + " " + f).length > 180) {
        lista.push(atual);
        atual = f;
      } else {
        atual = atual ? atual + " " + f : f;
      }
    });
    if (atual) lista.push(atual);
    return lista.length ? lista : [texto];
  }

  function falarPoesia() {
    if (!vozSuportada || destruido) return;
    if (falando) {
      pararVoz();
      return;
    }
    const cartao = cartaoComTexto();
    if (!cartao) return;
    const texto = textoDoCartao(cartao);
    if (!texto) return;
    try {
      window.speechSynthesis.cancel(); /* limpa fila alheia antiga */
    } catch {
      /* segue: speak abaixo decide */
    }
    const geracao = ++geracaoVoz;
    const voz = escolherVoz();
    const lista = pedacos(texto);
    falando = true;
    sincronizarBotaoVoz();
    lista.forEach((pedaco, indice) => {
      const fala = new window.SpeechSynthesisUtterance(pedaco);
      fala.lang = "pt-BR";
      fala.rate = 0.95;
      fala.pitch = 1;
      if (voz) fala.voice = voz;
      const aoTerminar = () => {
        if (geracao !== geracaoVoz) return; /* cancelada/trocada */
        if (indice === lista.length - 1) {
          falando = false;
          sincronizarBotaoVoz();
        }
      };
      fala.onend = aoTerminar;
      fala.onerror = aoTerminar;
      window.speechSynthesis.speak(fala);
    });
  }

  function garantirBotaoVoz() {
    if (!vozSuportada) return;
    const cartao = cartaoComTexto();
    if (!cartao) {
      /* saiu da tela / fechou / esvaziou: para de falar */
      if (falando) pararVoz();
      if (btnVoz && btnVoz.parentNode) btnVoz.remove();
      return;
    }
    if (btnVoz && btnVoz.parentNode === cartao) return;
    if (!btnVoz) {
      btnVoz = document.createElement("button");
      btnVoz.id = "poesiaOuvirBtn";
      btnVoz.type = "button";
      btnVoz.className = "sentidos-voz-btn";
      btnVoz.addEventListener("click", falarPoesia);
    }
    sincronizarBotaoVoz();
    /* antes do arquivo de anteriores, senão no fim do cartão */
    const arquivo = cartao.querySelector(".poesia-arquivo");
    if (arquivo) cartao.insertBefore(btnVoz, arquivo);
    else cartao.appendChild(btnVoz);
    observarViewport(cartao);
  }

  function observarViewport(cartao) {
    if (cartaoObservado === cartao) return;
    cartaoObservado = cartao;
    if (observadorViewport) observadorViewport.disconnect();
    if (typeof window.IntersectionObserver !== "function") return;
    observadorViewport = new window.IntersectionObserver(
      (entradas) => {
        entradas.forEach((entrada) => {
          /* rolou para fora da tela falando: para */
          if (!entrada.isIntersecting && falando) pararVoz();
        });
      },
      { threshold: 0 }
    );
    observadorViewport.observe(cartao);
  }

  /* ================= confete ================= */

  function obterConfete() {
    if (!window.confetti || typeof window.confetti.create !== "function") return null;
    /* reduced-motion bloqueia, salvo ligação manual explícita */
    const bloquearReduzido = reduzido && !(confeteExplicito && confeteLigado);
    if (confeteFn && confeteComReduzido === bloquearReduzido) return confeteFn;
    if (!canvasConfete) {
      canvasConfete = document.createElement("canvas");
      canvasConfete.className = "sentidos-confete-canvas";
      canvasConfete.setAttribute("aria-hidden", "true");
    }
    if (!canvasConfete.parentNode) document.body.appendChild(canvasConfete);
    try {
      confeteFn = window.confetti.create(canvasConfete, {
        resize: true,
        useWorker: false,
        disableForReducedMotion: bloquearReduzido,
      });
      confeteComReduzido = bloquearReduzido;
    } catch {
      confeteFn = null;
      confeteComReduzido = null;
    }
    return confeteFn;
  }

  function confete() {
    if (destruido || document.hidden) return false;
    if (reduzido && !(confeteExplicito && confeteLigado)) return false;
    const disparar = obterConfete();
    if (!disparar) return false;
    let formas = ["circle", "square"];
    if (typeof window.confetti.shapeFromPath === "function") {
      try {
        const petala = window.confetti.shapeFromPath({
          path: "M0,-10 C7,-6 9,3 0,12 C-9,3 -7,-6 0,-10 Z",
        });
        formas = [petala, "circle"];
      } catch {
        /* fica nas formas básicas */
      }
    }
    const cores = ["#f5b921", "#ffd75e", "#ffcf3f", "#fff3c4", "#7a4a12", "#4d7c0f"];
    /* chuva dourada de girassol: três bocas no topo, caindo */
    const bocas = [0.18, 0.5, 0.82];
    bocas.forEach((x, indice) => {
      const timer = setTimeout(() => {
        disparar({
          particleCount: indice === 1 ? 70 : 45,
          angle: 90,
          spread: 75,
          startVelocity: 32,
          gravity: 0.75,
          drift: indice === 0 ? 0.6 : indice === 2 ? -0.6 : 0,
          scalar: 1,
          ticks: 220,
          colors: cores,
          shapes: formas,
          origin: { x: x, y: -0.05 },
        });
      }, indice * 170);
      timersConfete.push(timer);
    });
    return true;
  }

  function aoMover(evento) {
    if (!confeteLigado || destruido || document.hidden) return;
    const agora = Date.now();
    if (agora - ultimoBalançoMs < COOLDOWN_MS) return;
    let forca = 0;
    const acc = evento.acceleration;
    if (acc && (acc.x !== null || acc.y !== null || acc.z !== null)) {
      forca = Math.sqrt((acc.x || 0) ** 2 + (acc.y || 0) ** 2 + (acc.z || 0) ** 2);
      if (forca < LIMIAR_BALANCO) return;
    } else {
      const comGravidade = evento.accelerationIncludingGravity;
      if (!comGravidade) return;
      const vetor = { x: comGravidade.x || 0, y: comGravidade.y || 0, z: comGravidade.z || 0 };
      if (ultimoVetor) {
        forca = Math.sqrt(
          (vetor.x - ultimoVetor.x) ** 2 + (vetor.y - ultimoVetor.y) ** 2 + (vetor.z - ultimoVetor.z) ** 2
        );
      }
      ultimoVetor = vetor;
      if (forca < LIMIAR_DELTA) return;
    }
    ultimoBalançoMs = agora;
    confete();
  }

  function sincronizarMovimento() {
    const deveOuvir =
      confeteLigado && movimentoSuportado && (!precisaPermissao || permissaoMovimento === "concedida");
    if (deveOuvir && !ouvindoMovimento) {
      window.addEventListener("devicemotion", aoMover);
      ouvindoMovimento = true;
    } else if (!deveOuvir && ouvindoMovimento) {
      window.removeEventListener("devicemotion", aoMover);
      ouvindoMovimento = false;
      ultimoVetor = null;
    }
  }

  function sincronizarInterruptor() {
    const btn = document.getElementById("prefConfeteBalanco");
    if (!btn) return;
    const pressionado = confeteLigado ? "true" : "false";
    if (btn.getAttribute("aria-pressed") !== pressionado) btn.setAttribute("aria-pressed", pressionado);
    const valor = btn.querySelector(".sentidos-toggle-valor");
    const textoValor = confeteLigado ? "Ligado" : "Desligado";
    if (valor && valor.textContent !== textoValor) valor.textContent = textoValor;
  }

  function definirConfete(ligar) {
    confeteLigado = !!ligar;
    confeteExplicito = true; /* escolha manual vence reduced-motion */
    salvarPreferenciaConfete();
    sincronizarInterruptor();
    sincronizarMovimento();
  }

  function aoClicarInterruptor() {
    if (confeteLigado && precisaPermissao && permissaoMovimento !== "concedida") {
      /* já estava ligado salvo, mas o iOS ainda não autorizou
         nesta sessão: o toque pede a permissão em vez de desligar */
      pedirPermissaoMovimento();
      return;
    }
    if (!confeteLigado && precisaPermissao && permissaoMovimento !== "concedida") {
      pedirPermissaoMovimento(); /* só liga se o iOS conceder */
      return;
    }
    definirConfete(!confeteLigado);
  }

  function pedirPermissaoMovimento() {
    /* chamado SÓ de dentro do gesto (clique no interruptor) */
    let pedido;
    try {
      pedido = window.DeviceMotionEvent.requestPermission();
    } catch {
      permissaoMovimento = "negada";
      definirConfete(false);
      return;
    }
    Promise.resolve(pedido)
      .then((resposta) => {
        if (resposta === "granted") {
          permissaoMovimento = "concedida";
          definirConfete(true);
        } else {
          permissaoMovimento = "negada";
          definirConfete(false);
        }
      })
      .catch(() => {
        permissaoMovimento = "negada";
        definirConfete(false);
      });
  }

  function garantirInterruptor() {
    const caixa = document.getElementById("cfgAppearance");
    if (!caixa || document.getElementById("prefConfeteBalanco")) {
      sincronizarInterruptor();
      return;
    }
    const btn = document.createElement("button");
    btn.id = "prefConfeteBalanco";
    btn.type = "button";
    btn.className = "cfg-toggle sentidos-toggle";
    btn.setAttribute("aria-pressed", confeteLigado ? "true" : "false");
    const rotulo = document.createElement("span");
    rotulo.textContent = "Balançar = confete 🎉";
    const valor = document.createElement("span");
    valor.className = "sentidos-toggle-valor";
    valor.textContent = confeteLigado ? "Ligado" : "Desligado";
    btn.appendChild(rotulo);
    btn.appendChild(valor);
    btn.addEventListener("click", aoClicarInterruptor);
    caixa.appendChild(btn);
  }

  /* ================= wake lock da virada ================= */

  function agoraMs() {
    const gancho = window.__GaleriaSentidosAgoraMs;
    if (typeof gancho === "function") return gancho();
    if (typeof gancho === "number" && Number.isFinite(gancho)) return gancho;
    return Date.now();
  }

  /* 01/01 00:00 America/Cuiaba = 01/01 04:00 UTC (UTC-4 fixo).
     Devolve a virada cuja janela [−10min, +10min] contém o
     agora, ou a próxima virada futura. */
  function viradaRelevante(agora) {
    const ano = new Date(agora).getUTCFullYear();
    const candidatas = [Date.UTC(ano, 0, 1, 4, 0, 0), Date.UTC(ano + 1, 0, 1, 4, 0, 0)];
    for (const virada of candidatas) {
      if (agora <= virada + JANELA_VIRADA_MS) return virada;
    }
    return candidatas[1];
  }

  function naJanelaDaVirada(agora) {
    const virada = viradaRelevante(agora);
    return agora >= virada - JANELA_VIRADA_MS && agora <= virada + JANELA_VIRADA_MS;
  }

  function liberarWakeLock() {
    if (!sentinel) return;
    const atual = sentinel;
    sentinel = null;
    try {
      const resultado = atual.release();
      if (resultado && typeof resultado.catch === "function") resultado.catch(() => {});
    } catch {
      /* já liberado pelo sistema: silêncio */
    }
  }

  function verificarWakeLock() {
    if (destruido) return;
    if (!navigator.wakeLock || typeof navigator.wakeLock.request !== "function") return;
    if (!naJanelaDaVirada(agoraMs())) {
      liberarWakeLock(); /* passou da janela: libera o nosso */
      return;
    }
    if (document.hidden || sentinel || pedindoWakeLock) return;
    pedindoWakeLock = true;
    let pedido;
    try {
      pedido = navigator.wakeLock.request("screen");
    } catch {
      pedindoWakeLock = false;
      return;
    }
    Promise.resolve(pedido)
      .then((novoSentinel) => {
        pedindoWakeLock = false;
        if (destruido || document.hidden || !naJanelaDaVirada(agoraMs())) {
          sentinel = novoSentinel;
          liberarWakeLock();
          return;
        }
        sentinel = novoSentinel;
        if (sentinel && typeof sentinel.addEventListener === "function") {
          sentinel.addEventListener("release", () => {
            if (sentinel === novoSentinel) sentinel = null;
          });
        }
      })
      .catch(() => {
        pedindoWakeLock = false; /* sem suporte/permissão: silêncio */
      });
  }

  /* ================= ciclo de vida ================= */

  function aoMudarVisibilidade() {
    if (document.hidden) {
      pararVoz();
      liberarWakeLock(); /* o sistema soltaria de qualquer jeito */
    } else {
      verificarWakeLock(); /* voltou visível na janela: re-pede */
      garantirBotaoVoz();
    }
  }

  function aoFechar() {
    pararVoz();
    liberarWakeLock();
  }

  function aoMudarReduzido(evento) {
    reduzido = !!evento.matches;
    if (!confeteExplicito) {
      confeteLigado = !reduzido && !precisaPermissao;
      sincronizarInterruptor();
      sincronizarMovimento();
    }
  }

  let verificacaoAgendada = false;
  function agendarVerificacao() {
    if (verificacaoAgendada || destruido) return;
    verificacaoAgendada = true;
    queueMicrotask(() => {
      verificacaoAgendada = false;
      garantirBotaoVoz();
      garantirInterruptor();
    });
  }

  const observador = new MutationObserver(agendarVerificacao);

  function estado() {
    const agora = agoraMs();
    return {
      voz: {
        suportada: vozSuportada,
        falando: falando,
        botao: !!(btnVoz && btnVoz.parentNode),
      },
      confete: {
        suportado: movimentoSuportado && !!(window.confetti && window.confetti.create),
        ligado: confeteLigado,
        explicito: confeteExplicito,
        reduzido: reduzido,
        permissao: permissaoMovimento,
        ouvindo: ouvindoMovimento,
        ultimoBalancoMs: ultimoBalançoMs || null,
      },
      wakeLock: {
        suportado: !!(navigator.wakeLock && typeof navigator.wakeLock.request === "function"),
        ativo: !!sentinel,
        naJanela: naJanelaDaVirada(agora),
        viradaMs: viradaRelevante(agora),
      },
      destruido: destruido,
    };
  }

  function destruir() {
    if (destruido) return;
    destruido = true;
    pararVoz();
    observador.disconnect();
    if (observadorViewport) observadorViewport.disconnect();
    document.removeEventListener("visibilitychange", aoMudarVisibilidade);
    window.removeEventListener("pagehide", aoFechar);
    if (mqReduzido && typeof mqReduzido.removeEventListener === "function") {
      mqReduzido.removeEventListener("change", aoMudarReduzido);
    }
    if (ouvindoMovimento) window.removeEventListener("devicemotion", aoMover);
    ouvindoMovimento = false;
    timersConfete.forEach((timer) => { clearTimeout(timer); });
    timersConfete.length = 0;
    if (confeteFn && typeof confeteFn.reset === "function") {
      try {
        confeteFn.reset();
      } catch {
        /* canvas some abaixo de qualquer jeito */
      }
    }
    if (canvasConfete && canvasConfete.parentNode) canvasConfete.remove();
    if (btnVoz && btnVoz.parentNode) btnVoz.remove();
    const btn = document.getElementById("prefConfeteBalanco");
    if (btn) btn.remove();
    if (timerWakeLock) clearInterval(timerWakeLock);
    liberarWakeLock();
    delete window.GaleriaSentidos;
  }

  window.GaleriaSentidos = { estado: estado, confete: confete, pararVoz: pararVoz, destruir: destruir };

  document.addEventListener("visibilitychange", aoMudarVisibilidade);
  window.addEventListener("pagehide", aoFechar);
  if (mqReduzido && typeof mqReduzido.addEventListener === "function") {
    mqReduzido.addEventListener("change", aoMudarReduzido);
  }
  if (document.body) {
    observador.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden"],
    });
  }
  garantirBotaoVoz();
  garantirInterruptor();
  sincronizarMovimento();
  verificarWakeLock();
  timerWakeLock = setInterval(verificarWakeLock, 10000);
})();
