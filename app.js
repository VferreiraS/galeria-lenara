/* Galeria Vitor & Lenara 🌻 v2
   Correções da inspeção do Claude + contas, textos e stories.
   - Offline tipo StoK: tudo no IndexedDB + fila de sincronização.
   - Com Firebase configurado: contas (e-mail+senha e Google), tempo real.
   - Sem Firebase: modo local claramente identificado, sem conta. */
"use strict";

/* ---------------- IndexedDB (store única: foto/texto/story) ---------------- */
const DB_NAME = "galeria-lenara";
const STORE = "photos"; // nome mantido p/ não perder fotos da v1
let dbPromise = null;
function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE))
          req.result.createObjectStore(STORE, { keyPath: "id" });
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
async function idbPut(item) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(item);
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

/* ---------------- Estado / perfil local ---------------- */
const $ = (id) => document.getElementById(id);
let items = [];
let view = "gallery";
let search = "";
let publishType = "photo";
let authTab = "login";
let lightboxList = [], lightboxIndex = 0;
let pendingFiles = [], storyFile = null;
let firebase = null, firebaseInitPromise = null, syncing = false;
let unsubscribers = [];
let profile = { name: "", role: "Vitor" };
try { profile = { ...profile, ...JSON.parse(localStorage.getItem("galeria-perfil") || "{}") }; } catch (e) {}
function saveProfile() { try { localStorage.setItem("galeria-perfil", JSON.stringify(profile)); } catch (e) {} }

const firebaseConfigured = () => {
  const c = window.GALERIA_FIREBASE_CONFIG || {};
  return !!(c.apiKey && !String(c.apiKey).includes("COLE_AQUI") &&
            c.projectId && !String(c.projectId).includes("COLE_AQUI"));
};
const allowedEmails = () => (window.GALERIA_ALLOWED_EMAILS || [])
  .map((e) => String(e).trim().toLowerCase())
  .filter((e) => e && !e.includes("exemplo.com")); // placeholder não bloqueia ninguém
const loggedIn = () => !!(firebase && firebase.user);

function uid() { return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10); }
function vibrate(ms) { try { navigator.vibrate && navigator.vibrate(ms || 12); } catch (e) {} }
function todayLocal() { // data local, não UTC (correção Claude)
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
let snackTimer = null;
function snackbar(msg) {
  const el = $("snackbar");
  el.textContent = msg; el.hidden = false;
  clearTimeout(snackTimer);
  snackTimer = setTimeout(() => { el.hidden = true; }, 4200);
}
function esc(s) { const d = document.createElement("div"); d.textContent = s || ""; return d.innerHTML; }

/* ---------------- Imagem (fundo creme p/ PNG transparente) ---------------- */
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
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff8e6"; // PNG transparente não vira fundo preto
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("imagem inválida")); };
    img.src = url;
  });
}
function mediaSrc(item) {
  if (item.dataUrl) return item.dataUrl;
  if (item.blob) { if (!item._objUrl) item._objUrl = URL.createObjectURL(item.blob); return item._objUrl; }
  return item.remoteUrl || item.thumb || "";
}

