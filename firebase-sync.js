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
  var unsub = [], flushing = false;

  function status(text, seal) {
    if (hooks && hooks.onStatus) hooks.onStatus(text, seal);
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
    if (!configured || !user || !db || flushing || !hooks) return;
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
  async function init(h) {
    hooks = h;
    if (!configured) {
      status("⏳ Aguardando configuração do Firebase.", "⏳ Sincronização aguarda configuração");
      return;
    }
    try {
      await loadSdk();
      if (!window.firebase.apps.length) window.firebase.initializeApp(cfg);
      auth = window.firebase.auth();
      db = window.firebase.firestore();
      try { await db.enablePersistence({ synchronizeTabs: true }); } catch (e) {}
      auth.onAuthStateChanged(function (u) {
        user = u;
        if (!u) {
          notifyAuth("", false);
          status("Entre com Google para abrir a galeria.", "🔐 Entrar");
          return;
        }
        if (!coupleOk(u.email)) {
          notifyAuth(u.email, false);
          status("⛔ " + u.email + " não é um dos e-mails autorizados. Esta galeria é só do Vitor e da Lenara.", "⛔ E-mail não autorizado");
          auth.signOut(); return;
        }
        notifyAuth(u.email, true);
        status("☁️ Sincronizando como " + u.email, "☁️ Sincronizado");
        listen(); flush();
      });
      window.addEventListener("online", flush);
    } catch (e) {
      status("⚠️ Não consegui carregar o Firebase. O app segue local.", "⚠️ Sync indisponível");
    }
  }
  async function login() {
    if (!configured) {
      status("⏳ Ainda falta a configuração do Firebase.", "⏳ Sincronização aguarda configuração");
      return;
    }
    if (!auth) await init(hooks);
    var provider = new window.firebase.auth.GoogleAuthProvider();
    try { await auth.signInWithPopup(provider); }
    catch (e) { await auth.signInWithRedirect(provider); }
  }
  window.GaleriaSync = {
    configured: configured, init: init, login: login, flush: flush,
    logout: function () { if (auth) auth.signOut(); },
    userEmail: function () { return user ? user.email : ""; }
  };
})();
