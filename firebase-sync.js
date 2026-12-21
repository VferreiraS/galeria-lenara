/* Sincronização Galeria Lenara (Firebase) — projeto galeria-lenara, Spark.
   Auth Google + Firestore (photos, chat — coleções liberadas nas regras publicadas), onSnapshot em
   tempo real e fila offline (pendingSync) que reenvia sozinha ao voltar
   a conexão. SEM Storage (exigiria Blaze): fotos e stories de foto vão
   comprimidos (até ~900 KB) dentro do documento do Firestore; story de
   vídeo fica só neste aparelho. */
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
  var loginSeq = 0, loginStartedAt = 0, LOGIN_STALE_MS = 10000;
  var lastLinkEmail = "", lastLinkAt = 0;

  function diag() {
    var u = auth && auth.currentUser;
    return "conta conectada" +
      ", verificado: " + (u ? String(!!u.emailVerified) : "?") +
      ", projeto: " + (cfg.projectId || "?");
  }
  function status(text, seal) {
    if (hooks && hooks.onStatus) hooks.onStatus(text, seal);
  }
  function erroLogin(e) {
    var code = (e && e.code) || "";
    var map = {
      "auth/popup-blocked": isIOS() ? "O iPhone bloqueou a janela do Google. Libere assim: Ajustes → Safari → desligue “Bloquear Pop-ups”. Depois volte e toque em Entrar com Google." : "O navegador bloqueou a janela do Google. Libere pop-ups para este site e toque de novo.",
      "auth/popup-closed-by-user": "A janela do Google fechou antes de concluir. Toque em Trocar de conta e escolha o e-mail certo; se fechar de novo, abra o link no Chrome (não no app instalado).",
      "auth/cancelled-popup-request": "Toque em Trocar de conta para concluir o login.",
      "auth/operation-not-supported-in-this-environment": "Este navegador não aceita esse tipo de login. Abra o link no Chrome atualizado.",
      "auth/unauthorized-continue-uri": "Endereço de retorno não autorizado no Firebase.",
      "auth/unauthorized-domain": "Este endereço ainda não está autorizado no Firebase. Confira em Authentication → Domínios autorizados: vferreiras.github.io",
      "auth/operation-not-allowed": "Esse tipo de login ainda não está ativado no console do Firebase (Authentication → método de login).",
      "auth/network-request-failed": "Sem internet para entrar. Confira a conexão e toque de novo.",
      "auth/web-storage-unsupported": "Este navegador bloqueou o armazenamento do login. Abra no Chrome/Safari, fora de aba anônima.",
      "auth/internal-error": "O Google não concluiu o login. Toque de novo; se repetir, feche e abra o app.",
      "auth/disallowed-useragent": "Abra esta página no Chrome para entrar. O login do Google não funciona dentro do WhatsApp/Instagram/Facebook.",
      "auth/user-cancelled": "Login cancelado. Toque em Trocar de conta e escolha o e-mail certo.",
      "auth/too-many-requests": "Muitas tentativas seguidas. Espere um minuto e toque de novo.",
      "auth/account-exists-with-different-credential": "Esse e-mail já entrou de outro jeito. Toque em Trocar de conta e escolha o e-mail certo.",
      "auth/credential-already-in-use": "Essa conta já está em uso. Toque em Trocar de conta e escolha o e-mail certo.",
      "auth/invalid-email": "Esse e-mail não parece válido. Confira e toque de novo.",
      "auth/missing-email": "Digite seu e-mail autorizado para receber o link.",
      "auth/invalid-action-code": "Esse link de e-mail já foi usado ou expirou. Peça um link novo em “Entrar pelo e-mail”.",
      "auth/expired-action-code": "Esse link de e-mail expirou. Peça um link novo em “Entrar pelo e-mail”.",
      "auth/quota-exceeded": "Muitos links pedidos seguidos. Espere alguns minutos e tente de novo."
    };
    return "⚠️ " + (map[code] || "Não consegui entrar. Toque em Trocar de conta e escolha o e-mail certo.") + (code ? " (código: " + code + ")" : "");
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
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = src; s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }
  async function loadSdk() {
    var base = "https://www.gstatic.com/firebasejs/10.12.2/";
    /* v57: não recarrega o que já veio (recarregar o app-compat zera o firebase global) */
    if (!window.firebase) await loadScript(base + "firebase-app-compat.js");
    if (!window.firebase.auth) await loadScript(base + "firebase-auth-compat.js");
    if (!window.firebase.firestore) await loadScript(base + "firebase-firestore-compat.js");
  }
  function coupleOk(email) {
    var list = (cfg.coupleEmails || []).map(function (e) {
      return String(e || "").trim().toLowerCase();
    }).filter(function (e) { return e && e.indexOf("exemplo.com") === -1; });
    return list.indexOf(String(email || "").trim().toLowerCase()) !== -1;
  }
  /* SDK carregado no HTML: auth pronto já na abertura, para a janela do
     Google abrir no MESMO toque (iPhone bloqueia popup após await). */
  function ensureAuthSync() {
    if (auth && db) return true;
    if (!configured || !window.firebase) return false;
    try {
      if (!window.firebase.apps.length) window.firebase.initializeApp(cfg);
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
  function cleanForRemote(item) {
    var out = {};
    ["id","type","caption","text","place","date","author","favorite",
     "deleted","mediaType","lat","lng","expiresAt","createdAt","updatedAt","thumb","targetId","readBy","seenAt",
     "dataUrl","mime","bio","spotifyUrl","spotifyTitle","musicIdx","archived","hideLikes","commentsOff","pinned","pinnedAt","carouselId","carouselIndex","replyTo","replyText","replyAuthor","kind","durationMs","fileName","fileSize",
     /* v60: vínculo da resposta e emoji da reação (sem eles o outro aparelho recebe um comentário solto ou uma reação vazia) */
     "parentId","emoji"].forEach(function (k) {
       if (item[k] !== undefined) out[k] = item[k];
     });
    return out;
  }
  /* Comprime a foto para caber no documento do Firestore (limite 1 MiB):
     dataUrl final com no máximo ~900 KB, reduzindo lado/qualidade. */
  var MAX_DOC_IMAGE = 900 * 1024;
  function compressDataUrl(dataUrl) {
    return new Promise(function (resolve, reject) {
      if (!dataUrl || dataUrl.length <= MAX_DOC_IMAGE) return resolve(dataUrl || "");
      var img = new Image();
      img.onload = function () {
        var sides = [1200, 1000, 800, 640, 480];
        var qualities = [0.7, 0.6, 0.5, 0.4];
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
    /* Áudio/arquivo NUNCA passam pelo compressor de imagem (apagaria o conteúdo).
       Mídia já sincronizada não re-sobe no "visto" (readBy): só os campos leves. */
    if (item.mediaSynced && !item.deleted && (item.kind === "audio" || item.mediaType === "file" || item.mediaType === "image") && item.type === "chat") {
      delete data.dataUrl; delete data.thumb;
    } else if (item.deleted) {
      /* v59: exclusão não deixa legenda/texto/lugar na nuvem. */
      data.dataUrl = ""; data.thumb = ""; data.caption = ""; data.text = "";
      data.place = ""; data.lat = null; data.lng = null; data.replyText = ""; data.bio = "";
      /* v60: tombstone de resposta/reação não guarda emoji nem vínculo na nuvem */
      data.emoji = ""; data.parentId = ""; data.replyAuthor = "";
    } else if (data.dataUrl && item.kind !== "audio" && item.mediaType !== "file") {
      data.dataUrl = await compressDataUrl(data.dataUrl);
    }
    /* thumb pequena já cabe; se estourar junto, a foto principal basta */
    if (data.thumb && data.dataUrl &&
        data.thumb.length + data.dataUrl.length > MAX_DOC_IMAGE) data.thumb = "";
    var total = (data.dataUrl || "").length + (data.thumb || "").length;
    /* v57: mede o documento inteiro em bytes UTF-8 (legenda/texto com acento
       também contam), para não bater no limite de 1 MiB do Firestore. */
    var bytes = total;
    try { bytes = new Blob([JSON.stringify(data)]).size; } catch (e) {}
    if (total > 950 * 1024 || bytes > 1000000) {
      var err = new Error("item grande demais para sincronizar (" + Math.round(Math.max(total, bytes) / 1024) + " KB)");
      err.code = "local/too-large"; throw err;
    }
    return data;
  }
  var retryTimer = null, filaPausada = false, blockedRetried = false;
  function ehTemporario(code) {
    return ["unavailable","deadline-exceeded","aborted","internal","resource-exhausted","cancelled"].indexOf(code) !== -1;
  }
  function agendarRetry(ms) {
    if (retryTimer) return;
    retryTimer = setTimeout(function () { retryTimer = null; flush(); }, ms);
  }
  function mensagemSync(code, fila) {
    var map = {
      "permission-denied": "Guardado neste aparelho, mas a nuvem recusou por permissão. Confira se entrou com a conta autorizada do casal.",
      "unauthenticated": "Sua sessão expirou. Entre de novo para enviar o que está guardado neste aparelho.",
      "unavailable": "Sem conexão com a nuvem agora — envia sozinho ao reconectar.",
      "deadline-exceeded": "A conexão demorou demais — tento de novo sozinho.",
      "resource-exhausted": "A nuvem pediu uma pausa (limite temporário) — tento de novo em alguns minutos.",
      "invalid-argument": "Um item ficou grande demais para sincronizar e está guardado neste aparelho.",
      "local/too-large": "Um item ficou grande demais para sincronizar (limite de ~1 MB) e está guardado neste aparelho.",
      "local/decode": "Não consegui ler uma foto guardada neste aparelho para sincronizar."
    };
    return "⚠️ " + (map[code] || "Não consegui sincronizar agora; fica guardado neste aparelho.") +
      " " + fila + " item(ns) na fila. (código: " + code + ")";
  }
  async function flush() {
    if (!configured || !hooks || flushing) return;
    var fila = hooks.getItems().filter(function (i) { return i.pendingSync; });
    if (!fila.length) return;
    if (!user || !coupleOk(user.email) || !db) {
      status("⏳ " + fila.length + " item(ns) guardado(s) neste aparelho — entram na nuvem ao entrar com a conta autorizada.", "⏳ " + fila.length + " na fila");
      return;
    }
    if (navigator.onLine === false) {
      status("⏳ Sem internet: " + fila.length + " item(ns) guardado(s) neste aparelho, enviam ao reconectar.", "⏳ " + fila.length + " na fila");
      return;
    }
    flushing = true;
    var primeiroErro = null;
    /* v57: item bloqueado volta a tentar se foi editado depois do bloqueio,
       e todos os bloqueados tentam uma vez por abertura do app. */
    var retryBlocked = !blockedRetried; blockedRetried = true;
    try {
      var agora = Date.now();
      var devidos = fila.filter(function (i) {
        if (i.syncState === "blocked" && !retryBlocked &&
            (i.syncBlockedVer === undefined || i.syncBlockedVer === (i.updatedAt || 0))) return false;
        return (i.syncNextRetryAt || 0) <= agora;
      });
      for (var n = 0; n < devidos.length; n++) {
        var item = devidos[n];
        try {
          if (item.mediaType === "video") {
            item.pendingSync = false; item.localOnly = true;
            await hooks.saveItem(item); continue;
          }
          var col = item.type === "chat" ? "chat" : "photos";
          var ver = item.updatedAt;
          var data = await prepareForRemote(item);
          if (item.type === "chat" && !item.authorEmail) data.authorEmail = user.email;
          await db.collection(col).doc(item.id).set(data, { merge: true });
          if (item.type === "chat" && item.dataUrl && data.dataUrl) item.mediaSynced = true;
          item.syncAttempts = 0; item.syncLastErrorCode = ""; item.syncNextRetryAt = 0; item.syncState = "";
          /* v57: editado enquanto enviava (ex.: curtir durante o upload da foto)?
             continua na fila para mandar a versão nova, em vez de perder a edição. */
          if (item.updatedAt === ver) item.pendingSync = false;
          await hooks.saveItem(item);
        } catch (e) {
          var code = String((e && (e.code || e.name)) || "desconhecido");
          primeiroErro = primeiroErro || code;
          item.syncAttempts = (item.syncAttempts || 0) + 1;
          item.syncLastErrorCode = code;
          if (code === "permission-denied" || code === "unauthenticated") {
            filaPausada = true;
            await hooks.saveItem(item);
            break;
          }
          if (!ehTemporario(code)) { item.syncState = "blocked"; item.syncBlockedVer = item.updatedAt || 0; }
          else item.syncNextRetryAt = Date.now() +
            Math.min(300000, 2000 * Math.pow(2, item.syncAttempts - 1)) + Math.random() * 1000;
          await hooks.saveItem(item);
        }
      }
    } finally { flushing = false; }
    var restantes = hooks.getItems().filter(function (i) { return i.pendingSync; });
    if (!restantes.length) {
      filaPausada = false;
      status("☁️ Sincronizado entre os aparelhos", "☁️ Sincronizado");
      return;
    }
    var comErro = restantes.filter(function (i) { return i.syncLastErrorCode; });
    var codeFinal = primeiroErro || (comErro[0] && comErro[0].syncLastErrorCode) || "";
    /* v57: item que só entrou na fila durante o envio não é erro */
    if (!codeFinal) status("⏳ Enviando " + restantes.length + " item(ns) para a nuvem…", "⏳ " + restantes.length + " enviando");
    else status(mensagemSync(codeFinal, restantes.length), "⚠️ " + restantes.length + " na fila");
    if (!filaPausada) {
      var esperas = restantes
        .filter(function (i) { return i.syncState !== "blocked"; })
        .map(function (i) { return Math.max(1000, (i.syncNextRetryAt || 0) - Date.now()); });
      if (esperas.length) agendarRetry(Math.min.apply(null, esperas));
    }
  }
  var chatCursor = null, chatHasMore = true, chatLoadingOlder = false;
  function deliverBatch(snap) {
    var batch = [];
    snap.docChanges().forEach(function (ch) {
      if (ch.type === "removed") return; // fora da janela != apagado
      batch.push(ch.doc.data());
    });
    if (!batch.length || !hooks) return;
    /* v57: lotes em fila (um de cada vez, na ordem dos snapshots) e com catch:
       antes uma falha do IndexedDB (ex.: sem espaço no iPhone) virava
       rejeição sem tratamento e o usuário não sabia por que nada aparecia. */
    applyChain = applyChain.then(function () {
      if (hooks.applyRemoteBatch) return hooks.applyRemoteBatch(batch);
      return batch.reduce(function (p, d) {
        return p.then(function () { return hooks.applyRemote(d); });
      }, Promise.resolve());
    }).catch(function (e) {
      var name = String((e && (e.name || e.code)) || "erro");
      status(/quota/i.test(name)
        ? "⚠️ Pouco espaço neste aparelho: não consegui guardar o que chegou da nuvem. Libere espaço e reabra o app."
        : "⚠️ Não consegui guardar neste aparelho o que chegou da nuvem (código: " + name + "). Reabra o app.",
        "⚠️ Erro ao guardar");
    });
  }
  async function loadOlderChat() {
    if (!db || !chatCursor || !chatHasMore || chatLoadingOlder) return false;
    chatLoadingOlder = true;
    try {
      var snap = await db.collection("chat").orderBy("createdAt", "desc")
        .startAfter(chatCursor).limit(50).get();
      if (snap.docs.length) chatCursor = snap.docs[snap.docs.length - 1];
      chatHasMore = snap.docs.length === 50;
      var batch = snap.docs.map(function (d) { return d.data(); });
      if (batch.length && hooks.applyRemoteBatch) {
        /* v57: entra na mesma fila dos snapshots, sem atropelar um lote em andamento */
        var job = applyChain.then(function () { return hooks.applyRemoteBatch(batch); });
        applyChain = job.catch(function () {});
        await job;
      }
      return batch.length > 0;
    } catch (e) { return false; } finally { chatLoadingOlder = false; }
  }
  function listen() {
    unsub.forEach(function (u) { u(); }); unsub = [];
    /* v57: sem conta autorizada não escuta (evita reabrir listeners depois de
       sair/trocar quando um getIdToken atrasado chama listen()). */
    if (!db || !user || !hooks) return;
    var gen = ++listenGen;
    listenDead = false;
    ["photos", "chat"].forEach(function (col) {
      var query = col === "chat"
        ? db.collection(col).orderBy("createdAt", "desc").limit(100)
        : db.collection(col);
      unsub.push(query.onSnapshot(function (snap) {
        retriedCol[col] = false;
        if (col === "chat" && snap.docs.length) {
          var last = snap.docs[snap.docs.length - 1];
          if (!chatCursor || (last.data().createdAt || 0) < (chatCursor.data().createdAt || 0)) chatCursor = last;
          if (snap.docs.length < 100) chatHasMore = false;
        }
        if (!hooks.getItems().some(function (i) { return i.pendingSync; }))
          status("☁️ Sincronizado entre os aparelhos", "☁️ Sincronizado");
        deliverBatch(snap);
      }, function (e) {
        if (gen !== listenGen) return;
        /* v57: uma nova tentativa POR coleção. Antes, um snapshot bom de photos
           zerava o flag e um erro permanente em chat virava laço infinito de
           renovar token + reabrir listeners. */
        if (!retriedCol[col] && auth && auth.currentUser) {
          retriedCol[col] = true;
          auth.currentUser.getIdToken(true).then(function () {
            if (gen === listenGen) { listen(); flush(); }
          }, function () { if (gen === listenGen) listen(); });
          return;
        }
        listenDead = true; // reabre ao voltar para o app (visibilitychange)
        status("⚠️ Sem acesso à sincronização em " + col + " (código: " + ((e && e.code) || "desconhecido") + "; " + diag() + "). Toque em Atualizar app e entre de novo.", "⚠️ Sync: " + ((e && e.code) || "sem acesso"));
      }));
    });
  }
  function init(h) {
    if (h) hooks = h;
    if (!initPromise) initPromise = doInit();
    return initPromise;
  }
  async function doInit() {
    if (!configured) {
      status("⏳ Aguardando configuração do Firebase.", "⏳ Sincronização aguarda configuração");
      return;
    }
    try {
      if (!ensureAuthSync()) {
        await loadSdk();
        if (!ensureAuthSync()) throw { code: "auth/internal-error" };
      }
      try { await auth.setPersistence(window.firebase.auth.Auth.Persistence.LOCAL); } catch (e) {}
      /* v57: no WebKit (iPhone) o IndexedDB às vezes trava e enablePersistence
         nunca responde; sem limite de tempo o login nem aparecia. Segue sem
         cache offline do Firestore se demorar (a fila pendingSync continua). */
      try {
        var pers = db.enablePersistence({ synchronizeTabs: true }).catch(function () {});
        await Promise.race([pers, new Promise(function (r) { setTimeout(r, 6000); })]);
      } catch (e) {}
      handleRedirectReturn();
      tryCompleteEmailLinkOnLoad();
      auth.onAuthStateChanged(function (u) {
        user = u;
        if (!u) {
          unsub.forEach(function (fn) { fn(); }); unsub = [];
          notifyAuth("", false);
          status("Entre com Google ou pelo link no e-mail para abrir a galeria.", "🔐 Entrar");
          return;
        }
        if (!coupleOk(u.email)) {
          user = null; // bloqueado: sem listen/flush, mas mantém a sessão para Trocar/Sair funcionar
          unsub.forEach(function (fn) { fn(); }); unsub = [];
          notifyAuth(u.email, false);
          status("⛔ Essa conta não é autorizada. Toque em “Trocar de conta / Entrar com outro e-mail” e escolha o e-mail certo do Vitor ou da Lenara.", "⛔ E-mail não autorizado");
          return;
        }
        if (u.emailVerified === false) {
          user = null;
          unsub.forEach(function (fn) { fn(); }); unsub = [];
          notifyAuth(u.email, false);
          status("⚠️ Esse e-mail ainda não está verificado na conta Google. Verifique o e-mail na conta Google e toque em Trocar de conta.", "⚠️ E-mail não verificado");
          return;
        }
        /* v59: provedor conferido também no cliente (regras já conferem). */
        u.getIdTokenResult().then(function (r) {
          var prov = r && r.claims && r.claims.firebase && r.claims.firebase.sign_in_provider;
          if (prov !== "google.com" && prov !== "password") {
            user = null;
            unsub.forEach(function (fn) { fn(); }); unsub = [];
            notifyAuth(u.email, false);
            status("⛔ Essa forma de entrar não é autorizada. Use Google ou o link no e-mail.", "⛔ Entrada não autorizada");
            return;
          }
          notifyAuth(u.email, true);
          status("☁️ Sincronizando entre vocês", "☁️ Sincronizando");
          u.getIdToken(true).then(function () { listen(); flush(); }, function () { listen(); flush(); });
        }, function () { notifyAuth(u.email, false); });
      });
      window.addEventListener("online", function () { filaPausada = false; flush(); });
      document.addEventListener("visibilitychange", function () {
        if (document.hidden) return;
        if (listenDead && user) { retriedCol = {}; listen(); }
        flush();
      });
    } catch (e) {
      /* v57: abriu sem internet e o SDK não carregou? tenta de novo ao reconectar
         (antes ficava sem sync até recarregar a página). */
      initPromise = null;
      window.addEventListener("online", function () { init(); }, { once: true });
      status("⚠️ Não consegui carregar o Firebase. Confira a internet e recarregue a página.", "⚠️ Sync indisponível");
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
        status("⚠️ O navegador não devolveu o login do Google. Tente “Entrar com Google” de novo ou use o Plano B: entrar pelo link no e-mail.", "⚠️ Login não concluiu");
    }, function (e) {
      if (!(e && e.code === "auth/no-auth-event")) status(erroLogin(e), "⚠️ Login não concluiu");
    });
  }
  /* Uma tentativa por vez (Entrar e Trocar dividem a mesma trava, senão
     abrem duas janelas e uma cancela a outra). Trava vencida é liberada. */
  function startLoginAttempt(kind, waitText) {
    if ((loggingIn || switching) && Date.now() - loginStartedAt < LOGIN_STALE_MS) return;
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
        status("✉️ Primeiro digite seu e-mail autorizado e toque em “Entrar pelo e-mail” para receber um link novo neste aparelho.", "✉️ Falta o e-mail");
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
        if(isLinkExpired(e)){ cleanEmailLinkFromUrl(); try{localStorage.removeItem("galeria-email-link");}catch(_){} status("⚠️ Esse link expirou. Toque em “Entrar pelo e-mail” de novo para receber um novo.","⚠️ Link expirado"); finish(); }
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
        ? "✉️ Link enviado para " + email + ". No app instalado: no e-mail, segure o dedo no botão do link, toque em “Copiar” e cole aqui no campo do e-mail, depois toque em “Entrar pelo e-mail”. (Se tocar direto, ele entra só no navegador.)"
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
      status("✉️ Você abriu pelo link do e-mail. Digite o mesmo e-mail autorizado aqui embaixo e toque em “Entrar pelo e-mail” para concluir.", "✉️ Quase lá");
    }
  }
  /* Botão “Atualizar app”: limpa sessão velha sem tocar nas
     fotos/textos locais (IndexedDB fica intacto). */
  async function clearOldSession() {
    unsub.forEach(function (fn) { fn(); }); unsub = [];
    user = null;
    try { if (auth && auth.currentUser) await auth.signOut(); } catch (e) {}
    clearWrongAccountState();
    try { localStorage.removeItem("galeria-email-link"); } catch (e) {}
    try { sessionStorage.clear(); } catch (e) {}
    notifyAuth("", false);
  }
  async function logout() {
    try {
      await init(hooks);
      unsub.forEach(function (fn) { fn(); }); unsub = [];
      user = null;
      if (auth && auth.currentUser) await auth.signOut();
      clearWrongAccountState();
      notifyAuth("", false);
      status("Você saiu. Toque em Entrar com Google e escolha o e-mail certo.", "🔐 Entrar");
    } catch (e) {
      status(erroLogin(e), "⚠️ Não consegui sair");
    }
  }
  window.GaleriaSync = {
    configured: configured, init: init, login: login, flush: flush,
    switchAccount: switchAccount, logout: logout,
    emailLink: emailLink, clearOldSession: clearOldSession,
    loadOlderChat: loadOlderChat, chatHasMore: function () { return chatHasMore; },
    userEmail: function () { return auth && auth.currentUser ? auth.currentUser.email : ""; },
    getIdToken: function () {
      return (auth && auth.currentUser) ? auth.currentUser.getIdToken() : Promise.reject(new Error("sem login"));
    }
  };
})();
