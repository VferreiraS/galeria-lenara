/* Galeria Vitor & Lenara 🌻 v4 (plano do Claude, CEO)
   - Local-first: IndexedDB + service worker, publica offline.
   - Sincronização Firebase pronta (firebase-sync.js): Auth Google,
     Firestore, Storage, chat do casal e fila offline. Sem a
     configuração real, segue local e avisa que aguarda configuração.
   - Exportar/Importar cópia continua como caminho alternativo. */
"use strict";

/* ---------------- IndexedDB (store única: foto/texto/story) ---------------- */
const DB_NAME = "galeria-lenara";
const STORE = "photos"; // nome mantido p/ não perder fotos das versões anteriores
const META = "meta"; // perfil deste aparelho
let dbPromise = null;
function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 2);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE))
          req.result.createObjectStore(STORE, { keyPath: "id" });
        if (!req.result.objectStoreNames.contains(META))
          req.result.createObjectStore(META, { keyPath: "key" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { dbPromise = null; reject(req.error); };
      req.onblocked = () => { dbPromise = null; reject(new Error("banco local bloqueado")); };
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
    tx.onabort = () => reject(tx.error || new Error("gravação local abortada"));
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

async function metaGet(key) {
  const db = await openDB();
  return new Promise((resolve) => {
    const req = db.transaction(META, "readonly").objectStore(META).get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : null);
    req.onerror = () => resolve(null);
  });
}
async function metaPut(key, value) {
  const db = await openDB();
  return new Promise((resolve) => {
    const tx = db.transaction(META, "readwrite");
    tx.objectStore(META).put({ key, value });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

/* ---------------- Estado / perfil local ---------------- */
const $ = (id) => document.getElementById(id);
/* v53 motion Claude: scheduler único + spring + View Transitions */
const FxSched = (() => {
  const subs = new Set(); let raf = 0, dirtyScroll = false, dirtyResize = false, forced = false;
  const ensure = () => { if (!raf && !document.hidden) raf = requestAnimationFrame(loop); };
  function loop(now) {
    raf = 0;
    const ev = { now, y: window.scrollY || 0, vh: window.innerHeight || 1, scroll: dirtyScroll, resize: dirtyResize, forced };
    dirtyScroll = dirtyResize = forced = false;
    let again = false;
    for (const s of [...subs]) {
      if (!((ev.scroll && s.scroll) || (ev.resize && s.resize) || ev.forced || s.continuous)) continue;
      try { if (s.frame(ev) === true) again = true; } catch (e) {}
    }
    if (again) ensure();
  }
  window.addEventListener("scroll", () => { dirtyScroll = true; ensure(); }, { passive: true });
  window.addEventListener("resize", () => { dirtyResize = true; ensure(); }, { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { if (raf) cancelAnimationFrame(raf); raf = 0; }
    else if (dirtyScroll || dirtyResize || forced || [...subs].some((s) => s.continuous)) ensure();
  });
  return {
    add(frame, opts) { const s = { frame, scroll: true, resize: false, continuous: false, ...(opts || {}) }; subs.add(s); return () => subs.delete(s); },
    wake() { forced = true; ensure(); }
  };
})();
function springKeyframes(fromY, fromScale, fromOpacity) {
  const frames = []; let x = 0, v = 0; const k = 170, c = 26, dt = 1 / 60;
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    frames.push({ offset: t, translate: "0 " + (fromY * (1 - x)).toFixed(2) + "px",
      scale: String(fromScale + (1 - fromScale) * x),
      opacity: String(fromOpacity + (1 - fromOpacity) * Math.min(1, x)) });
    const a = -k * (x - 1) - c * v; v += a * dt; x += v * dt;
  }
  frames[frames.length - 1] = { offset: 1, translate: "0 0px", scale: "1", opacity: "1" };
  return frames;
}
let vtAtiva = null;
function transicao(update, tipo) {
  const reduzido = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduzido || document.hidden || !document.startViewTransition) { update(); return Promise.resolve(); }
  try { if (vtAtiva) vtAtiva.skipTransition(); } catch (e) {}
  document.documentElement.dataset.vt = tipo || "view";
  const vt = document.startViewTransition(update); vtAtiva = vt;
  if (vt.ready) vt.ready.catch(() => {});
  return vt.finished.catch(() => {}).finally(() => { delete document.documentElement.dataset.vt; vtAtiva = null; });
}

let items = [];
let view = "home";
let profileWho = null, profileTab = "grid";
let search = "";
let publishType = "photo";
let lightboxList = [], lightboxIndex = 0;
let pendingFiles = [], storyFile = null, pendingCarouselId = "";
let pendingLocation = null; // {lat,lng} opcional, só com permissão
let profile = { role: null }; // "Vitor" | "Lenara" (vem do e-mail do login)
let authorized = false; // só abre com login Google de e-mail autorizado
async function saveProfile() { await metaPut("perfil", profile); }


function uid() { return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10); }
function vibrate(ms) { try { navigator.vibrate && navigator.vibrate(ms || 12); } catch (e) {} }
function todayLocal() { // data local, não UTC (correção Claude)
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
let snackTimer = null;
function snackbar(msg, ms) {
  const el = $("snackbar");
  el.textContent = msg; el.hidden = false;
  clearTimeout(snackTimer);
  snackTimer = setTimeout(() => { el.hidden = true; }, ms || 4200);
}
function esc(s) { const d = document.createElement("div"); d.textContent = s || ""; return d.innerHTML; }

/* ---------------- Imagem (fundo creme p/ PNG transparente) ----------------
   v42: uma decodificação só por foto (createImageBitmap com orientação,
   reserva <img>), escada de tamanho/qualidade até caber no documento do
   Firestore, erro com código — foto HEIC/grande do iPhone não derruba
   o carrossel inteiro nem some sem explicação. */
function erroLocal(code, msg) { const e = new Error(msg); e.code = code; return e; }
async function decodeImage(file) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file, { imageOrientation: "from-image" }); }
    catch (e) { /* tenta pelo <img> abaixo */ }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(erroLocal("local/decode", "imagem inválida")); };
    img.src = url;
  });
}
function drawToDataUrl(source, maxSide, quality) {
  const w = source.width || source.naturalWidth, h = source.height || source.naturalHeight;
  if (!w || !h) throw erroLocal("local/decode", "imagem sem tamanho");
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw erroLocal("local/canvas", "canvas indisponível");
  ctx.fillStyle = "#fff8e6"; // PNG transparente não vira fundo preto
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const out = canvas.toDataURL("image/jpeg", quality);
  if (!out || out.length < 1000 || out.indexOf("data:image/jpeg") !== 0)
    throw erroLocal("local/canvas", "não consegui gerar a foto reduzida");
  return out;
}
async function fileToDataUrl(file, maxSide) {
  let source = null;
  try {
    source = await decodeImage(file);
    return drawToDataUrl(source, maxSide || 1400, 0.85);
  } catch (e) {
    if (e && e.code) throw e;
    throw erroLocal("local/decode", "imagem inválida");
  } finally { if (source && source.close) source.close(); }
}
/* Foto principal + miniatura da MESMA decodificação, já no tamanho que
   sincroniza: principal até ~700 KB de texto, miniatura até ~80 KB. */
async function photoToDataUrls(file) {
  let source = null;
  try {
    source = await decodeImage(file);
    let dataUrl = "";
    const sides = [1400, 1200, 1000, 800, 640];
    const qualities = [0.82, 0.72, 0.62, 0.5];
    outer: for (const side of sides) {
      for (const q of qualities) {
        dataUrl = drawToDataUrl(source, side, q);
        if (dataUrl.length <= 700 * 1024) break outer;
      }
    }
    if (dataUrl.length > 850 * 1024)
      throw erroLocal("local/too-large", "foto grande demais mesmo reduzida");
    let thumb = drawToDataUrl(source, 360, 0.72);
    if (thumb.length > 90 * 1024) thumb = drawToDataUrl(source, 240, 0.6);
    return { dataUrl, thumb };
  } catch (e) {
    if (e && e.code) throw e;
    throw erroLocal("local/decode", "imagem inválida");
  } finally { if (source && source.close) source.close(); }
}
function mensagemErroPublicar(e, idx, total, file) {
  const code = String((e && (e.code || e.name)) || "desconhecido");
  const foto = total > 1 ? " a foto " + (idx + 1) + " de " + total : " a foto";
  const heic = file && /heic|heif/i.test((file.type || "") + " " + (file.name || ""));
  let msg;
  if (code === "local/decode")
    msg = "Não consegui ler" + foto + " neste aparelho" +
      (heic ? " (HEIC: Ajustes → Câmera → Formatos → Mais Compatível, ou escolha uma cópia em JPEG)" :
        " (formato não suportado aqui ou foto ainda no iCloud — abra a foto no app Fotos e tente de novo)") + ".";
  else if (code === "QuotaExceededError")
    msg = "O armazenamento deste aparelho está cheio, então não guardei" + foto + ". Apague algo ou exporte uma cópia e tente de novo.";
  else if (code === "local/too-large")
    msg = "A foto ficou grande demais para sincronizar mesmo reduzida. Tente uma foto menor.";
  else if (code === "local/canvas")
    msg = "O aparelho não conseguiu reduzir" + foto + " (memória). Feche outros apps e tente de novo.";
  else msg = "Algo falhou ao guardar" + foto + " neste aparelho. Toque em Publicar para tentar de novo.";
  return msg + " (código: " + code + ")";
}
function mediaSrc(item) {
  if (item.dataUrl) return item.dataUrl;
  if (item.blob) { if (!item._objUrl) item._objUrl = URL.createObjectURL(item.blob); return item._objUrl; }
  return item.srcUrl || item.thumb || "";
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
    .filter((i) => !i.deleted && !i.archived && !isStory(i) && !["chat","like","comment","profile"].includes(i.type))
    .filter((i) => {
      if (!search) return true;
      return ((i.caption || "") + " " + (i.text || "") + " " + (i.place || "") + " " + (i.author || ""))
        .toLowerCase().includes(search);
    })
    .sort((a, b) => (!!b.pinned - !!a.pinned) || (b.pinnedAt || 0) - (a.pinnedAt || 0) ||
      (b.date || "").localeCompare(a.date || "") || (b.createdAt || 0) - (a.createdAt || 0));
}
function activeStories() {
  return items.filter(storyAlive).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

/* ---------------- Renderização ---------------- */
function timeAgo(ts, date) {
  const t = ts || (parseDate(date) ? parseDate(date).getTime() : Date.now());
  const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (mins < 1) return "agora";
  if (mins < 60) return "há " + mins + " min";
  if (mins < 1440) return "há " + Math.round(mins / 60) + "h";
  return fmtDate(date) || ("há " + Math.round(mins / 1440) + "d");
}
const likesFor = (id) => items.filter((i) => i.type === "like" && i.targetId === id && !i.deleted);
const commentsFor = (id) => items.filter((i) => i.type === "comment" && i.targetId === id && !i.deleted)
  .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
const myLike = (id) => likesFor(id).find((i) => i.author === profile.role);
async function toggleLike(post, onlyAdd) {
  if (!profile.role) return;
  const existing = myLike(post.id);
  if (existing && !onlyAdd) { existing.deleted = true; await touchItem(existing); return; }
  if (existing) return;
  const item = { ...baseItem("like"), targetId: post.id, author: profile.role };
  items.push(item); await idbPut(item); render();
  if (window.GaleriaSync) GaleriaSync.flush();
  notifyPartnerEmail("like");
}
async function addComment(post, text) {
  const item = { ...baseItem("comment"), targetId: post.id, text, author: profile.role };
  items.push(item); await idbPut(item); render();
  if (window.GaleriaSync) GaleriaSync.flush();
  notifyPartnerEmail("comment");
}
function profilePhoto(author) {
  const it = items.find((i) => i.type === "profile" && i.author === author && !i.deleted);
  return it ? (it.dataUrl || it.thumb || "") : "";
}
function fillAvatar(el, author) {
  const src = profilePhoto(author);
  el.classList.toggle("lenara", author === "Lenara");
  el.innerHTML = "";
  if (src) {
    const img = document.createElement("img");
    img.src = src; img.alt = "Foto de perfil de " + author;
    el.appendChild(img);
  } else el.textContent = author === "Lenara" ? "L" : author === "Vitor" ? "V" : "🌻";
  return el;
}
function avatarEl(author, big) {
  const a = document.createElement("span");
  a.className = "avatar" + (big ? " big" : "");
  fillAvatar(a, author);
  if (author === "Vitor" || author === "Lenara") {
    a.classList.add("clickable"); a.title = "Ver perfil de " + author;
    a.addEventListener("click", () => openProfileOf(author));
  }
  return a;
}
function openProfileOf(author) {
  profileWho = author; profileTab = "grid";
  closeChat(true); closeNotif(true);
  setView("profile"); window.scrollTo({ top: 0, behavior: "smooth" });
}
function postHead(p) {
  const head = document.createElement("div"); head.className = "post-head";
  head.appendChild(avatarEl(p.author));
  const who = document.createElement("div"); who.className = "post-who";
  const name = document.createElement("strong"); name.textContent = p.author || "Vitor & Lenara";
  if (p.author === "Vitor" || p.author === "Lenara") {
    name.className = "clickable-name"; name.title = "Ver perfil de " + p.author;
    name.addEventListener("click", () => openProfileOf(p.author));
  }
  const sub = document.createElement("small");
  if (hasGeo(p) || p.place) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "place-link";
    b.textContent = "📍 " + (p.place || "Ver no mapa");
    b.setAttribute("aria-label", "Ver mapa de " + (p.place || "este lugar"));
    b.addEventListener("click", () => openMapView(p));
    sub.appendChild(b);
    const t = timeAgo(p.createdAt, p.date);
    if (t) sub.appendChild(document.createTextNode(" · " + t));
  } else sub.textContent = timeAgo(p.createdAt, p.date);
  who.append(name, sub); head.appendChild(who);
  if (p.pinned) { const pin = document.createElement("span"); pin.className = "post-pinned"; pin.textContent = "📌 Fixado"; head.appendChild(pin); }
  const menu = document.createElement("button"); menu.type = "button"; menu.className = "post-menu";
  menu.textContent = "•••"; menu.setAttribute("aria-label", "Opções da publicação");
  menu.addEventListener("click", () => openPostMenu(p));
  head.appendChild(menu);
  return head;
}
function postActions(p) {
  const wrap = document.createElement("div");
  const bar = document.createElement("div"); bar.className = "post-actions";
  const liked = !!myLike(p.id), likes = likesFor(p.id).length, comments = commentsFor(p.id);
  const likeBtn = document.createElement("button"); likeBtn.type = "button";
  likeBtn.className = "action-btn" + (liked ? " liked" : "");
  likeBtn.textContent = (liked ? "🌻" : "🤍") + (likes && !p.hideLikes ? " " + likes : "");
  likeBtn.setAttribute("aria-label", "Curtir");
  likeBtn.addEventListener("click", () => { vibrate(10); toggleLike(p); });
  const comBtn = document.createElement("button"); comBtn.type = "button"; comBtn.className = "action-btn";
  comBtn.textContent = "💬" + (comments.length && !p.commentsOff ? " " + comments.length : "");
  comBtn.setAttribute("aria-label", "Comentar");
  const favBtn = document.createElement("button"); favBtn.type = "button";
  favBtn.className = "action-btn fav" + (p.favorite ? " liked" : "");
  favBtn.textContent = p.favorite ? "⭐" : "☆"; favBtn.setAttribute("aria-label", "Favoritar");
  favBtn.addEventListener("click", async () => { await toggleGroupFlag(p, "favorite", !p.favorite); });
  bar.append(likeBtn, comBtn, favBtn); wrap.appendChild(bar);
  if (likes && !p.hideLikes) {
    const l = document.createElement("p"); l.className = "post-likes";
    l.textContent = "🌻 " + likesFor(p.id).map((i) => i.author).join(" e ") + (likes === 1 ? " curtiu" : " curtiram");
    wrap.appendChild(l);
  }
  if (p.commentsOff) {
    const off = document.createElement("p"); off.className = "post-likes";
    off.textContent = "Comentários desativados 🌻"; wrap.appendChild(off);
    return wrap;
  }
  const list = document.createElement("div"); list.className = "comment-list";
  comments.forEach((c) => {
    const row = document.createElement("p"); row.className = "comment";
    const b = document.createElement("strong"); b.textContent = (c.author || "") + " ";
    if (c.author === "Vitor" || c.author === "Lenara") {
      b.className = "clickable-name";
      b.addEventListener("click", () => openProfileOf(c.author));
    }
    row.append(b, document.createTextNode(c.text || ""));
    const t = document.createElement("small"); t.textContent = " · " + timeAgo(c.createdAt, c.date);
    row.appendChild(t); list.appendChild(row);
  });
  wrap.appendChild(list);
  const form = document.createElement("form"); form.className = "comment-form";
  const input = document.createElement("input");
  input.placeholder = "Comentar como " + (profile.role || "") + "…"; input.maxLength = 300;
  const send = document.createElement("button"); send.type = "submit"; send.textContent = "Enviar";
  form.append(input, send);
  form.addEventListener("submit", async (e) => {
    e.preventDefault(); const text = input.value.trim(); if (!text) return;
    input.value = ""; await addComment(p, text);
  });
  comBtn.addEventListener("click", () => input.focus());
  wrap.appendChild(form);
  return wrap;
}

/* ---------------- Poesias 365 dias para Lenara (v32) ----------------
   Uma poesia diferente por dia, de 19/12/2026 a 18/12/2027 (365),
   fuso America/Cuiaba. O cartão aparece para os dois pela data;
   quando o Vitor abre o app, a poesia do dia também é publicada
   como texto sincronizado no Firestore (id fixo por data, sem
   duplicar). O e-mail diário sai pelo Apps Script agendado. */
