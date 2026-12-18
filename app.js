/* Galeria Vitor & Lenara 🌻
   - Offline tipo StoK: fotos no IndexedDB do aparelho + fila de sincronização.
   - Com Firebase configurado (firebase-config.js): login Google só para os
     dois e-mails permitidos, fotos no Storage e dados no Firestore.
   - Sem Firebase configurado: modo local, tudo funciona neste aparelho. */
"use strict";

/* ---------------- IndexedDB ---------------- */
const DB_NAME = "galeria-lenara";
const STORE = "photos";
let dbPromise = null;

function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}
async function idbAll() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
async function idbPut(photo) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(photo);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
async function idbDelete(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/* ---------------- Estado ---------------- */
const $ = (id) => document.getElementById(id);
let photos = [];            // {id, dataUrl?, remoteUrl?, caption, place, date, author, favorite, pending, deleted?, createdAt}
let view = "gallery";       // gallery | favs
let search = "";
let lightboxList = [];
let lightboxIndex = 0;
let pendingFiles = [];      // arquivos escolhidos na folha de publicar
let firebase = null;        // {auth, db, storage, user, fns}
let syncing = false;

const firebaseConfigured = () => {
  const c = window.GALERIA_FIREBASE_CONFIG || {};
  return c.apiKey && !String(c.apiKey).includes("COLE_AQUI") && c.projectId && !String(c.projectId).includes("COLE_AQUI");
};

function uid() {
  return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}
function vibrate(ms) { try { navigator.vibrate && navigator.vibrate(ms || 12); } catch (e) {} }

let snackTimer = null;
function snackbar(msg) {
  const el = $("snackbar");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(snackTimer);
  snackTimer = setTimeout(() => { el.hidden = true; }, 3800);
}

/* ---------------- Imagem: reduz antes de guardar ---------------- */
function fileToDataUrl(file, maxSide) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, (maxSide || 1600) / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("imagem inválida")); };
    img.src = url;
  });
}

/* ---------------- Renderização ---------------- */
const MONTHS = ["janeiro","fevereiro","março","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"];
function monthLabel(dateStr) {
  const d = new Date((dateStr || "") + "T12:00:00");
  if (isNaN(d)) return "sem data";
  return MONTHS[d.getMonth()] + " de " + d.getFullYear();
}
function fmtDate(dateStr) {
  const d = new Date((dateStr || "") + "T12:00:00");
  if (isNaN(d)) return "";
  return String(d.getDate()).padStart(2, "0") + "/" + String(d.getMonth() + 1).padStart(2, "0") + "/" + d.getFullYear();
}
function visiblePhotos() {
  return photos
    .filter((p) => !p.deleted)
    .filter((p) => view === "gallery" || p.favorite)
    .filter((p) => {
      if (!search) return true;
      const hay = ((p.caption || "") + " " + (p.place || "") + " " + (p.author || "")).toLowerCase();
      return hay.includes(search);
    })
    .sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.createdAt || 0) - (a.createdAt || 0));
}

