/* Sincronização Galeria Lenara (Firebase) — projeto galeria-lenara, Spark.
   Auth Google + Firestore (galeria_items, galeria_chat), onSnapshot em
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
  var unsub = [], flushing = false, initPromise = null, loggingIn = false, switching = false, redirectFailed = false;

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
      "auth/operation-not-allowed": "Login com Google ainda não está ativado no console do Firebase.",
      "auth/network-request-failed": "Sem internet para entrar. Confira a conexão e toque de novo.",
      "auth/web-storage-unsupported": "Este navegador bloqueou o armazenamento do login. Abra no Chrome/Safari, fora de aba anônima.",
      "auth/internal-error": "O Google não concluiu o login. Toque de novo; se repetir, feche e abra o app.",
      "auth/disallowed-useragent": "Abra esta página no Chrome para entrar. O login do Google não funciona dentro do WhatsApp/Instagram/Facebook.",
      "auth/user-cancelled": "Login cancelado. Toque em Trocar de conta e escolha o e-mail certo.",
      "auth/too-many-requests": "Muitas tentativas seguidas. Espere um minuto e toque de novo.",
      "auth/account-exists-with-different-credential": "Esse e-mail já entrou de outro jeito. Toque em Trocar de conta e escolha o e-mail certo.",
      "auth/credential-already-in-use": "Essa conta já está em uso. Toque em Trocar de conta e escolha o e-mail certo."
    };
    return "⚠️ " + (map[code] || "Não consegui entrar. Toque em Trocar de conta e escolha o e-mail certo.") + (code ? " (código: " + code + ")" : "");
  }
  function isStandalone() {
    return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
      window.navigator.standalone === true;
  }
  function isIOS() { return /iPhone|iPad|iPod/i.test(navigator.userAgent || ""); }
  function isInAppBrowser() {
    return /WhatsApp|Instagram|FBAN|FBAV|FB_IAB|FBIOS|Messenger|Line\/|MicroMessenger/i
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
     "deleted","mediaType","expiresAt","createdAt","updatedAt","thumb",
     "dataUrl","mime"].forEach(function (k) {
       if (item[k] !== undefined) out[k] = item[k];
     });
    return out;
  }
  /* Comprime a foto para caber no documento do Firestore (limite 1 MiB):
     dataUrl final com no máximo ~900 KB, reduzindo lado/qualidade. */
  var MAX_DOC_IMAGE = 900 * 1024;
  function compressDataUrl(dataUrl) {
    return new Promise(function (resolve) {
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
        resolve(canvas.toDataURL("image/jpeg", 0.35));
      };
      img.onerror = function () { resolve(""); };
      img.src = dataUrl;
    });
  }
  async function prepareForRemote(item) {
    var data = cleanForRemote(item);
    if (data.dataUrl) data.dataUrl = await compressDataUrl(data.dataUrl);
    /* thumb pequena já cabe; se estourar junto, a foto principal basta */
    if (data.thumb && data.dataUrl &&
        data.thumb.length + data.dataUrl.length > MAX_DOC_IMAGE) data.thumb = "";
    return data;
  }
  async function flush() {
    if (!configured || !user || !coupleOk(user.email) || !db || flushing || !hooks) return;
    flushing = true;
    try {
      var pending = hooks.getItems().filter(function (i) { return i.pendingSync; });
      for (var n = 0; n < pending.length; n++) {
        var item = pending[n];
        try {
          if (item.mediaType === "video") {
            /* Sem Storage, story de vídeo não sincroniza: fica local,
               fora da fila para não travar o resto. */
            item.pendingSync = false; item.localOnly = true;
            await hooks.saveItem(item); continue;
          }
          var col = item.type === "chat" ? "galeria_chat" : "galeria_items";
          var data = await prepareForRemote(item);
          if (item.type === "chat") data.authorEmail = user.email;
          await db.collection(col).doc(item.id).set(data, { merge: true });
          item.pendingSync = false;
          await hooks.saveItem(item);
        } catch (e) { /* fica na fila; tenta de novo ao reconectar */ }
      }
      if (pending.length) status("☁️ Sincronizado entre os aparelhos", "☁️ Sincronizado");
    } finally { flushing = false; }
  }
  function listen() {
    unsub.forEach(function (u) { u(); }); unsub = [];
    ["galeria_items", "galeria_chat"].forEach(function (col) {
      unsub.push(db.collection(col).onSnapshot(function (snap) {
        snap.docChanges().forEach(function (ch) {
          if (ch.type === "removed") return; // exclusão vai como deleted:true
          hooks.applyRemote(ch.doc.data());
        });
      }, function () {
        status("⚠️ Sem acesso à sincronização: falta publicar as regras do Firestore com os e-mails reais do casal no console.", "⚠️ Falta publicar as regras");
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
      try {
        var redir = await auth.getRedirectResult();
        var pendingRedirect = false;
        try { pendingRedirect = sessionStorage.getItem("galeria-login-redirect") === "1"; } catch (e) {}
        if (redir && redir.user) {
          try { sessionStorage.removeItem("galeria-login-redirect"); } catch (e) {}
          status("☁️ Entrando como " + redir.user.email + "…", "☁️ Entrando");
        } else if (pendingRedirect && !auth.currentUser) {
          /* Redirect em PWA/Android pode voltar sem sessão (armazenamento
             separado entre domínios). Avisa em vez de falhar calado. */
          redirectFailed = true;
          try { sessionStorage.removeItem("galeria-login-redirect"); } catch (e) {}
        }
      } catch (e) { status(erroLogin(e), "⚠️ Login não concluiu"); }
      try { await db.enablePersistence({ synchronizeTabs: true }); } catch (e) {}
      auth.onAuthStateChanged(function (u) {
        user = u;
        if (!u) {
          notifyAuth("", false);
          if (redirectFailed) {
            redirectFailed = false;
            status("⚠️ O login voltou sem concluir neste aparelho. Toque em “Trocar de conta / Entrar com outro e-mail”; se repetir, abra o link direto no Chrome atualizado, fora do app instalado, e entre por lá uma vez.", "⚠️ Login não concluiu");
          } else {
            status("Entre com Google para abrir a galeria.", "🔐 Entrar");
          }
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
        status("☁️ Sincronizando como " + u.email, "☁️ Sincronizado");
        listen(); flush();
      });
      window.addEventListener("online", flush);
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
     aparelhos. Sem redirect (no iPhone ele voltava sem concluir) e sem
     await antes do popup, senão o Safari bloqueia a janela. */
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
    userEmail: function () { return auth && auth.currentUser ? auth.currentUser.email : ""; }
  };
})();
