/* Sincronização Galeria Lenara (Firebase) — projeto galeria-lenara, Spark.
   Auth Google + Firestore (photos, chat — coleções liberadas nas regras publicadas), onSnapshot em
   tempo real e fila offline (pendingSync) que reenvia sozinha ao voltar
   a conexão. SEM Storage (exigiria Blaze): fotos e stories de foto vão
   comprimidos (até ~900 KB) dentro do documento do Firestore.
   v70: vídeo (feed, story e chat, até 60 s / ~12 MB) vai em pedaços
   base64 na subcoleção chunks do próprio item; download sob demanda.
   v61 (frente sync): item recusado não trava a fila (fica "blocked" e os
   próximos seguem); exclusão (tombstone) vence edição offline; listener
   photos paginado (limit 300 + loadOlderPhotos); token sem rede abre o
   acervo local com aviso honesto; SDK vendor local primeiro, CDN depois.
   v62 (frente gate/sessão): geração de auth invalida callback assíncrono
   de sessão anterior (sair/trocar não reabre); token revogado/expirado
   religa o gate sem listen/flush; logout trava localmente mesmo se o
   signOut falhar na rede. Falta de rede com e-mail do casal verificado
   continua abrindo o acervo local (comportamento v61 preservado).
   v106 (novas publicações): listener que morre não fica morto — retry
   com backoff (5s→15s→45s→2min→5min, jitter, timer único, só visível
   e online), saúde por coleção só com snapshot do SERVIDOR
   (includeMetadataChanges; cache não diz "Sincronizado"), watchdog de
   60s reabrindo a coleção sem snapshot do servidor há 3 min,
   GaleriaSync.reconectar() para o banner, erros antes mudos viram
   status ⚠️ com código e loadOlderPhotos devolve
   "pagina"|"fim"|"sem-cursor"|"erro" buscando páginas até juntar
   itens visíveis (a parede de poesias não esconde publicação). */