function render() {
  const list = visiblePhotos();
  const gallery = $("gallery");
  gallery.innerHTML = "";
  $("emptyState").hidden = list.length > 0;
  if (view === "favs" && list.length === 0) {
    $("emptyState").querySelector("h2").textContent = "Nenhuma favorita ainda";
    $("emptyState").querySelector("p").innerHTML = "Abra uma foto e toque em <strong>⭐ Favoritar</strong>.";
  } else if (list.length === 0) {
    $("emptyState").querySelector("h2").textContent = "Nenhuma foto ainda";
    $("emptyState").querySelector("p").innerHTML = "Toque no botão <strong>+</strong> aqui embaixo e publique a primeira foto de vocês.";
  }

  let currentMonth = null;
  let grid = null;
  for (const p of list) {
    const label = monthLabel(p.date);
    if (label !== currentMonth) {
      currentMonth = label;
      const h = document.createElement("h2");
      h.className = "month-title";
      h.textContent = label;
      gallery.appendChild(h);
      grid = document.createElement("div");
      grid.className = "grid";
      gallery.appendChild(grid);
    }
    const card = document.createElement("button");
    card.type = "button";
    card.className = "photo-card";
    const img = document.createElement("img");
    img.loading = "lazy";
    img.src = p.dataUrl || p.remoteUrl || "";
    img.alt = p.caption || "Foto de Vitor e Lenara";
    const meta = document.createElement("div");
    meta.className = "photo-meta";
    const cap = document.createElement("div");
    cap.className = "photo-caption";
    cap.textContent = p.caption || "🌻";
    const sub = document.createElement("div");
    sub.className = "photo-sub";
    const left = document.createElement("span");
    left.textContent = [p.place, fmtDate(p.date)].filter(Boolean).join(" · ");
    const right = document.createElement("span");
    right.innerHTML =
      (p.favorite ? '<span class="fav-star">⭐</span> ' : "") +
      (p.pending ? '<span class="pending-dot" title="Aguardando sincronização">⏳</span>' : "");
    sub.append(left, right);
    meta.append(cap, sub);
    card.append(img, meta);
    card.addEventListener("click", () => openLightbox(p.id));
    grid.appendChild(card);
  }

  const favTotal = photos.filter((p) => !p.deleted && p.favorite).length;
  $("favCount").hidden = favTotal === 0;
  $("favCount").textContent = String(favTotal);
  updateSyncBanner();
  updateNetBadge();
}

function updateNetBadge() {
  const badge = $("netStatus");
  const online = navigator.onLine;
  badge.textContent = online ? "● online" : "● offline";
  badge.classList.toggle("offline", !online);
  badge.style.fontSize = "12px";
  badge.style.fontWeight = "700";
}
function pendingCount() { return photos.filter((p) => p.pending).length; }
function updateSyncBanner() {
  const n = pendingCount();
  const banner = $("syncBanner");
  if (n === 0) { banner.hidden = true; return; }
  banner.hidden = false;
  $("syncText").textContent = !firebaseConfigured()
    ? n + (n === 1 ? " foto guardada" : " fotos guardadas") + " neste aparelho (modo local)."
    : navigator.onLine
      ? n + (n === 1 ? " foto aguardando" : " fotos aguardando") + " sincronização."
      : "Offline: " + n + (n === 1 ? " foto na fila" : " fotos na fila") + ", sincroniza quando a internet voltar.";
  $("syncNowBtn").hidden = !firebaseConfigured();
}

/* ---------------- Publicar ---------------- */
function openSheet() {
  $("sheetBackdrop").hidden = false;
  $("publishSheet").hidden = false;
  $("dateInput").value = new Date().toISOString().slice(0, 10);
  history.pushState({ sheet: true }, "");
}
function closeSheet(fromPop) {
  $("sheetBackdrop").hidden = true;
  $("publishSheet").hidden = true;
  pendingFiles = [];
  $("previewRow").hidden = true;
  $("previewRow").innerHTML = "";
  $("captionInput").value = "";
  $("placeInput").value = "";
  $("publishBtn").disabled = true;
  if (!fromPop && history.state && history.state.sheet) history.back();
}
async function onFilesChosen(fileList) {
  const files = Array.from(fileList || []).filter((f) => f.type.startsWith("image/"));
  if (!files.length) return;
  pendingFiles = pendingFiles.concat(files);
  const row = $("previewRow");
  row.hidden = false;
  for (const f of files) {
    const img = document.createElement("img");
    img.alt = "Prévia";
    img.src = await fileToDataUrl(f, 240).catch(() => "");
    row.appendChild(img);
  }
  $("publishBtn").disabled = pendingFiles.length === 0;
  vibrate();
}
async function publish() {
  if (!pendingFiles.length) return;
  const caption = $("captionInput").value.trim();
  const place = $("placeInput").value.trim();
  const date = $("dateInput").value || new Date().toISOString().slice(0, 10);
  const author = $("authorInput").value;
  const files = pendingFiles.slice();
  closeSheet();
  let saved = 0;
  for (const f of files) {
    try {
      const dataUrl = await fileToDataUrl(f, 1600);
      const photo = {
        id: uid(), dataUrl, remoteUrl: "", caption, place, date, author,
        favorite: false, pending: true, deleted: false, createdAt: Date.now(),
      };
      photos.push(photo);
      await idbPut(photo);
      saved++;
    } catch (e) { /* ignora arquivo inválido */ }
  }
  render();
  vibrate(25);
  if (saved) {
    snackbar(navigator.onLine && firebaseConfigured()
      ? "Foto publicada 🌻 Sincronizando…"
      : "Foto guardada no aparelho 🌻 Sincroniza quando der.");
    syncNow();
  } else {
    snackbar("Não consegui ler essa imagem. Tente outra foto.");
  }
}

