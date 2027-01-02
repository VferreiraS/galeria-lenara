/*
 * chamada.js — Galeria Lenara v95, Frente 5: chamada de voz do casal.
 *
 * Custo zero: WebRTC só áudio (DTLS-SRTP, criptografado de ponta a
 * ponta entre os aparelhos) + sinalização no Firestore (coleção
 * `chamadas`, regras propostas em frentes-v95/firestore-chamadas.rules.txt)
 * + STUN público gratuito. TURN preparado, sem conta/chave por padrão:
 * obterIceServers() pergunta a /api/turn (mesma origem, Bearer do casal);
 * sem configuração no servidor, erro ou demora, cai no STUN puro de
 * sempre — a chamada nunca espera nem quebra por causa do TURN. Se um
 * dia o servidor devolver TURN, ele entra mesclado ao STUN; em rede com
 * NAT simétrico/operadora fechada sem TURN a chamada pode não conectar
 * e a tela diz isso com honestidade em vez de fingir que chamou.
 * NUNCA grava: nenhum MediaRecorder, nenhum upload de áudio; o som só
 * passa de um aparelho ao outro e os tracks param ao encerrar.
 *
 * Módulo autônomo (IIFE, vanilla): botão 📞 no cabeçalho do chat,
 * tela cheia romântica animada (ondas em canvas atrás do conteúdo),
 * toque sonoro original via Web Audio + vibração ao receber.
 * Listener de chamadas recebidas SÓ depois de login autorizado
 * (GaleriaSync.userEmail() + coupleRole() nos dois e-mails do casal).
 * v117: permission-denied NÃO é mais lido como "regras não ativadas"
 * (a regra enxuta publicada já tem `chamadas`; a recusa pode ser
 * cláusula de payload/clock/App Check). A tela diz a verdade simples
 * ("não conseguiu falar com a nuvem"), tenta de novo uma vez e nunca
 * pede para o casal colar regra no console.
 * ZERO innerHTML, sem inline style (CSP forte), alvos ≥44px, dois
 * temas, prefers-reduced-motion = quadro parado.
 * API: window.GaleriaChamada = { ligar, encerrar, estado, destruir }.
 * Gancho de teste: window.__galeriaChamadaTest (máquina de estados
 * pura + injeção de transporte/mídia falsos p/ Playwright).
 */