/* ---------------- Datas / filtros ---------------- */
const MONTHS = ["janeiro","fevereiro","março","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"];
function parseDate(s) { const d = new Date((s || "") + "T12:00:00"); return isNaN(d) ? null : d; }
function monthLabel(s) { const d = parseDate(s); return d ? MONTHS[d.getMonth()] + " de " + d.getFullYear() : "sem data"; }
function fmtDate(s) { const d = parseDate(s); return d ? String(d.getDate()).padStart(2,"0") + "/" + String(d.getMonth()+1).padStart(2,"0") + "/" + d.getFullYear() : ""; }
const isStory = (i) => i.type === "story";
const storyAlive = (i) => isStory(i) && !i.deleted && (i.expiresAt || 0) > Date.now();
function timelineItems() {
  return items
    .filter((i) => !i.deleted && !isStory(i))
    .filter((i) => view === "gallery" || i.favorite)
    .filter((i) => {
      if (!search) return true;
      return ((i.caption || "") + " " + (i.text || "") + " " + (i.place || "") + " " + (i.author || ""))
        .toLowerCase().includes(search);
    })
    .sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.createdAt || 0) - (a.createdAt || 0));
}
function activeStories() {
  return items.filter(storyAlive).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

/* ---------------- Renderização ---------------- */
function render() {
  renderStories();
  const list = timelineItems();
  const gallery = $("gallery");
  gallery.innerHTML = "";
  $("emptyState").hidden = list.length > 0;
  if (list.length === 0) {
    $("emptyState").querySelector("h2").textContent =
      view === "favs" ? "Nenhuma favorita ainda" : "Nada por aqui ainda";
  }
  let currentMonth = null, grid = null;
  for (const p of list) {
    const label = monthLabel(p.date);
    if (label !== currentMonth) {
      currentMonth = label;
      const h = document.createElement("h2");
      h.className = "month-title"; h.textContent = label;
      gallery.appendChild(h);
      grid = document.createElement("div");
      grid.className = "grid";
      gallery.appendChild(grid);
    }
    grid.appendChild(p.type === "text" ? textCard(p) : photoCard(p));
  }
  const favTotal = items.filter((i) => !i.deleted && !isStory(i) && i.favorite).length;
  $("favCount").hidden = favTotal === 0;
  $("favCount").textContent = String(favTotal);
  updateSyncBanner(); updateNetBadge(); updateModeBanner(); updateAuthBtn();
}
function subLine(p) {
  const sub = document.createElement("div");
  sub.className = "photo-sub";
  const left = document.createElement("span");
  left.textContent = [p.place, fmtDate(p.date), p.author ? "por " + p.author : ""].filter(Boolean).join(" · ");
  const right = document.createElement("span");
  right.innerHTML = (p.favorite ? '<span class="fav-star">⭐</span> ' : "") +
    (p.pending ? '<span class="pending-dot" title="Aguardando sincronização">⏳</span>' : "");
  sub.append(left, right);
  return sub;
}
function photoCard(p) {
  const card = document.createElement("button");
  card.type = "button"; card.className = "photo-card";
  const img = document.createElement("img");
  img.loading = "lazy";
  img.src = p.thumb || mediaSrc(p);
  img.alt = p.caption || "Foto de Vitor e Lenara";
  const meta = document.createElement("div"); meta.className = "photo-meta";
  const cap = document.createElement("div"); cap.className = "photo-caption";
  cap.textContent = p.caption || "🌻";
  meta.append(cap, subLine(p));
  card.append(img, meta);
  card.addEventListener("click", () => openLightbox(p.id));
  return card;
}
function textCard(p) {
  const card = document.createElement("article");
  card.className = "text-card";
  const body = document.createElement("div"); body.className = "text-body";
  body.textContent = p.text || "";
  const actions = document.createElement("div"); actions.className = "text-actions";
  const fav = document.createElement("button"); fav.type = "button";
  fav.textContent = p.favorite ? "⭐ Favoritado" : "⭐ Favoritar";
  fav.addEventListener("click", async () => { p.favorite = !p.favorite; await touchItem(p); });
  const del = document.createElement("button"); del.type = "button"; del.textContent = "🗑️ Apagar";
  del.addEventListener("click", () => deleteItem(p, "Apagar este texto?"));
  actions.append(fav, del);
  card.append(body, subLine(p), actions);
  return card;
}
function renderStories() {
  const bar = $("storyBar");
  bar.innerHTML = "";
  const add = document.createElement("button");
  add.type = "button"; add.className = "story-bubble";
  add.innerHTML = '<span class="story-ring"><span class="story-plus">+</span></span><span class="story-name">Seu story</span>';
  add.addEventListener("click", () => openSheet("story"));
  bar.appendChild(add);
  const seen = JSON.parse(localStorage.getItem("galeria-stories-vistos") || "[]");
  activeStories().forEach((s, idx) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "story-bubble";
    const ring = document.createElement("span");
    ring.className = "story-ring" + (seen.includes(s.id) ? " seen" : "");
    const media = s.mediaType === "video"
      ? document.createElement("video") : document.createElement("img");
    media.src = s.thumb || mediaSrc(s);
    if (media.tagName === "VIDEO") { media.muted = true; media.playsInline = true; }
    ring.appendChild(media);
    const name = document.createElement("span");
    name.className = "story-name"; name.textContent = s.author || "🌻";
    b.append(ring, name);
    b.addEventListener("click", () => openStory(idx));
    bar.appendChild(b);
  });
}
function updateNetBadge() {
  const badge = $("netStatus"), online = navigator.onLine;
  badge.textContent = online ? "● online" : "● offline";
  badge.classList.toggle("offline", !online);
  badge.style.fontSize = "12px"; badge.style.fontWeight = "700";
}
function pendingCount() { return items.filter((i) => i.pending).length; }
function updateSyncBanner() {
  const n = pendingCount(), banner = $("syncBanner");
  if (n === 0 || !firebaseConfigured()) { banner.hidden = true; return; }
  banner.hidden = false;
  $("syncText").textContent = !navigator.onLine
    ? "Offline: " + n + (n === 1 ? " item na fila" : " itens na fila") + ", sincroniza quando a internet voltar."
    : !loggedIn()
      ? n + (n === 1 ? " item aguardando" : " itens aguardando") + " — entre na conta para sincronizar."
      : n + (n === 1 ? " item aguardando" : " itens aguardando") + " sincronização.";
  $("syncNowBtn").textContent = loggedIn() ? "Sincronizar agora" : "Entrar para sincronizar";
}
function updateModeBanner() {
  const el = $("modeBanner");
  if (!firebaseConfigured()) {
    el.hidden = false;
    el.textContent = "📱 Modo local (sem conta): fotos, textos e stories ficam só neste aparelho.";
  } else if (!loggedIn()) {
    el.hidden = false;
    el.textContent = "🌻 Toque em Entrar para criar sua conta ou entrar — assim vocês veem tudo um do outro.";
  } else {
    el.hidden = true;
  }
}
function updateAuthBtn() {
  const btn = $("authBtn");
  if (loggedIn()) {
    const u = firebase.user;
    btn.textContent = "👤 " + (profile.name || u.displayName || profile.role || "Conta");
  } else {
    btn.textContent = firebaseConfigured() ? "Entrar" : "Conta local";
  }
}