function dataCuiaba() {
  try {
    const partes = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Cuiaba", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
    const m = {}; partes.forEach((x) => { m[x.type] = x.value; });
    return m.year + "-" + m.month + "-" + m.day;
  } catch (e) { return todayLocal(); }
}
let poesiasPromise = null;
function loadPoesias() {
  if (window.POESIAS_365) return Promise.resolve(window.POESIAS_365);
  if (!poesiasPromise) poesiasPromise = new Promise((resolve) => {
    const s = document.createElement("script"); s.src = "../poesias.js?v=56";
    s.onload = () => resolve(window.POESIAS_365 || null);
    s.onerror = () => { poesiasPromise = null; resolve(null); };
    document.head.appendChild(s);
  });
  return poesiasPromise;
}
function poesiaDoDia() {
  const dados = window.POESIAS_365;
  if (!dados || !dados.poesias || !dados.poesias.length) return null;
  const inicio = parseDate(dados.inicio), hoje = parseDate(dataCuiaba());
  if (!inicio || !hoje) return null;
  const indice = Math.round((hoje - inicio) / 86400000);
  return { dados, indice, hoje: dataCuiaba() };
}
function artePoesia(indice) {
  const artes = (window.POESIAS_365 && window.POESIAS_365.artes) || [];
  if (!artes.length) return null;
  const i = ((indice % artes.length) + artes.length) % artes.length;
  return artes[i];
}
let poesiaPublicadaEm = "";
async function publicarPoesiaDoDia() {
  const info = poesiaDoDia();
  if (!info || !authorized || profile.role !== "Vitor") return;
  if (info.indice < 0 || info.indice >= info.dados.total) return;
  if (poesiaPublicadaEm === info.hoje) return;
  poesiaPublicadaEm = info.hoje;
  const id = "poesia-" + info.hoje;
  if (items.some((i) => i.id === id)) return; // já sincronizada, sem duplicar
  const p = info.dados.poesias[info.indice];
  const arte = artePoesia(info.indice);
  const item = { ...baseItem("text"), id,
    caption: "Para Lenara 🌻",
    text: "🌻 " + p.titulo + "\n\n" + p.texto + (p.acrostico ? "\n\n" + p.acrostico : "") + "\n\n— Vitor, para Lenara 💛" + (arte ? "\n\n🎨 " + arte.credito : ""),
    date: info.hoje, author: "Vitor",
    createdAt: Date.parse(info.hoje + "T06:20:00-04:00") || Date.now() };
  items.push(item); await idbPut(item);
  if (window.GaleriaSync) GaleriaSync.flush();
  render();
}
function acrosticoEl(textoAcrostico) {
  const box = document.createElement("div"); box.className = "poesia-acrostico";
  const rotulo = document.createElement("p"); rotulo.className = "poesia-acrostico-rotulo";
  rotulo.textContent = "🌻 L · E · N · A · R · A 🌻"; box.appendChild(rotulo);
  textoAcrostico.split("\n").forEach((linha) => {
    const l = document.createElement("p"); l.className = "poesia-acrostico-linha";
    const ini = document.createElement("strong"); ini.textContent = linha.charAt(0);
    l.append(ini, document.createTextNode(linha.slice(1))); box.appendChild(l);
  });
  return box;
}
let poesiaRenderKey = "";
function renderPoesia() {
  const card = $("poesiaCard");
  if (!card) return;
  if (!window.POESIAS_365) {
    if (authorized && view === "home") loadPoesias().then(() => { poesiaRenderKey = ""; renderPoesia(); publicarPoesiaDoDia(); });
    card.hidden = true; return;
  }
  const key = dataCuiaba() + "|" + view + "|" + authorized;
  if (key === poesiaRenderKey && card.children.length) { card.hidden = !authorized || view !== "home"; return; }
  poesiaRenderKey = key;
  const info = poesiaDoDia();
  card.hidden = !authorized || view !== "home" || !info;
  if (card.hidden) return;
  const { dados, indice } = info;
  card.innerHTML = "";
  const kicker = document.createElement("p"); kicker.className = "poesia-kicker";
  const titulo = document.createElement("h2");
  const meta = document.createElement("p"); meta.className = "poesia-meta";
  const texto = document.createElement("p"); texto.className = "poesia-texto";
  const assinatura = document.createElement("p"); assinatura.className = "poesia-assinatura";
  const arteAtual = artePoesia(Math.max(0, indice));
  if (arteAtual) {
    const fig = document.createElement("figure"); fig.className = "poesia-arte";
    const img = document.createElement("img"); img.src = arteAtual.url; img.alt = arteAtual.titulo + ", de Vincent van Gogh"; img.loading = "lazy"; img.decoding = "async";
    const cap = document.createElement("figcaption"); cap.textContent = "🎨 " + arteAtual.credito;
    fig.append(img, cap); card.appendChild(fig);
  }
  if (indice < 0) {
    kicker.textContent = "🌻 Poesias para Lenara";
    titulo.textContent = "Uma poesia para você";
    meta.textContent = "Uma poesia nova toda manhã, dedicada pelo Vitor.";
    texto.textContent = "Prepare o coração, Lenara: todo dia uma poesia diferente, aqui na galeria e no seu e-mail. 💛";
    assinatura.textContent = "— Vitor";
    card.append(kicker, titulo, meta, texto, assinatura);
    return;
  }
  const atual = Math.min(indice, dados.total - 1);
  const p = dados.poesias[atual];
  kicker.textContent = "🌻 Para Lenara";
  titulo.textContent = p.titulo;
  meta.textContent = fmtDate(info.hoje);
  texto.textContent = p.texto;
  assinatura.textContent = "— Vitor, para Lenara 💛";
  card.append(kicker, titulo, meta, texto);
  if (p.acrostico) card.appendChild(acrosticoEl(p.acrostico));
  card.appendChild(assinatura);
  if (atual > 0) {
    const arquivo = document.createElement("details"); arquivo.className = "poesia-arquivo";
    const resumo = document.createElement("summary");
    resumo.textContent = "💌 Poesias anteriores";
    arquivo.appendChild(resumo);
    let arquivoPronto = false;
    arquivo.addEventListener("toggle", () => {
      if (!arquivo.open || arquivoPronto) return; arquivoPronto = true;
    for (let i = atual - 1; i >= 0; i--) {
      const antiga = dados.poesias[i];
      const art = document.createElement("article");
      const arteAntiga = artePoesia(i);
      if (arteAntiga) { const im = document.createElement("img"); im.className = "poesia-arte-mini"; im.src = arteAntiga.url; im.alt = arteAntiga.titulo + ", de Vincent van Gogh"; im.loading = "lazy"; art.appendChild(im); }
      const h = document.createElement("h3"); h.textContent = antiga.titulo;
      const t = document.createElement("p"); t.textContent = antiga.texto;
      art.append(h, t);
      if (antiga.acrostico) art.appendChild(acrosticoEl(antiga.acrostico));
      if (arteAntiga) { const c = document.createElement("p"); c.className = "poesia-credito"; c.textContent = "🎨 " + arteAntiga.credito; art.appendChild(c); }
      arquivo.appendChild(art);
    }
    });
    card.appendChild(arquivo);
  }
}
function feedIndex() {
  const likes = new Map(), comments = new Map(), photos = new Map();
  const push = (m, k, v) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
  for (const i of items) {
    if (i.deleted) continue;
    if (i.type === "like") push(likes, i.targetId, i.id + i.author);
    else if (i.type === "comment") push(comments, i.targetId, i.id + ":" + (i.updatedAt || 0));
    else if (i.type === "profile") photos.set(i.author, (i.updatedAt || 0) + ":" + (i.dataUrl || i.thumb || "").length);
  }
  return { likes, comments, photos };
}
function postSig(p, thumb, idx) {
  if (thumb) return "t|" + p.type + "|" + (p.thumb || "").length + "|" + (p._slides ? p._slides.length : 0) + "|" + (p.text || "").length + "|" + (p.updatedAt || 0);
  const slides = p._slides || [p];
  return ["p", profile.role, p.type, p.author, p.caption, p.text, p.place, p.lat, p.lng,
    p.date, p.pinned, p.favorite, p.hideLikes, p.commentsOff, timeAgo(p.createdAt, p.date),
    slides.map((s) => s.id + ":" + (s.updatedAt || 0) + ":" + (s.dataUrl || s.thumb || "").length).join(","),
    (idx.likes.get(p.id) || []).slice().sort().join(","),
    (idx.comments.get(p.id) || []).slice().sort().join(","),
    idx.photos.get(p.author) || ""].join("|");
}
function preserveCardState(oldEl, newEl) {
  [...oldEl.classList].filter((c) => c.startsWith("fx")).forEach((c) => newEl.classList.add(c));
  if (oldEl.dataset.fx46Seen) newEl.dataset.fx46Seen = oldEl.dataset.fx46Seen;
  const t0 = oldEl.querySelector(".carousel-track"), t1 = newEl.querySelector(".carousel-track");
  if (t0 && t1 && t0.scrollLeft) requestAnimationFrame(() => { t1.scrollLeft = t0.scrollLeft; });
  const i0 = oldEl.querySelector(".comment-form input"), i1 = newEl.querySelector(".comment-form input");
  if (i0 && i1 && i0.value) {
    i1.value = i0.value;
    if (document.activeElement === i0) { i1.focus(); try { i1.setSelectionRange(i0.selectionStart, i0.selectionEnd); } catch (e) {} }
  }
}
function render() {
  if (!authorized) return;
  renderStories(); renderProfile(); updateChatBadge(); updateNotifBadge(); renderPoesia(); publicarPoesiaDoDia();
  const isProfile = view === "profile";
  $("profileView").hidden = !isProfile;
  $("gallery").hidden = isProfile;
  document.querySelector(".stories-wrap").hidden = view !== "home";
  const showcaseEl = document.querySelector(".showcase"); if (showcaseEl) showcaseEl.hidden = view !== "home";
  document.querySelector(".search-row").hidden = view !== "search";
  const list = timelineItems();
  const gallery = $("gallery");
  const mode = view === "search" ? "search-grid" : "feed";
  if (gallery.className !== mode) gallery.className = mode;
  $("emptyState").hidden = isProfile || list.length > 0;
  if (!list.length) $("emptyState").querySelector("h2").textContent =
    view === "search" ? "Nada encontrado" : "Nada por aqui ainda";
  const idx = feedIndex(), keep = new Set();
  const existing = new Map([...gallery.children].map((el) => [el.dataset.key, el]));
  const flipFirst = new Map(), flipReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const flipOk = !flipReduced && !document.hidden && mode === "feed" && existing.size > 0 &&
    !gallery.contains(document.activeElement);
  if (flipOk) [...gallery.children].slice(0, 10).forEach((el) => flipFirst.set(el.dataset.key, el.offsetTop));
  groupCarousel(list).forEach((p, i) => {
    const thumb = view === "search";
    const key = thumb ? "t:" + (p.carouselId || p.id) : p.carouselId && p._slides ? "c:" + p.carouselId : "p:" + p.id;
    keep.add(key);
    const sig = postSig(p, thumb, idx);
    let el = existing.get(key);
    if (!el || el._sig !== sig) {
      const novo = thumb ? (p.type === "text" ? textTile(p) : searchThumb(p)) : postCard(p);
      novo.dataset.key = key; novo._sig = sig;
      if (el) { preserveCardState(el, novo); el.replaceWith(novo); }
      el = novo;
    }
    if (gallery.children[i] !== el) gallery.insertBefore(el, gallery.children[i] || null);
  });
  [...gallery.children].forEach((el) => { if (!keep.has(el.dataset.key)) el.remove(); });
  if (flipOk) {
    const entering = [...gallery.children].filter((el) => !flipFirst.has(el.dataset.key));
    const leaving = [...flipFirst.keys()].filter((k) => !keep.has(k));
    if (entering.length + leaving.length <= 3) {
      [...gallery.children].slice(0, 10).forEach((el, i) => {
        if (!el.animate) return;
        el.classList.add("flip-live");
        let anim;
        if (!flipFirst.has(el.dataset.key)) {
          anim = el.animate(springKeyframes(24, 0.985, 0), { duration: 420, delay: Math.min(i * 40, 120), fill: "backwards" });
        } else {
          const dy = Math.max(-window.innerHeight * 0.9, Math.min(window.innerHeight * 0.9, flipFirst.get(el.dataset.key) - el.offsetTop));
          if (Math.abs(dy) <= 2) { el.classList.remove("flip-live"); return; }
          anim = el.animate(springKeyframes(dy, 1, 1), { duration: Math.min(560, Math.max(320, 320 + Math.abs(dy) * 0.25)), fill: "backwards" });
        }
        const done = () => el.classList.remove("flip-live");
        if (anim.finished) anim.finished.then(done).catch(done); else setTimeout(done, 600);
      });
    }
  }
  updateProfileBtn();
}
function searchThumb(p) {
  const b = document.createElement("button"); b.type = "button"; b.className = "search-thumb";
  const img = document.createElement("img"); img.loading = "lazy"; img.decoding = "async"; img.src = p.thumb || mediaSrc(p); img.alt = p.caption || "";
  b.appendChild(img);
  if (p._slides && p._slides.length > 1) { const bd = document.createElement("span"); bd.className = "thumb-badge"; bd.textContent = "▦ " + p._slides.length; b.appendChild(bd); }
  b.addEventListener("click", () => openLightbox(p.id));
  return b;
}
function textTile(p) {
  const b = document.createElement("button"); b.type = "button";
  b.className = "search-thumb text-tile";
  b.setAttribute("aria-expanded", "false");
  b.setAttribute("aria-label", "Expandir texto de " + (p.author || "Vitor e Lenara"));
  const body = document.createElement("span"); body.className = "text-tile-body";
  body.textContent = p.text || "";
  const badge = document.createElement("span"); badge.className = "thumb-badge";
  badge.textContent = String(p.id || "").startsWith("poesia-") ? "🌻" : "✍️";
  b.append(body, badge);
  b.addEventListener("click", () => {
    const open = b.classList.toggle("text-tile-open");
    b.setAttribute("aria-expanded", String(open));
    b.setAttribute("aria-label", (open ? "Recolher" : "Expandir") + " texto de " + (p.author || "Vitor e Lenara"));
  });
  return b;
}
function postCard(p) {
  const card = document.createElement("article"); card.className = "post-card";
  card.appendChild(postHead(p));
  if (p.type === "text") {
    const body = document.createElement("div"); body.className = "post-text"; body.textContent = p.text || "";
    card.appendChild(body);
  } else if (p._slides && p._slides.length > 1) {
    card.appendChild(carouselEl(p));
  } else {
    const media = document.createElement("div"); media.className = "post-media";
    const img = document.createElement("img"); img.loading = "lazy"; img.decoding = "async";
    img.src = mediaSrc(p); img.alt = p.caption || "Foto de Vitor e Lenara";
    const burst = document.createElement("span"); burst.className = "like-burst"; burst.textContent = "🌻";
    media.append(img, burst);
    let lastTap = 0, tapTimer = null;
    media.addEventListener("click", () => {
      const now = Date.now();
      if (now - lastTap < 320) {
        clearTimeout(tapTimer); lastTap = 0;
        burst.classList.remove("show"); void burst.offsetWidth; burst.classList.add("show");
        vibrate(18); toggleLike(p, true);
      } else {
        lastTap = now;
        tapTimer = setTimeout(() => openLightbox(p.id), 330);
      }
    });
    card.appendChild(media);
  }
  card.appendChild(postActions(p));
  if (p.type !== "text" && p.caption) {
    const cap = document.createElement("p"); cap.className = "post-caption";
    const b = document.createElement("strong"); b.textContent = (p.author || "") + " ";
    cap.append(b, document.createTextNode(p.caption)); card.appendChild(cap);
  }
  return card;
}
function renderStories() {
  const bar = $("storyBar"); bar.innerHTML = "";
  const seen = JSON.parse(localStorage.getItem("galeria-stories-vistos") || "[]");
  ["Vitor", "Lenara"].forEach((author) => {
    const mine = author === profile.role;
    const theirs = activeStories().filter((s) => s.author === author);
    const latest = theirs[theirs.length - 1];
    const b = document.createElement("button"); b.type = "button"; b.className = "story-bubble";
    const ring = document.createElement("span");
    ring.className = "story-ring" + (!latest || theirs.every((s) => seen.includes(s.id)) ? " seen" : "");
    if (latest) {
      const img = document.createElement("img"); img.src = latest.thumb || mediaSrc(latest); img.alt = "";
      ring.appendChild(img);
    } else if (profilePhoto(author)) {
      const img = document.createElement("img"); img.src = profilePhoto(author); img.alt = "";
      ring.appendChild(img);
      if (mine) { const plus = document.createElement("span"); plus.className = "story-add"; plus.textContent = "+"; ring.appendChild(plus); }
    } else {
      const inner = document.createElement("span"); inner.className = "story-plus";
      inner.textContent = mine ? "+" : (author === "Lenara" ? "L" : "V");
      ring.appendChild(inner);
    }
    const name = document.createElement("span"); name.className = "story-name";
    name.textContent = mine ? "Seu story" : author;
    b.append(ring, name);
    b.addEventListener("click", () => {
      if (theirs.length) openStory(0, theirs);
      else if (mine) openSheet("story");
      else openProfileOf(author);
    });
    bar.appendChild(b);
  });
}
function renderProfile() {
  const who = profileWho || profile.role || "Vitor";
  $("profileName").textContent = who;
  const av = $("profileAvatar");
  av.className = "avatar big";
  fillAvatar(av, who);
  $("editAvatarBtn").hidden = who !== profile.role;
  $("profileMessageBtn").hidden = who === profile.role;
  $("viewVitor").classList.toggle("active", who === "Vitor");
  $("viewLenara").classList.toggle("active", who === "Lenara");
  const mineAll = items.filter((i) => !i.deleted && i.author === who && !["chat","like","comment","story","profile"].includes(i.type));
  const mine = mineAll.filter((i) => !i.archived);
  $("countPosts").textContent = groupCarousel(mine).length;
  $("countTexts").textContent = mine.filter((i) => i.type === "text").length;
  $("countFavs").textContent = mine.filter((i) => i.favorite).length;
  $("countLikes").textContent = items.filter((i) => i.type === "like" && !i.deleted &&
    mine.some((p) => p.id === i.targetId)).length;
  document.querySelectorAll("[data-ptab]").forEach((b) => b.classList.toggle("active", b.dataset.ptab === profileTab));
  const box = $("profileContent"); box.innerHTML = "";
  let list = (profileTab === "archived" ? mineAll.filter((i) => i.archived) : mine)
    .slice().sort((a, b) => (!!b.pinned - !!a.pinned) || (b.createdAt || 0) - (a.createdAt || 0));
  if (profileTab === "texts") list = list.filter((i) => i.type === "text");
  if (profileTab === "favs") list = list.filter((i) => i.favorite);
  list = groupCarousel(list);
  renderIgProfile(who, mine);
  if (!list.length) {
    const e = document.createElement("p"); e.className = "profile-empty";
    e.textContent = "Nada aqui ainda 🌻"; box.appendChild(e); return;
  }
  if (profileTab === "texts") { list.forEach((p) => box.appendChild(postCard(p))); return; }
  const grid = document.createElement("div"); grid.className = "search-grid";
  list.forEach((p) => grid.appendChild(p.type === "text" ? textTile(p) : searchThumb(p)));
  box.appendChild(grid);
}
function updateProfileBtn() {
  $("profileBtn").textContent = profile.role ? "👤 " + profile.role : "Quem sou eu";
}
function updateChatBadge() {
  const unread = chatMessages().filter((m) => m.author !== profile.role &&
    !(m.readBy || []).includes(profile.role)).length;
  const badge = $("chatBadge");
  if (badge) { badge.hidden = !unread; badge.textContent = unread; }
}

/* ---------------- Publicar (foto / texto / story) ---------------- */
function openSheet(type) {
  if (type) setPublishType(type);
  $("sheetBackdrop").hidden = false;
  $("publishSheet").hidden = false;
  $("dateInput").value = todayLocal();
  $("textDateInput").value = todayLocal();
  $("publishAuthor").textContent = profile.role ? "Publicando como " + profile.role + " 🌻" : "";
  refreshPublishBtn();
  history.pushState({ sheet: true }, "");
}
function closeSheet(fromPop) {
  $("sheetBackdrop").hidden = true;
  $("publishSheet").hidden = true;
  pendingFiles = []; storyFile = null; pendingLocation = null; pendingCarouselId = "";
  const _ls = $("locationStatus"); if (_ls) _ls.textContent = "Opcional — só vocês dois veem.";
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
/* v56 câmera retrô estilo Dazz (camera-fx.js + camera.js, carregados antes
   deste arquivo): opção principal nos fluxos de foto, story e chat.
   A foto capturada entra pelo mesmo caminho de sempre ({files:[File]}),
   então carrossel, prévia, publicação e sync não mudam. Se a câmera do app
   não existir/falhar, avisa e abre o input nativo escondido (fallback). */
function openRetroCamera(onCapture, fallbackInputId) {
  let settled = false;
  const fallback = () => {
    if (settled) return;
    settled = true;
    snackbar("📸 Câmera retrô indisponível neste aparelho — abrindo a câmera normal.", 6000);
    const input = $(fallbackInputId);
    if (input) input.click();
  };
  if (!window.GaleriaCamera || typeof window.GaleriaCamera.open !== "function") {
    fallback(); // sem camera.js: fallback direto
    return;
  }
  try {
    window.GaleriaCamera.open({
      onCapture: (file) => { if (file && !settled) { settled = true; onCapture(file); } },
      onFallback: fallback,
    });
  } catch (e) { fallback(); }
}
async function onFilesChosen(input) {
  const files = Array.from(input.files || []).filter((f) => f.type.startsWith("image/"));
  input.value = ""; // permite escolher a mesma foto de novo
  if (!files.length) return;
  const room = Math.max(0, 10 - pendingFiles.length);
  const chosen = files.slice(0, room);
  if (files.length > chosen.length)
    snackbar("Carrossel vai até 10 fotos — " + (files.length - chosen.length) + " ficaram de fora.", 6000);
  pendingFiles = pendingFiles.concat(chosen);
  const row = $("previewRow");
  row.hidden = false;
  let ilegivel = 0;
  for (const f of chosen) {
    const img = document.createElement("img");
    img.alt = "Prévia";
    img.src = await fileToDataUrl(f, 240).catch(() => "");
    if (!img.src) { ilegivel++; img.alt = "Foto ilegível neste aparelho"; img.className = "preview-broken"; }
    row.appendChild(img);
  }
  refreshPublishBtn(); vibrate();
  if (ilegivel) snackbar("⚠️ " + ilegivel + " foto(s) não abriram neste aparelho (prévia em branco) — podem falhar ao publicar. HEIC/iCloud costuma ser o motivo.", 8000);
  else if (pendingFiles.length > 1) snackbar("▦ Carrossel com " + pendingFiles.length + " fotos — deslize para ver 🌻");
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
    id: uid(), type, caption: "", text: "", place: "", lat: null, lng: null, date: todayLocal(),
    author: profile.role || "Vitor",
    favorite: false, deleted: false, pendingSync: true, updatedAt: Date.now(),
    archived: false, hideLikes: false, commentsOff: false, pinned: false, pinnedAt: 0,
    carouselId: "", carouselIndex: 0, bio: "", spotifyUrl: "", spotifyTitle: "",
    dataUrl: "", thumb: "", mediaType: "", expiresAt: 0,
    createdAt: Date.now(),
  };
}
let publishing = false;
async function publish() {
  const type = publishType;
  if (publishing) return;
  if (!profile.role) { openProfile(true); return; }
  const author = profile.role;
  let saved = 0;
  const falhas = [];
  publishing = true;
  $("publishBtn").disabled = true;
  $("publishBtn").textContent = "Publicando…";
  try {
    if (type === "photo") {
      const caption = $("captionInput").value.trim();
      const place = $("placeInput").value.trim();
      const geo = pendingLocation;
      const date = $("dateInput").value || todayLocal();
      const files = pendingFiles.slice().slice(0, 10);
      if (!files.length) return;
      /* Mesmo carrossel no retry: as que faltaram entram no grupo certo. */
      if (files.length > 1 && !pendingCarouselId) pendingCarouselId = uid();
      const carouselId = files.length > 1 || pendingCarouselId ? pendingCarouselId : "";
      const startIndex = items.filter((i) => carouselId && i.carouselId === carouselId).length;
      for (let idx = 0; idx < files.length; idx++) {
        const f = files[idx];
        try {
          const { dataUrl, thumb } = await photoToDataUrls(f);
          const item = { ...baseItem("photo"), dataUrl, thumb, caption, place, date, author, mediaType: "image",
            carouselId, carouselIndex: startIndex + idx,
            lat: geo ? geo.lat : null, lng: geo ? geo.lng : null };
          await idbPut(item); items.push(item); saved++;
        } catch (e) {
          console.error("publicar foto", idx + 1, e);
          falhas.push({ file: f, idx, e });
        }
      }
      if (falhas.length) {
        /* Folha continua aberta só com as que falharam: legenda, lugar
           e arquivos preservados para tocar em Publicar de novo. */
        pendingFiles = falhas.map((x) => x.file);
        const row = $("previewRow");
        row.innerHTML = ""; row.hidden = false;
        for (const f of pendingFiles) {
          const img = document.createElement("img");
          img.alt = "Foto que faltou";
          img.src = await fileToDataUrl(f, 240).catch(() => "");
          if (!img.src) img.className = "preview-broken";
          row.appendChild(img);
        }
      }
    } else if (type === "text") {
      const text = $("textInput").value.trim();
      if (!text) return;
      const geo = pendingLocation;
      const item = { ...baseItem("text"), text,
        place: $("textPlaceInput").value.trim(),
        lat: geo ? geo.lat : null, lng: geo ? geo.lng : null,
        date: $("textDateInput").value || todayLocal(), author };
      try { await idbPut(item); items.push(item); saved++; }
      catch (e) { falhas.push({ idx: 0, e }); }
    } else {
      const f = storyFile;
      if (!f) return;
      const caption = $("storyCaptionInput").value.trim();
      const item = { ...baseItem("story"), caption, author,
        expiresAt: Date.now() + 24 * 60 * 60 * 1000 };
      try {
        if (f.type.startsWith("video/")) {
          item.mediaType = "video"; item.blob = f; item.mime = f.type;
        } else {
          item.mediaType = "image";
          const urls = await photoToDataUrls(f);
          item.dataUrl = urls.dataUrl; item.thumb = urls.thumb;
        }
        await idbPut(item); items.push(item); saved++;
      } catch (e) { falhas.push({ file: f, idx: 0, e }); }
    }
  } finally {
    publishing = false;
    refreshPublishBtn();
  }
  render(); vibrate(25);
  if (saved && !falhas.length) closeSheet();
  if (window.GaleriaSync) GaleriaSync.flush();
  if (falhas.length) {
    const total = saved + falhas.length;
    snackbar((saved ? "Guardei " + saved + " de " + total + " 🌻 " : "") +
      mensagemErroPublicar(falhas[0].e, falhas[0].idx, total, falhas[0].file) +
      (type === "photo" ? " As que faltaram ficaram aqui — toque em Publicar para tentar de novo." : ""), 10000);
  } else if (saved) {
    snackbar(navigator.onLine === false
      ? "Guardado neste aparelho 🌻 Sem internet agora — envia sozinho ao reconectar."
      : (window.GaleriaSync && GaleriaSync.configured ? "Publicado 🌻 sincronizando…" : "Guardado neste aparelho 🌻"));
  }
  if (saved) notifyPartnerEmail(type);
}
async function touchItem(item) {
  item.updatedAt = Date.now(); item.pendingSync = true;
  await idbPut(item); render();
  if (window.GaleriaSync) GaleriaSync.flush();
}
async function deleteItem(item, msg) {
  if (!confirm(msg)) return;
  if (window.GaleriaSync && GaleriaSync.configured) {
    item.deleted = true; item.updatedAt = Date.now(); item.pendingSync = true;
    await idbPut(item); GaleriaSync.flush();
  } else {
    items = items.filter((x) => x.id !== item.id);
    await idbDelete(item.id);
  }
  render(); renderChat();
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
  if (hasGeo(p) || p.place) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "place-link";
    b.textContent = "📍 " + (p.place || "Ver no mapa");
    b.setAttribute("aria-label", "Ver mapa de " + (p.place || "este lugar"));
    b.addEventListener("click", () => openMapView(p));
    small.appendChild(b);
    small.appendChild(document.createTextNode(" · "));
  }
  small.appendChild(document.createTextNode(
    [fmtDate(p.date), p.author ? "por " + p.author : ""].filter(Boolean).join(" · ")));
  cap.appendChild(small);
  $("lbFav").textContent = p.favorite ? "⭐ Favoritada" : "⭐ Favoritar";
  $("lbPrev").style.visibility = lightboxIndex > 0 ? "visible" : "hidden";
  $("lbNext").style.visibility = lightboxIndex < lightboxList.length - 1 ? "visible" : "hidden";
}
function currentPhoto() { return lightboxList[lightboxIndex]; }

