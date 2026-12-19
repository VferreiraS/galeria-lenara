/* Sincronização Galeria Lenara (Firebase) — pronta para ligar.
   Sem configuração real (placeholder COLE_AQUI), não carrega nada da
   rede e o app segue 100% local. Com a configuração colada:
   Auth Google + Firestore (galeria_items, galeria_chat) + Storage,
   onSnapshot em tempo real e fila offline (pendingSync) que reenvia
   sozinha ao voltar a conexão. */
"use strict";
(function () {
  var cfg = window.GALERIA_FIREBASE || {};
  var configured = !!(cfg.apiKey && cfg.projectId &&
    cfg.apiKey.indexOf("COLE_AQUI") === -1 &&
    cfg.projectId.indexOf("COLE_AQUI") === -1);
  var hooks = null, auth = null, db = null, storage = null, user = null;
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
    await loadScript(base + "firebase-storage-compat.js");
  }
  function coupleOk(email) {
    var list = (cfg.coupleEmails || []).filter(function (e) {
      return e && e.indexOf("exemplo.com") === -1;
    });
    return !list.length || list.indexOf(email) !== -1;
  }
  function cleanForRemote(item) {
    var out = {};
    ["id","type","caption","text","place","date","author","favorite",
     "deleted","mediaType","expiresAt","createdAt","updatedAt","thumb",
     "srcUrl","mime"].forEach(function (k) {
       if (item[k] !== undefined) out[k] = item[k];
     });
    return out;
  }
  async function uploadMedia(item) {
    if (!storage || item.srcUrl) return;
    var ref = storage.ref("galeria/" + item.id);
    if (item.blob) {
      await ref.put(item.blob, { contentType: item.mime || item.blob.type });
    } else if (item.dataUrl && item.dataUrl.indexOf("data:") === 0) {
      await ref.putString(item.dataUrl, "data_url");
    } else return;
    item.srcUrl = await ref.getDownloadURL();
  }
  async function flush() {
    if (!configured || !user || !db || flushing || !hooks) return;
    flushing = true;
    try {
      var pending = hooks.getItems().filter(function (i) { return i.pendingSync; });
      for (var n = 0; n < pending.length; n++) {
        var item = pending[n];
        try {
          if (item.type !== "chat" && item.type !== "text") await uploadMedia(item);
          var col = item.type === "chat" ? "galeria_chat" : "galeria_items";
          var data = cleanForRemote(item);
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
        status("⚠️ Sem acesso à sincronização. Confira as regras do Firebase.", "⚠️ Sync sem acesso");
      }));
    });
  }
  async function init(h) {
    hooks = h;
    if (!configured) {
      status("⏳ Aguardando configuração do Firebase. O código já está pronto; falta colar a configuração e ligar no console.",
             "⏳ Sincronização aguarda configuração");
      return;
    }
    try {
      await loadSdk();
      if (!window.firebase.apps.length) window.firebase.initializeApp(cfg);
      auth = window.firebase.auth();
      db = window.firebase.firestore();
      try { storage = window.firebase.storage(); } catch (e) { storage = null; }
      try { await db.enablePersistence({ synchronizeTabs: true }); } catch (e) {}
      auth.onAuthStateChanged(function (u) {
        user = u;
        if (!u) {
          status("Entre com Google para sincronizar entre os aparelhos.", "🔐 Entrar para sincronizar");
          return;
        }
        if (!coupleOk(u.email)) {
          status("Este e-mail não está na lista do casal (" + u.email + ").", "⚠️ E-mail não autorizado");
          auth.signOut(); return;
        }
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
      status("⏳ Ainda falta colar a configuração do Firebase (firebase-config.js) e ligar no console.",
             "⏳ Sincronização aguarda configuração");
      return;
    }
    if (!auth) await init(hooks);
    var provider = new window.firebase.auth.GoogleAuthProvider();
    try { await auth.signInWithPopup(provider); }
    catch (e) { await auth.signInWithRedirect(provider); }
  }
  window.GaleriaSync = {
    configured: configured, init: init, login: login, flush: flush,
    userEmail: function () { return user ? user.email : ""; }
  };
})();