/* ---------------- Publicar (foto / texto / story) ---------------- */
function openSheet(type) {
  if (type) setPublishType(type);
  $("sheetBackdrop").hidden = false;
  $("publishSheet").hidden = false;
  $("dateInput").value = todayLocal();
  $("textDateInput").value = todayLocal();
  $("authorInput").value = profile.role || "Vitor";
  refreshPublishBtn();
  history.pushState({ sheet: true }, "");
}
function closeSheet(fromPop) {
  $("sheetBackdrop").hidden = true;
  $("publishSheet").hidden = true;
  pendingFiles = []; storyFile = null;
  $("previewRow").hidden = true; $("previewRow").innerHTML = "";
  $("storyPreview").hidden = true; $("storyPreview").innerHTML = "";
  ["captionInput","placeInput","textInput","textPlaceInput","storyCaptionInput"]
    .forEach((id) => { $(id).value = ""; });
  ["cameraInput","galleryInput","storyCameraInput","storyGalleryInput"]
    .forEach((id) => { $(id).value = ""; }); // limpa input (correção Claude)
  if (!fromPop && history.state && history.state.sheet) history.back();
}
function setPublishType(type) {
  publishType = type;
  document.querySelectorAll("[data-type]").forEach((b) =>
    b.classList.toggle("active", b.dataset.type === type));
  $("photoPane").hidden = type !== "photo";
  $("textPane").hidden = type !== "text";
  $("storyPane").hidden = type !== "story";
  refreshPublishBtn();
}
function refreshPublishBtn() {
  const ok = publishType === "photo" ? pendingFiles.length > 0
    : publishType === "text" ? $("textInput").value.trim().length > 0
    : !!storyFile;
  $("publishBtn").disabled = !ok;
  $("publishBtn").textContent = publishType === "story" ? "Publicar story (24h)" : "Publicar";
}
async function onFilesChosen(input) {
  const files = Array.from(input.files || []).filter((f) => f.type.startsWith("image/"));
  input.value = ""; // permite escolher a mesma foto de novo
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
  refreshPublishBtn(); vibrate();
}
async function onStoryChosen(input) {
  const f = (input.files || [])[0];
  input.value = "";
  if (!f) return;
  if (f.size > 25 * 1024 * 1024) { snackbar("Story muito grande (máx. 25 MB). Tente um vídeo mais curto."); return; }
  storyFile = f;
  const box = $("storyPreview");
  box.innerHTML = ""; box.hidden = false;
  if (f.type.startsWith("video/")) {
    const v = document.createElement("video");
    v.src = URL.createObjectURL(f); v.controls = true; v.playsInline = true; v.muted = true;
    box.appendChild(v);
  } else {
    const img = document.createElement("img");
    img.alt = "Prévia do story";
    img.src = await fileToDataUrl(f, 480).catch(() => "");
    box.appendChild(img);
  }
  refreshPublishBtn(); vibrate();
}
function baseItem(type) {
  return {
    id: uid(), type, caption: "", text: "", place: "", date: todayLocal(),
    author: $("authorInput").value || profile.role || "Vitor",
    authorName: profile.name || "", favorite: false, deleted: false,
    dataUrl: "", thumb: "", remoteUrl: "", mediaType: "", expiresAt: 0,
    // modo local: não fica "pending" eterno; vira fila quando houver conta
    pending: firebaseConfigured(), localOnly: !firebaseConfigured(),
    createdAt: Date.now(),
  };
}
async function publish() {
  const type = publishType;
  const author = $("authorInput").value;
  profile.role = author; saveProfile();
  let saved = 0;
  try {
    if (type === "photo") {
      const caption = $("captionInput").value.trim();
      const place = $("placeInput").value.trim();
      const date = $("dateInput").value || todayLocal();
      const files = pendingFiles.slice();
      closeSheet();
      for (const f of files) {
        const dataUrl = await fileToDataUrl(f, 1600);
        const thumb = await fileToDataUrl(f, 360);
        const item = { ...baseItem("photo"), dataUrl, thumb, caption, place, date, author, mediaType: "image" };
        items.push(item); await idbPut(item); saved++;
      }
    } else if (type === "text") {
      const text = $("textInput").value.trim();
      if (!text) return;
      const item = { ...baseItem("text"), text,
        place: $("textPlaceInput").value.trim(),
        date: $("textDateInput").value || todayLocal(), author };
      closeSheet();
      items.push(item); await idbPut(item); saved++;
    } else {
      const f = storyFile;
      if (!f) return;
      const caption = $("storyCaptionInput").value.trim();
      const item = { ...baseItem("story"), caption, author,
        expiresAt: Date.now() + 24 * 60 * 60 * 1000 };
      if (f.type.startsWith("video/")) {
        item.mediaType = "video"; item.blob = f; item.mime = f.type;
      } else {
        item.mediaType = "image";
        item.dataUrl = await fileToDataUrl(f, 1200);
        item.thumb = await fileToDataUrl(f, 360);
      }
      closeSheet();
      items.push(item); await idbPut(item); saved++;
    }
  } catch (e) { snackbar("Não consegui publicar. Tente de novo."); }
  render(); vibrate(25);
  if (saved) {
    snackbar(!firebaseConfigured()
      ? "Guardado neste aparelho 🌻 (modo local)"
      : navigator.onLine && loggedIn() ? "Publicado 🌻 Sincronizando…"
      : "Guardado no aparelho 🌻 Sincroniza quando der.");
    syncNow();
  }
}
async function touchItem(item) {
  if (firebaseConfigured()) { item.pending = true; item.localOnly = false; }
  await idbPut(item); render(); syncNow();
}
async function deleteItem(item, msg) {
  if (!confirm(msg)) return;
  if (firebaseConfigured()) {
    item.deleted = true; item.pending = true; item.localOnly = false;
    await idbPut(item);
  } else {
    items = items.filter((x) => x.id !== item.id);
    await idbDelete(item.id);
  }
  render(); syncNow();
  snackbar("Apagado.");
}