/* ---------------- Story tela cheia ---------------- */
let storyList = [], storyIndex = 0, storyTimer = null, storyRaf = null;
function openStory(idx, list) {
  storyList = list && list.length ? list : activeStories();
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

/* ---------------- Perfil deste aparelho (sem senha) ---------------- */
function openProfile(firstTime) {
  $("sheetBackdrop").hidden = false;
  $("profileSheet").hidden = false;
  $("profileTitle").textContent = firstTime || !profile.role
    ? "Quem está usando este aparelho? 🌻" : "Perfil deste aparelho 🌻";
  $("profileCurrent").textContent = profile.role
    ? "Agora este aparelho publica como " + profile.role + "."
    : "Escolha uma vez: as fotos, textos e stories saem com esse nome.";
  $("profileVitor").classList.toggle("selected", profile.role === "Vitor");
  $("profileLenara").classList.toggle("selected", profile.role === "Lenara");
  $("cancelProfileBtn").hidden = !profile.role; // primeira abertura: escolher primeiro
  $("copyInfo").textContent = copySummary();
  history.pushState({ profile: true }, "");
}
function closeProfile(fromPop) {
  if (!profile.role) return; // sem perfil, não fecha
  $("sheetBackdrop").hidden = true;
  $("profileSheet").hidden = true;
  if (!fromPop && history.state && history.state.profile) history.back();
}
async function chooseProfile(role) {
  if (profile.role && profile.role !== role &&
      !confirm("Trocar o perfil deste aparelho para " + role + "? As próximas publicações saem como " + role + ".")) return;
  const first = !profile.role;
  profile.role = role;
  await saveProfile();
  vibrate(20);
  closeProfile();
  render();
  snackbar(first ? "Pronto, " + role + " 🌻" : "Perfil trocado para " + role + " 🌻");
}

/* ---------------- Exportar / importar cópia ---------------- */
function exportableItems() {
  return items.filter((i) => !i.deleted && !isStory(i) && !["chat","like","comment","profile"].includes(i.type));
}
function copySummary() {
  const list = exportableItems();
  const fotos = list.filter((i) => i.type !== "text").length;
  const textos = list.filter((i) => i.type === "text").length;
  return "Neste aparelho: " + fotos + (fotos === 1 ? " foto" : " fotos") + " e " +
    textos + (textos === 1 ? " texto" : " textos") + " para exportar. Stories não vão na cópia (duram 24h).";
}
function fmtSize(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1).replace(".", ",") + " MB";
}
async function exportCopy() {
  const list = exportableItems().map((i) => ({
    id: i.id, type: i.type || "photo", caption: i.caption || "", text: i.text || "",
    place: i.place || "", lat: (typeof i.lat === "number" ? i.lat : null),
    lng: (typeof i.lng === "number" ? i.lng : null),
    date: i.date || "", author: i.author || "",
    favorite: !!i.favorite, mediaType: i.mediaType || "image",
    dataUrl: i.dataUrl || i.thumb || "", thumb: i.thumb || "",
    createdAt: i.createdAt || 0,
  }));
  if (!list.length) { snackbar("Nada para exportar ainda. Publique uma foto ou texto primeiro 🌻"); return; }
  const payload = {
    app: "galeria-lenara", version: 3, exportedAt: new Date().toISOString(),
    exportedBy: profile.role || "", items: list,
  };
  const json = JSON.stringify(payload);
  const size = new Blob([json]).size;
  if (!confirm("Exportar cópia com " + list.length + (list.length === 1 ? " item" : " itens") +
      " (" + fmtSize(size) + ")?\n\nMande o arquivo para o outro celular e importe lá.")) return;
  const name = "galeria-lenara-" + todayLocal() + ".json";
  const file = new File([json], name, { type: "application/json" });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ title: "Cópia da galeria 🌻", files: [file] });
      snackbar("Cópia pronta para enviar 🌻 (" + fmtSize(size) + ")");
      return;
    }
  } catch (e) { if (e && e.name === "AbortError") return; }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  snackbar("Cópia exportada 🌻 (" + fmtSize(size) + ") — mande o arquivo para o outro celular.");
}
async function importCopy(input) {
  const f = (input.files || [])[0];
  input.value = "";
  if (!f) return;
  let payload;
  try { payload = JSON.parse(await f.text()); }
  catch (e) { snackbar("Esse arquivo não é uma cópia da galeria."); return; }
  const incoming = Array.isArray(payload && payload.items) ? payload.items : null;
  if (!incoming) { snackbar("Esse arquivo não é uma cópia da galeria."); return; }
  const known = new Set(items.map((i) => i.id));
  const novos = incoming.filter((i) => i && i.id && !known.has(i.id) && i.type !== "story");
  const repetidos = incoming.length - novos.length;
  if (!novos.length) {
    snackbar("Nada novo: essa cópia já está neste aparelho 🌻");
    return;
  }
  if (!confirm("Importar " + novos.length + (novos.length === 1 ? " item novo" : " itens novos") +
      (payload.exportedBy ? " de " + payload.exportedBy : "") +
      "?\n\nJunta com o que já tem aqui, sem apagar nada" +
      (repetidos ? " e sem duplicar " + repetidos + " repetido(s)" : "") + ".")) return;
  let added = 0;
  for (const r of novos) {
    const item = {
      id: String(r.id), type: r.type === "text" ? "text" : "photo",
      caption: String(r.caption || ""), text: String(r.text || ""),
      place: String(r.place || ""),
      lat: (typeof r.lat === "number" ? r.lat : null),
      lng: (typeof r.lng === "number" ? r.lng : null),
      date: String(r.date || ""),
      author: String(r.author || ""), favorite: !!r.favorite, deleted: false,
      dataUrl: typeof r.dataUrl === "string" ? r.dataUrl : "",
      thumb: typeof r.thumb === "string" ? r.thumb : "",
      mediaType: "image", expiresAt: 0, createdAt: r.createdAt || Date.now(),
      pendingSync: true, updatedAt: Date.now(),
    };
    items.push(item);
    await idbPut(item);
    added++;
  }
  render(); vibrate(25);
  $("copyInfo").textContent = copySummary();
  snackbar(added + (added === 1 ? " item importado" : " itens importados") + " 🌻");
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

/* ---------------- Chat do casal + sincronização ---------------- */
function chatMessages() {
  return items.filter((i) => i.type === "chat" && !i.deleted)
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}
let replyingTo = null;
function replyAuthorLabel(a) {
  return a === profile.role ? "Você" : (a === "Vitor" || a === "Lenara" ? a : "Mensagem");
}
function chatQuoteText(m) {
  if (m.kind === "audio") return "🎤 Áudio";
  if (m.mediaType === "image") return m.text || "📷 Foto";
  if (m.mediaType === "file") return "📎 " + (m.fileName || "Arquivo");
  return m.text || "Mensagem";
}
function startReply(m) {
  const t = chatQuoteText(m);
  replyingTo = { id: m.id, author: m.author, text: t.length > 280 ? t.slice(0, 280) + "…" : t };
  renderReplyPreview(); vibrate(10);
  $("chatInput").focus();
}
function cancelReply() { replyingTo = null; renderReplyPreview(); }
function renderReplyPreview() {
  const p = $("chatReplyPreview"); if (!p) return;
  p.hidden = !replyingTo;
  if (!replyingTo) return;
  $("chatReplyAuthor").textContent = "↩ " + replyAuthorLabel(replyingTo.author);
  $("chatReplyText").textContent = replyingTo.text || "Mensagem";
}
function scrollToChatMessage(id) {
  const el = [...$("chatMessages").querySelectorAll(".chat-msg")].find((e) => e.dataset.id === id);
  if (!el) { snackbar("Mensagem original não está mais aqui 🌻"); return; }
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.add("flash");
  setTimeout(() => el.classList.remove("flash"), 1400);
}
/* Player de voz único fora do DOM: renderChat reconstrói as bolhas a cada
   sync e um <audio> dentro da bolha morreria no meio da reprodução. */
const voice = new Audio(); voice.preload = "none";
let voiceId = null, voiceDurMs = 0;
function fmtClock(ms) {
  const s = Math.max(0, Math.round((ms || 0) / 1000));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
function paintVoice() {
  document.querySelectorAll("[data-voice-id]").forEach((row) => {
    const on = row.dataset.voiceId === voiceId;
    const btn = row.querySelector(".chat-voice-btn");
    const bar = row.querySelector(".chat-voice-bar i");
    const time = row.querySelector(".chat-voice-time");
    const dur = Number(row.dataset.durationMs || 0);
    if (btn) btn.textContent = on && !voice.paused ? "⏸" : "▶";
    const cur = on ? voice.currentTime * 1000 : 0;
    if (bar) bar.style.width = (dur ? Math.min(100, cur / dur * 100) : 0) + "%";
    if (time) time.textContent = fmtClock(cur) + " / " + fmtClock(dur);
  });
}
voice.addEventListener("timeupdate", paintVoice);
voice.addEventListener("play", paintVoice);
voice.addEventListener("pause", paintVoice);
voice.addEventListener("ended", () => { voiceId = null; paintVoice(); });
function toggleVoice(m) {
  if (voiceId === m.id && !voice.paused) { voice.pause(); return; }
  if (voiceId !== m.id) { voice.src = m.dataUrl || ""; voiceId = m.id; voiceDurMs = m.durationMs || 0; }
  const amb = $("ambAudio"); if (amb && !amb.paused) amb.pause();
  voice.play().catch(() => snackbar("Não consegui tocar este áudio neste aparelho."));
  paintVoice();
}
function openChatPhoto(m) {
  $("chatPhotoImg").src = m.dataUrl || m.thumb || "";
  $("chatPhotoCaption").textContent = m.text || "";
  $("chatPhotoViewer").hidden = false;
}
async function downloadChatFile(m) {
  const name = String(m.fileName || "arquivo").replace(/[\\/?%*:|"<>]/g, "_").slice(0, 120) || "arquivo";
  try {
    const blob = await (await fetch(m.dataUrl)).blob();
    const file = new File([blob], name, { type: "application/octet-stream" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ title: name, files: [file] }); return;
    }
    const url = URL.createObjectURL(new Blob([blob], { type: "application/octet-stream" }));
    const a = document.createElement("a"); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch (e) { if (!e || e.name !== "AbortError") snackbar("Não consegui baixar o arquivo."); }
}
function renderChat() {
  if (!authorized) return;
  const other = profile.role === "Lenara" ? "Vitor" : "Lenara";
  $("chatName").textContent = other;
  const av = $("chatAvatar"); av.className = "avatar clickable";
  fillAvatar(av, other);
  av.onclick = () => openProfileOf(other);
  $("chatName").classList.add("clickable-name");
  $("chatName").onclick = () => openProfileOf(other);
  const box = $("chatMessages"); if (!box) return;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
  const list = chatMessages();
  const ids = new Set(list.map((x) => x.id));
  box.innerHTML = "";
  if (!list.length) {
    const empty = document.createElement("p");
    empty.className = "chat-empty";
    empty.textContent = "Nenhuma mensagem ainda. Manda a primeira 🌻";
    box.appendChild(empty); return;
  }
  if (window.GaleriaSync && GaleriaSync.chatHasMore && GaleriaSync.chatHasMore()) {
    const older = document.createElement("button");
    older.type = "button"; older.className = "chat-older"; older.textContent = "Ver mensagens anteriores";
    older.onclick = async () => {
      const h = box.scrollHeight, y = box.scrollTop; older.disabled = true;
      await GaleriaSync.loadOlderChat();
      requestAnimationFrame(() => { box.scrollTop = y + Math.max(0, box.scrollHeight - h); });
    };
    box.appendChild(older);
  }
  let lastDay = "";
  for (const m of list) {
    const d = new Date(m.createdAt || Date.now());
    const day = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "long" });
    if (day !== lastDay) {
      lastDay = day;
      const sep = document.createElement("div"); sep.className = "chat-day"; sep.textContent = day;
      box.appendChild(sep);
    }
    const mine = m.author === profile.role;
    const el = document.createElement("div");
    el.className = "chat-msg" + (mine ? " mine" : "");
    el.dataset.id = m.id;
    if (m.replyTo || m.replyText) {
      const q = document.createElement("button");
      q.type = "button"; q.className = "chat-quote";
      const qa = document.createElement("strong"); qa.textContent = replyAuthorLabel(m.replyAuthor);
      const qt = document.createElement("span"); qt.textContent = m.replyText || "Mensagem";
      q.append(qa, qt);
      if (ids.has(m.replyTo)) q.onclick = () => scrollToChatMessage(m.replyTo);
      else q.classList.add("gone");
      el.appendChild(q);
    }
    if (m.kind === "audio" && m.dataUrl) {
      const row = document.createElement("div");
      row.className = "chat-voice"; row.dataset.voiceId = m.id;
      row.dataset.durationMs = m.durationMs || 0;
      const canPlay = document.createElement("audio").canPlayType((m.mime || "").split(";")[0]) !== "";
      if (canPlay) {
        const btn = document.createElement("button");
        btn.type = "button"; btn.className = "chat-voice-btn"; btn.textContent = "▶";
        btn.setAttribute("aria-label", "Ouvir áudio");
        btn.onclick = () => toggleVoice(m);
        const bar = document.createElement("button");
        bar.type = "button"; bar.className = "chat-voice-bar";
        bar.setAttribute("aria-label", "Progresso do áudio");
        bar.innerHTML = "<i></i>";
        bar.onclick = (e) => {
          if (voiceId !== m.id) { toggleVoice(m); return; }
          const r = bar.getBoundingClientRect();
          const ratio = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
          try { voice.currentTime = ratio * (m.durationMs || 0) / 1000; } catch (err) {}
        };
        const time = document.createElement("span"); time.className = "chat-voice-time";
        time.textContent = "0:00 / " + fmtClock(m.durationMs);
        row.append(btn, bar, time);
      } else {
        const warn = document.createElement("span");
        warn.textContent = "⚠️ Este aparelho não toca este formato de áudio.";
        const dl = document.createElement("a");
        dl.href = m.dataUrl; dl.download = "audio-" + m.id + ".webm"; dl.textContent = " Baixar";
        row.append(warn, dl);
      }
      el.appendChild(row);
    } else if (m.mediaType === "image" && (m.dataUrl || m.thumb)) {
      el.classList.add("has-photo");
      const pb = document.createElement("button");
      pb.type = "button"; pb.className = "chat-photo-btn";
      pb.setAttribute("aria-label", "Ampliar foto");
      const img = document.createElement("img");
      img.src = m.thumb || m.dataUrl; img.alt = m.text || "Foto enviada no chat"; img.loading = "lazy"; img.decoding = "async";
      pb.appendChild(img); pb.onclick = () => openChatPhoto(m);
      el.appendChild(pb);
      if (m.text) el.appendChild(document.createTextNode(m.text));
    } else if (m.mediaType === "file" && m.dataUrl) {
      const card = document.createElement("button");
      card.type = "button"; card.className = "chat-file";
      const ext = (String(m.fileName || "").split(".").pop() || "arq").slice(0, 5).toUpperCase();
      const badge = document.createElement("span"); badge.className = "chat-file-ext"; badge.textContent = ext;
      const info = document.createElement("span"); info.className = "chat-file-info";
      const nm = document.createElement("strong"); nm.textContent = m.fileName || "Arquivo"; nm.title = nm.textContent;
      const sz = document.createElement("small"); sz.textContent = fmtSize(m.fileSize || 0) + " · toque para baixar ⬇";
      info.append(nm, sz); card.append(badge, info);
      card.onclick = () => downloadChatFile(m);
      el.appendChild(card);
      if (m.text) el.appendChild(document.createTextNode(m.text));
    } else {
      el.appendChild(document.createTextNode(m.text || ""));
    }
    const meta = document.createElement("small");
    const seen = (m.readBy || []).some((r) => r !== profile.role);
    meta.textContent = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0") +
      (mine ? (m.pendingSync ? " ◷" : seen ? " ✓✓" : " ✓") : "");
    if (mine && seen) meta.className = "seen";
    el.appendChild(meta);
    const rb = document.createElement("button");
    rb.type = "button"; rb.className = "chat-reply-btn"; rb.textContent = "↩";
    rb.setAttribute("aria-label", "Responder a " + replyAuthorLabel(m.author));
    rb.onclick = () => startReply(m);
    el.appendChild(rb);
    box.appendChild(el);
  }
  paintVoice();
  if (nearBottom || (list.length && list[list.length - 1].author === profile.role))
    box.scrollTop = box.scrollHeight;
}
async function markChatSeen() {
  let changed = false;
  for (const m of chatMessages()) {
    if (m.author !== profile.role && !(m.readBy || []).includes(profile.role)) {
      m.readBy = [...(m.readBy || []), profile.role];
      m.seenAt = Date.now(); m.updatedAt = Date.now(); m.pendingSync = true;
      await idbPut(m); changed = true;
    }
  }
  if (changed && window.GaleriaSync) GaleriaSync.flush();
  updateChatBadge();
}
function replyFields() {
  const reply = replyingTo ? { replyTo: replyingTo.id, replyText: replyingTo.text, replyAuthor: replyingTo.author } : {};
  cancelReply();
  return reply;
}
async function pushChatItem(item) {
  items.push(item); await idbPut(item);
  renderChat(); vibrate(10);
  if (window.GaleriaSync) GaleriaSync.flush();
  notifyPartnerEmail("chat");
}
async function sendChat(text) {
  if (!profile.role) { openProfile(true); return; }
  const item = { ...baseItem("chat"), text, author: profile.role, ...replyFields() };
  await pushChatItem(item);
}
/* ---- Anexos do chat: foto (galeria/câmera) e arquivo, limites do Firestore ---- */
const MAX_CHAT_FILE = 650 * 1024;
const CHAT_FILE_EXTS = ["pdf","txt","md","csv","doc","docx","xls","xlsx","ppt","pptx","zip","mp3","m4a","ogg"];
async function sendChatPhotos(files) {
  if (!profile.role) { openProfile(true); return; }
  const list = [...files].slice(0, 10);
  if (files.length > 10) snackbar("Enviei as 10 primeiras fotos 🌻");
  let legenda = $("chatInput").value.trim(); $("chatInput").value = "";
  const reply = replyFields();
  for (const f of list) {
    if (f.size > 25 * 1024 * 1024) { snackbar("Foto muito grande (máx. 25 MB). Tente outra 🌻"); continue; }
    try {
      const dataUrl = await fileToDataUrl(f, 1280);
      const thumb = await fileToDataUrl(f, 360);
      const item = { ...baseItem("chat"), text: legenda, author: profile.role,
        mediaType: "image", mime: "image/jpeg", dataUrl, thumb, ...reply };
      legenda = "";
      await pushChatItem(item);
    } catch (e) { snackbar("Não consegui ler essa foto neste aparelho. Tente tirar pela câmera ou escolha outra."); }
  }
}
async function sendChatFile(f) {
  if (!profile.role) { openProfile(true); return; }
  if (!f || !f.size) { snackbar("Esse arquivo está vazio."); return; }
  if ((f.type || "").startsWith("image/")) { await sendChatPhotos([f]); return; }
  if ((f.type || "").startsWith("video/")) { snackbar("Vídeo ainda não sincroniza no chat. Envie uma foto ou um arquivo de até 650 KB."); return; }
  const ext = String(f.name || "").split(".").pop().toLowerCase();
  if (!CHAT_FILE_EXTS.includes(ext)) {
    snackbar("Esse tipo de arquivo não vai pelo chat. Aceito PDF, Word, Excel, PowerPoint, TXT, CSV, ZIP e áudio (MP3/M4A).");
    return;
  }
  if (f.size > MAX_CHAT_FILE) {
    snackbar("Arquivo muito grande para o chat (máx. 650 KB, limite da sincronização). Comprima ou envie uma foto 🌻");
    return;
  }
  const dataUrl = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result); r.onerror = reject;
    r.readAsDataURL(f);
  }).catch(() => "");
  if (!dataUrl) { snackbar("Não consegui ler esse arquivo."); return; }
  const legenda = $("chatInput").value.trim(); $("chatInput").value = "";
  const item = { ...baseItem("chat"), text: legenda, author: profile.role,
    mediaType: "file", mime: f.type || "application/octet-stream",
    fileName: String(f.name || "arquivo").slice(0, 120), fileSize: f.size,
    dataUrl, thumb: "", ...replyFields() };
  await pushChatItem(item);
}
/* ---- Áudio do chat: gravar (máx. 60s), prévia, enviar, ouvir ---- */
let rec = null, recStream = null, recChunks = [], recBytes = 0, recStart = 0, recTimer = null, recPreview = null;
const MAX_AUDIO_MS = 60000, MAX_AUDIO_BYTES = 480 * 1024;
function recBar(show) {
  $("chatRecordBar").hidden = !show;
  $("chatForm").hidden = !!show;
  if (show) $("chatAttachMenu").hidden = true;
}
function recCleanup() {
  clearInterval(recTimer); recTimer = null;
  if (recStream) recStream.getTracks().forEach((t) => t.stop());
  recStream = null; rec = null;
}
function recCancel() {
  if (rec && rec.state !== "inactive") { rec.onstop = null; try { rec.stop(); } catch (e) {} }
  recCleanup(); recPreview = null; recBar(false);
}
async function startRecording() {
  if (!profile.role) { openProfile(true); return; }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
    snackbar("Este navegador não libera o microfone aqui. Abra no Chrome/Safari."); return;
  }
  if (isInAppBrowser()) { snackbar("Abra esta página no Chrome/Safari para gravar áudio."); return; }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    const map = {
      NotAllowedError: "Microfone bloqueado. Libere nas configurações do navegador para este site e toque de novo.",
      NotFoundError: "Nenhum microfone encontrado neste aparelho.",
      OverconstrainedError: "Nenhum microfone encontrado neste aparelho.",
      NotReadableError: "O microfone está em uso por outro app. Feche e tente de novo.",
      AbortError: "O microfone está em uso por outro app. Feche e tente de novo.",
      SecurityError: "Este navegador não libera o microfone aqui. Abra no Chrome/Safari.",
    };
    snackbar(map[e && e.name] || "Não consegui acessar o microfone.");
    return;
  }
  const amb = $("ambAudio"); if (amb && !amb.paused) amb.pause();
  if (!voice.paused) voice.pause();
  const mimes = ["audio/mp4;codecs=mp4a.40.2","audio/mp4","audio/aac","audio/webm;codecs=opus","audio/webm","audio/ogg;codecs=opus",""];
  const mime = mimes.find((m) => !m || (window.MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m))) || "";
  try { rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : { audioBitsPerSecond: 32000 }); }
  catch (e) { try { rec = new MediaRecorder(stream); } catch (e2) { stream.getTracks().forEach((t) => t.stop()); snackbar("Gravação não suportada neste aparelho."); return; } }
  recStream = stream; recChunks = []; recBytes = 0; recPreview = null;
  rec.ondataavailable = (e) => {
    if (!e.data || !e.data.size) return;
    recChunks.push(e.data); recBytes += e.data.size;
    if (recBytes >= MAX_AUDIO_BYTES && rec.state === "recording") stopRecording();
  };
  rec.onerror = () => { if (Date.now() - recStart >= 800) stopRecording(); else { recCancel(); snackbar("A gravação foi interrompida."); } };
  rec.onstop = finishRecording;
  recStart = Date.now();
  rec.start(250);
  $("chatRecPlay").hidden = true; $("chatRecSend").hidden = true; $("chatRecStop").hidden = false;
  $("chatRecDot").hidden = false;
  recBar(true); vibrate(15);
  const tick = () => {
    const ms = Date.now() - recStart;
    $("chatRecTime").textContent = fmtClock(ms) + " / 1:00";
    if (ms >= MAX_AUDIO_MS && rec && rec.state === "recording") stopRecording();
  };
  tick(); recTimer = setInterval(tick, 200);
}
function stopRecording() {
  if (rec && rec.state === "recording") { try { rec.stop(); } catch (e) { finishRecording(); } }
}
async function finishRecording() {
  const durationMs = Date.now() - recStart;
  const mime = (rec && rec.mimeType) || (recChunks[0] && recChunks[0].type) || "audio/mp4";
  const blob = new Blob(recChunks, { type: mime });
  recCleanup();
  if (durationMs < 800 || !blob.size) { recPreview = null; recBar(false); snackbar("Áudio muito curto, descartado."); return; }
  if (blob.size > 512 * 1024) { recPreview = null; recBar(false); snackbar("Áudio muito grande para sincronizar. Grave mais curto 🌻"); return; }
  const raw = await new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || "")); r.onerror = () => resolve("");
    r.readAsDataURL(blob);
  });
  const payload = raw.split(",")[1] || "";
  if (!payload) { recBar(false); snackbar("Não consegui preparar o áudio."); return; }
  recPreview = { dataUrl: "data:" + mime.split(";")[0] + ";base64," + payload, mime, durationMs };
  $("chatRecDot").hidden = true; $("chatRecStop").hidden = true;
  $("chatRecPlay").hidden = false; $("chatRecSend").hidden = false;
  $("chatRecTime").textContent = "Prévia · " + fmtClock(durationMs);
}
async function sendChatAudio() {
  if (!recPreview) return;
  const p = recPreview; recPreview = null; recBar(false);
  const item = { ...baseItem("chat"), kind: "audio", mediaType: "audio", text: "",
    author: profile.role, dataUrl: p.dataUrl, mime: p.mime, durationMs: p.durationMs,
    ...replyFields() };
  await pushChatItem(item);
}
function openChat() {
  $("chatPanel").hidden = false; renderChat(); markChatSeen();
  history.pushState({ chat: true }, "");
  setTimeout(() => $("chatInput").focus(), 60);
}
function closeChat(fromPop) {
  cancelReply(); recCancel();
  if (!voice.paused) voice.pause();
  $("chatAttachMenu").hidden = true;
  $("chatPanel").hidden = true;
  if (!fromPop && history.state && history.state.chat) history.back();
}
function isInAppBrowser() {
  return /WhatsApp|Instagram|FBAN|FBAV|FB_IAB|FBIOS|Messenger|Line\/|MicroMessenger/i
    .test(navigator.userAgent || "");
}
function onAuth(email, ok) {
  authorized = !!ok;
  email = String(email || "").trim().toLowerCase();
  document.body.classList.toggle("locked", !authorized);
  const se = $("settingsEmail");
  if (se) se.textContent = email ? "Conectado como " + email : "Nenhuma conta conectada.";
  const gateMsg = $("gateMsg");
  if (authorized) {
    profile.role = String(email || "").trim().toLowerCase() === "santoslenara71@gmail.com" ? "Lenara" : "Vitor";
    saveProfile();
    if (gateMsg) gateMsg.textContent = "Bem-vindo(a), " + profile.role + " 🌻";
    render(); renderChat();
    setTimeout(() => backupAutomatico(email), 8000); // espera o sync assentar
  } else {
    /* Limpa só o perfil errado; fotos/textos locais NÃO são apagados. */
    if (profile.role) { profile.role = null; saveProfile(); }
    try { localStorage.removeItem("galeria-perfil"); } catch (e) {}
    const pc = $("profileCurrent");
    if (pc) pc.textContent = email
      ? "Conta atual: " + email + " (não autorizada). Toque em Trocar de conta."
      : "Nenhuma conta autorizada neste aparelho.";
    if (gateMsg) gateMsg.textContent = email
      ? "⛔ Você entrou com " + email + ", que não está autorizado. Toque em “Trocar de conta / Entrar com outro e-mail”."
      : "Entre com o Google usando o e-mail autorizado de vocês.";
  }
}
function syncStatus(text, seal) {
  const gateMsg = $("gateMsg");
  if (gateMsg && !authorized) gateMsg.textContent = text;
  const info = $("syncInfo"); if (info) info.textContent = text;
  const s = $("syncSeal"); if (s && seal) { s.textContent = seal; s.title = text; }
  const note = $("syncNote");
  if (note && window.GaleriaSync && GaleriaSync.configured)
    note.textContent = "☁️ " + text;
  const cs = $("chatStatus");
  if (cs) cs.textContent = window.GaleriaSync && GaleriaSync.configured
    ? "sincronizado entre vocês" : "aguardando configuração";
}
async function applyRemoteCore(remote) {
  if (!remote || !remote.id) return;
  const local = items.find((i) => i.id === remote.id);
  if (local && (local.updatedAt || 0) > (remote.updatedAt || 0)) return;
  const merged = { ...(local || {}), ...remote, pendingSync: false };
  if (local && local.dataUrl && !merged.dataUrl) merged.dataUrl = local.dataUrl;
  if (local && local.blob && !merged.blob) merged.blob = local.blob;
  if (merged.type === "chat" && merged.dataUrl) merged.mediaSynced = true;
  if (local) Object.assign(local, merged); else items.push(merged);
  await idbPut(merged);
}
async function applyRemote(remote) { await applyRemoteCore(remote); render(); renderChat(); }
async function applyRemoteBatch(list) {
  for (const remote of list || []) await applyRemoteCore(remote);
  render(); renderChat();
}


