/*
 * sentidos.js — Galeria Lenara v101 (sem animações).
 * O balanço do celular = chuva de confete e o interruptor
 * "Balançar = confete" foram REMOVIDOS na v101 (sem
 * animações decorativas). Sobra só a parte funcional:
 *
 * Wake Lock na virada: faltando ≤10min para 01/01 00:00
 * America/Cuiaba (UTC-4 permanente) e durante 00:00–00:10,
 * navigator.wakeLock.request("screen") com a aba visível,
 * re-pede ao voltar visível e libera depois da janela.
 * Sem suporte = silêncio. Sentinel próprio: não briga com
 * o wakeLock que o app.js usa na conversão de vídeo.
 *
 * API: window.GaleriaSentidos = { estado, confete,
 * destruir }. confete() é só compatibilidade: sempre
 * devolve false e não desenha nada. Gancho de teste (só
 * leitura): se window.__GaleriaSentidosAgoraMs for
 * número/função, ele é o "agora" do wake lock — produção
 * nunca define isso.
 */
(function () {
  if (window.GaleriaSentidos || window.__galeriaFramed) return;

  const JANELA_VIRADA_MS = 10 * 60 * 1000;

  let destruido = false;

  /* ---------- wake lock da virada ---------- */
  let sentinel = null;
  let pedindoWakeLock = false;
  let timerWakeLock = 0;

  /* Compatibilidade: confete removido na v101. */
  function confete() {
    return false;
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
      liberarWakeLock(); /* o sistema soltaria de qualquer jeito */
    } else {
      verificarWakeLock(); /* voltou visível na janela: re-pede */
    }
  }

  function aoFechar() {
    liberarWakeLock();
  }

  /* Limpa resíduo da versão anterior (interruptor/canvas do
     confete) se a página já estava aberta na atualização. */
  function limparResiduoConfete() {
    const btn = document.getElementById("prefConfeteBalanco");
    if (btn) btn.remove();
    document.querySelectorAll(".sentidos-confete-canvas").forEach((canvas) => canvas.remove());
  }

  function estado() {
    const agora = agoraMs();
    return {
      confete: {
        suportado: false,
        ligado: false,
        explicito: false,
        reduzido: !!(
          window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ),
        permissao: "nao-precisa",
        ouvindo: false,
        ultimoBalancoMs: null,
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
    document.removeEventListener("visibilitychange", aoMudarVisibilidade);
    window.removeEventListener("pagehide", aoFechar);
    limparResiduoConfete();
    if (timerWakeLock) clearInterval(timerWakeLock);
    liberarWakeLock();
    delete window.GaleriaSentidos;
  }

  window.GaleriaSentidos = { estado: estado, confete: confete, destruir: destruir };

  document.addEventListener("visibilitychange", aoMudarVisibilidade);
  window.addEventListener("pagehide", aoFechar);
  limparResiduoConfete();
  verificarWakeLock();
  timerWakeLock = setInterval(verificarWakeLock, 10000);
})();