/* ---------------- Foto ampliada ---------------- */
function openLightbox(id) {
  lightboxList = timelineItems().filter((i) => i.type !== "text");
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
  img.src = mediaSrc(p);
  img.alt = p.caption || "Foto de Vitor e Lenara";
  img.classList.remove("zoomed");
  const cap = $("lbCaption");
  cap.textContent = p.caption || "🌻";
  const small = document.createElement("small");
  small.textContent = [p.place, fmtDate(p.date), p.author ? "por " + p.author : "",
    p.pending ? "⏳ aguardando sincronização" : ""].filter(Boolean).join(" · ");
  cap.appendChild(small);
  $("lbFav").textContent = p.favorite ? "⭐ Favoritada" : "⭐ Favoritar";
  $("lbPrev").style.visibility = lightboxIndex > 0 ? "visible" : "hidden";
  $("lbNext").style.visibility = lightboxIndex < lightboxList.length - 1 ? "visible" : "hidden";
}
function currentPhoto() { return lightboxList[lightboxIndex]; }

/* ---------------- Story tela cheia ---------------- */
let storyList = [], storyIndex = 0, storyTimer = null, storyRaf = null;
function openStory(idx) {
  storyList = activeStories();
  if (!storyList.length) return;
  storyIndex = Math.min(idx, storyList.length - 1);
  $("storyViewer").hidden = false;
  history.pushState({ story: true }, "");
  showStory();
}
function closeStory(fromPop) {
  $("storyViewer").hidden = true;
  clearTimeout(storyTimer); cancelAnimationFrame(storyRaf);
  const v = $("storyMedia").querySelector("video");
  if (v) v.pause();
  $("storyMedia").innerHTML = "";
  if (!fromPop && history.state && history.state.story) history.back();
  renderStories();
}
function showStory() {
  clearTimeout(storyTimer); cancelAnimationFrame(storyRaf);
  const s = storyList[storyIndex];
  if (!s) { closeStory(); return; }
  const seen = JSON.parse(localStorage.getItem("galeria-stories-vistos") || "[]");
  if (!seen.includes(s.id)) { seen.push(s.id); localStorage.setItem("galeria-stories-vistos", JSON.stringify(seen.slice(-100))); }
  const prog = $("storyProgress");
  prog.innerHTML = "";
  storyList.forEach((_, i) => {
    const seg = document.createElement("span"); seg.className = "seg";
    const fill = document.createElement("i");
    fill.style.width = i < storyIndex ? "100%" : "0";
    seg.appendChild(fill); prog.appendChild(seg);
  });
  $("storyAuthor").textContent = "🌻 " + (s.author || "");
  const mins = Math.max(0, Math.round((Date.now() - (s.createdAt || Date.now())) / 60000));
  $("storyTime").textContent = mins < 60 ? "há " + mins + " min" : "há " + Math.round(mins / 60) + "h";
  $("storyCaptionView").textContent = s.caption || "";
  const media = $("storyMedia");
  media.innerHTML = "";
  let duration = 5000;
  const startProgress = (ms) => {
    const fill = prog.children[storyIndex] && prog.children[storyIndex].firstChild;
    const t0 = performance.now();
    const tick = (t) => {
      const pct = Math.min(100, ((t - t0) / ms) * 100);
      if (fill) fill.style.width = pct + "%";
      if (pct < 100) storyRaf = requestAnimationFrame(tick);
    };
    storyRaf = requestAnimationFrame(tick);
    storyTimer = setTimeout(nextStory, ms);
  };
  if (s.mediaType === "video") {
    const v = document.createElement("video");
    v.src = mediaSrc(s); v.autoplay = true; v.playsInline = true; v.controls = false;
    v.addEventListener("loadedmetadata", () => {
      duration = Math.min(60000, Math.max(3000, (v.duration || 5) * 1000));
      startProgress(duration);
    });
    v.addEventListener("ended", nextStory);
    v.play().catch(() => { v.muted = true; v.play().catch(() => startProgress(5000)); });
    media.appendChild(v);
  } else {
    const img = document.createElement("img");
    img.src = mediaSrc(s); img.alt = s.caption || "Story";
    media.appendChild(img);
    startProgress(duration);
  }
}
function nextStory() {
  if (storyIndex < storyList.length - 1) { storyIndex++; showStory(); }
  else closeStory();
}
function prevStory() {
  if (storyIndex > 0) { storyIndex--; showStory(); }
  else showStory();
}