/* ---------------- Notificações in-app (v22) ----------------
   Derivadas do que já sincroniza: atividade da outra pessoa.
   Lidas = marca local de tempo; abrir o sino marca tudo como lido. */
const NOTIF_TYPES = {
  photo: ["📷", "publicou uma foto"],
  text: ["✍️", "publicou um texto"],
  story: ["⭕", "postou um story"],
  chat: ["💬", "mandou uma mensagem no chat"],
  like: ["🌻", "curtiu uma publicação"],
  comment: ["💬", "comentou numa publicação"],
};
function notifications() {
  if (!profile.role) return [];
  return items
    .filter((i) => !i.deleted && i.author && i.author !== profile.role &&
      NOTIF_TYPES[i.type] && (i.type !== "story" || storyAlive(i)))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 60);
}
function notifSeenAt() {
  try { return Number(localStorage.getItem("galeria-notif-vistas") || 0); } catch (e) { return 0; }
}
function galeriaPrefs() { try { return { bell: true, email: true, dark: false, ...JSON.parse(localStorage.getItem("galeria-prefs") || "{}") }; } catch (e) { return { bell: true, email: true, dark: false }; } }
function applyDarkMode(on) {
  if (on) document.documentElement.dataset.theme = "dark";
  else delete document.documentElement.dataset.theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = on ? "#050b1d" : "#14264c";
  const t = document.getElementById("prefDark"); if (t) t.checked = !!on;
  const v = document.getElementById("cfgDarkValue"); if (v) v.textContent = on ? "Ligado" : "Desligado";
}
function updateNotifBadge() {
  const badge = $("notifBadge"); if (!badge) return;
  if (!galeriaPrefs().bell) { badge.hidden = true; return; }
  const seen = notifSeenAt();
  const n = notifications().filter((i) => (i.createdAt || 0) > seen).length;
  badge.hidden = !n; badge.textContent = n > 9 ? "9+" : n;
}
function renderNotif() {
  const box = $("notifList"); if (!box) return;
  box.innerHTML = "";
  const list = notifications(), seen = notifSeenAt();
  if (!list.length) {
    const e = document.createElement("p"); e.className = "chat-empty";
    e.textContent = "Nenhuma notificação ainda 🌻"; box.appendChild(e); return;
  }
  for (const n of list) {
    let [icon, label] = NOTIF_TYPES[n.type];
    if (n.type === "chat" && n.kind === "audio") { icon = "🎤"; label = "mandou um áudio no chat"; }
    else if (n.type === "chat" && n.mediaType === "image") { icon = "📷"; label = "mandou uma foto no chat"; }
    else if (n.type === "chat" && n.mediaType === "file") { icon = "📎"; label = "mandou um arquivo no chat"; }
    const row = document.createElement("button"); row.type = "button";
    row.className = "notif-row" + ((n.createdAt || 0) > seen ? " unread" : "");
    row.appendChild(avatarEl(n.author));
    const body = document.createElement("span"); body.className = "notif-body";
    const line = document.createElement("span");
    const b = document.createElement("strong"); b.textContent = n.author + " ";
    line.append(b, document.createTextNode(label + " " + icon));
    const when = document.createElement("small");
    when.textContent = timeAgo(n.createdAt, n.date);
    body.append(line, when); row.appendChild(body);
    if ((n.thumb || n.dataUrl) && n.type !== "chat") {
      const img = document.createElement("img"); img.className = "notif-thumb";
      img.src = n.thumb || n.dataUrl; img.alt = ""; row.appendChild(img);
    }
    row.addEventListener("click", () => {
      closeNotif();
      if (n.type === "chat") openChat();
      else if (n.type === "story") openStory(0, activeStories().filter((s) => s.author === n.author));
      else {
        setView("home");
        const targetId = (n.type === "like" || n.type === "comment") ? n.targetId : n.id;
        const target = items.find((i) => i.id === targetId);
        if (target && target.type !== "text") openLightbox(target.id);
        else window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });
    box.appendChild(row);
  }
}
function openNotif() {
  renderNotif();
  $("notifPanel").hidden = false;
  history.pushState({ notif: true }, "");
  try { localStorage.setItem("galeria-notif-vistas", String(Date.now())); } catch (e) {}
  setTimeout(updateNotifBadge, 400);
}
function closeNotif(fromPop) {
  const panel = $("notifPanel");
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  if (!fromPop && history.state && history.state.notif) history.back();
  updateNotifBadge();
}

/* ---------------- Aviso por e-mail via Apps Script (v22) ----------------
   Só chama se notifyEmailUrl estiver preenchida no firebase-config.js.
   Manda apenas o token de login + o tipo: nenhum conteúdo da galeria.
   Quem decide destinatário e anti-spam é o script (apps-script/Code.gs). */
async function notifyPartnerEmail(type) {
  try {
    const url = (window.GALERIA_FIREBASE || {}).notifyEmailUrl || "";
    if (!url || !authorized || !galeriaPrefs().email || !window.GaleriaSync || !GaleriaSync.getIdToken) return;
    const idToken = await GaleriaSync.getIdToken();
    fetch(url, {
      method: "POST", mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ idToken, type }),
    }).catch(() => {});
  } catch (e) { /* e-mail é extra: nunca quebra o app */ }
}


/* ---------------- Backup automático por e-mail a cada login ----------------
   Ao entrar (1x por sessão do aparelho), espera a sincronização assentar
   e manda a cópia JSON para o Apps Script, que valida o token e envia
   o anexo SOMENTE aos dois e-mails fixos do casal. Anti-spam e limite
   de tamanho também são impostos no servidor (apps-script/Code.gs).
   Se passar do teto, reduz: sem dataUrl (fica thumb), depois sem thumb. */
const BACKUP_MAX_BYTES = 8 * 1024 * 1024;
function backupPayload(nivel) {
  const list = items.filter((i) => !i.deleted).map((i) => {
    const o = { ...i };
    delete o.blob; delete o.pendingSync; delete o.syncState;
    delete o.syncNextRetryAt; delete o.syncLastErrorCode; delete o.mediaSynced;
    if (nivel >= 1) delete o.dataUrl;
    if (nivel >= 2) delete o.thumb;
    return o;
  });
  return {
    app: "galeria-lenara", version: 3, backup: true,
    exportedAt: new Date().toISOString(), exportedBy: profile.role || "",
    reduzido: nivel, items: list,
  };
}
async function backupAutomatico(email) {
  try {
    const url = (window.GALERIA_FIREBASE || {}).notifyEmailUrl || "";
    if (!url || !authorized || !window.GaleriaSync || !GaleriaSync.getIdToken) return;
    const chave = "galeria-backup-login-" + email;
    try { if (sessionStorage.getItem(chave)) return; sessionStorage.setItem(chave, "1"); } catch (e) {}
    let json = "";
    for (let nivel = 0; nivel <= 2; nivel++) {
      json = JSON.stringify(backupPayload(nivel));
      if (new Blob([json]).size <= BACKUP_MAX_BYTES) break;
      if (nivel === 2) return; // nem reduzido cabe: não manda nada parcial silencioso
    }
    const idToken = await GaleriaSync.getIdToken();
    await fetch(url, {
      method: "POST", mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ idToken, type: "backup", backup: json }),
    });
  } catch (e) { /* backup é extra: nunca quebra o login/app */ }
}

/* ---------------- Foto de perfil: arrastar/zoom, 320px (v22) ---------------- */
let crop = null;
function openCrop(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    crop = { img, url, scale: 1, x: 0, y: 0 };
    const box = $("cropBox"), el = $("cropImg");
    el.src = url;
    $("cropZoom").value = "1";
    $("sheetBackdrop").hidden = false;
    $("cropSheet").hidden = false;
    requestAnimationFrame(() => layoutCrop(true));
    history.pushState({ crop: true }, "");
  };
  img.onerror = () => { URL.revokeObjectURL(url); snackbar("Não consegui abrir essa imagem."); };
  img.src = url;
}
function cropBase() { // escala mínima p/ cobrir o quadrado
  const box = $("cropBox").clientWidth || 280;
  return { box, base: box / Math.min(crop.img.width, crop.img.height) };
}
function layoutCrop(center) {
  if (!crop) return;
  const { box, base } = cropBase();
  const s = base * crop.scale;
  const w = crop.img.width * s, h = crop.img.height * s;
  if (center) { crop.x = (box - w) / 2; crop.y = (box - h) / 2; }
  crop.x = Math.min(0, Math.max(box - w, crop.x));
  crop.y = Math.min(0, Math.max(box - h, crop.y));
  const el = $("cropImg");
  el.style.width = w + "px"; el.style.height = h + "px";
  el.style.transform = "translate(" + crop.x + "px," + crop.y + "px)";
}
function closeCrop(fromPop) {
  $("cropSheet").hidden = true;
  $("sheetBackdrop").hidden = true;
  if (crop) URL.revokeObjectURL(crop.url);
  crop = null;
  if (!fromPop && history.state && history.state.crop) history.back();
}
async function saveCrop() {
  if (!crop || !profile.role) return;
  const { box, base } = cropBase();
  const s = base * crop.scale;
  const canvas = document.createElement("canvas");
  canvas.width = 320; canvas.height = 320;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff8e6"; ctx.fillRect(0, 0, 320, 320);
  ctx.drawImage(crop.img,
    -crop.x / s, -crop.y / s, box / s, box / s, 0, 0, 320, 320);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
  const id = "profile-" + profile.role;
  let item = items.find((i) => i.id === id);
  if (!item) { item = { ...baseItem("profile"), id }; items.push(item); }
  Object.assign(item, {
    type: "profile", author: profile.role, dataUrl, thumb: dataUrl,
    caption: "", text: "", deleted: false,
    updatedAt: Date.now(), pendingSync: true,
  });
  await idbPut(item);
  closeCrop(); render(); renderChat(); vibrate(20);
  snackbar("Foto de perfil atualizada 🌻 sincronizando…");
  if (window.GaleriaSync) GaleriaSync.flush();
}
function setupCrop() {
  const box = $("cropBox");
  let drag = null;
  box.addEventListener("pointerdown", (e) => {
    if (!crop) return;
    drag = { x: e.clientX - crop.x, y: e.clientY - crop.y };
    box.setPointerCapture(e.pointerId);
  });
  box.addEventListener("pointermove", (e) => {
    if (!drag || !crop) return;
    crop.x = e.clientX - drag.x; crop.y = e.clientY - drag.y;
    layoutCrop(false);
  });
  ["pointerup", "pointercancel"].forEach((ev) =>
    box.addEventListener(ev, () => { drag = null; }));
  $("cropZoom").addEventListener("input", (e) => {
    if (!crop) return;
    const { box: size, base } = cropBase();
    const cx = (size / 2 - crop.x) / (base * crop.scale);
    const cy = (size / 2 - crop.y) / (base * crop.scale);
    crop.scale = Number(e.target.value) || 1;
    crop.x = size / 2 - cx * base * crop.scale;
    crop.y = size / 2 - cy * base * crop.scale;
    layoutCrop(false);
  });
  $("cropSave").addEventListener("click", saveCrop);
  $("cropCancel").addEventListener("click", () => closeCrop());
}


/* ---------- Localização + Google Maps (v43) ----------
   Provedor: Google Maps em embed gratuito, sem chave/custo
   (maps.google.com/maps?q=...&output=embed). O iframe é de outra
   origem: o app não lê toque/arrasto dentro dele. Por isso:
   - buscar pelo nome mostra o pin do Google e salva o lugar;
   - pin exato (lat/lng sincronizado) vem do GPS ou de link/
     coordenadas colados do Google Maps. */
const hasGeo = (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) &&
  Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
let mapState = null; // {mode:"pick"|"view", lat, lng, query}
const roundCoord = (n) => Math.round(n * 1e6) / 1e6;
const googleEmbedUrl = (query, zoom) =>
  "https://maps.google.com/maps?q=" + encodeURIComponent(query) +
  "&z=" + (zoom || 16) + "&hl=pt-BR&output=embed";
const googleSearchUrl = (query) =>
  "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(query);