/* ---------------- Foto ampliada ---------------- */
function openLightbox(id) {
  lightboxList = visiblePhotos();
  lightboxIndex = Math.max(0, lightboxList.findIndex((p) => p.id === id));
  $("lightbox").hidden = false;
  history.pushState({ lightbox: true }, "");
  showLightbox();
}
function closeLightbox(fromPop) {
  $("lightbox").hidden = true;
  $("lbImg").classList.remove("zoomed");
  if (!fromPop && history.state && history.state.lightbox) history.back();
}
function showLightbox() {
  const p = lightboxList[lightboxIndex];
  if (!p) { closeLightbox(); return; }
  const img = $("lbImg");
  img.src = p.dataUrl || p.remoteUrl || "";
  img.alt = p.caption || "Foto de Vitor e Lenara";
  img.classList.remove("zoomed");
  const cap = $("lbCaption");
  cap.textContent = p.caption || "🌻";
  const small = document.createElement("small");
  small.textContent = [p.place, fmtDate(p.date), p.author ? "por " + p.author : "", p.pending ? "⏳ aguardando sincronização" : ""]
    .filter(Boolean).join(" · ");
  cap.appendChild(small);
  $("lbFav").textContent = p.favorite ? "⭐ Favoritada" : "⭐ Favoritar";
  $("lbPrev").style.visibility = lightboxIndex > 0 ? "visible" : "hidden";
  $("lbNext").style.visibility = lightboxIndex < lightboxList.length - 1 ? "visible" : "hidden";
}
function currentPhoto() { return lightboxList[lightboxIndex]; }
async function touchPhoto(p) {
  p.pending = true;
  await idbPut(p);
  render();
  showLightbox();
  syncNow();
}

/* ---------------- Firebase (opcional, via CDN) ---------------- */
async function initFirebase() {
  if (!firebaseConfigured()) return;
  try {
    const [appMod, authMod, fsMod, stMod] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js"),
      import("https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js"),
      import("https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js"),
    ]);
    const app = appMod.initializeApp(window.GALERIA_FIREBASE_CONFIG);
    firebase = {
      auth: authMod.getAuth(app),
      db: fsMod.getFirestore(app),
      storage: stMod.getStorage(app),
      user: null,
      fns: { ...authMod, ...fsMod, ...stMod },
    };
    const btn = $("authBtn");
    btn.hidden = false;
    authMod.onAuthStateChanged(firebase.auth, async (user) => {
      const allowed = (window.GALERIA_ALLOWED_EMAILS || []).map((e) => String(e).toLowerCase());
      if (user && allowed.length && !allowed.includes(String(user.email || "").toLowerCase())) {
        snackbar("Este e-mail não está na lista da galeria. Só Vitor e Lenara entram 🌻");
        await authMod.signOut(firebase.auth);
        return;
      }
      firebase.user = user;
      btn.textContent = user ? "Sair (" + (user.displayName || user.email || "") + ")" : "Entrar";
      if (user) { await pullRemote(); syncNow(); }
    });
    btn.addEventListener("click", async () => {
      try {
        if (firebase.user) await authMod.signOut(firebase.auth);
        else await authMod.signInWithPopup(firebase.auth, new authMod.GoogleAuthProvider());
      } catch (e) { snackbar("Login não concluído. Tente de novo."); }
    });
  } catch (e) {
    firebase = null; // segue em modo local/offline
  }
}