"use strict";
(function () {
  var cfg = window.GALERIA_FIREBASE || {};
  var configured = !!(cfg.apiKey && cfg.projectId &&
    cfg.apiKey.indexOf("COLE_AQUI") === -1 &&
    cfg.projectId.indexOf("COLE_AQUI") === -1);
  var hooks = null, auth = null, db = null, user = null;
  var unsub = [], flushing = false, retriedCol = {}, listenGen = 0, listenDead = false, applyChain = Promise.resolve(), initPromise = null, loggingIn = false, switching = false, emailLinking = false;
  /* v57: tentativa atual de login. Se a janela do Google nunca responder
     (comum no PWA instalado do iPhone), depois de LOGIN_STALE_MS o botão
     volta a funcionar e respostas da tentativa velha são ignoradas. */
  /* v68: 10 s cancelava a janela do Google enquanto a pessoa ainda
     escolhia a conta/digitava a senha (segundo toque abria outro popup e
     derrubava o primeiro). 90 s dá tempo real de concluir. */
  var loginSeq = 0, loginStartedAt = 0, LOGIN_STALE_MS = 90000;
  var lastLinkEmail = "", lastLinkAt = 0;
  /* v62 (F2-01): geração da sessão. Cada onAuthStateChanged (entrar,
     sair, trocar de conta) e cada trava local incrementam authGen e
     trocam authUid. Callback assíncrono (getIdTokenResult, refresh de
     token, listen, flush, backup via getIdToken) captura {gen, uid} ao
     começar e só age se os dois continuarem os mesmos — resolução
     atrasada da sessão anterior é ignorada e nunca reabre o gate. */
  var authGen = 0, authUid = "";
  /* v62: enquanto sai/limpa sessão, onAuthStateChanged atrasado (ex.:
     init registrando o listener no meio do logout) não reabre o gate.
     Entrar de novo (login/trocar/link) limpa a flag. */
  var saindo = false;
  /* v106: saúde dos listeners por coleção. lastServerSnapAt SÓ anda com
     snapshot vindo do servidor (!metadata.fromCache): snapshot de cache
     prova que o aparelho tem acervo, não que a nuvem respondeu.
     listenAbertoEm dá o prazo inicial do watchdog (sem snapshot do
     servidor 3 min depois de abrir, reabre aquela coleção). */
  var lastServerSnapAt = { photos: 0, chat: 0 };
  var listenAbertoEm = { photos: 0, chat: 0 };
  var colDead = { photos: false, chat: false, extras: false };
  /* coleção parada de vez (permission-denied mesmo com token renovado
     2×): watchdog/eventos não reabrem; só reconectar()/novo login. */
  var colParada = { photos: false, chat: false, extras: false };
  var permissaoTentativas = {};
  var unsubCol = { photos: null, chat: null }, unsubExtra = [];
  var genCol = { photos: 0, chat: 0, extras: 0 };
  /* v106: retry de listener com backoff e timer ÚNICO. Pendentes são
     alvos ("photos"|"chat"|"extras") aguardando o timer ou a volta de
     visibilidade/conexão; listenRetryGen invalida timer de sessão ou
     de uma reabertura manual que já resolveu. */
  var LISTEN_BACKOFF_MS = [5000, 15000, 45000, 120000, 300000];
  var SNAP_STALE_MS = 3 * 60 * 1000, WATCHDOG_MS = 60 * 1000;
  var listenRetryTimer = null, listenRetryTentativas = {}, listenRetryGen = 0;
  var listenRetryPendente = {};
  var watchdogTimer = null, eventosSaude = false;

  function diag() {
    var u = auth && auth.currentUser;
    return "conta conectada" +
      ", verificado: " + (u ? String(!!u.emailVerified) : "?") +
      ", projeto: " + (cfg.projectId || "?");
  }
  /* v106: última sincronização COM O SERVIDOR (photos ou chat), em ms;
     0 se nenhuma nesta sessão. O banner usa para não prometer o que o
     cache local não prova. */
  function ultimaSyncServidorMs() {
    return Math.max(lastServerSnapAt.photos || 0, lastServerSnapAt.chat || 0);
  }
  function horaHHMM(ts) {
    var d = new Date(ts);
    return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
  }
  function status(text, seal, meta) {
    /* v106: status de sucesso/erro de sync carrega a última
       sincronização do servidor (HH:MM) quando houver — o syncInfo
       mostra texto e selo, e "sincronizado às 09:41" é conferível.
       Selo (2º argumento) não muda: banner decide pelo prefixo dele. */
    var ultima = ultimaSyncServidorMs();
    if (text && ultima &&
        /sincroniz|acervo|sem acesso|nuvem|fila|bloqueado|mais antigas|conversa antiga|reconectar/i.test(text) &&
        text.indexOf("Última sincronização do servidor") === -1)
      text += " Última sincronização do servidor às " + horaHHMM(ultima) + ".";
    if (hooks && hooks.onStatus) hooks.onStatus(text, seal, meta || {});
  }
  function erroLogin(e) {
    var code = (e && e.code) || "";
    var map = {
      "auth/popup-blocked": isIOS() ? "O iPhone bloqueou a janela do Google. Libere assim: Ajustes → Safari → desligue “Bloquear Pop-ups”. Depois volte e toque em Entrar com Google." : "O navegador bloqueou a janela do Google. Libere pop-ups para este site e toque de novo.",
      "auth/popup-closed-by-user": "A janela do Google fechou antes de concluir. Toque em “Usar outra conta” e escolha o e-mail certo; se fechar de novo, abra o link no Chrome (não no app instalado).",
      "auth/cancelled-popup-request": "Toque em “Usar outra conta” para concluir o login.",
      "auth/operation-not-supported-in-this-environment": "Este navegador não aceita esse tipo de login. Abra o link no Chrome atualizado.",
      "auth/unauthorized-continue-uri": "Endereço de retorno não autorizado no Firebase.",
      "auth/unauthorized-domain": "Este endereço ainda não está autorizado no Firebase. Confira em Authentication → Domínios autorizados: " + location.hostname,
      "auth/operation-not-allowed": "Esse tipo de login ainda não está ativado no console do Firebase (Authentication → método de login).",
      "auth/network-request-failed": "Sem internet para entrar. Confira a conexão e toque de novo.",
      "auth/web-storage-unsupported": "Este navegador bloqueou o armazenamento do login. Abra no Chrome/Safari, fora de aba anônima.",
      "auth/internal-error": "O Google não concluiu o login. Toque de novo; se repetir, feche e abra o app.",
      "auth/disallowed-useragent": "Abra esta página no Chrome para entrar. O login do Google não funciona dentro do WhatsApp/Instagram/Facebook.",
      "auth/user-cancelled": "Login cancelado. Toque em “Usar outra conta” e escolha o e-mail certo.",
      "auth/too-many-requests": "Muitas tentativas seguidas. Espere um minuto e toque de novo.",
      "auth/account-exists-with-different-credential": "Esse e-mail já entrou de outro jeito. Toque em “Usar outra conta” e escolha o e-mail certo.",
      "auth/credential-already-in-use": "Essa conta já está em uso. Toque em “Usar outra conta” e escolha o e-mail certo.",
      "auth/invalid-email": "Esse e-mail não parece válido. Confira e toque de novo.",
      "auth/missing-email": "Digite seu e-mail autorizado para receber o link.",
      "auth/invalid-action-code": "Esse link de e-mail já foi usado ou expirou. Peça um link novo em “Continuar com e-mail”.",
      "auth/expired-action-code": "Esse link de e-mail expirou. Peça um link novo em “Continuar com e-mail”.",
      "auth/quota-exceeded": "Muitos links pedidos seguidos. Espere alguns minutos e tente de novo."
    };
    return "⚠️ " + (map[code] || "Não consegui entrar. Toque em “Usar outra conta” e escolha o e-mail certo.") + (code ? " (código: " + code + ")" : "");
  }
  function isStandalone() {
    return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
      window.navigator.standalone === true;
  }
  function isIOS() {
    return /iPhone|iPad|iPod/i.test(navigator.userAgent || "") ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); // iPadOS se diz Mac
  }
  /* Safari (iPhone/Mac) particiona o armazenamento: o login por
     redirecionamento com authDomain em firebaseapp.com volta SEM usuário.
     Por isso o plano B automático (redirect) só vale fora do Safari. */
  function isSafariEngine() {
    var ua = navigator.userAgent || "";
    return isIOS() || (/Safari/i.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Edg|Android/i.test(ua));
  }
  function canRedirectFallback(e) {
    var code = (e && e.code) || "";
    return !isSafariEngine() && !isInAppBrowser() &&
      (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment");
  }
  function isInAppBrowser() {
    return /WhatsApp|Instagram|FBAN|FBAV|FB_IAB|FBIOS|Messenger|Line\/|MicroMessenger|; wv\)|Telegram|TikTok/i
      .test(navigator.userAgent || "");
  }
  function isMobileOrInstalled() {
    return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "") || isStandalone();
  }
  /* v61: cada script do SDK tem prazo (8s). Sem prazo, um CDN/vendor que
     trava sem dar erro deixava o app esperando para sempre (A3-003). */
  var SDK_TIMEOUT_MS = 8000;
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      var timer = setTimeout(function () {
        s.onload = s.onerror = null;
        if (s.parentNode) s.parentNode.removeChild(s);
        var err = new Error("tempo esgotado carregando " + src);
        err.code = "local/sdk-timeout"; reject(err);
      }, SDK_TIMEOUT_MS);
      s.src = src;
      s.onload = function () { clearTimeout(timer); resolve(); };
      s.onerror = function () {
        clearTimeout(timer);
        var err = new Error("falha carregando " + src);
        err.code = "local/sdk-load"; reject(err);
      };
      document.head.appendChild(s);
    });
  }
  /* v61: contrato com a frente do HTML/SW — SDK compat 10.12.2 vendor
     local em ../vendor/ primeiro (mesmo ?v=107 do precache), CDN gstatic
     só como reserva se o arquivo local faltar/falhar. ATENÇÃO: se a CSP
     da página não listar www.gstatic.com em script-src, o navegador
     bloqueia a reserva CDN e só o vendor funciona (ver relatório). */
  async function loadSdkPart(file, pronto) {
    if (pronto()) return;
    try {
      await loadScript("../vendor/" + file + "?v=107");
      if (pronto()) return;
      throw { code: "local/sdk-missing" };
    } catch (eVendor) {
      await loadScript("https://www.gstatic.com/firebasejs/10.12.2/" + file);
      if (!pronto()) {
        var err = new Error("SDK carregou sem expor " + file);
        err.code = "local/sdk-missing"; throw err;
      }
    }
  }
  async function loadSdk() {
    /* v57: não recarrega o que já veio (recarregar o app-compat zera o firebase global) */
    await loadSdkPart("firebase-app-compat.js", function () { return !!window.firebase; });
    /* v72: App Check é parte OPCIONAL e NÃO-FATAL. Só é buscado se houver
       site key na config; se vendor e CDN falharem, o app segue sem App
       Check (em monitor é inofensivo; depois de enforce vira sync recusado
       com item "blocked", nunca login quebrado nem acervo local fechado). */
    if (appCheckKey()) await carregarAppCheck(); // nunca lança
    await loadSdkPart("firebase-auth-compat.js", function () { return !!(window.firebase && window.firebase.auth); });
    await loadSdkPart("firebase-firestore-compat.js", function () { return !!(window.firebase && window.firebase.firestore); });
  }
  /* v67: SHA-256 SÍNCRONO em JS puro. coupleOk() é chamado de forma
     síncrona no gate, flush, listen, clearOldSession e link do e-mail;
     crypto.subtle.digest é assíncrono (Promise) e obrigaria a reescrever
     todos esses caminhos. Entrada: texto -> bytes UTF-8 (TextEncoder,
     com encode manual de reserva). Saída: hex minúsculo de 64 chars. */
  var SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  function utf8Bytes(str) {
    if (typeof TextEncoder === "function") return Array.from(new TextEncoder().encode(str));
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.codePointAt(i);
      if (c > 0xffff) i++; // par substituto consumido junto
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | c >> 6, 0x80 | c & 63);
      else if (c < 0x10000) out.push(0xe0 | c >> 12, 0x80 | c >> 6 & 63, 0x80 | c & 63);
      else out.push(0xf0 | c >> 18, 0x80 | c >> 12 & 63, 0x80 | c >> 6 & 63, 0x80 | c & 63);
    }
    return out;
  }
  function sha256Hex(str) {
    var bytes = utf8Bytes(String(str == null ? "" : str));
    var bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    /* comprimento em bits, 64 bits big-endian (parte alta cabe em 32) */
    var hi = Math.floor(bitLen / 0x100000000), lo = bitLen >>> 0;
    bytes.push(hi >>> 24 & 255, hi >>> 16 & 255, hi >>> 8 & 255, hi & 255,
               lo >>> 24 & 255, lo >>> 16 & 255, lo >>> 8 & 255, lo & 255);
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var W = new Array(64);
    var rotr = function (x, n) { return (x >>> n) | (x << (32 - n)); };
    for (var off = 0; off < bytes.length; off += 64) {
      for (var t = 0; t < 64; t++) {
        if (t < 16) {
          var j = off + t * 4;
          W[t] = (bytes[j] << 24 | bytes[j + 1] << 16 | bytes[j + 2] << 8 | bytes[j + 3]) | 0;
        } else {
          var s0 = rotr(W[t - 15], 7) ^ rotr(W[t - 15], 18) ^ (W[t - 15] >>> 3);
          var s1 = rotr(W[t - 2], 17) ^ rotr(W[t - 2], 19) ^ (W[t - 2] >>> 10);
          W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
        }
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (var r = 0; r < 64; r++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + SHA_K[r] + W[r]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    return H.map(function (x) { return ("00000000" + (x >>> 0).toString(16)).slice(-8); }).join("");
  }
  function normEmail(email) { return String(email || "").trim().toLowerCase(); }
  /* v67: índice do e-mail no casal (0 = Vitor, 1 = Lenara) ou -1.
     Com coupleEmailHashes na config, compara o SHA-256 do e-mail
     normalizado (só itens hex de 64). Sem hashes, fallback legado em
     claro (coupleEmails: fixtures de teste e rollback). Posições são
     preservadas para o papel bater com a ordem da config. */
  /* v68: aceita hash OU claro (transição: a config voltou a trazer
     coupleEmails junto dos hashes). Hash é conferido primeiro; se não
     bater, tenta a lista em claro. Posição continua sendo o papel. */
  function coupleIndex(email) {
    var e = normEmail(email);
    if (!e) return -1;
    var hashes = Array.isArray(cfg.coupleEmailHashes) ? cfg.coupleEmailHashes : [];
    if (hashes.length) {
      var h = sha256Hex(e);
      for (var i = 0; i < hashes.length; i++) {
        var x = String(hashes[i] || "").trim().toLowerCase();
        if (/^[0-9a-f]{64}$/.test(x) && x === h) return i;
      }
    }
    var list = Array.isArray(cfg.coupleEmails) ? cfg.coupleEmails : [];
    for (var k = 0; k < list.length; k++) {
      var le = normEmail(list[k]);
      if (le && le.indexOf("exemplo.com") === -1 && le === e) return k;
    }
    return -1;
  }
  function coupleOk(email) {
    return coupleIndex(email) !== -1;
  }
  function coupleRole(email) {
    var i = coupleIndex(email);
    return i === 0 ? "Vitor" : i === 1 ? "Lenara" : "";
  }
  /* v72: App Check (reCAPTCHA Enterprise, score-based, grátis até 10 mil
     avaliações/mês) — FAIL-OPEN e DESLIGADO POR PADRÃO.
     - Só ativa com cfg.appCheckSiteKey preenchido em firebase-config.js
       (Key ID público da chave reCAPTCHA Enterprise; NÃO é segredo — no
       fluxo Enterprise não existe secret key). Vazio/ausente = no-op total,
       comportamento v71 intacto; config velha em cache (sem o campo) idem.
     - O SDK (vendor/firebase-app-check-compat.js 10.12.2) NÃO vai como
       <script> fixo no HTML: carregado e não ativado, ele se registra e o
       Firestore passa a pedir token a um App Check sem activate()
       ("use-before-activation") — risco de quebrar o sync da v72 sem chave.
       Por isso só é BUSCADO quando há site key (vendor precacheado no sw.js,
       CDN gstatic de reserva, mesma versão), e o auth()/firestore() espera
       essa carga para o activate() vir antes deles. Falhou a carga: segue
       sem App Check (fail-open).
     - activate() é síncrono: o token é buscado em segundo plano e anexado
       sozinho às requisições do Firestore. Nunca getToken() no caminho do
       login, nunca await de App Check no clique do popup.
     - Qualquer exceção é engolida: App Check nunca derruba login, acervo
       local nem fila offline. Quem decide é o servidor, e só depois do
       "Enforce" no console (só Firestore; nunca Authentication).
     - Token de depuração NUNCA no código publicado (seria bypass). */
  var appCheckAtivo = false;
  var appCheckCarga = null;
  var appCheckDesistiu = false;
  function appCheckKey() {
    var k = cfg && cfg.appCheckSiteKey;
    return typeof k === "string" && /^[A-Za-z0-9_-]{20,64}$/.test(k.trim()) ? k.trim() : "";
  }
  function appCheckSdkPronto() {
    return !!(window.firebase && typeof window.firebase.appCheck === "function");
  }
  /* Precisa esperar o SDK antes de criar auth/firestore? Só com key válida,
     ainda não ativado, SDK ausente e sem ter desistido da carga. */
  function esperandoAppCheck() {
    return !!appCheckKey() && !appCheckAtivo && !appCheckDesistiu && !appCheckSdkPronto();
  }
  /* Carga única (promessa compartilhada), nunca rejeita. */
  function carregarAppCheck() {
    if (!appCheckCarga) {
      appCheckCarga = loadSdkPart("firebase-app-check-compat.js", appCheckSdkPronto)
        .catch(function () { /* vendor e CDN falharam: segue sem App Check */ })
        .then(function () {
          if (!appCheckSdkPronto()) appCheckDesistiu = true;
          ensureAuthSync();
        });
    }
    return appCheckCarga;
  }
  function ativarAppCheck() {
    if (appCheckAtivo) return true;
    try {
      var key = appCheckKey();
      var fb = window.firebase;
      if (!key || !fb || typeof fb.appCheck !== "function" ||
          typeof fb.appCheck.ReCaptchaEnterpriseProvider !== "function") return false;
      fb.appCheck().activate(new fb.appCheck.ReCaptchaEnterpriseProvider(key), true);
      appCheckAtivo = true;
    } catch (e) {
      /* "já ativado" (outra aba/HMR) também cai aqui: marca e segue */
      if (e && /already|activated/i.test(String(e.message || e.code || ""))) appCheckAtivo = true;
    }
    return appCheckAtivo;
  }
  /* SDK carregado no HTML: auth pronto já na abertura, para a janela do
     Google abrir no MESMO toque (iPhone bloqueia popup após await). */
  function ensureAuthSync() {
    if (auth && db) return true;
    /* v67: em frame alheio nem inicializa o Firebase (sem restaurar sessão) */
    if (framed()) return false;
    if (!configured || !window.firebase) return false;
    /* v72: com site key e SDK do App Check ainda não carregado, NÃO cria
       auth/firestore agora (activate() tem que vir antes); dispara a carga
       e tenta de novo quando ela terminar. Sem key: passa direto (v71). */
    if (esperandoAppCheck()) { carregarAppCheck(); return false; }
    try {
      if (!window.firebase.apps.length) window.firebase.initializeApp(cfg);
      /* v72: App Check ANTES do primeiro auth()/firestore() (exigência do
         SDK), 1× só, síncrono, sem esperar nada (popup do Google no mesmo toque). */
      ativarAppCheck();
      /* v57: só guarda os dois juntos; antes, auth pronto com db nulo
         (script do Firestore falhou) fazia listen() quebrar depois. */
      var a = window.firebase.auth();
      var d = window.firebase.firestore();
      auth = a; db = d;
      return true;
    } catch (e) { return false; }
  }
  ensureAuthSync();
  function notifyAuth(email, authorized) {
    if (hooks && hooks.onAuth) hooks.onAuth(email || "", !!authorized);
  }
  /* v62: derruba listeners e invalida snapshot/paginação da sessão que
     acabou (listenGen novo faz callback atrasado cair no guard). Os
     cursores de paginação também zeram: página da conta anterior não
     pode ser aplicada na conta seguinte (F2-09). */
  function atualizarListenDead() {
    listenDead = !!(colDead.photos || colDead.chat || colDead.extras);
  }
  /* v106: cancela o retry pendente (timer + alvos) e invalida o
     callback dele pela geração — sessão nova/reabertura manual nunca
     é atropelada por um timer velho. Não zera o contador de backoff:
     quem zera é snapshot do servidor, reconectar() ou sessão nova. */
  function cancelarRetryListen() {
    listenRetryGen++;
    if (listenRetryTimer) { clearTimeout(listenRetryTimer); listenRetryTimer = null; }
    listenRetryPendente = {};
  }
  function pararListeners() {
    listenGen++;
    genCol.photos++; genCol.chat++; genCol.extras++;
    cancelarRetryListen();
    listenRetryTentativas = {};
    permissaoTentativas = {};
    colDead = { photos: false, chat: false, extras: false };
    colParada = { photos: false, chat: false, extras: false };
    atualizarListenDead();
    lastServerSnapAt = { photos: 0, chat: 0 };
    listenAbertoEm = { photos: 0, chat: 0 };
    unsub.forEach(function (fn) { try { fn(); } catch (e) {} });
    unsub = [];
    unsubCol = { photos: null, chat: null }; unsubExtra = [];
    chatCursor = null; chatHasMore = true;
    photosCursor = null; photosHasMore = true;
    retriedCol = {};
  }
  /* Nova sessão (ou nenhuma): invalida tudo que estava pendente. */
  function novaGeracaoAuth(uid) {
    authGen++;
    authUid = uid || "";
    return authGen;
  }
  /* O callback ainda pertence à sessão atual? Exige geração E uid E o
     usuário autorizado corrente — estado local forjado (sem usuário do
     Firebase, fora do casal ou não verificado) nunca passa aqui. */
  function geracaoAtual(gen, uid) {
    return !!uid && gen === authGen && uid === authUid &&
      !!user && user.uid === uid && coupleOk(user.email) &&
      user.emailVerified !== false &&
      (!auth || !auth.currentUser || auth.currentUser.uid === uid);
  }
  /* v62 (F2-02/F2-08): classifica erro de token. "revogado" = sessão
     morta de verdade (expirada, desabilitada, token inválido, negado
     por auth) — trava o gate mesmo com o aparelho offline. "rede" =
     falta de conexão — com e-mail do casal verificado, o acervo local
     abre com aviso (v61). Erro desconhecido só conta como rede se o
     aparelho estiver offline; online, sessão não confirmada trava. */
  var CODIGOS_TOKEN_REVOGADO = [
    "auth/user-token-expired", "auth/user-disabled", "auth/invalid-user-token",
    "auth/user-not-found", "auth/user-mismatch", "auth/invalid-credential",
    "auth/requires-recent-login", "permission-denied", "unauthenticated"
  ];
  var CODIGOS_TOKEN_REDE = [
    "auth/network-request-failed", "auth/timeout", "unavailable",
    "deadline-exceeded", "local/sdk-timeout", "local/sdk-load"
  ];
  function classificarErroToken(e) {
    var code = String((e && e.code) || "");
    if (CODIGOS_TOKEN_REVOGADO.indexOf(code) !== -1) return "revogado";
    if (CODIGOS_TOKEN_REDE.indexOf(code) !== -1) return "rede";
    return "outro";
  }
  /* Decisão pura (testável): "local" abre/mantém o acervo do aparelho;
     "travar" religa o gate. */
  function decisaoErroToken(e, onLine) {
    var tipo = classificarErroToken(e);
    if (tipo === "revogado") return "travar";
    if (tipo === "rede") return "local";
    return onLine === false ? "local" : "travar";
  }
  /* v62: religa o gate já — invalida a geração (pendentes morrem),
     para listeners, zera o usuário autorizado e notifica desautorizado
     SEM e-mail. Não apaga fotos/textos locais (decisão do dono) e não
     chama listen/flush. A sessão do Firebase, se ainda existir, fica
     para Trocar de conta/Sair funcionarem. */
  function travarGate(mensagem, selo) {
    novaGeracaoAuth("");
    user = null;
    pararListeners();
    notifyAuth("", false);
    if (mensagem) status(mensagem, selo || "🔐 Entrar");
  }
  var MSG_SESSAO_EXPIRADA = "🔐 Sua sessão expirou ou foi encerrada. Entre de novo com a conta autorizada para abrir a galeria — o que está guardado neste aparelho não foi apagado.";
  var MSG_SEM_REDE_LOCAL = "📴 Sem internet agora: seu acervo guardado neste aparelho está aberto. A sincronização volta sozinha ao reconectar.";
  /* v61 (P0): gravador de áudio guarda mime com parâmetros
     ("audio/webm;codecs=opus", "audio/mp4;codecs=...") e a regra do
     Firestore recusava — um áudio recusado travava a fila inteira.
     Para a nuvem vai só o tipo base; o item local não é alterado. */
  function normalizeMime(mime) {
    var base = String(mime || "").split(";")[0].trim().toLowerCase();
    var syn = { "audio/mp3": "audio/mpeg", "audio/x-m4a": "audio/mp4", "audio/m4a": "audio/mp4",
      "image/jpg": "image/jpeg", "image/pjpeg": "image/jpeg",   "application/x-pdf": "application/pdf", "text/x-markdown": "text/markdown" };
    return syn[base] || base;
  }
  function cleanForRemote(item) {
    var out = {};
    ["id","type","caption","text","place","date","author","favorite",
     "deleted","mediaType","lat","lng","expiresAt","createdAt","updatedAt","thumb","targetId","readBy","seenAt",
     "dataUrl","mime","favBy","bio","spotifyUrl","spotifyTitle","musicIdx","archived","hideLikes","commentsOff","pinned","pinnedAt","carouselId","carouselIndex","replyTo","replyText","replyAuthor","kind","durationMs","fileName","fileSize",
     /* v60: vínculo da resposta e emoji da reação (sem eles o outro aparelho recebe um comentário solto ou uma reação vazia) */
     "parentId","emoji",
     /* v70: manifesto do vídeo (os bytes vão em photos|chat/{id}/chunks/NNNN) */
     "videoChunks","videoReady"].forEach(function (k) {
       if (item[k] !== undefined) out[k] = item[k];
     });
    if (out.mime !== undefined) out.mime = normalizeMime(out.mime);
    return out;
  }
  /* v64: rede de segurança para item legado/importado grande demais —
     recomprime só o necessário para caber no documento (1 MiB), na
     mesma escada máxima do app.js (até 3200 px, q0.92 → 0.82, teto de
     880 mil caracteres). Foto nova já nasce dentro do teto e passa
     intacta (sem recompressão). Antes descia até 480 px/q0.35. */
  var MAX_DOC_IMAGE = 880 * 1024;
  var MAX_DOC_MEDIA = 940 * 1024; // dataUrl + thumb (regras: 950 mil)
  function compressDataUrl(dataUrl) {
    return new Promise(function (resolve, reject) {
      if (!dataUrl || dataUrl.length <= MAX_DOC_IMAGE) return resolve(dataUrl || "");
      var img = new Image();
      img.onload = function () {
        var sides = [3200, 2560, 2304, 2048, 1920, 1792, 1600, 1400, 1200, 1000, 800, 640];
        var qualities = [0.92, 0.9, 0.88, 0.86, 0.84, 0.82, 0.72, 0.62, 0.5];
        for (var i = 0; i < sides.length; i++) {
          var scale = Math.min(1, sides[i] / Math.max(img.width, img.height));
          var canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          var ctx = canvas.getContext("2d");
          ctx.fillStyle = "#fff8e6";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          for (var q = 0; q < qualities.length; q++) {
            var out = canvas.toDataURL("image/jpeg", qualities[q]);
            if (out.length <= MAX_DOC_IMAGE) return resolve(out);
          }
        }
        var last = canvas.toDataURL("image/jpeg", 0.35);
        if (last.length <= MAX_DOC_IMAGE) return resolve(last);
        var err = new Error("foto grande demais para sincronizar");
        err.code = "local/too-large"; reject(err);
      };
      img.onerror = function () {
        var err = new Error("não consegui ler a foto guardada");
        err.code = "local/decode"; reject(err);
      };
      img.src = dataUrl;
    });
  }
  async function prepareForRemote(item) {
    var data = cleanForRemote(item);
    /* v61: cinto e suspensório do P0 — mime sem ";codecs=..." também aqui */
    if (data.mime !== undefined) data.mime = normalizeMime(data.mime);
    /* Áudio/arquivo NUNCA passam pelo compressor de imagem (apagaria o conteúdo).
       Mídia já sincronizada não re-sobe no "visto" (readBy): só os campos leves. */
    if (item.mediaSynced && !item.deleted && (item.kind === "audio" || item.mediaType === "file" || item.mediaType === "image") && item.type === "chat") {
      delete data.dataUrl; delete data.thumb; delete data.mime; /* v107: mime solto descasa do remoto */
    } else if (item.deleted) {
      /* v59: exclusão não deixa legenda/texto/lugar na nuvem. */
      data.dataUrl = ""; data.thumb = ""; data.caption = ""; data.text = "";
      data.place = ""; data.lat = null; data.lng = null; data.replyText = ""; data.bio = "";
      /* v60: tombstone de resposta/reação não guarda emoji nem vínculo na nuvem */
      data.emoji = ""; data.parentId = ""; data.replyAuthor = "";
      /* v70: tombstone de vídeo limpa o manifesto e guarda SÓ o número de
         pedaços (videoChunks), para qualquer aparelho conseguir limpar
         os chunks depois. */
      if (item.mediaType === "video" || item.videoChunks) {
        data.videoReady = false; data.mime = ""; data.fileName = ""; data.fileSize = 0; data.durationMs = 0;
        data.videoChunks = item.videoChunks || item.videoUploaded || 0;
      }
    } else if (item.mediaType === "video") {
      /* v70: vídeo nunca vai em dataUrl (só a capa em thumb). Aparelho que
         ainda não tem o vídeo pronto na nuvem não manda videoReady/
         videoChunks: um "false" velho não desvira o "true" de quem subiu. */
      data.dataUrl = "";
      if (!item.videoReady) { delete data.videoReady; delete data.videoChunks; }
    } else if (data.dataUrl && item.kind !== "audio" && item.mediaType !== "file") {
      data.dataUrl = await compressDataUrl(data.dataUrl);
      /* v107: recomprimiu p/ JPEG — mime acompanha a cabeça (regra 703) */
      if (/^data:image\/jpeg;base64,/.test(data.dataUrl || "")) data.mime = "image/jpeg";
    }
    /* thumb pequena já cabe; se estourar junto, a foto principal basta */
    if (data.thumb && data.dataUrl &&
        data.thumb.length + data.dataUrl.length > MAX_DOC_MEDIA) data.thumb = "";
    var total = (data.dataUrl || "").length + (data.thumb || "").length;
    /* v57: mede o documento inteiro em bytes UTF-8 (legenda/texto com acento
       também contam), para não bater no limite de 1 MiB do Firestore. */
    var bytes = total;
    try { bytes = new Blob([JSON.stringify(data)]).size; } catch (e) {}
    if (total > MAX_DOC_MEDIA || bytes > 1000000) {
      var err = new Error("item grande demais para sincronizar (" + Math.round(Math.max(total, bytes) / 1024) + " KB)");
      err.code = "local/too-large"; throw err;
    }
    return data;
  }
  /* ---------------- v70: vídeo em pedaços (chunks) ----------------
     Sem Storage (Blaze): o arquivo vai em base64 em documentos da
     SUBCOLEÇÃO do item pai — photos/{id}/chunks/NNNN ou
     chat/{id}/chunks/NNNN. As regras publicadas (photos|chat/{document=**})
     já cobrem a subcoleção; coleção nova de topo seria negada.
     Pedaço: até 800 mil caracteres base64 (600 mil bytes) por documento,
     bem abaixo de 1 MiB; no máximo 20 pedaços (12 MB de arquivo).
     Ordem: pedaços primeiro (retomável pelo progresso local
     videoUploaded, que NÃO sincroniza), pai por último com
     videoReady:true. Quem baixa confere índice, contagem e tamanho
     total antes de tocar. Hash não é usado: a trava é login + regras. */
  var VIDEO_CHUNK_CHARS = 800000;
  var VIDEO_CHUNK_BYTES = VIDEO_CHUNK_CHARS / 4 * 3; // 600.000
  var VIDEO_MAX_CHUNKS = 20;
  var VIDEO_MAX_BYTES = VIDEO_CHUNK_BYTES * VIDEO_MAX_CHUNKS; // 12.000.000
  var VIDEO_MIMES = ["video/mp4", "video/webm"];
  var VIDEO_CHUNK_TIMEOUT_MS = 60000;
  function chunkId(i) { return ("000" + i).slice(-4); }
  function videoChunkCount(size) { return Math.ceil((size || 0) / VIDEO_CHUNK_BYTES); }
  function erroVideo(code, msg, idx) {
    var e = new Error(msg); e.code = code; if (idx !== undefined) e.idx = idx; return e;
  }
  /* Base64 de um pedaço do Blob (sem o prefixo data:). */
  function pedacoVideoB64(blob, i) {
    return new Promise(function (resolve, reject) {
      var parte = blob.slice(i * VIDEO_CHUNK_BYTES, (i + 1) * VIDEO_CHUNK_BYTES);
      var r = new FileReader();
      r.onload = function () {
        var s = String(r.result || ""), v = s.indexOf(",");
        resolve(v >= 0 ? s.slice(v + 1) : "");
      };
      r.onerror = function () { reject(erroVideo("local/video-read", "não consegui ler o vídeo guardado")); };
      r.readAsDataURL(parte);
    });
  }
  function base64ParaBytes(b64) {
    var bin = atob(b64), out = new Uint8Array(bin.length);
    for (var k = 0; k < bin.length; k++) out[k] = bin.charCodeAt(k);
    return out;
  }
  /* Manifesto remoto confiável antes de baixar um byte sequer. */
  function videoManifestoOk(item) {
    if (!item || item.mediaType !== "video" || item.deleted || item.videoReady !== true) return false;
    var n = item.videoChunks, size = item.fileSize;
    if (VIDEO_MIMES.indexOf(normalizeMime(item.mime)) === -1) return false;
    if (typeof n !== "number" || Math.floor(n) !== n || n < 1 || n > VIDEO_MAX_CHUNKS) return false;
    if (typeof size !== "number" || Math.floor(size) !== size || size < 1 || size > VIDEO_MAX_BYTES) return false;
    return (n - 1) * VIDEO_CHUNK_BYTES < size && size <= n * VIDEO_CHUNK_BYTES;
  }
  /* Remonta o vídeo a partir dos documentos de chunk (qualquer ordem,
     duplicado tolerado). Faltante/corrompido/tamanho errado = erro com
     código e índice — nunca entrega vídeo quebrado em silêncio. */
  function montarVideo(docs, total, fileSize, mime) {
    mime = normalizeMime(mime);
    if (VIDEO_MIMES.indexOf(mime) === -1) throw erroVideo("video/mime", "formato de vídeo não aceito");
    if (!(total >= 1 && total <= VIDEO_MAX_CHUNKS)) throw erroVideo("video/manifesto", "número de pedaços inválido");
    var porIdx = {};
    (docs || []).forEach(function (d) {
      if (!d || typeof d.idx !== "number" || d.id !== chunkId(d.idx)) return;
      if (typeof d.data !== "string" || !d.data.length || d.data.length > VIDEO_CHUNK_CHARS || d.data.length % 4) return;
      if (!porIdx[d.idx]) porIdx[d.idx] = d;
    });
    var partes = [], soma = 0;
    for (var i = 0; i < total; i++) {
      var d = porIdx[i];
      if (!d) throw erroVideo("video/chunk-faltando", "falta o pedaço " + (i + 1) + " de " + total, i);
      var bytes;
      try { bytes = base64ParaBytes(d.data); }
      catch (e) { throw erroVideo("video/chunk-corrompido", "pedaço " + (i + 1) + " corrompido", i); }
      if (i < total - 1 && bytes.length !== VIDEO_CHUNK_BYTES)
        throw erroVideo("video/chunk-corrompido", "pedaço " + (i + 1) + " com tamanho errado", i);
      soma += bytes.length; partes.push(bytes);
    }
    if (soma !== fileSize) throw erroVideo("video/tamanho", "vídeo incompleto (" + soma + " de " + fileSize + " bytes)");
    return new Blob(partes, { type: mime });
  }
  function comPrazoSync(p, ms) {
    var t = null;
    return Promise.race([p, new Promise(function (_, rej) {
      t = setTimeout(function () { rej(erroVideo("deadline-exceeded", "a nuvem demorou demais")); }, ms);
    })]).then(function (v) { clearTimeout(t); return v; }, function (e) { clearTimeout(t); throw e; });
  }
  function chunksRef(col, id) { return db.collection(col).doc(id).collection("chunks"); }
  /* Sobe os pedaços que faltam (a partir de item.videoUploaded). Devolve
     "ok" | "pausado" (item pequeno chegou na fila: cede a vez, mantém o
     progresso) | "excluido" (apagado no meio) | "sessao" (sessão trocou). */
  async function enviarChunksVideo(item, col, sessaoAtual, deveCeder) {
    var total = videoChunkCount(item.blob && item.blob.size);
    if (total < 1 || total > VIDEO_MAX_CHUNKS)
      throw erroVideo("local/too-large", "vídeo maior que o limite (" + Math.round(VIDEO_MAX_BYTES / 1e6) + " MB)");
    if (item.videoChunks !== total) { item.videoChunks = total; item.videoUploaded = 0; }
    item.fileSize = item.blob.size;
    var ref = chunksRef(col, item.id);
    var inicio = Math.max(0, item.videoUploaded || 0);
    for (var i = inicio; i < total; i++) {
      if (!sessaoAtual()) return "sessao";
      if (item.deleted) return "excluido";
      /* pelo menos 1 pedaço por rodada (sempre avança), depois cede a vez */
      if (i > inicio && deveCeder()) return "pausado";
      var data = await pedacoVideoB64(item.blob, i);
      await comPrazoSync(ref.doc(chunkId(i)).set({
        id: chunkId(i), idx: i, data: data, author: item.author, createdAt: item.createdAt || Date.now()
      }), VIDEO_CHUNK_TIMEOUT_MS);
      if (!sessaoAtual()) return "sessao";
      item.videoUploaded = i + 1;
      await hooks.saveItem(item);
    }
    return item.deleted ? "excluido" : "ok";
  }
  /* Delete real dos pedaços (exclusão/expiração). Documento inexistente
     é inofensivo (só conta na cota). Batch de até 20, bem abaixo de 500. */
  async function apagarChunksVideo(col, id, n) {
    n = Math.min(VIDEO_MAX_CHUNKS, Math.max(0, n || 0));
    if (!n || !db) return 0;
    var ref = chunksRef(col, id);
    if (typeof db.batch === "function") {
      var b = db.batch();
      for (var i = 0; i < n; i++) b.delete(ref.doc(chunkId(i)));
      await comPrazoSync(b.commit(), VIDEO_CHUNK_TIMEOUT_MS);
    } else {
      for (var j = 0; j < n; j++) await comPrazoSync(ref.doc(chunkId(j)).delete(), VIDEO_CHUNK_TIMEOUT_MS);
    }
    return n;
  }
  /* Download sob demanda (toque no ▶): pedaços em ordem, refs diretas
     (sem query/listener), progresso honesto, remontagem validada. */
  async function baixarVideo(item, onProgress) {
    if (!configured || !db || !user || !geracaoAtual(authGen, authUid))
      throw erroVideo("video/sem-sync", "entre com a conta do casal para baixar o vídeo");
    if (!videoManifestoOk(item)) throw erroVideo("video/manifesto", "vídeo incompleto ou inválido na nuvem");
    if (navigator.onLine === false) throw erroVideo("unavailable", "sem internet para baixar o vídeo");
    var col = item.type === "chat" ? "chat" : "photos";
    var ref = chunksRef(col, item.id), docs = [], total = item.videoChunks;
    var gen = authGen, uid = authUid;
    for (var i = 0; i < total; i++) {
      if (onProgress) { try { onProgress(i, total); } catch (e) {} }
      var snap = null;
      for (var tentativa = 0; tentativa < 2 && !snap; tentativa++) {
        try { snap = await comPrazoSync(ref.doc(chunkId(i)).get(), VIDEO_CHUNK_TIMEOUT_MS); }
        catch (e) { if (tentativa) throw e; }
      }
      if (!geracaoAtual(gen, uid)) throw erroVideo("video/sessao", "a sessão trocou durante o download");
      if (!snap || !snap.exists) throw erroVideo("video/chunk-faltando", "falta o pedaço " + (i + 1) + " de " + total, i);
      docs.push(snap.data());
    }
    if (onProgress) { try { onProgress(total, total); } catch (e) {} }
    return montarVideo(docs, total, item.fileSize, item.mime);
  }

  /* ===== v107: validador-espelho da regra 703 + auto-reparo =====
     A regra publicada (703 linhas) NÃO muda. Antes de gravar, o payload
     é reparado deterministicamente (lossless primeiro) e validado
     contra o espelho fiel da regra, incluindo pós-merge e grandfather
     igual(). O que não repara vai para quarentena local com motivo —
     nunca loop de retry queimando cota, nunca banner eterno no feed. */
  var REPAIR_VER = 107;
  var CAMPOS_FOTOS = ["id","type","caption","text","place","date","author","favorite","deleted","mediaType","lat","lng","expiresAt","createdAt","updatedAt","thumb","targetId","readBy","seenAt","dataUrl","mime","favBy","bio","spotifyUrl","spotifyTitle","musicIdx","archived","hideLikes","commentsOff","pinned","pinnedAt","carouselId","carouselIndex","replyTo","replyText","replyAuthor","kind","durationMs","fileName","fileSize","parentId","emoji","videoChunks","videoReady"];
  var CAMPOS_CHAT = CAMPOS_FOTOS.concat(["authorEmail"]);
  var TIPOS_FOTOS = ["","photo","text","story","comment","like","reaction","profile"];
  var TIPOS_CHAT = ["","chat"];
  var MIME_RE = /^(image\/(jpeg|jpg|png|webp|gif)|audio\/(mp4|aac|webm|ogg|mpeg|x-m4a)|video\/(mp4|webm)|application\/(pdf|msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document|vnd\.ms-excel|vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|vnd\.ms-powerpoint|vnd\.openxmlformats-officedocument\.presentationml\.presentation|zip|x-zip-compressed|octet-stream|json)|text\/(plain|markdown|csv))(; ?[A-Za-z0-9-]+=[A-Za-z0-9._+-]+)*$/;
  function igual703(d, remoto, campo) {
    return !!remoto && campo in remoto && d[campo] === remoto[campo];
  }
  function tamStr703(d, campo) {
    return (d && typeof d[campo] === "string") ? d[campo].length : 0;
  }
  function cabeca703(u, m) {
    var partes = String(u).split(","), cab = partes[0];
    var base = (typeof m === "string" && m !== "") ? m.split(";")[0] : "";
    if (partes.length < 2 || cab.length > 160) return false;
    var padrao = /^data:(image\/(jpeg|jpg|png|webp|gif)|audio\/(mp4|aac|webm|ogg|mpeg|x-m4a)|video\/(mp4|webm)|application\/(pdf|msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document|vnd\.ms-excel|vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|vnd\.ms-powerpoint|vnd\.openxmlformats-officedocument\.presentationml\.presentation|zip|x-zip-compressed|octet-stream|json)|text\/(plain|markdown|csv))(; ?[A-Za-z0-9-]+=[A-Za-z0-9._+-]+)*;base64$/;
    if (!padrao.test(cab) && cab !== "data:;base64") return false;
    if (base === "") return cab !== "data:;base64";
    if (cab === "data:" + base + ";base64") return true;
    if (cab === "data:;base64") return base === "application/octet-stream";
    var esc = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp("^data:" + esc + "(; ?[A-Za-z0-9-]+=[A-Za-z0-9._+-]+)*;base64$").test(cab);
  }
  /* Espelho puro: {colecao, docId, payload, remoto|null, agora} */
  function validarPayload703(entrada) {
    var colecao = entrada.colecao, docId = entrada.docId;
    var remoto = entrada.remoto || null;
    var agora = entrada.agora || Date.now();
    var d = {};
    if (remoto) Object.keys(remoto).forEach(function (k) { d[k] = remoto[k]; });
    Object.keys(entrada.payload || {}).forEach(function (k) { d[k] = entrada.payload[k]; });
    var campos = colecao === "chat" ? CAMPOS_CHAT : CAMPOS_FOTOS;
    var tipos = colecao === "chat" ? TIPOS_CHAT : TIPOS_FOTOS;
    var v = [];
    function falha(campo, regra) { v.push({ campo: campo, regra: regra }); }
    /* allowlist: create só campos; update só chave nova da lista */
    Object.keys(entrada.payload || {}).forEach(function (k) {
      if (campos.indexOf(k) === -1 && (!remoto || !(k in remoto))) falha(k, "allowlist");
    });
    function strTipo(c) { if (c in d && !igual703(d, remoto, c) && typeof d[c] !== "string") falha(c, "tiposOk"); }
    ["caption","text","place","bio","replyText","fileName","spotifyUrl","spotifyTitle","dataUrl","thumb","mime"].forEach(strTipo);
    function strMax(c, max) { if (c in d && !igual703(d, remoto, c) && (typeof d[c] !== "string" || d[c].length > max)) falha(c, "tiposOk"); }
    strMax("targetId",128); strMax("parentId",128); strMax("replyTo",128);
    strMax("carouselId",128); strMax("emoji",16); strMax("id",256);
    if (!igual703(d, remoto, "date") && d.date !== undefined && d.date !== "" &&
        !(typeof d.date === "string" && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d.date))) falha("date","tiposOk");
    function enumOk(c, vals) { if (c in d && !igual703(d, remoto, c) && vals.indexOf(d[c]) === -1) falha(c, "tiposOk"); }
    enumOk("mediaType", ["","image","audio","file","video"]);
    enumOk("kind", ["","audio"]);
    enumOk("replyAuthor", ["","Vitor","Lenara"]);
    enumOk("author", ["","Vitor","Lenara"]);
    enumOk("authorEmail", ["","vitorhugoferreirasilva820@gmail.com","santoslenara71@gmail.com"]);
    enumOk("type", tipos);
    ["favorite","deleted","archived","hideLikes","commentsOff","pinned","videoReady"].forEach(function (c) {
      if (c in d && !igual703(d, remoto, c) && typeof d[c] !== "boolean") falha(c, "tiposOk");
    });
    if (!igual703(d, remoto, "favBy") && d.favBy !== undefined && d.favBy !== "" &&
        !(typeof d.favBy === "string" && /^(Vitor|Lenara)(,(Vitor|Lenara))?$/.test(d.favBy))) falha("favBy","tiposOk");
    function coord(c, max) { if (c in d && !igual703(d, remoto, c) && d[c] !== null &&
      !(typeof d[c] === "number" && d[c] >= -max && d[c] <= max)) falha(c, "tiposOk"); }
    coord("lat",90); coord("lng",180);
    var teto = agora + 366 * 86400000;
    function num(c, min, max) { if (c in d && !igual703(d, remoto, c) &&
      !(typeof d[c] === "number" && d[c] >= min && d[c] <= max)) falha(c, "tiposOk"); }
    num("createdAt",0,teto); num("updatedAt",0,teto); num("expiresAt",0,teto);
    num("pinnedAt",0,teto); num("seenAt",0,teto); num("carouselIndex",0,10000);
    num("musicIdx",0,1000000); num("durationMs",0,86400000); num("fileSize",0,1000000000);
    if ("videoChunks" in d && !igual703(d, remoto, "videoChunks") &&
        !(Number.isInteger(d.videoChunks) && d.videoChunks >= 0 && d.videoChunks <= 20)) falha("videoChunks","tiposOk");
    if ("readBy" in d && !igual703(d, remoto, "readBy") &&
        !(Array.isArray(d.readBy) && d.readBy.length <= 2 &&
          d.readBy.every(function (r) { return r === "Vitor" || r === "Lenara"; }))) falha("readBy","readByOk");
    /* mídia/textos com grandfather de total */
    var midiaNova = tamStr703(d,"dataUrl") + tamStr703(d,"thumb");
    var midiaAntiga = remoto ? tamStr703(remoto,"dataUrl") + tamStr703(remoto,"thumb") : 0;
    if (!(midiaNova <= 950*1024 || midiaNova <= midiaAntiga)) falha("dataUrl","midiaOk");
    function textoTotal(x) { return ["text","caption","replyText","bio","place","fileName","spotifyUrl","spotifyTitle"]
      .reduce(function (n,c) { return n + tamStr703(x,c); }, 0); }
    var textosOk = tamStr703(d,"text")<=5000 && tamStr703(d,"caption")<=1000 &&
      tamStr703(d,"replyText")<=1000 && tamStr703(d,"bio")<=500 && tamStr703(d,"place")<=500 &&
      tamStr703(d,"fileName")<=255 && tamStr703(d,"spotifyUrl")<=500 && tamStr703(d,"spotifyTitle")<=200;
    if (!(textosOk || (remoto && textoTotal(d) <= textoTotal(remoto)))) falha("text","textosOk");
    if (!igual703(d, remoto, "spotifyUrl") && d.spotifyUrl !== undefined && d.spotifyUrl !== "" &&
        !(typeof d.spotifyUrl === "string" && /^https:\/\/open\.spotify\.com\/.*/.test(d.spotifyUrl))) falha("spotifyUrl","spotifyOk");
    if (!igual703(d, remoto, "mime") && d.mime !== undefined && d.mime !== "" &&
        !(typeof d.mime === "string" && d.mime.length <= 128 && MIME_RE.test(d.mime))) falha("mime","mimeOk");
    if (!igual703(d, remoto, "dataUrl") && d.dataUrl !== undefined && d.dataUrl !== "" &&
        !(typeof d.dataUrl === "string" && cabeca703(d.dataUrl, d.mime))) falha("dataUrl","dataUrlOk");
    if (!igual703(d, remoto, "thumb") && d.thumb !== undefined && d.thumb !== "" &&
        !(typeof d.thumb === "string" && d.thumb.split(",").length >= 2 &&
          d.thumb.split(",")[0].length <= 64 &&
          /^data:image\/(jpeg|jpg|png|webp|gif);base64$/.test(d.thumb.split(",")[0]))) falha("thumb","thumbOk");
    /* autoria imutável */
    if ("id" in d && !igual703(d, remoto, "id") && d.id !== docId) falha("id","autoriaOk");
    ["author","authorEmail","type"].forEach(function (c) {
      if (remoto && remoto[c] && d[c] !== remoto[c]) falha(c, "autoriaOk");
    });
    if (d.type === "profile" && (d.author === "Vitor" || d.author === "Lenara") &&
        docId !== "profile-" + d.author) falha("author","autoriaOk");
    /* tombstone */
    var tombVideo = d.mediaType === "video" || "videoChunks" in d ||
      (remoto && remoto.mediaType === "video");
    if (d.deleted === true && !(remoto && remoto.deleted === true)) {
      ["dataUrl","thumb","caption","text","place","bio","replyText","emoji","parentId","replyAuthor"]
        .forEach(function (c) { if ((d[c] || "") !== "") falha(c, "tombstoneOk"); });
      if (d.lat !== null && d.lat !== undefined) falha("lat","tombstoneOk");
      if (d.lng !== null && d.lng !== undefined) falha("lng","tombstoneOk");
      if (d.videoReady === true) falha("videoReady","tombstoneOk");
      if (tombVideo) {
        if ((d.mime || "") !== "") falha("mime","tombstoneOk");
        if ((d.fileSize || 0) !== 0) falha("fileSize","tombstoneOk");
        if ((d.durationMs || 0) !== 0) falha("durationMs","tombstoneOk");
      }
    }
    /* vídeo */
    if (d.mediaType === "video") {
      if (d.deleted !== true) {
        var n = d.videoChunks, t = d.fileSize;
        var manifesto = (d.dataUrl || "") === "" && typeof d.mime === "string" &&
          /^video\/(mp4|webm)(; ?[A-Za-z0-9-]+=[A-Za-z0-9._+-]+)*$/.test(d.mime) &&
          Number.isInteger(n) && n >= 1 && n <= 20 &&
          typeof t === "number" && t >= 1 && t <= 12000000 &&
          (d.videoReady !== true || (t <= n*600000 && t > (n-1)*600000));
        if (!manifesto) falha("videoChunks","videoOk");
      }
    } else {
      if (typeof d.mime === "string" && /^video\//.test(d.mime)) falha("mime","videoOk");
      if (typeof d.dataUrl === "string" && /^data:video\//.test(d.dataUrl.split(",")[0])) falha("dataUrl","videoOk");
      if (d.videoReady === true) falha("videoReady","videoOk");
    }
    return { ok: v.length === 0, violacoes: v };
  }
  function papelDeValor(x) {
    var t = String(x || "").trim().toLowerCase();
    if (t === "vitor" || t === "vitorhugoferreirasilva820@gmail.com") return "Vitor";
    if (t === "lenara" || t === "santoslenara71@gmail.com") return "Lenara";
    return "";
  }
  function saneiaPapeis(x) {
    var lista = Array.isArray(x) ? x : (typeof x === "string" && x ? x.split(",") : []);
    var out = [];
    lista.forEach(function (r) { var p = papelDeValor(r); if (p && out.indexOf(p) === -1) out.push(p); });
    return out.slice(0, 2);
  }
  /* Reparo determinístico do payload (não inventa conteúdo/autoria/
     manifesto). Devolve {payload, reparos:[codigos], quarentena?:motivo} */
  function repararPayload703(item, entrada) {
    var data = {}, reparos = [];
    Object.keys(entrada.payload || {}).forEach(function (k) { data[k] = entrada.payload[k]; });
    var remoto = entrada.remoto || null, agora = entrada.agora || Date.now();
    function marca(c) { if (reparos.indexOf(c) === -1) reparos.push(c); }
    /* textos/tipos legados */
    ["caption","text","place","bio","replyText","fileName","spotifyUrl","spotifyTitle"].forEach(function (c) {
      if (data[c] !== undefined && typeof data[c] !== "string") { data[c] = data[c] == null ? "" : String(data[c]); marca("tipo-texto"); }
    });
    if (data.readBy !== undefined) { var rb = saneiaPapeis(data.readBy);
      if (JSON.stringify(rb) !== JSON.stringify(data.readBy)) { data.readBy = rb; marca("readBy"); } }
    if (typeof data.favBy === "string" && data.favBy) { var fb = saneiaPapeis(data.favBy).join(",");
      if (fb !== data.favBy) { data.favBy = fb; marca("favBy"); } }
    if (data.replyAuthor !== undefined && ["","Vitor","Lenara"].indexOf(data.replyAuthor) === -1) {
      data.replyAuthor = papelDeValor(data.replyAuthor); marca("replyAuthor"); }
    ["targetId","parentId","replyTo","carouselId"].forEach(function (c) {
      if (typeof data[c] === "string" && data[c].length > 128) { data[c] = ""; marca("id-longo"); } });
    if (typeof data.emoji === "string" && data.emoji.length > 16) { data.emoji = ""; marca("emoji"); }
    if (data.date !== undefined && data.date !== "" &&
        !(typeof data.date === "string" && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(data.date))) {
      var ts = typeof data.createdAt === "number" && data.createdAt > 0 ? data.createdAt : 0;
      data.date = ts ? new Date(ts).toISOString().slice(0,10) : ""; marca("date"); }
    var latOk = data.lat === null || data.lat === undefined ||
      (typeof data.lat === "number" && data.lat >= -90 && data.lat <= 90);
    var lngOk = data.lng === null || data.lng === undefined ||
      (typeof data.lng === "number" && data.lng >= -180 && data.lng <= 180);
    if (!latOk || !lngOk) { data.lat = null; data.lng = null; marca("coords"); }
    var teto = agora + 366 * 86400000;
    ["createdAt","updatedAt","expiresAt","pinnedAt","seenAt"].forEach(function (c) {
      if (data[c] !== undefined && !(typeof data[c] === "number" && data[c] >= 0 && data[c] <= teto)) {
        data[c] = typeof data[c] === "number" && data[c] > teto ? teto : 0; marca("tempo"); } });
    if (data.mediaType !== undefined && ["","image","audio","file","video"].indexOf(data.mediaType) === -1) {
      data.mediaType = ""; marca("mediaType"); }
    if (data.kind !== undefined && ["","audio"].indexOf(data.kind) === -1) { data.kind = ""; marca("kind"); }
    if (data.spotifyUrl && !/^https:\/\/open\.spotify\.com\/.*/.test(data.spotifyUrl)) {
      data.spotifyUrl = ""; marca("spotify"); }
    ["favorite","deleted","archived","hideLikes","commentsOff","pinned","videoReady"].forEach(function (c) {
      if (data[c] !== undefined && typeof data[c] !== "boolean") { data[c] = !!data[c]; marca("bool"); } });
    /* autoria: remoto manda (omitir imutável divergente); perfil pelo id */
    if (item && item.type === "profile" && /^profile-(Vitor|Lenara)$/.test(item.id || "")) {
      var dono = item.id.slice(8);
      if (data.author !== dono) { data.author = dono; marca("perfil-autor"); }
    } else if (data.author !== undefined && ["","Vitor","Lenara"].indexOf(data.author) === -1) {
      data.author = papelDeValor(data.author) || (remoto ? "" : (entrada.papel || ""));
      marca("autor");
    }
    if (remoto) ["author","type","authorEmail"].forEach(function (c) {
      if (remoto[c] && data[c] !== undefined && data[c] !== remoto[c]) { delete data[c]; marca("imutavel-omitido"); }
    });
    /* mime × dataUrl: cabeça válida manda; sinônimo canônico dos 2 lados */
    if (data.dataUrl && typeof data.dataUrl === "string" && data.mediaType !== "video") {
      var virgula = data.dataUrl.indexOf(",");
      var cab = virgula >= 0 ? data.dataUrl.slice(0, virgula) : "";
      var corpo = virgula >= 0 ? data.dataUrl.slice(virgula + 1) : "";
      var mCab = /^data:([^;,]+)(;[^,]*)?;base64$/.exec(cab);
      var mimeCab = mCab ? normalizeMime(mCab[1]) : "";
      var mimeCampo = normalizeMime(data.mime || "");
      if (cab === "data:;base64") {
        if (data.mime !== "application/octet-stream") { data.mime = "application/octet-stream"; marca("mime-dataurl"); }
      } else if (mimeCab && MIME_RE.test(mimeCab)) {
        if (data.mime !== mimeCab || cab !== "data:" + mimeCab + ";base64") marca("mime-dataurl");
        data.mime = mimeCab; data.dataUrl = "data:" + mimeCab + ";base64," + corpo;
      } else if (mimeCampo && MIME_RE.test(mimeCampo) && corpo && /^[A-Za-z0-9+/=\s]+$/.test(corpo.slice(0,200))) {
        data.mime = mimeCampo; data.dataUrl = "data:" + mimeCampo + ";base64," + corpo; marca("mime-dataurl");
      } else if (corpo && /^[A-Za-z0-9+/=]+$/.test(corpo.slice(0,200))) {
        data.mime = "application/octet-stream";
        data.dataUrl = "data:application/octet-stream;base64," + corpo; marca("mime-dataurl");
      } else {
        return { payload: data, reparos: reparos, quarentena: "midia-ilegivel" };
      }
    } else if (data.mime !== undefined) {
      var mn = normalizeMime(data.mime);
      if (mn !== data.mime) { data.mime = mn; marca("mime"); }
      if (data.mime && !MIME_RE.test(data.mime) && !data.dataUrl) { data.mime = ""; marca("mime"); }
    }
    /* thumb inválida: normaliza ou descarta (miniatura, nunca o item) */
    if (data.thumb && typeof data.thumb === "string" &&
        !/^data:image\/(jpeg|jpg|png|webp|gif);base64,/.test(data.thumb)) {
      data.thumb = ""; marca("thumb");
    }
    /* vídeo */
    if (data.mediaType === "video" && data.deleted !== true) {
      data.dataUrl = "";
      var blob = item && item.blob;
      if (blob && blob.size) {
        data.videoChunks = videoChunkCount(blob.size); data.fileSize = blob.size;
        var vm = normalizeMime(blob.type || data.mime);
        if (VIDEO_MIMES.indexOf(vm) !== -1) data.mime = vm;
        if (!item.videoReady) delete data.videoReady; else data.videoReady = true;
        marca("video-manifesto");
      } else if (remoto && remoto.mediaType === "video" && remoto.videoChunks) {
        ["mime","videoChunks","videoReady","fileSize"].forEach(function (c) { delete data[c]; });
        marca("video-remoto");
      } else {
        return { payload: data, reparos: reparos, quarentena: "video-sem-bytes" };
      }
    } else if (data.mediaType !== "video") {
      if (data.videoReady === true) { data.videoReady = false; marca("video-solto"); }
      if (typeof data.mime === "string" && /^video\//.test(data.mime) && !data.dataUrl) {
        data.mime = ""; marca("video-solto"); }
    }
    /* tombstone explícito e limpo (merge exige mandar os vazios) */
    if (data.deleted === true) {
      ["dataUrl","thumb","caption","text","place","bio","replyText","emoji","parentId","replyAuthor","spotifyUrl","spotifyTitle","favBy"]
        .forEach(function (c) { if (data[c] !== "") { data[c] = ""; marca("tombstone"); } });
      data.lat = null; data.lng = null; data.videoReady = false;
      var ehVideo = data.mediaType === "video" || (remoto && remoto.mediaType === "video") ||
        (item && (item.mediaType === "video" || item.videoChunks));
      if (ehVideo) {
        data.mediaType = "video"; data.mime = ""; data.fileSize = 0; data.durationMs = 0;
        var nChunks = (remoto && remoto.videoChunks) || data.videoChunks ||
          (item && (item.videoChunks || item.videoUploaded)) || 0;
        data.videoChunks = Math.max(0, Math.min(20, Math.floor(Number(nChunks) || 0)));
        marca("tombstone-video");
      } else if (data.mime && !MIME_RE.test(data.mime)) { data.mime = ""; marca("tombstone"); }
    }
    /* texto acima do teto nunca é truncado calado */
    var tetos = { text:5000, caption:1000, replyText:1000, bio:500, place:500, fileName:255, spotifyUrl:500, spotifyTitle:200 };
    for (var campo in tetos) {
      if (tamStr703(data, campo) > tetos[campo]) {
        var totalNovo = ["text","caption","replyText","bio","place","fileName","spotifyUrl","spotifyTitle"]
          .reduce(function (n,c) { return n + tamStr703(data,c); }, 0);
        var totalRemoto = remoto ? ["text","caption","replyText","bio","place","fileName","spotifyUrl","spotifyTitle"]
          .reduce(function (n,c) { return n + tamStr703(remoto,c); }, 0) : 0;
        if (!remoto || totalNovo > totalRemoto)
          return { payload: data, reparos: reparos, quarentena: "texto-grande" };
      }
    }
    return { payload: data, reparos: reparos };
  }
  function hashPayload703(data) {
    var txt = "";
    try { txt = JSON.stringify(data, Object.keys(data).sort()); } catch (e) { txt = String(Date.now()); }
    var h = 5381;
    for (var i = 0; i < txt.length; i++) h = ((h << 5) + h + txt.charCodeAt(i)) >>> 0;
    return h.toString(36) + "-" + txt.length;
  }
  function quarentenar(item, motivo, reparos) {
    item.syncState = "quarantine";
    item.syncQuarantine = { motivo: motivo || "payload-recusado",
      reparos: reparos || [], ver: item.updatedAt || 0, em: Date.now(),
      repairVer: REPAIR_VER };
    item.syncLastErrorCode = "permission-denied"; item.syncNextRetryAt = 0;
  }

  var retryTimer = null, blockedRetried = false;
  function ehTemporario(code) {
    return ["unavailable","deadline-exceeded","aborted","internal","resource-exhausted","cancelled"].indexOf(code) !== -1;
  }
  function agendarRetry(ms) {
    if (retryTimer) return;
    /* v62: retry pertence à sessão que o agendou; sair/trocar cancela
       (o novo login/reconexão agenda o seu próprio flush). */
    var gen = authGen, uid = authUid;
    retryTimer = setTimeout(function () {
      retryTimer = null;
      if (geracaoAtual(gen, uid)) flush();
    }, ms);
  }
  function mensagemSync(code, fila, bloqueados, enviados) {
    var map = {
      "permission-denied": "A nuvem recusou um item por permissão e ele ficou bloqueado neste aparelho — os outros itens da fila seguiram normalmente. Confira se entrou com a conta autorizada do casal.",
      "unauthenticated": "Sua sessão expirou para um ou mais itens: eles ficaram bloqueados neste aparelho e os demais seguiram. Entre de novo para enviar o que está guardado.",
      "unavailable": "Sem conexão com a nuvem agora — envia sozinho ao reconectar.",
      "deadline-exceeded": "A conexão demorou demais — tento de novo sozinho.",
      "resource-exhausted": "A nuvem pediu uma pausa (limite temporário) — tento de novo em alguns minutos.",
      "invalid-argument": "Um item ficou grande demais para sincronizar e está guardado neste aparelho.",
      "local/too-large": "Um item ficou grande demais para sincronizar (limite de ~1 MB) e está guardado neste aparelho.",
      "local/decode": "Não consegui ler uma foto guardada neste aparelho para sincronizar.",
      "local/video-read": "Não consegui ler um vídeo guardado neste aparelho para enviar."
    };
    var detalhe = " " + fila + " item(ns) na fila";
    if (bloqueados) detalhe += ", " + bloqueados + " bloqueado(s) aguardando correção ou novo login (tenta de novo ao reabrir o app, reconectar ou editar o item)";
    if (enviados) detalhe += ", " + enviados + " enviado(s) nesta rodada";
    return "⚠️ " + (map[code] || "Não consegui sincronizar agora; fica guardado neste aparelho.") +
      detalhe + ". (código: " + code + ")";
  }
  /* v61: exclusão vence edição offline (A5-004). Antes de gravar item NÃO
     deletado que pode já existir na nuvem, conferimos o documento remoto:
     se lá está deleted=true com updatedAt >= o da edição local, a edição
     NÃO ressuscita o item. Critério da leitura extra (correção > cota,
     mas sem ler à toa): pula só item comprovadamente recém-criado NESTE
     aparelho (createdAt≈updatedAt, menos de 2 min, sem tentativa anterior,
     sem mídia sincronizada, id aleatório — não pode existir tombstone
     dele na nuvem). Todo o resto lê: 1 leitura por item pendente (não por
     coleção), custo pequeno perto da cota gratuita. Perfil sempre lê
     (id determinístico pode já existir no outro aparelho). */
  function precisaConferirRemoto(item) {
    if (item.type === "profile") return true;
    if (item.mediaSynced || item.syncAttempts || item.syncState === "blocked" || item.syncBlockedVer) return true;
    var criado = item.createdAt || 0, atualizado = item.updatedAt || 0;
    if (!criado || !atualizado) return true;
    var idade = Date.now() - criado;
    var recemCriadoAqui = Math.abs(atualizado - criado) <= 2000 && idade >= -120000 && idade < 120000;
    return !recemCriadoAqui;
  }
  /* Grava conferindo o tombstone. Transação do compat SDK (get+set
     atômicos, sem janela para o outro aparelho excluir entre a leitura e
     a gravação); sem runTransaction, cai para get+set simples. Devolve
     {exclusaoVenceu, remotoUpdatedAt}. */
  async function enviarConferindoTombstone(ref, item, data) {
    function tombstoneVence(snap) {
      if (!snap || !snap.exists) return null;
      var remoto = snap.data() || {};
      if (remoto.deleted && (remoto.updatedAt || 0) >= (item.updatedAt || 0))
        return remoto.updatedAt || 0;
      return null;
    }
    if (db && typeof db.runTransaction === "function") {
      return db.runTransaction(function (tx) {
        return tx.get(ref).then(function (snap) {
          var venceu = tombstoneVence(snap);
          if (venceu !== null) return { exclusaoVenceu: true, remotoUpdatedAt: venceu };
          tx.set(ref, data, { merge: true });
          return { exclusaoVenceu: false, remotoUpdatedAt: 0 };
        });
      });
    }
    var snap = await ref.get();
    var venceu = tombstoneVence(snap);
    if (venceu !== null) return { exclusaoVenceu: true, remotoUpdatedAt: venceu };
    await ref.set(data, { merge: true });
    return { exclusaoVenceu: false, remotoUpdatedAt: 0 };
  }
  async function flush() {
    if (!configured || !hooks || flushing) return;
    var fila = hooks.getItems().filter(function (i) { return i.pendingSync; });
    if (!fila.length) return;
    if (!user || !coupleOk(user.email) || user.emailVerified === false || !db) {
      status("⏳ " + fila.length + " item(ns) guardado(s) neste aparelho — entram na nuvem ao entrar com a conta autorizada.", "⏳ " + fila.length + " na fila");
      return;
    }
    if (navigator.onLine === false) {
      status("⏳ Sem internet: " + fila.length + " item(ns) guardado(s) neste aparelho, enviam ao reconectar.", "⏳ " + fila.length + " na fila");
      return;
    }
    flushing = true;
    /* v62: este flush pertence a esta geração/uid. Se a pessoa sair ou
       trocar de conta no meio, ele para no próximo checkpoint sem
       marcar item, sem status de sincronizado e sem retry — item já
       enviado mas não marcado reenvia no próximo login (merge
       idempotente), em vez de a sessão velha mexer no estado novo. */
    var gen = authGen, uid = authUid, sessaoTrocou = false;
    function sessaoAtual() { return geracaoAtual(gen, uid); }
    var primeiroErro = null, enviados = 0, exclusoesRespeitadas = 0;
    /* v57: item bloqueado volta a tentar se foi editado depois do bloqueio,
       e todos os bloqueados tentam uma vez por abertura do app (v61:
       também uma vez por reconexão e por novo login). */
    var retryBlocked = !blockedRetried; blockedRetried = true;
    try {
      var agora = Date.now();
      var devidos = fila.filter(function (i) {
        /* v107: quarentena só sai por edição (updatedAt novo), toque
           manual (retrySyncItems limpa) ou repairVer futuro */
        if (i.syncState === "quarantine") {
          var q = i.syncQuarantine || {};
          if ((i.updatedAt || 0) === (q.ver || 0) && (q.repairVer || 0) >= REPAIR_VER) return false;
          i.syncState = ""; delete i.syncQuarantine; i.syncAttempts = 0;
        }
        if (i.syncState === "blocked" && !retryBlocked &&
            (i.syncBlockedVer === undefined || i.syncBlockedVer === (i.updatedAt || 0))) return false;
        return (i.syncNextRetryAt || 0) <= agora;
      });
      /* v70: vídeo com pedaços a subir é o item mais lento — vai por
         último, para chat/foto/curtida não esperarem atrás dele. */
      var sobeVideo = function (i) { return i.mediaType === "video" && !i.deleted && !!i.blob && !i.videoReady; };
      devidos.sort(function (a, b) { return (sobeVideo(a) ? 1 : 0) - (sobeVideo(b) ? 1 : 0); });
      for (var n = 0; n < devidos.length; n++) {
        if (!sessaoAtual()) { sessaoTrocou = true; break; }
        var item = devidos[n];
        try {
          var col = item.type === "chat" ? "chat" : "photos";
          var ver = item.updatedAt;
          /* v70 (antes: vídeo virava localOnly e nunca saía do aparelho):
             pedaços primeiro, pai depois com videoReady:true. Legenda,
             favorito e "visto" de vídeo já pronto NÃO reenviam pedaços. */
          if (sobeVideo(item)) {
            var lista = devidos;
            var etapa = await enviarChunksVideo(item, col, sessaoAtual, function () {
              return hooks.getItems().some(function (i) {
                return i.pendingSync && i.mediaType !== "video" && lista.indexOf(i) === -1;
              });
            });
            if (etapa === "sessao") { sessaoTrocou = true; break; }
            if (etapa === "pausado") continue; // segue na fila sem erro; retoma do pedaço seguinte
            if (etapa === "ok") item.videoReady = true;
            /* "excluido": cai no ramo do tombstone abaixo (apaga os pedaços já enviados) */
          }
          var data = await prepareForRemote(item);
          if (!sessaoAtual()) { sessaoTrocou = true; break; }
          /* Regra 703: authorEmail é imutável na nuvem — só carimba
             se o autor do item é quem está gravando; item do outro
             (importado/favoritado) nunca ganha nem troca o carimbo. */
          if (item.type === "chat" && !item.authorEmail && item.author &&
              item.author === coupleRole(user.email)) data.authorEmail = normEmail(user.email);
          var ref = db.collection(col).doc(item.id);
          /* v107: reparo determinístico + validador-espelho 703 antes
             de gravar. Item com histórico lê o remoto (imutáveis e
             grandfather só se decidem contra ele); item novo repara
             como create. Sem reparo possível = quarentena, zero cota. */
          var remoto703 = null;
          if (precisaConferirRemoto(item) || item.syncState === "blocked" ||
              item.type === "profile" || item.mediaType === "video" || item.deleted) {
            try {
              var snap703 = await ref.get();
              if (!sessaoAtual()) { sessaoTrocou = true; break; }
              if (snap703 && snap703.exists) remoto703 = snap703.data() || null;
            } catch (eGet) {
              if (ehTemporario(String((eGet && eGet.code) || ""))) throw eGet;
            }
          }
          var reparo703 = repararPayload703(item, { payload: data, remoto: remoto703,
            papel: coupleRole(user.email), agora: Date.now() });
          data = reparo703.payload;
          var valid703 = reparo703.quarentena ? { ok: false, violacoes: [{ campo: "", regra: reparo703.quarentena }] }
            : validarPayload703({ colecao: col, docId: item.id, payload: data,
                remoto: remoto703, agora: Date.now() });
          if (!valid703.ok) {
            quarentenar(item, reparo703.quarentena ||
              ("validacao-" + (valid703.violacoes[0] ? valid703.violacoes[0].regra : "703")),
              reparo703.reparos);
            await hooks.saveItem(item);
            continue;
          }
          item.syncRepairHash = hashPayload703(data);
          item.syncRepairVer = REPAIR_VER;
          if (item.deleted) {
            /* v61: tombstone vence mesmo se o remoto foi editado depois:
               grava deleted=true (prepareForRemote já limpa o conteúdo) e
               carimba updatedAt de agora, para o outro aparelho também
               aceitar a exclusão em vez de ignorá-la como "mais velha". */
            data.updatedAt = Math.max(item.updatedAt || 0, Date.now());
            await ref.set(data, { merge: true });
            if (!sessaoAtual()) { sessaoTrocou = true; break; }
            /* v70: tombstone primeiro, depois delete real dos pedaços. Se o
               delete falhar, o item segue na fila (erro do item, não da
               fila) e a limpeza é refeita na próxima rodada. */
            if (item.mediaType === "video" || item.videoChunks) {
              await apagarChunksVideo(col, item.id, item.videoChunks || item.videoUploaded || 0);
              if (!sessaoAtual()) { sessaoTrocou = true; break; }
            }
            if (item.updatedAt === ver) item.updatedAt = data.updatedAt;
          } else if (precisaConferirRemoto(item)) {
            var resultado = await enviarConferindoTombstone(ref, item, data);
            if (!sessaoAtual()) { sessaoTrocou = true; break; }
            if (resultado.exclusaoVenceu) {
              /* Excluído no outro aparelho: não ressuscita. Marca a
                 exclusão aqui, limpa o conteúdo local e sai da fila. */
              item.deleted = true; item.pendingSync = false;
              item.updatedAt = Math.max(item.updatedAt || 0, resultado.remotoUpdatedAt || 0);
              item.dataUrl = ""; item.thumb = ""; item.caption = ""; item.text = "";
              item.place = ""; item.lat = null; item.lng = null; item.replyText = ""; item.bio = "";
              item.emoji = ""; item.parentId = ""; item.replyAuthor = "";
              item.syncAttempts = 0; item.syncLastErrorCode = ""; item.syncNextRetryAt = 0;
              item.syncState = ""; item.syncBlockedVer = 0;
              if (item.mediaType === "video") {
                /* v70: pedaços que este aparelho subiu não ficam órfãos */
                try { await apagarChunksVideo(col, item.id, item.videoChunks || item.videoUploaded || 0); } catch (e) {}
                item.blob = null; item.videoReady = false;
              }
              exclusoesRespeitadas++;
              await hooks.saveItem(item);
              continue;
            }
          } else {
            await ref.set(data, { merge: true });
          }
          if (!sessaoAtual()) { sessaoTrocou = true; break; }
          enviados++;
          if (item.type === "chat" && item.dataUrl && data.dataUrl) item.mediaSynced = true;
          item.syncAttempts = 0; item.syncLastErrorCode = ""; item.syncNextRetryAt = 0; item.syncState = ""; item.syncBlockedVer = 0;
          delete item.syncQuarantine; delete item.syncRepairHash; delete item.syncRepairVer;
          /* v57: editado enquanto enviava (ex.: curtir durante o upload da foto)?
             continua na fila para mandar a versão nova, em vez de perder a edição.
             v61: tombstone carimbado agora também conta como "sem edição". */
          if (item.updatedAt === ver || (item.deleted && item.updatedAt === data.updatedAt)) item.pendingSync = false;
          await hooks.saveItem(item);
        } catch (e) {
          /* Erro da sessão velha não marca item nem status na nova. */
          if (!sessaoAtual()) { sessaoTrocou = true; break; }
          var code = String((e && (e.code || e.name)) || "desconhecido");
          primeiroErro = primeiroErro || code;
          item.syncAttempts = (item.syncAttempts || 0) + 1;
          item.syncLastErrorCode = code;
          /* v61 (P0): permission-denied/unauthenticated em UM item não
             trava a fila inteira (antes era break e nada mais subia).
             O item fica "blocked" com o código do erro e os próximos
             seguem; bloqueado tenta de novo ao reabrir o app, reconectar,
             logar de novo ou ser editado. Mesmo com a sessão morta, cada
             item é marcado e o status final diz para entrar de novo. */
          if (code === "permission-denied" && item.syncRepairVer === REPAIR_VER && item.syncRepairHash) {
            /* v107: payload reparado e validado ainda recusado —
               quarentena com motivo, sem loop a cada visibility/online */
            quarentenar(item, "recusado-apos-reparo", []);
          }
          else if (code === "permission-denied" || code === "unauthenticated" || !ehTemporario(code)) {
            item.syncState = "blocked"; item.syncBlockedVer = item.updatedAt || 0; item.syncNextRetryAt = 0;
          }
          else item.syncNextRetryAt = Date.now() +
            Math.min(300000, 2000 * Math.pow(2, item.syncAttempts - 1)) + Math.random() * 1000;
          await hooks.saveItem(item);
        }
      }
    } finally { flushing = false; }
    /* v62: sessão trocou no meio — nada de status/retry da sessão
       velha. Se já há outra conta autorizada, a fila dela drena num
       flush novo (o dela pode ter batido na trava `flushing`). */
    if (sessaoTrocou || !sessaoAtual()) {
      if (user && coupleOk(user.email) && user.emailVerified !== false) flush();
      return;
    }
    var restantes = hooks.getItems().filter(function (i) { return i.pendingSync; });
    if (!restantes.length) {
      status(exclusoesRespeitadas
        ? "☁️ Sincronizado entre os aparelhos (exclusão feita no outro aparelho foi respeitada aqui)"
        : "☁️ Sincronizado entre os aparelhos", "☁️ Sincronizado",
        { kind: "fila", ok: true, fila: 0, bloqueados: 0, quarentena: 0 });
      return;
    }
    var comErro = restantes.filter(function (i) { return i.syncLastErrorCode; });
    var bloqueados = restantes.filter(function (i) { return i.syncState === "blocked"; }).length;
    var quarentenaN = restantes.filter(function (i) { return i.syncState === "quarantine"; }).length;
    var codeFinal = primeiroErro || (comErro[0] && comErro[0].syncLastErrorCode) || "";
    var metaFila = { kind: "fila", code: codeFinal, fila: restantes.length,
      bloqueados: bloqueados, quarentena: quarentenaN };
    /* v57: item que só entrou na fila durante o envio não é erro */
    if (!codeFinal) status("⏳ Enviando " + restantes.length + " item(ns) para a nuvem…", "⏳ " + restantes.length + " enviando", metaFila);
    else status(mensagemSync(codeFinal, restantes.length, bloqueados + quarentenaN, enviados), "⚠️ " + restantes.length + " na fila", metaFila);
    /* v61: bloqueado não agenda retry sozinho (espera reabrir/reconectar/
       logar/editar); temporário e item novo na fila agendam normalmente. */
    var esperas = restantes
      .filter(function (i) { return i.syncState !== "blocked" && i.syncState !== "quarantine"; })
      .map(function (i) { return Math.max(1000, (i.syncNextRetryAt || 0) - Date.now()); });
    if (esperas.length) agendarRetry(Math.min.apply(null, esperas));
  }
  var chatCursor = null, chatHasMore = true, chatLoadingOlder = false;
  var lastSnapAt = 0; /* v105 watchdog: último snapshot recebido */
  /* v61: photos também paginado (antes listener sem limit lia a coleção
     inteira a cada abertura — cota do Spark). Janela inicial de 300, bem
     maior que a do chat (100), porque feed/comentários/reações/stories/
     perfil dividem a coleção photos: 300 itens recentes cobrem os
     comentários e reações dos posts recentes sem esconder nada no uso
     normal; o que for mais antigo vem por loadOlderPhotos() ao rolar
     (app.js chama). Item fora da janela NÃO é apagado localmente:
     deliverBatch ignora docChanges "removed". */
  var PHOTOS_LIMIT = 100, PHOTOS_PAGE = 100; /* v100 crash iPhone: janela inicial 300->100 (paginação cobre o resto) */
  var photosCursor = null, photosHasMore = true, photosLoadingOlder = false;
  function deliverBatch(snap, gen, uid) {
    var batch = [];
    snap.docChanges().forEach(function (ch) {
      if (ch.type === "removed") return; // fora da janela (limit) != apagado: nunca apaga o local
      batch.push(ch.doc.data());
    });
    if (!batch.length || !hooks) return;
    /* v57: lotes em fila (um de cada vez, na ordem dos snapshots) e com catch:
       antes uma falha do IndexedDB (ex.: sem espaço no iPhone) virava
       rejeição sem tratamento e o usuário não sabia por que nada aparecia.
       v62: lote da sessão anterior (saiu/trocou com a fila andando) não
       é aplicado na sessão nova. */
    applyChain = applyChain.then(function () {
      if (!geracaoAtual(gen, uid)) return;
      if (hooks.applyRemoteBatch) return hooks.applyRemoteBatch(batch);
      return batch.reduce(function (p, d) {
        return p.then(function () { return hooks.applyRemote(d); });
      }, Promise.resolve());
    }).catch(function (e) {
      if (!geracaoAtual(gen, uid)) return;
      var name = String((e && (e.name || e.code)) || "erro");
      status(/quota/i.test(name)
        ? "⚠️ Pouco espaço neste aparelho: não consegui guardar o que chegou da nuvem. Libere espaço e reabra o app."
        : "⚠️ Não consegui guardar neste aparelho o que chegou da nuvem (código: " + name + "). Reabra o app.",
        "⚠️ Erro ao guardar");
    });
  }
  async function loadOlderChat() {
    /* v62 (F2-09): paginação exige sessão autorizada corrente, não só
       db+cursor; página que volta após sair/trocar é descartada. */
    if (!db || !hooks || !chatCursor || !chatHasMore || chatLoadingOlder) return false;
    if (!geracaoAtual(authGen, authUid)) return false;
    var gen = authGen, uid = authUid;
    chatLoadingOlder = true;
    try {
      var snap = await db.collection("chat").orderBy("createdAt", "desc")
        .startAfter(chatCursor).limit(50).get();
      if (!geracaoAtual(gen, uid)) return false;
      if (snap.docs.length) chatCursor = snap.docs[snap.docs.length - 1];
      chatHasMore = snap.docs.length === 50;
      var batch = snap.docs.map(function (d) { return d.data(); });
      if (batch.length && hooks.applyRemoteBatch) {
        /* v57: entra na mesma fila dos snapshots, sem atropelar um lote em andamento */
        var job = applyChain.then(function () {
          if (!geracaoAtual(gen, uid)) return;
          return hooks.applyRemoteBatch(batch);
        });
        applyChain = job.catch(function () {});
        await job;
      }
      return geracaoAtual(gen, uid) && batch.length > 0;
    } catch (e) {
      /* v106: erro mudo aqui virava "conversa antiga sumiu" sem sinal */
      if (geracaoAtual(gen, uid))
        status("⚠️ Não consegui carregar a conversa antiga (código: " + ((e && e.code) || "desconhecido") + "). Confira a internet e role de novo.", "⚠️ Conversa antiga");
      return false;
    } finally { chatLoadingOlder = false; }
  }
  /* v106: doc que aparece no feed. Poesia (id poesia-AAAA-MM-DD ou
     type poesia), curtida, comentário, reação, chat, perfil e story
     dividem a coleção photos mas não são publicação visível; excluído
     também não conta. Sem type (legado) conta como visível. */
  function docVisivelFoto(d) {
    var data = (d && d.data && d.data()) || {};
    if (data.deleted) return false;
    if (/^poesia-\d{4}-\d{2}-\d{2}$/.test((d && d.id) || "")) return false;
    return ["poesia", "like", "comment", "reaction", "chat", "profile", "story"]
      .indexOf(data.type) === -1;
  }
  /* v61: página seguinte de photos (posts/comentários/reações antigos).
     v106: retorno distinguível para o app.js decidir sem chute —
       "pagina":     veio página (pode haver mais; pode pedir de novo)
       "fim":        acabou (a última página, se veio, já foi aplicada)
       "sem-cursor": listener ainda não entregou cursor; tentar depois
       "erro":       falhou (status ⚠️ já avisou) ou já há carga em curso
     Todos são truthy: quem tratava boolean precisa comparar o string.
     Uma chamada busca páginas até juntar ≥10 docs visíveis no feed ou
     acabar, teto de 10 páginas — página só de poesia/curtida/comentário
     não faz o feed parecer vazio nem exige rolar de novo. */
  async function loadOlderPhotos() {
    if (!photosCursor) return "sem-cursor";
    if (!photosHasMore) return "fim";
    if (!db || !hooks || photosLoadingOlder) return "erro";
    if (!geracaoAtual(authGen, authUid)) return "erro";
    var gen = authGen, uid = authUid;
    photosLoadingOlder = true;
    try {
      var batch = [], visiveis = 0;
      for (var pagina = 0; pagina < 10 && visiveis < 10 && photosHasMore; pagina++) {
        if (!photosCursor) break;
        /* v105: parede de poesias — as 365 pré-publicadas têm o mesmo
           createdAt (18/12) e, com a janela de 100 da v100, entopem a
           paginação: páginas inteiras invisíveis no feed escondiam as
           publicações anteriores. Cursor em poesia pula o bloco inteiro
           pelo valor de createdAt (startAfter por valor), direto para
           os itens reais mais antigos, sem baixar as 365.
           v106: poesia sem createdAt válido NÃO pula para startAfter(0)
           (isso varria a coleção do fim e perdia o lugar): usa o
           snapshot do cursor, que o Firestore sabe posicionar. */
        var cursorPoesia = /^poesia-\d{4}-\d{2}-\d{2}$/.test(photosCursor.id || "");
        var criadoCursor = cursorPoesia ? (photosCursor.data() || {}).createdAt : null;
        var qOlder = db.collection("photos").orderBy("createdAt", "desc");
        qOlder = (cursorPoesia && typeof criadoCursor === "number" &&
                  isFinite(criadoCursor) && criadoCursor > 0)
          ? qOlder.startAfter(criadoCursor)
          : qOlder.startAfter(photosCursor);
        var snap = await qOlder.limit(PHOTOS_PAGE).get();
        if (!geracaoAtual(gen, uid)) return "erro";
        if (!snap.docs.length) { photosHasMore = false; break; }
        photosCursor = snap.docs[snap.docs.length - 1];
        photosHasMore = snap.docs.length === PHOTOS_PAGE;
        snap.docs.forEach(function (d) {
          batch.push(d.data());
          if (docVisivelFoto(d)) visiveis++;
        });
      }
      if (batch.length && hooks.applyRemoteBatch) {
        var job = applyChain.then(function () {
          if (!geracaoAtual(gen, uid)) return;
          return hooks.applyRemoteBatch(batch);
        });
        applyChain = job.catch(function () {});
        await job;
      }
      if (!geracaoAtual(gen, uid)) return "erro";
      return photosHasMore ? "pagina" : "fim";
    } catch (e) {
      /* v106: erro mudo aqui virava "publicação antiga sumiu" sem sinal */
      if (geracaoAtual(gen, uid))
        status("⚠️ Não consegui carregar publicações mais antigas (código: " + ((e && e.code) || "desconhecido") + "). Confira a internet e role de novo.", "⚠️ Publicações antigas");
      return "erro";
    } finally { photosLoadingOlder = false; }
  }
  /* v106: fecha um unsubscribe tirando-o da lista geral (pararListeners
     continua dono de fechar tudo de uma vez). */
  function fecharUnsub(fn) {
    if (!fn) return;
    var i = unsub.indexOf(fn);
    if (i !== -1) unsub.splice(i, 1);
    try { fn(); } catch (e) {}
  }
  function rotuloAlvo(alvo) {
    return alvo === "chat" ? "conversa" : alvo === "extras" ? "perfil e poesia" : "publicações";
  }
  /* v106: agenda a reabertura de um alvo (photos|chat|extras) com
     backoff 5s→15s→45s→2min→5min (teto) e jitter de ±20%. Timer
     ÚNICO: alvo novo entra no pendente e espera o mesmo timer.
     Só dispara visível e online — escondido/offline, o pendente fica
     guardado e visibilitychange/online/pageshow/focus disparam. */
  function agendarRetryListen(alvo) {
    if (colParada[alvo]) return;
    listenRetryPendente[alvo] = true;
    if (listenRetryTimer) return;
    if (document.hidden || navigator.onLine === false) return;
    var tentativas = listenRetryTentativas[alvo] || 0;
    var base = LISTEN_BACKOFF_MS[Math.min(tentativas, LISTEN_BACKOFF_MS.length - 1)];
    listenRetryTentativas[alvo] = tentativas + 1;
    var delay = Math.round(base * (0.8 + Math.random() * 0.4));
    var rGen = listenRetryGen, aGen = authGen, aUid = authUid;
    listenRetryTimer = setTimeout(function () {
      listenRetryTimer = null;
      if (rGen !== listenRetryGen || !geracaoAtual(aGen, aUid)) return;
      if (document.hidden || navigator.onLine === false) return; // pendente espera o evento
      dispararRetryListen();
    }, delay);
  }
  function dispararRetryListen() {
    var alvos = Object.keys(listenRetryPendente);
    listenRetryPendente = {};
    if (listenRetryTimer) { clearTimeout(listenRetryTimer); listenRetryTimer = null; }
    var reabriu = false;
    alvos.forEach(function (alvo) {
      if (colParada[alvo]) return;
      if (alvo === "extras") { abrirExtras(); reabriu = true; }
      else if (abrirColecao(alvo)) reabriu = true;
    });
    if (reabriu) flush();
  }
  /* v106: erro de listener nunca fica mudo nem morto sem timer.
     unauthenticated trava o gate (v62). permission-denied renova o
     token e tenta no máximo 2×; depois para (colParada) com status
     ⚠️ e código — só reconectar()/novo login reabre. Demais erros:
     refresh de token 1× por alvo (denuncia sessão revogada, v62) e,
     persistindo, backoff agendarRetryListen em vez do listenDead
     sem timer que só visibility/online salvava. */
  function erroListener(alvo, e, aindaAtual) {
    var code = (e && e.code) || "desconhecido";
    if (code === "unauthenticated") {
      travarGate(MSG_SESSAO_EXPIRADA, "🔐 Sessão expirada");
      return;
    }
    colDead[alvo] = true; atualizarListenDead();
    function reabrirAlvo() {
      if (alvo === "extras") abrirExtras(); else abrirColecao(alvo);
      flush();
    }
    function renovarToken(depois) {
      if (!auth || !auth.currentUser) { depois(false); return; }
      auth.currentUser.getIdToken(true).then(function () {
        if (aindaAtual()) depois(true);
      }, function (erroToken) {
        if (!aindaAtual()) return;
        if (decisaoErroToken(erroToken, navigator.onLine) === "travar") {
          travarGate(MSG_SESSAO_EXPIRADA, "🔐 Sessão expirada");
          return;
        }
        status(MSG_SEM_REDE_LOCAL, "📴 Sem internet · acervo local");
        agendarRetryListen(alvo);
      });
    }
    if (code === "permission-denied") {
      if ((permissaoTentativas[alvo] || 0) >= 2) {
        colParada[alvo] = true;
        status("⚠️ Sem acesso à sincronização de " + rotuloAlvo(alvo) +
          " (código: permission-denied; " + diag() + "). Tentei renovar o acesso 2 vezes e parei de tentar sozinho: toque em Reconectar ou entre de novo com a conta autorizada.",
          "⚠️ Sync: permission-denied", { kind: "leitura", code: "permission-denied", alvo: alvo });
        return;
      }
      permissaoTentativas[alvo] = (permissaoTentativas[alvo] || 0) + 1;
      status("⚠️ Sem acesso à sincronização de " + rotuloAlvo(alvo) +
        " (código: permission-denied). Renovando o acesso e tentando de novo (" +
        permissaoTentativas[alvo] + " de 2)…", "⚠️ Sync: permission-denied",
        { kind: "leitura", code: "permission-denied", alvo: alvo });
      renovarToken(function (renovou) {
        if (renovou) reabrirAlvo(); else agendarRetryListen(alvo);
      });
      return;
    }
    if (!retriedCol[alvo] && auth && auth.currentUser) {
      retriedCol[alvo] = true;
      renovarToken(function (renovou) {
        if (renovou) reabrirAlvo(); else agendarRetryListen(alvo);
      });
      return;
    }
    status("⚠️ Sem acesso à sincronização de " + rotuloAlvo(alvo) +
      " (código: " + code + "; " + diag() + "). Tentando de novo sozinho em instantes…",
      "⚠️ Sync: " + code, { kind: "leitura", code: code, alvo: alvo });
    agendarRetryListen(alvo);
  }
  /* v106: abre (ou reabre) UMA coleção, sem derrubar a outra.
     Cursor/hasMore resetam a cada reabertura: paginação recomeça da
     janela atual em vez de ficar presa num cursor velho/poesia. */
  function abrirColecao(col) {
    if (!db || !hooks || !geracaoAtual(authGen, authUid)) return false;
    fecharUnsub(unsubCol[col]); unsubCol[col] = null;
    var gen = ++genCol[col];
    var aGen = authGen, aUid = authUid;
    colDead[col] = false; atualizarListenDead();
    listenAbertoEm[col] = Date.now();
    if (col === "chat") { chatCursor = null; chatHasMore = true; }
    else { photosCursor = null; photosHasMore = true; }
    /* v61: photos paginado como o chat — ver PHOTOS_LIMIT. Documento
       antigo sem createdAt não entra em query orderBy; itens do app
       sempre gravam createdAt.
       v106: includeMetadataChanges separa cache de servidor. */
    var query = col === "chat"
      ? db.collection(col).orderBy("createdAt", "desc").limit(100)
      : db.collection(col).orderBy("createdAt", "desc").limit(PHOTOS_LIMIT);
    var fn = query.onSnapshot({ includeMetadataChanges: true }, function (snap) {
      /* v62: snapshot atrasado de listener/sessão anterior não
         renderiza, não move cursor e não diz "sincronizado". */
      if (gen !== genCol[col] || !geracaoAtual(aGen, aUid)) return;
      var meta = snap.metadata || {};
      var doServidor = !meta.fromCache;
      if (doServidor) {
        /* v106: saúde e contadores só zeram com snapshot do servidor */
        lastServerSnapAt[col] = Date.now();
        lastSnapAt = lastServerSnapAt[col]; /* v105: compat do watchdog */
        retriedCol[col] = false;
        permissaoTentativas[col] = 0;
        listenRetryTentativas[col] = 0;
        colParada[col] = false;
        colDead[col] = false; atualizarListenDead();
      }
      if (col === "chat" && snap.docs.length) {
        var last = snap.docs[snap.docs.length - 1];
        if (!chatCursor || (last.data().createdAt || 0) < (chatCursor.data().createdAt || 0)) chatCursor = last;
        if (doServidor) chatHasMore = snap.docs.length >= 100;
      }
      if (col === "photos" && doServidor && !snap.docs.length) photosHasMore = false;
      if (col === "photos" && snap.docs.length) {
        var lastPhoto = snap.docs[snap.docs.length - 1];
        if (!photosCursor || (lastPhoto.data().createdAt || 0) < (photosCursor.data().createdAt || 0)) photosCursor = lastPhoto;
        /* Janela cheia = pode haver mais antigo fora dela, reabre a
           paginação; janela parcial com cursor dentro dela = coleção
           inteira já veio. Só snapshot do servidor decide o fim:
           cache parcial não encerra a paginação. */
        if (doServidor) {
          if (snap.docs.length >= PHOTOS_LIMIT) photosHasMore = true;
          else if ((photosCursor.data().createdAt || 0) >= (lastPhoto.data().createdAt || 0)) photosHasMore = false;
        }
      }
      if (doServidor) {
        if (!hooks.getItems().some(function (i) { return i.pendingSync; }))
          status("☁️ Sincronizado entre os aparelhos", "☁️ Sincronizado",
            { kind: "leitura", ok: true, alvo: col });
      } else if (!meta.hasPendingWrites) {
        /* v106: cache NÃO é sincronizado — é o acervo deste aparelho
           enquanto a nuvem não confirma. Sem selo de sucesso. Escrita
           local pendente (hasPendingWrites) não vira 📴: quem avisa
           dela é o flush. */
        status("📴 Mostrando o acervo deste aparelho, reconectando…", "📴 Acervo deste aparelho",
          { kind: "leitura", code: "offline", alvo: col });
      }
      deliverBatch(snap, aGen, aUid);
    }, function (e) {
      if (gen !== genCol[col] || !geracaoAtual(aGen, aUid)) return;
      erroListener(col, e, function () {
        return gen === genCol[col] && geracaoAtual(aGen, aUid);
      });
    });
    unsubCol[col] = fn; unsub.push(fn);
    return true;
  }
  /* v76/v82: perfis e poesias com listener próprio, fora da janela.
     v106: erro de perfil/setup de poesias não é mais mudo. */
  function abrirExtras() {
    if (!db || !hooks || !geracaoAtual(authGen, authUid)) return false;
    unsubExtra.forEach(fecharUnsub); unsubExtra = [];
    var gen = ++genCol.extras;
    var aGen = authGen, aUid = authUid;
    colDead.extras = false; atualizarListenDead();
    function aindaAtual() { return gen === genCol.extras && geracaoAtual(aGen, aUid); }
    function snapExtrasDoServidor(snap) {
      if (snap && snap.metadata && !snap.metadata.fromCache) {
        retriedCol.extras = false;
        permissaoTentativas.extras = 0;
        listenRetryTentativas.extras = 0;
        colParada.extras = false;
        colDead.extras = false; atualizarListenDead();
      }
    }
    ["profile-Vitor", "profile-Lenara"].forEach(function (pid) {
      var ref = db.collection("photos").doc(pid);
      if (!ref || typeof ref.onSnapshot !== "function") return;
      var fn = ref.onSnapshot(function (snap) {
        if (!aindaAtual()) return;
        snapExtrasDoServidor(snap);
        if (snap.exists && hooks.applyRemote) {
          var r = hooks.applyRemote(snap.data());
          if (r && typeof r.catch === "function") r.catch(function (e) {
            if (aindaAtual())
              status("⚠️ Não consegui guardar o perfil que chegou da nuvem (código: " +
                ((e && (e.code || e.name)) || "desconhecido") + "). Reabra o app.", "⚠️ Perfil sem guardar");
          });
        }
      }, function (e) {
        if (aindaAtual()) erroListener("extras", e, aindaAtual);
      });
      unsubExtra.push(fn); unsub.push(fn);
    });
    /* v82: poesias por id (poesia-AAAA-MM-DD), só vencidas + 7 dias
       (v100): futura nunca aparece e as 365 não baixam em todo boot. */
    try {
      var docId = window.firebase.firestore.FieldPath.documentId();
      var tetoPoesia = (function () {
        try {
          var hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Cuiaba" }).format(new Date());
          var p = hoje.split("-").map(Number);
          var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + 7));
          return d.toISOString().slice(0, 10);
        } catch (e) { return "9999-12-31"; }
      })();
      var qPoesias = db.collection("photos")
        .where(docId, ">=", "poesia-")
        .where(docId, "<=", "poesia-" + tetoPoesia);
      var fnPoesias = qPoesias.onSnapshot(function (snap) {
        if (!aindaAtual()) return;
        snapExtrasDoServidor(snap);
        deliverBatch(snap, aGen, aUid);
      }, function (e) {
        if (!aindaAtual()) return;
        status("⚠️ A poesia do dia não sincronizou (código: " + ((e && e.code) || "desconhecido") + "). Reabrindo a sincronização…", "⚠️ Poesia sem sincronizar");
        erroListener("extras", e, aindaAtual);
      });
      unsubExtra.push(fnPoesias); unsub.push(fnPoesias);
    } catch (e) {
      /* v106: setup das poesias falhando em silêncio escondia a poesia
         do dia. Avisa com código; watchdog/eventos reabrem os extras
         (colDead sem pendente), sem laço apertado de retry. */
      colDead.extras = true; atualizarListenDead();
      status("⚠️ A poesia do dia não sincronizou (código: " +
        ((e && (e.code || e.name)) || "desconhecido") + ").", "⚠️ Poesia sem sincronizar");
    }
    return true;
  }
  /* v106: revalidação com prazo de 8s e SEM bloquear a reabertura:
     corre em paralelo; se confirmar sessão revogada, travarGate
     derruba o que tiver sido reaberto. getIdToken pendurado não
     segura mais o watchdog/eventos. */
  function revalidarSessaoComPrazo() {
    var p;
    try { p = Promise.resolve(revalidarSessao()); }
    catch (e) { p = Promise.resolve(true); }
    return Promise.race([p, new Promise(function (resolve) {
      setTimeout(function () { resolve(true); }, 8000);
    })]);
  }
  /* v106: watchdog + eventos. Coleção morta sem retry pendente, ou
     sem snapshot do servidor há SNAP_STALE_MS (3 min, stream
     congelado sem erro), reabre SÓ aquela coleção. acelerar=true nos
     eventos de volta (visibility/online/pageshow/focus): retry
     pendente dispara já, em vez de esperar o resto do backoff; o
     watchdog de 60s não acelera (não derrota o backoff). */
  function verificarSaude(motivo, acelerar) {
    if (framed() || document.hidden || navigator.onLine === false) return;
    if (!user || !geracaoAtual(authGen, authUid)) return;
    revalidarSessaoComPrazo();
    var reabriu = false;
    if (Object.keys(listenRetryPendente).length && (acelerar || !listenRetryTimer)) {
      dispararRetryListen();
      reabriu = true;
    }
    ["photos", "chat"].forEach(function (col) {
      if (colParada[col] || listenRetryPendente[col]) return;
      var base = lastServerSnapAt[col] || listenAbertoEm[col];
      if (colDead[col] || (base && Date.now() - base > SNAP_STALE_MS)) {
        if (abrirColecao(col)) reabriu = true;
      }
    });
    if (colDead.extras && !colParada.extras && !listenRetryPendente.extras) {
      abrirExtras(); reabriu = true;
    }
    if (reabriu || acelerar) flush();
  }
  function garantirWatchdog() {
    if (watchdogTimer) return;
    watchdogTimer = setInterval(function () {
      if (document.hidden) return; /* só visível */
      verificarSaude("watchdog", false);
    }, WATCHDOG_MS);
  }
  function garantirEventosSaude() {
    if (eventosSaude) return;
    eventosSaude = true;
    window.addEventListener("online", function () {
      blockedRetried = false; // v61: reconectou, bloqueados tentam uma vez
      verificarSaude("online", true);
    });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) return;
      blockedRetried = false; /* v102: voltar ao app retenta bloqueados 1x */
      verificarSaude("visibilitychange", true);
    });
    window.addEventListener("pageshow", function () {
      blockedRetried = false;
      verificarSaude("pageshow", true);
    });
    window.addEventListener("focus", function () {
      verificarSaude("focus", true);
    });
  }
  function listen() {
    /* v57: sem conta autorizada não escuta (evita reabrir listeners
       depois de sair/trocar quando um getIdToken atrasado chama
       listen()). v62: idem para geração velha/forjada. */
    if (!db || !hooks || !geracaoAtual(authGen, authUid)) {
      unsub.forEach(function (u) { try { u(); } catch (e) {} }); unsub = [];
      unsubCol = { photos: null, chat: null }; unsubExtra = [];
      genCol.photos++; genCol.chat++; genCol.extras++;
      return;
    }
    cancelarRetryListen(); /* reabertura completa supera retry pendente */
    listenGen++;
    garantirEventosSaude();
    garantirWatchdog();
    abrirColecao("photos");
    abrirColecao("chat");
    abrirExtras();
  }
  /* v106: botão Reconectar do banner. Zera retriedCol, backoff e o
     teto de permission-denied, reabre tudo e drena a fila. Devolve
     true se reabriu; false (com status ⚠️) sem sessão autorizada. */
  function reconectar() {
    if (framed()) return false;
    if (!db || !hooks || !geracaoAtual(authGen, authUid)) {
      status("⚠️ Não consegui reconectar agora: entre com a conta autorizada do casal para sincronizar.", "⚠️ Reconectar");
      return false;
    }
    cancelarRetryListen();
    retriedCol = {};
    permissaoTentativas = {};
    listenRetryTentativas = {};
    colParada = { photos: false, chat: false, extras: false };
    blockedRetried = false;
    status("☁️ Reconectando com a nuvem…", "☁️ Reconectando", { kind: "neutro" });
    revalidarSessaoComPrazo();
    listen();
    flush();
    return true;
  }
  /* v62 (F2-02): revalida a sessão ao voltar para o app / reconectar.
     App PWA aberto por dias só descobria revogação por erro de sync e
     continuava aberto. getIdToken() sem forçar usa o cache enquanto o
     token vale e renova quando expirou — é a renovação que denuncia
     sessão revogada/desabilitada. Falta de rede mantém o acervo local
     aberto com aviso (v61); revogado/expirado religa o gate e devolve
     false para o chamador NÃO chamar listen/flush. */
  function revalidarSessao() {
    if (!user || !geracaoAtual(authGen, authUid)) return Promise.resolve(false);
    if (navigator.onLine === false) return Promise.resolve(true);
    var gen = authGen, uid = authUid, dono = user;
    return dono.getIdToken().then(function () {
      return geracaoAtual(gen, uid);
    }, function (e) {
      if (!geracaoAtual(gen, uid)) return false;
      if (decisaoErroToken(e, navigator.onLine) === "travar") {
        travarGate(MSG_SESSAO_EXPIRADA, "🔐 Sessão expirada");
        return false;
      }
      status(MSG_SEM_REDE_LOCAL, "📴 Sem internet · acervo local");
      return true;
    });
  }
  /* v67 (anti-frame, defesa em profundidade): dentro de frame alheio o
     inline do <head> marca window.__galeriaFramed e troca o body. Aqui
     nada de auth/listen/flush nem popup/link de login; a API continua
     respondendo (Promise resolvida / retorno vazio), sem quebrar. */
  function framed() { return !!window.__galeriaFramed; }
  function init(h) {
    if (h) hooks = h;
    if (framed()) return Promise.resolve();
    if (!initPromise) initPromise = doInit();
    return initPromise;
  }
  async function doInit() {
    if (framed()) return;
    if (!configured) {
      status("⏳ Aguardando configuração do Firebase.", "⏳ Sincronização aguarda configuração");
      return;
    }
    try {
      if (!ensureAuthSync()) {
        await loadSdk();
        if (!ensureAuthSync()) throw { code: "auth/internal-error" };
      }
      /* v68: setPersistence e enablePersistence são DISPARADOS aqui
         (nesta ordem, antes de qualquer uso do Firestore), mas o
         onAuthStateChanged é registrado logo em seguida, SEM esperar por
         eles. Antes, no iPhone com IndexedDB lento, a sessão só era
         conferida depois de até 6 s de espera — o gate parecia morto. */
      var persAuth = Promise.resolve();
      try { persAuth = Promise.resolve(auth.setPersistence(window.firebase.auth.Auth.Persistence.LOCAL)).catch(function () {}); } catch (e) {}
      /* v57: no WebKit (iPhone) o IndexedDB às vezes trava e enablePersistence
         nunca responde; sem limite de tempo o login nem aparecia. Segue sem
         cache offline do Firestore se demorar (a fila pendingSync continua). */
      var pers = Promise.resolve();
      try { pers = Promise.resolve(db.enablePersistence({ synchronizeTabs: true })).catch(function () {}); } catch (e) {}
      auth.onAuthStateChanged(function (u) {
        /* v62 (F2-01): toda mudança de sessão começa uma geração nova.
           Sair/trocar invalida qualquer getIdTokenResult/refresh/listen/
           flush/backup pendente da sessão anterior. */
        var gen = novaGeracaoAuth(u ? u.uid : "");
        var uid = u ? u.uid : "";
        pararListeners();
        if (saindo) {
          user = null;
          notifyAuth("", false);
          return;
        }
        user = u;
        if (!u) {
          notifyAuth("", false);
          status("Entre com Google ou pelo link no e-mail para abrir a galeria.", "🔐 Entrar");
          return;
        }
        if (!coupleOk(u.email)) {
          user = null; // bloqueado: sem listen/flush, mas mantém a sessão para Trocar/Sair funcionar
          notifyAuth(u.email, false);
          status("⛔ Essa conta não é autorizada. Toque em “Usar outra conta” e escolha o e-mail certo do Vitor ou da Lenara.", "⛔ E-mail não autorizado");
          return;
        }
        if (u.emailVerified === false) {
          user = null;
          notifyAuth(u.email, false);
          status("⚠️ Esse e-mail ainda não está verificado na conta Google. Verifique o e-mail na conta Google e toque em “Usar outra conta”.", "⚠️ E-mail não verificado");
          return;
        }
        /* v59: provedor conferido também no cliente (regras já conferem).
           v62: a resolução só age se esta geração/uid ainda for a atual. */
        u.getIdTokenResult().then(function (r) {
          if (!geracaoAtual(gen, uid)) return;
          var prov = r && r.claims && r.claims.firebase && r.claims.firebase.sign_in_provider;
          if (prov !== "google.com" && prov !== "password") {
            user = null;
            pararListeners();
            notifyAuth(u.email, false);
            status("⛔ Essa forma de entrar não é autorizada. Use Google ou o link no e-mail.", "⛔ Entrada não autorizada");
            return;
          }
          /* v96: etiqueta "Último uso" do gate — só neste aparelho,
             só depois de provedor + e-mail do casal validados. */
          try {
            localStorage.setItem("galeria-ultimo-login",
              prov === "google.com" ? "google" : "email");
          } catch (e) {}
          notifyAuth(u.email, true);
          status("☁️ Sincronizando entre vocês", "☁️ Sincronizando");
          blockedRetried = false; // v61: novo login dá nova chance aos bloqueados
          /* Refresh forçado denuncia sessão revogada/expirada (F2-02):
             revogado religa o gate SEM listen/flush; falta de rede
             mantém o acervo local aberto com aviso e tenta sync (v61). */
          u.getIdToken(true).then(function () {
            if (!geracaoAtual(gen, uid)) return;
            listen(); flush();
          }, function (e) {
            if (!geracaoAtual(gen, uid)) return;
            if (decisaoErroToken(e, navigator.onLine) === "travar") {
              travarGate(MSG_SESSAO_EXPIRADA, "🔐 Sessão expirada");
              return;
            }
            status(MSG_SEM_REDE_LOCAL, "📴 Sem internet · acervo local");
            listen(); flush();
          });
        }, function (e) {
          if (!geracaoAtual(gen, uid)) return;
          /* v61 (offline honesto, A3-002) + v62 (F2-08): token não
             confirmado por falta de REDE não é "conta não autorizada":
             e-mail do casal já conferido acima (coupleOk +
             emailVerified) com sessão local existente abre o acervo do
             aparelho; listen/flush tentam e falham suave, e as regras
             do Firestore continuam barrando provedor errado no
             servidor. Mas erro de sessão revogada/expirada trava mesmo
             offline — modo avião não ressuscita sessão morta. Conta
             fora do casal continua bloqueada no ramo anterior. */
          if (decisaoErroToken(e, navigator.onLine) === "local" && coupleOk(u.email)) {
            try {
              var provLocal = u.providerData && u.providerData[0] &&
                u.providerData[0].providerId;
              if (provLocal === "google.com" || provLocal === "password")
                localStorage.setItem("galeria-ultimo-login",
                  provLocal === "google.com" ? "google" : "email");
            } catch (e2) {}
            notifyAuth(u.email, true);
            status("📴 Sem internet agora: abri seu acervo guardado neste aparelho. A sincronização volta sozinha ao reconectar.", "📴 Sem internet · acervo local");
            blockedRetried = false;
            listen(); flush();
            return;
          }
          var code = (e && e.code) || "";
          travarGate("⚠️ Não consegui confirmar sua sessão" + (code ? " (código: " + code + ")" : "") + ". Toque em “Usar outra conta” e entre de novo para abrir a galeria.", "⚠️ Sessão não confirmada");
        });
      });
      /* Volta de redirect e link do e-mail continuam depois da
         persistência (com o mesmo limite de 6 s de antes). */
      try { await Promise.race([Promise.all([persAuth, pers]), new Promise(function (r) { setTimeout(r, 6000); })]); } catch (e) {}
      handleRedirectReturn();
      tryCompleteEmailLinkOnLoad();
      /* v106: online/visibilitychange/pageshow/focus + watchdog de
         60s num lugar só (verificarSaude): revalida a sessão com
         prazo de 8s em paralelo (revogada religa o gate, v62),
         dispara retry pendente e reabre a coleção morta ou sem
         snapshot do servidor há 3 min — antes era listenDead ou
         5 min sem snapshot qualquer, só nestes dois eventos. */
      garantirEventosSaude();
      garantirWatchdog();
    } catch (e) {
      /* v57: abriu sem internet e o SDK não carregou? tenta de novo ao reconectar
         (antes ficava sem sync até recarregar a página). */
      initPromise = null;
      window.addEventListener("online", function () { init(); }, { once: true });
      var sdkCode = (e && e.code) || "";
      status("⚠️ Não consegui carregar o Firebase" + (sdkCode ? " (código: " + sdkCode + ")" : "") +
        ". Confira a internet e recarregue a página; o que está guardado neste aparelho não foi apagado.", "⚠️ Sync indisponível");
    }
  }
  function clearWrongAccountState() {
    try { localStorage.removeItem("galeria-perfil"); } catch (e) {}
    try {
      Object.keys(localStorage).forEach(function (k) {
        if (k.indexOf("firebase:authUser") === 0) localStorage.removeItem(k);
      });
    } catch (e) {}
    /* Fotos/textos locais ficam no IndexedDB e NÃO são apagados. */
  }
  /* Correção do Claude: janela do Google no mesmo toque, em todos os
     aparelhos, e sem await antes do popup, senão o Safari bloqueia
     a janela. v57: se o navegador bloquear/não aceitar popup (Android
     PWA/WebView, Chrome com pop-ups bloqueados), cai para o login por
     redirecionamento — exceto no Safari/iPhone, onde o redirect volta
     sem usuário (armazenamento particionado) e o plano B é o e-mail. */
  function doLogin() {
    var provider = new window.firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    if (isInAppBrowser()) return Promise.reject({ code: "auth/disallowed-useragent" });
    return auth.signInWithPopup(provider).catch(function (e) {
      if (!canRedirectFallback(e)) throw e;
      try { sessionStorage.setItem("galeria-login-redirect", String(Date.now())); } catch (_) {}
      status("Abrindo o login do Google nesta mesma janela…", "🔐 Entrando");
      return auth.signInWithRedirect(provider);
    });
  }
  /* Volta do login por redirecionamento: mostra o erro, se houver, e
     avisa quando o navegador perdeu o login no caminho. */
  function handleRedirectReturn() {
    var pending = "";
    try { pending = sessionStorage.getItem("galeria-login-redirect") || ""; sessionStorage.removeItem("galeria-login-redirect"); } catch (e) {}
    /* Só consulta quando este app pediu o redirect: evita carregar o
       iframe do Google em toda abertura. */
    if (!pending || !auth || typeof auth.getRedirectResult !== "function") return;
    auth.getRedirectResult().then(function (r) {
      if (!(r && r.user) && !auth.currentUser)
        status("⚠️ O navegador não devolveu o login do Google. Tente “Entrar com Google” de novo ou use “Continuar com e-mail” (link sem senha).", "⚠️ Login não concluiu");
    }, function (e) {
      if (!(e && e.code === "auth/no-auth-event")) status(erroLogin(e), "⚠️ Login não concluiu");
    });
  }
  /* Uma tentativa por vez (Entrar e Trocar dividem a mesma trava, senão
     abrem duas janelas e uma cancela a outra). Trava vencida é liberada. */
  function startLoginAttempt(kind, waitText) {
    if (framed()) return; // v67: sem popup de login dentro de frame alheio
    saindo = false; // entrar de novo, por vontade da pessoa
    if ((loggingIn || switching) && Date.now() - loginStartedAt < LOGIN_STALE_MS) {
      /* v68: toque durante a tentativa não fica mudo */
      status("⏳ A janela do Google já está aberta: conclua lá (ou feche e toque de novo em instantes). Se ela não apareceu, use “Continuar com e-mail”.", "🔐 Entrando");
      return;
    }
    if (!configured) {
      status("⏳ Ainda falta a configuração do Firebase.", "⏳ Sincronização aguarda configuração");
      return;
    }
    var seq = ++loginSeq;
    loginStartedAt = Date.now();
    loggingIn = kind === "login"; switching = kind === "switch";
    status(waitText, "🔐 Entrando");
    var finish = function () {
      if (seq !== loginSeq) return; // tentativa velha: ignora
      loggingIn = false; switching = false;
      /* v76: re-login com a mesma conta pode não disparar
         onAuthStateChanged; avisa o app direto se já é do casal. */
      try {
        var u = auth && auth.currentUser;
        if (u && u.email && coupleOk(u.email) && u.emailVerified !== false) notifyAuth(u.email, true);
      } catch (e) {}
    };
    var fail = function (e) {
      if (seq !== loginSeq) return;
      status(erroLogin(e), "⚠️ Login não concluiu"); finish();
    };
    if (ensureAuthSync()) {
      /* Mesmo toque: popup direto, sem sair da conta atual antes. */
      doLogin().then(finish, fail);
    } else {
      init(hooks).then(function () {
        if (!auth) throw { code: "auth/internal-error" };
        return doLogin();
      }).then(finish, fail);
    }
  }
  function login() {
    startLoginAttempt("login", "Abrindo o login do Google… escolha o e-mail certo.");
  }
  /* Direto para a escolha de e-mail, sem sair antes: o prompt
     select_account mostra as contas e a escolhida substitui a atual.
     v57: NÃO derruba os listeners antes — se a pessoa cancelar ou
     escolher a mesma conta, o onAuthStateChanged não dispara de novo e
     a galeria ficava sem tempo real até recarregar. A troca real de
     conta já refaz/derruba os listeners no onAuthStateChanged. */
  function switchAccount() {
    startLoginAttempt("switch", "Escolha o e-mail certo do Vitor ou da Lenara.");
  }
  /* Plano B (Claude v17): entrar pelo link no e-mail, sem senha.
     Só e-mails do casal recebem link; qualquer outro é recusado aqui
     e também nas regras do Firestore. */
  function emailLinkUrl() {
    return location.origin + location.pathname;
  }
  function cleanEmailLinkFromUrl() {
    try {
      var url = new URL(location.href);
      ["apiKey","oobCode","mode","lang","continueUrl"].forEach(function (k) {
        url.searchParams.delete(k);
      });
      history.replaceState(null, "", url.pathname + url.search + url.hash);
    } catch (e) {}
  }
  async function completeEmailLink(email, link) {
    await auth.signInWithEmailLink(email, link || location.href);
    try { localStorage.removeItem("galeria-email-link"); } catch (e) {}
    if (!link) cleanEmailLinkFromUrl();
    status("☁️ Entrando pelo link do e-mail…", "☁️ Entrando");
  }
  function isLinkExpired(e) {
    return !!(e && (e.code === "auth/invalid-action-code" || e.code === "auth/expired-action-code"));
  }
  function emailLink(email) {
    if (framed()) return; // v67: sem link de login dentro de frame alheio
    saindo = false; // entrar de novo, por vontade da pessoa
    var raw = String(email || "").trim();
    email = raw.toLowerCase();
    if (emailLinking) return;
    /* v57: no iPhone com o app instalado, o link do e-mail abre no Safari
       (outro armazenamento) e o app continua sem login. Plano: copiar o
       link do e-mail e colar neste campo — o app conclui aqui mesmo. */
    if (/^https?:\/\//i.test(raw)) {
      if (!ensureAuthSync()) {
        status("⚠️ Não consegui carregar o login. Confira a internet e recarregue a página.", "⚠️ Login não concluiu");
        return;
      }
      var saved = "";
      try { saved = String(localStorage.getItem("galeria-email-link") || "").trim().toLowerCase(); } catch (e) {}
      if (!auth.isSignInWithEmailLink(raw)) {
        status("⚠️ Esse endereço não é o link de entrada. Cole o link inteiro do e-mail “Entrar na galeria” ou digite seu e-mail.", "⚠️ Link inválido");
        return;
      }
      if (!saved || !coupleOk(saved)) {
        status("✉️ Primeiro digite seu e-mail autorizado e toque em “Enviar link para meu e-mail” para receber um link novo neste aparelho.", "✉️ Falta o e-mail");
        return;
      }
      emailLinking = true;
      status("☁️ Entrando pelo link colado…", "☁️ Entrando");
      completeEmailLink(saved, raw).then(function () { emailLinking = false; }, function (e) {
        emailLinking = false;
        status(isLinkExpired(e) ? "⚠️ Esse link já foi usado ou expirou. Digite seu e-mail e peça um novo." : erroLogin(e), "⚠️ Login não concluiu");
      });
      return;
    }
    if (!configured) {
      status("⏳ Ainda falta a configuração do Firebase.", "⏳ Sincronização aguarda configuração");
      return;
    }
    if (!email) { status(erroLogin({ code: "auth/missing-email" }), "⚠️ Falta o e-mail"); return; }
    if (!coupleOk(email)) {
      status("⛔ Esse e-mail não é do casal. Use o e-mail autorizado do Vitor ou da Lenara.", "⛔ E-mail não autorizado");
      return;
    }
    if (!ensureAuthSync()) {
      status("⚠️ Não consegui carregar o login. Confira a internet e recarregue a página.", "⚠️ Login não concluiu");
      return;
    }
    emailLinking = true;
    var finish = function () { emailLinking = false; };
    var fail = function (e) { status(erroLogin(e), "⚠️ Login não concluiu"); finish(); };
    /* Se a página foi aberta pelo link e o e-mail não estava guardado
       neste aparelho, o mesmo botão conclui a entrada. */
    if (auth.isSignInWithEmailLink(location.href)) {
      completeEmailLink(email).then(finish, function(e){
        if(isLinkExpired(e)){ cleanEmailLinkFromUrl(); try{localStorage.removeItem("galeria-email-link");}catch(_){} status("⚠️ Esse link expirou. Toque em “Enviar link para meu e-mail” para receber um novo.","⚠️ Link expirado"); finish(); }
        else fail(e);
      });
      return;
    }
    /* Evita pedir vários links seguidos (auth/quota-exceeded). */
    if (email === lastLinkEmail && Date.now() - lastLinkAt < 30000) {
      status("✉️ O link já foi enviado para " + email + " agora há pouco. Confira a caixa de entrada e o spam; em 30 segundos dá para pedir outro.", "✉️ Confira seu e-mail");
      finish();
      return;
    }
    status("Enviando o link para " + email + "…", "✉️ Enviando link");
    auth.sendSignInLinkToEmail(email, {
      url: emailLinkUrl(), handleCodeInApp: true
    }).then(function () {
      try { localStorage.setItem("galeria-email-link", email); } catch (e) {}
      lastLinkEmail = email; lastLinkAt = Date.now();
      status(isStandalone()
        ? "✉️ Link enviado para " + email + ". No app instalado: no e-mail, segure o dedo no botão do link, toque em “Copiar” e cole aqui no campo do e-mail, depois toque em “Entrar com o link colado”. (Se tocar direto, ele entra só no navegador.)"
        : "✉️ Link enviado para " + email + ". Abra o e-mail neste aparelho e toque no link para entrar.", "✉️ Confira seu e-mail");
      finish();
    }, fail);
  }
  /* Ao abrir pelo link do e-mail, conclui sozinho se o e-mail estiver
     guardado neste aparelho; senão pede para digitar o mesmo e-mail. */
  function tryCompleteEmailLinkOnLoad() {
    if (!ensureAuthSync()) return;
    if (!auth.isSignInWithEmailLink(location.href)) return;
    var email = "";
    try { email = localStorage.getItem("galeria-email-link") || ""; } catch (e) {}
    email = String(email).trim().toLowerCase();
    if (email && coupleOk(email)) {
      emailLinking = true;
      completeEmailLink(email).then(function () { emailLinking = false; }, function (e) {
        emailLinking = false;
        if (isLinkExpired(e)) {
          /* sem isso, cada recarga tentava de novo o link velho */
          cleanEmailLinkFromUrl();
          try { localStorage.removeItem("galeria-email-link"); } catch (_) {}
        }
        status(erroLogin(e), "⚠️ Login não concluiu");
      });
    } else {
      status("✉️ Você abriu pelo link do e-mail. Digite o mesmo e-mail autorizado aqui embaixo e toque em “Concluir entrada”.", "✉️ Quase lá");
    }
  }
  /* Botão “Atualizar app”: limpa sessão velha sem tocar nas
     fotos/textos locais (IndexedDB fica intacto). */
  async function clearOldSession() {
    /* v62: trava local primeiro e invalida pendentes; signOut que
       falha nunca deixa o app aberto. saindo fica ligado até o reload
       do "Atualizar app" (app.js recarrega logo depois). */
    saindo = true;
    travarGate("", "");
    try { if (auth && auth.currentUser) await auth.signOut(); } catch (e) {}
    clearWrongAccountState();
    try { localStorage.removeItem("galeria-email-link"); } catch (e) {}
    try { sessionStorage.clear(); } catch (e) {}
    notifyAuth("", false);
  }
  async function logout() {
    /* v62 (F2-02): sair trava localmente NA HORA — geração invalidada,
       listeners parados, gate fechado — antes de qualquer await. Se o
       signOut falhar na rede, o app continua travado neste aparelho
       (a sessão do Firebase pode seguir viva até reconectar, mas nada
       abre sem entrar de novo). Sair nunca deixa o app aberto e nunca
       apaga fotos/textos locais. */
    saindo = true;
    travarGate("Você saiu. Toque em Entrar com Google e escolha o e-mail certo.", "🔐 Entrar");
    try {
      await init(hooks);
      if (auth && auth.currentUser) await auth.signOut();
      clearWrongAccountState();
      notifyAuth("", false);
      status("Você saiu. Toque em Entrar com Google e escolha o e-mail certo.", "🔐 Entrar");
    } catch (e) {
      clearWrongAccountState();
      notifyAuth("", false);
      status("Você saiu neste aparelho e a galeria travou. A saída na nuvem não confirmou (sem internet?) — ao reconectar, entre de novo para concluir. Toque em Entrar com Google e escolha o e-mail certo.", "🔐 Entrar");
    } finally {
      saindo = false;
    }
  }
  /* v62: token para backup/notificação só da sessão autorizada
     corrente. Se sair/trocar enquanto o token vem, rejeita (backup da
     sessão velha não sai); se o erro confirmar sessão revogada, religa
     o gate. Falta de rede só rejeita — acervo local continua aberto. */
  function getIdTokenAutorizado() {
    if (!user || !geracaoAtual(authGen, authUid))
      return Promise.reject(new Error("sem login autorizado"));
    var gen = authGen, uid = authUid, dono = user;
    return dono.getIdToken().then(function (token) {
      if (!geracaoAtual(gen, uid)) throw new Error("sessão trocou");
      return token;
    }, function (e) {
      if (geracaoAtual(gen, uid) &&
          decisaoErroToken(e, navigator.onLine) === "travar")
        travarGate(MSG_SESSAO_EXPIRADA, "🔐 Sessão expirada");
      throw e;
    });
  }
  window.GaleriaSync = {
    configured: configured, init: init, login: login, flush: flush,
    switchAccount: switchAccount, logout: logout,
    emailLink: emailLink, clearOldSession: clearOldSession,
    loadOlderChat: loadOlderChat, chatHasMore: function () { return chatHasMore; },
    /* v61: app.js chama loadOlderPhotos() ao rolar o feed até o fim
       (e pode usar photosHasMore() para mostrar/esconder "carregar mais").
       v106: resolve "pagina"|"fim"|"sem-cursor"|"erro" (não boolean). */
    loadOlderPhotos: loadOlderPhotos, photosHasMore: function () { return photosHasMore; },
    /* v106: botão Reconectar do banner (zera retriedCol/backoff/teto
       de permissão, listen()+flush(), devolve boolean) e a última
       sincronização com o servidor em ms (0 = nenhuma nesta sessão),
       para o banner mostrar "sincronizado às HH:MM" sem chute. */
    reconectar: reconectar,
    ultimaSincronizacaoServidor: ultimaSyncServidorMs,
    /* v62 (F2-09): e-mail/token só da sessão autorizada corrente —
       conta de fora mantida em sessão não vaza e-mail nem token. */
    userEmail: function () {
      return geracaoAtual(authGen, authUid) ? user.email : "";
    },
    getIdToken: getIdTokenAutorizado,
    /* v67: papel pelo índice na lista de hashes (0 Vitor, 1 Lenara, "" fora) */
    coupleRole: coupleRole,
    /* v70: vídeo sob demanda (toque no ▶) e limites dos pedaços */
    baixarVideo: baixarVideo,
    videoManifestoOk: videoManifestoOk,
    VIDEO: { CHUNK_CHARS: VIDEO_CHUNK_CHARS, CHUNK_BYTES: VIDEO_CHUNK_BYTES, MAX_CHUNKS: VIDEO_MAX_CHUNKS, MAX_BYTES: VIDEO_MAX_BYTES, MIMES: VIDEO_MIMES.slice() }
  };
  /* v62: gancho mínimo de teste (funções puras, sem dado nenhum) para
     quality-tests/v62-gate.spec.mjs provar a classificação de erro de
     token sem Firebase/rede reais. Não muda comportamento. */
  window.__galeriaSyncTest = {
    classificarErroToken: classificarErroToken,
    decisaoErroToken: decisaoErroToken,
    geracao: function () { return { gen: authGen, uid: authUid }; },
    /* v67: v67-p2p3.spec.mjs prova hash/casal/papel com config fixture */
    coupleOk: coupleOk, coupleRole: coupleRole, sha256Hex: sha256Hex,
    /* v70: v70-video.spec.mjs prova fatiar/remontar sem Firebase */
    pedacoVideoB64: pedacoVideoB64, montarVideo: montarVideo, chunkId: chunkId,
    videoChunkCount: videoChunkCount, videoManifestoOk: videoManifestoOk,
    /* v107: espelho 703 + reparo (funções puras, dados sintéticos) */
    validarPayload703: validarPayload703, repararPayload703: repararPayload703,
    hashPayload703: hashPayload703, REPAIR_VER: REPAIR_VER
  };
})();