function setPendingLabel(name) {
  const input = $(publishType === "text" ? "textPlaceInput" : "placeInput");
  if (name) input.value = name.slice(0, 80);
  else if (!input.value.trim()) input.value = "Nosso lugar 📍";
  const label = "📍 " + (input.value.trim() || "Nosso lugar") + " — só vocês dois veem.";
  $("locationStatus").textContent = label;
  const ts = $("textLocationStatus"); if (ts) ts.textContent = label;
  $("clearLocationBtn").hidden = false;
}
function setPendingLocation(lat, lng, name) {
  pendingLocation = { lat: roundCoord(lat), lng: roundCoord(lng) };
  setPendingLabel(name);
}
function setPendingPlace(query, name) {
  pendingLocation = { lat: null, lng: null, query: String(query || "").slice(0, 120) };
  setPendingLabel(name || query);
}
function clearPendingLocation() {
  pendingLocation = null;
  /* Remover lugar remove também o nome digitado, senão ele publicava. */
  $("placeInput").value = ""; $("textPlaceInput").value = "";
  $("locationStatus").textContent = "Localização removida. Opcional — só vocês dois veem.";
  const ts = $("textLocationStatus"); if (ts) ts.textContent = "Opcional — só vocês dois veem.";
  $("clearLocationBtn").hidden = true;
}
function useMyLocation(onDone) {
  const st = $("locationStatus");
  if (!navigator.geolocation) { st.textContent = "Este aparelho não tem GPS aqui. Escolha no Google Maps 🗺️"; return; }
  st.textContent = "Pedindo permissão de localização…";
  navigator.geolocation.getCurrentPosition((pos) => {
    /* Privacidade (revisão CEO v51): GPS entra aproximado (~110 m);
       pin exato só colando link/coordenadas do Google Maps. */
    const aprox = (n) => Math.round(n * 1000) / 1000;
    setPendingLocation(aprox(pos.coords.latitude), aprox(pos.coords.longitude), "");
    if (onDone) onDone(pendingLocation.lat, pendingLocation.lng);
    vibrate(15);
  }, () => {
    st.textContent = "Sem permissão de localização. Sem problema: escolha no Google Maps 🗺️";
    const ms = $("mapStatus"); if (ms && !$("mapSheet").hidden)
      ms.textContent = "Sem permissão de GPS. Busque o lugar ou cole o link/coordenadas do pin 📍";
  }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
}
function showGoogleMap(query, zoom) {
  const frame = $("mapFrame");
  const src = googleEmbedUrl(query, zoom);
  if (frame.dataset.src !== src) { frame.dataset.src = src; frame.src = src; }
  $("mapGooglePick").href = googleSearchUrl(query);
}
function setMapSelection(lat, lng, query) {
  mapState.lat = lat === null ? null : Math.max(-90, Math.min(90, roundCoord(lat)));
  mapState.lng = lng === null ? null : Math.max(-180, Math.min(180, roundCoord(lng)));
  mapState.query = query || (mapState.lat !== null ? mapState.lat + "," + mapState.lng : "");
  $("mapConfirmBtn").disabled = !mapState.query;
  if (mapState.query) showGoogleMap(mapState.query, mapState.lat !== null ? 16 : 15);
}
function searchMapPlace() {
  const q = $("mapSearchInput").value.trim();
  const st = $("mapStatus");
  if (q.length < 3) { st.textContent = "Digite pelo menos 3 letras para buscar 🔎"; return; }
  if (navigator.onLine === false) {
    st.textContent = "Sem internet agora — o Google Maps precisa de conexão. O lugar já escolhido continua salvo no post 🌻";
    return;
  }
  setMapSelection(null, null, q);
  if (!$("mapNameInput").value.trim() || $("mapNameInput").dataset.fromSearch === "1") {
    $("mapNameInput").value = q.slice(0, 80);
    $("mapNameInput").dataset.fromSearch = "1";
  }
  st.textContent = "📍 " + q + " no Google Maps — confira o pin e toque em “Usar este lugar”. Pin exato: GPS ou cole o link/coordenadas.";
}
/* Aceita "lat, lng" ou link completo do Google Maps
   (@lat,lng / !3dLAT!4dLNG / q= / ll= / center= / destination=). */
function parseExactPin(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  let decoded = text;
  try { decoded = decodeURIComponent(text); } catch (e) { /* mantém cru */ }
  const num = "(-?\\d{1,3}(?:\\.\\d+)?)";
  const patterns = [
    new RegExp("!3d" + num + "!4d" + num),
    new RegExp("@" + num + "," + num),
    new RegExp("[?&](?:q|ll|center|destination)=" + num + "," + num),
    new RegExp("^" + num + "\\s*,\\s*" + num + "$"),
  ];
  for (const re of patterns) {
    const m = decoded.match(re);
    if (!m) continue;
    const lat = parseFloat(m[1]), lng = parseFloat(m[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0))
      return { lat, lng };
  }
  return null;
}
function useExactPin() {
  const raw = $("mapExactInput").value.trim();
  const st = $("mapStatus");
  const pin = parseExactPin(raw);
  if (!pin) {
    st.textContent = "Não achei coordenadas aí. Cole o link completo do Google Maps ou “latitude, longitude” 📍";
    return;
  }
  setMapSelection(pin.lat, pin.lng, "");
  const placeMatch = raw.match(/\/place\/([^/@]+)/);
  if (placeMatch && !$("mapNameInput").value.trim()) {
    try {
      $("mapNameInput").value = decodeURIComponent(placeMatch[1].replace(/\+/g, " ")).slice(0, 80);
    } catch (e) { /* nome é opcional */ }
  }
  st.textContent = "📍 Pin exato marcado no Google Maps — confirme em “Usar este lugar” 🌻";
  vibrate(15);
}
function showMapSheet() {
  $("mapBackdrop").hidden = false;
  $("mapSheet").hidden = false;
  history.pushState({ map: true }, "");
}
function openMapPicker() {
  $("mapTitle").textContent = "🗺️ Escolher no Google Maps";
  $("mapSub").textContent = "Busque o lugar, use o GPS ou cole o pin exato 📍";
  $("mapSearchRow").hidden = false;
  $("mapNameField").hidden = false;
  $("mapExactRow").hidden = false;
  $("mapConfirmBtn").hidden = false;
  $("mapGpsBtn").hidden = false;
  $("mapGooglePick").hidden = false;
  $("mapGoogle").hidden = true; $("mapApple").hidden = true;
  $("mapClose").textContent = "Cancelar";
  $("mapStatus").textContent = "";
  $("mapExactInput").value = "";
  const input = $(publishType === "text" ? "textPlaceInput" : "placeInput");
  const place = input.value.trim();
  $("mapNameInput").value = place;
  delete $("mapNameInput").dataset.fromSearch;
  $("mapSearchInput").value = place && place !== "Nosso lugar 📍" ? place : "";
  mapState = { mode: "pick", lat: null, lng: null, query: "" };
  showMapSheet();
  if (pendingLocation && hasGeo(pendingLocation)) {
    setMapSelection(pendingLocation.lat, pendingLocation.lng, "");
    $("mapStatus").textContent = "📍 Pin exato já marcado — busque outro lugar ou confirme 🌻";
  } else if (pendingLocation && pendingLocation.query) {
    setMapSelection(null, null, pendingLocation.query);
    $("mapStatus").textContent = "📍 Lugar já escolhido no Google Maps — confira e confirme 🌻";
  } else if (place && place !== "Nosso lugar 📍") {
    setMapSelection(null, null, place);
    $("mapStatus").textContent = "📍 " + place + " no Google Maps — confira o pin e confirme 🌻";
  } else {
    $("mapConfirmBtn").disabled = true;
    const frame = $("mapFrame"); frame.removeAttribute("src"); delete frame.dataset.src;
    $("mapStatus").textContent = navigator.onLine === false
      ? "Sem internet para carregar o Google Maps. Conecte e busque o lugar 📍"
      : "Busque o lugar, use o GPS ou cole o pin para carregar o Google Maps 📍";
  }
}
function openMapView(p) {
  const place = (p.place || "").trim();
  $("mapTitle").textContent = "📍 " + (place || "Nosso lugar");
  $("mapSub").textContent = [fmtDate(p.date), p.author ? "por " + p.author : ""].filter(Boolean).join(" · ");
  $("mapSearchRow").hidden = true;
  $("mapNameField").hidden = true;
  $("mapExactRow").hidden = true;
  $("mapConfirmBtn").hidden = true;
  $("mapGpsBtn").hidden = true;
  $("mapGooglePick").hidden = true;
  $("mapClose").textContent = "Fechar";
  const exact = hasGeo(p);
  const query = exact ? p.lat + "," + p.lng : place;
  mapState = { mode: "view", lat: exact ? p.lat : null, lng: exact ? p.lng : null, query };
  $("mapGoogle").href = googleSearchUrl(query || "Cuiabá, MT");
  $("mapApple").href = exact
    ? "https://maps.apple.com/?ll=" + p.lat + "," + p.lng + "&q=" + encodeURIComponent(place || "Nosso lugar")
    : "https://maps.apple.com/?q=" + encodeURIComponent(place);
  $("mapGoogle").hidden = false; $("mapApple").hidden = false;
  showMapSheet();
  showGoogleMap(query || "Cuiabá, MT", exact ? 16 : 15);
  $("mapStatus").textContent = exact
    ? "📍 " + (place || "Nosso lugar") + " no Google Maps — só vocês dois veem."
    : "📍 " + (place || "Nosso lugar") + " buscado pelo nome no Google Maps — confira o pin.";
}
function closeMapSheet(fromPop) {
  $("mapSheet").hidden = true;
  $("mapBackdrop").hidden = true;
  const frame = $("mapFrame");
  frame.removeAttribute("src"); delete frame.dataset.src;
  if (!fromPop && history.state && history.state.map) history.back();
}
function confirmMapPlace() {
  if (!mapState || !mapState.query) return;
  const name = $("mapNameInput").value.trim();
  if (mapState.lat !== null) setPendingLocation(mapState.lat, mapState.lng, name);
  else setPendingPlace(mapState.query, name || mapState.query);
  closeMapSheet();
  snackbar("📍 Lugar salvo no post — só vocês dois veem 🌻");
  vibrate(15);
}

/* ---------------- Eventos ---------------- */
function bind() {
  $("publishFab").addEventListener("click", () => { vibrate(); openSheet(); });
  $("cancelSheetBtn").addEventListener("click", () => closeSheet());
  $("sheetBackdrop").addEventListener("click", () => {
    if (!$("cropSheet").hidden) closeCrop();
    else if (!$("profileSheet").hidden) closeProfile(); else closeSheet();
  });
  document.querySelectorAll("[data-type]").forEach((b) =>
    b.addEventListener("click", () => setPublishType(b.dataset.type)));
  const retroCameraBtn = $("retroCameraBtn");
  if (retroCameraBtn) retroCameraBtn.addEventListener("click", () => openRetroCamera(
    (file) => onFilesChosen({ files: [file], value: "" }), "cameraInput"));
  const storyRetroCameraBtn = $("storyRetroCameraBtn");
  if (storyRetroCameraBtn) storyRetroCameraBtn.addEventListener("click", () => openRetroCamera(
    (file) => onStoryChosen({ files: [file], value: "" }), "storyCameraInput"));
  $("cameraInput").addEventListener("change", (e) => onFilesChosen(e.target));
  $("galleryInput").addEventListener("change", (e) => onFilesChosen(e.target));
  $("storyCameraInput").addEventListener("change", (e) => onStoryChosen(e.target));
  $("storyGalleryInput").addEventListener("change", (e) => onStoryChosen(e.target));
  $("textInput").addEventListener("input", refreshPublishBtn);
  $("publishBtn").addEventListener("click", publish);
  $("useLocationBtn").addEventListener("click", () => useMyLocation());
  $("clearLocationBtn").addEventListener("click", clearPendingLocation);
  $("openMapBtn").addEventListener("click", openMapPicker);
  $("openMapTextBtn").addEventListener("click", openMapPicker);
  $("mapClose").addEventListener("click", () => closeMapSheet());
  $("mapBackdrop").addEventListener("click", () => closeMapSheet());
  $("mapConfirmBtn").addEventListener("click", confirmMapPlace);
  $("mapSearchBtn").addEventListener("click", searchMapPlace);
  $("mapSearchInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); searchMapPlace(); }
  });
  $("mapExactBtn").addEventListener("click", useExactPin);
  $("mapExactInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); useExactPin(); }
  });
  $("mapGpsBtn").addEventListener("click", () => useMyLocation((lat, lng) => {
    if (mapState) setMapSelection(lat, lng, "");
    $("mapStatus").textContent = "📍 Você está aqui no Google Maps — confirme em “Usar este lugar” 🌻";
  }));

  $("profileBtn").addEventListener("click", () => { profileWho = profile.role; setView("profile"); });
  $("tabChat").addEventListener("click", () => { vibrate(); openChat(); });
  $("chatClose").addEventListener("click", () => closeChat());
  $("chatReplyCancel").addEventListener("click", () => { cancelReply(); $("chatInput").focus(); });
  $("chatAttachBtn").addEventListener("click", () => {
    const menu = $("chatAttachMenu");
    menu.hidden = !menu.hidden;
    $("chatAttachBtn").setAttribute("aria-expanded", String(!menu.hidden));
  });
  const onChatPhotos = (input) => {
    const files = [...(input.files || [])]; input.value = "";
    $("chatAttachMenu").hidden = true;
    if (files.length) sendChatPhotos(files);
  };
  const chatRetroCameraBtn = $("chatRetroCameraBtn");
  if (chatRetroCameraBtn) chatRetroCameraBtn.addEventListener("click", () => {
    $("chatAttachMenu").hidden = true;
    $("chatAttachBtn").setAttribute("aria-expanded", "false");
    openRetroCamera((file) => onChatPhotos({ files: [file], value: "" }), "chatCameraInput");
  });
  $("chatCameraInput").addEventListener("change", (e) => onChatPhotos(e.target));
  $("chatGalleryInput").addEventListener("change", (e) => onChatPhotos(e.target));
  $("chatFileInput").addEventListener("change", (e) => {
    const f = (e.target.files || [])[0]; e.target.value = "";
    $("chatAttachMenu").hidden = true;
    if (f) sendChatFile(f);
  });
  $("chatMicBtn").addEventListener("click", startRecording);
  $("chatRecStop").addEventListener("click", stopRecording);
  $("chatRecCancel").addEventListener("click", recCancel);
  $("chatRecSend").addEventListener("click", sendChatAudio);
  $("chatRecPlay").addEventListener("click", () => {
    if (!recPreview) return;
    if (voiceId === "preview" && !voice.paused) { voice.pause(); return; }
    voice.src = recPreview.dataUrl; voiceId = "preview";
    voice.play().catch(() => snackbar("Não consegui tocar a prévia."));
  });
  $("chatPhotoClose").addEventListener("click", () => { $("chatPhotoViewer").hidden = true; });
  $("chatPhotoViewer").addEventListener("click", (e) => {
    if (e.target.id === "chatPhotoViewer") $("chatPhotoViewer").hidden = true;
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && rec && rec.state === "recording") stopRecording();
  });
  $("chatForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = $("chatInput").value.trim();
    if (!text) return;
    $("chatInput").value = "";
    sendChat(text);
  });
  $("googleLoginBtn").addEventListener("click", () => {
    if (window.GaleriaSync) GaleriaSync.login();
  });
  $("gateLoginBtn").addEventListener("click", () => {
    const gateMsg = $("gateMsg");
    if (gateMsg) gateMsg.textContent = "Abrindo o login do Google…";
    if (window.GaleriaSync) GaleriaSync.login();
  });
  const logoutAccount = () => {
    if (!confirm("Sair da conta? Você voltará para a tela de login.")) return;
    closeProfile();
    if (window.GaleriaSync) GaleriaSync.logout();
  };
  $("googleLogoutBtn").addEventListener("click", logoutAccount);
  const switchAccount = () => {
    closeProfile();
    const gateMsg = $("gateMsg");
    if (gateMsg) gateMsg.textContent = "Escolha o e-mail certo…";
    if (window.GaleriaSync) GaleriaSync.switchAccount();
  };
  $("gateSwitchBtn").addEventListener("click", switchAccount);
  $("googleSwitchBtn").addEventListener("click", switchAccount);
  const banner = $("inAppBanner");
  if (banner && isInAppBrowser()) banner.hidden = false;
  const copyBtn = $("copyLinkBtn");
  if (copyBtn) copyBtn.addEventListener("click", async () => {
    const link = location.href;
    try { await navigator.clipboard.writeText(link); copyBtn.textContent = "Link copiado ✓"; }
    catch (e) {
      const ta = document.createElement("textarea");
      ta.value = link; document.body.appendChild(ta);
      ta.select(); try { document.execCommand("copy"); } catch (err) {}
      ta.remove(); copyBtn.textContent = "Link copiado ✓";
    }
  });
  $("gateLogoutBtn").addEventListener("click", () => {
    if (window.GaleriaSync) GaleriaSync.logout();
  });
  const emailLinkBtn = $("gateEmailLinkBtn");
  if (emailLinkBtn) emailLinkBtn.addEventListener("click", () => {
    const input = $("gateEmailInput");
    if (window.GaleriaSync) GaleriaSync.emailLink(input ? input.value : "");
  });
  const emailInput = $("gateEmailInput");
  if (emailInput) emailInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); emailLinkBtn && emailLinkBtn.click(); }
  });
  const updateBtn = $("gateUpdateBtn");
  if (updateBtn) updateBtn.addEventListener("click", updateApp);
  $("cancelProfileBtn").addEventListener("click", () => closeProfile());
  $("profileVitor").addEventListener("click", () => chooseProfile("Vitor"));
  $("profileLenara").addEventListener("click", () => chooseProfile("Lenara"));
  $("exportBtn").addEventListener("click", exportCopy);
  $("importInput").addEventListener("change", (e) => importCopy(e.target));

  $("tabHome").addEventListener("click", () => setView("home"));
  $("tabSearch").addEventListener("click", () => { setView("search"); setTimeout(() => $("searchInput").focus(), 60); });
  $("tabProfile").addEventListener("click", () => { profileWho = profile.role; setView("profile"); });
  $("settingsBtn").addEventListener("click", () => openCfg());
  $("notifBtn").addEventListener("click", () => { vibrate(); openNotif(); });
  $("notifClose").addEventListener("click", () => closeNotif());
  $("profileBack").addEventListener("click", () => setView("home"));
  $("profileMessageBtn").addEventListener("click", () => openChat());
  $("editAvatarBtn").addEventListener("click", () => $("avatarInput").click());
  $("avatarInput").addEventListener("change", (e) => {
    const f = (e.target.files || [])[0]; e.target.value = "";
    if (f) openCrop(f);
  });
  setupCrop();
  $("viewVitor").addEventListener("click", () => { profileWho = "Vitor"; render(); });
  $("viewLenara").addEventListener("click", () => { profileWho = "Lenara"; render(); });
  document.querySelectorAll("[data-ptab]").forEach((b) =>
    b.addEventListener("click", () => { profileTab = b.dataset.ptab; render(); }));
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
  [$("publishSheet"), $("profileSheet")].forEach((sheet) => {
    sheet.addEventListener("touchstart", (e) => { sheetStartY = e.changedTouches[0].clientY; }, { passive: true });
    sheet.addEventListener("touchend", (e) => {
      if (sheetStartY !== null && e.changedTouches[0].clientY - sheetStartY > 110 && sheet.scrollTop === 0) {
        if (sheet.id === "profileSheet") closeProfile(); else closeSheet();
      }
      sheetStartY = null;
    }, { passive: true });
  });

  window.addEventListener("popstate", () => {
    if (!$("mapSheet").hidden) closeMapSheet(true);
    else if (!$("postMenuSheet").hidden) closePostMenu(true);
    else if (!$("cfgPanel").hidden) closeCfg(true);
    else if (!$("notifPanel").hidden) closeNotif(true);
    else if (!$("cropSheet").hidden) closeCrop(true);
    else if (!$("chatPanel").hidden) closeChat(true);
    else if (!$("storyViewer").hidden) closeStory(true);
    else if (!$("lightbox").hidden) closeLightbox(true);
    else if (!$("profileSheet").hidden) closeProfile(true);
    else if (!$("publishSheet").hidden) closeSheet(true);
  });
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
  const apply = () => {
    view = v;
    $("tabHome").classList.toggle("active", v === "home");
    $("tabSearch").classList.toggle("active", v === "search");
    $("tabProfile").classList.toggle("active", v === "profile");
    render();
  };
  vibrate(8);
  if (view === v) { apply(); return; }
  transicao(apply, "view-" + v);
}


/* v18: versão nova do service worker recarrega a página UMA vez
   (trava em sessionStorage para nunca entrar em loop). */
function registerServiceWorker(path) {
  if (!("serviceWorker" in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) return; // primeira instalação: sem recarga
    try {
      if (sessionStorage.getItem("galeria-sw-reloaded") === "1") return;
      sessionStorage.setItem("galeria-sw-reloaded", "1");
    } catch (e) {}
    location.reload();
  });
  navigator.serviceWorker.register(path, { updateViaCache: "none" })
    .then((reg) => { if (reg.update) reg.update().catch(() => {}); })
    .catch(() => {});
}
/* Botão “Atualizar app (corrige tela antiga)”: limpa cache do service
   worker e a sessão velha, sem apagar fotos/textos locais
   (IndexedDB NÃO é tocado). */
async function updateApp() {
  const btn = $("gateUpdateBtn");
  const gateMsg = $("gateMsg");
  if (!navigator.onLine) {
    if (gateMsg) gateMsg.textContent = "⚠️ Para atualizar o app, conecte à internet e toque de novo. Suas fotos e textos locais ficam guardados.";
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = "Atualizando…"; }
  if (gateMsg) gateMsg.textContent = "Atualizando o app… suas fotos e textos locais ficam guardados. 🌻";
  try { if (window.GaleriaSync) await GaleriaSync.clearOldSession(); } catch (e) {}
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch (e) {}
  try {
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
  } catch (e) {}
  try { sessionStorage.setItem("galeria-sw-reloaded", "1"); } catch (e) {}
  location.reload();
}


/* Pull-to-refresh: puxar para baixo no topo atualiza (SW + dados/sync) */
function setupPullRefresh() {
  const box = $("pullRefresh"), flower = $("pullFlower"), text = $("pullText");
  if (!box) return;
  let startY = null, pulling = false, dist = 0, refreshing = false;
  const THRESHOLD = 78;
  const reset = () => { pulling = false; dist = 0; box.style.transform = ""; box.classList.remove("ready"); };
  document.addEventListener("touchstart", (e) => {
    if (refreshing || !authorized || window.scrollY > 2) { startY = null; return; }
    if (!$("chatPanel").hidden || !$("lightbox").hidden || !$("storyViewer").hidden ||
        !$("publishSheet").hidden || !$("profileSheet").hidden ||
        !$("notifPanel").hidden || !$("cropSheet").hidden) { startY = null; return; }
    startY = e.changedTouches[0].clientY; pulling = false; dist = 0;
  }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    if (startY === null || refreshing) return;
    dist = e.changedTouches[0].clientY - startY;
    if (dist > 12 && window.scrollY <= 2) {
      pulling = true;
      const shown = Math.min(96, dist * 0.55);
      box.style.transform = "translate(-50%," + shown + "px)";
      flower.style.transform = "rotate(" + (dist * 2.2) + "deg) scale(" + Math.min(1.25, 0.8 + dist / 220) + ")";
      const ready = dist >= THRESHOLD;
      box.classList.toggle("ready", ready);
      text.textContent = ready ? "Solte para atualizar 🌻" : "Puxe para atualizar";
      if (e.cancelable) e.preventDefault();
    } else if (dist < -8) { startY = null; reset(); }
  }, { passive: false });
  document.addEventListener("touchend", async () => {
    if (startY === null) return;
    const should = pulling && dist >= THRESHOLD;
    startY = null;
    if (!should) { reset(); return; }
    refreshing = true;
    box.classList.add("refreshing");
    box.style.transform = "translate(-50%,72px)";
    text.textContent = "Atualizando…";
    vibrate(20);
    try {
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && reg.update) await reg.update();
      }
      items = await idbAll();
      purgeExpiredStories();
      render(); renderChat();
      if (window.GaleriaSync) GaleriaSync.flush();
      snackbar("Atualizado 🌻");
    } catch (e) { snackbar("Não consegui atualizar. Confira a internet."); }
    setTimeout(() => { refreshing = false; box.classList.remove("refreshing"); reset(); }, 650);
  }, { passive: true });
}

/* ---------------- Início ---------------- */
(async function start() {
  bind(); setupPullRefresh();
  // perfil: IndexedDB; migra o perfil antigo do localStorage, se houver
  try { profile = (await metaGet("perfil")) || { role: null }; } catch (e) { profile = { role: null }; }
  if (!profile.role) {
    try {
      const old = JSON.parse(localStorage.getItem("galeria-perfil") || "{}");
      if (old.role === "Vitor" || old.role === "Lenara") {
        profile.role = old.role;
        await saveProfile();
      }
    } catch (e) {}
  }
  try { items = await idbAll(); } catch (e) { items = []; }
  // migração sem perder nada: limpa marcas da era com servidor
  for (const i of items) {
    if (!i.type) i.type = "photo";
    if (i.remoteUrl && !i.dataUrl && !i.thumb) i.srcUrl = i.remoteUrl;
    let dirty = false;
    for (const k of ["pending", "localOnly", "authorName"]) {
      if (k in i) { delete i[k]; dirty = true; }
    }
    if (dirty) await idbPut(i);
  }
  purgeExpiredStories();
  render(); renderChat();
  if (window.GaleriaSync) GaleriaSync.init({
    getItems: () => items,
    saveItem: (item) => idbPut(item),
    applyRemote, applyRemoteBatch, onStatus: syncStatus, onAuth,
  });
  setInterval(purgeExpiredStories, 60000);
  registerServiceWorker("../sw.js");
  /* sem perfil/login autorizado, a tela de entrada obrigatória fica */
})();