async function pullRemote() {
  if (!firebase || !firebase.user) return;
  try {
    const { collection, getDocs } = firebase.fns;
    const snap = await getDocs(collection(firebase.db, "photos"));
    let changed = false;
    snap.forEach((docSnap) => {
      const r = docSnap.data();
      const local = photos.find((p) => p.id === docSnap.id);
      if (!local) {
        const p = {
          id: docSnap.id, dataUrl: "", remoteUrl: r.remoteUrl || "",
          caption: r.caption || "", place: r.place || "", date: r.date || "",
          author: r.author || "", favorite: !!r.favorite,
          pending: false, deleted: !!r.deleted, createdAt: r.createdAt || 0,
        };
        photos.push(p); idbPut(p); changed = true;
      } else if (!local.pending) {
        Object.assign(local, {
          remoteUrl: r.remoteUrl || local.remoteUrl, caption: r.caption ?? local.caption,
          place: r.place ?? local.place, date: r.date ?? local.date,
          author: r.author ?? local.author, favorite: !!r.favorite, deleted: !!r.deleted,
        });
        idbPut(local); changed = true;
      }
    });
    if (changed) render();
  } catch (e) { /* offline: mantém o que está no aparelho */ }
}

async function syncNow() {
  if (syncing || !firebaseConfigured() || !navigator.onLine) { updateSyncBanner(); return; }
  if (!firebase) await initFirebase();
  if (!firebase || !firebase.user) { updateSyncBanner(); return; }
  syncing = true;
  try {
    const { ref, uploadString, getDownloadURL, doc, setDoc, deleteDoc } = firebase.fns;
    for (const p of photos.filter((x) => x.pending)) {
      try {
        if (p.deleted) {
          await deleteDoc(doc(firebase.db, "photos", p.id));
          photos = photos.filter((x) => x.id !== p.id);
          await idbDelete(p.id);
          continue;
        }
        let remoteUrl = p.remoteUrl || "";
        if (p.dataUrl && !remoteUrl) {
          const storageRef = ref(firebase.storage, "photos/" + p.id + ".jpg");
          await uploadString(storageRef, p.dataUrl, "data_url");
          remoteUrl = await getDownloadURL(storageRef);
        }
        await setDoc(doc(firebase.db, "photos", p.id), {
          remoteUrl, caption: p.caption || "", place: p.place || "",
          date: p.date || "", author: p.author || "", favorite: !!p.favorite,
          deleted: false, createdAt: p.createdAt || Date.now(),
          updatedBy: firebase.user.email || "",
        }, { merge: true });
        p.remoteUrl = remoteUrl;
        p.pending = false;
        await idbPut(p);
      } catch (e) { /* continua na fila para a próxima tentativa */ }
    }
    render();
    if (pendingCount() === 0) snackbar("Tudo sincronizado 🌻");
  } finally {
    syncing = false;
    updateSyncBanner();
  }
}