/* ---------------- Conta (criar / entrar / local) ---------------- */
function openAuth() {
  $("sheetBackdrop").hidden = false;
  $("authSheet").hidden = false;
  $("authError").hidden = true;
  $("authRole").value = profile.role || "Vitor";
  $("authName").value = profile.name || "";
  const configured = firebaseConfigured();
  $("authModeNote").textContent = configured
    ? "Crie sua conta ou entre para vocês dois verem fotos, textos e stories um do outro."
    : "📱 Modo local: o Firebase ainda não foi configurado neste site, então a conta fica só neste aparelho (nome e quem você é). Nada sai daqui.";
  $("googleBtn").hidden = !configured;
  $("authLogged").hidden = !loggedIn();
  $("authForm").hidden = loggedIn();
  if (loggedIn()) {
    const u = firebase.user;
    $("authWho").textContent = "Conectado como " + (profile.name || u.displayName || u.email || "") +
      " (" + (profile.role || "") + ") · " + (u.email || "");
  }
  history.pushState({ auth: true }, "");
}
function closeAuth(fromPop) {
  $("sheetBackdrop").hidden = true;
  $("authSheet").hidden = true;
  if (!fromPop && history.state && history.state.auth) history.back();
}
function setAuthTab(tab) {
  authTab = tab;
  document.querySelectorAll("[data-auth]").forEach((b) =>
    b.classList.toggle("active", b.dataset.auth === tab));
  $("nameField").hidden = tab !== "register";
  $("authSubmitBtn").textContent = tab === "register" ? "Criar conta" : "Entrar";
  $("authPassword").autocomplete = tab === "register" ? "new-password" : "current-password";
  $("authError").hidden = true;
}
function authErrorMsg(e) {
  const code = (e && e.code) || "";
  const map = {
    "auth/email-already-in-use": "Este e-mail já tem conta. Toque em Entrar.",
    "auth/invalid-email": "E-mail inválido. Confira e tente de novo.",
    "auth/weak-password": "Senha fraca: use pelo menos 6 caracteres.",
    "auth/wrong-password": "Senha incorreta.",
    "auth/invalid-credential": "E-mail ou senha incorretos.",
    "auth/user-not-found": "Conta não encontrada. Toque em Criar conta.",
    "auth/unauthorized-domain": "Este site ainda não foi autorizado no Firebase (Authentication → Settings → Authorized domains: adicione vferreiras.github.io).",
    "auth/operation-not-allowed": "Este tipo de login ainda não foi ativado no Firebase (Authentication → Sign-in method).",
    "auth/popup-closed-by-user": "Janela de login fechada antes de concluir.",
    "auth/network-request-failed": "Sem internet agora. Tente quando a conexão voltar.",
    "auth/too-many-requests": "Muitas tentativas. Espere um pouco e tente de novo.",
  };
  return map[code] || "Não consegui concluir. Tente de novo. (" + (code || "erro") + ")";
}
function showAuthError(msg) {
  const el = $("authError");
  el.textContent = msg; el.hidden = false;
}
async function submitAuth() {
  profile.role = $("authRole").value;
  if ($("authName").value.trim()) profile.name = $("authName").value.trim();
  saveProfile();
  if (!firebaseConfigured()) {
    // Conta local: só nome/papel neste aparelho, claramente identificado
    closeAuth(); render();
    snackbar("Conta local salva neste aparelho 🌻 " + (profile.name || profile.role));
    return;
  }
  const email = $("authEmail").value.trim();
  const password = $("authPassword").value;
  if (!email || !password) { showAuthError("Preencha e-mail e senha."); return; }
  const allowed = allowedEmails();
  if (allowed.length && !allowed.includes(email.toLowerCase())) {
    showAuthError("Este e-mail não está na lista da galeria. Só Vitor e Lenara entram 🌻");
    return;
  }
  try {
    if (!firebase) await initFirebase();
    if (!firebase) { showAuthError("Não consegui conectar ao Firebase. Confira a internet."); return; }
    const f = firebase.fns;
    let cred;
    if (authTab === "register") {
      cred = await f.createUserWithEmailAndPassword(firebase.auth, email, password);
      if (profile.name) await f.updateProfile(cred.user, { displayName: profile.name });
    } else {
      cred = await f.signInWithEmailAndPassword(firebase.auth, email, password);
    }
    await saveUserDoc(cred.user);
    closeAuth();
    snackbar(authTab === "register" ? "Conta criada 🌻 Bem-vindo(a)!" : "Bem-vindo(a) de volta 🌻");
  } catch (e) { showAuthError(authErrorMsg(e)); }
}
async function googleAuth() {
  profile.role = $("authRole").value; saveProfile();
  try {
    if (!firebase) await initFirebase();
    if (!firebase) { showAuthError("Não consegui conectar ao Firebase. Confira a internet."); return; }
    const f = firebase.fns;
    const cred = await f.signInWithPopup(firebase.auth, new f.GoogleAuthProvider());
    await saveUserDoc(cred.user);
    closeAuth();
    snackbar("Bem-vindo(a) 🌻");
  } catch (e) { showAuthError(authErrorMsg(e)); }
}
async function saveUserDoc(user) {
  if (!firebase || !user) return;
  try {
    const { doc, setDoc } = firebase.fns;
    await setDoc(doc(firebase.db, "users", user.uid), {
      name: profile.name || user.displayName || "",
      role: profile.role || "",
      email: user.email || "",
      updatedAt: Date.now(),
    }, { merge: true });
  } catch (e) { /* regras podem ainda não incluir users; não bloqueia o login */ }
}