/* v25: Ilha Dinâmica simulada + som ambiente + Início atualiza */
let islandTimer=null;
function island(icon,text,ms){
  const el=$("dynamicIsland"); if(!el) return;
  $("islandIcon").textContent=icon; $("islandText").textContent=text;
  el.hidden=false; requestAnimationFrame(()=>el.classList.add("show")); vibrate(12);
  clearTimeout(islandTimer);
  islandTimer=setTimeout(()=>{el.classList.remove("show"); setTimeout(()=>el.hidden=true,350);},ms||3400);
}
const _syncStatus=syncStatus;
syncStatus=function(text,seal){ _syncStatus(text,seal);
  if(/sincronizado/i.test(text||"")) island("☁️","Sincronizado entre vocês");
  else if(/enviando|publicando/i.test(text||"")) island("⬆️",text);
};
const _snackbar=snackbar;
snackbar=function(msg){ _snackbar(msg);
  if(/publicado|mensagem|curt|coment|story|atualizado/i.test(msg||"")) island("🌻",msg);
};
/* Som ambiente v31: faixas completas de bibliotecas públicas (CC BY), streaming, sem Spotify.
   Licenças verificadas faixa a faixa: Matthew C. Wright e Purrple Cat CC BY 4.0 (Internet Archive),
   Jason Shaw CC BY 3.0 US (Free Music Archive/Wikimedia Commons). Créditos visíveis no player. */
const AMBIENT_TRACKS=[
 {t:"This Here House",a:"Matthew C. Wright",src:"https://archive.org/download/matthew-c-wright-1234-this-here-house/This%20Here%20House.mp3",fonte:"https://archive.org/details/matthew-c-wright-1234-this-here-house",lic:"CC BY 4.0",licUrl:"https://creativecommons.org/licenses/by/4.0/"},
 {t:"Brain Fog",a:"Purrple Cat",src:"https://archive.org/download/purrplecat-brain-fog/Brain%20Fog.mp3",fonte:"https://archive.org/details/purrplecat-brain-fog",lic:"CC BY 4.0",licUrl:"https://creativecommons.org/licenses/by/4.0/"},
 {t:"Apple Picking",a:"Matthew C. Wright",src:"https://archive.org/download/matthew-c-wright-1537-apple-picking/Apple%20Picking.mp3",fonte:"https://archive.org/details/matthew-c-wright-1537-apple-picking",lic:"CC BY 4.0",licUrl:"https://creativecommons.org/licenses/by/4.0/"},
 {t:"Entering The Dream World",a:"Purrple Cat",src:"https://archive.org/download/purrplecat-brain-fog/Entering%20The%20Dream%20World.mp3",fonte:"https://archive.org/details/purrplecat-brain-fog",lic:"CC BY 4.0",licUrl:"https://creativecommons.org/licenses/by/4.0/"},
 {t:"Solo Acoustic Guitar",a:"Jason Shaw",src:"https://files.freemusicarchive.org/storage-freemusicarchive-org/music/ccCommunity/Jason_Shaw/Audionautix_Acoustic/Jason_Shaw_-_SOLO_ACOUSTIC_GUITAR.mp3",fonte:"https://commons.wikimedia.org/wiki/File:Jason_Shaw_-_SOLO_ACOUSTIC_GUITAR.mp3",lic:"CC BY 3.0 US",licUrl:"https://creativecommons.org/licenses/by/3.0/us/"},
 {t:"Flickering Light In The Dark",a:"Purrple Cat",src:"https://archive.org/download/purrplecat-brain-fog/Flickering%20Light%20In%20The%20Dark.mp3",fonte:"https://archive.org/details/purrplecat-brain-fog",lic:"CC BY 4.0",licUrl:"https://creativecommons.org/licenses/by/4.0/"},
 {t:"Ber Months",a:"Matthew C. Wright",src:"https://archive.org/download/matthew-c-wright-1538-ber-months/Ber%20Months.mp3",fonte:"https://archive.org/details/matthew-c-wright-1538-ber-months",lic:"CC BY 4.0",licUrl:"https://creativecommons.org/licenses/by/4.0/"},
 {t:"Box Of Kittens",a:"Purrple Cat",src:"https://archive.org/download/purrplecat-brain-fog/Box%20Of%20Kittens.mp3",fonte:"https://archive.org/details/purrplecat-brain-fog",lic:"CC BY 4.0",licUrl:"https://creativecommons.org/licenses/by/4.0/"},
 {t:"Stale Cookies Still Taste Pretty Good",a:"Purrple Cat",src:"https://archive.org/download/purrplecat-brain-fog/Stale%20Cookies%20Still%20Taste%20Pretty%20Good.mp3",fonte:"https://archive.org/details/purrplecat-brain-fog",lic:"CC BY 4.0",licUrl:"https://creativecommons.org/licenses/by/4.0/"},
 {t:"Questioning The Universe",a:"Purrple Cat",src:"https://archive.org/download/purrplecat-brain-fog/Questioning%20The%20Universe.mp3",fonte:"https://archive.org/details/purrplecat-brain-fog",lic:"CC BY 4.0",licUrl:"https://creativecommons.org/licenses/by/4.0/"},
 {t:"Sometimes I Feel Like I'm Stuck In Limbo",a:"Purrple Cat",src:"https://archive.org/download/purrplecat-brain-fog/Sometimes%20I%20Feel%20Like%20I%27m%20Stuck%20In%20Limbo.mp3",fonte:"https://archive.org/details/purrplecat-brain-fog",lic:"CC BY 4.0",licUrl:"https://creativecommons.org/licenses/by/4.0/"}
];
let ambIdx=0,ambStarted=false;
try{ ambIdx=Math.min(AMBIENT_TRACKS.length-1,Math.max(0,parseInt(localStorage.getItem("galeria-amb-idx")||"0",10)||0)); }catch(e){}
function ambEl(id){ return document.getElementById(id); }
function ambLoad(i,autoplay){
  ambIdx=(i+AMBIENT_TRACKS.length)%AMBIENT_TRACKS.length;
  const tr=AMBIENT_TRACKS[ambIdx],au=ambEl("ambAudio"); if(!au) return;
  ambEl("ambTitle").textContent=tr.t; ambEl("ambArtist").textContent=tr.a+" · "+tr.lic;
  if(au.dataset.src!==tr.src){ au.src=tr.src; au.dataset.src=tr.src; }
  try{localStorage.setItem("galeria-amb-idx",String(ambIdx));}catch(e){}
  if("mediaSession" in navigator){ try{navigator.mediaSession.metadata=new MediaMetadata({title:tr.t,artist:tr.a,album:"V&L · Som ambiente"});}catch(e){} }
  if(autoplay) au.play().catch(()=>island("🎵","Toque ▶ para ouvir"));
}
function ambToggle(){
  const au=ambEl("ambAudio"); if(!au) return;
  /* Sem barra na tela: só o botão 🎵 toca/pausa. */
  if(au.paused){ ambStarted=true; ambLoad(ambIdx,true); island("🎵","Som ambiente ligado"); }
  else { au.pause(); island("🔇","Som ambiente pausado"); }
}
document.addEventListener("DOMContentLoaded",()=>{
  const b=$("soundBtn"); if(b) b.addEventListener("click",ambToggle);
  const au=ambEl("ambAudio"); if(!au) return;
  try{ au.volume=(parseInt(localStorage.getItem("galeria-amb-vol")||"70",10)||70)/100; ambEl("ambVolume").value=au.volume*100; }catch(e){}
  ambEl("ambCredits").innerHTML=AMBIENT_TRACKS.map(tr=>`<p>“${tr.t}” — ${tr.a} · <a href="${tr.fonte}" target="_blank" rel="noopener">fonte</a> · <a href="${tr.licUrl}" target="_blank" rel="noopener">${tr.lic}</a></p>`).join("")+"<p>Músicas completas em streaming das bibliotecas públicas Internet Archive e Free Music Archive. Sem Spotify.</p>";
  ambLoad(ambIdx,false);
  ambEl("ambPlay").addEventListener("click",()=>{ ambStarted=true; if(au.paused) au.play().catch(()=>island("🎵","Toque ▶ para ouvir")); else au.pause(); });
  ambEl("ambNext").addEventListener("click",()=>ambLoad(ambIdx+1,true));
  ambEl("ambPrev").addEventListener("click",()=>ambLoad(ambIdx-1,true));
  au.addEventListener("play",()=>{ ambEl("ambPlay").textContent="⏸"; const sb=$("soundBtn"); if(sb){sb.textContent="🎶";sb.setAttribute("aria-pressed","true");} });
  au.addEventListener("pause",()=>{ ambEl("ambPlay").textContent="▶️"; const sb=$("soundBtn"); if(sb){sb.textContent="🎵";sb.setAttribute("aria-pressed","false");} });
  au.addEventListener("ended",()=>ambLoad(ambIdx+1,true));
  let ambErrs=0; au.addEventListener("error",()=>{ if(ambStarted && ambErrs<AMBIENT_TRACKS.length){ ambErrs++; ambIdx=(ambIdx+1)%AMBIENT_TRACKS.length; ambLoad(ambIdx,true); } else island("🎵","Sem conexão para a música"); }); au.addEventListener("playing",()=>{ambErrs=0;});
  au.addEventListener("timeupdate",()=>{ if(au.duration) ambEl("ambSeek").value=(au.currentTime/au.duration)*100; });
  ambEl("ambSeek").addEventListener("input",e=>{ if(au.duration) au.currentTime=(e.target.value/100)*au.duration; });
  ambEl("ambVolume").addEventListener("input",e=>{ au.volume=e.target.value/100; try{localStorage.setItem("galeria-amb-vol",e.target.value);}catch(err){} });
  if("mediaSession" in navigator){ try{
    navigator.mediaSession.setActionHandler("play",()=>au.play());
    navigator.mediaSession.setActionHandler("pause",()=>au.pause());
    navigator.mediaSession.setActionHandler("nexttrack",()=>ambLoad(ambIdx+1,true));
    navigator.mediaSession.setActionHandler("previoustrack",()=>ambLoad(ambIdx-1,true));
  }catch(e){} }
});
/* Início: volta ao topo e atualiza */
const _tabHome=$("tabHome");
if(_tabHome) _tabHome.addEventListener("click",async()=>{
  window.scrollTo({top:0,behavior:"smooth"});
  island("🔄","Atualizando…",1800);
  try{ items=await idbAll(); purgeExpiredStories(); render(); renderChat();
    if(window.GaleriaSync) GaleriaSync.flush();
    if("serviceWorker" in navigator){const reg=await navigator.serviceWorker.getRegistration(); if(reg&&reg.update) reg.update().catch(()=>{});}
  }catch(e){}
});


/* v38: perfil/configurações/menu estilo Instagram + carrossel.
   5 frentes: perfil/bio/destaques, configurações, menu do post,
   privacidade/notificações/salvos/arquivados, sair/trocar conta. */
function groupCarousel(list) {
  const groups = new Map(), out = [];
  for (const i of list) {
    if (i.carouselId) {
      if (!groups.has(i.carouselId)) { groups.set(i.carouselId, []); }
      groups.get(i.carouselId).push(i);
    }
  }
  const seen = new Set();
  for (const i of list) {
    if (i.carouselId && groups.get(i.carouselId).length > 1) {
      if (seen.has(i.carouselId)) continue;
      seen.add(i.carouselId);
      const slides = groups.get(i.carouselId).slice()
        .sort((a, b) => (a.carouselIndex || 0) - (b.carouselIndex || 0));
      out.push({ ...slides[0], _slides: slides });
    } else out.push(i);
  }
  return out;
}
function groupOf(p) {
  if (p._slides) return p._slides;
  if (p.carouselId) return items.filter((i) => i.carouselId === p.carouselId && !i.deleted)
    .sort((a, b) => (a.carouselIndex || 0) - (b.carouselIndex || 0));
  return [items.find((i) => i.id === p.id) || p];
}
async function toggleGroupFlag(p, flag, value, extra) {
  for (const it of groupOf(p)) {
    it[flag] = value;
    if (extra) Object.assign(it, extra);
    it.updatedAt = Date.now(); it.pendingSync = true;
    await idbPut(it);
  }
  render();
  if (window.GaleriaSync) GaleriaSync.flush();
}
function carouselEl(p) {
  const wrap = document.createElement("div"); wrap.className = "carousel";
  const track = document.createElement("div"); track.className = "carousel-track";
  const slides = p._slides;
  slides.forEach((sl) => {
    const d = document.createElement("div"); d.className = "carousel-slide";
    const img = document.createElement("img"); img.loading = "lazy"; img.decoding = "async";
    img.src = mediaSrc(sl); img.alt = sl.caption || "Foto de Vitor e Lenara";
    let lastTap = 0, timer = null;
    img.addEventListener("click", () => {
      const now = Date.now();
      if (now - lastTap < 320) { clearTimeout(timer); lastTap = 0; vibrate(18); toggleLike(p, true); }
      else { lastTap = now; timer = setTimeout(() => openLightbox(sl.id), 330); }
    });
    d.appendChild(img); track.appendChild(d);
  });
  const count = document.createElement("span"); count.className = "carousel-count";
  count.textContent = "1/" + slides.length;
  const dots = document.createElement("div"); dots.className = "carousel-dots";
  slides.forEach((_, i) => { const dot = document.createElement("i"); if (!i) dot.className = "on"; dots.appendChild(dot); });
  const dotEls = Array.from(dots.children); let carTick = false, carLast = 0;
  track.addEventListener("scroll", () => {
    if (carTick) return; carTick = true;
    requestAnimationFrame(() => { carTick = false;
      const i = Math.min(slides.length - 1, Math.max(0, Math.round(track.scrollLeft / Math.max(1, track.clientWidth))));
      if (i === carLast) return; carLast = i;
      count.textContent = (i + 1) + "/" + slides.length;
      dotEls.forEach((d, j) => d.classList.toggle("on", j === i));
    });
  }, { passive: true });
  wrap.append(track, count, dots);
  return wrap;
}
/* ---- Perfil IG: bio, destaques, botões ---- */
function profileItem(author) { return items.find((i) => i.id === "profile-" + author && !i.deleted); }
function renderIgProfile(who, mine) {
  const own = who === profile.role;
  const it = profileItem(who);
  const bio = $("igBio");
  if (bio) bio.textContent = (it && it.bio) || (who === "Lenara" ? "girassóis para o Vitor 🌻" : "girassóis para a Lenara 🌻");
  const partner = who === "Lenara" ? "Vitor" : "Lenara";
  const link = $("igPartnerLink");
  if (link) { link.textContent = "com " + partner; link.onclick = () => openProfileOf(partner); }
  const edit = $("igEditBtn"); if (edit) edit.hidden = !own;
  const avatarBtn = $("editAvatarBtn"); if (avatarBtn) avatarBtn.hidden = !own;
  const archTab = $("ptabArchived"); if (archTab) archTab.hidden = !own;
  const spotBtn = $("igSpotifyBtn");
  if (spotBtn) {
    const titulo = it && it.spotifyTitle;
    spotBtn.textContent = titulo ? "🎧 Nossa música: " + titulo : "🎧 Nossa música no Spotify";
  }
  const musicName = $("igMusicName");
  if (musicName) {
    try { const tr = AMBIENT_TRACKS[ambIdx || 0];
      if (tr) musicName.textContent = tr.t + " · " + tr.a; } catch (e) {}
  }
  const box = $("igHighlights"); if (!box) return;
  box.innerHTML = "";
  const addHl = (label, imgSrc, icon, fn) => {
    const b = document.createElement("button"); b.type = "button"; b.className = "ig-hl";
    const ring = document.createElement("span"); ring.className = "ig-hl-ring";
    if (imgSrc) { const im = document.createElement("img"); im.src = imgSrc; im.alt = ""; ring.appendChild(im); }
    else { const sp = document.createElement("span"); sp.textContent = icon; ring.appendChild(sp); }
    const sm = document.createElement("small"); sm.textContent = label;
    b.append(ring, sm); b.addEventListener("click", fn); box.appendChild(b);
  };
  if (own) addHl("Novo", "", "+", () => openSheet("story"));
  const stories = activeStories().filter((s) => s.author === who);
  if (stories.length) addHl("hoje", stories[stories.length - 1].thumb || mediaSrc(stories[stories.length - 1]), "⭕",
    () => openStory(0, stories));
  groupCarousel(mine.filter((i) => i.favorite && i.type !== "text")).slice(0, 8).forEach((p) =>
    addHl(p.caption || fmtDate(p.date) || "favorita", p.thumb || mediaSrc(p), "⭐", () => openLightbox(p.id)));
}
async function saveBio() {
  if (!profile.role) return;
  const bio = $("cfgBioInput").value.trim().slice(0, 150);
  const id = "profile-" + profile.role;
  let item = items.find((i) => i.id === id);
  if (!item) { item = { ...baseItem("profile"), id, author: profile.role }; items.push(item); }
  item.bio = bio; item.deleted = false;
  item.updatedAt = Date.now(); item.pendingSync = true;
  await idbPut(item); render();
  if (window.GaleriaSync) GaleriaSync.flush();
  snackbar("Bio atualizada 🌻");
}
/* ---- Menu do post ---- */
let postMenuTarget = null;
function openPostMenu(p) {
  postMenuTarget = p;
  const list = $("postMenuList"); list.innerHTML = "";
  const own = p.author === profile.role;
  const row = (icon, label, fn, danger) => {
    const b = document.createElement("button"); b.type = "button";
    b.className = "pm-row" + (danger ? " pm-danger" : "");
    const i = document.createElement("span"); i.className = "pm-ico"; i.textContent = icon;
    const t = document.createElement("span"); t.textContent = label;
    b.append(i, t);
    b.addEventListener("click", async () => { closePostMenu(); await fn(); });
    list.appendChild(b);
  };
  row("🔖", p.favorite ? "Remover dos salvos" : "Salvar", async () => {
    await toggleGroupFlag(p, "favorite", !p.favorite);
    snackbar(p.favorite ? "Removido dos salvos" : "Salvo 🔖");
  });
  row("↗", "Compartilhar", async () => {
    const text = (p.caption || "Vitor & Lenara 🌻") + (p.place ? " · " + p.place : "");
    try {
      if (navigator.share) await navigator.share({ title: "Vitor & Lenara 🌻", text, url: location.href });
      else { await navigator.clipboard.writeText(text + " " + location.href); snackbar("Link copiado 🌻"); }
    } catch (e) {}
  });
  if (own) {
    row("🗄️", p.archived ? "Desarquivar" : "Arquivar", async () => {
      await toggleGroupFlag(p, "archived", !p.archived);
      snackbar(p.archived ? "De volta ao feed 🌻" : "Arquivado 🗄️ (Configurações → Arquivados)");
    });
    row("🙈", p.hideLikes ? "Reexibir número de curtidas" : "Ocultar número de curtidas", async () => {
      await toggleGroupFlag(p, "hideLikes", !p.hideLikes);
    });
    row("💬", p.commentsOff ? "Ativar comentários" : "Desativar comentários", async () => {
      await toggleGroupFlag(p, "commentsOff", !p.commentsOff);
    });
    row("✏️", "Editar legenda", async () => {
      const novo = prompt("Nova legenda:", p.caption || "");
      if (novo === null) return;
      for (const it of groupOf(p)) { it.caption = novo.trim(); it.updatedAt = Date.now(); it.pendingSync = true; await idbPut(it); }
      render(); if (window.GaleriaSync) GaleriaSync.flush();
      snackbar("Legenda atualizada 🌻");
    });
    row("📍", p.place || hasGeo(p) ? "Editar/remover lugar" : "Adicionar lugar", async () => {
      const novo = prompt("Lugar do post (deixe vazio para remover lugar e mapa):", p.place || "");
      if (novo === null) return;
      const nome = novo.trim().slice(0, 80);
      for (const it of groupOf(p)) {
        it.place = nome;
        if (!nome) { it.lat = null; it.lng = null; }
        it.updatedAt = Date.now(); it.pendingSync = true; await idbPut(it);
      }
      render(); if (window.GaleriaSync) GaleriaSync.flush();
      snackbar(nome ? "Lugar atualizado 📍" : "Lugar removido 📍");
    });
    row("📌", p.pinned ? "Desafixar do topo" : "Fixar no topo", async () => {
      if (!p.pinned && groupCarousel(items.filter((i) => i.author === profile.role && i.pinned && !i.deleted && !i.archived)).length >= 3) {
        snackbar("Máximo de 3 fixados 📌 Desafixe um antes."); return;
      }
      await toggleGroupFlag(p, "pinned", !p.pinned, { pinnedAt: !p.pinned ? Date.now() : 0 });
      snackbar(p.pinned ? "Desafixado" : "Fixado no topo 📌");
    });
    row("🗑️", "Excluir", async () => {
      if (!confirm("Excluir esta publicação" + (groupOf(p).length > 1 ? " (carrossel inteiro)" : "") + "?")) return;
      for (const it of groupOf(p)) {
        it.deleted = true; it.updatedAt = Date.now(); it.pendingSync = true;
        await idbPut(it);
      }
      render(); if (window.GaleriaSync) GaleriaSync.flush();
      snackbar("Excluído.");
    }, true);
  }
  $("sheetBackdrop").hidden = false;
  $("postMenuSheet").hidden = false;
  history.pushState({ postMenu: true }, "");
}
function closePostMenu(fromPop) {
  $("postMenuSheet").hidden = true;
  if ($("publishSheet").hidden && $("profileSheet").hidden && $("cropSheet").hidden)
    $("sheetBackdrop").hidden = true;
  if (!fromPop && history.state && history.state.postMenu) history.back();
}
/* ---- Configurações e atividade ---- */
function openCfg() {
  const prefs = galeriaPrefs();
  $("prefBell").checked = prefs.bell; $("prefEmail").checked = prefs.email; applyDarkMode(prefs.dark);
  const it = profileItem(profile.role);
  $("cfgBioInput").value = (it && it.bio) || "";
  const mine = items.filter((i) => !i.deleted && i.author === profile.role);
  $("cfgSavedValue").textContent = groupCarousel(mine.filter((i) => i.favorite && !i.archived)).length || "";
  $("cfgArchivedValue").textContent = groupCarousel(mine.filter((i) => i.archived)).length || "";
  $("cfgPanel").hidden = false;
  history.pushState({ cfg: true }, "");
}
function closeCfg(fromPop) {
  $("cfgPanel").hidden = true;
  if (!fromPop && history.state && history.state.cfg) history.back();
}
function renderActivity() {
  const box = $("cfgActivity"); box.innerHTML = "";
  const mine = items.filter((i) => !i.deleted && i.author === profile.role &&
    ["photo", "text", "story", "like", "comment", "chat"].includes(i.type))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 30);
  if (!mine.length) { box.textContent = "Nenhuma atividade ainda 🌻"; return; }
  const labels = { photo: "📷 publicou foto", text: "✍️ publicou texto", story: "⭕ postou story",
    like: "🌻 curtiu", comment: "💬 comentou", chat: "💬 mandou mensagem" };
  mine.forEach((i) => {
    const row = document.createElement("div"); row.className = "cfg-act";
    const t = document.createElement("span"); t.textContent = labels[i.type] || i.type;
    const when = document.createElement("small"); when.textContent = timeAgo(i.createdAt, i.date);
    row.append(t, when); box.appendChild(row);
  });
}
function cfgAction(action) {
  const expand = (id) => { const el = $(id); el.hidden = !el.hidden; return el; };
  if (action === "central") { closeCfg(); openProfile(false); }
  else if (action === "edit") expand("cfgEdit");
  else if (action === "saved") { closeCfg(); profileWho = profile.role; profileTab = "favs"; setView("profile"); }
  else if (action === "archived") { closeCfg(); profileWho = profile.role; profileTab = "archived"; setView("profile"); }
  else if (action === "activity") { const el = expand("cfgActivity"); if (!el.hidden) renderActivity(); }
  else if (action === "notif") expand("cfgNotif");
  else if (action === "sound") { const el = $("cfgSound"); if (el) el.hidden = !el.hidden; }
  else if (action === "appearance") expand("cfgAppearance");
  else if (action === "poesia") { closeCfg(); setView("home"); window.scrollTo({ top: 0, behavior: "smooth" }); }
  else if (action === "privacy") expand("cfgPrivacy");
  else if (action === "switch") { if (window.GaleriaSync) GaleriaSync.switchAccount(); }
  else if (action === "update") {
    if (confirm("Atualizar o app? Você sai da conta e entra de novo. Fotos e textos locais NÃO são apagados.")) updateApp();
  }
  else if (action === "logout") {
    const pending = items.filter((i) => i.pendingSync).length;
    if (!confirm("Sair da conta" + (profile.role ? " de " + profile.role : "") + "? Você voltará para a tela de login." +
      (pending ? " " + pending + " item(ns) aguardando sincronizar sobem no próximo login." : "") +
      " Fotos e textos NÃO são apagados.")) return;
    closeCfg();
    if (window.GaleriaSync) GaleriaSync.logout();
  }
}
document.addEventListener("DOMContentLoaded", () => {
  const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
  on("cfgBack", "click", () => closeCfg());
  on("postMenuCancel", "click", () => closePostMenu());
  on("sheetBackdrop", "click", () => { if (!$("postMenuSheet").hidden) closePostMenu(); });
  on("cfgBioSave", "click", saveBio);
  on("cfgAvatarBtn", "click", () => $("avatarInput").click());
  on("cfgNotifOpen", "click", () => { closeCfg(); openNotif(); });
  on("igEditBtn", "click", () => { openCfg(); $("cfgEdit").hidden = false; });
  on("igMusicPill", "click", () => { if (typeof ambToggle === "function") ambToggle(); });
  on("igSpotifyBtn", "click", async () => {
    /* Sem embed (decisão CEO v51): cartão de link. Só aceita open.spotify.com. */
    const who = profileWho || profile.role;
    const it = profileItem(who);
    const url = it && it.spotifyUrl;
    if (url && who !== profile.role) { window.open(url, "_blank", "noopener"); return; }
    if (url && !confirm("Abrir nossa música no Spotify?\n(Cancelar = trocar o link)")) {
      /* cai para editar abaixo */
    } else if (url) { window.open(url, "_blank", "noopener"); return; }
    if (!profile.role) return;
    const novo = prompt("Cole o link da música/playlist no Spotify (vazio remove):", url || "");
    if (novo === null) return;
    const limpo = novo.trim();
    if (limpo && !/^https:\/\/open\.spotify\.com\//.test(limpo)) {
      snackbar("Esse link não é do Spotify 🎧 Cole um link open.spotify.com"); return;
    }
    const titulo = limpo ? (prompt("Nome da música (ex.: nossa música 🌻):", (it && it.spotifyTitle) || "") || "").trim().slice(0, 60) : "";
    const id = "profile-" + profile.role;
    let item = items.find((i) => i.id === id);
    if (!item) { item = { ...baseItem("profile"), id, author: profile.role }; items.push(item); }
    item.spotifyUrl = limpo; item.spotifyTitle = titulo; item.deleted = false;
    item.updatedAt = Date.now(); item.pendingSync = true;
    await idbPut(item); render();
    if (window.GaleriaSync) GaleriaSync.flush();
    snackbar(limpo ? "Nossa música salva 🎧" : "Nossa música removida 🎧");
  });
  on("igShareBtn", "click", async () => {
    const text = "Nossa galeria Vitor & Lenara 🌻 (só vocês dois conseguem abrir 🔒)";
    try {
      if (navigator.share) await navigator.share({ title: "Vitor & Lenara 🌻", text, url: location.href });
      else { await navigator.clipboard.writeText(text + " " + location.href); snackbar("Link copiado 🌻"); }
    } catch (e) {}
  });
  document.querySelectorAll("[data-cfg]").forEach((b) =>
    b.addEventListener("click", () => cfgAction(b.dataset.cfg)));
  on("cfgSearch", "input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    document.querySelectorAll("[data-cfg]").forEach((b) => {
      const hay = (b.textContent + " " + (b.dataset.search || "")).toLowerCase();
      b.hidden = !!q && !hay.includes(q);
    });
    document.querySelectorAll(".cfg-sec").forEach((sec) => {
      let el = sec.nextElementSibling, any = false;
      while (el && !el.classList.contains("cfg-sec")) {
        if (el.dataset && el.dataset.cfg && !el.hidden) any = true;
        el = el.nextElementSibling;
      }
      sec.hidden = !!q && !any;
    });
  });
  const savePrefs = () => {
    try { localStorage.setItem("galeria-prefs", JSON.stringify({
      bell: $("prefBell").checked, email: $("prefEmail").checked, dark: $("prefDark").checked })); } catch (e) {}
    updateNotifBadge();
    snackbar("Notificações atualizadas 🔔");
  };
  on("prefBell", "change", savePrefs);
  on("prefEmail", "change", savePrefs);
  on("prefDark", "change", (e) => {
    const prefs = galeriaPrefs(); prefs.dark = e.target.checked;
    try { localStorage.setItem("galeria-prefs", JSON.stringify(prefs)); } catch (err) {}
    applyDarkMode(prefs.dark);
    snackbar(prefs.dark ? "Modo escuro ligado 🌙" : "Modo escuro desligado 🌻");
  });
});

