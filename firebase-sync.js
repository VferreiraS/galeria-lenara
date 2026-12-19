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
  var unsub = [], flushing = false, syncRetried = false, initPromise = null, loggingIn = false, switching = false, emailLinking = false;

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
  function isIOS() { return /iPhone|iPad|iPod/i.test(navigator.userAgent || ""); }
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
    await loadScript(base + "firebase-app-compat.js");
    await loadScript(base + "firebase-auth-compat.js");
    await loadScript(base + "firebase-firestore-compat.js");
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
    if (auth) return true;
    if (!configured || !window.firebase) return false;
    try {
      if (!window.firebase.apps.length) window.firebase.initializeApp(cfg);
      auth = window.firebase.auth();
      db = window.firebase.firestore();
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
     "dataUrl","mime","bio","spotifyUrl","spotifyTitle","musicIdx","archived","hideLikes","commentsOff","pinned","pinnedAt","carouselId","carouselIndex","replyTo","replyText","replyAuthor","kind","durationMs","fileName","fileSize"].forEach(function (k) {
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
      data.dataUrl = ""; data.thumb = "";
    } else if (data.dataUrl && item.kind !== "audio" && item.mediaType !== "file") {
      data.dataUrl = await compressDataUrl(data.dataUrl);
    }
    /* thumb pequena já cabe; se estourar junto, a foto principal basta */
    if (data.thumb && data.dataUrl &&
        data.thumb.length + data.dataUrl.length > MAX_DOC_IMAGE) data.thumb = "";
    var total = (data.dataUrl || "").length + (data.thumb || "").length;
    if (total > 950 * 1024) {
      var err = new Error("item grande demais para sincronizar (" + Math.round(total / 1024) + " KB)");
      err.code = "local/too-large"; throw err;
    }
    return data;
  }
  var retryTimer = null, filaPausada = false;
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
    try {
      var agora = Date.now();
      var devidos = fila.filter(function (i) {
        return i.syncState !== "blocked" && (i.syncNextRetryAt || 0) <= agora;
      });
      for (var n = 0; n < devidos.length; n++) {
        var item = devidos[n];
        try {
          if (item.mediaType === "video") {
            item.pendingSync = false; item.localOnly = true;
            await hooks.saveItem(item); continue;
          }
          var col = item.type === "chat" ? "chat" : "photos";
          var data = await prepareForRemote(item);
          if (item.type === "chat") data.authorEmail = user.email;
          await db.collection(col).doc(item.id).set(data, { merge: true });
          item.pendingSync = false;
          item.syncAttempts = 0; item.syncLastErrorCode = ""; item.syncNextRetryAt = 0; item.syncState = "";
          if (item.type === "chat" && item.dataUrl) item.mediaSynced = true;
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
          if (!ehTemporario(code)) item.syncState = "blocked";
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
    var codeFinal = primeiroErro ||
      (restantes[0] && restantes[0].syncLastErrorCode) || "aguardando";
    status(mensagemSync(codeFinal, restantes.length), "⚠️ " + restantes.length + " na fila");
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
    if (!batch.length) return;
    if (hooks.applyRemoteBatch) hooks.applyRemoteBatch(batch);
    else batch.forEach(function (d) { hooks.applyRemote(d); });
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
      if (batch.length && hooks.applyRemoteBatch) await hooks.applyRemoteBatch(batch);
      return batch.length > 0;
    } catch (e) { return false; } finally { chatLoadingOlder = false; }
  }
  function listen() {
    unsub.forEach(function (u) { u(); }); unsub = [];
    ["photos", "chat"].forEach(function (col) {
      var query = col === "chat"
        ? db.collection(col).orderBy("createdAt", "desc").limit(100)
        : db.collection(col);
      unsub.push(query.onSnapshot(function (snap) {
        syncRetried = false;
        if (col === "chat" && snap.docs.length) {
          var last = snap.docs[snap.docs.length - 1];
          if (!chatCursor || (last.data().createdAt || 0) < (chatCursor.data().createdAt || 0)) chatCursor = last;
          if (snap.docs.length < 100) chatHasMore = false;
        }
        if (!hooks.getItems().some(function (i) { return i.pendingSync; }))
          status("☁️ Sincronizado entre os aparelhos", "☁️ Sincronizado");
        deliverBatch(snap);
      }, function (e) {
        if (!syncRetried && auth && auth.currentUser) {
          syncRetried = true;
          auth.currentUser.getIdToken(true).then(function () { listen(); flush(); }, function () { listen(); });
          return;
        }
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
      try { await db.enablePersistence({ synchronizeTabs: true }); } catch (e) {}
      tryCompleteEmailLinkOnLoad();
      auth.onAuthStateChanged(function (u) {
        user = u;
        if (!u) {
          notifyAuth("", false);
          status("Entre com Google ou pelo link no e-mail para abrir a galeria.", "🔐 Entrar");
          return;
        }
        if (!coupleOk(u.email)) {
          user = null; // bloqueado: sem listen/flush, mas mantém a sessão para Trocar/Sair funcionar
          unsub.forEach(function (fn) { fn(); }); unsub = [];
          notifyAuth(u.email, false);
          status("⛔ Você entrou com " + u.email + ", que não é autorizado. Toque em “Trocar de conta / Entrar com outro e-mail” e escolha o e-mail certo do Vitor ou da Lenara.", "⛔ E-mail não autorizado");
          return;
        }
        if (u.emailVerified === false) {
          user = null;
          unsub.forEach(function (fn) { fn(); }); unsub = [];
          notifyAuth(u.email, false);
          status("⚠️ O e-mail " + u.email + " ainda não está verificado na conta Google. Verifique o e-mail na conta Google e toque em Trocar de conta.", "⚠️ E-mail não verificado");
          return;
        }
        notifyAuth(u.email, true);
        status("☁️ Sincronizando entre vocês", "☁️ Sincronizando");
        /* Força token novo: sessão antiga pode não trazer
           email_verified/provedor atualizados para as regras. */
        u.getIdToken(true).then(function () { listen(); flush(); }, function () { listen(); flush(); });
      });
      window.addEventListener("online", function () { filaPausada = false; flush(); });
      document.addEventListener("visibilitychange", function () {
        if (!document.hidden) flush();
      });
    } catch (e) {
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
     a janela. */
  function doLogin() {
    var provider = new window.firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    if (isInAppBrowser()) return Promise.reject({ code: "auth/disallowed-useragent" });
    return auth.signInWithPopup(provider);
  }
  function login() {
    if (loggingIn || switching) return;
    if (!configured) {
      status("⏳ Ainda falta a configuração do Firebase.", "⏳ Sincronização aguarda configuração");
      return;
    }
    loggingIn = true;
    status("Abrindo o login do Google… escolha o e-mail certo.", "🔐 Entrando");
    var finish = function () { loggingIn = false; };
    var fail = function (e) { status(erroLogin(e), "⚠️ Login não concluiu"); finish(); };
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
  function switchAccount() {
    if (switching) return;
    if (!configured) {
      status("⏳ Ainda falta a configuração do Firebase.", "⏳ Sincronização aguarda configuração");
      return;
    }
    switching = true;
    unsub.forEach(function (fn) { fn(); }); unsub = [];
    status("Escolha o e-mail certo do Vitor ou da Lenara.", "🔐 Entrando");
    var finish = function () { switching = false; };
    var fail = function (e) { status(erroLogin(e), "⚠️ Login não concluiu"); finish(); };
    /* Direto para a escolha de e-mail, sem sair antes: o prompt
       select_account mostra as contas e a escolhida substitui a atual. */
    if (ensureAuthSync()) {
      doLogin().then(finish, fail);
    } else {
      init(hooks).then(function () {
        if (!auth) throw { code: "auth/internal-error" };
        return doLogin();
      }).then(finish, fail);
    }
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
  async function completeEmailLink(email) {
    await auth.signInWithEmailLink(email, location.href);
    try { localStorage.removeItem("galeria-email-link"); } catch (e) {}
    cleanEmailLinkFromUrl();
    status("☁️ Entrando pelo link do e-mail…", "☁️ Entrando");
  }
  function emailLink(email) {
    email = String(email || "").trim().toLowerCase();
    if (emailLinking) return;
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
        if(e&&(e.code==="auth/invalid-action-code"||e.code==="auth/expired-action-code")){ cleanEmailLinkFromUrl(); try{localStorage.removeItem("galeria-email-link");}catch(_){} status("⚠️ Esse link expirou. Toque em “Entrar pelo e-mail” de novo para receber um novo.","⚠️ Link expirado"); finish(); }
        else fail(e);
      });
      return;
    }
    status("Enviando o link para " + email + "…", "✉️ Enviando link");
    auth.sendSignInLinkToEmail(email, {
      url: emailLinkUrl(), handleCodeInApp: true
    }).then(function () {
      try { localStorage.setItem("galeria-email-link", email); } catch (e) {}
      status("✉️ Link enviado para " + email + ". Abra o e-mail neste aparelho e toque no link para entrar.", "✉️ Confira seu e-mail");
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
      completeEmailLink(email).catch(function (e) {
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