/* ---------------- Firebase: init único + tempo real ---------------- */
function initFirebase() {
  if (!firebaseConfigured()) return Promise.resolve(null);
  if (firebase) return Promise.resolve(firebase);
  if (firebaseInitPromise) return firebaseInitPromise; // sem dupla inicialização
  firebaseInitPromise = (async () => {
    try {
      const [appMod, authMod, fsMod, stMod] = await Promise.all([
        import("https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js"),
        import("https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js"),
        import("https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js"),
        import("https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js"),
      ]);
      const app = appMod.getApps().length ? appMod.getApp()
        : appMod.initializeApp(window.GALERIA_FIREBASE_CONFIG);
      firebase = {
        auth: authMod.getAuth(app),
        db: fsMod.getFirestore(app),
        storage: stMod.getStorage(app),
        user: null,
        fns: { ...authMod, ...fsMod, ...stMod },
      };
      authMod.onAuthStateChanged(firebase.auth, async (user) => {
        const allowed = allowedEmails();
        if (user && allowed.length && !allowed.includes(String(user.email || "").toLowerCase())) {
          snackbar("Este e-mail não está na lista da galeria. Só Vitor e Lenara entram 🌻");
          await authMod.signOut(firebase.auth);
          return;
        }
        firebase.user = user;
        if (user) {
          if (!profile.name && user.displayName) { profile.name = user.displayName; saveProfile(); }
          // itens do modo local entram na fila agora que há conta
          let converted = false;
          for (const i of items) if (i.localOnly && !i.deleted) {
            i.localOnly = false; i.pending = true; await idbPut(i); converted = true;
          }
          subscribeRemote();
          syncNow();
          if (converted) render();
        } else {
          unsubscribers.forEach((u) => { try { u(); } catch (e) {} });
          unsubscribers = [];
        }
        render();
      });
      return firebase;
    } catch (e) {
      firebase = null; firebaseInitPromise = null;
      return null;
    }
  })();
  return firebaseInitPromise;
}
function applyRemote(id, r, removed) {
  const local = items.find((i) => i.id === id);
  if (removed) {
    // exclusão remota sincroniza (correção Claude)
    if (local && !local.pending) {
      items = items.filter((i) => i.id !== id);
      idbDelete(id);
      return true;
    }
    return false;
  }
  if (!local) {
    const item = {
      id, type: r.type || "photo", caption: r.caption || "", text: r.text || "",
      place: r.place || "", date: r.date || "", author: r.author || "",
      authorName: r.authorName || "", favorite: !!r.favorite,
      dataUrl: "", thumb: r.thumb || "", remoteUrl: r.remoteUrl || "",
      mediaType: r.mediaType || "image", expiresAt: r.expiresAt || 0,
      pending: false, localOnly: false, deleted: !!r.deleted,
      createdAt: r.createdAt || 0,
    };
    items.push(item); idbPut(item);
    cacheRemoteImage(item);
    return true;
  }
  if (!local.pending) {
    Object.assign(local, {
      type: r.type || local.type, caption: r.caption ?? local.caption,
      text: r.text ?? local.text, place: r.place ?? local.place,
      date: r.date ?? local.date, author: r.author ?? local.author,
      favorite: !!r.favorite, remoteUrl: r.remoteUrl || local.remoteUrl,
      thumb: r.thumb || local.thumb, expiresAt: r.expiresAt || local.expiresAt,
      deleted: !!r.deleted,
    });
    idbPut(local);
    if (!local.dataUrl && !local.blob) cacheRemoteImage(local);
    return true;
  }
  return false;
}
async function cacheRemoteImage(item) {
  // guarda cópia local p/ ver offline (correção Claude); se CORS barrar, o SW cacheia
  if (!item.remoteUrl || item.dataUrl || item.mediaType === "video") return;
  try {
    const res = await fetch(item.remoteUrl);
    if (!res.ok) return;
    const blob = await res.blob();
    const dataUrl = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result); r.onerror = reject;
      r.readAsDataURL(blob);
    });
    item.dataUrl = dataUrl;
    await idbPut(item);
    render();
  } catch (e) { /* fica só a URL remota + cache do service worker */ }
}
function subscribeRemote() {
  if (!firebase || !firebase.user || unsubscribers.length) return;
  const { collection, onSnapshot } = firebase.fns;
  ["posts", "stories", "photos"].forEach((col) => { // photos = legado v1
    try {
      const unsub = onSnapshot(collection(firebase.db, col), (snap) => {
        let changed = false;
        snap.docChanges().forEach((ch) => {
          const r = ch.doc.data();
          if (col === "photos" && !r.type) r.type = "photo";
          if (col === "stories") r.type = "story";
          if (applyRemote(ch.doc.id, r, ch.type === "removed")) changed = true;
        });
        if (changed) render();
      }, () => { /* offline/permissão: mantém cópia local */ });
      unsubscribers.push(unsub);
    } catch (e) {}
  });
}
async function syncNow() {
  if (syncing || !firebaseConfigured() || !navigator.onLine) { updateSyncBanner(); return; }
  if (!firebase) await initFirebase();
  if (!firebase || !firebase.user) { updateSyncBanner(); return; }
  syncing = true;
  try {
    const { ref, uploadString, uploadBytes, getDownloadURL, doc, setDoc, deleteDoc, deleteObject } = firebase.fns;
    for (const p of items.filter((x) => x.pending)) {
      try {
        const col = isStory(p) ? "stories" : "posts";
        if (p.deleted) {
          await deleteDoc(doc(firebase.db, col, p.id)).catch(() => {});
          if (col === "posts") await deleteDoc(doc(firebase.db, "photos", p.id)).catch(() => {});
          const ext = p.mediaType === "video" ? "mp4" : "jpg";
          await deleteObject(ref(firebase.storage, col + "/" + p.id + "." + ext)).catch(() => {});
          items = items.filter((x) => x.id !== p.id);
          await idbDelete(p.id);
          continue;
        }
        let remoteUrl = p.remoteUrl || "";
        if (!remoteUrl && p.blob) {
          const ext = (p.mime || "").includes("quicktime") ? "mov" : "mp4";
          const sref = ref(firebase.storage, col + "/" + p.id + "." + ext);
          await uploadBytes(sref, p.blob, { contentType: p.mime || "video/mp4" });
          remoteUrl = await getDownloadURL(sref);
        } else if (!remoteUrl && p.dataUrl) {
          const sref = ref(firebase.storage, col + "/" + p.id + ".jpg");
          await uploadString(sref, p.dataUrl, "data_url");
          remoteUrl = await getDownloadURL(sref);
        }
        await setDoc(doc(firebase.db, col, p.id), {
          type: p.type || "photo", remoteUrl, thumb: p.thumb || "",
          caption: p.caption || "", text: p.text || "", place: p.place || "",
          date: p.date || "", author: p.author || "", authorName: p.authorName || "",
          favorite: !!p.favorite, mediaType: p.mediaType || "",
          expiresAt: p.expiresAt || 0, deleted: false,
          createdAt: p.createdAt || Date.now(),
          updatedBy: firebase.user.email || "",
        }, { merge: true });
        p.remoteUrl = remoteUrl;
        p.pending = false; p.localOnly = false;
        // não guarda base64 grande no IndexedDB depois de sincronizar (fica thumb)
        if (p.dataUrl && p.thumb) p.dataUrl = "";
        await idbPut(p);
      } catch (e) { /* continua na fila */ }
    }
    render();
    if (pendingCount() === 0) snackbar("Tudo sincronizado 🌻");
  } finally {
    syncing = false;
    updateSyncBanner();
  }
}
function purgeExpiredStories() {
  const now = Date.now();
  let changed = false;
  items = items.filter((i) => {
    if (isStory(i) && (i.expiresAt || 0) <= now) { idbDelete(i.id); changed = true; return false; }
    return true;
  });
  if (changed) render();
}