/* ---- v44: efeitos premium (parallax, reveal, tilt, glow) ----
   Isolado em IIFE: nao toca login, sync, chat nem feed.
   Sem suporte/reduced-motion = app identico ao de antes. */
(function () {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fine = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  if (reduced) return;

  /* Scroll reveal: observa posts novos via MutationObserver */
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add("fx-in"); io.unobserve(e.target); }
      });
    }, { threshold: 0.08, rootMargin: "0px 0px -6% 0px" });
    const watch = function (root) {
      root.querySelectorAll(".post-card,.month-title,.poesia-card,.profile-head")
        .forEach(function (el) {
          if (el.classList.contains("fx-reveal")) return;
          el.classList.add("fx-reveal");
          /* Anti-flicker: card ja visivel (re-render de like/sync) entra sem animar */
          if (el.getBoundingClientRect().top < window.innerHeight * 0.94) {
            el.classList.add("fx-in", "fx-noanim");
          } else io.observe(el);
        });
    };
    watch(document);
    const gallery = document.getElementById("gallery");
    if (gallery && "MutationObserver" in window) {
      new MutationObserver(function () { watch(gallery); })
        .observe(gallery, { childList: true, subtree: true });
    }
  }

  /* Parallax: capa e ceu deslizam mais devagar que a rolagem */
  const layers = [
    { el: document.querySelector(".sky-art"), k: 0.03, max: 18, s: 1.08 },
    { el: document.querySelector(".auth-gate-art"), k: 0.04, max: 20, s: 1.1 }
  ].filter(function (l) { return l.el; });
  FxSched.add(function (ev) {
    layers.forEach(function (l) {
      if (l.el.offsetParent === null && getComputedStyle(l.el).position !== "fixed") return;
      const d = Math.max(-l.max, Math.min(l.max, ev.y * l.k));
      if (l._lastD === d) return; l._lastD = d;
      l.el.style.transform = "scale(" + l.s + ") translateY(" + d + "px)";
    });
  });
  FxSched.wake();

  if (!fine) return; /* tilt e glow: so desktop com mouse */

  /* Tilt 3D + spotlight */
  document.querySelectorAll(".poesia-card,.auth-card").forEach(function (card) {
    card.addEventListener("pointermove", function (e) {
      const r = card.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
      card.classList.add("fx-tilt");
      card.style.setProperty("--mx", (px * 100) + "%");
      card.style.setProperty("--my", (py * 100) + "%");
      card.style.setProperty("--ry", ((px - 0.5) * 6).toFixed(2) + "deg");
      card.style.setProperty("--rx", ((0.5 - py) * 6).toFixed(2) + "deg");
    });
    card.addEventListener("pointerleave", function () {
      card.classList.remove("fx-tilt");
      card.style.removeProperty("--rx"); card.style.removeProperty("--ry");
    });
  });

  /* Cursor glow com perseguicao suave */
  const glow = document.createElement("div");
  glow.className = "cursor-glow"; glow.setAttribute("aria-hidden", "true");
  document.body.appendChild(glow);
  let gx = innerWidth / 2, gy = innerHeight / 3, tx = gx, ty = gy, raf = 0;
  const chase = function () {
    gx += (tx - gx) * 0.08; gy += (ty - gy) * 0.08;
    glow.style.transform = "translate3d(" + (gx - 260) + "px," + (gy - 260) + "px,0)";
    raf = (Math.abs(tx - gx) + Math.abs(ty - gy) > 0.5) ? requestAnimationFrame(chase) : 0;
  };
  window.addEventListener("pointermove", function (e) {
    tx = e.clientX; ty = e.clientY; glow.classList.add("on");
    if (!raf) raf = requestAnimationFrame(chase);
  }, { passive: true });
  document.documentElement.addEventListener("pointerleave", function () {
    glow.classList.remove("on");
  });
})();

/* v45: girassol 3D procedural + count-up do perfil (decorativo, isolado) */
(function () {
  try {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const flower = function () {
      const f = document.createElement("div");
      f.className = "sunfx-flower"; f.setAttribute("aria-hidden", "true");
      const inn = document.createElement("div"); inn.className = "sunfx-in";
      ["l", "r"].forEach(function (s) {
        const leaf = document.createElement("span");
        leaf.className = "sunfx-leaf " + s; inn.appendChild(leaf);
      });
      [["back", 18, 0], ["front", 14, 12]].forEach(function (cfg) {
        const layer = document.createElement("div");
        layer.className = "sunfx-petals " + cfg[0];
        for (let i = 0; i < cfg[1]; i++) {
          const p = document.createElement("span");
          p.className = "sunfx-petal";
          p.style.setProperty("--a", (cfg[2] + (i * 360) / cfg[1]) + "deg");
          layer.appendChild(p);
        }
        inn.appendChild(layer);
      });
      const core = document.createElement("span");
      core.className = "sunfx-core"; inn.appendChild(core);
      f.appendChild(inn); return f;
    };
    ["#authGate"].forEach(function (sel) {
      const host = document.querySelector(sel);
      if (host && !host.querySelector(".sunfx-flower")) host.appendChild(flower());
    });
    const pv = document.getElementById("profileView");
    let lastOpen = 0;
    if (pv && "MutationObserver" in window) {
      new MutationObserver(function () {
        if (pv.hidden || Date.now() - lastOpen < 800) return;
        lastOpen = Date.now();
        ["countPosts", "countLikes", "countFavs"].forEach(function (id) {
          const el = document.getElementById(id); if (!el) return;
          const target = parseInt(el.textContent, 10) || 0, t0 = performance.now();
          const tick = function (t) {
            const k = Math.min(1, (t - t0) / 500);
            el.textContent = String(Math.round(target * (1 - Math.pow(1 - k, 3))));
            if (k < 1) requestAnimationFrame(tick); else el.textContent = String(target);
          };
          requestAnimationFrame(tick);
        });
      }).observe(pv, { attributes: true, attributeFilter: ["hidden"] });
    }
  } catch (e) { /* decorativo: nunca quebra o app */ }
})();


/* ===== v46: motor showcase (scrub GSAP-like, sem custo) ===== */
/* ---- v46: showcase scrub (storytelling tela cheia, estilo Apple/TikTok) ----
   Colar no FIM do app.js. Sem dependencias. Isolado em IIFE + try/catch:
   nao toca login, sync, chat nem feed; se algo faltar, o app segue igual.
   Contrato de DOM (HTML/CSS das outras frentes):
     section#showcase (340vh) > .showcase-stage (sticky, 100dvh)
       .showcase-bg | .showcase-word.back | #showcaseFlower
       .showcase-word.front | .showcase-act[data-act="0..3"]
       #showcaseSkip | #showcaseBar
   Contrato de CSS vars (setadas no .showcase-stage a cada frame):
     --fx/--fy  translate da flor (vw/vh)    --fs  scale da flor
     --fr       rotate da flor (deg)          --fry rotateY da flor (deg)
     --back-x   translateX da palavra de tras (vw)
     --front-x  translateX da palavra da frente (vw)
     --word-o   opacity das duas palavras     --bg-s scale do fundo
   Atos e barra recebem style direto (opacity/transform). So transform e
   opacity sao animados. Sem JS ou prefers-reduced-motion: cena estatica. */
(function () {
  "use strict";
  try {
    var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
    /* Suaviza as pontas de cada trecho (sensacao GSAP, sem lib) */
    var smooth = function (t) { return t * t * (3 - 2 * t); };

    /* Interpola por trechos: stops = [[progresso, valor], ...] ordenado */
    var track = function (stops, p) {
      if (p <= stops[0][0]) return stops[0][1];
      for (var i = 1; i < stops.length; i++) {
        if (p <= stops[i][0]) {
          var p0 = stops[i - 1][0], p1 = stops[i][0];
          var t = p1 === p0 ? 1 : smooth((p - p0) / (p1 - p0));
          return stops[i - 1][1] + (stops[i][1] - stops[i - 1][1]) * t;
        }
      }
      return stops[stops.length - 1][1];
    };

    /* Girassol procedural: mesmo padrao .sunfx-* da v45 (reaproveitado) */
    var makeFlower = function () {
      var f = document.createElement("div");
      f.className = "sunfx-flower"; f.setAttribute("aria-hidden", "true");
      var inn = document.createElement("div"); inn.className = "sunfx-in";
      ["l", "r"].forEach(function (s) {
        var leaf = document.createElement("span");
        leaf.className = "sunfx-leaf " + s; inn.appendChild(leaf);
      });
      [["back", 18, 0], ["front", 14, 12]].forEach(function (cfg) {
        var layer = document.createElement("div");
        layer.className = "sunfx-petals " + cfg[0];
        for (var i = 0; i < cfg[1]; i++) {
          var petal = document.createElement("span");
          petal.className = "sunfx-petal";
          petal.style.setProperty("--a", (cfg[2] + (i * 360) / cfg[1]) + "deg");
          layer.appendChild(petal);
        }
        inn.appendChild(layer);
      });
      var core = document.createElement("span");
      core.className = "sunfx-core"; inn.appendChild(core);
      f.appendChild(inn); return f;
    };

    /* Keyframes da flor: centro -> esquerda -> direita -> zoom final */
    var FX  = [[0, 0], [0.33, -26], [0.66, 26], [1, 0]];        /* vw  */
    var FY  = [[0, 0], [0.33, -2], [0.66, 2], [1, -4]];         /* vh  */
    var FS  = [[0, 1], [0.33, 0.78], [0.66, 0.78], [1, 1.25]];  /* zoom final */
    var FR  = [[0, -8], [0.33, 24], [0.66, -24], [1, 0]];       /* deg */
    var FRY = [[0, 0], [0.33, -14], [0.66, 14], [1, 0]];        /* deg, sutil */
    /* Palavras gigantes deslizam em direcoes opostas e somem no ato final */
    var BACK_X  = [[0, 5], [0.78, -11], [1, -11]];              /* vw */
    var FRONT_X = [[0, -5], [0.78, 11], [1, 11]];               /* vw */
    var WORD_O  = [[0, 1], [0.74, 1], [0.86, 0], [1, 0]];
    /* Fundo com parallax: aproxima no meio, abre de novo no zoom final */
    var BG_S = [[0, 1.25], [0.5, 1.05], [1, 1.3]];
    /* Janelas dos atos [entra, sai]; fade de 0.05 nas bordas internas */
    var ACTS = [[0, 0.18], [0.22, 0.45], [0.5, 0.72], [0.78, 1]];
    var FADE = 0.05;

    var init = function () {
      var section = document.getElementById("showcase");
      if (!section) return;
      var stage = section.querySelector(".showcase-stage");
      var flowerHost = document.getElementById("showcaseFlower");
      var bar = document.getElementById("showcaseBar");
      var skip = document.getElementById("showcaseSkip");
      if (!stage) return;

      /* Se o HTML nao trouxe a flor, gera igual a v45 */
      if (flowerHost && !flowerHost.querySelector(".sunfx-flower")) {
        flowerHost.appendChild(makeFlower());
      }

      var acts = [];
      section.querySelectorAll(".showcase-act").forEach(function (el) {
        var i = parseInt(el.getAttribute("data-act"), 10);
        if (i >= 0 && i < ACTS.length) acts[i] = el;
      });

      /* Botao pular: vai direto para o conteudo (stories) */
      if (skip) {
        skip.addEventListener("click", function () {
          var target = document.querySelector(".stories-wrap");
          if (target) {
            target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
          } else {
            window.scrollTo({ top: section.offsetTop + section.offsetHeight,
              behavior: reduced ? "auto" : "smooth" });
          }
        });
      }

      var render = function (p) {
        var s = stage.style;
        s.setProperty("--fx", track(FX, p).toFixed(3) + "vw");
        s.setProperty("--fy", track(FY, p).toFixed(3) + "vh");
        s.setProperty("--fs", track(FS, p).toFixed(4));
        s.setProperty("--fr", track(FR, p).toFixed(3) + "deg");
        s.setProperty("--fry", track(FRY, p).toFixed(3) + "deg");
        s.setProperty("--back-x", track(BACK_X, p).toFixed(3) + "vw");
        s.setProperty("--front-x", track(FRONT_X, p).toFixed(3) + "vw");
        s.setProperty("--word-o", track(WORD_O, p).toFixed(4));
        s.setProperty("--bg-s", track(BG_S, p).toFixed(4));
        if (bar) bar.style.transform = "scaleX(" + p.toFixed(4) + ")";

        for (var i = 0; i < ACTS.length; i++) {
          var el = acts[i]; if (!el) continue;
          var a = ACTS[i][0], b = ACTS[i][1];
          /* Ato 0 ja nasce visivel; ato final nao sai. Bordas internas
             fazem fade + sobe/desce 28px conforme entra e sai. */
          var oIn = a === 0 ? 1 : clamp((p - a) / FADE, 0, 1);
          var oOut = b === 1 ? 1 : clamp((b - p) / FADE, 0, 1);
          var o = smooth(Math.min(oIn, oOut));
          var y = (1 - smooth(oIn)) * 28 - (1 - smooth(oOut)) * 28;
          el.style.opacity = o.toFixed(4);
          el.style.transform = "translate3d(0," + y.toFixed(2) + "px,0)";
          el.style.visibility = o <= 0.001 ? "hidden" : "visible";
          el.style.pointerEvents = o > 0.5 ? "auto" : "none";
        }
      };

      /* Reduced-motion: cena estatica no primeiro ato, sem rAF */
      if (reduced) { render(0); return; }

      var target = 0, current = 0, raf = 0, near = false;

      var measure = function () {
        var rect = section.getBoundingClientRect();
        var span = rect.height - window.innerHeight;
        target = span > 0 ? clamp(-rect.top / span, 0, 1) : 0;
      };

      var lastT = 0;
      var frame = function (now) {
        raf = 0;
        if (!near || document.hidden) return;
        measure();
        var dt = lastT ? Math.min(50, now - lastT) : 16.7; lastT = now;
        var k = 1 - Math.pow(1 - 0.085, dt / 16.7);
        current += (target - current) * k;
        if (Math.abs(target - current) < 0.0001) { current = target; render(current); lastT = 0; return; }
        render(current);
        raf = requestAnimationFrame(frame);
      };
      FxSched.add(function () { if (near) start(); });
      var start = function () { if (!raf && near && !document.hidden) raf = requestAnimationFrame(frame); };
      var stop = function () { if (raf) cancelAnimationFrame(raf); raf = 0; };

      /* rAF continuo SO com a cena perto da viewport */
      if ("IntersectionObserver" in window) {
        new IntersectionObserver(function (entries) {
          near = entries[0].isIntersecting; section.classList.toggle("sc-live", near);
          if (near) { measure(); current = target; render(current); start(); }
          else stop();
        }, { rootMargin: "30% 0px 30% 0px" }).observe(section);
      } else {
        near = true; measure(); current = target; render(current); start();
      }

      document.addEventListener("visibilitychange", function () {
        if (document.hidden) stop(); else start();
      });

      /* Resize/orientacao: recalcula e encaixa sem deslizar de longe */
      FxSched.add(function (ev) {
        if (!ev.resize) return;
        measure(); current = target; render(current); start();
      }, { resize: true });

      /* Estado inicial correto mesmo antes do primeiro frame */
      measure(); current = target; render(current);
    };

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init, { once: true });
    } else init();
  } catch (e) { /* decorativo: nunca quebra o app */ }
})();


/* ===== v46: parallax forte feed/poesia ===== */

/* ============================================================
   v46 · Frente 4 — Parallax forte no feed + poesia
   COLAR NO FIM de app.js (depois das IIFEs v44/v45).
   Par do feed-fx.css (colar no fim de styles.css).

   O que faz (só transform/opacity, nenhum listener em mídia —
   clique p/ lightbox, duplo toque p/ like e o scroll-snap
   horizontal do .carousel-track ficam intactos):
   1. Parallax interno forte, tipo Apple: .post-media img e
      .carousel-slide img em scale(1.18) deslizando em Y
      conforme o centro da mídia atravessa a viewport
      (máx. 7,5% da altura; a folga do scale é 9%, nunca
      aparece borda). Post de texto: deslize curto sem scale.
   2. Entrada em scrub (não reveal binário): card vai de
      scale(.94)+translateY(40px)+opacity(0) a 1/0/1 conforme
      sobe pela viewport, com suavização (lerp) no rAF.
   3. .month-title gigante deslizando na horizontal (±26px)
      enquanto atravessa a tela. (Hoje nenhum nó .month-title
      é criado pelo app — só existe no CSS; pronto p/ quando
      ele entrar no #gallery.)
   4. Poesia: .poesia-arte img em scale(1.22) com parallax +
      glow de fundo (::before no CSS) via --fx46-py, e a mesma
      entrada em scrub do card (ao assentar, o inline é limpo
      e o tilt 3D da v44 volta a valer no desktop).

   Re-render (like/sync fazem gallery.innerHTML="" e recriam
   os cards; renderPoesia recria os filhos do #poesiaCard):
   card já visto NÃO pisca nem reanima — identidade por
   fingerprint (src da 1ª img + autor + legenda; o post-card
   não tem data-id) guardada num Set + dataset.fx46Seen no nó,
   e qualquer card que (re)aparece já dentro da viewport entra
   assentado. Só a primeiríssima leva anima por tempo
   (stagger de 80ms), como abertura do feed.

   Performance: 1 rAF compartilhado, que só roda enquanto há
   item perto da viewport (IntersectionObserver, rootMargin
   30%) E algo ainda se movendo; posições vêm de cache de
   layout (offsetTop/offsetHeight, sem getBoundingClientRect
   no frame — e sem o feedback do próprio transform).
   prefers-reduced-motion: nem liga; se mudar com o app
   aberto, desmonta e limpa tudo.
   ============================================================ */