(function () {
  if (window.GaleriaChamada || window.__galeriaFramed) return;

  const TIMEOUT_MS = 45000; // tocando sem resposta -> sem-resposta
  const EXPIRA_MS = 60000; // chamada recebida mais velha que isso é lixo
  const SERVIDORES_ICE = [
    { urls: "stun:stun.cloudflare.com:3478" },
    { urls: "stun:stun.l.google.com:19302" }
  ];
  const TIMEOUT_CONECTANDO_MS = 30000;
  const MAX_RESTARTS = 3;
  const MSG_REGRAS_VITOR =
    "A ligação não conseguiu falar com a nuvem agora 🌻 " +
    "Tenta de novo em instantes. Se repetir, avisa o JÚNIOR — não precisa mexer em nada.";
  const MSG_REGRAS_LENARA =
    "Amor, a ligação não conseguiu falar com a nuvem agora 🌻 " +
    "Tenta de novo em instantes e avisa o Vitor se repetir, tá? Não é erro seu.";
  function msgRegras() {
    const id = identidade();
    return id && id.meuNome === "Lenara" ? MSG_REGRAS_LENARA : MSG_REGRAS_VITOR;
  }
  const mqReduzido = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

  /* ---------- máquina de estados pura (testável sem DOM/rede) ---------- */
  const TRANSICOES = {
    idle: { ligar: "chamando", receber: "recebendo", erro: "erro" },
    chamando: {
      aceita: "conectando", recusada: "recusada", semResposta: "sem-resposta",
      encerrada: "encerrada", cancelar: "idle", erro: "erro"
    },
    recebendo: {
      atender: "conectando", recusar: "idle", semResposta: "idle",
      encerrada: "encerrada", erro: "erro"
    },
    conectando: { conectou: "em-chamada", encerrada: "encerrada", erro: "erro" },
    "em-chamada": { encerrada: "encerrada", erro: "erro" },
    recusada: { fechar: "idle", ligar: "chamando", receber: "recebendo" },
    "sem-resposta": { fechar: "idle", ligar: "chamando", receber: "recebendo" },
    encerrada: { fechar: "idle", ligar: "chamando", receber: "recebendo" },
    erro: { fechar: "idle", ligar: "chamando", receber: "recebendo" }
  };
  function transicao(estadoAtual, evento) {
    const mapa = TRANSICOES[estadoAtual];
    if (!mapa) return estadoAtual;
    return mapa[evento] || estadoAtual;
  }

  /* ---------- estado do módulo ---------- */
  let estadoAtual = "idle";
  let destruido = false;
  let sessao = 0; // invalida async de chamada anterior
  let chamada = null; // {id, direcao, offer}
  let pc = null;
  let streamLocal = null;
  let mudo = false;
  let inicioConversa = 0;
  let timerTempo = 0;
  let timerTimeout = 0;
  let timerFechar = 0;
  let unsubs = [];
  let candidatosPendentes = [];
  let candidatosLocaisFila = []; // ICE local antes do doc existir (quem liga)
  let remotoPronto = false;
  let ambEstavaTocando = false;
  let regrasPendentes = false;
  let ouvindoRecebidas = false;
  let unsubRecebidas = null;
  let emailOuvindo = "";
  let proximaTentativaListener = 0;
  let timerSessao = 0;
  let transporteTeste = null;
  let midiaTeste = null;
  let identidadeTeste = null;
  let audioCtx = null;
  let timerToque = 0;
  let timerVibra = 0;
  let analisador = null;
  let saidasAudio = [];
  let saidaAtual = 0;
  let wakeLock = null;
  let restarts = 0;
  let cacheIce = null; // {servidores, turnAtivo} da sessão (só sucesso/fallback)
  let promessaIce = null;
  let prefetchIceFeito = false;
  let turnAtivo = false; // servidores do PC atual incluem TURN?
  let timerRestart = 0;
  let ultimoRestartSeq = 0;

  /* ---------- ICE: STUN da casa + TURN opcional via /api/turn ---------- */
  const PRAZO_ICE_MS = 2500;
  const RE_URL_ICE = /^(stun|turn|turns):[A-Za-z0-9][A-Za-z0-9._-]*(?::\d{1,5})?(?:\?transport=(?:udp|tcp))?$/;
  function servidoresPadrao() {
    return SERVIDORES_ICE.map(function (s) { return { urls: s.urls }; });
  }
  function ehUrlTurn(url) {
    return typeof url === "string" && (url.startsWith("turn:") || url.startsWith("turns:"));
  }
  /* Validação no cliente também (defesa em profundidade): o servidor já
     sanitiza, mas nada entra no RTCPeerConnection sem passar aqui. */
  function validarIceCliente(lista) {
    if (!Array.isArray(lista)) return [];
    const saida = [];
    for (let i = 0; i < lista.length && saida.length < 8; i++) {
      const item = lista[i];
      if (!item || typeof item !== "object") continue;
      const urls = Array.isArray(item.urls) ? item.urls : [item.urls];
      for (let j = 0; j < urls.length && saida.length < 8; j++) {
        const url = typeof urls[j] === "string" ? urls[j].trim() : "";
        if (!url || url.length > 200 || !RE_URL_ICE.test(url)) continue;
        const entrada = { urls: url };
        if (ehUrlTurn(url)) {
          if (typeof item.username !== "string" || !item.username || item.username.length > 256) continue;
          if (typeof item.credential !== "string" || !item.credential || item.credential.length > 256) continue;
          entrada.username = item.username;
          entrada.credential = item.credential;
        }
        saida.push(entrada);
      }
    }
    return saida;
  }
  function mesclarIce(extras) {
    const saida = servidoresPadrao();
    const vistos = new Set(saida.map(function (s) { return s.urls; }));
    extras.forEach(function (entrada) {
      if (vistos.has(entrada.urls)) return;
      vistos.add(entrada.urls);
      saida.push(entrada);
    });
    return saida;
  }
  function resultadoIce(servidores, cacheavel) {
    return {
      servidores: servidores,
      turnAtivo: servidores.some(function (s) { return ehUrlTurn(s.urls); }),
      cacheavel: cacheavel
    };
  }
  async function buscarIce(controle) {
    if (!window.GaleriaSync || typeof window.GaleriaSync.getIdToken !== "function") {
      return resultadoIce(servidoresPadrao(), false);
    }
    const token = await window.GaleriaSync.getIdToken();
    if (!token) return resultadoIce(servidoresPadrao(), false);
    const opcoes = { method: "GET", headers: { Authorization: "Bearer " + token } };
    if (controle) opcoes.signal = controle.signal;
    const resposta = await fetch("/api/turn", opcoes);
    if (!resposta.ok) return resultadoIce(servidoresPadrao(), false);
    const dados = await resposta.json().catch(function () { return null; });
    if (!dados || dados.fallback) return resultadoIce(servidoresPadrao(), true);
    const extras = validarIceCliente(dados.iceServers);
    if (!extras.some(function (s) { return ehUrlTurn(s.urls); })) {
      return resultadoIce(servidoresPadrao(), false);
    }
    return resultadoIce(mesclarIce(extras), true);
  }
  /* Nunca rejeita e nunca passa de ~2,5s no total (token + fetch):
     qualquer falha/fallback devolve o SERVIDORES_ICE puro. Sucesso e
     fallback definitivo ficam em cache na sessão; erro/demora não, para
     a próxima tentativa poder tentar de novo. */
  function obterIceServers() {
    if (cacheIce) return Promise.resolve(cacheIce.servidores);
    if (promessaIce) return promessaIce;
    const controle = typeof AbortController === "function" ? new AbortController() : null;
    let timer = 0;
    const prazo = new Promise(function (resolve) {
      timer = setTimeout(function () {
        if (controle) { try { controle.abort(); } catch { /* idem */ } }
        resolve(resultadoIce(servidoresPadrao(), false));
      }, PRAZO_ICE_MS);
    });
    promessaIce = Promise.race([
      buscarIce(controle).catch(function () { return resultadoIce(servidoresPadrao(), false); }),
      prazo
    ]).then(function (resultado) {
      clearTimeout(timer);
      if (resultado.cacheavel) {
        cacheIce = { servidores: resultado.servidores, turnAtivo: resultado.turnAtivo };
      }
      promessaIce = null;
      return resultado.servidores;
    });
    return promessaIce;
  }
  /* Prefetch sem bloquear: uma vez por sessão, ao confirmar login do
     casal ou ao receber chamada, para ligar/atender já acharem o cache. */
  function prefetchIce() {
    if (prefetchIceFeito || cacheIce || destruido) return;
    prefetchIceFeito = true;
    obterIceServers().catch(function () { /* obter nunca rejeita; cinto e suspensório */ });
  }
  /* Restart/reconexão não esperam rede: usam o cache síncrono da sessão
     (ou o STUN puro, se ainda não houver cache). */
  function iceCacheSync() {
    return cacheIce ? cacheIce.servidores : SERVIDORES_ICE;
  }

  /* ---------- DOM (criado via createElement, zero innerHTML) ---------- */
  function el(tag, classe, texto) {
    const n = document.createElement(tag);
    if (classe) n.className = classe;
    if (texto != null) n.textContent = texto;
    return n;
  }
  const tela = el("section", "chamada-tela");
  tela.id = "chamadaTela";
  tela.hidden = true;
  tela.setAttribute("role", "dialog");
  tela.setAttribute("aria-modal", "true");
  tela.setAttribute("aria-label", "Chamada de voz");
  tela.dataset.estado = "idle";
  const canvas = el("canvas", "chamada-ondas");
  canvas.setAttribute("aria-hidden", "true");
  const conteudo = el("div", "chamada-conteudo");
  const fundoFoto = el("img", "chamada-fundo-foto");
  fundoFoto.alt = "";
  fundoFoto.setAttribute("aria-hidden", "true");
  fundoFoto.hidden = true;
  const avatar = el("div", "chamada-avatar", "🌻");
  avatar.setAttribute("aria-hidden", "true");
  const avatarFoto = el("img", "chamada-avatar-foto");
  avatarFoto.alt = "";
  avatarFoto.hidden = true;
  avatar.appendChild(avatarFoto);
  function atualizarAvatar(nome) {
    let src = "";
    try {
      if (typeof window.GaleriaFotoPerfil === "function") src = window.GaleriaFotoPerfil(nome) || "";
    } catch { src = ""; }
    if (src) {
      avatarFoto.src = src;
      avatarFoto.hidden = false;
      fundoFoto.src = src;
      fundoFoto.hidden = false;
      avatar.classList.add("com-foto");
    } else {
      avatarFoto.hidden = true;
      avatarFoto.removeAttribute("src");
      fundoFoto.hidden = true;
      fundoFoto.removeAttribute("src");
      avatar.classList.remove("com-foto");
    }
  }
  const nomeEl = el("h2", "chamada-nome", "");
  const statusEl = el("p", "chamada-status", "");
  statusEl.setAttribute("aria-live", "polite");
  const tempoEl = el("p", "chamada-tempo", "");
  tempoEl.hidden = true;
  const notaEl = el("p", "chamada-nota", "Só vocês dois · a chamada não é gravada 🌻");
  const botoes = el("div", "chamada-botoes");
  /* ícones SVG de linha (premium, sem emoji nos botões) */
  const ICONES = {
    fone: "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.08 4.18 2 2 0 0 1 4.06 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z",
    mic: "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z M19 10v2a7 7 0 0 1-14 0v-2 M12 19v3",
    som: "M11 5 6 9H2v6h4l5 4V5z M15.54 8.46a5 5 0 0 1 0 7.07 M19.07 4.93a10 10 0 0 1 0 14.14"
  };
  function iconeSvg(nome) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", ICONES[nome]);
    svg.appendChild(path);
    return svg;
  }
  function botao(classe, icone, rotulo, aria) {
    const b = el("button", "chamada-btn " + classe);
    b.type = "button";
    b.setAttribute("aria-label", aria);
    const circulo = el("span", "chamada-btn-icone");
    circulo.setAttribute("aria-hidden", "true");
    circulo.appendChild(iconeSvg(icone));
    const texto = el("span", "chamada-btn-texto", rotulo);
    b.appendChild(circulo);
    b.appendChild(texto);
    botoes.appendChild(b);
    return b;
  }
  const btnAtender = botao("chamada-atender", "fone", "Atender", "Atender a chamada");
  const btnRecusar = botao("chamada-recusar", "fone", "Recusar", "Recusar a chamada");
  const btnMudo = botao("chamada-mudo", "mic", "Mudo", "Silenciar o microfone");
  btnMudo.setAttribute("aria-pressed", "false");
  const btnSaida = botao("chamada-saida", "som", "Som", "Trocar a saída de áudio");
  btnSaida.hidden = true;
  const btnEncerrar = botao("chamada-encerrar", "fone", "Encerrar", "Encerrar a chamada");
  /* barras de voz (reagem ao áudio real) */
  const vozEl = el("div", "chamada-voz");
  vozEl.setAttribute("aria-hidden", "true");
  const barrasVoz = [];
  for (let i = 0; i < 17; i++) {
    const barra = el("span");
    barrasVoz.push(barra);
    vozEl.appendChild(barra);
  }
  const audioRemoto = el("audio", "chamada-audio-remoto");
  audioRemoto.autoplay = true;
  audioRemoto.setAttribute("playsinline", "");
  tela.appendChild(fundoFoto);
  conteudo.appendChild(avatar);
  conteudo.appendChild(nomeEl);
  conteudo.appendChild(statusEl);
  conteudo.appendChild(vozEl);
  conteudo.appendChild(tempoEl);
  conteudo.appendChild(notaEl);
  conteudo.appendChild(botoes);
  tela.appendChild(canvas);
  tela.appendChild(conteudo);
  tela.appendChild(audioRemoto);

  const aviso = el("div", "chamada-aviso");
  aviso.hidden = true;
  aviso.setAttribute("role", "alert");
  const avisoTexto = el("span", "chamada-aviso-texto", "Ligação sem falar com a nuvem agora 🌻");
  const avisoFechar = el("button", "chamada-aviso-fechar", "✕");
  avisoFechar.type = "button";
  avisoFechar.setAttribute("aria-label", "Fechar o aviso da chamada");
  aviso.appendChild(avisoTexto);
  aviso.appendChild(avisoFechar);

  let btnLigar = null;
  function montarBotaoChat() {
    if (btnLigar && document.contains(btnLigar)) return;
    const cabeca = document.querySelector("#chatPanel .chat-head");
    if (!cabeca) return;
    btnLigar = el("button", "chamada-btn-chat", "📞");
    btnLigar.id = "chamadaBtn";
    btnLigar.type = "button";
    btnLigar.setAttribute("aria-label", "Ligar por voz");
    btnLigar.title = "Ligar por voz 🌻";
    const fechar = cabeca.querySelector("#chatClose");
    if (fechar) cabeca.insertBefore(btnLigar, fechar);
    else cabeca.appendChild(btnLigar);
    btnLigar.addEventListener("click", function () { ligar(); });
    atualizarRotuloBotao();
  }
  function atualizarRotuloBotao() {
    if (!btnLigar) return;
    const id = identidade();
    const outro = id ? id.outroNome : "seu amor";
    btnLigar.setAttribute("aria-label", "Ligar por voz para " + outro);
    btnLigar.title = "Ligar por voz para " + outro + " 🌻";
    btnLigar.classList.toggle("chamada-btn-chat-pendente", regrasPendentes);
  }

  /* ---------- identidade (só os dois e-mails do casal) ---------- */
  function identidade() {
    if (identidadeTeste) return identidadeTeste;
    const sync = window.GaleriaSync;
    if (!sync || typeof sync.userEmail !== "function" || typeof sync.coupleRole !== "function") return null;
    let email = "";
    try { email = String(sync.userEmail() || "").trim().toLowerCase(); } catch { email = ""; }
    if (!email) return null;
    const papel = sync.coupleRole(email);
    if (papel !== "Vitor" && papel !== "Lenara") return null;
    const cfg = window.GALERIA_FIREBASE || {};
    const lista = Array.isArray(cfg.coupleEmails) ? cfg.coupleEmails : [];
    let outroEmail = "";
    for (let i = 0; i < lista.length; i++) {
      const candidato = String(lista[i] || "").trim().toLowerCase();
      if (candidato && candidato !== email && sync.coupleRole(candidato)) outroEmail = candidato;
    }
    if (!outroEmail) return null;
    return {
      meuEmail: email,
      meuNome: papel,
      outroEmail: outroEmail,
      outroNome: papel === "Vitor" ? "Lenara" : "Vitor"
    };
  }

  /* ---------- transporte de sinalização (Firestore ou falso de teste) ---------- */
  function firestoreDb() {
    const fb = window.firebase;
    if (!fb || !fb.apps || !fb.apps.length || typeof fb.firestore !== "function") return null;
    try { return fb.firestore(); } catch { return null; }
  }
  function transporte() {
    if (transporteTeste) return transporteTeste;
    const db = firestoreDb();
    if (!db) return null;
    const col = function () { return db.collection("chamadas"); };
    return {
      criar: function (doc) {
        const ref = col().doc();
        return ref.set(doc).then(function () { return ref.id; });
      },
      atualizar: function (id, patch) { return col().doc(id).update(patch); },
      ouvirChamada: function (id, cb, errCb) {
        return col().doc(id).onSnapshot(function (snap) {
          cb(snap.exists ? snap.data() : null);
        }, errCb);
      },
      ouvirRecebidas: function (meuEmail, cb, errCb) {
        return col().where("para", "==", meuEmail).where("estado", "==", "chamando")
          .onSnapshot(function (snap) {
            const docs = [];
            snap.forEach(function (d) {
              const dados = d.data() || {};
              dados.id = d.id;
              docs.push(dados);
            });
            cb(docs);
          }, errCb);
      },
      adicionarCandidato: function (id, cand) {
        return col().doc(id).collection("candidatos").add(cand);
      },
      ouvirCandidatos: function (id, cb, errCb) {
        return col().doc(id).collection("candidatos").onSnapshot(function (snap) {
          snap.docChanges().forEach(function (mudanca) {
            if (mudanca.type === "added") cb(mudanca.doc.data());
          });
        }, errCb);
      },
      apagar: function (id) {
        const ref = col().doc(id);
        return ref.collection("candidatos").get().then(function (snap) {
          const promessas = [];
          snap.forEach(function (d) { promessas.push(d.ref.delete().catch(function () {})); });
          return Promise.all(promessas);
        }).then(function () { return ref.delete(); });
      }
    };
  }
  function ehPermissaoNegada(e) {
    const codigo = (e && e.code) || "";
    return codigo === "permission-denied" || /permission-denied|insufficient permissions/i.test(String((e && e.message) || ""));
  }
  /* v117: candidato só com campos válidos (sem nulls): a regra antiga
     recusava candidato fora do molde e a falha era silenciosa. */
  function montarCandidato(meuEmail, c) {
    if (!c || typeof c.candidate !== "string" || !c.candidate) return null;
    const cand = { de: meuEmail, candidate: c.candidate, criadaEm: Date.now() };
    if (typeof c.sdpMid === "string" && c.sdpMid) cand.sdpMid = c.sdpMid;
    if (Number.isInteger(c.sdpMLineIndex) && c.sdpMLineIndex >= 0) {
      cand.sdpMLineIndex = c.sdpMLineIndex;
    }
    if (typeof c.usernameFragment === "string" && c.usernameFragment) {
      cand.usernameFragment = c.usernameFragment;
    }
    return cand;
  }
  /* v117: permission-denied transitório (propagação de regra/token)
     ganha UMA segunda tentativa antes de virar erro na tela. */
  async function comRetryPermissao(fn) {
    try {
      return await fn();
    } catch (e) {
      if (!ehPermissaoNegada(e)) throw e;
      await new Promise(function (r) { setTimeout(r, 800); });
      return fn();
    }
  }
  function marcarRegrasPendentes() {
    regrasPendentes = true;
    aviso.hidden = false;
    atualizarRotuloBotao();
  }

  /* ---------- listener de recebidas: só após login autorizado ---------- */
  function verificarSessao() {
    if (destruido) return;
    montarBotaoChat();
    const id = identidade();
    if (!id) {
      if (ouvindoRecebidas) pararListenerRecebidas();
      /* v99: só chamada ATIVA encerra ao perder a sessão. Estado "erro"
         (ex.: sem login, orientação "Entre com o e-mail do casal") não é
         chamada: o ciclo de 2s não pode trocar a mensagem por logout. */
      const chamadaAtiva = ["chamando", "recebendo", "conectando", "em-chamada"].includes(estadoAtual);
      if (chamadaAtiva && !identidadeTeste) encerrarLocal("encerrada", "Você saiu da conta — chamada encerrada.");
      atualizarRotuloBotao();
      return;
    }
    atualizarRotuloBotao();
    prefetchIce();
    if (ouvindoRecebidas && emailOuvindo === id.meuEmail) return;
    if (Date.now() < proximaTentativaListener) return;
    const t = transporte();
    if (!t) return; // Firebase ainda subindo: tenta no próximo ciclo
    pararListenerRecebidas();
    try {
      unsubRecebidas = t.ouvirRecebidas(id.meuEmail, function (docs) {
        regrasPendentes = false;
        aviso.hidden = true;
        atualizarRotuloBotao();
        (docs || []).forEach(function (doc) { aoReceberDoc(doc); });
      }, function (e) {
        ouvindoRecebidas = false;
        emailOuvindo = "";
        proximaTentativaListener = Date.now() + 60000;
        if (ehPermissaoNegada(e)) marcarRegrasPendentes();
      });
      ouvindoRecebidas = true;
      emailOuvindo = id.meuEmail;
    } catch (e) {
      proximaTentativaListener = Date.now() + 60000;
      if (ehPermissaoNegada(e)) marcarRegrasPendentes();
    }
  }
  function pararListenerRecebidas() {
    if (unsubRecebidas) { try { unsubRecebidas(); } catch { /* já fechado */ } }
    unsubRecebidas = null;
    ouvindoRecebidas = false;
    emailOuvindo = "";
  }

  /* ---------- tela / estados visuais ---------- */
  function mostrarTela(nome, status) {
    nomeEl.textContent = nome || "";
    atualizarAvatar(nome || "");
    statusEl.textContent = status || "";
    tela.hidden = false;
    dimensionarCanvas();
    iniciarOndas();
  }
  function fecharTela() {
    tela.hidden = true;
    pararOndas();
    if (btnLigar && document.contains(btnLigar)) {
      try { btnLigar.focus({ preventScroll: true }); } catch { btnLigar.focus(); }
    }
  }
  function definirEstado(novo, status) {
    estadoAtual = novo;
    tela.dataset.estado = novo;
    if (status != null) statusEl.textContent = status;
    tempoEl.hidden = novo !== "em-chamada";
    const fim = novo === "recusada" || novo === "sem-resposta" || novo === "encerrada" || novo === "erro";
    btnEncerrar.querySelector(".chamada-btn-texto").textContent = fim ? "Fechar" : "Encerrar";
    btnEncerrar.setAttribute("aria-label", fim ? "Fechar" : "Encerrar a chamada");
  }
  function focarPrincipal() {
    const alvo = estadoAtual === "recebendo" ? btnAtender : btnEncerrar;
    try { alvo.focus({ preventScroll: true }); } catch { alvo.focus(); }
  }

  /* ---------- som ambiente do app: pausa durante a chamada ---------- */
  function pausarAmbiente() {
    const amb = document.getElementById("ambAudio");
    if (amb && !amb.paused) { ambEstavaTocando = true; amb.pause(); }
  }
  function retomarAmbiente() {
    if (!ambEstavaTocando) return;
    ambEstavaTocando = false;
    const amb = document.getElementById("ambAudio");
    if (amb && amb.paused) {
      const p = amb.play();
      if (p && p.catch) p.catch(function () { /* autoplay barrado: fica pausado */ });
    }
  }

  /* ---------- toque sonoro original (Web Audio) + vibração ---------- */
  function garantirAudioCtx() {
    if (audioCtx) {
      if (audioCtx.state === "suspended") audioCtx.resume().catch(function () {});
      return audioCtx;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { audioCtx = new AC(); } catch { audioCtx = null; }
    return audioCtx;
  }
  function destravarAudio() {
    garantirAudioCtx();
    const p = audioRemoto.play();
    if (p && p.catch) p.catch(function () { /* sem src ainda: gesto arma o elemento */ });
  }
  function tocarNota(freq, atrasoSeg, durSeg, volume) {
    const ctx = garantirAudioCtx();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const ganho = ctx.createGain();
    const t0 = ctx.currentTime + atrasoSeg;
    osc.type = "sine";
    osc.frequency.value = freq;
    ganho.gain.setValueAtTime(0.0001, t0);
    ganho.gain.exponentialRampToValueAtTime(volume, t0 + 0.03);
    ganho.gain.exponentialRampToValueAtTime(0.0001, t0 + durSeg);
    osc.connect(ganho);
    ganho.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + durSeg + 0.05);
  }
  function iniciarToque(recebendo) {
    pararToque();
    const tocar = function () {
      if (recebendo) {
        // melodia original curtinha, tipo caixinha de música
        tocarNota(659.25, 0, 0.55, 0.16);
        tocarNota(880, 0.28, 0.55, 0.16);
        tocarNota(1046.5, 0.56, 0.8, 0.14);
      } else {
        tocarNota(440, 0, 0.7, 0.05);
        tocarNota(440, 1.1, 0.7, 0.05);
      }
    };
    tocar();
    timerToque = setInterval(tocar, recebendo ? 2600 : 3400);
    if (recebendo && navigator.vibrate) {
      const vibrar = function () { try { navigator.vibrate([420, 180, 420]); } catch { /* sem vibração */ } };
      vibrar();
      timerVibra = setInterval(vibrar, 2600);
    }
  }
  function pararToque() {
    if (timerToque) clearInterval(timerToque);
    if (timerVibra) clearInterval(timerVibra);
    timerToque = 0;
    timerVibra = 0;
    if (navigator.vibrate) { try { navigator.vibrate(0); } catch { /* idem */ } }
  }

  /* ---------- ondas em canvas (nada estático; reduced-motion para) ---------- */
  let rafOndas = 0;
  let ultimoQuadro = 0;
  function dimensionarCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.max(1, Math.round(window.innerWidth * dpr));
    canvas.height = Math.max(1, Math.round(window.innerHeight * dpr));
  }
  function amplitudeVoz() {
    if (!analisador) return 0;
    const dados = new Uint8Array(analisador.frequencyBinCount);
    analisador.getByteTimeDomainData(dados);
    let soma = 0;
    for (let i = 0; i < dados.length; i++) {
      const v = (dados[i] - 128) / 128;
      soma += v * v;
    }
    return Math.min(1, Math.sqrt(soma / dados.length) * 3.2);
  }
  let vozSuave = 0;
  let vozAplicada = -1;
  function desenharOndas(agora) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const amp = amplitudeVoz();
    // barras de voz: sobe rápido, desce suave; sem áudio, respiro leve
    const alvo = Math.max(amp, 0.08 + 0.05 * Math.sin(agora / 700));
    vozSuave += (alvo - vozSuave) * (alvo > vozSuave ? 0.55 : 0.14);
    if (Math.abs(vozSuave - vozAplicada) > 0.02) {
      vozAplicada = vozSuave;
      const escalas = barrasVoz.map(function (_, i) { return 0.35 + 0.65 * Math.sin((i / (barrasVoz.length - 1)) * Math.PI); });
      for (let i = 0; i < barrasVoz.length; i++) {
        const sy = (0.14 + vozSuave * escalas[i]).toFixed(3);
        barrasVoz[i].animate(
          [{ transform: "scaleY(" + sy + ")", opacity: String(0.45 + vozSuave * 0.55) }],
          { duration: 90, fill: "forwards", easing: "linear" }
        );
      }
    }
    const respiro = 0.3 + 0.16 * Math.sin(agora / 900) + amp * 0.95;
    const cores = ["rgba(247,209,84,0.30)", "rgba(255,248,230,0.18)", "rgba(127,178,229,0.26)"];
    for (let camada = 0; camada < 3; camada++) {
      ctx.beginPath();
      const baseY = h * (0.7 + camada * 0.055);
      const altura = h * 0.045 * respiro * (1 - camada * 0.22);
      for (let x = 0; x <= w; x += 6) {
        const y = baseY
          + Math.sin(x / (w * 0.16) + agora / (620 + camada * 180) + camada * 1.7) * altura
          + Math.sin(x / (w * 0.045) - agora / 410) * altura * 0.35;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = cores[camada];
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    // pontinhos de girassol girando devagar ao redor do avatar
    const cx = w / 2;
    const cy = h * 0.21;
    const giro = agora / 16000;
    for (let i = 0; i < 24; i++) {
      const ang = giro + (i / 24) * Math.PI * 2;
      const raio = Math.min(w, h) * (0.17 + 0.015 * Math.sin(agora / 700 + i));
      const x = cx + Math.cos(ang) * raio;
      const y = cy + Math.sin(ang) * raio * 0.92;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(1.4, h * 0.0032), 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,207,63,0.5)";
      ctx.fill();
    }
  }
  function iniciarOndas() {
    pararOndas();
    if (mqReduzido && mqReduzido.matches) { desenharOndas(1200); return; }
    const passo = function (agora) {
      if (tela.hidden || destruido) return;
      rafOndas = requestAnimationFrame(passo);
      if (document.hidden) return;
      if (agora - ultimoQuadro < 33) return; // ~30fps
      ultimoQuadro = agora;
      desenharOndas(agora);
    };
    rafOndas = requestAnimationFrame(passo);
  }
  function pararOndas() {
    if (rafOndas) cancelAnimationFrame(rafOndas);
    rafOndas = 0;
  }

  /* ---------- mídia e PeerConnection ---------- */
  function obterMidia() {
    if (midiaTeste) return midiaTeste();
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
      return Promise.reject(new Error("sem-microfone"));
    }
    return navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false
    });
  }
  function mensagemErroMidia(e) {
    const nome = (e && e.name) || "";
    if (nome === "NotAllowedError" || nome === "SecurityError") {
      return "O microfone está bloqueado. Libere o microfone para este site nas configurações do navegador e tente de novo.";
    }
    if (nome === "NotFoundError" || nome === "OverconstrainedError" || (e && e.message) === "sem-microfone") {
      return "Não achei um microfone neste aparelho.";
    }
    return "Não consegui abrir o microfone agora. Tente de novo em instantes.";
  }
  function criarPc(minhaSessao, id, t, iceServers) {
    const servidores = Array.isArray(iceServers) && iceServers.length ? iceServers : SERVIDORES_ICE;
    turnAtivo = servidores.some(function (s) { return s && ehUrlTurn(s.urls); });
    const conexao = new RTCPeerConnection({ iceServers: servidores });
    conexao.onicecandidate = function (ev) {
      if (!ev.candidate || minhaSessao !== sessao) return;
      const c = ev.candidate;
      const cand = montarCandidato(id.meuEmail, c);
      if (!cand) return;
      if (!chamada) { candidatosLocaisFila.push(cand); return; }
      t.adicionarCandidato(chamada.id, cand)
        .catch(function () { /* candidato perdido: os próximos seguem */ });
    };
    conexao.ontrack = function (ev) {
      const remoto = (ev.streams && ev.streams[0]) || null;
      if (!remoto) return;
      audioRemoto.srcObject = remoto;
      const p = audioRemoto.play();
      if (p && p.catch) p.catch(function () {
        statusEl.textContent = "Toque na tela para ouvir 🌻";
      });
      try {
        const ctx = garantirAudioCtx();
        if (ctx && ctx.createMediaStreamSource) {
          analisador = ctx.createAnalyser();
          analisador.fftSize = 512;
          ctx.createMediaStreamSource(remoto).connect(analisador);
        }
      } catch { analisador = null; }
      prepararSaidasAudio();
    };
    const aoConectar = function () {
      if (minhaSessao !== sessao) return;
      if (estadoAtual === "conectando") {
        if (timerTimeout) clearTimeout(timerTimeout);
        timerTimeout = 0;
        definirEstado(transicao(estadoAtual, "conectou"), "Em chamada 🌻");
        iniciarRelogio();
        pedirWakeLock();
      }
    };
    conexao.onconnectionstatechange = function () {
      if (minhaSessao !== sessao) return;
      const s = conexao.connectionState;
      if (s === "connected") {
        if (timerRestart) { clearTimeout(timerRestart); timerRestart = 0; }
        aoConectar();
        if (estadoAtual === "em-chamada" && !mudo) statusEl.textContent = "Em chamada 🌻";
      } else if (s === "failed") {
        if (!tentarRestart(minhaSessao, id, t)) falhaConexao(id, t);
      } else if (s === "disconnected"
          && (estadoAtual === "em-chamada" || estadoAtual === "conectando")) {
        statusEl.textContent = "Conexão fraca… reconectando 🌻";
        if (timerRestart) clearTimeout(timerRestart);
        timerRestart = setTimeout(function () {
          if (minhaSessao !== sessao || !pc) return;
          if (pc.connectionState !== "connected" && !tentarRestart(minhaSessao, id, t)) {
            falhaConexao(id, t);
          }
        }, 5000);
      }
    };
    conexao.oniceconnectionstatechange = function () {
      if (minhaSessao !== sessao) return;
      const s = conexao.iceConnectionState;
      if ((s === "connected" || s === "completed") && estadoAtual === "conectando") {
        statusEl.textContent = "Rede ok, abrindo o áudio… 🌻";
      }
    };
    return conexao;
  }
  function prepararSaidasAudio() {
    btnSaida.hidden = true;
    if (typeof audioRemoto.setSinkId !== "function" || !navigator.mediaDevices
        || typeof navigator.mediaDevices.enumerateDevices !== "function") return;
    navigator.mediaDevices.enumerateDevices().then(function (disp) {
      saidasAudio = disp.filter(function (d) { return d.kind === "audiooutput" && d.deviceId; });
      btnSaida.hidden = saidasAudio.length < 2;
    }).catch(function () { btnSaida.hidden = true; });
  }
  function falhaConexao(id, t) {
    const callId = chamada ? chamada.id : null;
    if (t && callId) {
      apagarDocDepois(t, callId, 0);
      
    }
    encerrarLocal("erro", turnAtivo
      ? "Não conectou desta vez, mesmo com o servidor de apoio (TURN) ativo — pode ser a " +
        "rede de um dos aparelhos. Tentem no Wi-Fi ou troquem de rede e liguem de novo."
      : "Não conectou desta vez. Sem servidor TURN ativo (custo zero), algumas redes de " +
        "operadora bloqueiam a ligação direta — tentem no Wi-Fi ou troquem de rede e liguem de novo.");
  }
  function tentarRestart(minhaSessao, id, t) {
    // Reconexão SEM campo novo: a regra publicada só aceita create com
    // 6 campos e offer imutável (restart/restartAnswer são recusados).
    // Quem ligou cria uma chamada NOVA; quem atendeu reconhece a
    // reconexão do mesmo par e responde nela. Só quem ligou propõe.
    if (!pc || !chamada || chamada.direcao !== "saida" || !streamLocal) return false;
    if (estadoAtual !== "em-chamada" && estadoAtual !== "conectando") return false;
    if (restarts >= MAX_RESTARTS) return false;
    restarts++;
    statusEl.textContent = "Reconectando… tentativa " + restarts + " de " + MAX_RESTARTS + " 🌻";
    const idAntigo = chamada.id;
    (async function () {
      try {
        const pcNovo = criarPc(minhaSessao, id, t, iceCacheSync());
        streamLocal.getTracks().forEach(function (track) { pcNovo.addTrack(track, streamLocal); });
        const oferta = await pcNovo.createOffer();
        await pcNovo.setLocalDescription(oferta);
        if (minhaSessao !== sessao) { try { pcNovo.close(); } catch { /* idem */ } return; }
        const agora = Date.now();
        const novoId = await t.criar({
          de: id.meuEmail, para: id.outroEmail, estado: "chamando",
          criadaEm: agora, atualizadaEm: agora,
          offer: { type: oferta.type, sdp: oferta.sdp }
        });
        if (minhaSessao !== sessao) { apagarDocDepois(t, novoId, 0); return; }
        const pcAntigo = pc;
        pc = pcNovo;
        chamada = { id: novoId, direcao: "saida" };
        remotoPronto = false;
        candidatosPendentes = [];
        unsubs.forEach(function (u) { try { u(); } catch { /* já fechado */ } });
        unsubs = [];
        const filaLocal = candidatosLocaisFila;
        candidatosLocaisFila = [];
        filaLocal.forEach(function (cand) {
          t.adicionarCandidato(novoId, cand).catch(function () {});
        });
        ouvirCandidatos(t, id);
        const unsub = t.ouvirChamada(novoId, function (doc) {
          if (minhaSessao !== sessao) return;
          aoAtualizarDocSaida(doc, id, t);
        }, function () { /* timeout de conectando segue valendo */ });
        if (typeof unsub === "function") unsubs.push(unsub);
        if (pcAntigo && pcAntigo !== pcNovo) { try { pcAntigo.close(); } catch { /* idem */ } }
        apagarDocDepois(t, idAntigo, 1500);
      } catch (e) {
        if (minhaSessao === sessao) falhaConexao(id, t);
      }
    })();
    return true;
  }
  async function atenderReconexao(doc, id, t) {
    // Nova chamada do mesmo par durante a conversa = reconexão:
    // responde nela (update aceita+answer, dentro da regra publicada)
    // e apaga a sala antiga. Sem tocar de novo, sem campo extra.
    const minhaSessao = sessao;
    const idAntigo = chamada ? chamada.id : null;
    statusEl.textContent = "Reconectando… 🌻";
    try {
      const pcNovo = criarPc(minhaSessao, id, t, iceCacheSync());
      if (streamLocal) {
        streamLocal.getTracks().forEach(function (track) { pcNovo.addTrack(track, streamLocal); });
      }
      const pcAntigo = pc;
      pc = pcNovo;
      chamada = { id: doc.id, direcao: "entrada", offer: doc.offer };
      remotoPronto = false;
      candidatosPendentes = [];
      unsubs.forEach(function (u) { try { u(); } catch { /* já fechado */ } });
      unsubs = [];
      ouvirCandidatos(t, id);
      await pc.setRemoteDescription({ type: doc.offer.type || "offer", sdp: doc.offer.sdp });
      remotoPronto = true;
      aplicarCandidatosPendentes();
      const resposta = await pc.createAnswer();
      await pc.setLocalDescription(resposta);
      if (minhaSessao !== sessao) return;
      await t.atualizar(doc.id, {
        estado: "aceita",
        answer: { type: resposta.type, sdp: resposta.sdp },
        atualizadaEm: Date.now()
      });
      const unsub = t.ouvirChamada(doc.id, function (d) {
        if (minhaSessao !== sessao) return;
        if (!d || d.estado === "encerrada") {
          if (estadoAtual === "conectando" || estadoAtual === "em-chamada") {
            encerrarLocal(transicao(estadoAtual, "encerrada"), "Chamada encerrada 🌻");
          }
        }
      }, function () { /* áudio aberto não cai por sinalização */ });
      if (typeof unsub === "function") unsubs.push(unsub);
      if (pcAntigo && pcAntigo !== pcNovo) { try { pcAntigo.close(); } catch { /* idem */ } }
      if (idAntigo && idAntigo !== doc.id) apagarDocDepois(t, idAntigo, 1500);
    } catch (e) { /* quem ligou tenta de novo ou encerra com aviso */ }
  }
  function armarTimeoutConectando(minhaSessao, id, t) {
    if (timerTimeout) clearTimeout(timerTimeout);
    timerTimeout = setTimeout(function () {
      if (minhaSessao !== sessao || estadoAtual !== "conectando") return;
      if (!tentarRestart(minhaSessao, id, t)) {
        falhaConexao(id, t);
      } else {
        // restart em andamento: nova janela para conectar
        armarTimeoutConectando(minhaSessao, id, t);
      }
    }, TIMEOUT_CONECTANDO_MS);
  }
  function ouvirCandidatos(t, id) {
    const unsub = t.ouvirCandidatos(chamada.id, function (cand) {
      if (!cand || cand.de === id.meuEmail || !cand.candidate) return;
      const init = {
        candidate: cand.candidate,
        sdpMid: cand.sdpMid != null ? cand.sdpMid : undefined,
        sdpMLineIndex: cand.sdpMLineIndex != null ? cand.sdpMLineIndex : undefined,
        usernameFragment: cand.usernameFragment != null ? cand.usernameFragment : undefined
      };
      if (pc && remotoPronto) pc.addIceCandidate(init).catch(function () {});
      else candidatosPendentes.push(init);
    }, function () { /* sinalização principal avisa o erro */ });
    if (typeof unsub === "function") unsubs.push(unsub);
  }
  function aplicarCandidatosPendentes() {
    if (!pc) return;
    const fila = candidatosPendentes;
    candidatosPendentes = [];
    fila.forEach(function (init) { pc.addIceCandidate(init).catch(function () {}); });
  }
  function pedirWakeLock() {
    if (!navigator.wakeLock || typeof navigator.wakeLock.request !== "function") return;
    navigator.wakeLock.request("screen").then(function (lock) {
      wakeLock = lock;
    }).catch(function () { /* sem wake lock: tela pode apagar */ });
  }
  function iniciarRelogio() {
    if (timerTempo) return;
    inicioConversa = Date.now();
    const tick = function () {
      const seg = Math.max(0, Math.floor((Date.now() - inicioConversa) / 1000));
      const mm = String(Math.floor(seg / 60) % 60).padStart(2, "0");
      const ss = String(seg % 60).padStart(2, "0");
      const hh = Math.floor(seg / 3600);
      tempoEl.textContent = hh ? hh + ":" + mm + ":" + ss : mm + ":" + ss;
    };
    tick();
    timerTempo = setInterval(tick, 500);
  }

  /* ---------- limpeza ---------- */
  function limparRecursos() {
    pararToque();
    if (timerRestart) clearTimeout(timerRestart);
    timerRestart = 0;
    restarts = 0;
    ultimoRestartSeq = 0;
    if (wakeLock) { try { wakeLock.release(); } catch { /* já solto */ } wakeLock = null; }
    if (timerTimeout) clearTimeout(timerTimeout);
    if (timerTempo) clearInterval(timerTempo);
    timerTimeout = 0;
    timerTempo = 0;
    unsubs.forEach(function (u) { try { u(); } catch { /* já fechado */ } });
    unsubs = [];
    candidatosPendentes = [];
    candidatosLocaisFila = [];
    remotoPronto = false;
    analisador = null;
    if (pc) { try { pc.close(); } catch { /* idem */ } pc = null; }
    if (streamLocal) {
      streamLocal.getTracks().forEach(function (track) { try { track.stop(); } catch { /* idem */ } });
      streamLocal = null;
    }
    audioRemoto.srcObject = null;
    mudo = false;
    btnMudo.setAttribute("aria-pressed", "false");
    btnMudo.querySelector(".chamada-btn-texto").textContent = "Mudo";
    btnSaida.hidden = true;
    retomarAmbiente();
  }
  function apagarDocDepois(t, idChamada, atrasoMs) {
    if (!t || !idChamada) return;
    setTimeout(function () {
      t.apagar(idChamada).catch(function () { /* outro aparelho limpa / expira */ });
    }, atrasoMs);
  }
  // Encerra localmente mostrando um estado final breve (ou fecha já).
  function encerrarLocal(estadoFinal, status) {
    sessao++;
    const t = transporte();
    const idChamada = chamada ? chamada.id : null;
    chamada = null;
    limparRecursos();
    if (estadoFinal === "idle") {
      definirEstado("idle", "");
      fecharTela();
      return;
    }
    definirEstado(estadoFinal, status);
    if (tela.hidden) {
      const id = identidade();
      mostrarTela(id ? id.outroNome : "", status);
    }
    focarPrincipal();
    if (timerFechar) clearTimeout(timerFechar);
    timerFechar = setTimeout(function () {
      if (estadoAtual === estadoFinal) { definirEstado("idle", ""); fecharTela(); }
    }, estadoFinal === "erro" ? 12000 : 3500);
    return { t: t, idChamada: idChamada };
  }
  function erroNaTela(mensagem) {
    encerrarLocal("erro", mensagem);
  }

  /* ---------- ligar (quem chama) ---------- */
  async function ligar() {
    if (destruido) return false;
    if (estadoAtual === "chamando" || estadoAtual === "recebendo"
        || estadoAtual === "conectando" || estadoAtual === "em-chamada") return false;
    const id = identidade();
    if (!id) {
      mostrarTela("Chamada de voz", "");
      erroNaTela("Entre com o e-mail do casal para ligar. A chamada é só entre Vitor e Lenara 🌻");
      return false;
    }
    const t = transporte();
    if (!t) {
      mostrarTela(id.outroNome, "");
      erroNaTela("A conexão com a nuvem ainda está subindo. Espere alguns segundos e tente de novo.");
      return false;
    }
    if (timerFechar) clearTimeout(timerFechar);
    sessao++;
    const minhaSessao = sessao;
    destravarAudio();
    definirEstado(transicao(estadoAtual, "ligar"), "Chamando " + id.outroNome + "… tocando 🌻");
    mostrarTela(id.outroNome, statusEl.textContent);
    focarPrincipal();
    pausarAmbiente();
    try {
      const promessaIceChamada = obterIceServers();
      streamLocal = await obterMidia();
      if (minhaSessao !== sessao) { pararStreamSolto(); return false; }
      aplicarMudo();
      vigiarMicrofone(minhaSessao);
      const iceServers = await promessaIceChamada;
      if (minhaSessao !== sessao) { pararStreamSolto(); return false; }
      pc = criarPc(minhaSessao, id, t, iceServers);
      streamLocal.getTracks().forEach(function (track) { pc.addTrack(track, streamLocal); });
      const oferta = await pc.createOffer();
      await pc.setLocalDescription(oferta);
      if (minhaSessao !== sessao) return false;
      const callId = await comRetryPermissao(function () {
        return t.criar({
          de: id.meuEmail,
          para: id.outroEmail,
          estado: "chamando",
          criadaEm: Date.now(),
          atualizadaEm: Date.now(),
          offer: { type: oferta.type, sdp: oferta.sdp }
        });
      });
      if (minhaSessao !== sessao) { apagarDocDepois(t, callId, 0); return false; }
      chamada = { id: callId, direcao: "saida" };
      if (typeof window.GaleriaPushAvisar === "function") {
        try {
          const r = window.GaleriaPushAvisar("call");
          if (r && r.then) r.then(function (res) {
            /* sent:0 = nenhum aparelho dela com notificação ativa: quem
               liga precisa saber, não esperar 45s no escuro. */
            if (res && res.sent === 0 && estadoAtual === "chamando") {
              erroNaTela("O celular dela está sem notificações da galeria ativadas — se o app estiver fechado, não vai tocar. Peça pra ela abrir o app e ativar em Configurações → Notificações.");
            }
          }).catch(function () {});
        } catch { /* push é extra */ }
      }
      regrasPendentes = false;
      aviso.hidden = true;
      atualizarRotuloBotao();
      // candidatos ICE que nasceram antes do doc existir saem agora
      const filaLocal = candidatosLocaisFila;
      candidatosLocaisFila = [];
      filaLocal.forEach(function (cand) {
        t.adicionarCandidato(callId, cand).catch(function () {});
      });
      ouvirCandidatos(t, id);
      const unsub = t.ouvirChamada(callId, function (doc) {
        if (minhaSessao !== sessao) return;
        aoAtualizarDocSaida(doc, id, t);
      }, function (e) {
        if (minhaSessao !== sessao) return;
        if (ehPermissaoNegada(e)) { marcarRegrasPendentes(); erroNaTela(msgRegras()); }
      });
      if (typeof unsub === "function") unsubs.push(unsub);
      iniciarToque(false);
      timerTimeout = setTimeout(function () {
        if (minhaSessao !== sessao || estadoAtual !== "chamando") return;
        apagarDocDepois(t, callId, 0);
        
        encerrarLocal(transicao(estadoAtual, "semResposta"),
          id.outroNome + " não atendeu agora. Tente de novo daqui a pouco 🌻");
      }, TIMEOUT_MS);
      return true;
    } catch (e) {
      if (minhaSessao !== sessao) return false;
      if (ehPermissaoNegada(e)) {
        marcarRegrasPendentes();
        erroNaTela(msgRegras());
      } else if (e && (e.name === "NotAllowedError" || e.name === "NotFoundError"
          || e.name === "SecurityError" || e.message === "sem-microfone")) {
        erroNaTela(mensagemErroMidia(e));
      } else {
        erroNaTela("Não consegui iniciar a chamada agora. Confira a internet e tente de novo.");
      }
      return false;
    }
  }
  function pararStreamSolto() {
    if (streamLocal) {
      streamLocal.getTracks().forEach(function (track) { try { track.stop(); } catch { /* idem */ } });
      streamLocal = null;
    }
  }
  async function aoAtualizarDocSaida(doc, id, t) {
    if (!doc) {
      if (estadoAtual === "chamando") {
        encerrarLocal(transicao(estadoAtual, "recusada"), id.outroNome + " recusou a chamada.");
      } else if (estadoAtual === "conectando" || estadoAtual === "em-chamada") {
        encerrarLocal(transicao(estadoAtual, "encerrada"), "Chamada encerrada 🌻");
      }
      return;
    }
    if (doc.estado === "aceita" && doc.answer && chamada && !chamada.aceitaOk && (estadoAtual === "chamando" || estadoAtual === "conectando" || estadoAtual === "em-chamada") && pc) {
      chamada.aceitaOk = true;
      pararToque();
      armarTimeoutConectando(sessao, id, t);
      definirEstado(estadoAtual === "chamando" ? transicao(estadoAtual, "aceita") : "conectando", "Conectando com " + id.outroNome + "… 🌻");
      try {
        await pc.setRemoteDescription({ type: doc.answer.type, sdp: doc.answer.sdp });
        remotoPronto = true;
        aplicarCandidatosPendentes();
      } catch {
        erroNaTela("A resposta da chamada veio inválida. Encerrem e liguem de novo.");
      }
    } else if (doc.estado === "recusada" && estadoAtual === "chamando") {
      const idChamada = chamada ? chamada.id : null;
      encerrarLocal(transicao(estadoAtual, "recusada"), id.outroNome + " recusou a chamada.");
      apagarDocDepois(t, idChamada, 500);
    } else if (doc.estado === "encerrada"
        && (estadoAtual === "chamando" || estadoAtual === "conectando" || estadoAtual === "em-chamada")) {
      const texto = estadoAtual === "chamando"
        ? id.outroNome + " não atendeu agora. Tente de novo daqui a pouco 🌻"
        : "Chamada encerrada 🌻";
      const evento = estadoAtual === "chamando" ? "semResposta" : "encerrada";
      const idChamada = chamada ? chamada.id : null;
      encerrarLocal(transicao(estadoAtual, evento), texto);
      apagarDocDepois(t, idChamada, 500);
    }
  }

  /* ---------- receber / atender / recusar ---------- */
  function aoReceberDoc(doc) {
    const id = identidade();
    if (!id || !doc || !doc.id) return;
    if (doc.para !== id.meuEmail || doc.de !== id.outroEmail) return;
    if (doc.estado !== "chamando" || !doc.offer || typeof doc.offer.sdp !== "string") return;
    const idade = Date.now() - (Number(doc.criadaEm) || 0);
    const t = transporte();
    if (idade > EXPIRA_MS || idade < -15000) {
      if (t) apagarDocDepois(t, doc.id, 0); // lixo expirado: limpa
      return;
    }
    prefetchIce();
    if (chamada && chamada.id === doc.id) return;
    if ((estadoAtual === "em-chamada" || estadoAtual === "conectando")
        && chamada && t) {
      atenderReconexao(doc, id, t);
      return;
    }
    if (estadoAtual !== "idle" && estadoAtual !== "recusada"
        && estadoAtual !== "sem-resposta" && estadoAtual !== "encerrada" && estadoAtual !== "erro") {
      // Os dois ligaram ao mesmo tempo: desempate determinístico pelo
      // e-mail menor mantém a própria sala; o maior abandona a sua e
      // atende a recebida. Sem isso os dois se recusavam.
      const glare = estadoAtual === "chamando" && chamada && chamada.direcao === "saida";
      if (glare && id.meuEmail > id.outroEmail) {
        const minhaId = chamada.id;
        if (t && minhaId) {
          apagarDocDepois(t, minhaId, 0);
          
        }
        sessao++;
        chamada = null;
        limparRecursos();
        definirEstado("idle", "");
        // cai para o toque normal da chamada recebida abaixo
      } else {
        // ocupado: recusa a segunda chamada sem derrubar a atual
        if (t) apagarDocDepois(t, doc.id, 0);
        return;
      }
    }
    if (timerFechar) clearTimeout(timerFechar);
    sessao++;
    const minhaSessao = sessao;
    chamada = { id: doc.id, direcao: "entrada", offer: doc.offer };
    definirEstado(transicao(estadoAtual, "receber"), id.outroNome + " está ligando para você 🌻");
    mostrarTela(id.outroNome, statusEl.textContent);
    focarPrincipal();
    pausarAmbiente();
    iniciarToque(true);
    // Escuta o doc enquanto toca: se quem ligou desistir, para na hora.
    if (t) {
      const unsub = t.ouvirChamada(doc.id, function (d) {
        if (minhaSessao !== sessao || estadoAtual !== "recebendo") return;
        if (!d || d.estado === "encerrada" || d.estado === "recusada") {
          encerrarLocal("idle", "");
        } else if (d.estado === "aceita") {
          encerrarLocal("idle", ""); // atendida em outro aparelho
        }
      }, function () { /* timeout continua sendo a rede de segurança */ });
      if (typeof unsub === "function") unsubs.push(unsub);
    }
    const restante = Math.max(3000, (Number(doc.criadaEm) || Date.now()) + TIMEOUT_MS - Date.now());
    timerTimeout = setTimeout(function () {
      if (minhaSessao !== sessao || estadoAtual !== "recebendo") return;
      if (t) {
        apagarDocDepois(t, doc.id, 0);
        apagarDocDepois(t, doc.id, 2000);
      }
      encerrarLocal(transicao(estadoAtual, "semResposta"), "");
    }, restante);
  }
  async function atender() {
    if (estadoAtual !== "recebendo" || !chamada) return false;
    const id = identidade();
    const t = transporte();
    if (!id || !t) { erroNaTela("A conexão caiu. Peça para ligarem de novo."); return false; }
    const minhaSessao = sessao;
    const callId = chamada.id;
    const oferta = chamada.offer;
    pararToque();
    destravarAudio();
    armarTimeoutConectando(minhaSessao, id, t);
    definirEstado(transicao(estadoAtual, "atender"), "Conectando com " + id.outroNome + "… 🌻");
    focarPrincipal();
    try {
      const promessaIceChamada = obterIceServers();
      streamLocal = await obterMidia();
      if (minhaSessao !== sessao) { pararStreamSolto(); return false; }
      aplicarMudo();
      vigiarMicrofone(minhaSessao);
      const iceServers = await promessaIceChamada;
      if (minhaSessao !== sessao) { pararStreamSolto(); return false; }
      pc = criarPc(minhaSessao, id, t, iceServers);
      streamLocal.getTracks().forEach(function (track) { pc.addTrack(track, streamLocal); });
      ouvirCandidatos(t, id);
      await pc.setRemoteDescription({ type: oferta.type || "offer", sdp: oferta.sdp });
      remotoPronto = true;
      aplicarCandidatosPendentes();
      const resposta = await pc.createAnswer();
      await pc.setLocalDescription(resposta);
      if (minhaSessao !== sessao) return false;
      await comRetryPermissao(function () {
        return t.atualizar(callId, {
          estado: "aceita",
          answer: { type: resposta.type, sdp: resposta.sdp },
          atualizadaEm: Date.now()
        });
      });
      const unsub = t.ouvirChamada(callId, function (doc) {
        if (minhaSessao !== sessao) return;
        if (!doc || doc.estado === "encerrada") {
          if (estadoAtual === "conectando" || estadoAtual === "em-chamada") {
            encerrarLocal(transicao(estadoAtual, "encerrada"), "Chamada encerrada 🌻");
            apagarDocDepois(t, callId, 500);
          }
        }
      }, function () { /* erro de sinalização não derruba o áudio já aberto */ });
      if (typeof unsub === "function") unsubs.push(unsub);
      return true;
    } catch (e) {
      if (minhaSessao !== sessao) return false;
      if (ehPermissaoNegada(e)) {
        marcarRegrasPendentes();
        erroNaTela(msgRegras());
      } else if (e && (e.name === "NotAllowedError" || e.name === "NotFoundError"
          || e.name === "SecurityError" || e.message === "sem-microfone")) {
        apagarDocDepois(t, callId, 0);
        
        erroNaTela(mensagemErroMidia(e));
      } else {
        erroNaTela("Não consegui atender agora. Peça para ligarem de novo.");
      }
      return false;
    }
  }
  function recusar() {
    if (estadoAtual !== "recebendo" || !chamada) return;
    const t = transporte();
    const callId = chamada.id;
    if (t) {
      apagarDocDepois(t, callId, 0);
       // tempo do outro lado ver "recusada"
    }
    encerrarLocal(transicao(estadoAtual, "recusar"), "");
  }

  /* ---------- encerrar (botão / API) ---------- */
  function encerrar() {
    if (estadoAtual === "recebendo") { recusar(); return; }
    if (estadoAtual === "idle") { fecharTela(); return; }
    if (estadoAtual === "recusada" || estadoAtual === "sem-resposta"
        || estadoAtual === "encerrada" || estadoAtual === "erro") {
      if (timerFechar) clearTimeout(timerFechar);
      definirEstado(transicao(estadoAtual, "fechar"), "");
      fecharTela();
      return;
    }
    const t = transporte();
    const callId = chamada ? chamada.id : null;
    const eraChamando = estadoAtual === "chamando";
    if (t && callId) {
      apagarDocDepois(t, callId, 0);
      
    }
    encerrarLocal(eraChamando ? transicao(estadoAtual, "cancelar") : transicao(estadoAtual, "encerrada"),
      eraChamando ? "" : "Chamada encerrada 🌻");
  }

  function aplicarMudo() {
    if (streamLocal) {
      streamLocal.getAudioTracks().forEach(function (track) { track.enabled = !mudo; });
    }
  }
  function vigiarMicrofone(minhaSessao) {
    if (!streamLocal) return;
    streamLocal.getAudioTracks().forEach(function (track) {
      track.onended = function () {
        if (minhaSessao !== sessao) return;
        if (estadoAtual === "em-chamada" || estadoAtual === "conectando") {
          statusEl.textContent = "O microfone parou neste aparelho 🎤 Confira a permissão e liguem de novo.";
        }
      };
    });
  }

  /* ---------- eventos da tela ---------- */
  btnAtender.addEventListener("click", function () { atender(); });
  btnRecusar.addEventListener("click", function () { recusar(); });
  btnEncerrar.addEventListener("click", function () { encerrar(); });
  btnMudo.addEventListener("click", function () {
    mudo = !mudo;
    if (streamLocal) {
      streamLocal.getAudioTracks().forEach(function (track) { track.enabled = !mudo; });
    }
    btnMudo.setAttribute("aria-pressed", mudo ? "true" : "false");
    btnMudo.querySelector(".chamada-btn-texto").textContent = mudo ? "Desmutar" : "Mudo";
    btnMudo.setAttribute("aria-label", mudo ? "Reativar o microfone" : "Silenciar o microfone");
    if (estadoAtual === "em-chamada") {
      statusEl.textContent = mudo ? "Microfone silenciado 🔇" : "Em chamada 🌻";
    }
  });
  btnSaida.addEventListener("click", function () {
    if (!saidasAudio.length || typeof audioRemoto.setSinkId !== "function") return;
    saidaAtual = (saidaAtual + 1) % saidasAudio.length;
    audioRemoto.setSinkId(saidasAudio[saidaAtual].deviceId).then(function () {
      statusEl.textContent = "Saída de áudio trocada 🔊";
    }).catch(function () {
      statusEl.textContent = "Este aparelho não deixou trocar a saída de áudio.";
    });
  });
  avisoFechar.addEventListener("click", function () { aviso.hidden = true; });
  tela.addEventListener("pointerdown", function () {
    if ((estadoAtual === "conectando" || estadoAtual === "em-chamada")
        && audioRemoto.srcObject && audioRemoto.paused) {
      const p = audioRemoto.play();
      if (p && p.then) p.then(function () {
        if (estadoAtual === "em-chamada" && !mudo) statusEl.textContent = "Em chamada 🌻";
      }).catch(function () {});
    }
  });
  // Arma o áudio no primeiro toque em qualquer lugar do app: sem isso
  // o toque de chamada recebida nasce mudo no iPhone.
  document.addEventListener("pointerdown", function armar() {
    garantirAudioCtx();
    document.removeEventListener("pointerdown", armar);
  });
  tela.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") { ev.preventDefault(); encerrar(); return; }
    if (ev.key !== "Tab") return;
    const visiveis = [btnAtender, btnRecusar, btnMudo, btnSaida, btnEncerrar]
      .filter(function (b) { return !b.hidden && b.offsetParent !== null; });
    if (!visiveis.length) return;
    const primeiro = visiveis[0];
    const ultimo = visiveis[visiveis.length - 1];
    if (ev.shiftKey && document.activeElement === primeiro) { ev.preventDefault(); ultimo.focus(); }
    else if (!ev.shiftKey && document.activeElement === ultimo) { ev.preventDefault(); primeiro.focus(); }
  });
  window.addEventListener("resize", function () {
    if (!tela.hidden) { dimensionarCanvas(); if (mqReduzido && mqReduzido.matches) desenharOndas(1200); }
  });
  window.addEventListener("pagehide", function () {
    if (chamada && (estadoAtual === "chamando" || estadoAtual === "conectando" || estadoAtual === "em-chamada")) {
      const t = transporte();
      if (t) apagarDocDepois(t, chamada.id, 0);
    }
    pararToque();
    pararStreamSolto();
  });

  /* ---------- arranque ---------- */
  function arrancar() {
    if (destruido) return;
    document.body.appendChild(tela);
    document.body.appendChild(aviso);
    montarBotaoChat();
    verificarSessao();
    timerSessao = setInterval(verificarSessao, 2000);
  }
  if (document.body) arrancar();
  else document.addEventListener("DOMContentLoaded", arrancar);

  window.GaleriaChamada = {
    ligar: ligar,
    encerrar: encerrar,
    estado: function () {
      const id = identidade();
      return {
        estado: estadoAtual,
        papel: id ? id.meuNome : "",
        outroNome: id ? id.outroNome : "",
        mudo: mudo,
        duracaoSeg: estadoAtual === "em-chamada" && inicioConversa
          ? Math.floor((Date.now() - inicioConversa) / 1000) : 0,
        turnAtivo: turnAtivo,
        ouvindoRecebidas: ouvindoRecebidas,
        regrasPendentes: regrasPendentes
      };
    },
    destruir: function () {
      destruido = true;
      sessao++;
      if (timerSessao) clearInterval(timerSessao);
      if (timerFechar) clearTimeout(timerFechar);
      pararListenerRecebidas();
      chamada = null;
      limparRecursos();
      pararOndas();
      if (tela.parentNode) tela.parentNode.removeChild(tela);
      if (aviso.parentNode) aviso.parentNode.removeChild(aviso);
      if (btnLigar && btnLigar.parentNode) btnLigar.parentNode.removeChild(btnLigar);
      estadoAtual = "idle";
    }
  };

  /* Gancho mínimo de teste: máquina pura + transporte/mídia falsos.
     Não expõe dado nenhum do casal. */
  window.__galeriaChamadaTest = {
    transicao: transicao,
    estados: Object.keys(TRANSICOES),
    injetarTransporte: function (t, identidadeFalsa) {
      transporteTeste = t || null;
      identidadeTeste = identidadeFalsa || null;
      proximaTentativaListener = 0;
      pararListenerRecebidas();
      verificarSessao();
    },
    injetarMidia: function (fn) { midiaTeste = typeof fn === "function" ? fn : null; },
    simularRecebida: function (doc) { aoReceberDoc(doc); },
    obterIceServers: obterIceServers,
    montarCandidato: montarCandidato,
    atender: atender,
    recusar: recusar
  };
})();