/* ---------------- Eventos ---------------- */
function bind() {
  $("publishFab").addEventListener("click", () => { vibrate(); openSheet(); });
  $("cancelSheetBtn").addEventListener("click", () => closeSheet());
  $("sheetBackdrop").addEventListener("click", () => closeSheet());
  $("cameraInput").addEventListener("change", (e) => onFilesChosen(e.target.files));
  $("galleryInput").addEventListener("change", (e) => onFilesChosen(e.target.files));
  $("publishBtn").addEventListener("click", publish);
  $("syncNowBtn").addEventListener("click", syncNow);

  $("tabGallery").addEventListener("click", () => setView("gallery"));
  $("tabFavs").addEventListener("click", () => setView("favs"));
  $("searchInput").addEventListener("input", (e) => { search = e.target.value.trim().toLowerCase(); render(); });

  $("lbClose").addEventListener("click", () => closeLightbox());
  $("lbPrev").addEventListener("click", () => { if (lightboxIndex > 0) { lightboxIndex--; showLightbox(); } });
  $("lbNext").addEventListener("click", () => { if (lightboxIndex < lightboxList.length - 1) { lightboxIndex++; showLightbox(); } });
  $("lbFav").addEventListener("click", async () => {
    const p = currentPhoto(); if (!p) return;
    p.favorite = !p.favorite; vibrate(); await touchPhoto(p);
  });
  $("lbEdit").addEventListener("click", async () => {
    const p = currentPhoto(); if (!p) return;
    const novo = prompt("Nova legenda:", p.caption || "");
    if (novo === null) return;
    p.caption = novo.trim(); await touchPhoto(p);
    snackbar("Legenda atualizada 🌻");
  });
  $("lbDelete").addEventListener("click", async () => {
    const p = currentPhoto(); if (!p) return;
    if (!confirm("Apagar esta foto da galeria?")) return;
    if (firebaseConfigured()) { p.deleted = true; p.pending = true; await idbPut(p); }
    else { photos = photos.filter((x) => x.id !== p.id); await idbDelete(p.id); }
    closeLightbox(); render(); syncNow();
    snackbar("Foto apagada.");
  });
  $("lbShare").addEventListener("click", async () => {
    const p = currentPhoto(); if (!p) return;
    const text = (p.caption || "Vitor & Lenara 🌻") + (p.place ? " · " + p.place : "");
    try {
      if (navigator.share) await navigator.share({ title: "Vitor & Lenara 🌻", text, url: location.href });
      else { await navigator.clipboard.writeText(text + " " + location.href); snackbar("Link copiado 🌻"); }
    } catch (e) { /* usuário cancelou */ }
  });

  // Gestos na foto ampliada: deslizar troca, deslizar p/ baixo fecha, toque duplo amplia
  let startX = 0, startY = 0, lastTap = 0;
  const lb = $("lightbox");
  lb.addEventListener("touchstart", (e) => {
    startX = e.changedTouches[0].clientX; startY = e.changedTouches[0].clientY;
  }, { passive: true });
  lb.addEventListener("touchend", (e) => {
    const dx = e.changedTouches[0].clientX - startX;
    const dy = e.changedTouches[0].clientY - startY;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0 && lightboxIndex < lightboxList.length - 1) lightboxIndex++;
      if (dx > 0 && lightboxIndex > 0) lightboxIndex--;
      showLightbox(); vibrate(8);
    } else if (dy > 90 && Math.abs(dy) > Math.abs(dx)) {
      closeLightbox();
    }
  }, { passive: true });
  $("lbImg").addEventListener("click", () => {
    const now = Date.now();
    if (now - lastTap < 320) $("lbImg").classList.toggle("zoomed");
    lastTap = now;
  });

  // Arrastar a folha para baixo fecha
  let sheetStartY = null;
  const sheet = $("publishSheet");
  sheet.addEventListener("touchstart", (e) => { sheetStartY = e.changedTouches[0].clientY; }, { passive: true });
  sheet.addEventListener("touchend", (e) => {
    if (sheetStartY !== null && e.changedTouches[0].clientY - sheetStartY > 110 && sheet.scrollTop === 0) closeSheet();
    sheetStartY = null;
  }, { passive: true });

  // Botão voltar do Android fecha telas abertas
  window.addEventListener("popstate", () => {
    if (!$("lightbox").hidden) closeLightbox(true);
    else if (!$("publishSheet").hidden) closeSheet(true);
  });

  window.addEventListener("online", () => { updateNetBadge(); snackbar("Internet voltou 🌻 Sincronizando…"); syncNow(); });
  window.addEventListener("offline", () => { updateNetBadge(); updateSyncBanner(); });
}
function setView(v) {
  view = v; vibrate(8);
  $("tabGallery").classList.toggle("active", v === "gallery");
  $("tabFavs").classList.toggle("active", v === "favs");
  render();
}

/* ---------------- Início ---------------- */
(async function start() {
  bind();
  try { photos = await idbAll(); } catch (e) { photos = []; }
  render();
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
  await initFirebase();
  render();
  syncNow();
})();