(function () {
  "use strict";
  try {
    var mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    var gallery = document.getElementById("gallery");
    var poesiaEl = document.getElementById("poesiaCard");
    if (!gallery && !poesiaEl) return;

    var entries = new Map(); /* el -> entry */
    var active = new Set();  /* entries perto da viewport */
    var seenKeys = new Set();
    var io = null, moGallery = null, moPoesia = null;
    var rafId = 0, lastT = 0, scanQueued = false;
    var bootDone = false, enabled = false;

    var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
    var easeOut = function (p) { return 1 - Math.pow(1 - p, 3); };

    /* Posição de layout (sem transform) no documento */
    function docTop(el) {
      var y = 0, n = el;
      while (n) { y += n.offsetTop || 0; n = n.offsetParent; }
      return y;
    }
    function refresh(e) {
      e.top = docTop(e.el);
      e.h = e.el.offsetHeight || 0;
      if (e.host) { e.hostTop = docTop(e.host); e.hostH = e.host.offsetHeight || 0; }
    }

    /* Identidade estável entre re-renders (post-card não tem data-id).
       src pode ser dataUrl/blob:/URL: comprimento + cabeça + cauda
       distingue sem hashear a foto inteira. */
    function fp(s) {
      s = s || "";
      return s.length + ":" + s.slice(0, 48) + ":" + s.slice(-48);
    }
    function keyOf(el, kind) {
      if (kind === "month") return "m:" + el.textContent.trim();
      if (kind === "poesia") {
        var h = el.querySelector("h2"), t = el.querySelector(".poesia-texto");
        return "p:" + (h ? h.textContent : "") + "|" +
          (t ? t.textContent.slice(0, 60) : "");
      }
      var img = el.querySelector(".post-media img, .carousel-slide img");
      var who = el.querySelector(".post-who strong");
      var cap = el.querySelector(".post-caption");
      var txt = el.querySelector(".post-text");
      return "f:" + (img ? fp(img.getAttribute("src")) : "txt:" + fp(txt ? txt.textContent : "")) +
        "|" + (who ? who.textContent : "") + "|" + (cap ? cap.textContent.slice(0, 60) : "");
    }

    function layersOf(el, kind) {
      var host = null, layers = [];
      if (kind === "post") {
        host = el.querySelector(".post-media, .carousel");
        if (host) {
          host.querySelectorAll(".post-media img, .carousel-slide img")
            .forEach(function (im) {
              layers.push({ el: im, scale: 1.18, k: 0.075, cap: 64, curY: null });
            });
          /* .post-media img já está dentro de host; o seletor acima
             cobre os dois casos sem duplicar (carousel não tem
             .post-media e vice-versa). */
        } else {
          var txt = el.querySelector(".post-text");
          if (txt) {
            host = txt;
            layers.push({ el: txt, scale: 1, k: 0.02, cap: 10, curY: null });
          }
        }
      } else if (kind === "poesia") {
        host = el.querySelector(".poesia-arte");
        var arte = host && host.querySelector("img");
        if (arte) layers.push({ el: arte, scale: 1.22, k: 0.085, cap: 40, curY: null });
        if (!host) host = el; /* sem arte: glow usa o próprio card */
      }
      return { host: host, layers: layers };
    }

    function markSeen(e) {
      e.seen = true;
      e.bootAt = 0;
      if (e.key) {
        seenKeys.add(e.key);
        if (seenKeys.size > 500) seenKeys.delete(seenKeys.values().next().value);
      }
      e.el.dataset.fx46Seen = "1";
      e.el.classList.add("fx-in"); /* aposenta o reveal binário da v44 */
    }

    function apply(e) {
      var p = easeOut(clamp(e.curP, 0, 1));
      if (e.kind === "month") {
        e.el.style.transform = "translate3d(" + e.curX.toFixed(1) + "px," +
          ((1 - p) * 40).toFixed(1) + "px,0) scale(" + (0.94 + 0.06 * p).toFixed(4) + ")";
        e.el.style.opacity = e.seen && e.curP >= 1 ? "" : Math.min(1, e.curP * 1.6).toFixed(3);
      } else if (!(e.seen && e.curP >= 1)) {
        e.el.style.transform = "translate3d(0," + ((1 - p) * 40).toFixed(1) +
          "px,0) scale(" + (0.94 + 0.06 * p).toFixed(4) + ")";
        e.el.style.opacity = Math.min(1, e.curP * 1.6).toFixed(3);
      } else if (e.el.style.transform || e.el.style.opacity) {
        /* Assentado: limpa o inline (devolve o card ao CSS —
           inclusive o tilt .fx-tilt da v44 na poesia). */
        e.el.style.transform = "";
        e.el.style.opacity = "";
      }
      e.layers.forEach(function (l) {
        if (l.curY === null) return;
        l.el.style.transform = "translate3d(0," + l.curY.toFixed(1) +
          "px,0) scale(" + l.scale + ")";
      });
      if (e.kind === "poesia" && e.curGlow !== null) {
        e.el.style.setProperty("--fx46-py", e.curGlow.toFixed(1) + "px");
      }
    }

    /* Alvos a partir do scroll atual; devolve true se algo ainda
       está se movendo (loop continua), false se assentou. */
    function step(e, now, lerpK) {
      var vh = window.innerHeight || 1;
      var sy = window.scrollY || 0;
      var moving = false;

      /* --- entrada (scrub ou boot) --- */
      var targetP;
      if (e.seen) targetP = 1;
      else if (e.bootAt) {
        targetP = clamp((now - e.bootAt) / 780, 0, 1);
        if (targetP >= 1) markSeen(e);
        else moving = true;
      } else {
        /* topo do card de vh (entrando) até 0.55vh (assentado) */
        targetP = clamp((vh - (e.top - sy)) / (vh * 0.45), 0, 1);
        if (targetP >= 1) markSeen(e);
      }
      if (Math.abs(targetP - e.curP) > 0.001) {
        e.curP += (targetP - e.curP) * lerpK;
        if (Math.abs(targetP - e.curP) <= 0.001) e.curP = targetP;
        else moving = true;
      } else e.curP = targetP;

      /* --- parallax das camadas internas --- */
      if (e.host && e.hostH > 0) {
        var center = e.hostTop - sy + e.hostH / 2;
        var t = clamp((center - vh / 2) / ((vh + e.hostH) / 2), -1, 1);
        e.layers.forEach(function (l) {
          var ty = t * Math.min(l.k * e.hostH, l.cap);
          if (l.curY === null) l.curY = ty;
          else if (Math.abs(ty - l.curY) > 0.1) {
            l.curY += (ty - l.curY) * lerpK;
            if (Math.abs(ty - l.curY) <= 0.1) l.curY = ty;
            else moving = true;
          } else l.curY = ty;
        });
        if (e.kind === "poesia") {
          var tg = t * 34;
          if (e.curGlow === null) e.curGlow = tg;
          else if (Math.abs(tg - e.curGlow) > 0.1) {
            e.curGlow += (tg - e.curGlow) * lerpK;
            if (Math.abs(tg - e.curGlow) <= 0.1) e.curGlow = tg;
            else moving = true;
          } else e.curGlow = tg;
        }
      }

      /* --- month-title: deslize horizontal contínuo --- */
      if (e.kind === "month" && e.h > 0) {
        var mc = e.top - sy + e.h / 2;
        var mt = clamp((mc - vh / 2) / ((vh + e.h) / 2), -1, 1);
        var tx = -mt * 26;
        if (Math.abs(tx - e.curX) > 0.1) {
          e.curX += (tx - e.curX) * lerpK;
          if (Math.abs(tx - e.curX) <= 0.1) e.curX = tx;
          else moving = true;
        } else e.curX = tx;
      }

      apply(e);
      return moving;
    }

    function frame(now) {
      rafId = 0;
      if (!enabled) return;
      var dt = lastT ? Math.min(64, now - lastT) : 16;
      lastT = now;
      var lerpK = 1 - Math.exp(-dt / 90); /* ~90ms: suave sem arrastar */
      var moving = false;
      active.forEach(function (e) {
        if (step(e, now, lerpK)) moving = true;
      });
      if (moving && active.size) rafId = requestAnimationFrame(frame);
      else lastT = 0;
    }
    function wake() {
      if (enabled && !rafId && active.size) rafId = requestAnimationFrame(frame);
    }

    function register(el, kind, bootIndex) {
      var e = entries.get(el);
      var isNew = !e;
      if (isNew) {
        e = {
          el: el, kind: kind, key: "", seen: false, bootAt: 0,
          curP: 1, curX: 0, curGlow: null,
          top: 0, h: 0, host: null, hostTop: 0, hostH: 0, layers: []
        };
        entries.set(el, e);
        el.classList.add("fx46");
        if (kind === "poesia") el.classList.add("fx46-poesia");
        if (kind === "month") el.classList.add("fx46-month");
      }
      /* Poesia é o mesmo nó com filhos recriados: recarrega
         camadas/chave a cada scan. Post/month são nós novos. */
      var key = keyOf(el, kind);
      var found = layersOf(el, kind);
      var layersChanged = found.layers.length !== e.layers.length ||
        found.layers.some(function (l, i) { return !e.layers[i] || e.layers[i].el !== l.el; });
      if (layersChanged) {
        /* preserva o Y atual p/ a arte nova não saltar */
        var prevY = e.layers.length ? e.layers[0].curY : null;
        e.layers = found.layers;
        if (prevY !== null && e.layers.length) e.layers[0].curY = prevY;
      }
      e.host = found.host;
      refresh(e);

      if (isNew || key !== e.key) {
        e.key = key;
        var vh = window.innerHeight || 1;
        var inView = e.top - (window.scrollY || 0) < vh * 0.92 && e.h > 0;
        if (seenKeys.has(key) || (inView && bootDone)) {
          /* Já visto ou (re)apareceu na tela (like/sync): assentado,
             sem piscar. Parallax interno continua normal. */
          e.curP = 1;
          markSeen(e);
        } else if (inView && !bootDone) {
          e.seen = false;
          e.curP = 0;
          e.bootAt = performance.now() + bootIndex * 80;
        } else {
          e.seen = false;
          e.bootAt = 0;
          /* nasce já no ponto do scrub (abaixo da dobra: sem flash) */
          e.curP = clamp((vh - (e.top - (window.scrollY || 0))) / (vh * 0.45), 0, 1);
          if (e.curP >= 1) markSeen(e);
        }
        /* camadas nascem no alvo (sem deslize a partir do zero):
           step com lerp=1 assenta curP/curY/curGlow de uma vez */
        e.layers.forEach(function (l) { if (l.curY === null) l.curY = 0; });
        step(e, performance.now(), 1);
      } else if (layersChanged) {
        apply(e); /* arte recriada já entra com o transform atual */
      }
      if (io) io.observe(el);
      else { active.add(e); el.classList.add("fx46-live"); }
      return e;
    }

    function scan() {
      scanQueued = false;
      if (!enabled) return;
      /* poda nós removidos pelo re-render */
      entries.forEach(function (e, el) {
        if (!el.isConnected) {
          if (io) io.unobserve(el);
          active.delete(e);
          entries.delete(el);
        }
      });
      var bootIndex = 0, foundAny = false;
      if (poesiaEl && !poesiaEl.hidden && poesiaEl.children.length) {
        register(poesiaEl, "poesia", bootIndex++);
        foundAny = true;
      }
      if (gallery) {
        gallery.querySelectorAll(".month-title").forEach(function (el) {
          if (!el.closest(".post-card")) { register(el, "month", bootIndex++); foundAny = true; }
        });
        /* só o feed: busca/perfil usam .search-grid e ficam fora */
        if (gallery.classList.contains("feed")) {
          gallery.querySelectorAll(":scope > .post-card").forEach(function (el) {
            register(el, "post", bootIndex++);
            foundAny = true;
          });
        }
      }
      if (foundAny) bootDone = true;
      /* layout pode ter mudado (posts novos acima, arquivo aberto…) */
      entries.forEach(refresh);
      wake();
    }
    function queueScan() {
      if (scanQueued || !enabled) return;
      scanQueued = true;
      requestAnimationFrame(scan);
    }

    function onScroll() { wake(); }
    function onResize() { entries.forEach(refresh); wake(); }
    function onToggle() { queueScan(); } /* <details> da poesia abriu/fechou */
    function onLoadCapture(ev) {
      /* arte da poesia não tem aspect-ratio: altura muda ao carregar */
      if (ev.target && ev.target.tagName === "IMG" &&
          poesiaEl && poesiaEl.contains(ev.target)) queueScan();
    }

    var unsubFx = null;
    function init() {
      if (enabled || mq.matches) return;
      enabled = true;
      document.documentElement.classList.add("fx46-on");
      if ("IntersectionObserver" in window) {
        io = new IntersectionObserver(function (list) {
          list.forEach(function (it) {
            var e = entries.get(it.target);
            if (!e) return;
            if (it.isIntersecting) {
              refresh(e);
              active.add(e);
              it.target.classList.add("fx46-live");
            } else {
              active.delete(e);
              it.target.classList.remove("fx46-live");
            }
          });
          wake();
        }, { rootMargin: "30% 0px 30% 0px", threshold: 0 });
      }
      if ("MutationObserver" in window) {
        if (gallery) {
          /* childList direto: render() troca os filhos do #gallery;
             mudanças internas (dots, contagem de like) não disparam */
          moGallery = new MutationObserver(queueScan);
          moGallery.observe(gallery, { childList: true, attributes: true, attributeFilter: ["class"] });
        }
        if (poesiaEl) {
          moPoesia = new MutationObserver(queueScan);
          moPoesia.observe(poesiaEl, { childList: true, attributes: true, attributeFilter: ["hidden"] });
        }
      }
      unsubFx = FxSched.add(function (ev) { if (ev.resize) onResize(); else onScroll(); }, { resize: true });
      document.addEventListener("toggle", onToggle, true);
      document.addEventListener("load", onLoadCapture, true);
      scan();
    }

    function teardown() {
      if (!enabled) return;
      enabled = false;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0; lastT = 0;
      if (io) io.disconnect();
      if (moGallery) moGallery.disconnect();
      if (moPoesia) moPoesia.disconnect();
      io = moGallery = moPoesia = null;
      if (unsubFx) unsubFx(); unsubFx = null;
      document.removeEventListener("toggle", onToggle, true);
      document.removeEventListener("load", onLoadCapture, true);
      entries.forEach(function (e) {
        e.el.style.transform = "";
        e.el.style.opacity = "";
        e.el.style.removeProperty("--fx46-py");
        e.el.classList.remove("fx46-live");
        e.layers.forEach(function (l) { l.el.style.transform = ""; });
      });
      active.clear();
      document.documentElement.classList.remove("fx46-on");
    }

    if (mq.addEventListener) {
      mq.addEventListener("change", function () {
        if (mq.matches) teardown(); else init();
      });
    }
    init();
  } catch (err) { /* decorativo: nunca quebra o app */ }
})();


/* v47: arte fora do caminho crítico + notificação do aparelho */
(function(){
  function assignArt(){ var art=window.GALERIA_ART||{}; document.querySelectorAll("[data-art]").forEach(function(img){ var src=art[img.getAttribute("data-art")]; if(src&&!img.src) img.src=src; }); }
  function loadArt(){ if(window.GALERIA_ART){assignArt();return;} var s=document.createElement("script"); s.src="../art.js"; s.onload=assignArt; document.head.appendChild(s); }
  if("requestIdleCallback" in window) requestIdleCallback(loadArt,{timeout:1200}); else setTimeout(loadArt,350);
  var btn=document.getElementById("prefPushBtn"), state=document.getElementById("prefPushState");
  function pushState(){ if(!state) return; if(!("Notification" in window)) state.textContent="não suportado neste navegador"; else if(Notification.permission==="granted") state.textContent="ativadas neste aparelho ✓"; else if(Notification.permission==="denied") state.textContent="bloqueadas — libere nas configurações do app"; else state.textContent="toque para ativar no Android"; }
  pushState();
  if(btn) btn.addEventListener("click",function(){ if(!("Notification" in window)){snackbar("Notificações não suportadas aqui.");return;} Notification.requestPermission().then(function(p){ pushState(); snackbar(p==="granted"?"Notificações ativadas 📲":"Permissão não concedida."); }); });
  var lastNotified=0; try{lastNotified=Number(localStorage.getItem("galeria-notif-aparelho")||0);}catch(e){}
  setInterval(function(){
    try{
      if(!("Notification" in window)||Notification.permission!=="granted"||!document.hidden||!profile.role) return;
      var list=notifications().filter(function(n){return (n.createdAt||0)>lastNotified;});
      if(!list.length) return;
      var n=list[0]; lastNotified=n.createdAt||Date.now();
      try{localStorage.setItem("galeria-notif-aparelho",String(lastNotified));}catch(e){}
      var label=(NOTIF_TYPES[n.type]||["🌻","fez algo na galeria"])[1];
      if(navigator.serviceWorker&&navigator.serviceWorker.ready) navigator.serviceWorker.ready.then(function(reg){ reg.showNotification("Vitor & Lenara 🌻",{body:n.author+" "+label,icon:"../icons/icon-192.svg",badge:"../icons/icon-192.svg",tag:"galeria-"+n.id,data:{url:"./"}}); });
    }catch(e){}
  },12000);
})();

/* ===== v49: mais animacoes de rolagem, sem lag =====
   Progresso, chrome que encolhe, voltar-ao-topo girassol,
   stagger (stories/grade/destaques/config/chat) e ceu em
   parallax. So transform/opacity; 1 rAF por rolagem (passive),
   IO p/ reveals, anti-flicker por chave vista (like/sync nao
   reanima). Reduced-motion: nem liga. Isolado, nao toca
   login/sync/feed. */
(function () {
  "use strict";
  try {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };

    /* --- progresso + voltar ao topo --- */
    var bar = document.createElement("div");
    bar.className = "fx49-progress"; bar.setAttribute("aria-hidden", "true");
    document.body.appendChild(bar);
    var topBtn = document.createElement("button");
    topBtn.type = "button"; topBtn.className = "fx49-top";
    topBtn.setAttribute("aria-label", "Voltar ao topo");
    var flower = document.createElement("span");
    flower.className = "fx49-flower"; flower.textContent = "🌻";
    flower.setAttribute("aria-hidden", "true");
    topBtn.appendChild(flower);
    document.body.appendChild(topBtn);
    topBtn.addEventListener("click", function () {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    var sky = document.querySelector(".sky-svg");
    var docH = 1, lastY = window.scrollY || 0, accDown = 0, accUp = 0, tick = false;
    var measure = function () {
      docH = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    };
    measure();

    var frame = function (ev) {
      tick = false;
      if (ev && ev.resize) measure();
      var y = ev ? ev.y : (window.scrollY || 0);
      var p = clamp(y / docH, 0, 1);
      bar.style.transform = "scaleX(" + p.toFixed(4) + ")";
      bar.classList.toggle("on", y > 40);
      topBtn.classList.toggle("on", y > 900);
      if (y > 900) flower.style.transform = "rotate(" + (p * 540).toFixed(1) + "deg)";
      if (sky) {
        sky.style.transform = "translate3d(0," + (-p * 34).toFixed(1) +
          "px,0) rotate(" + (p * 5 - 2.5).toFixed(2) + "deg) scale(1.06)";
      }
      /* chrome encolhe descendo, volta subindo (com folga anti-tremida) */
      var dy = y - lastY; lastY = y;
      if (dy > 0) { accDown += dy; accUp = 0; } else if (dy < 0) { accUp -= dy; accDown = 0; }
      var root = document.documentElement;
      if (y < 420 || accUp > 26) root.classList.remove("fx49-compact");
      else if (accDown > 80 && y > 620) root.classList.add("fx49-compact");
    };
    FxSched.add(frame, { resize: true });
    frame();

    /* --- stagger reveal com anti-flicker --- */
    if (!("IntersectionObserver" in window)) return;
    var seen = new Set();
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add("fx49-in"); io.unobserve(e.target); }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -4% 0px" });
    var chatBox = document.getElementById("chatMessages");
    var ioChat = chatBox ? new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add("fx49-in"); ioChat.unobserve(e.target); }
      });
    }, { root: chatBox, threshold: 0.1 }) : null;

    var keyOf = function (el) {
      var img = el.querySelector("img");
      var src = img ? (img.getAttribute("src") || "") : "";
      return el.className.split(" ")[0] + "|" +
        (src ? src.length + ":" + src.slice(0, 40) : el.textContent.trim().slice(0, 48));
    };
    var SEL = ".story-bubble,.search-thumb,.ig-hl,.cfg-row";
    var scan = function () {
      document.querySelectorAll(SEL).forEach(function (el, i) {
        if (el.dataset.fx49) return;
        el.dataset.fx49 = "1";
        var k = keyOf(el);
        if (seen.has(k)) return; /* re-render: entra assentado, sem piscar */
        seen.add(k);
        if (seen.size > 600) seen.delete(seen.values().next().value);
        el.style.setProperty("--fx49-d", ((i % 9) * 45) + "ms");
        el.classList.add("fx49-rv");
        io.observe(el);
      });
      if (chatBox && ioChat) {
        chatBox.querySelectorAll(".chat-msg").forEach(function (el) {
          if (el.dataset.fx49) return;
          el.dataset.fx49 = "1";
          var k = "chat|" + el.textContent.trim().slice(0, 64);
          if (seen.has(k)) return;
          seen.add(k);
          el.classList.add("fx49-rv");
          ioChat.observe(el);
        });
      }
      measure(); /* altura mudou com conteudo novo */
    };
    var scanQueued = false;
    var queueScan = function () {
      if (scanQueued) return; scanQueued = true;
      requestAnimationFrame(function () { scanQueued = false; scan(); });
    };
    if ("MutationObserver" in window) {
      ["storyBar", "gallery", "profileContent", "igHighlights", "chatMessages"]
        .forEach(function (id) {
          var host = document.getElementById(id);
          if (host) new MutationObserver(queueScan)
            .observe(host, { childList: true, subtree: id === "profileContent" });
        });
    }
    scan();
  } catch (e) { /* decorativo: nunca quebra o app */ }
})();