/* ---------------- Eventos ---------------- */
function bind() {
  $("publishFab").addEventListener("click", () => { vibrate(); openSheet(); });
  $("cancelSheetBtn").addEventListener("click", () => closeSheet());
  $("sheetBackdrop").addEventListener("click", () => {
    if (!$("authSheet").hidden) closeAuth(); else closeSheet();
  });
  document.querySelectorAll("[data-type]").forEach((b) =>
    b.addEventListener("click", () => setPublishType(b.dataset.type)));
  $("cameraInput").addEventListener("change", (e) => onFilesChosen(e.target));
  $("galleryInput").addEventListener("change", (e) => onFilesChosen(e.target));
  $("storyCameraInput").addEventListener("change", (e) => onStoryChosen(e.target));
  $("storyGalleryInput").addEventListener("change", (e) => onStoryChosen(e.target));
  $("textInput").addEventListener("input", refreshPublishBtn);
  $("publishBtn").addEventListener("click", publish);
  $("syncNowBtn").addEventListener("click", () => {
    if (loggedIn()) syncNow(); else openAuth();
  });

  $("authBtn").addEventListener("click", openAuth);
  $("cancelAuthBtn").addEventListener("click", () => closeAuth());
  document.querySelectorAll("[data-auth]").forEach((b) =>
    b.addEventListener("click", () => setAuthTab(b.dataset.auth)));
  $("authSubmitBtn").addEventListener("click", submitAuth);
  $("googleBtn").addEventListener("click", googleAuth);
  $("localModeBtn").addEventListener("click", () => {
    profile.role = $("authRole").value;
    if ($("authName").value.trim()) profile.name = $("authName").value.trim();
    saveProfile(); closeAuth(); render();
    snackbar("Modo local: só neste aparelho 🌻");
  });
  $("signOutBtn").addEventListener("click", async () => {
    if (firebase) await firebase.fns.signOut(firebase.auth).catch(() => {});
    closeAuth(); render();
    snackbar("Você saiu da conta.");
  });

  $("tabGallery").addEventListener("click", () => setView("gallery"));
  $("tabFavs").addEventListener("click", () => setView("favs"));
  $("searchInput").addEventListener("input", (e) => {
    search = e.target.value.trim().toLowerCase(); render();
  });

  $("lbClose").addEventListener("click", () => closeLightbox());
  $("lbPrev").addEventListener("click", () => { if (lightboxIndex > 0) { lightboxIndex--; showLightbox(); } });
  $("lbNext").addEventListener("click", () => { if (lightboxIndex < lightboxList.length - 1) { lightboxIndex++; showLightbox(); } });
  $("lbFav").addEventListener("click", async () => {
    const p = currentPhoto(); if (!p) return;
    p.favorite = !p.favorite; vibrate();
    await touchItem(p); showLightbox();
  });
  $("lbEdit").addEventListener("click", async () => {
    const p = currentPhoto(); if (!p) return;
    const novo = prompt("Nova legenda:", p.caption || "");
    if (novo === null) return;
    p.caption = novo.trim();
    await touchItem(p); showLightbox();
    snackbar("Legenda atualizada 🌻");
  });
  $("lbDelete").addEventListener("click", async () => {
    const p = currentPhoto(); if (!p) return;
    closeLightbox();
    await deleteItem(p, "Apagar esta foto da galeria?");
  });
  $("lbShare").addEventListener("click", async () => {
    const p = currentPhoto(); if (!p) return;
    const text = (p.caption || "Vitor & Lenara 🌻") + (p.place ? " · " + p.place : "");
    try {
      if (navigator.share) await navigator.share({ title: "Vitor & Lenara 🌻", text, url: location.href });
      else { await navigator.clipboard.writeText(text + " " + location.href); snackbar("Link copiado 🌻"); }
    } catch (e) {}
  });

  // Gestos lightbox: deslizar troca, p/ baixo fecha, toque duplo amplia
  let startX = 0, startY = 0, lastTap = 0;
  const lb = $("lightbox");
  lb.addEventListener("touchstart", (e) => {
    startX = e.changedTouches[0].clientX; startY = e.changedTouches[0].clientY;
  }, { passive: true });
  lb.addEventListener("touchend", (e) => {
    if ($("lbImg").classList.contains("zoomed")) return;
    const dx = e.changedTouches[0].clientX - startX;
    const dy = e.changedTouches[0].clientY - startY;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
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

  // Story: toque navega, deslizar p/ baixo fecha, segurar pausa
  $("storyClose").addEventListener("click", () => closeStory());
  $("storyNextZone").addEventListener("click", nextStory);
  $("storyPrevZone").addEventListener("click", prevStory);
  $("storyDelete").addEventListener("click", async () => {
    const s = storyList[storyIndex]; if (!s) return;
    closeStory();
    await deleteItem(s, "Apagar este story?");
  });
  let storyStartY = 0;
  const sv = $("storyViewer");
  sv.addEventListener("touchstart", (e) => { storyStartY = e.changedTouches[0].clientY; }, { passive: true });
  sv.addEventListener("touchend", (e) => {
    if (e.changedTouches[0].clientY - storyStartY > 90) closeStory();
  }, { passive: true });

  // Arrastar folha p/ baixo fecha
  let sheetStartY = null;
  [$("publishSheet"), $("authSheet")].forEach((sheet) => {
    sheet.addEventListener("touchstart", (e) => { sheetStartY = e.changedTouches[0].clientY; }, { passive: true });
    sheet.addEventListener("touchend", (e) => {
      if (sheetStartY !== null && e.changedTouches[0].clientY - sheetStartY > 110 && sheet.scrollTop === 0) {
        if (sheet.id === "authSheet") closeAuth(); else closeSheet();
      }
      sheetStartY = null;
    }, { passive: true });
  });

  window.addEventListener("popstate", () => {
    if (!$("storyViewer").hidden) closeStory(true);
    else if (!$("lightbox").hidden) closeLightbox(true);
    else if (!$("authSheet").hidden) closeAuth(true);
    else if (!$("publishSheet").hidden) closeSheet(true);
  });
  window.addEventListener("online", () => {
    updateNetBadge(); snackbar("Internet voltou 🌻 Sincronizando…"); syncNow();
  });
  window.addEventListener("offline", () => { updateNetBadge(); updateSyncBanner(); });
  document.addEventListener("keydown", (e) => {
    if (!$("lightbox").hidden) {
      if (e.key === "ArrowRight") $("lbNext").click();
      if (e.key === "ArrowLeft") $("lbPrev").click();
      if (e.key === "Escape") closeLightbox();
    } else if (!$("storyViewer").hidden) {
      if (e.key === "ArrowRight") nextStory();
      if (e.key === "ArrowLeft") prevStory();
      if (e.key === "Escape") closeStory();
    }
  });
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
  setAuthTab("login");
  try { items = await idbAll(); } catch (e) { items = []; }
  items.forEach((i) => { if (!i.type) i.type = "photo"; });
  purgeExpiredStories();
  render();
  setInterval(purgeExpiredStories, 60000);
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
  await initFirebase();
  render();
  syncNow();
})();
