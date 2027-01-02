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
      req.onsuccess = () => { const db = req.result;
        db.onversionchange = () => { try { db.close(); } catch (e) {} dbPromise = null; };
        db.onclose = () => { dbPromise = null; };
        resolve(db); };
      req.onerror = () => { dbPromise = null; reject(req.error); };
      req.onblocked = () => { dbPromise = null; reject(new Error("banco local bloqueado")); };
    });
  }
  return dbPromise;
}
/* v76: conexão IndexedDB pode fechar (InvalidStateError, código 11) com o
   app aberto; toda operação tenta de novo uma vez com conexão nova. */
async function idbRetry(fn) {
  try { return await fn(await openDB()); }
  catch (e) {
    dbPromise = null;
    return fn(await openDB());
  }
}
async function idbAll() {
  return idbRetry((db) => new Promise((resolve, reject) => {
    let req;
    try { req = db.transaction(STORE, "readonly").objectStore(STORE).getAll(); }
    catch (e) { reject(e); return; }
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  }));
}
async function idbPut(item) {
  return idbRetry((db) => new Promise((resolve, reject) => {
    let tx;
    try { tx = db.transaction(STORE, "readwrite"); tx.objectStore(STORE).put(item); }
    catch (e) { reject(e); return; }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("gravação local abortada"));
  }));
}
async function idbDelete(id) {
  return idbRetry((db) => new Promise((resolve, reject) => {
    let tx;
    try { tx = db.transaction(STORE, "readwrite"); tx.objectStore(STORE).delete(id); }
    catch (e) { reject(e); return; }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  }));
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
/* v116 — os 20 itens: estado só local (UI), nada vai p/ sync/payload */
let itemsCarregados = false;
const filtros20 = { tipo: "", autor: "", fav: false, mes: "", ordem: "recentes" };
let selectMode20 = false; const selected20 = new Set();
function debounce20(fn, ms) { let t = null; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
const trava20 = new Map();
function podeAcao20(chave, ms) { const agora = Date.now(); if (agora - (trava20.get(chave) || 0) < (ms || 80)) return false; trava20.set(chave, agora); return true; }
function renderLista20(container, itens, criar, vazioTexto) {
  container.innerHTML = "";
  if (!itens.length) { const p = document.createElement("p"); p.className = "vinte-empty"; p.textContent = vazioTexto; container.appendChild(p); return; }
  const ul = document.createElement("ul"); ul.className = "vinte-lista";
  itens.forEach((item) => { const li = document.createElement("li"); li.appendChild(criar(item)); ul.appendChild(li); });
  container.appendChild(ul);
}
let publishType = "photo";
let lightboxList = [], lightboxIndex = 0;
let pendingFiles = [], storyFile = null, pendingCarouselId = "";
let pendingLocation = null; // {lat,lng} opcional, só com permissão
let profile = { role: null }; // "Vitor" | "Lenara" (vem do e-mail do login)
let authorized = false; // só abre com login Google de e-mail autorizado
/* v78: sessão autorizada NÃO abre sozinha — o gate fica travado até o
   toque em "Entrar" (#gateEnterBtn). authorized continua valendo para o
   sync interno; gateEntered é quem libera a UI (render/chat/backup/push). */
let gateEntered = false;
let gateAuthEmail = ""; // e-mail autorizado atual (detecta troca de conta)
let gateEnteredEmail = ""; // e-mail de quem já tocou em Entrar
/* v60: alvo de "Responder" (um só no app inteiro; mora fora do DOM para
   sobreviver a render/patch) e fileira de reações aberta (idem). */
let commentReplyTo = null; // { postId, parentId, replyToId, replyAuthor }
let openReactionFor = null; // id do comentário com a fileira de reações aberta
async function saveProfile() { await metaPut("perfil", profile); }


function uid() { return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10); }
function vibrate(ms) { try { navigator.vibrate && navigator.vibrate(ms || 12); } catch (e) {} }
function todayLocal() { // data local, não UTC (correção Claude)
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
/* v76: poesia de dia futuro nunca aparece fora do cartão
   (feed/busca/perfil/notificações/backup/exportação).
   v82: compara com hoje em America/Cuiaba (dataCuiaba), não com o
   fuso do aparelho — celular em fuso adiantado não antecipa a
   poesia de amanhã, e as 365 pré-publicadas ficam escondidas. */
function poesiaFutura(i) {
  const m = /^poesia-(\d{4}-\d{2}-\d{2})$/.exec(String((i && i.id) || ""));
  return !!m && m[1] > (typeof dataCuiaba === "function" ? dataCuiaba() : todayLocal());
}
/* v76: conserta texto gravado com codificação dupla (ex.: "ÃMU" -> "AMU" com acento). */
function fixMojibake(t) {
  const s0 = String(t || "");
  if (!/[ÃÂ]/.test(s0)) return s0;
  try {
    const bytes = Uint8Array.from([...s0].map((c) => c.charCodeAt(0) & 0xff));
    const fixed = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return fixed.includes("\uFFFD") ? s0 : fixed;
  } catch (e) { return s0; }
}
let snackTimer = null;
const snackFila = [];
function snackbar(msg, ms) {
  const el = $("snackbar");
  if (!el) return;
  /* v97: fila FIFO (máx. 3) — um toast não sobrescreve o anterior */
  if (!el.hidden && el.textContent && el.textContent !== msg) {
    if (snackFila.length < 3) snackFila.push([msg, ms]);
    return;
  }
  el.textContent = msg; el.hidden = false;
  const fechar = () => {
    el.hidden = true; clearTimeout(snackTimer);
    const prox = snackFila.shift();
    if (prox) snackbar(prox[0], prox[1]);
  };
  el.onclick = fechar;
  clearTimeout(snackTimer);
  snackTimer = setTimeout(fechar, ms || 4200);
}
function esc(s) { const d = document.createElement("div"); d.textContent = s || ""; return d.innerHTML.replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }
/* v59 segurança: mídia sincronizada só data: validado (sem tracker externo) */
const SAFE_IMG_RE = /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const safeImgUrl = (v) => (typeof v === "string" && SAFE_IMG_RE.test(v)) ? v : "";
function safeSpotifyUrl(u) { try { const x = new URL(u); return x.protocol === "https:" && x.hostname === "open.spotify.com" ? x.href : ""; } catch (e) { return ""; } }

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
/* v57: canvas é liberado (0×0) logo após gerar o JPEG. No iOS Safari a
   memória total de canvas é limitada e o GC demora: a escada de
   tamanho/qualidade criava até 20 canvas por foto e, num carrossel de
   10, o getContext/toDataURL começava a falhar ("local/canvas").
   Agora: um canvas por tamanho, várias qualidades nele, e liberado. */
function freeCanvas(c) { try { c.width = 0; c.height = 0; } catch (e) {} }
function drawToCanvas(source, maxSide) {
  const w = source.width || source.naturalWidth, h = source.height || source.naturalHeight;
  if (!w || !h) throw erroLocal("local/decode", "imagem sem tamanho");
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) { freeCanvas(canvas); throw erroLocal("local/canvas", "canvas indisponível"); }
  ctx.fillStyle = "#fff8e6"; // PNG transparente não vira fundo preto
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}
function canvasToJpeg(canvas, quality) {
  const out = canvas.toDataURL("image/jpeg", quality);
  if (!out || out.length < 1000 || out.indexOf("data:image/jpeg") !== 0)
    throw erroLocal("local/canvas", "não consegui gerar a foto reduzida");
  return out;
}
function drawToDataUrl(source, maxSide, quality) {
  const canvas = drawToCanvas(source, maxSide);
  try { return canvasToJpeg(canvas, quality); } finally { freeCanvas(canvas); }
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
/* v64 (ordem do General: foto não perde qualidade): foto principal +
   miniatura da MESMA decodificação, no MÁXIMO que um documento do
   Firestore (1 MiB) guarda sem custo: principal até 880 mil caracteres
   de texto (~660 KB de JPEG) + miniatura até 60 mil = 940 mil, abaixo
   do teto de mídia das regras (950 mil) e do documento com legenda.
   Escada: maior lado primeiro (até 3200 px, sem ampliar foto menor),
   qualidade alta primeiro (0.92 → 0.82); só desce de lado/qualidade o
   necessário para caber. Antes: teto de 1400 px/q0.82 em ~700 mil —
   foto de celular perdia resolução à toa, sobrando espaço no doc.
   Limite real restante: original acima disso (ex.: 4032 px/4 MB) não
   cabe inteiro num documento; guardar o original exigiria partes
   (chunks) em coleção nova, que as regras publicadas negam — fica
   para rodada própria com publicação das regras no console. */
const PHOTO_MAX_CHARS = 880 * 1024;
const THUMB_MAX_CHARS = 60 * 1024;
async function photoToDataUrls(file) {
  let source = null;
  try {
    source = await decodeImage(file);
    let dataUrl = "";
    const sides = [3200, 2560, 2304, 2048, 1920, 1792, 1600, 1400, 1200, 1000, 800, 640];
    const qualities = [0.92, 0.9, 0.88, 0.86, 0.84, 0.82];
    outer: for (const side of sides) {
      const canvas = drawToCanvas(source, side);
      try {
        for (const q of qualities) {
          dataUrl = canvasToJpeg(canvas, q);
          if (dataUrl.length <= PHOTO_MAX_CHARS) break outer;
        }
      } finally { freeCanvas(canvas); }
    }
    /* Foto extremamente detalhada que nem em 640 px/q0.82 coube:
       desce a qualidade no menor lado antes de desistir. */
    if (dataUrl.length > PHOTO_MAX_CHARS) {
      const canvas = drawToCanvas(source, 640);
      try {
        for (const q of [0.72, 0.62, 0.5, 0.4]) {
          dataUrl = canvasToJpeg(canvas, q);
          if (dataUrl.length <= PHOTO_MAX_CHARS) break;
        }
      } finally { freeCanvas(canvas); }
    }
    if (dataUrl.length > PHOTO_MAX_CHARS)
      throw erroLocal("local/too-large", "foto grande demais mesmo reduzida");
    /* Miniatura só para grade/busca/bolha (retina ~3x de ~130 px):
       480 px/q0.8; feed, carrossel, boas-vindas, lightbox e story
       usam a foto cheia (mediaSrc), nunca esta. */
    let thumb = drawToDataUrl(source, 480, 0.8);
    if (thumb.length > THUMB_MAX_CHARS) thumb = drawToDataUrl(source, 360, 0.72);
    if (thumb.length > THUMB_MAX_CHARS) thumb = drawToDataUrl(source, 240, 0.6);
    if (thumb.length > THUMB_MAX_CHARS) thumb = ""; // a foto principal basta
    return { dataUrl, thumb };
  } catch (e) {
    if (e && e.code) throw e;
    throw erroLocal("local/decode", "imagem inválida");
  } finally { if (source && source.close) source.close(); }
}
function mensagemErroPublicar(e, idx, total, file) {
  const code = String((e && (e.code || e.name)) || "desconhecido");
  /* v70: vídeo tem mensagens próprias (limite, conversão, cancelado) */
  if (file && isVideoFile(file)) {
    if (code === "local/video-long") return e.message + " (código: " + code + ")";
    return (total > 1 ? "Vídeo " + (idx + 1) + " de " + total + ": " : "") + mensagemErroVideo(e);
  }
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
  /* v70: vídeo NUNCA vai para <img> — aqui só a capa (thumb); o arquivo
     toca por videoSrc() num <video>. */
  if (item.mediaType === "video") return safeImgUrl(item.thumb);
  const d = safeImgUrl(item.dataUrl); if (d) return d;
  if (item.blob) { if (!item._objUrl) item._objUrl = URL.createObjectURL(item.blob); return item._objUrl; }
  return safeImgUrl(item.thumb);
}
/* v64: miniatura (mediaThumbSrc) SÓ em grade/busca/perfil, bolha de
   story, destaques e notificações. Feed, carrossel e boas-vindas são
   tela cheia/largura total e usam a foto cheia (mediaSrc) — antes
   usavam a miniatura de 360 px esticada, a maior perda visível. */
function mediaThumbSrc(item) {
  return safeImgUrl(item.thumb) || mediaSrc(item);
}
/* v61 (P0): mime gravado/sincronizado sem parâmetros — a regra do
   Firestore só aceita tipo/subtipo, e "audio/webm;codecs=opus" era
   recusado e travava a fila. Vale para o campo mime e para o
   mediatype do dataUrl. */
function cleanMime(m) {
  const base = String(m || "").split(";")[0].trim().toLowerCase();
  const syn = { "audio/mp3": "audio/mpeg", "audio/x-m4a": "audio/mp4", "audio/m4a": "audio/mp4",
    "image/jpg": "image/jpeg", "image/pjpeg": "image/jpeg", "application/x-pdf": "application/pdf", "text/x-markdown": "text/markdown" };
  return syn[base] || base;
}
function cleanDataUrlMime(u) {
  if (typeof u !== "string") return u;
  return u.replace(/^data:([^;,]+);[^,]*;base64,/, "data:$1;base64,")
    .replace(/^data:([^;,]+);codecs=[^,]*,/, "data:$1,");
}
/* Regra 703: lista fechada do mimeOk()/cabecaOk() (firestore.rules).
   mime gravado e cabeça do dataUrl precisam ser IGUAIS e estar na
   lista, senão a gravação é recusada e trava a fila. */
const MIME_REGRA_RE = /^(image\/(jpeg|jpg|png|webp|gif)|audio\/(mp4|aac|webm|ogg|mpeg|x-m4a)|video\/(mp4|webm)|application\/(pdf|msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document|vnd\.ms-excel|vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|vnd\.ms-powerpoint|vnd\.openxmlformats-officedocument\.presentationml\.presentation|zip|x-zip-compressed|octet-stream|json)|text\/(plain|markdown|csv))$/;
/* Casa mime × dataUrl sem mexer nos bytes: vale a cabeça do dataUrl
   se estiver na lista; senão o mime normalizado (informado ou da
   cabeça, ex.: audio/mp3→audio/mpeg) reescrevendo a cabeça; se
   nenhum estiver, octet-stream casado. Sinônimo da lista
   (audio/x-m4a, image/jpg) vira o canônico (audio/mp4, image/jpeg)
   nos DOIS lados, porque o sync normaliza o campo mime ao enviar e
   o par descasaria de novo. Vídeo com dataUrl não é manifesto
   (manifesto tem dataUrl "") e o videoOk() o recusaria fora dele:
   aqui ele cai no octet-stream. Sem dataUrl, mime fora da lista
   limpa para "" (a regra aceita) e o de vídeo fica p/ o manifesto. */
function casarMimeDataUrl(mime, dataUrl) {
  const u = typeof dataUrl === "string" ? dataUrl : "";
  if (!u) {
    const m = cleanMime(mime);
    return { mime: MIME_REGRA_RE.test(m) ? m : "", dataUrl: "" };
  }
  const cab = u.match(/^data:([^;,]*)(;[^,]*)?,/);
  if (!cab || !/;base64$/i.test(cab[2] || "")) return { mime: cleanMime(mime), dataUrl: u };
  const cabeca = cab[1].trim().toLowerCase();
  const aceito = (m) => MIME_REGRA_RE.test(m) && !m.startsWith("video/");
  let final = "";
  if (aceito(cabeca)) final = cleanMime(cabeca);
  else if (aceito(cleanMime(mime))) final = cleanMime(mime);
  else if (aceito(cleanMime(cabeca))) final = cleanMime(cabeca);
  else final = "application/octet-stream";
  return { mime: final, dataUrl: "data:" + final + ";base64," + u.slice(cab[0].length) };
}
/* v61: legenda até 1000 (limite da regra). Acima disso NÃO salva nem
   corta em silêncio: avisa e mantém o texto para a pessoa encurtar. */
const CAPTION_MAX = 1000;
function captionOk(v) {
  if (String(v || "").length <= CAPTION_MAX) return true;
  snackbar("Legenda longa demais (máx. " + CAPTION_MAX + " caracteres) — encurte um pouco e tente de novo. Não salvei nada.", 7000);
  return false;
}
/* maxlength + aviso ao bater no limite (sem truncar calado). */
function bindCaptionLimit(id) {
  const el = $(id);
  if (!el || el.dataset.captionLimit) return;
  el.dataset.captionLimit = "1";
  el.maxLength = CAPTION_MAX;
  let avisou = false;
  el.addEventListener("input", () => {
    if (el.value.length >= CAPTION_MAX) {
      if (!avisou) { avisou = true; snackbar("Legenda no limite de " + CAPTION_MAX + " caracteres 🌻", 5000); }
    } else avisou = false;
  });
}
/* v61: erro por item da fila, visível onde o item aparece (feed, chat,
   comentário). Tocar limpa o bloqueio e tenta enviar de novo. */
function syncBlocked(item) {
  return !!(item && item.pendingSync && (item.syncState === "blocked" || item.syncLastErrorCode));
}
async function retrySyncItems(list) {
  const ids = new Set((list || []).map((i) => i && i.id).filter(Boolean));
  let n = 0;
  for (const item of items) {
    if (!ids.has(item.id) || !item.pendingSync) continue;
    item.syncState = ""; item.syncLastErrorCode = "";
    item.syncNextRetryAt = 0; item.syncAttempts = 0; delete item.syncBlockedVer;
    delete item.syncQuarantine; /* v109: resíduo da quarentena v107 */
    /* item antigo bloqueado pelo mime com codecs: normaliza antes de reenviar */
    if (item.mime) item.mime = cleanMime(item.mime);
    if (item.dataUrl) item.dataUrl = cleanDataUrlMime(item.dataUrl);
    try { await idbPut(item); n++; } catch (e) { /* segue: flush tenta mesmo assim */ }
  }
  render(); renderChat();
  if (window.GaleriaSync) GaleriaSync.flush();
  snackbar(navigator.onLine === false
    ? "Sem internet agora — tento enviar de novo ao reconectar 🌻"
    : "Tentando enviar de novo… 🌻");
  return n;
}
function syncRetryBadge(list) {
  const blocked = (list || []).filter(syncBlocked);
  if (!blocked.length) return null;
  const b = document.createElement("button");
  b.type = "button"; b.className = "sync-retry-badge";
  b.textContent = "⚠️ não enviou — tocar para tentar de novo";
  b.setAttribute("aria-label", "Não enviou. Tocar para tentar de novo.");
  b.style.cssText = "display:block;margin:6px 12px;padding:6px 10px;border:1px solid currentColor;" +
    "border-radius:999px;background:transparent;color:inherit;font:inherit;font-size:.82em;cursor:pointer;text-align:left";
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    b.disabled = true; b.textContent = "Tentando de novo…";
    retrySyncItems(blocked);
  });
  return b;
}

/* ---------------- v70: vídeo (feed, story e chat) ----------------
   Limite honesto: até 60 s e arquivo final até ~12 MB (20 pedaços de
   600 mil bytes, ver firebase-sync.js). MP4/WebM dentro do limite sobe
   ORIGINAL (qualidade máxima); maior, .mov/HEVC ou outro formato é
   convertido no aparelho (canvas ≤1280 px + MediaRecorder, em tempo
   real: leva o tempo do vídeo). Capa (thumb JPEG ≤60 mil) é o que
   feed/grade/story/chat mostram — o vídeo só baixa quando tocam ▶. */
const VIDEO_MAX_MS = 60000;
const VIDEO_CHUNK_BYTES = 600000; // = firebase-sync.js (spec v70 confere)
const VIDEO_MAX_CHUNKS = 20;
const VIDEO_MAX_BYTES = VIDEO_CHUNK_BYTES * VIDEO_MAX_CHUNKS; // 12.000.000
const VIDEO_TARGET_BYTES = 10 * 1000 * 1000; // alvo da conversão (folga p/ o encoder)
const VIDEO_MAX_SIDE = 1280;
const VIDEO_LIMIT_TEXT = "até 60 segundos e ~12 MB";
const VIDEO_EXT = /\.(mp4|m4v|mov|qt|webm|3gp)$/i;
const isVideoFile = (f) => !!f && ((f.type || "").startsWith("video/") || VIDEO_EXT.test(f.name || ""));
function fmtDur(ms) {
  const s = Math.max(0, Math.round((ms || 0) / 1000));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
function durFalada(ms) {
  const s = Math.max(1, Math.round((ms || 0) / 1000));
  return s < 60 ? s + (s === 1 ? " segundo" : " segundos") : Math.floor(s / 60) + " min " + (s % 60) + " s";
}
/* Fonte tocável: só o blob local (original de quem postou ou baixado). */
/* URL blob: guardada fora do item (Map) para nunca ir ao IndexedDB —
   depois de recarregar, uma blob: antiga não vale mais. */
const videoObjUrls = new Map();
function videoSrc(item) {
  if (!item || !item.blob) return "";
  const atual = videoObjUrls.get(item.id);
  if (atual && atual.blob === item.blob) return atual.url;
  if (atual) { try { URL.revokeObjectURL(atual.url); } catch (e) {} }
  const url = URL.createObjectURL(item.blob);
  videoObjUrls.set(item.id, { blob: item.blob, url });
  return url;
}
function soltarObjUrl(item) {
  const atual = item && videoObjUrls.get(item.id);
  if (atual) { try { URL.revokeObjectURL(atual.url); } catch (e) {} videoObjUrls.delete(item.id); }
}
function esperarEvento(el, ok, ms, iniciar) {
  return new Promise((resolve, reject) => {
    let t = null;
    const fim = (fn, v) => { clearTimeout(t); el.removeEventListener(ok, onOk); el.removeEventListener("error", onErr); fn(v); };
    const onOk = () => fim(resolve);
    const onErr = () => fim(reject, erroLocal("local/video-decode", "vídeo ilegível neste aparelho"));
    el.addEventListener(ok, onOk); el.addEventListener("error", onErr);
    t = setTimeout(() => fim(reject, erroLocal("local/video-decode", "vídeo não abriu a tempo")), ms);
    if (iniciar) iniciar();
  });
}
async function irParaQuadro(v, t) {
  if (Math.abs(v.currentTime - t) > 0.01) await esperarEvento(v, "seeked", 8000, () => { v.currentTime = t; });
  /* sem esperar o quadro ser apresentado, a capa sai preta no iOS */
  if (v.requestVideoFrameCallback) {
    await new Promise((res) => { const to = setTimeout(res, 350); v.requestVideoFrameCallback(() => { clearTimeout(to); res(); }); });
  }
}
function quadroDoVideo(v, maxSide) {
  const w = v.videoWidth, h = v.videoHeight;
  if (!w || !h) throw erroLocal("local/video-decode", "vídeo sem imagem");
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(2, Math.round(w * scale)); c.height = Math.max(2, Math.round(h * scale));
  const ctx = c.getContext("2d");
  if (!ctx) { freeCanvas(c); throw erroLocal("local/canvas", "canvas indisponível"); }
  ctx.fillStyle = "#0d1a36"; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(v, 0, 0, c.width, c.height); // orientação de exibição (rotação já aplicada)
  return c;
}
function luminanciaMedia(c) {
  try {
    const ctx = c.getContext("2d"), { data } = ctx.getImageData(0, 0, c.width, c.height);
    let soma = 0, n = 0;
    for (let i = 0; i < data.length; i += 4 * 16) { soma += data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114; n++; }
    return n ? soma / n : 0;
  } catch (e) { return 255; }
}
/* Capa: quadro em ~0,5–1 s; quadro quase preto tenta 25% e 50% da duração. */
async function capaDoVideo(v, durS) {
  const tempos = [Math.min(0.8, durS / 2), durS * 0.25, durS * 0.5].map((t) => Math.max(0, Math.min(t, Math.max(0, durS - 0.05))));
  let melhor = null;
  for (const t of tempos) {
    try { await irParaQuadro(v, t); } catch (e) { continue; }
    const c = quadroDoVideo(v, 480);
    const lum = luminanciaMedia(c);
    if (!melhor || lum > melhor.lum) { if (melhor) freeCanvas(melhor.c); melhor = { c, lum }; } else freeCanvas(c);
    if (lum > 18) break;
  }
  if (!melhor) throw erroLocal("local/video-decode", "não consegui tirar a capa do vídeo");
  try {
    for (const [side, q] of [[480, 0.8], [360, 0.72], [240, 0.6]]) {
      let c = melhor.c;
      if (side < 480) { c = document.createElement("canvas"); const s = side / Math.max(melhor.c.width, melhor.c.height);
        c.width = Math.max(2, Math.round(melhor.c.width * s)); c.height = Math.max(2, Math.round(melhor.c.height * s));
        c.getContext("2d").drawImage(melhor.c, 0, 0, c.width, c.height); }
      try { const out = canvasToJpeg(c, q); if (out.length <= THUMB_MAX_CHARS) return out; }
      finally { if (c !== melhor.c) freeCanvas(c); }
    }
  } finally { freeCanvas(melhor.c); }
  throw erroLocal("local/video-decode", "capa do vídeo grande demais");
}
/* Sonda: duração, dimensões e capa via <video> + canvas. Duração
   Infinity (WebM do MediaRecorder) é resolvida com seek forçado. */
async function sondarVideo(file) {
  const url = URL.createObjectURL(file);
  const v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.setAttribute("playsinline", ""); v.preload = "auto";
  try {
    await esperarEvento(v, "loadeddata", 15000, () => { v.src = url; });
    let dur = v.duration;
    if (!Number.isFinite(dur)) {
      await new Promise((res) => {
        const to = setTimeout(res, 4000);
        const dc = () => { if (Number.isFinite(v.duration)) { clearTimeout(to); v.removeEventListener("durationchange", dc); res(); } };
        v.addEventListener("durationchange", dc); v.currentTime = 1e101;
      });
      dur = v.duration;
      try { await irParaQuadro(v, 0); } catch (e) {}
    }
    if (!Number.isFinite(dur) || dur <= 0) throw erroLocal("local/video-decode", "vídeo sem duração legível");
    if (!v.videoWidth || !v.videoHeight) throw erroLocal("local/video-decode", "vídeo sem imagem");
    const info = { durationMs: Math.round(dur * 1000), width: v.videoWidth, height: v.videoHeight, thumb: "" };
    if (info.durationMs > VIDEO_MAX_MS + 500) return info; // recusado antes de gastar com capa
    info.thumb = await capaDoVideo(v, dur);
    return info;
  } finally {
    try { v.removeAttribute("src"); v.load(); } catch (e) {}
    URL.revokeObjectURL(url);
  }
}
/* Recusa honesta ANTES de gravar qualquer coisa (null = aceito). */
function videoRecusado(file, info) {
  if (!file || !file.size) return "Esse vídeo está vazio — nada foi publicado.";
  if (info && info.durationMs > VIDEO_MAX_MS + 500)
    return "Esse vídeo tem " + fmtDur(info.durationMs) + " — o limite é " + VIDEO_LIMIT_TEXT + ". Corte um pedaço no app de fotos e tente de novo 🌻 Nada foi publicado.";
  return null;
}
function videoPassaDireto(file, info) {
  const m = cleanMime(file.type);
  return (m === "video/mp4" || m === "video/webm") && file.size <= VIDEO_MAX_BYTES && info.durationMs <= VIDEO_MAX_MS + 500;
}
function mimeGravador() {
  if (!window.MediaRecorder || typeof MediaRecorder.isTypeSupported !== "function") return "";
  return ["video/mp4;codecs=avc1.42E01F,mp4a.40.2", "video/mp4;codecs=avc1,mp4a.40.2", "video/mp4",
    "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
    .find((m) => { try { return MediaRecorder.isTypeSupported(m); } catch (e) { return false; } }) || "";
}
/* Conversão no aparelho (tempo real). Áudio por Web Audio sem ligar na
   saída (o preparo não toca alto). Travou/cancelou/estourou = erro e
   NADA é publicado; nunca sobe vídeo cortado. */
async function converterVideo(file, info, onProgress, ctrl) {
  const mime = mimeGravador();
  const canvasOk = typeof HTMLCanvasElement !== "undefined" && "captureStream" in HTMLCanvasElement.prototype;
  if (!mime || !canvasOk) throw erroLocal("local/video-convert", "este aparelho não converte vídeo");
  const durS = info.durationMs / 1000;
  const scale = Math.min(1, VIDEO_MAX_SIDE / Math.max(info.width, info.height));
  const W = Math.max(2, Math.round(info.width * scale / 2) * 2), H = Math.max(2, Math.round(info.height * scale / 2) * 2);
  const audioBps = durS <= 30 ? 96000 : 64000;
  const videoBps = Math.round(Math.max(500000, Math.min(2500000, Math.min(2600000, VIDEO_TARGET_BYTES * 8 / Math.max(1, durS)) - audioBps)));
  const url = URL.createObjectURL(file);
  const v = document.createElement("video");
  v.playsInline = true; v.setAttribute("playsinline", ""); v.preload = "auto";
  const canvas = document.createElement("canvas"); canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  let ac = null, stream = null, rec = null, raf = 0, lock = null;
  try {
    await esperarEvento(v, "loadeddata", 15000, () => { v.src = url; });
    stream = canvas.captureStream(30);
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      ac = new AC();
      const dest = ac.createMediaStreamDestination();
      ac.createMediaElementSource(v).connect(dest); // NÃO conecta em ac.destination
      dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
      if (ac.state === "suspended") await ac.resume().catch(() => {});
    } catch (e) { v.muted = true; ctrl.semSom = true; /* v76: avisa, nunca perde som em silêncio */ }
    try { if (navigator.wakeLock) lock = await navigator.wakeLock.request("screen"); } catch (e) {}
    const partes = []; let bytes = 0;
    rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: videoBps, audioBitsPerSecond: audioBps });
    const parou = new Promise((resolve, reject) => {
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size) { partes.push(e.data); bytes += e.data.size; }
        if (bytes > VIDEO_MAX_BYTES && rec.state !== "inactive") { ctrl.erro = erroLocal("local/video-big", "vídeo convertido passou do limite"); rec.stop(); }
      };
      rec.onstop = () => resolve();
      rec.onerror = () => reject(erroLocal("local/video-convert", "o gravador do aparelho falhou"));
    });
    const desenhar = () => {
      try { ctx.drawImage(v, 0, 0, W, H); } catch (e) {}
      if (onProgress) onProgress(Math.min(1, v.currentTime / Math.max(0.1, durS)));
      if (rec && rec.state === "recording") raf = v.requestVideoFrameCallback ? v.requestVideoFrameCallback(desenhar) : requestAnimationFrame(desenhar);
    };
    let ultimo = -1, parado = 0;
    const vigia = setInterval(() => {
      if (ctrl.cancelado && !ctrl.erro) ctrl.erro = erroLocal("local/cancelled", "cancelado");
      if (Math.abs(v.currentTime - ultimo) < 0.01 && !v.ended) parado += 500; else parado = 0;
      ultimo = v.currentTime;
      if (parado >= 4000 && !ctrl.erro) ctrl.erro = erroLocal("local/video-stall", "o preparo travou (app em segundo plano?)");
      if (ctrl.erro && rec.state !== "inactive") rec.stop();
    }, 500);
    v.addEventListener("ended", () => { if (rec.state !== "inactive") rec.stop(); }, { once: true });
    rec.start(1000);
    desenhar();
    try { await v.play(); } catch (e) {
      v.muted = true; // autoplay com som barrado: ao menos a imagem
      try { await v.play(); } catch (e2) { ctrl.erro = erroLocal("local/video-convert", "não consegui reproduzir o vídeo para converter"); rec.stop(); }
    }
    await parou;
    clearInterval(vigia);
    if (ctrl.erro) throw ctrl.erro;
    const blob = new Blob(partes, { type: cleanMime(mime) });
    if (!blob.size) throw erroLocal("local/video-convert", "conversão vazia");
    if (blob.size > VIDEO_MAX_BYTES) throw erroLocal("local/video-big", "vídeo convertido passou do limite");
    return { blob, mime: cleanMime(mime), converted: true, semSom: !!ctrl.semSom };
  } finally {
    try { if (v.cancelVideoFrameCallback) v.cancelVideoFrameCallback(raf); else cancelAnimationFrame(raf); } catch (e) {}
    try { v.pause(); v.removeAttribute("src"); v.load(); } catch (e) {}
    try { if (stream) stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
    try { if (ac) ac.close(); } catch (e) {}
    try { if (lock) lock.release(); } catch (e) {}
    freeCanvas(canvas); URL.revokeObjectURL(url);
  }
}
/* Original quando dá (qualidade máxima); senão converte. */
async function videoTemLocalizacao(file) {
  try {
    const buf = new Uint8Array(await file.slice(0, Math.min(file.size, 2 * 1024 * 1024)).arrayBuffer());
    const txt = new TextDecoder("latin1").decode(buf);
    return /\u00a9xyz|com\.apple\.quicktime\.location|GPSLatitude|GPSLongitude/.test(txt);
  } catch (e) { return false; }
}
async function prepararVideo(file, info, onProgress, ctrl) {
  /* v76: original com localização embutida é convertido (metadados fora). */
  if (videoPassaDireto(file, info) && !(await videoTemLocalizacao(file)))
    return { blob: file, mime: cleanMime(file.type), converted: false };
  const prep = await converterVideo(file, info, onProgress, ctrl || {});
  if (prep.semSom) snackbar("⚠️ Este aparelho converteu o vídeo sem som. Confira antes de publicar.", 8000);
  return prep;
}
/* Campos do item de vídeo (manifesto + blob local, que não sincroniza). */
function videoCampos(prep, info) {
  return { mediaType: "video", dataUrl: "", thumb: info.thumb || "", mime: prep.mime,
    durationMs: Math.min(VIDEO_MAX_MS, info.durationMs || 0), fileSize: prep.blob.size, fileName: "",
    blob: prep.blob, videoChunks: Math.ceil(prep.blob.size / VIDEO_CHUNK_BYTES), videoReady: false, videoUploaded: 0 };
}
function mensagemErroVideo(e) {
  const code = String((e && (e.code || e.name)) || "desconhecido");
  const map = {
    "local/video-decode": "Não consegui abrir esse vídeo neste aparelho (formato não suportado aqui). Tente outro arquivo ou grave de novo 🌻",
    "local/video-convert": "Este aparelho não conseguiu converter o vídeo. Tente um MP4 de até 60 s e ~12 MB (no iPhone: Ajustes → Câmera → Formatos → Mais Compatível).",
    "local/video-big": "Mesmo convertido, o vídeo passou de ~12 MB. Tente um vídeo mais curto.",
    "local/video-stall": "O preparo do vídeo parou (app foi para segundo plano?). Deixe o app aberto nesta tela e tente de novo.",
    "local/cancelled": "Cancelado — nada desse vídeo foi publicado.",
    "local/too-large": "O vídeo passou do limite de " + VIDEO_LIMIT_TEXT + ".",
    "QuotaExceededError": "O armazenamento deste aparelho está cheio, então não guardei o vídeo. Apague algo e tente de novo.",
    "video/sem-sync": "Entre com a conta do casal para baixar este vídeo.",
    "video/manifesto": "Este vídeo ainda não terminou de subir no outro aparelho (ou está incompleto). Tente mais tarde 🌻",
    "video/chunk-faltando": "O vídeo não está inteiro na nuvem (pode ter sido apagado ou não terminou de subir).",
    "video/chunk-corrompido": "Um pedaço do vídeo veio corrompido. Tente de novo.",
    "video/tamanho": "O vídeo veio incompleto. Tente de novo.",
    "unavailable": "Sem internet para baixar o vídeo agora. Tente quando reconectar.",
  };
  return (map[code] || "Algo falhou com o vídeo. Tente de novo.") + " (código: " + code + ")";
}
/* Download sob demanda: um por vez por item; guarda em item.blob no
   IndexedDB (cache local) sem pôr na fila de sync. */
const videoDownloads = new Map();
function ensureVideoBlob(p, onProgress) {
  const it = items.find((i) => i.id === p.id) || p;
  if (it.blob) return Promise.resolve(it.blob);
  if (!window.GaleriaSync || typeof GaleriaSync.baixarVideo !== "function")
    return Promise.reject(erroLocal("video/sem-sync", "sem sincronização"));
  if (!videoDownloads.has(it.id)) {
    const job = GaleriaSync.baixarVideo(it, onProgress).then(async (blob) => {
      if (it.deleted) throw erroLocal("video/chunk-faltando", "vídeo apagado");
      it.blob = blob;
      try { await idbPut(it); } catch (e) { /* toca da memória mesmo sem espaço */ }
      return blob;
    }).finally(() => videoDownloads.delete(it.id));
    videoDownloads.set(it.id, job);
  }
  return videoDownloads.get(it.id);
}
/* Player inline do feed: um vídeo por vez, sem autoplay (economia de
   dados/bateria). Pausa ao sair da tela, abrir modal, ocultar a aba ou
   trocar de aba. */
let videoAtual = null;
function pausarVideos(exceto) {
  document.querySelectorAll(".video-box video").forEach((v) => { if (v !== exceto && !v.paused) { try { v.pause(); } catch (e) {} } });
  if (videoAtual && videoAtual !== exceto) videoAtual = null;
}
function pararVideoEm(root) {
  if (!root || !root.querySelectorAll) return;
  root.querySelectorAll(".video-box video").forEach((v) => {
    try { v.pause(); v.removeAttribute("src"); v.load(); } catch (e) {}
    if (vidIO) vidIO.unobserve(v.parentElement);
    v.remove();
  });
}
const vidIO = typeof IntersectionObserver === "function" ? new IntersectionObserver((entries) => {
  entries.forEach((e) => {
    if (!e.target.isConnected) { vidIO.unobserve(e.target); return; }
    if (e.intersectionRatio < 0.3) { const v = e.target.querySelector("video"); if (v && !v.paused) v.pause(); }
  });
}, { threshold: [0, 0.3] }) : null;
/* v76: dois toques robusto — registro global por alvo sobrevive a
   re-render entre os toques (causa do lightbox abrir sem curtir no uso
   real), janela 450ms, dblclick do navegador e teclado imediato. */
const tapRegistry = new Map();
function bindDoubleTap(el, key, onSingle, onDouble) {
  el.addEventListener("click", (e) => {
    if (!e.detail) { onSingle && onSingle(e); return; }
    const now = Date.now();
    const prev = tapRegistry.get(key);
    if (prev && now - prev.at < 450) {
      clearTimeout(prev.timer); tapRegistry.delete(key);
      onDouble && onDouble(e);
    } else {
      if (prev) clearTimeout(prev.timer);
      const timer = setTimeout(() => { tapRegistry.delete(key); if (el.isConnected) onSingle && onSingle(e); }, 460);
      tapRegistry.set(key, { at: now, timer });
    }
  });
  el.addEventListener("dblclick", (e) => {
    e.preventDefault();
    const prev = tapRegistry.get(key);
    if (prev) { clearTimeout(prev.timer); tapRegistry.delete(key); }
    onDouble && onDouble(e);
  });
}
function videoBox(p, likePost) {
  const box = document.createElement("div"); box.className = "video-box";
  const poster = document.createElement("img"); poster.className = "video-poster";
  poster.decoding = "async"; poster.loading = "lazy"; poster.width = 1080; poster.height = 1350;
  poster.alt = p.caption || "Capa do vídeo de " + (p.author || "Vitor e Lenara");
  const capa = safeImgUrl(p.thumb); if (capa) poster.src = capa;
  const play = document.createElement("button"); play.type = "button"; play.className = "video-play";
  play.setAttribute("aria-label", "Tocar vídeo de " + (p.author || "Vitor e Lenara") + ", " + durFalada(p.durationMs));
  const ico = document.createElement("span"); ico.setAttribute("aria-hidden", "true"); ico.textContent = "▶"; play.appendChild(ico);
  const dur = document.createElement("span"); dur.className = "video-duration"; dur.setAttribute("aria-hidden", "true");
  dur.textContent = fmtDur(p.durationMs);
  const st = document.createElement("span"); st.className = "video-status"; st.setAttribute("aria-live", "polite"); st.hidden = true;
  const burst = likeBurstEl();
  box.append(poster, play, dur, st, burst);
  /* v75: um toque toca/pausa (espera 330ms), dois toques curte igual
     Instagram sem pausar; teclado (detail 0) age na hora. */
  box.addEventListener("click", (e) => e.stopPropagation());
  bindDoubleTap(box, "video-" + p.id,
    () => toggleBoxVideo(box, p),
    () => doubleTapLike(likePost || p, burst));
  return box;
}
async function toggleBoxVideo(box, p) {
  const play = box.querySelector(".video-play"), st = box.querySelector(".video-status");
  let v = box.querySelector("video");
  if (v && v.getAttribute("src")) {
    if (v.paused) { pausarVideos(v); videoAtual = v; v.play().catch(() => { v.muted = true; v.play().catch(() => {}); }); }
    else v.pause();
    return;
  }
  if (box.dataset.baixando) return;
  box.dataset.baixando = "1";
  st.hidden = false; st.textContent = "preparando vídeo…";
  try {
    const blob = await ensureVideoBlob(p, (i, n) => { st.textContent = "baixando vídeo… " + i + "/" + n; });
    if (!box.isConnected || !blob) return;
    const it = items.find((x) => x.id === p.id) || p;
    v = document.createElement("video");
    v.playsInline = true; v.setAttribute("playsinline", ""); v.setAttribute("webkit-playsinline", "");
    v.preload = "auto"; v.controls = false;
    const capa = safeImgUrl(p.thumb); if (capa) v.poster = capa;
    v.setAttribute("aria-label", "Vídeo de " + (p.author || "Vitor e Lenara"));
    v.addEventListener("play", () => { box.classList.add("playing"); play.setAttribute("aria-label", "Pausar vídeo"); });
    v.addEventListener("pause", () => { box.classList.remove("playing"); play.setAttribute("aria-label", "Tocar vídeo de " + (p.author || "Vitor e Lenara") + ", " + durFalada(p.durationMs)); });
    v.addEventListener("ended", () => { box.classList.remove("playing"); });
    v.addEventListener("error", () => { st.hidden = false; st.textContent = "⚠️ este aparelho não tocou este vídeo (formato)."; box.classList.remove("playing"); });
    v.src = videoSrc(it);
    box.insertBefore(v, play);
    if (vidIO) vidIO.observe(box);
    st.hidden = true; st.textContent = "";
    pausarVideos(v); videoAtual = v;
    const amb = $("ambAudio"); if (amb && !amb.paused) amb.pause();
    await v.play().catch(() => { v.muted = true; return v.play().catch(() => {}); });
  } catch (e) {
    st.hidden = false; st.textContent = "⚠️ " + mensagemErroVideo(e) + " Toque para tentar de novo.";
  } finally { delete box.dataset.baixando; }
}

/* ---------------- Datas / filtros ---------------- */
const MONTHS = ["janeiro","fevereiro","março","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"];
function parseDate(s) {
  /* v111: valida os componentes — "2026-02-30" nao existe e nao pode
     rolar silenciosamente para 02/03 (rollover do Date). */
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ""));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 &&
    d.getDate() === Number(m[3]) ? d : null;
}
function monthLabel(s) { const d = parseDate(s); return d ? MONTHS[d.getMonth()] + " de " + d.getFullYear() : "sem data"; }
function fmtDate(s) { const d = parseDate(s); return d ? String(d.getDate()).padStart(2,"0") + "/" + String(d.getMonth()+1).padStart(2,"0") + "/" + d.getFullYear() : ""; }
const isStory = (i) => i.type === "story";
const storyAlive = (i) => isStory(i) && !i.deleted && (i.expiresAt || 0) > Date.now();
function semAcento(t) {
  t = String(t || "").toLowerCase();
  try { return t.normalize("NFD").replace(/[\u0300-\u036f]/g, ""); } catch (e) { return t; }
}
function timelineItems() {
  return items
    /* v97: poesia do dia mora no cartão + arquivo; fora do feed/busca
       para não repetir 3x (365 pré-publicadas empurrariam as fotos) */
    .filter((i) => !i.deleted && !i.archived && !isStory(i) && !poesiaFutura(i) && !/^poesia-\d{4}-\d{2}-\d{2}$/.test(i.id || "") && !["chat","like","comment","profile","reaction"].includes(i.type))
    .filter((i) => {
      /* v57: a busca só filtra a aba Buscar (antes o feed da Home
         continuava filtrado depois de voltar) e ignora acentos */
      if (!search || view !== "search") return true;
      const hay = semAcento((i.caption || "") + " " + (i.text || "") + " " + (i.place || "") + " " + (i.author || "") +
        " " + (i.date || "") + " " + fmtDate(i.date) + (i.mediaType === "video" ? " video" : ""));
      return semAcento(search).split(/\s+/).filter(Boolean).every((tok) => hay.includes(tok));
    })
    .filter((i) => {
      if (view !== "search") return true;
      if (filtros20.tipo === "foto" && !(i.type !== "text" && i.mediaType !== "video")) return false;
      if (filtros20.tipo === "video" && i.mediaType !== "video") return false;
      if (filtros20.tipo === "texto" && i.type !== "text") return false;
      if (filtros20.tipo === "lugar" && !i.place) return false;
      if (filtros20.autor && i.author !== filtros20.autor) return false;
      if (filtros20.fav && !isFav(i)) return false;
      if (filtros20.mes && !(i.date || "").startsWith(filtros20.mes)) return false;
      return true;
    })
    .sort((a, b) => filtros20.ordem === "antigas" && view === "search"
      ? (a.date || "").localeCompare(b.date || "") || (a.createdAt || 0) - (b.createdAt || 0)
      : (!!b.pinned - !!a.pinned) || (b.pinnedAt || 0) - (a.pinnedAt || 0) ||
        (b.date || "").localeCompare(a.date || "") || (b.createdAt || 0) - (a.createdAt || 0));
}
function activeStories() {
  return items.filter(storyAlive).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

/* ---------------- Renderização ---------------- */
/* v111 (ordem Vitor 30/12): tempo EXATO da acao, so exibicao do
   timestamp gravado, sempre em America/Cuiaba (fuso do casal),
   independente do fuso do aparelho. Guarda de magnitude: so ms
   plausivel (depois de 1973, antes de 2100); segundos/true/1/lixo
   nao viram data absurda ("ha 20817d") nem hora inventada. */
function tsPlausivel(ts) {
  const n = Number(ts);
  return Number.isFinite(n) && n > 1e11 && n < 4102444800000 ? n : 0;
}
function fmtExato(ts) {
  const n = tsPlausivel(ts);
  if (!n) return "";
  try {
    const p = {};
    new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Cuiaba",
      day: "2-digit", month: "2-digit", year: "numeric",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
      hourCycle: "h23" }).formatToParts(new Date(n))
      .forEach((x) => { p[x.type] = x.value; });
    return p.day + "/" + p.month + "/" + p.year + " às " +
      p.hour + ":" + p.minute + ":" + p.second;
  } catch (e) { return ""; }
}
/* Curtida/reacao revivida (descurtiu e recurtiu, trocou emoji) mantem
   o createdAt antigo: a acao vale pelo updatedAt. So p/ essas duas. */
function acaoTs(i) {
  return Math.max(tsPlausivel(i && i.createdAt), tsPlausivel(i && i.updatedAt));
}
/* Relativo junto do exato; se o relativo ja e a mesma data do exato
   (>=24h), mostra so o exato, sem repetir o dia. */
function relExato(ts, date) {
  const rel = timeAgo(ts, date), ex = fmtExato(ts);
  if (!ex) return rel;
  return ex.startsWith(rel + " ") ? ex : rel + " · " + ex;
}
function timeAgo(ts, date) {
  /* v100: tempo COMPLETADO (floor), nunca arredondado — antes 31 min
     já virava "há 1h" e 1h30 virava "há 2h" (print do Vitor 28/12).
     ts inválido/não-numérico cai na data; futuro (relógio adiantado)
     mostra "agora", nunca negativo nem "há NaNd".
     v111: ts fora da magnitude plausivel (segundos, true, 1) tambem
     cai na data/"agora", nunca "ha 20817d". */
  const bruto = tsPlausivel(ts);
  const t = bruto || (parseDate(date) ? parseDate(date).getTime() : Date.now());
  const seg = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (seg < 60) return "agora";
  const mins = Math.floor(seg / 60);
  if (mins < 60) return "há " + mins + " min";
  const horas = Math.floor(mins / 60);
  if (horas < 24) return "há " + horas + "h";
  return fmtDate(date) || ("há " + Math.floor(horas / 24) + "d");
}
/* v76: curtida tem identidade (autor+alvo); duplicatas antigas contam uma vez. */
const likesFor = (id) => {
  const byAuthor = new Map();
  for (const i of items) {
    if (i.type !== "like" || i.targetId !== id || i.deleted) continue;
    const prev = byAuthor.get(i.author);
    if (!prev || (i.updatedAt || 0) > (prev.updatedAt || 0)) byAuthor.set(i.author, i);
  }
  return [...byAuthor.values()];
};
/* v60: desempate por id → dois aparelhos ordenam igual no mesmo milissegundo. */
/* v76: comentários do carrossel valem para o post inteiro, não só p/ o 1º slide. */
function commentTargetIds(id) {
  const post = items.find((i) => i.id === id);
  if (!post || !post.carouselId) return [id];
  return items.filter((i) => i.carouselId === post.carouselId).map((i) => i.id);
}
const commentsFor = (id) => {
  const ids = new Set(commentTargetIds(id));
  return items.filter((i) => i.type === "comment" && ids.has(i.targetId) && !i.deleted)
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || String(a.id).localeCompare(String(b.id)));
};
/* v60: reações a comentários. Lista fechada e fonte única (seletor e validador). */
const REACTION_EMOJIS = ["\u2764\uFE0F", "\u{1F33B}", "\u{1F602}", "\u{1F62E}", "\u{1F622}", "\u{1F44F}"];
const REACTION_LABELS = {
  "\u2764\uFE0F": "coração", "\u{1F33B}": "girassol", "\u{1F602}": "risada",
  "\u{1F62E}": "surpresa", "\u{1F622}": "tristeza", "\u{1F44F}": "palmas",
};
const PAIR_ROLES = ["Vitor", "Lenara"];
const ID_RE = /^[A-Za-z0-9_.-]{1,128}$/;
/* ❤ sem seletor de variação (U+FE0F) vira ❤️: única divergência plausível de teclado. */
const normEmoji = (e) => (e === "\u2764" ? "\u2764\uFE0F" : e);
/* Id do comentário-pai válido (formato de id e diferente do próprio); senão "". */
const parentOf = (c) => (typeof c.parentId === "string" && ID_RE.test(c.parentId) && c.parentId !== c.id ? c.parentId : "");
/* Autor da resposta mostrado como "@Autor" discreto; só nomes do casal. */
const replyAuthorOk = (c) => PAIR_ROLES.includes(c.replyAuthor) && c.replyAuthor !== c.author;
/* Thread de um nível, derivada a cada render sem mutar itens.
   Dedupe por id; raiz com teto de saltos e guarda de ciclo (ciclo ou pai
   ausente → o próprio comentário vira topo); respostas herdam a raiz. */
function commentThreads(comments) {
  const byId = new Map();
  for (const c of comments || []) if (c && !byId.has(c.id)) byId.set(c.id, c);
  const rootOf = (c) => {
    let cur = c; const visited = new Set();
    for (let n = 0; n < 10; n++) {
      visited.add(cur.id);
      const pid = parentOf(cur);
      if (!pid || !byId.has(pid)) return cur;
      if (visited.has(pid)) return c;
      cur = byId.get(pid);
    }
    return c;
  };
  const tops = [], repliesOf = new Map();
  for (const c of byId.values()) {
    const root = rootOf(c);
    if (root.id === c.id) tops.push({ top: c, replies: [] });
    else if (repliesOf.has(root.id)) repliesOf.get(root.id).push(c);
    else repliesOf.set(root.id, [c]);
  }
  tops.forEach((t) => { t.replies = repliesOf.get(t.top.id) || []; });
  return tops;
}
/* Entre as reações de um comentário, vale uma por autor: a de maior
   updatedAt (empate → maior id), apagadas inclusive, para que uma duplicata
   antiga nunca volte depois que a nova foi removida. */
const pickCanon = (a, b) => {
  if (!a) return b;
  const ua = a.updatedAt || 0, ub = b.updatedAt || 0;
  if (ub !== ua) return ub > ua ? b : a;
  return String(b.id) > String(a.id) ? b : a;
};
/* Mapa comentário → (autor → reação vencedora), uma passada em items. */
function reactionMap() {
  const m = new Map();
  for (const i of items) {
    if (i.type !== "reaction" || !PAIR_ROLES.includes(i.author) || typeof i.targetId !== "string") continue;
    let byAuthor = m.get(i.targetId);
    if (!byAuthor) { byAuthor = new Map(); m.set(i.targetId, byAuthor); }
    byAuthor.set(i.author, pickCanon(byAuthor.get(i.author), i));
  }
  return m;
}
/* Reações visíveis de um comentário: vencedoras vivas com emoji da lista. */
function liveReactions(map, commentId) {
  const byAuthor = map.get(commentId);
  if (!byAuthor) return [];
  return [...byAuthor.values()].filter((r) => !r.deleted && REACTION_EMOJIS.includes(normEmoji(r.emoji)))
    .map((r) => ({ ...r, emoji: normEmoji(r.emoji) }));
}
function favSet(i) {
  if (typeof i.favBy === "string" && i.favBy) return new Set(i.favBy.split(",").filter(Boolean));
  return new Set(i.favorite && profile.role ? [profile.role] : []);
}
function isFav(i, who) { return favSet(i).has(who || profile.role); }
async function toggleFav(p) {
  const who = profile.role; if (!who) return false;
  const next = !isFav(p, who);
  for (const it of groupOf(p)) {
    const set = favSet(it);
    if (next) set.add(who); else set.delete(who);
    it.favBy = [...set].join(","); it.favorite = set.size > 0;
    it.updatedAt = Date.now(); it.pendingSync = true;
    await idbPut(it);
  }
  render();
  if (window.GaleriaSync) GaleriaSync.flush();
  return next;
}
const myLike = (id) => likesFor(id).find((i) => i.author === profile.role);
async function toggleLike(post, onlyAdd) {
  if (!authorized || !profile.role) return;
  const existing = myLike(post.id);
  if (existing && !onlyAdd) {
    for (const dup of items.filter((i) => i.type === "like" && i.targetId === post.id && i.author === profile.role && !i.deleted)) {
      dup.deleted = true; await touchItem(dup);
    }
    return;
  }
  if (existing) return;
  const likeId = /^[A-Za-z0-9_-]{1,80}$/.test(post.id) ? "like-" + post.id + "-" + profile.role : uid();
  const revive = items.find((i) => i.id === likeId);
  if (revive) { revive.deleted = false; revive.targetId = post.id; if (!revive.author) revive.author = profile.role; await touchItem(revive); notifyPartnerEmail("like"); return; }
  const item = { ...baseItem("like"), id: likeId, targetId: post.id, author: profile.role };
  items.push(item); await idbPut(item); render();
  if (window.GaleriaSync) GaleriaSync.flush();
  notifyPartnerEmail("like");
}
/* v75: dois toques curte igual Instagram — coração grande animado no
   centro e curtida só de ida (onlyAdd): já curtido não descurte nem
   duplica sync/notificação; descurtir continua no botão 🌻. */
function likeBurstEl() {
  const burst = document.createElement("span"); burst.className = "like-burst"; burst.textContent = "❤️";
  burst.setAttribute("aria-hidden", "true");
  return burst;
}
function showLikeBurst(burst) {
  if (!burst) return;
  burst.classList.remove("show"); void burst.offsetWidth; burst.classList.add("show");
  clearTimeout(burst._likeTimer);
  burst._likeTimer = setTimeout(() => burst.classList.remove("show"), 750);
}
function doubleTapLike(post, burst) {
  if (!post) return;
  showLikeBurst(burst); vibrate(18); toggleLike(post, true);
}
/* v60: comentário (topo) ou resposta (reply = {parentId, replyAuthor}).
   Um nível só: responder a uma resposta grava a raiz em parentId. */
async function addComment(post, text, reply) {
  if (!authorized || !profile.role) return false;
  if (!post || post.deleted || post.commentsOff) return false;
  const body = String(text || "").trim().slice(0, 300);
  if (!body) return false;
  let parentId = "", replyAuthor = "";
  if (reply && typeof reply.parentId === "string" && reply.parentId) {
    const thread = commentThreads(commentsFor(post.id));
    let root = thread.find((t) => t.top.id === reply.parentId);
    if (!root) root = thread.find((t) => t.replies.some((r) => r.id === reply.parentId));
    if (root) {
      parentId = root.top.id;
      replyAuthor = PAIR_ROLES.includes(reply.replyAuthor) ? reply.replyAuthor
        : (items.find((i) => i.id === reply.parentId) || {}).author || "";
    } else {
      snackbar("O comentário original saiu — enviei como comentário 🌻");
    }
  }
  const item = { ...baseItem("comment"), targetId: post.id, text: body, author: profile.role,
    parentId, replyAuthor: parentId && PAIR_ROLES.includes(replyAuthor) ? replyAuthor : "" };
  items.push(item);
  try { await idbPut(item); } catch (e) {
    items = items.filter((i) => i.id !== item.id);
    snackbar("⚠️ Não consegui guardar o comentário. Seu texto ficou no campo — tente de novo.");
    return false;
  }
  render();
  if (window.GaleriaSync) GaleriaSync.flush();
  notifyPartnerEmail("comment");
  return true;
}
/* Reação: uma por pessoa por comentário. Mesmo emoji remove (deleted, emoji
   vazio); outro emoji troca; reagir de novo revive o MESMO documento (id
   determinístico), mantendo createdAt. Sem notificação (decisão v60). */
async function toggleReaction(comentario, emojiRaw) {
  if (!authorized || !profile.role) return;
  const emoji = normEmoji(emojiRaw);
  if (!REACTION_EMOJIS.includes(emoji)) return;
  if (!comentario || comentario.type !== "comment" || comentario.deleted) return;
  openReactionFor = null; vibrate(10);
  const mine = items.filter((i) => i.type === "reaction" && i.targetId === comentario.id && i.author === profile.role);
  const canon = mine.reduce((a, b) => pickCanon(a, b), null);
  if (canon && !canon.deleted && normEmoji(canon.emoji) === emoji) {
    canon.deleted = true; canon.emoji = "";
    await touchItem(canon);
  } else if (canon) {
    canon.deleted = false; canon.emoji = emoji;
    await touchItem(canon);
  } else {
    const rid = ID_RE.test(comentario.id) ? "reaction-" + comentario.id + "-" + profile.role : uid();
    const item = { ...baseItem("reaction"), id: rid, targetId: comentario.id, emoji, author: profile.role };
    items.push(item);
    await touchItem(item);
  }
  /* duplicatas só minhas: tombstone, nunca mexe no que é da outra pessoa */
  for (const extra of mine) {
    if (extra === canon || extra.deleted) continue;
    extra.deleted = true; extra.emoji = "";
    await touchItem(extra);
  }
}
function profilePhoto(author) {
  const it = items.find((i) => i.type === "profile" && i.author === author && !i.deleted);
  return it ? (safeImgUrl(it.dataUrl) || safeImgUrl(it.thumb)) : "";
}
// capa da ligação usa a foto de perfil do outro lado (chamada.js)
window.GaleriaFotoPerfil = profilePhoto;
function fillAvatar(el, author) {
  const src = profilePhoto(author);
  el.classList.toggle("lenara", author === "Lenara");
  el.innerHTML = "";
  if (src) {
    const img = document.createElement("img");
    img.decoding = "async"; img.src = src; img.alt = "Foto de perfil de " + author;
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
  setView("profile"); window.scrollTo({ top: 0, behavior: "auto" });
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
  /* v111: poesia so mostra a data do id — o createdAt dela e do lote
     pre-publicado, mostrar hora seria inventar. Curtida/comentario
     na poesia mostram o exato real deles (postActions/comentarios). */
  const ehPoesia = /^poesia-\d{4}-\d{2}-\d{2}$/.test(p.id || "");
  if (ehPoesia) sub.textContent = fmtDate(p.id.slice(7));
  else if (hasGeo(p) || p.place) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "place-link";
    b.textContent = "📍 " + (p.place || "Ver no mapa");
    b.setAttribute("aria-label", "Ver mapa de " + (p.place || "este lugar"));
    b.addEventListener("click", () => openMapView(p));
    sub.appendChild(b);
    const t = timeAgo(p.createdAt, p.date);
    if (t) sub.appendChild(document.createTextNode(" · " + t));
  } else sub.textContent = timeAgo(p.createdAt, p.date);
  who.append(name, sub);
  if (!ehPoesia) {
    const ex = fmtExato(p.createdAt);
    if (ex) {
      const linha = document.createElement("small");
      linha.className = "exact-time"; linha.textContent = ex;
      linha.title = "Publicado em " + ex + " (horário de Cuiabá)";
      who.appendChild(linha);
    }
  }
  head.appendChild(who);
  if (p.pinned) { const pin = document.createElement("span"); pin.className = "post-pinned"; pin.textContent = "📌 Fixado"; head.appendChild(pin); }
  const menu = document.createElement("button"); menu.type = "button"; menu.className = "post-menu";
  menu.textContent = "•••"; menu.setAttribute("aria-label", "Opções da publicação");
  menu.addEventListener("click", () => openPostMenu(p));
  head.appendChild(menu);
  return head;
}
function postActions(p, opts) {
  const wrap = document.createElement("div"); wrap.className = "post-actions-wrap";
  const bar = document.createElement("div"); bar.className = "post-actions";
  const liked = !!myLike(p.id), likes = likesFor(p.id).length, comments = commentsFor(p.id);
  const likeBtn = document.createElement("button"); likeBtn.type = "button";
  likeBtn.className = "action-btn" + (liked ? " liked" : "");
  likeBtn.textContent = (liked ? "🌻" : "🤍") + (likes && !p.hideLikes ? " " + likes : "");
  likeBtn.setAttribute("aria-label", liked ? "Descurtir" : "Curtir");
  likeBtn.setAttribute("aria-pressed", String(liked));
  likeBtn.addEventListener("click", () => { if (typeof podeAcao20 === "function" && !podeAcao20("like:" + p.id)) return; vibrate(10);
    const on = likeBtn.getAttribute("aria-pressed") !== "true";
    likeBtn.classList.toggle("liked", on); likeBtn.setAttribute("aria-pressed", String(on));
    likeBtn.textContent = on ? "🌻" : "🤍"; toggleLike(p); });
  const comBtn = document.createElement("button"); comBtn.type = "button"; comBtn.className = "action-btn";
  comBtn.textContent = "💬" + (comments.length && !p.commentsOff ? " " + comments.length : "");
  comBtn.setAttribute("aria-label", "Comentar");
  const favBtn = document.createElement("button"); favBtn.type = "button";
  favBtn.className = "action-btn fav" + (isFav(p) ? " liked" : "");
  favBtn.textContent = isFav(p) ? "⭐" : "☆";
  favBtn.setAttribute("aria-label", isFav(p) ? "Remover dos seus salvos" : "Salvar para você");
  favBtn.setAttribute("aria-pressed", String(isFav(p)));
  favBtn.addEventListener("click", async () => { if (typeof podeAcao20 === "function" && !podeAcao20("fav:" + p.id)) return;
    const on = favBtn.getAttribute("aria-pressed") !== "true";
    favBtn.classList.toggle("liked", on); favBtn.setAttribute("aria-pressed", String(on));
    favBtn.textContent = on ? "⭐" : "☆"; await toggleFav(p); });
  if (opts && opts.semFav) bar.append(likeBtn, comBtn); else bar.append(likeBtn, comBtn, favBtn);
  wrap.appendChild(bar);
  const seloLike = syncRetryBadge(likesFor(p.id).filter((i) => i.author === profile.role));
  if (seloLike) wrap.appendChild(seloLike);
  if (likes && !p.hideLikes) {
    const l = document.createElement("p"); l.className = "post-likes";
    const lista = likesFor(p.id);
    l.textContent = "🌻 " + lista.map((i) => i.author).join(" e ") + (likes === 1 ? " curtiu" : " curtiram");
    /* v111: hora exata de cada curtida (revivida vale pelo updatedAt) */
    const exatos = lista.map((i) => {
      const ex = fmtExato(acaoTs(i));
      return ex ? i.author + " · " + ex : "";
    }).filter(Boolean);
    if (exatos.length) {
      const linha = document.createElement("small");
      linha.className = "exact-time post-likes-exact";
      linha.textContent = exatos.join("  ·  ");
      l.appendChild(linha);
    }
    wrap.appendChild(l);
  }
  if (p.commentsOff) {
    /* v60: comentários desligados também desarmam resposta e fileira deste post */
    if (commentReplyTo && commentReplyTo.postId === p.id) commentReplyTo = null;
    if (comments.some((c) => c.id === openReactionFor)) openReactionFor = null;
    const off = document.createElement("p"); off.className = "post-likes";
    off.textContent = "Comentários desativados 🌻"; wrap.appendChild(off);
    return wrap;
  }
  const reacts = reactionMap();
  const list = document.createElement("ul"); list.className = "comment-list";
  const threadsAll = commentThreads(comments);
  const expanded = window._commentsExpanded && window._commentsExpanded.has(p.id);
  const threadsShown = (expanded || threadsAll.length <= 6) ? threadsAll : threadsAll.slice(-3);
  if (!expanded && threadsAll.length > 6) {
    const more = document.createElement("button"); more.type = "button"; more.className = "comments-more";
    more.textContent = "Ver todos os " + comments.length + " comentários";
    more.addEventListener("click", () => {
      window._commentsExpanded = window._commentsExpanded || new Set();
      window._commentsExpanded.add(p.id); renderNow();
    });
    wrap.appendChild(more);
  }
  threadsShown.forEach(({ top, replies }) => {
    list.appendChild(commentRow(p, top, top.id, false, reacts));
    if (replies.length) {
      const sub = document.createElement("ul"); sub.className = "comment-replies";
      replies.forEach((r) => sub.appendChild(commentRow(p, r, top.id, true, reacts)));
      list.lastChild.appendChild(sub);
    }
  });
  wrap.appendChild(list);
  const form = document.createElement("form"); form.className = "comment-form";
  const input = document.createElement("input");
  input.maxLength = 300; input.enterKeyHint = "send";
  const send = document.createElement("button"); send.type = "submit"; send.textContent = "Enviar";
  send.hidden = true;
  input.addEventListener("input", () => { send.hidden = !input.value.trim(); });
  form._post = p;
  form.append(input, send);
  syncReplyChip(form, p);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const post = form._post || p;
    const text = input.value.trim(); if (!text) return; /* alvo de resposta fica se o envio for vazio */
    /* snapshot síncrono: duplo toque não anexa duas vezes */
    const reply = commentReplyTo && commentReplyTo.postId === post.id
      ? { parentId: commentReplyTo.parentId, replyAuthor: commentReplyTo.replyAuthor } : null;
    if (form._enviando20) return; form._enviando20 = true;
    const sendBtn = form.querySelector("[type=submit], .comment-send"); if (sendBtn) sendBtn.disabled = true;
    input.value = "";
    const ok = await addComment(post, text, reply);
    form._enviando20 = false; if (sendBtn) sendBtn.disabled = false;
    if (ok) { commentReplyTo = null; syncReplyChip(form, post); } else { input.value = text; }
  });
  input.addEventListener("keydown", (e) => {
    const f = input.form;
    if (e.key === "Escape" && f && f._post && commentReplyTo && commentReplyTo.postId === f._post.id) {
      e.preventDefault(); cancelCommentReply(input);
    }
  });
  /* patchActions pode manter o <form> antigo: foca o que está no DOM */
  comBtn.addEventListener("click", () => {
    const w = comBtn.closest(".post-actions-wrap");
    ((w && w.querySelector(".comment-form input")) || input).focus();
  });
  wrap.appendChild(form);
  return wrap;
}
/* Placeholder/aria do input seguem o alvo de resposta do post (estado global). */
function applyReplyInput(form, p) {
  const input = form.querySelector("input");
  if (!input || !p) return;
  const armed = commentReplyTo && commentReplyTo.postId === p.id ? commentReplyTo : null;
  input.placeholder = armed ? "Responder a " + armed.replyAuthor + "…" : "Comentar como " + (profile.role || "") + "…";
  input.setAttribute("aria-label", armed ? "Responder ao comentário de " + armed.replyAuthor : "Escrever comentário");
}
/* Chip "Respondendo a <autor>" + ✕, DENTRO do form preservado pelo patch.
   Idempotente: chamado ao criar, ao trocar o alvo e ao cancelar/enviar. */
function syncReplyChip(form, p) {
  const armed = commentReplyTo && p && commentReplyTo.postId === p.id ? commentReplyTo : null;
  let chip = form.querySelector(":scope > .comment-reply-chip");
  if (!armed) { if (chip) chip.remove(); applyReplyInput(form, p || form._post); return; }
  if (!chip) {
    chip = document.createElement("div"); chip.className = "comment-reply-chip";
    const who = document.createElement("span"); who.className = "comment-reply-who"; who.setAttribute("role", "status");
    const x = document.createElement("button"); x.type = "button"; x.className = "comment-reply-cancel";
    x.textContent = "✕"; x.dataset.focusKey = "cancel";
    x.addEventListener("click", () => {
      const f = x.closest("form");
      cancelCommentReply(f ? f.querySelector("input") : null);
    });
    chip.append(who, x); form.insertBefore(chip, form.firstChild);
  }
  chip.querySelector(".comment-reply-who").textContent = "↩ Respondendo a " + armed.replyAuthor;
  chip.querySelector(".comment-reply-cancel").setAttribute("aria-label", "Cancelar resposta a " + armed.replyAuthor);
  applyReplyInput(form, p);
}
/* Iniciar: handler síncrono no gesto (teclado do iPhone). Rascunho intacto. */
function startCommentReply(btn, p, c, rootId) {
  if (!authorized || !profile.role || !p || p.deleted || p.commentsOff) return;
  commentReplyTo = { postId: p.id, parentId: rootId, replyToId: c.id, replyAuthor: c.author };
  openReactionFor = null; vibrate(10);
  const wrap = btn.closest(".post-actions-wrap");
  const form = wrap && wrap.querySelector(":scope > .comment-form");
  if (form) { syncReplyChip(form, p); const i = form.querySelector("input"); if (i) i.focus(); }
  renderNow();
}
/* Cancelar (✕ ou Escape): só o alvo sai; o texto digitado fica no campo. */
function cancelCommentReply(input) {
  const form = input && input.form;
  commentReplyTo = null;
  if (form) syncReplyChip(form, form._post);
  if (input) input.focus();
  renderNow();
}
/* Uma linha de comentário ou resposta. Mesmo miolo para topo, resposta e órfã. */
function commentRow(p, c, rootId, isReply, reacts) {
  const li = document.createElement("li");
  li.className = "comment" + (isReply ? " comment-reply" : "");
  li.dataset.id = c.id;
  const text = document.createElement("p"); text.className = "comment-text";
  const b = document.createElement("strong"); b.textContent = (c.author || "") + " ";
  if (c.author === "Vitor" || c.author === "Lenara") {
    b.className = "clickable-name";
    b.addEventListener("click", () => openProfileOf(c.author));
  }
  text.appendChild(b);
  if (replyAuthorOk(c)) {
    const m = document.createElement("span"); m.className = "comment-mention";
    m.textContent = "@" + c.replyAuthor; text.append(m, document.createTextNode(" "));
  }
  text.appendChild(document.createTextNode(c.text || ""));
  const t = document.createElement("small"); t.className = "exact-time";
  t.textContent = " · " + relExato(c.createdAt, c.date);
  text.appendChild(t);
  li.appendChild(text);
  const seloComentario = syncRetryBadge([c]);
  if (seloComentario) li.appendChild(seloComentario);
  const meta = document.createElement("div"); meta.className = "comment-meta";
  if (profile.role) {
    const rb = document.createElement("button"); rb.type = "button";
    rb.className = "comment-act comment-reply-btn"; rb.textContent = "Responder";
    rb.setAttribute("aria-label", (isReply ? "Responder à resposta de " : "Responder ao comentário de ") + (c.author || ""));
    rb.dataset.focusKey = "reply|" + c.id;
    rb.addEventListener("click", (e) => startCommentReply(e.currentTarget, p, c, rootId));
    meta.appendChild(rb);
    if (c.author === profile.role) {
      const eb = document.createElement("button"); eb.type = "button";
      eb.className = "comment-act"; eb.textContent = "Editar";
      eb.setAttribute("aria-label", "Editar seu comentário");
      eb.addEventListener("click", async () => {
        const novo = prompt("Editar comentário:", c.text || "");
        if (novo === null || !novo.trim()) return;
        c.text = novo.trim().slice(0, 1000); c.updatedAt = Date.now(); c.pendingSync = true;
        await idbPut(c); render();
        if (window.GaleriaSync) GaleriaSync.flush();
      });
      const db = document.createElement("button"); db.type = "button";
      db.className = "comment-act"; db.textContent = "Apagar";
      db.setAttribute("aria-label", "Apagar seu comentário");
      db.addEventListener("click", async () => {
        if (!confirm("Apagar seu comentário para vocês dois? Não dá para desfazer.")) return;
        c.deleted = true; c.text = ""; c.updatedAt = Date.now(); c.pendingSync = true;
        await idbPut(c); render();
        if (window.GaleriaSync) GaleriaSync.flush();
      });
      meta.append(eb, db);
    }
  }
  const mine = reacts ? liveReactions(reacts, c.id) : [];
  const myR = mine.find((r) => r.author === profile.role);
  const seloReacao = syncRetryBadge(myR ? [myR] : []);
  if (seloReacao) li.appendChild(seloReacao);
  REACTION_EMOJIS.forEach((emoji) => {
    const who = mine.filter((r) => r.emoji === emoji).map((r) => r.author);
    if (!who.length) return;
    const otherNames = who.filter((a) => a !== profile.role);
    const iAm = who.includes(profile.role);
    const names = [...(iAm ? ["Você"] : []), ...otherNames];
    const chip = document.createElement("button"); chip.type = "button";
    chip.className = "reaction-chip" + (iAm ? " mine" : "");
    chip.textContent = emoji + " " + names.join(" e ");
    chip.setAttribute("aria-pressed", iAm ? "true" : "false");
    const lab = REACTION_LABELS[emoji];
    let al;
    if (iAm && otherNames.length) al = "Você e " + otherNames[0] + " reagiram com " + lab + ". Tocar para remover a sua reação.";
    else if (iAm) al = "Você reagiu com " + lab + ". Tocar para remover a reação.";
    else al = otherNames[0] + " reagiu com " + lab + ". Tocar para reagir com " + lab + " também.";
    const exReacao = fmtExato(Math.max(...mine.filter((r) => r.emoji === emoji).map(acaoTs)));
    if (exReacao) { chip.title = exReacao + " (horário de Cuiabá)"; al += " Em " + exReacao + "."; }
    chip.setAttribute("aria-label", al);
    chip.dataset.focusKey = "chip|" + c.id + "|" + emoji;
    chip.addEventListener("click", () => { toggleReaction(c, emoji); });
    meta.appendChild(chip);
  });
  if (profile.role) {
    const open = openReactionFor === c.id;
    const pickerId = "picker-" + String(c.id).replace(/[^A-Za-z0-9_-]/g, "_");
    const rx = document.createElement("button"); rx.type = "button";
    rx.className = "comment-act react-btn"; rx.textContent = "Reagir";
    rx.setAttribute("aria-label", "Reagir ao comentário de " + (c.author || ""));
    rx.setAttribute("aria-expanded", open ? "true" : "false");
    rx.setAttribute("aria-controls", pickerId);
    rx.dataset.cid = c.id; rx.dataset.focusKey = "react|" + c.id;
    rx.addEventListener("click", () => {
      openReactionFor = openReactionFor === c.id ? null : c.id;
      renderNow();
      if (openReactionFor) focusAfterRender("pick|" + c.id + "|" + (myR ? myR.emoji : REACTION_EMOJIS[0]));
      else focusAfterRender("react|" + c.id);
    });
    meta.appendChild(rx);
    li.appendChild(meta);
    if (open) {
      const pk = document.createElement("div"); pk.className = "reaction-picker"; pk.id = pickerId;
      pk.setAttribute("role", "group");
      pk.setAttribute("aria-label", "Escolher reação para o comentário de " + (c.author || ""));
      REACTION_EMOJIS.forEach((emoji) => {
        const eb = document.createElement("button"); eb.type = "button";
        eb.textContent = emoji; eb.dataset.emoji = emoji;
        const sel = !!myR && myR.emoji === emoji;
        eb.setAttribute("aria-label", "Reagir com " + REACTION_LABELS[emoji]);
        eb.setAttribute("aria-pressed", sel ? "true" : "false");
        if (sel) eb.classList.add("selected");
        eb.dataset.focusKey = "pick|" + c.id + "|" + emoji;
        eb.addEventListener("click", () => { toggleReaction(c, emoji); });
        pk.appendChild(eb);
      });
      li.appendChild(pk);
    }
    return li;
  }
  li.appendChild(meta);
  return li;
}
/* Foco depois do próximo render (o botão é recriado no patch). */
function focusAfterRender(key) {
  requestAnimationFrame(() => {
    const el = [...document.querySelectorAll("[data-focus-key]")].find((e) => e.dataset.focusKey === key);
    if (el) el.focus();
  });
}

/* ---------------- Poesias 365 dias para Lenara (v62) ----------------
   Privacidade (v62): o cliente NÃO carrega mais a fonte com as
   poesias futuras (nada de arquivo público no site). A poesia de
   cada dia é publicada pela rotina diária autenticada como item
   sincronizado de id "poesia-YYYY-MM-DD" (type "text", caption
   "Para Lenara 🌻", author "Vitor", fuso America/Cuiaba). v82: as
   365 são pré-publicadas uma única vez e ouvidas por listener
   próprio (firebase-sync.js); aqui só
   lemos os itens já sincronizados neste aparelho, ou seja, só o
   que já chegou para os dois. Por isso não existe mais publicação
   de poesia a partir do cliente: quem publica é a rotina diária
   autenticada, fora do app. Sem contagem/número/total visível. */
function dataCuiaba() {
  try {
    const partes = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Cuiaba", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
    const m = {}; partes.forEach((x) => { m[x.type] = x.value; });
    return m.year + "-" + m.month + "-" + m.day;
  } catch (e) { return todayLocal(); }
}
/* Texto sincronizado no formato da rotina:
   "🌻 <titulo>\n\n<texto>[\n\n<acrostico>]\n\n— Vitor, para
   Lenara 💛[\n\n🎨 <credito da arte>]". Fora do formato, nada se
   perde: o texto inteiro aparece como poesia. */
function poesiaParse(item) {
  const blocos = String((item && item.text) || "").trim().split(/\n\s*\n/)
    .map((b) => b.trim()).filter(Boolean);
  const ultimo = () => blocos[blocos.length - 1] || "";
  let credito = "", assinatura = "", acrostico = "";
  if (/^🎨/.test(ultimo())) credito = blocos.pop().replace(/^🎨\s*/, "").trim();
  if (/^—\s*Vitor\b/.test(ultimo())) assinatura = blocos.pop().trim();
  const linhas = ultimo().split("\n").map((l) => l.trim()).filter(Boolean);
  if (linhas.length === 6 && linhas.map((l) => l.charAt(0).toUpperCase()).join("") === "LENARA") {
    acrostico = blocos.pop().trim();
  }
  let titulo = "Uma poesia para você";
  if (/^🌻/.test(blocos[0] || "")) titulo = blocos.shift().replace(/^🌻\s*/, "").trim() || titulo;
  /* 29/12 (ordem do Vitor): assinatura exibida é só "Para Lenara."
     — o dado sincronizado não muda, só a exibição no cartão. */
  return { titulo, texto: blocos.join("\n\n"), acrostico,
    assinatura: "Para Lenara.", credito };
}
/* v114: a arte do dia volta a aparecer. O item sincronizado só traz
   o crédito em texto (a URL foi descartada na pré-publicação v82);
   mapa fechado crédito -> imagem hospedada no próprio domínio
   (obras de Van Gogh em domínio público, via Wikimedia Commons).
   Sem mapa, mantém só o crédito — nunca imagem inventada. */
const POESIA_ARTES = {
  "Girassóis": "poesia-girassois.jpg",
  "A Noite Estrelada": "poesia-a-noite-estrelada.jpg",
  "Terraço do Café à Noite": "poesia-terraco-do-cafe-a-noite.jpg",
  "Íris": "poesia-iris.jpg",
  "Campo de Trigo com Ciprestes": "poesia-campo-de-trigo-com-ciprestes.jpg",
  "Amendoeira em Flor": "poesia-amendoeira-em-flor.jpg",
  "Noite Estrelada sobre o Ródano": "poesia-noite-estrelada-sobre-o-rodano.jpg",
  "A Casa Amarela": "poesia-a-casa-amarela.jpg",
  "O Café Noturno": "poesia-o-cafe-noturno.jpg",
  "O Quarto": "poesia-o-quarto.jpg",
  "A Igreja de Auvers": "poesia-a-igreja-de-auvers.jpg",
  "Campo de Trigo com Centáureas": "poesia-campo-de-trigo-com-centaureas.jpg",
  "Vaso com Doze Girassóis": "poesia-vaso-com-doze-girassois.jpg",
  "Vaso com Três Girassóis": "poesia-vaso-com-tres-girassois.jpg"
};
function poesiaArteEl(credito) {
  const titulo = String(credito || "").split(",")[0].trim();
  const arquivo = POESIA_ARTES[titulo];
  if (!arquivo) {
    const p = document.createElement("p"); p.className = "poesia-credito";
    p.textContent = "🎨 " + credito; return p;
  }
  const fig = document.createElement("figure"); fig.className = "poesia-arte";
  const img = document.createElement("img");
  img.src = "../art/" + arquivo;
  img.alt = titulo + ", pintura de Vincent van Gogh";
  img.loading = "lazy"; img.decoding = "async";
  img.addEventListener("error", () => fig.classList.add("sem-img"), { once: true });
  const cap = document.createElement("figcaption"); cap.className = "poesia-credito";
  cap.textContent = "🎨 " + credito;
  fig.append(img, cap);
  return fig;
}
/* Só poesias já sincronizadas e já vencidas (hoje ou antes, em
   Cuiaba): uma poesia futura nunca aparece antes do dia, mesmo se
   um item adiantado chegar ao aparelho. Mais recentes primeiro. */
function poesiasSincronizadas(hoje) {
  return items
    .filter((i) => i && !i.deleted && i.type === "text" && i.author === "Vitor"
      && /^poesia-\d{4}-\d{2}-\d{2}$/.test(i.id || "")
      && i.id.slice(7) <= hoje && parseDate(i.id.slice(7)))
    .map((i) => ({ item: i, data: i.id.slice(7) }))
    .sort((a, b) => b.data.localeCompare(a.data)
      || (b.item.updatedAt || 0) - (a.item.updatedAt || 0));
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

/* Prévia (29/12): a poesia do dia libera à meia-noite de Cuiaba no
   cartão (o e-mail sai 06:20). Se o item de hoje ainda não chegou
   neste aparelho (listener dedicado falhou em silêncio, cache velho
   sem bump ou app aberto na virada), busca o documento de hoje
   direto no servidor, no máximo 1x/min, e aplica pelo mesmo merge.
   Só o documento de HOJE: futura nunca é buscada nem mostrada. */
let poesiaBuscaHojeEm = 0;
function horaCuiabaMin() {
  try {
    const p = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Cuiaba", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date());
    const m = {}; p.forEach((x) => { m[x.type] = x.value; });
    return (Number(m.hour) % 24) * 60 + Number(m.minute);
  } catch (e) { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); }
}
function poesiaBuscarHoje(hoje) {
  if (!authorized || typeof gateEntered === "undefined" || !gateEntered || navigator.onLine === false) return;
  if (Date.now() - poesiaBuscaHojeEm < 60000) return;
  if (!(window.firebase && window.firebase.firestore && window.firebase.auth)) return;
  const sessao = window.firebase.auth().currentUser;
  if (!sessao) return;
  poesiaBuscaHojeEm = Date.now();
  window.firebase.firestore().collection("photos").doc("poesia-" + hoje)
    .get({ source: "server" })
    .then((snap) => { if (snap.exists) return applyRemoteCore(snap.data()); })
    .then((mudou) => { if (mudou) render(); })
    .catch(() => { poesiaBuscaHojeEm = 0; });
}
let poesiaRenderKey = "";
function renderPoesia() {
  const card = $("poesiaCard");
  if (!card) return;
  const hoje = dataCuiaba();
  const lista = authorized && view === "home" ? poesiasSincronizadas(hoje) : [];
  if (authorized && view === "home" && (!lista.length || lista[0].data !== hoje)) poesiaBuscarHoje(hoje);
  /* A chave inclui as poesias sincronizadas (id, edição e tamanho):
     quando a poesia de hoje chega pela sincronização, o cartão
     re-renderiza no próximo render geral, sem recarregar o app. */
  const previa = typeof profile !== "undefined" && profile.role === "Vitor" && horaCuiabaMin() < 380;
  /* 29/12: curtir/comentar no cartão — a chave inclui as ações de
     cada poesia (curtidas, comentários, reações, alvo de resposta),
     senão curtida/comentário novo não redesenharia o cartão. */
  const idxAcoes = lista.length ? feedIndex() : null;
  const acoesSig = (id) => idxAcoes ? [
    (idxAcoes.likes.get(id) || []).slice().sort().join(","),
    (idxAcoes.comments.get(id) || []).slice().sort().join(","),
    (idxAcoes.reactions.get(id) || []).slice().sort().join(","),
    openReactionFor && idxAcoes.postOf.get(openReactionFor) === id ? "o:" + openReactionFor : "",
    commentReplyTo && commentReplyTo.postId === id
      ? "r:" + commentReplyTo.parentId + ":" + commentReplyTo.replyToId : "",
  ].join(";") : "";
  const key = [hoje, view, authorized, previa,
    typeof profile !== "undefined" ? profile.role : "",
    lista.map((x) => x.item.id + ":" + (x.item.updatedAt || 0) + ":" + (x.item.text || "").length
      + ":" + acoesSig(x.item.id)).join(","),
  ].join("|");
  if (key === poesiaRenderKey && card.children.length) { card.hidden = !authorized || view !== "home"; return; }
  poesiaRenderKey = key;
  card.hidden = !authorized || view !== "home";
  if (card.hidden) return;
  const arquivoAberto = !!(card.querySelector(".poesia-arquivo") && card.querySelector(".poesia-arquivo").open);
  /* Rascunho de comentário sobrevive à reconstrução (sync chegando
     enquanto digita não apaga o texto nem fecha o teclado). */
  const rascunhos = new Map();
  card.querySelectorAll(".comment-form").forEach((f) => {
    const inp = f.querySelector("input");
    if (f._post && inp && inp.value) rascunhos.set(f._post.id,
      { valor: inp.value, foco: document.activeElement === inp });
  });
  while (card.firstChild) card.firstChild.remove();
  const restaurarRascunhos = () => {
    if (!rascunhos.size) return;
    card.querySelectorAll(".comment-form").forEach((f) => {
      const r = f._post && rascunhos.get(f._post.id);
      const inp = f.querySelector("input");
      if (!r || !inp) return;
      inp.value = r.valor;
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      if (r.foco) { try { inp.focus({ preventScroll: true }); } catch (e) {} }
    });
  };
  const kicker = document.createElement("p"); kicker.className = "poesia-kicker";
  const titulo = document.createElement("h2");
  const meta = document.createElement("p"); meta.className = "poesia-meta";
  const texto = document.createElement("p"); texto.className = "poesia-texto";
  const assinatura = document.createElement("p"); assinatura.className = "poesia-assinatura";
  if (!lista.length) {
    /* Nenhuma poesia sincronizou ainda neste aparelho: cartão de
       espera, sem inventar poesia nem mostrar contagem. */
    kicker.textContent = "🌻 Poesias para Lenara";
    titulo.textContent = "Uma poesia para você";
    meta.textContent = "Uma poesia nova toda manhã, dedicada pelo Vitor.";
    texto.textContent = "Prepare o coração, Lenara: todo dia uma poesia diferente, aqui na galeria e no seu e-mail. 💛";
    assinatura.textContent = "Para Lenara.";
    card.append(kicker, titulo, meta, texto, assinatura);
    return;
  }
  /* A de hoje, se já sincronizou; senão a mais recente anterior,
     com a data dela (nunca fingindo ser a de hoje). O item não
     traz URL de arte, só o crédito no texto: a figura vem do mapa
     fechado POESIA_ARTES (v114), hospedada no próprio domínio. */
  const atual = lista[0], p = poesiaParse(atual.item);
  kicker.textContent = previa && atual.data === hoje
    ? "🌻 Prévia de hoje — para Lenara" : "🌻 Para Lenara";
  titulo.textContent = p.titulo;
  meta.textContent = fmtDate(atual.data);
  texto.textContent = p.texto;
  assinatura.textContent = p.assinatura;
  card.append(kicker, titulo, meta, texto);
  if (p.acrostico) card.appendChild(acrosticoEl(p.acrostico));
  card.appendChild(assinatura);
  if (p.credito) card.appendChild(poesiaArteEl(p.credito));
  /* 29/12 (ordem do Vitor): curtir e comentar também no cartão,
     mesmo sistema dos posts (targetId = id da poesia). */
  card.appendChild(postActions(atual.item, { semFav: true }));
  if (lista.length > 1) {
    const arquivo = document.createElement("details"); arquivo.className = "poesia-arquivo";
    const resumo = document.createElement("summary");
    resumo.textContent = "💌 Poesias anteriores ▾";
    arquivo.appendChild(resumo);
    let arquivoPronto = false;
    const preencherArquivo = () => {
      if (arquivoPronto) return; arquivoPronto = true;
      lista.slice(1).forEach((antiga) => {
        const pa = poesiaParse(antiga.item);
        const art = document.createElement("article");
        const h = document.createElement("h3"); h.textContent = pa.titulo;
        const d = document.createElement("p"); d.className = "poesia-meta"; d.textContent = fmtDate(antiga.data);
        const t = document.createElement("p"); t.textContent = pa.texto;
        const ass = document.createElement("p"); ass.className = "poesia-assinatura"; ass.textContent = pa.assinatura;
        art.append(h, d, t);
        art.appendChild(ass);
        if (pa.acrostico) art.appendChild(acrosticoEl(pa.acrostico));
        if (pa.credito) art.appendChild(poesiaArteEl(pa.credito));
        art.appendChild(postActions(antiga.item, { semFav: true }));
        arquivo.appendChild(art);
      });
    };
    arquivo.addEventListener("toggle", () => { if (arquivo.open) preencherArquivo(); });
    if (arquivoAberto) { arquivo.open = true; preencherArquivo(); }
    card.appendChild(arquivo);
  }
  restaurarRascunhos();
}
/* 29/12 (ordem do Vitor): no perfil, clicar numa postagem da grade
   abre a publicação completa estilo Instagram — conteúdo, autor,
   legenda/texto, data, curtir, comentar e as opções que já existem
   (menu •••, salvar, compartilhar...). Foto/texto reaproveitam o
   postCard do feed; poesia abre formatada como no cartão. Fechar
   volta à grade na mesma posição (rolagem da página preservada). */
let postViewId = "", postViewSig = "", postViewOpener = null, postViewScroll = 0;
function poesiaViewCard(item) {
  const p = poesiaParse(item);
  const card = document.createElement("article");
  card.className = "post-card poesia-view";
  card.appendChild(postHead(item));
  const corpo = document.createElement("div"); corpo.className = "poesia-view-corpo";
  const kicker = document.createElement("p"); kicker.className = "poesia-kicker";
  kicker.textContent = "🌻 Para Lenara";
  const titulo = document.createElement("h2"); titulo.textContent = p.titulo;
  const meta = document.createElement("p"); meta.className = "poesia-meta";
  meta.textContent = fmtDate(item.id.slice(7));
  const texto = document.createElement("p"); texto.className = "poesia-texto";
  texto.textContent = p.texto;
  const assinatura = document.createElement("p"); assinatura.className = "poesia-assinatura";
  assinatura.textContent = p.assinatura;
  corpo.append(kicker, titulo, meta, texto);
  if (p.acrostico) corpo.appendChild(acrosticoEl(p.acrostico));
  corpo.appendChild(assinatura);
  if (p.credito) corpo.appendChild(poesiaArteEl(p.credito));
  card.appendChild(corpo);
  card.appendChild(postActions(item));
  return card;
}
function renderPostView() {
  const tela = $("postView");
  if (!tela || !postViewId) return;
  const item = items.find((i) => i.id === postViewId && !i.deleted);
  if (!item || poesiaFutura(item)) { closePostView(); return; }
  const idx = feedIndex();
  const sig = postSig(item, false, idx) + "|" + (item.text || "").length;
  if (sig === postViewSig && $("postViewBody").children.length) return;
  postViewSig = sig;
  const corpo = $("postViewBody");
  const formAntigo = corpo.querySelector(".comment-form");
  const inpAntigo = formAntigo && formAntigo.querySelector("input");
  const rascunho = inpAntigo && inpAntigo.value
    ? { valor: inpAntigo.value, foco: document.activeElement === inpAntigo } : null;
  const rolagem = tela.scrollTop;
  while (corpo.firstChild) corpo.firstChild.remove();
  const ehPoesia = /^poesia-\d{4}-\d{2}-\d{2}$/.test(item.id || "");
  corpo.appendChild(ehPoesia ? poesiaViewCard(item) : postCard(item));
  tela.scrollTop = rolagem;
  if (rascunho) {
    const inp = corpo.querySelector(".comment-form input");
    if (inp) {
      inp.value = rascunho.valor;
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      if (rascunho.foco) { try { inp.focus({ preventScroll: true }); } catch (e) {} }
    }
  }
}
function openPostView(id) {
  const item = items.find((i) => i.id === id && !i.deleted);
  if (!item || poesiaFutura(item)) return;
  if (typeof pausarVideos === "function") pausarVideos();
  const tela = $("postView");
  if (!tela) return;
  const estavaFechada = tela.hidden;
  if (estavaFechada) {
    postViewOpener = document.activeElement;
    postViewScroll = window.scrollY;
  }
  postViewId = id; postViewSig = "";
  tela.hidden = false;
  document.documentElement.classList.add("lb-lock");
  if (estavaFechada) history.pushState({ postView: true }, "");
  renderPostView();
  tela.scrollTop = 0;
  if (estavaFechada) { try { $("postViewBack").focus({ preventScroll: true }); } catch (e) {} }
}
function closePostView(fromPop) {
  const tela = $("postView");
  if (!tela || tela.hidden) { postViewId = ""; return; }
  tela.hidden = true;
  postViewId = ""; postViewSig = "";
  document.documentElement.classList.remove("lb-lock");
  if (typeof pausarVideos === "function") pausarVideos();
  if (!fromPop && history.state && history.state.postView) { overlayPopSkip++; history.back(); }
  window.scrollTo({ top: postViewScroll, behavior: "auto" });
  const op = postViewOpener; postViewOpener = null;
  if (op && op.isConnected && op.focus) { try { op.focus({ preventScroll: true }); } catch (e) {} }
}
function feedIndex() {
  const likes = new Map(), comments = new Map(), photos = new Map(), reactions = new Map();
  const postOf = new Map(), canon = new Map(); // comentário → post; comentário → (autor → reação vencedora)
  const push = (m, k, v) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
  for (const i of items) {
    if (i.type === "reaction") continue; // reações (inclusive apagadas) entram no mapa canônico abaixo
    if (i.deleted) continue;
    if (i.type === "like") push(likes, i.targetId, i.id + i.author + ":" + (i.updatedAt || 0) + (syncBlocked(i) ? "!" : "")); /* v111: updatedAt na assinatura p/ o exato da curtida revivida redesenhar */
    else if (i.type === "comment") {
      /* v60: vínculo da resposta entra na assinatura: reparentar redesenha mesmo com updatedAt igual */
      push(comments, i.targetId, i.id + ":" + (i.updatedAt || 0) + ":" + (i.parentId || "") + ":" + (i.replyAuthor || "") + ":" + timeAgo(i.createdAt, i.date) + (syncBlocked(i) ? ":!" : "")); /* v100: rótulo entra na assinatura p/ o tick atualizar "há X" do comentário */
      postOf.set(i.id, i.targetId);
    } else if (i.type === "profile") photos.set(i.author, (i.updatedAt || 0) + ":" + (i.dataUrl || i.thumb || "").length);
  }
  for (const i of items) {
    if (i.type !== "reaction" || !PAIR_ROLES.includes(i.author) || typeof i.targetId !== "string") continue;
    let byAuthor = canon.get(i.targetId);
    if (!byAuthor) { byAuthor = new Map(); canon.set(i.targetId, byAuthor); }
    byAuthor.set(i.author, pickCanon(byAuthor.get(i.author), i));
  }
  for (const [cid, byAuthor] of canon) {
    const post = postOf.get(cid);
    if (!post) continue; // comentário apagado/ausente: reação não desenha
    for (const r of byAuthor.values()) {
      if (r.deleted) continue;
      push(reactions, post, cid + ":" + r.author + ":" + normEmoji(r.emoji) + ":" + (r.updatedAt || 0));
    }
  }
  return { likes, comments, photos, reactions, postOf };
}
/* v57: assinaturas separadas por parte do card. Curtida/comentário
   trocam só o bloco de ações; "há X min", fixar e lugar trocam só o
   cabeçalho; a foto (data URL base64) só é recriada quando a mídia,
   o texto ou a legenda mudam — sem redecodificar a imagem, sem
   salto de rolagem e sem matar o 🌻 do duplo toque. */
function mediaSig(s) {
  /* v70: vídeo assina pela capa/duração/prontidão, não pelo blob — baixar o
     vídeo (blob chega) não pode recriar o card no meio do play. */
  if (s.mediaType === "video") return s.id + ":v" + (s.durationMs || 0) + ":" + (s.thumb || "").length + ":" + (s.videoReady ? 1 : 0) + ":" + (syncBlocked(s) ? "!" : "") + ":" + (s.caption || "");
  return s.id + ":" + (s.dataUrl ? s.dataUrl.length : s.blob ? "b" + (s.blob.size || 0) : (s.srcUrl || s.thumb || "").length) + ":" + (s.thumb || "").length + ":" + (syncBlocked(s) ? "!" : "") + ":" + (s.caption || "");
}
function postSigs(p, thumb, idx) {
  const slides = p._slides || [p];
  if (thumb) return { b: ["t", p.type, p.id, p.author, p.caption, (p.thumb || "").length, slides.map(mediaSig).join(","), p.text].join("|"), h: "", a: "" };
  return {
    b: ["b", p.type, p.author, p.caption, p.text, slides.length > 1 ? "c" : "s", slides.map(mediaSig).join(",")].join("|"),
    h: ["h", profile.role, p.author, p.place, p.lat, p.lng, p.date, p.pinned, p.favorite, p.archived, p.hideLikes, p.commentsOff,
      p.caption, timeAgo(p.createdAt, p.date), idx.photos.get(p.author) || "", slides.map((s) => s.id).join(",")].join("|"),
    a: ["a", profile.role, p.id, p.favorite, p.hideLikes, p.commentsOff,
      (idx.likes.get(p.id) || []).slice().sort().join(","),
      (idx.comments.get(p.id) || []).slice().sort().join(","),
      /* v60: reações do post, fileira aberta e alvo de resposta só mudam este card */
      (idx.reactions.get(p.id) || []).slice().sort().join(","),
      openReactionFor && idx.postOf.get(openReactionFor) === p.id ? "o:" + openReactionFor : "",
      commentReplyTo && commentReplyTo.postId === p.id
        ? "r:" + commentReplyTo.parentId + ":" + commentReplyTo.replyToId + ":" + commentReplyTo.replyAuthor : ""].join("|"),
  };
}
function postSig(p, thumb, idx) { const s = postSigs(p, thumb, idx); return s.b + "#" + s.h + "#" + s.a; }
function keepCommentDraft(oldEl, newEl) {
  const i0 = oldEl.querySelector(".comment-form input"), i1 = newEl.querySelector(".comment-form input");
  if (i0 && i1 && i0.value) {
    i1.value = i0.value;
    if (document.activeElement === i0) { i1.focus(); try { i1.setSelectionRange(i0.selectionStart, i0.selectionEnd); } catch (e) {} }
  }
}
function preserveCardState(oldEl, newEl) {
  [...oldEl.classList].filter((c) => c.startsWith("fx")).forEach((c) => newEl.classList.add(c));
  if (oldEl.dataset.fx46Seen) newEl.dataset.fx46Seen = oldEl.dataset.fx46Seen;
  const t0 = oldEl.querySelector(".carousel-track"), t1 = newEl.querySelector(".carousel-track");
  if (t0 && t1 && t0.scrollLeft) requestAnimationFrame(() => { t1.scrollLeft = t0.scrollLeft; });
  keepCommentDraft(oldEl, newEl);
}
/* Troca o bloco de ações mantendo o MESMO <form> de comentário no
   lugar: no iPhone, remover o input focado fecha o teclado e focus()
   fora de um toque não reabre — o rascunho e o teclado ficam. */
function patchActions(oldWrap, newWrap) {
  const of = oldWrap.querySelector(":scope > .comment-form"), nf = newWrap.querySelector(":scope > .comment-form");
  if (!of || !nf) { keepCommentDraft(oldWrap, newWrap); oldWrap.replaceWith(newWrap); return; }
  /* v60: foco dentro da lista de reações/respostas sobrevive ao patch (teclado e leitor de tela) */
  const active = document.activeElement;
  const focusKey = active && oldWrap.contains(active) && active !== of.querySelector("input") && active.dataset
    ? active.dataset.focusKey || "" : "";
  [...oldWrap.children].forEach((c) => { if (c !== of) c.remove(); });
  [...newWrap.children].forEach((c) => { if (c !== nf) oldWrap.insertBefore(c, of); });
  of._post = nf._post;
  const oi = of.querySelector("input"), ni = nf.querySelector("input");
  /* chip e placeholder/aria vêm do alvo de resposta do post (estado global, não do DOM antigo) */
  if (of._post) syncReplyChip(of, of._post);
  if (oi && ni) { oi.placeholder = ni.placeholder; oi.setAttribute("aria-label", ni.getAttribute("aria-label") || ""); }
  if (focusKey) {
    const el = [...oldWrap.querySelectorAll("[data-focus-key]")].find((e) => e.dataset.focusKey === focusKey);
    if (el) el.focus();
  }
}
function patchCard(el, p, sigs) {
  if (el._sigH !== sigs.h) {
    const h = el.querySelector(":scope > .post-head");
    if (!h) return false;
    h.replaceWith(postHead(p)); el._sigH = sigs.h;
  }
  if (el._sigA !== sigs.a) {
    const a = el.querySelector(":scope > .post-actions-wrap");
    if (!a) return false;
    patchActions(a, postActions(p)); el._sigA = sigs.a;
  }
  return true;
}
/* Agendador: vários render() no mesmo frame (like + sync + idb)
   viram um só. renderNow() é síncrono (troca de aba dentro da
   View Transition precisa do DOM novo na hora). */
let renderQueued = false;

/* v63: boas-vindas com as fotos postadas pelos DOIS (Vitor e Lenara).
   So depois do login autorizado: deslogado, nenhuma foto do casal entra
   no DOM da abertura. Sem foto postada acessivel, fica a arte atual.
   Usa miniatura/acervo local ja sincronizado (offline ok). */
let showcaseFotos = [], showcaseFotoIdx = 0, showcaseTimer = null, showcaseChave = "";
function fotosBoasVindas() {
  if (!authorized) return [];
  const porAutor = { Vitor: [], Lenara: [] };
  /* v70: vídeo fica fora do fundo (a capa é pequena e ficaria borrada) */
  items.filter((i) => i && !i.deleted && i.type === "photo" && i.mediaType !== "video" &&
      (i.author === "Vitor" || i.author === "Lenara") && mediaSrc(i))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .forEach((i) => porAutor[i.author].push(i));
  const lista = [];
  for (let n = 0; lista.length < 8 && (porAutor.Vitor[n] || porAutor.Lenara[n]); n++) {
    if (porAutor.Vitor[n]) lista.push(porAutor.Vitor[n]);
    if (porAutor.Lenara[n] && lista.length < 8) lista.push(porAutor.Lenara[n]);
  }
  return lista;
}
function aplicarFotoBoasVindas() {
  const a = $("showcaseBgA"), b = $("showcaseBgB"), credito = $("showcaseCredit");
  if (!a || !showcaseFotos.length) return;
  const foto = showcaseFotos[showcaseFotoIdx % showcaseFotos.length];
  const src = mediaSrc(foto);
  const frente = showcaseFotoIdx % 2 === 0 ? a : b;
  const tras = frente === a ? b : a;
  if (frente && frente.getAttribute("src") !== src) frente.src = src;
  if (frente) { frente.style.opacity = "1"; frente.alt = "Foto postada por " + foto.author + " na galeria de vocês"; }
  if (tras) tras.style.opacity = "0";
  /* v64: a foto aparece UMA vez, cheia e nítida como fundo (mediaSrc,
     nunca a miniatura ampliada). Sem círculo duplicando a mesma foto
     (parecia erro e cortava o "LENARA"); a flor some neste modo via
     .sc-fotos no CSS e volta quando as fotos saem. */
  if (credito) credito.textContent = "📷 Foto de " + foto.author + " 🌻 Vitor & Lenara";
  const stage = document.querySelector(".showcase-stage");
  if (stage) stage.classList.add("sc-fotos");
}
function renderShowcaseFotos() {
  if (!authorized || !gateEntered || view !== "home") return;
  showcaseFotos = fotosBoasVindas();
  const chave = showcaseFotos.map((i) => i.id).join(",");
  if (!showcaseFotos.length) { clearInterval(showcaseTimer); showcaseTimer = null; return; }
  if (chave !== showcaseChave) { showcaseChave = chave; showcaseFotoIdx = 0; aplicarFotoBoasVindas(); }
  if (!showcaseTimer && showcaseFotos.length > 1 &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    showcaseTimer = setInterval(() => {
      if (!authorized || !gateEntered || document.hidden) return;
      showcaseFotoIdx++;
      aplicarFotoBoasVindas();
    }, 4000);
  }
}
function limparShowcaseFotos() {
  clearInterval(showcaseTimer); showcaseTimer = null;
  showcaseFotos = []; showcaseChave = ""; showcaseFotoIdx = 0;
  ["showcaseBgA", "showcaseBgB"].forEach((id) => {
    const el = $(id);
    if (el) { el.removeAttribute("src"); el.style.opacity = id === "showcaseBgA" ? "1" : "0"; }
  });
  const credito = $("showcaseCredit");
  if (credito) credito.textContent = "Girassóis · Vincent van Gogh 🌻 para LENARA";
  const stage = document.querySelector(".showcase-stage");
  if (stage) stage.classList.remove("sc-fotos");
}
/* v79 (missão 1 dos 20 — PRODUTO/ENG. REVERSA/DESIGNER): cartão
   "Neste dia" — memória do mesmo dia em meses/anos anteriores, ou a
   foto antiga do dia (escolha determinística pela data). Só leitura
   dos posts existentes: sem backend novo, sem custo, nada público. */
function memoriaDoDia() {
  const hoje = todayLocal();
  const fotos = items.filter((i) => !i.deleted && !i.archived && !isStory(i) &&
    !poesiaFutura(i) && i.date && i.date < hoje &&
    (i.dataUrl || i.thumb) && !["chat","like","comment","profile","reaction"].includes(i.type));
  if (!fotos.length) return null;
  const md = hoje.slice(5);
  const mesmoDia = fotos.filter((i) => i.date.slice(5) === md);
  if (mesmoDia.length) return { post: mesmoDia[0], titulo: "Neste dia 🌻" };
  const antigas = fotos.filter((i) => i.date < hoje.slice(0, 8) + "01" || i.date.slice(0, 7) < hoje.slice(0, 7));
  const pool = antigas.length ? antigas : fotos;
  let h = 0; for (const c of hoje) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return { post: pool[h % pool.length], titulo: "Uma memória para hoje 🌻" };
}
function renderNesteDia() {
  const box = $("nesteDia"); if (!box) return;
  const m = view === "home" ? memoriaDoDia() : null;
  if (!m) { box.hidden = true; box.innerHTML = ""; box._id = ""; return; }
  if (box._id === m.post.id && !box.hidden) return;
  box._id = m.post.id; box.hidden = false; box.innerHTML = "";
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "neste-dia-btn";
  btn.setAttribute("aria-label", m.titulo + ": abrir a memória de " + fmtDate(m.post.date));
  const img = document.createElement("img");
  img.src = mediaSrc(m.post); img.alt = ""; img.loading = "lazy"; img.decoding = "async";
  const tx = document.createElement("span"); tx.className = "neste-dia-tx";
  const t = document.createElement("strong"); t.textContent = m.titulo;
  const s = document.createElement("small");
  s.textContent = fmtDate(m.post.date) + (m.post.caption ? " · " + m.post.caption : " · toque para reviver");
  tx.append(t, s); btn.append(img, tx);
  btn.addEventListener("click", () => { vibrate(10); openLightbox(m.post.id); });
  box.appendChild(btn);
}
/* v79 (DADOS/SYNC + MOBILE): pede armazenamento persistente (anti
   despejo do navegador) e espelha não-lidas no selo do ícone. */
let persistPedido = false;
function pedirPersistencia() {
  if (persistPedido) return; persistPedido = true;
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) {}
}
function seloDoIcone(n) {
  try {
    if (n > 0 && navigator.setAppBadge) navigator.setAppBadge(n).catch(() => {});
    else if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
  } catch (e) {}
}
function render() {
  if (renderQueued) return;
  renderQueued = true;
  const run = () => { if (renderQueued) renderNow(); };
  requestAnimationFrame(run);
  setTimeout(run, 120); // rAF pausado (aba em 2º plano) não segura o estado
}
const nativeScrollAnchor = !!(window.CSS && CSS.supports && CSS.supports("overflow-anchor", "auto"));
function renderNow() {
  renderQueued = false;
  if (!authorized) { openReactionFor = null; commentReplyTo = null; return; } /* v60: sair da conta limpa o estado de resposta/reação */
  if (!gateEntered) return; /* v78: autorizado sem tocar em Entrar não renderiza o feed atrás do gate */
  renderStories(); renderProfile(); updateChatBadge(); updateNotifBadge(); renderPoesia(); renderPostView(); renderShowcaseFotos(); renderNesteDia(); pedirPersistencia();
  const isProfile = view === "profile";
  $("profileView").hidden = !isProfile;
  $("gallery").hidden = isProfile;
  document.querySelector(".stories-wrap").hidden = view !== "home";
  const datasCardEl = $("datasCard"); if (datasCardEl) datasCardEl.hidden = view !== "home";
  const showcaseEl = document.querySelector(".showcase");
  if (showcaseEl) {
    let seenToday = false;
    try { seenToday = localStorage.getItem("galeria-showcase-dia") === todayLocal(); } catch (e) {}
    showcaseEl.hidden = view !== "home" || seenToday;
  }
  document.querySelector(".search-row").hidden = view !== "search";
  const sf20 = $("searchFilters"); if (sf20) sf20.hidden = view !== "search";
  const sk20 = $("skeletonFeed"); if (sk20) sk20.hidden = itemsCarregados || isProfile;
  const gal20 = $("gallery"); if (gal20) gal20.setAttribute("aria-busy", String(!itemsCarregados));
  const lm20 = $("loadingMore"); if (lm20) lm20.hidden = !olderPhotosBusy;
  const list = timelineItems();
  const gallery = $("gallery");
  const mode = view === "search" ? "search-grid" : "feed";
  if (gallery.className !== mode) gallery.className = mode;
  $("emptyState").hidden = isProfile || list.length > 0 || !itemsCarregados;
  if (!list.length) {
    $("emptyState").querySelector("h2").textContent =
      view === "search" ? "Nada encontrado para essa busca 🌻" : "O jardim está esperando a primeira memória 🌻";
    const note = $("emptyState").querySelector(".empty-note");
    if (note) note.textContent = view === "search"
      ? "Tente outra palavra ou toque em Limpar busca para ver tudo de novo."
      : "Toque no + aqui embaixo e publique a primeira foto de vocês. Sem internet? Fica guardado neste aparelho e sobe depois.";
  }
  const sc = $("searchClear"); if (sc) sc.hidden = !(view === "search" && (search || filtros20.tipo || filtros20.autor || filtros20.fav || filtros20.mes));
  if (view === "search") renderBuscaGlobal20(list.length);
  const idx = feedIndex(), keep = new Set();
  const existing = new Map([...gallery.children].map((el) => [el.dataset.key, el]));
  const flipFirst = new Map(), flipReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let flipOk = !flipReduced && !document.hidden && mode === "feed" && existing.size > 0 &&
    !gallery.contains(document.activeElement);
  if (flipOk) [...gallery.children].slice(0, 10).forEach((el) => flipFirst.set(el.dataset.key, el.offsetTop));
  /* Âncora de rolagem manual (Safari/iOS não tem overflow-anchor):
     o card visível no topo fica parado mesmo se algo acima mudar. */
  let anchorKey = null, anchorTop = 0;
  if (!nativeScrollAnchor && !isProfile && !gallery.hidden && existing.size && window.scrollY > 80) {
    for (const el of gallery.children) {
      const r = el.getBoundingClientRect();
      if (r.bottom > 0) { anchorKey = el.dataset.key; anchorTop = r.top; break; }
    }
  }
  groupCarousel(list).forEach((p, i) => {
    const thumb = view === "search";
    const key = thumb ? "t:" + (p.carouselId || p.id) : p.carouselId && p._slides ? "c:" + p.carouselId : "p:" + p.id;
    keep.add(key);
    const sigs = postSigs(p, thumb, idx);
    let el = existing.get(key);
    if (!el || el._sigB !== sigs.b || (!thumb && !patchCard(el, p, sigs))) {
      const novo = thumb ? (p.type === "text" ? textTile(p) : searchThumb(p)) : postCard(p);
      novo.dataset.key = key; novo._sigB = sigs.b; novo._sigH = sigs.h; novo._sigA = sigs.a;
      if (el) { preserveCardState(el, novo); el.replaceWith(novo); memForget(el); pararVideoEm(el); } // v70: sem áudio órfão
      el = novo;
    }
    if (gallery.children[i] !== el) gallery.insertBefore(el, gallery.children[i] || null);
  });
  [...gallery.children].forEach((el) => { if (!keep.has(el.dataset.key)) { el.remove(); memForget(el); pararVideoEm(el); } }); // v67: unobserve; v70: solta vídeo
  if (anchorKey) {
    const a = [...gallery.children].find((el) => el.dataset.key === anchorKey);
    const dy = a ? a.getBoundingClientRect().top - anchorTop : 0;
    if (Math.abs(dy) > 1) { window.scrollBy(0, dy); flipOk = false; }
  }
  if (flipOk) {
    const entering = [...gallery.children].filter((el) => !flipFirst.has(el.dataset.key));
    const leaving = [...flipFirst.keys()].filter((k) => !keep.has(k));
    if (entering.length + leaving.length <= 3) {
      /* v57: lê todas as posições finais antes de escrever (flip-live): sem layout forçado por card */
      const flipLast = new Map([...gallery.children].slice(0, 10).map((el) => [el, el.offsetTop]));
      [...gallery.children].slice(0, 10).forEach((el, i) => {
        if (!el.animate) return;
        el.classList.add("flip-live");
        let anim;
        if (!flipFirst.has(el.dataset.key)) {
          anim = el.animate(springKeyframes(24, 0.985, 0), { duration: 420, delay: Math.min(i * 40, 120), fill: "backwards" });
        } else {
          const dy = Math.max(-window.innerHeight * 0.9, Math.min(window.innerHeight * 0.9, flipFirst.get(el.dataset.key) - flipLast.get(el)));
          if (Math.abs(dy) <= 2) { el.classList.remove("flip-live"); return; }
          anim = el.animate(springKeyframes(dy, 1, 1), { duration: Math.min(560, Math.max(320, 320 + Math.abs(dy) * 0.25)), fill: "backwards" });
        }
        const done = () => el.classList.remove("flip-live");
        if (anim.finished) anim.finished.then(done).catch(done); else setTimeout(done, 600);
      });
    }
  }
  maybeLoadOlderPhotos(); // feed curto (sem rolagem) também completa
}
/* v67: memória do feed. Foto CHEIA (mediaSrc) só perto da tela: longe,
   o src sai (solta o bitmap decodificado) e a string fica no WeakMap —
   nunca em dataset/atributo (duplicaria o dataUrl gigante no DOM). Ao
   voltar perto, o MESMO src volta (qualidade idêntica). Margem de 150%
   da viewport na vertical: decodifica antes de entrar na tela. Carrossel
   é uma unidade só: perto = slide atual ±1 (o próximo já pronto, sem
   decodificar todos). Sem IntersectionObserver: src direto, como antes.
   Só retira o src depois que o observer confirma longe (1ª foto não pisca). */
const memSrcs = new WeakMap(); // unidade (img ou .carousel) -> { src | slides, near }
function memFp(s) { s = s || ""; return s.length + ":" + s.slice(0, 48) + ":" + s.slice(-48); }
function memSet(img, src, on) {
  if (on) { if (img.getAttribute("src") !== src) img.src = src; img.classList.remove("mem-off"); }
  else if (img.hasAttribute("src")) { img.removeAttribute("src"); img.classList.add("mem-off"); }
}
function memApply(unit) {
  const d = memSrcs.get(unit); if (!d) return;
  if (!d.slides) { memSet(unit, d.src, d.near); return; }
  const i = d.track._idx || 0;
  d.slides.forEach((s, j) => memSet(s.img, s.src, d.near && Math.abs(j - i) <= 1));
}
const memIO = typeof IntersectionObserver === "function" ? new IntersectionObserver((entries) => {
  entries.forEach((e) => {
    const d = memSrcs.get(e.target);
    if (!d || !e.target.isConnected) { memIO.unobserve(e.target); return; } // card saiu: não vaza
    d.near = e.isIntersecting; memApply(e.target);
  });
}, { rootMargin: "150% 50% 150% 50%" }) : null;
function memWatch(img) {
  const src = img.getAttribute("src") || "";
  img.dataset.mfp = memFp(src); // fingerprint curto p/ fx46/fx49 (src pode sair)
  if (!memIO || !src) return;
  memSrcs.set(img, { src, near: true }); memIO.observe(img);
}
function memWatchCarousel(wrap, track) {
  const slides = [...track.querySelectorAll(".carousel-slide img")].map((img) => {
    const src = img.getAttribute("src") || ""; img.dataset.mfp = memFp(src); return { img, src };
  });
  if (!memIO) return;
  memSrcs.set(wrap, { slides, track, near: true }); memIO.observe(wrap);
}
function memForget(root) {
  if (!memIO || !root || !root.querySelectorAll) return;
  if (memSrcs.has(root)) memIO.unobserve(root);
  root.querySelectorAll(".carousel, .post-media img, .search-thumb img").forEach((u) => memIO.unobserve(u));
}
function searchThumb(p, abrirPublicacao) {
  const b = document.createElement("button"); b.type = "button"; b.className = "search-thumb"; b.dataset.postId = p.id;
  const img = document.createElement("img"); img.loading = "lazy"; img.decoding = "async"; img.width = 360; img.height = 360;
  img.src = mediaThumbSrc(p); img.alt = p.caption || "Foto de Vitor e Lenara";
  memWatch(img); // v67: grade segue miniatura, só com memória
  b.appendChild(img);
  if (p._slides && p._slides.length > 1) { const bd = document.createElement("span"); bd.className = "thumb-badge"; bd.textContent = "▦ " + p._slides.length; b.appendChild(bd); }
  /* v70: vídeo na grade = capa + ▶ + duração (nada toca nem baixa aqui) */
  const vid = (p._slides || [p]).find((s) => s.mediaType === "video");
  if (vid) {
    const pl = document.createElement("span"); pl.className = "thumb-play"; pl.setAttribute("aria-hidden", "true"); pl.textContent = "▶";
    const du = document.createElement("span"); du.className = "thumb-dur"; du.setAttribute("aria-hidden", "true"); du.textContent = fmtDur(vid.durationMs);
    b.append(pl, du);
    b.setAttribute("aria-label", "Vídeo de " + (p.author || "Vitor e Lenara") + ", " + durFalada(vid.durationMs) + (p.caption ? ": " + p.caption : ""));
    img.alt = "";
  }
  b.addEventListener("click", () => { if (abrirPublicacao) openPostView(p.id); else openLightbox(p.id); });
  return b;
}
function textTile(p, abrirPublicacao) {
  const b = document.createElement("button"); b.type = "button";
  b.className = "search-thumb text-tile"; b.dataset.postId = p.id;
  b.setAttribute("aria-expanded", "false");
  b.setAttribute("aria-label", "Expandir texto de " + (p.author || "Vitor e Lenara"));
  const body = document.createElement("span"); body.className = "text-tile-body";
  body.textContent = p.text || "";
  const badge = document.createElement("span"); badge.className = "thumb-badge";
  badge.textContent = String(p.id || "").startsWith("poesia-") ? "🌻" : "✍️";
  b.append(body, badge);
  b.addEventListener("click", () => {
    if (abrirPublicacao) { openPostView(p.id); return; }
    const open = b.classList.toggle("text-tile-open");
    b.setAttribute("aria-expanded", String(open));
    b.setAttribute("aria-label", (open ? "Recolher" : "Expandir") + " texto de " + (p.author || "Vitor e Lenara"));
  });
  return b;
}
/* v58 (Claude CEO): guarda a proporção real da foto em --ar, com clamp
   4:5 (retrato) a 1.91:1 (paisagem). Sem metadado de dimensões no item,
   a reserva inicial é 4:5 e a caixa ajusta uma vez ao carregar. */
function feedAspect(box, img) {
  const apply = () => {
    if (!img.naturalWidth || !img.naturalHeight) return;
    const ratio = Math.min(1.91, Math.max(4 / 5, img.naturalWidth / img.naturalHeight));
    box.style.setProperty("--ar", String(ratio));
  };
  img.addEventListener("load", apply, { once: true });
  if (img.complete) apply();
}
function postCard(p) {
  const card = document.createElement("article"); card.className = "post-card";
  card.appendChild(postHead(p));
  if (p.type === "text") {
    const body = document.createElement("div"); body.className = "post-text"; body.textContent = p.text || "";
    card.appendChild(body);
  } else if (p._slides && p._slides.length > 1) {
    card.appendChild(carouselEl(p));
  } else if (p.mediaType === "video") {
    /* v70: capa sempre; toque = baixar (se preciso) e play/pause aqui.
       v75: dois toques no vídeo curte igual Instagram (videoBox). */
    const media = document.createElement("div"); media.className = "post-media post-media-video";
    const box = videoBox(p);
    feedAspect(media, box.querySelector(".video-poster"));
    media.appendChild(box);
    card.appendChild(media);
  } else {
    const media = document.createElement("div"); media.className = "post-media";
    const img = document.createElement("img"); img.loading = "lazy"; img.decoding = "async";
    img.width = 1080; img.height = 1350; // reserva 4:5; feedAspect ajusta para a proporção real (v58)
    feedAspect(media, img);
    img.src = mediaSrc(p); img.alt = p.caption || "Foto de Vitor e Lenara";
    memWatch(img); // v67: foto cheia, solta o bitmap quando longe
    const burst = likeBurstEl();
    media.append(img, burst);
    bindDoubleTap(media, "foto-" + p.id,
      () => openLightbox(p.id),
      () => doubleTapLike(p, burst));
    card.appendChild(media);
  }
  const seloSync = syncRetryBadge(p._slides || [p]);
  if (seloSync) card.appendChild(seloSync);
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
  const seen = seenStoryIds();
  ["Vitor", "Lenara"].forEach((author) => {
    const mine = author === profile.role;
    const theirs = activeStories().filter((s) => s.author === author);
    const latest = theirs[theirs.length - 1];
    const b = document.createElement("button"); b.type = "button"; b.className = "story-bubble";
    const ring = document.createElement("span");
    ring.className = "story-ring" + (!latest ? " no-story" : theirs.every((s) => seen.includes(s.id)) ? " seen" : "");
    b.setAttribute("aria-label", theirs.length ? "Ver story de " + author : mine ? "Adicionar story" : "Ver perfil de " + author);
    if (latest && latest.mediaType === "video" && !latest.thumb) {
      // story em vídeo não tem miniatura: <img> com blob de vídeo ficava quebrado
      const v = document.createElement("video");
      v.muted = true; v.playsInline = true; v.setAttribute("playsinline", ""); v.preload = "metadata";
      v.setAttribute("aria-hidden", "true"); v.src = videoSrc(latest) + (videoSrc(latest) ? "#t=0.1" : ""); // v70: story local antigo (sem capa)
      ring.appendChild(v);
    } else if (latest) {
      const img = document.createElement("img"); img.src = mediaThumbSrc(latest); img.alt = "";
      img.decoding = "async";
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
let profileGridSig = "";
function renderProfile() {
  /* v57: perfil escondido não é recriado a cada curtida/sync (antes
     recriava a grade inteira de miniaturas base64 em todo render) */
  if (view !== "profile") return;
  const who = profileWho || profile.role || "Vitor";
  $("profileName").textContent = who;
  const av = $("profileAvatar");
  av.className = "avatar big";
  fillAvatar(av, who);
  const pb = $("profileBack"); if (pb) pb.hidden = who === profile.role;
  $("viewVitor").classList.toggle("active", who === "Vitor");
  $("viewLenara").classList.toggle("active", who === "Lenara");
  $("viewVitor").setAttribute("aria-selected", String(who === "Vitor"));
  $("viewLenara").setAttribute("aria-selected", String(who === "Lenara"));
  const mineAll = items.filter((i) => !i.deleted && i.author === who && !poesiaFutura(i) && !["chat","like","comment","story","profile","reaction"].includes(i.type));
  const mine = mineAll.filter((i) => !i.archived);
  $("countPosts").textContent = groupCarousel(mine).length;
  const nTexts = mine.filter((i) => i.type === "text" && !poesiaFutura(i)).length;
  $("countTexts").textContent = nTexts;
  const textsLabel = $("countTextsLabel"); if (textsLabel) textsLabel.textContent = nTexts === 1 ? "texto" : "textos";
  $("countFavs").textContent = groupCarousel(mine.filter((i) => isFav(i, profileWho) && !i.archived)).length;
  const mineIds = new Set(mine.map((p) => p.id));
  $("countLikes").textContent = items.filter((i) => i.type === "like" && !i.deleted && mineIds.has(i.targetId)).length;
  document.querySelectorAll("[data-ptab]").forEach((b) => {
    const on = b.dataset.ptab === profileTab;
    b.classList.toggle("active", on); b.setAttribute("aria-selected", String(on));
  });
  const box = $("profileContent");
  /* 29/12 (ordem do Vitor): poesias liberadas de volta à grade do
     perfil, novas e antigas. Elas já entravam no filtro, mas a
     ordenação por createdAt as enterrava: as pré-publicadas têm
     createdAt fixo de 18/12, então a poesia de hoje caía atrás de
     tudo que veio depois. Ordena pela data do item (poesia: a data
     do id), com createdAt de desempate. Futura segue fora pelo
     poesiaFutura no mineAll — nunca aparece antes do dia. */
  const tsGrade = (i) => {
    const m = /^poesia-(\d{4}-\d{2}-\d{2})$/.exec(i.id || "");
    const d = parseDate(m ? m[1] : i.date);
    return d ? d.getTime() : (i.createdAt || 0);
  };
  let list = (profileTab === "archived" && who === profile.role ? mineAll.filter((i) => i.archived) : mine)
    .slice().sort((a, b) => (!!b.pinned - !!a.pinned) || tsGrade(b) - tsGrade(a) ||
      (b.createdAt || 0) - (a.createdAt || 0) || String(b.id).localeCompare(String(a.id)));
  if (profileTab === "texts") list = list.filter((i) => i.type === "text");
  if (profileTab === "favs") list = list.filter((i) => isFav(i, profileWho) && !i.archived);
  list = groupCarousel(list);
  renderIgProfile(who, mine);
  /* só recria a grade se algo visível nela mudou (preserva rolagem) */
  const pidx = feedIndex();
  const gsig = [who, profileTab, profile.role, list.length].concat(list.map((p) => postSig(p, profileTab !== "texts", pidx))).join("\n");
  if (gsig === profileGridSig && box.firstChild) return;
  profileGridSig = gsig;
  box.innerHTML = "";
  if (!list.length) {
    const e = document.createElement("p"); e.className = "profile-empty";
    e.textContent = { grid: "Nenhuma publicação ainda 🌻 Toque no + para publicar a primeira.",
      texts: "Nenhum texto ainda ✍️", favs: "Nada salvo ainda ⭐ Toque na estrela de uma publicação.",
      archived: "Nada arquivado 🗄️" }[profileTab] || "Nada aqui ainda 🌻";
    box.appendChild(e);
    if (profileTab === "grid" && who === profile.role) {
      const cta = document.createElement("button"); cta.type = "button"; cta.className = "primary-btn";
      cta.textContent = "Publicar a primeira 🌻"; cta.addEventListener("click", () => openSheet("photo"));
      box.appendChild(cta);
    }
    return;
  }
  if (profileTab === "texts") { list.forEach((p) => box.appendChild(postCard(p))); return; }
  const grid = document.createElement("div"); grid.className = "search-grid";
  list.forEach((p) => grid.appendChild(p.type === "text" ? textTile(p, true) : searchThumb(p, true)));
  box.appendChild(grid);
}
function updateChatBadge() {
  if (!gateEntered) return; /* v78: selo só depois de Entrar */
  const unread = chatMessages().filter((m) => m.author !== profile.role &&
    !(m.readBy || []).includes(profile.role)).length;
  const badge = $("chatBadge");
  if (badge) { badge.hidden = !unread; badge.textContent = unread; }
}

/* ---------------- Publicar (foto / texto / story) ---------------- */
let sheetGen = 0; // muda ao fechar: prévias async antigas não voltam
let storyPreviewUrl = "";
/* v70: metadados dos vídeos escolhidos (sonda) e miniaturas da prévia,
   por arquivo; videoCtrl existe só enquanto um vídeo é preparado. */
let pendingMeta = new Map(), pendingPrev = new Map(), storyMeta = null, videoCtrl = null;
function revokeStoryPreview() {
  if (storyPreviewUrl) { try { URL.revokeObjectURL(storyPreviewUrl); } catch (e) {} storyPreviewUrl = ""; }
}
/* v70: prévia com ✕ remover (foto e vídeo) e, no vídeo, capa + ▶ + duração */
function renderPreviewRow() {
  const row = $("previewRow"); if (!row) return;
  row.innerHTML = "";
  row.hidden = !pendingFiles.length;
  pendingFiles.forEach((f, i) => {
    const video = isVideoFile(f);
    const tile = document.createElement("div"); tile.className = "preview-tile" + (video ? " preview-video" : "");
    const img = document.createElement("img");
    const src = pendingPrev.get(f) || "";
    img.alt = video ? "Capa do vídeo " + (i + 1) : "Prévia da foto " + (i + 1);
    if (src) img.src = src; else { img.className = "preview-broken"; img.alt = (video ? "Vídeo" : "Foto") + " ilegível neste aparelho"; }
    tile.appendChild(img);
    if (video) {
      const meta = pendingMeta.get(f) || {};
      const pl = document.createElement("span"); pl.className = "preview-play"; pl.setAttribute("aria-hidden", "true"); pl.textContent = "▶";
      const du = document.createElement("span"); du.className = "preview-dur"; du.setAttribute("aria-hidden", "true"); du.textContent = fmtDur(meta.durationMs);
      tile.append(pl, du);
    }
    const rm = document.createElement("button"); rm.type = "button"; rm.className = "preview-remove";
    rm.textContent = "✕"; rm.disabled = publishing;
    rm.setAttribute("aria-label", "Remover " + (video ? "vídeo " : "foto ") + (i + 1));
    rm.addEventListener("click", () => {
      if (publishing) return;
      pendingFiles = pendingFiles.filter((x) => x !== f);
      pendingMeta.delete(f); pendingPrev.delete(f);
      renderPreviewRow(); refreshPublishBtn();
    });
    tile.appendChild(rm);
    row.appendChild(tile);
  });
  const note = $("previewNote");
  if (note) {
    const vids = pendingFiles.filter(isVideoFile);
    if (!vids.length) { note.hidden = true; note.textContent = ""; }
    else {
      const totalMs = vids.reduce((s, f) => s + ((pendingMeta.get(f) || {}).durationMs || 0), 0);
      const converte = vids.some((f) => pendingMeta.get(f) && !videoPassaDireto(f, pendingMeta.get(f)));
      note.hidden = false;
      note.textContent = "🎬 " + vids.length + (vids.length === 1 ? " vídeo · " : " vídeos · ") + fmtDur(totalMs) +
        (converte ? " · será convertido aqui no aparelho (leva o tempo do vídeo; deixe o app aberto)" : " · vai o original, qualidade máxima");
    }
  }
}
function progressoPublicar(texto, frac) {
  const box = $("publishProgress"); if (!box) return;
  if (texto === null) { box.hidden = true; return; }
  box.hidden = false;
  $("publishProgressText").textContent = texto;
  const bar = $("publishProgressBar");
  if (frac === undefined || frac === null) bar.removeAttribute("value"); else bar.value = Math.round(frac * 100);
}
/* Preparo com progresso honesto (tempo decorrido/duração) + cancelar. */
async function prepararComProgresso(f, info, idx, total) {
  const pre = total > 1 ? "Vídeo " + (idx + 1) + " de " + total + " · " : "";
  const direto = videoPassaDireto(f, info);
  videoCtrl = { cancelado: false, erro: null };
  const cancel = $("publishCancelBtn"); if (cancel) cancel.hidden = direto;
  progressoPublicar(pre + (direto ? "guardando o vídeo original (qualidade máxima)…"
    : "preparando… leva o tempo do vídeo (" + fmtDur(info.durationMs) + "), deixe o app aberto nesta tela"), direto ? null : 0);
  let marco = -1;
  try {
    return await prepararVideo(f, info, (fr) => {
      const pct = Math.round(fr * 100);
      const bar = $("publishProgressBar"); if (bar) bar.value = pct;
      if (Math.floor(pct / 25) !== marco) { // leitor de tela: só marcos de 25%
        marco = Math.floor(pct / 25);
        $("publishProgressText").textContent = pre + "preparando o vídeo… " + pct + "% — deixe o app aberto nesta tela";
      }
    }, videoCtrl);
  } finally { videoCtrl = null; }
}
function openSheet(type) {
  pausarVideos(); // v70
  if (type) setPublishType(type);
  const jaAberta = !$("publishSheet").hidden;
  $("sheetBackdrop").hidden = false;
  $("publishSheet").hidden = false;
  $("dateInput").value = todayLocal();
  $("textDateInput").value = todayLocal();
  $("publishAuthor").textContent = profile.role ? "Publicando como " + profile.role + " 🌻" : "";
  bindCaptionLimit("captionInput"); bindCaptionLimit("storyCaptionInput");
  refreshPublishBtn();
  if (!jaAberta) history.pushState({ sheet: true }, ""); // sem entrada duplicada no histórico
}
function closeSheet(fromPop) {
  /* v70: fechar no meio do preparo do vídeo perderia o trabalho sem
     explicação — bloqueia (ou, pelo "voltar", cancela de verdade). */
  if (videoCtrl) {
    if (!fromPop) { snackbar("Espere terminar de preparar o vídeo — ou toque em Cancelar 🌻"); return; }
    videoCtrl.cancelado = true;
  }
  $("sheetBackdrop").hidden = true;
  $("publishSheet").hidden = true;
  sheetGen++;
  pendingFiles = []; storyFile = null; pendingLocation = null; pendingCarouselId = "";
  pendingMeta = new Map(); pendingPrev = new Map(); storyMeta = null;
  progressoPublicar(null);
  const _pn = $("previewNote"); if (_pn) { _pn.hidden = true; _pn.textContent = ""; }
  const _ls = $("locationStatus"); if (_ls) _ls.textContent = "Opcional — só vocês dois veem.";
  const _ts = $("textLocationStatus"); if (_ts) _ts.textContent = "Opcional — só vocês dois veem.";
  const _cl = $("clearLocationBtn"); if (_cl) _cl.hidden = true;
  $("previewRow").hidden = true; $("previewRow").innerHTML = "";
  $("storyPreview").hidden = true; $("storyPreview").innerHTML = "";
  revokeStoryPreview();
  ["captionInput","placeInput","textInput","textPlaceInput","storyCaptionInput"]
    .forEach((id) => { $(id).value = ""; });
  ["cameraInput","galleryInput","storyCameraInput","storyGalleryInput","filmInput"]
    .forEach((id) => { if ($(id)) $(id).value = ""; }); // limpa input (correção Claude)
  if (!fromPop && history.state && history.state.sheet) { overlayPopSkip++; history.back(); }
}
function setPublishType(type) {
  publishType = type;
  document.querySelectorAll("[data-type]").forEach((b) =>
    b.classList.toggle("active", b.dataset.type === type));
  document.querySelectorAll("[data-type]").forEach((b) =>
    b.setAttribute("aria-selected", String(b.dataset.type === type)));
  $("photoPane").hidden = type !== "photo";
  $("textPane").hidden = type !== "text";
  $("storyPane").hidden = type !== "story";
  refreshPublishBtn();
}
function refreshPublishBtn() {
  if (publishing) { // não reabilita nem troca o rótulo no meio do envio (clique duplo)
    $("publishBtn").disabled = true; $("publishBtn").textContent = "Publicando…"; return;
  }
  const ok = publishType === "photo" ? pendingFiles.length > 0
    : publishType === "text" ? $("textInput").value.trim().length > 0
    : !!storyFile;
  $("publishBtn").disabled = !ok;
  $("publishBtn").textContent = publishType === "story" ? "Publicar story (24h)" : "Publicar";
}
/* v56 câmera retrô com filtros de filme (camera-fx.js + camera.js, carregados antes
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
/* Alguns seletores do Android entregam HEIC/HEIF com type vazio ou
   octet-stream: antes eram descartados em silêncio. Agora entram e, se o
   aparelho não decodificar, a mensagem explica (HEIC → JPEG). */
const IMG_EXT = /\.(jpe?g|png|gif|webp|heic|heif|avif|bmp)$/i;
const isImageFile = (f) => !!f && ((f.type || "").startsWith("image/") || IMG_EXT.test(f.name || ""));
async function onFilesChosen(input) {
  const all = Array.from(input.files || []);
  /* v70: galeria aceita foto E vídeo misturados (carrossel até 10) */
  const files = all.filter((f) => isImageFile(f) || isVideoFile(f));
  input.value = ""; // permite escolher a mesma foto de novo
  if (publishing) { snackbar("Espere terminar de publicar para escolher mais fotos 🌻"); return; }
  if (all.length > files.length)
    snackbar((all.length - files.length) + " arquivo(s) não são foto nem vídeo e ficaram de fora.", 6000);
  if (!files.length) return;
  const gen = sheetGen;
  const room = Math.max(0, 10 - pendingFiles.length);
  const chosen = files.slice(0, room);
  if (files.length > chosen.length)
    snackbar("Carrossel vai até 10 fotos/vídeos — " + (files.length - chosen.length) + " ficaram de fora.", 6000);
  const row = $("previewRow");
  row.hidden = false;
  let ilegivel = 0;
  const recusas = [];
  for (const f of chosen) {
    if (isVideoFile(f)) {
      /* Sonda antes de aceitar: duração/capa. Acima do limite ou ilegível
         NÃO entra (mensagem honesta, nada gravado). */
      const note = $("previewNote"); if (note) { note.hidden = false; note.textContent = "🎬 lendo o vídeo…"; }
      let info = null, motivo = null;
      try { info = await sondarVideo(f); motivo = videoRecusado(f, info); }
      catch (e) { motivo = mensagemErroVideo(e) + " Nada foi publicado."; }
      if (gen !== sheetGen) return; // folha fechada durante a sonda
      if (motivo) { recusas.push(motivo); renderPreviewRow(); continue; }
      pendingMeta.set(f, info); pendingPrev.set(f, info.thumb);
    } else {
      const src = await fileToDataUrl(f, 240).catch(() => "");
      if (gen !== sheetGen) return; // folha fechada durante a prévia: não deixa prévia fantasma
      if (!src) ilegivel++;
      pendingPrev.set(f, src);
    }
    if (pendingFiles.length < 10) pendingFiles.push(f);
    renderPreviewRow(); refreshPublishBtn();
  }
  renderPreviewRow(); refreshPublishBtn(); vibrate();
  if (recusas.length) snackbar("⚠️ " + recusas[0], 10000);
  else if (ilegivel) snackbar("⚠️ " + ilegivel + " foto(s) não abriram neste aparelho (prévia em branco) — podem falhar ao publicar. HEIC/iCloud costuma ser o motivo.", 8000);
  else if (pendingFiles.length > 1) snackbar("▦ Carrossel com " + pendingFiles.length + " itens — deslize para ver 🌻");
}
async function onStoryChosen(input) {
  const f = (input.files || [])[0];
  input.value = "";
  if (!f) return;
  if (publishing) { snackbar("Espere terminar de publicar 🌻"); return; }
  const video = isVideoFile(f);
  if (!video && !isImageFile(f)) { snackbar("Escolha uma foto ou um vídeo para o story 🌻"); return; }
  if (!video && f.size > 25 * 1024 * 1024) { snackbar("Story muito grande (máx. 25 MB). Tente um arquivo menor."); return; }
  const gen = sheetGen;
  if (video) {
    /* v70: story em vídeo sincroniza (pedaços, como no feed): sonda e
       limite ANTES de aceitar; recusado não substitui o story escolhido. */
    let info = null, motivo = null;
    snackbar("🎬 lendo o vídeo…", 4000);
    try { info = await sondarVideo(f); motivo = videoRecusado(f, info); }
    catch (e) { motivo = mensagemErroVideo(e) + " Nada foi publicado."; }
    if (gen !== sheetGen) return;
    if (motivo) { snackbar("⚠️ " + motivo, 10000); return; }
    storyMeta = info;
  } else storyMeta = null;
  storyFile = f;
  const box = $("storyPreview");
  box.innerHTML = ""; box.hidden = false;
  revokeStoryPreview();
  if (video) {
    const v = document.createElement("video");
    storyPreviewUrl = URL.createObjectURL(f);
    v.src = storyPreviewUrl; v.controls = true; v.playsInline = true; v.muted = true;
    v.setAttribute("playsinline", "");
    if (storyMeta && storyMeta.thumb) v.poster = storyMeta.thumb;
    box.appendChild(v);
    snackbar("🎬 Story em vídeo (" + fmtDur(storyMeta.durationMs) + ") sincroniza com o outro celular e some em 24 h." +
      (videoPassaDireto(f, storyMeta) ? "" : " Vai ser convertido aqui (leva o tempo do vídeo)."), 7000);
  } else {
    const src = await fileToDataUrl(f, 480).catch(() => "");
    if (gen !== sheetGen || storyFile !== f) return;
    const img = document.createElement("img");
    img.alt = "Prévia do story";
    if (src) img.src = src;
    else {
      img.alt = "Foto ilegível neste aparelho"; img.className = "preview-broken";
      snackbar("⚠️ Essa foto não abriu neste aparelho — pode falhar ao publicar. HEIC/iCloud costuma ser o motivo.", 8000);
    }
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
  if (!authorized) return;
  const type = publishType;
  if (publishing) return;
  if (!profile.role) { openProfile(true); return; }
  const author = profile.role;
  const legendaAtual = type === "photo" ? $("captionInput").value.trim()
    : type === "story" ? $("storyCaptionInput").value.trim() : "";
  if (!captionOk(legendaAtual)) return; // folha fica aberta com o texto
  let saved = 0;
  const falhas = [];
  const gen = sheetGen; // se a folha for fechada no meio, não reabre estado antigo
  publishing = true;
  $("publishBtn").disabled = true;
  $("publishBtn").textContent = "Publicando…";
  document.querySelectorAll(".preview-remove").forEach((b) => { b.disabled = true; }); // v70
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
          if (isVideoFile(f)) {
            /* v70: vídeo vira item do carrossel com manifesto + blob local;
               os pedaços sobem pela fila (firebase-sync.js). */
            const info = pendingMeta.get(f) || await sondarVideo(f);
            const motivo = videoRecusado(f, info);
            if (motivo) throw erroLocal("local/video-long", motivo);
            const prep = await prepararComProgresso(f, info, idx, files.length);
            const item = { ...baseItem("photo"), ...videoCampos(prep, info), caption, place, date, author,
              carouselId, carouselIndex: startIndex + idx,
              lat: geo ? geo.lat : null, lng: geo ? geo.lng : null };
            await idbPut(item); items.push(item); saved++;
            continue;
          }
          const { dataUrl, thumb } = await photoToDataUrls(f);
          const item = { ...baseItem("photo"), dataUrl, thumb, caption, place, date, author, mediaType: "image",
            carouselId, carouselIndex: startIndex + idx,
            lat: geo ? geo.lat : null, lng: geo ? geo.lng : null };
          await idbPut(item); items.push(item); saved++;
        } catch (e) {
          console.error("publicar foto", idx + 1, e);
          falhas.push({ file: f, idx, e });
          if (e && e.code === "local/cancelled") {
            /* cancelou: o resto também fica na folha, sem publicar */
            for (let j = idx + 1; j < files.length; j++) falhas.push({ file: files[j], idx: j, e });
            break;
          }
        }
      }
      progressoPublicar(null);
      if (falhas.length && gen === sheetGen) {
        /* Folha continua aberta só com as que falharam: legenda, lugar
           e arquivos preservados para tocar em Publicar de novo. */
        pendingFiles = falhas.map((x) => x.file);
        for (const f of pendingFiles) {
          if (!pendingPrev.has(f) && !isVideoFile(f)) pendingPrev.set(f, await fileToDataUrl(f, 240).catch(() => ""));
        }
        renderPreviewRow();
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
        if (isVideoFile(f)) {
          /* v70: story em vídeo sincroniza (antes: só neste aparelho) */
          const info = storyMeta || await sondarVideo(f);
          const motivo = videoRecusado(f, info);
          if (motivo) throw erroLocal("local/video-long", motivo);
          Object.assign(item, videoCampos(await prepararComProgresso(f, info, 0, 1), info));
          progressoPublicar(null);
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
    progressoPublicar(null);
    refreshPublishBtn();
    document.querySelectorAll(".preview-remove").forEach((b) => { b.disabled = false; });
  }
  render(); vibrate(25);
  if (saved && !falhas.length && gen === sheetGen) closeSheet();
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
async function deleteItem(item, msg, jaConfirmado) {
  if (!jaConfirmado && !confirm(msg)) return false;
  if (item.mediaType === "video") {
    /* v70: para o vídeo, solta a URL e tira o arquivo deste aparelho; o
       tombstone guarda videoChunks e o sync apaga os chunks na nuvem. */
    pausarVideos(); soltarObjUrl(item); item.blob = null;
  }
  if (window.GaleriaSync && GaleriaSync.configured) {
    item.deleted = true; item.updatedAt = Date.now(); item.pendingSync = true;
    await idbPut(item); GaleriaSync.flush();
  } else {
    items = items.filter((x) => x.id !== item.id);
    await idbDelete(item.id);
  }
  render(); renderChat();
  snackbar("Apagado."); return true;
}

/* ---------------- Foto ampliada ---------------- */
/* v57: slides de um carrossel ficam juntos e na ordem; foto fora da lista (arquivada/filtrada) abre ela mesma */
let overlayPopSkip = 0, lbOpener = null;
function lightboxListFor(id) {
  const base = timelineItems().filter((i) => i.type !== "text");
  const out = [], done = new Set();
  for (const i of base) {
    if (i.carouselId) {
      if (done.has(i.carouselId)) continue;
      done.add(i.carouselId);
      base.filter((x) => x.carouselId === i.carouselId)
        .sort((a, b) => (a.carouselIndex || 0) - (b.carouselIndex || 0)).forEach((x) => out.push(x));
    } else out.push(i);
  }
  if (out.some((p) => p.id === id)) return out;
  const it = items.find((i) => i.id === id && !i.deleted);
  return it ? groupOf(it).filter((i) => !i.deleted && i.type !== "text") : out;
}
function openLightbox(id) {
  if (typeof pausarVideos === "function") pausarVideos(); // v70: nunca dois vídeos tocando
  lightboxList = lightboxListFor(id);
  lightboxIndex = Math.max(0, lightboxList.findIndex((p) => p.id === id));
  const lb = $("lightbox");
  const wasHidden = lb.hidden;
  lb.hidden = false;
  lb.setAttribute("role", "dialog"); lb.setAttribute("aria-modal", "true");
  document.documentElement.classList.add("lb-lock");
  if (wasHidden) {
    lbOpener = document.activeElement;
    history.pushState({ lightbox: true }, "");
  }
  showLightbox();
  if (wasHidden) { try { $("lbClose").focus({ preventScroll: true }); } catch (e) {} }
}
/* v70: para o vídeo do lightbox (pausa + solta o src) ao trocar/fechar */
let lbVideoToken = 0;
function pararVideoLightbox() {
  const lbv = $("lbVideo"); if (!lbv) return;
  try { lbv.pause(); lbv.removeAttribute("src"); lbv.removeAttribute("poster"); lbv.load(); } catch (e) {}
  lbv.hidden = true;
}
function closeLightbox(fromPop) {
  if ($("lightbox").hidden) return;
  $("lightbox").hidden = true;
  document.documentElement.classList.remove("lb-lock");
  $("lbImg").classList.remove("zoomed");
  $("lbImg").removeAttribute("src"); // v67: fechar solta o bitmap da foto cheia
  lbVideoToken++; pararVideoLightbox(); // v70
  if (!fromPop && history.state && history.state.lightbox) { overlayPopSkip++; history.back(); }
  const op = lbOpener; lbOpener = null;
  if (op && op.isConnected && op.focus) { try { op.focus({ preventScroll: true }); } catch (e) {} }
}
function showLightbox() {
  if (window.__lbResetZoom) window.__lbResetZoom();
  const p = lightboxList[lightboxIndex];
  if (!p) { closeLightbox(); return; }
  const img = $("lbImg");
  img.decoding = "async"; img.setAttribute("fetchpriority", "high"); // v67
  const tokenVideo = ++lbVideoToken;
  pararVideoLightbox();
  const ehVideo = p.mediaType === "video" && !!$("lbVideo");
  img.hidden = ehVideo;
  $("lightbox").setAttribute("aria-label", ehVideo ? "Vídeo ampliado" : "Foto ampliada");
  if (ehVideo) img.removeAttribute("src");
  else img.src = mediaSrc(p);
  img.alt = p.caption || "Foto de Vitor e Lenara";
  img.classList.remove("zoomed"); img.style.transformOrigin = "";
  const cap = $("lbCaption");
  cap.textContent = p.caption || "🌻";
  if (ehVideo) {
    /* v70: <video controls playsinline>; abrir o vídeo é o pedido explícito
       de assistir, então baixa aqui (sob demanda) com progresso honesto. */
    const lbv = $("lbVideo"), st = document.createElement("small");
    lbv.hidden = false;
    const capa = safeImgUrl(p.thumb); if (capa) lbv.poster = capa;
    lbv.setAttribute("aria-label", "Vídeo de " + (p.author || "Vitor e Lenara") + ", " + durFalada(p.durationMs));
    st.className = "lb-video-status"; st.setAttribute("aria-live", "polite");
    st.textContent = "🎬 " + fmtDur(p.durationMs) + " · preparando o vídeo…";
    cap.appendChild(st);
    ensureVideoBlob(p, (i, n) => { if (tokenVideo === lbVideoToken) st.textContent = "🎬 baixando vídeo… " + i + "/" + n; })
      .then(() => {
        if (tokenVideo !== lbVideoToken || $("lightbox").hidden) return;
        lbv.src = videoSrc(items.find((x) => x.id === p.id) || p);
        st.textContent = "🎬 " + fmtDur(p.durationMs) + " · toque ▶ para assistir";
      })
      .catch((e) => { if (tokenVideo === lbVideoToken) st.textContent = "⚠️ " + mensagemErroVideo(e); });
  }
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
    [fmtExato(p.createdAt) || fmtDate(p.date), p.author ? "por " + p.author : ""].filter(Boolean).join(" · ")));
  cap.appendChild(small);
  $("lbFav").textContent = isFav(p) ? "⭐ Salva para você" : "☆ Salvar";
  $("lbFav").setAttribute("aria-pressed", String(isFav(p)));
  const lbc = $("lbCounter"); if (lbc) lbc.textContent = (lightboxIndex + 1) + "/" + lightboxList.length;
  const lbd = $("lbDelete"); if (lbd) lbd.hidden = p.author !== profile.role;
  const lbe = $("lbEdit"); if (lbe) lbe.hidden = p.author !== profile.role;
  $("lbPrev").style.visibility = lightboxIndex > 0 ? "visible" : "hidden";
  $("lbNext").style.visibility = lightboxIndex < lightboxList.length - 1 ? "visible" : "hidden";
}
function currentPhoto() { return lightboxList[lightboxIndex]; }

/* ---------------- Story tela cheia ---------------- */
let storyList = [], storyIndex = 0, storyTimer = null, storyRaf = null;
/* v57: estado do progresso p/ pausar (segurar, aba oculta) e token que invalida eventos de stories antigos */
let storyToken = 0, storyMs = 0, storyElapsed = 0, storyT0 = 0, storyPaused = false, storyRunning = false;
function seenStoryIds() {
  try { const a = JSON.parse(localStorage.getItem("galeria-stories-vistos") || "[]"); return Array.isArray(a) ? a : []; }
  catch (e) { return []; }
}
function stopStoryMedia() {
  const v = $("storyMedia").querySelector("video");
  if (v) { try { v.pause(); v.removeAttribute("src"); v.load(); } catch (e) {} }
  $("storyMedia").innerHTML = "";
}
function storyTickFrom(token) {
  const fill = $("storyProgress").children[storyIndex] && $("storyProgress").children[storyIndex].firstChild;
  storyT0 = performance.now() - storyElapsed;
  const tick = (t) => {
    if (token !== storyToken || storyPaused) return;
    const pct = Math.min(100, ((t - storyT0) / storyMs) * 100);
    if (fill) fill.style.width = pct + "%";
    if (pct < 100) storyRaf = requestAnimationFrame(tick);
  };
  cancelAnimationFrame(storyRaf);
  storyRaf = requestAnimationFrame(tick);
  clearTimeout(storyTimer);
  storyTimer = setTimeout(() => { if (token === storyToken) nextStory(); }, Math.max(0, storyMs - storyElapsed));
}
function pauseStory() {
  if (storyPaused || $("storyViewer").hidden) return;
  storyPaused = true;
  if (storyRunning) storyElapsed = Math.min(storyMs, performance.now() - storyT0);
  clearTimeout(storyTimer); cancelAnimationFrame(storyRaf);
  const v = $("storyMedia").querySelector("video");
  if (v) v.pause();
}
function resumeStory() {
  if (!storyPaused || $("storyViewer").hidden) return;
  storyPaused = false;
  const v = $("storyMedia").querySelector("video");
  if (v) v.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
  if (storyRunning) storyTickFrom(storyToken);
}
function openStory(idx, list) {
  pausarVideos(); // v70
  storyList = list && list.length ? list : activeStories();
  if (!storyList.length) return;
  storyIndex = Math.max(0, Math.min(idx || 0, storyList.length - 1));
  const wasHidden = $("storyViewer").hidden;
  $("storyViewer").hidden = false;
  document.documentElement.classList.add("story-lock");
  if (wasHidden) history.pushState({ story: true }, "");
  showStory();
}
function closeStory(fromPop) {
  if ($("storyViewer").hidden) return;
  $("storyViewer").hidden = true;
  document.documentElement.classList.remove("story-lock");
  storyToken++; storyPaused = false; storyRunning = false;
  clearTimeout(storyTimer); cancelAnimationFrame(storyRaf);
  stopStoryMedia();
  if (!fromPop && history.state && history.state.story) { overlayPopSkip++; history.back(); }
  renderStories();
}
function showStory() {
  clearTimeout(storyTimer); cancelAnimationFrame(storyRaf);
  const token = ++storyToken;
  storyPaused = false; storyRunning = false; storyElapsed = 0;
  const s = storyList[storyIndex];
  if (!s) { closeStory(); return; }
  const seen = seenStoryIds();
  if (!seen.includes(s.id)) { seen.push(s.id); try { localStorage.setItem("galeria-stories-vistos", JSON.stringify(seen.slice(-100))); } catch (e) {} }
  const prog = $("storyProgress");
  prog.innerHTML = "";
  storyList.forEach((_, i) => {
    const seg = document.createElement("span"); seg.className = "seg";
    const fill = document.createElement("i");
    fill.style.width = i < storyIndex ? "100%" : "0";
    seg.appendChild(fill); prog.appendChild(seg);
  });
  $("storyAuthor").textContent = "🌻 " + (s.author || "");
  $("storyDelete").hidden = s.author !== profile.role;
  const sl = $("storyLike");
  if (sl) { const liked = !!myLike(s.id); sl.textContent = liked ? "🌻" : "🤍"; sl.setAttribute("aria-pressed", String(liked)); }
  /* v100: story usa o mesmo timeAgo do feed/comentários (antes tinha
     fórmula própria: recém-postado mostrava "há 0 min").
     v111: relativo + exato, e o tick/retomada atualizam sem fechar. */
  atualizarStoryTime();
  $("storyCaptionView").textContent = s.caption || "";
  const media = $("storyMedia");
  stopStoryMedia();
  const startProgress = (ms) => {
    // só uma vez por story (loadedmetadata + falha de play/erro não podem iniciar dois timers)
    if (token !== storyToken || storyRunning) return;
    storyRunning = true; storyMs = ms; storyElapsed = 0;
    if (!storyPaused) storyTickFrom(token);
  };
  if (s.mediaType === "video") {
    const tocar = (fonte) => {
      const v = document.createElement("video");
      v.setAttribute("playsinline", ""); v.setAttribute("webkit-playsinline", "");
      v.playsInline = true; v.autoplay = !storyPaused; v.controls = false; v.preload = "auto";
      const capa = safeImgUrl(fonte.thumb); if (capa) v.poster = capa;
      v.addEventListener("loadedmetadata", () => {
        const d = isFinite(v.duration) && v.duration > 0 ? v.duration : (fonte.durationMs || 5000) / 1000;
        startProgress(Math.min(60000, Math.max(3000, d * 1000))); // barra respeita a duração (teto 60 s)
      });
      v.addEventListener("ended", () => { if (token === storyToken) nextStory(); });
      v.addEventListener("error", () => startProgress(3000));
      v.src = videoSrc(fonte); // v70: arquivo local ou baixado (nunca <img>)
      media.appendChild(v);
      if (storyPaused) return;
      const p = v.play();
      if (p && p.catch) p.catch(() => {
        if (token !== storyToken || storyPaused) return;
        v.muted = true;
        v.play().catch(() => startProgress(5000));
      });
    };
    const fonte = items.find((x) => x.id === s.id) || s;
    if (fonte.blob) tocar(fonte);
    else {
      /* v70: story do outro aparelho — capa + "baixando…"; a barra só
         começa quando o vídeo abre (download sob demanda). */
      const capa = safeImgUrl(s.thumb);
      if (capa) { const img = document.createElement("img"); img.decoding = "async"; img.src = capa; img.alt = s.caption || "Capa do story"; media.appendChild(img); }
      const st = document.createElement("p"); st.className = "story-video-status"; st.setAttribute("aria-live", "polite");
      st.textContent = "🎬 preparando o vídeo…"; media.appendChild(st);
      ensureVideoBlob(fonte, (i, n) => { if (token === storyToken) st.textContent = "🎬 baixando vídeo… " + i + "/" + n; })
        .then(() => { if (token !== storyToken) return; media.innerHTML = ""; tocar(fonte); })
        .catch((e) => { if (token !== storyToken) return; st.textContent = "⚠️ " + mensagemErroVideo(e); startProgress(5000); });
    }
  } else {
    const img = document.createElement("img");
    img.decoding = "async";
    img.src = mediaSrc(s); img.alt = s.caption || "Story";
    media.appendChild(img);
    startProgress(5000);
  }
  if (document.hidden) pauseStory();
}
function atualizarStoryTime() {
  const viewer = $("storyViewer"), el = $("storyTime");
  if (!viewer || viewer.hidden || !el) return;
  const s = storyList[storyIndex];
  if (s) el.textContent = relExato(s.createdAt, s.date);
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
  const already = !$("profileSheet").hidden; // não empilha histórico ao reabrir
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
  /* v72: sem crypto.subtle (http local, file://) o botão cifrado desliga com
     nota; nunca cai para cifra "caseira". A cópia sem senha segue. */
  const cifradoOk = backupCifradoDisponivel();
  if (backupEl("backupBtn")) backupEl("backupBtn").disabled = !cifradoOk; // HTML velho em cache: sem o botão
  if (backupEl("backupIndisponivel")) backupEl("backupIndisponivel").hidden = cifradoOk;
  if (!already) history.pushState({ profile: true }, "");
}
function closeProfile(fromPop) {
  if (!profile.role) return; // sem perfil, não fecha
  $("sheetBackdrop").hidden = true;
  $("profileSheet").hidden = true;
  if (!fromPop && history.state && history.state.profile) { overlayPopSkip++; history.back(); }
}
async function chooseProfile(role) {
  if (profile.role && profile.role !== role &&
      !confirm("Trocar o perfil deste aparelho para " + role + "? As próximas publicações saem como " + role + ".")) return;
  const first = !profile.role;
  profile.role = role;
  try { await saveProfile(); } catch (e) { /* segue: vale nesta sessão */ }
  vibrate(20);
  closeProfile();
  render();
  snackbar(first ? "Pronto, " + role + " 🌻" : "Perfil trocado para " + role + " 🌻");
}

/* ---------------- Exportar / importar cópia ----------------
   v61: a cópia leva a galeria inteira — fotos, textos, chat,
   comentários, curtidas, reações e perfis (foto + bio). Stories
   ficam fora (duram 24h). A importação valida tipo, autor do casal,
   emoji da lista fechada e mídia data: — texto sempre via
   textContent na tela, nunca HTML. */
const EXPORT_TYPES = ["photo", "text", "chat", "comment", "like", "reaction", "profile", "story"];
function exportableItems() {
  return items.filter((i) => !i.deleted && !isStory(i) && (typeof poesiaFutura !== "function" || !poesiaFutura(i)) && EXPORT_TYPES.includes(i.type || "photo"));
}
function exportItem(i) {
  return {
    id: i.id, type: i.type || "photo", caption: i.caption || "", text: i.text || "",
    place: i.place || "", lat: (typeof i.lat === "number" ? i.lat : null),
    lng: (typeof i.lng === "number" ? i.lng : null),
    date: i.date || "", author: i.author || "",
    favorite: !!i.favorite, archived: !!i.archived, hideLikes: !!i.hideLikes,
    commentsOff: !!i.commentsOff, pinned: !!i.pinned, pinnedAt: i.pinnedAt || 0,
    mediaType: i.mediaType || "", kind: i.kind || "", mime: cleanMime(i.mime),
    /* v70: vídeo vai só como manifesto + capa (sem os bytes); ▶ baixa da nuvem */
    dataUrl: i.mediaType === "video" ? "" : cleanDataUrlMime(i.dataUrl || (i.type === "photo" || !i.type ? i.thumb || "" : "")),
    thumb: i.thumb || "",
    videoChunks: i.mediaType === "video" ? (i.videoChunks || 0) : 0,
    videoReady: i.mediaType === "video" && !!i.videoReady,
    carouselId: i.carouselId || "", carouselIndex: i.carouselIndex || 0,
    targetId: i.targetId || "", parentId: i.parentId || "", replyAuthor: i.replyAuthor || "",
    emoji: i.emoji || "", bio: i.bio || "",
    spotifyUrl: i.spotifyUrl || "", spotifyTitle: i.spotifyTitle || "",
    fileName: i.fileName || "", fileSize: i.fileSize || 0, durationMs: i.durationMs || 0,
    replyTo: i.replyTo || "", replyText: i.replyText || "",
    readBy: Array.isArray(i.readBy) ? i.readBy.filter((r) => PAIR_ROLES.includes(r)) : [],
    seenAt: i.seenAt || 0,
    createdAt: i.createdAt || 0, updatedAt: i.updatedAt || 0,
  };
}
function copySummary() {
  const list = exportableItems();
  const conta = (t) => list.filter((i) => (i.type || "photo") === t).length;
  const videos = list.filter((i) => i.mediaType === "video").length;
  return "Neste aparelho: " + conta("photo") + " foto(s), " + conta("text") + " texto(s), " +
    conta("chat") + " mensagem(ns) do chat, " + conta("comment") + " comentário(s), " +
    conta("like") + " curtida(s), " + conta("reaction") + " reação(ões) e " +
    conta("profile") + " perfil(is) para exportar. Stories não vão na cópia (duram 24h)." +
    (videos ? " ⚠️ " + videos + " vídeo(s): a cópia leva só a capa e os dados — o vídeo em si fica na nuvem do casal e baixa ao tocar ▶." : "");
}
function fmtSize(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1).replace(".", ",") + " MB";
}
/* v72: payload v4 da cópia (mesma projeção fechada de exportItem). É
   exatamente isto que vai em claro no "Exportar cópia (sem senha)" e,
   cifrado, dentro do envelope do backup com senha. null = nada a exportar. */
function montarPayloadCopia() {
  const list = exportableItems().map(exportItem);
  if (!list.length) return null;
  return {
    app: "galeria-lenara", version: 4, exportedAt: new Date().toISOString(),
    exportedBy: profile.role || "", items: list,
  };
}
/* v72: entrega do arquivo, comum às duas exportações. iPhone: folha de
   compartilhar ("Salvar em Arquivos") precisa de gesto de toque ainda
   válido; sem canShare, <a download>. Devolve "share" | "download" | "abort". */
async function entregarArquivo(file, titulo) {
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ title: titulo, files: [file] });
      return "share";
    }
  } catch (e) { if (e && e.name === "AbortError") return "abort"; }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url; a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return "download";
}
async function exportCopy() {
  if (!authorized) return;
  const payload = montarPayloadCopia();
  if (!payload) { snackbar("Nada para exportar ainda. Publique uma foto ou texto primeiro 🌻"); return; }
  const list = payload.items;
  const json = JSON.stringify(payload);
  const size = new Blob([json]).size;
  if (!confirm("Exportar cópia completa com " + list.length + (list.length === 1 ? " item" : " itens") +
      " (" + fmtSize(size) + ") SEM SENHA?\n\nInclui fotos, textos, chat, comentários, curtidas, reações e perfis. " +
      (list.some((i) => i.mediaType === "video") ? "Vídeos vão só com capa e dados (o arquivo do vídeo NÃO entra na cópia; continua na nuvem do casal). " : "") +
      "Quem pegar este arquivo consegue abrir — para guardar ou mandar por aí, prefira o 🔒 Backup cifrado. " +
      "Mande o arquivo para o outro celular e importe lá.")) return;
  const name = "galeria-lenara-" + todayLocal() + ".json";
  const file = new File([json], name, { type: "application/json" });
  const via = await entregarArquivo(file, "Cópia da galeria 🌻");
  if (via === "abort") return;
  snackbar(via === "share" ? "Cópia pronta para enviar 🌻 (" + fmtSize(size) + ")"
    : "Cópia exportada 🌻 (" + fmtSize(size) + ") — mande o arquivo para o outro celular.");
}

/* ---------------- v72: backup cifrado no aparelho (WebCrypto + senha) ----------------
   Envelope JSON v1 por fora do payload v4 de sempre:
   { app, format:"backup-cifrado", version:1,
     kdf:{name:"PBKDF2",hash:"SHA-256",iterations,salt}, cipher:{name:"AES-GCM",length:256,tagLength:128,iv},
     ciphertext } — base64 padrão; tag GCM de 16 bytes no fim do ciphertext.
   - PBKDF2-HMAC-SHA-256 600 mil iterações (piso OWASP), salt 16 B e IV 12 B
     novos a cada backup (crypto.getRandomValues); chave AES-GCM-256 NÃO
     extraível, só em memória.
   - AAD = cabeçalho canônico montado dos campos JÁ validados (nunca o JSON
     cru): mexer em iterações/salt/IV invalida a tag.
   - Senha: NFC (iPhone × Android), sem trim, mínimo 10. Vive só no campo e
     em variável local; nunca vai para armazenamento do navegador, log,
     snackbar ou rede.
   - Importar valida o envelope ANTES do PBKDF2 (iterações 600 mil–5 milhões:
     abaixo = downgrade, acima = arquivo forjado p/ travar o celular).
   - Senha errada e arquivo adulterado são indistinguíveis (AES-GCM): uma
     mensagem só. Decifrar não é confiar: o payload passa pelas mesmas
     validações da importação em claro (importItemValido).
   - O backup por e-mail (backupAutomatico) continua em claro, intocado. */
const BK_APP = "galeria-lenara";
const BK_FORMAT = "backup-cifrado";
const BK_VERSION = 1;
const BK_ITER = 600000;
const BK_ITER_MIN = 600000;
const BK_ITER_MAX = 5000000;
const BK_SENHA_MIN = 10;
const BK_SENHA_MAX = 256;
const BK_AVISO_BYTES = 25 * 1024 * 1024; // payload acima disto: aviso de cópia grande
const BK_MAX_PAYLOAD = 88 * 1024 * 1024; // ×4/3 do base64 ≈ 117 MB < teto de importação (120 MB)
const BK_ERRO_SENHA = "Senha errada ou arquivo danificado — confira a senha e tente de novo.";
const BK_ERRO_NAO_COPIA = "Esse arquivo não é uma cópia da galeria.";
const BK_ERRO_VERSAO = "Backup de uma versão mais nova do app — atualize o app para importar.";
const BK_ERRO_DANIFICADO = "Arquivo de backup danificado ou alterado — não dá para abrir.";
const BK_B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
function backupErro(msg, tipo) {
  const e = new Error(msg);
  e.backupTipo = tipo || "envelope";
  return e;
}
function backupCifradoDisponivel() {
  try {
    return !!(window.isSecureContext && window.crypto && window.crypto.subtle &&
      typeof window.crypto.getRandomValues === "function" && typeof TextEncoder === "function" &&
      typeof TextDecoder === "function");
  } catch (e) { return false; }
}
/* base64 em pedaços: String.fromCharCode(...bytes) com MBs estoura a pilha
   (Safari limita argumentos). 24576 é múltiplo de 3, então os pedaços
   concatenados formam um base64 contínuo, sem "=" no meio. */
const BK_B64_PASSO = 24576;
function b64Pedacos(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i += BK_B64_PASSO) {
    out.push(btoa(String.fromCharCode.apply(null, bytes.subarray(i, i + BK_B64_PASSO))));
  }
  return out;
}
function bytesParaB64(bytes) { return b64Pedacos(bytes).join(""); }
function b64ParaBytes(s) {
  if (typeof s !== "string" || s.length % 4 !== 0 || !BK_B64_RE.test(s)) return null;
  const pad = s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0;
  const out = new Uint8Array((s.length / 4) * 3 - pad);
  const PASSO = (BK_B64_PASSO / 3) * 4; // 32768 caracteres → 24576 bytes
  let pos = 0;
  try {
    for (let i = 0; i < s.length; i += PASSO) {
      const bin = atob(s.slice(i, i + PASSO));
      for (let j = 0; j < bin.length; j++) out[pos++] = bin.charCodeAt(j);
    }
  } catch (e) { return null; }
  return pos === out.length ? out : null;
}
function senhaNormalizada(senha) { return String(senha || "").normalize("NFC"); }
function senhaTamanho(senha) { return Array.from(senhaNormalizada(senha)).length; }
/* Cabeçalho canônico autenticado (AAD): mesma ordem nos dois lados. */
function backupAad(iterations, saltB64, ivB64) {
  return new TextEncoder().encode([BK_APP, BK_FORMAT, BK_VERSION, "PBKDF2", "SHA-256", iterations,
    saltB64, "AES-GCM", 256, 128, ivB64].join("|"));
}
async function backupDerivarChave(senha, salt, iterations, usos) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(senhaNormalizada(senha)),
    "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base,
    { name: "AES-GCM", length: 256 }, false, usos);
}
async function backupDigest(bytes) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}
/* Cifra o texto JSON do payload v4 e VERIFICA em memória (decifra de volta
   com a mesma chave e compara SHA-256) antes de devolver. Devolve as partes
   do arquivo (cabeçalho + base64 em pedaços + rodapé) para montar o File
   sem uma string gigante, e o tamanho final em bytes (tudo ASCII). */
async function cifrarBackup(texto, senha, iterations) {
  const iter = iterations || BK_ITER;
  if (!Number.isInteger(iter) || iter < BK_ITER_MIN || iter > BK_ITER_MAX) throw backupErro(BK_ERRO_DANIFICADO);
  if (senhaTamanho(senha) < BK_SENHA_MIN || senhaTamanho(senha) > BK_SENHA_MAX) throw backupErro("senha fora do tamanho", "senha");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const saltB64 = bytesParaB64(salt), ivB64 = bytesParaB64(iv);
  const key = await backupDerivarChave(senha, salt, iter, ["encrypt", "decrypt"]);
  const algo = { name: "AES-GCM", iv, additionalData: backupAad(iter, saltB64, ivB64), tagLength: 128 };
  let plain = new TextEncoder().encode(texto);
  const ct = new Uint8Array(await crypto.subtle.encrypt(algo, key, plain));
  const volta = new Uint8Array(await crypto.subtle.decrypt(algo, key, ct));
  const [h1, h2] = await Promise.all([backupDigest(plain), backupDigest(volta)]);
  if (volta.length !== plain.length || h1.some((b, i) => b !== h2[i])) throw backupErro("verificação do backup falhou", "verificacao");
  plain = null;
  const cabecalho = '{"app":' + JSON.stringify(BK_APP) + ',"format":' + JSON.stringify(BK_FORMAT) +
    ',"version":' + BK_VERSION +
    ',"kdf":' + JSON.stringify({ name: "PBKDF2", hash: "SHA-256", iterations: iter, salt: saltB64 }) +
    ',"cipher":' + JSON.stringify({ name: "AES-GCM", length: 256, tagLength: 128, iv: ivB64 }) +
    ',"ciphertext":"';
  const partes = [cabecalho, ...b64Pedacos(ct), '"}'];
  const tamanho = partes.reduce((n, p) => n + p.length, 0);
  return { partes, tamanho };
}
function ehEnvelopeCifrado(obj) {
  return !!obj && typeof obj === "object" && !Array.isArray(obj) && obj.format === BK_FORMAT;
}
/* Validação do envelope ANTES de derivar a chave (anti-DoS/downgrade). */
function validarEnvelope(obj) {
  if (!ehEnvelopeCifrado(obj) || obj.app !== BK_APP) throw backupErro(BK_ERRO_NAO_COPIA);
  if (!Number.isInteger(obj.version) || obj.version < 1) throw backupErro(BK_ERRO_DANIFICADO);
  if (obj.version > BK_VERSION) throw backupErro(BK_ERRO_VERSAO);
  const kdf = obj.kdf, cip = obj.cipher;
  if (!kdf || typeof kdf !== "object" || !cip || typeof cip !== "object") throw backupErro(BK_ERRO_DANIFICADO);
  if (kdf.name !== "PBKDF2" || cip.name !== "AES-GCM") throw backupErro(BK_ERRO_VERSAO);
  if (kdf.hash !== "SHA-256" || cip.length !== 256 || cip.tagLength !== 128) throw backupErro(BK_ERRO_DANIFICADO);
  const iterations = kdf.iterations;
  if (!Number.isInteger(iterations) || iterations < BK_ITER_MIN || iterations > BK_ITER_MAX) throw backupErro(BK_ERRO_DANIFICADO);
  const salt = b64ParaBytes(kdf.salt), iv = b64ParaBytes(cip.iv);
  if (!salt || salt.length !== 16 || !iv || iv.length !== 12) throw backupErro(BK_ERRO_DANIFICADO);
  if (typeof obj.ciphertext !== "string" || obj.ciphertext.length > IMPORT_MAX_BYTES) throw backupErro(BK_ERRO_DANIFICADO);
  const ct = b64ParaBytes(obj.ciphertext);
  if (!ct || ct.length < 17) throw backupErro(BK_ERRO_DANIFICADO); // tag (16) + pelo menos 1 byte
  return { validado: true, iterations, salt, iv, saltB64: kdf.salt, ivB64: cip.iv, ct };
}
/* Decifra um envelope já validado. Falha de AES-GCM = senha errada OU
   arquivo adulterado (indistinguíveis por desenho). */
async function decifrarValidado(env, senha) {
  if (!env || env.validado !== true) throw backupErro(BK_ERRO_DANIFICADO);
  if (!senhaNormalizada(senha)) throw backupErro(BK_ERRO_SENHA, "senha");
  let plain;
  try {
    const key = await backupDerivarChave(senha, env.salt, env.iterations, ["decrypt"]);
    plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: env.iv,
      additionalData: backupAad(env.iterations, env.saltB64, env.ivB64), tagLength: 128 }, key, env.ct);
  } catch (e) { throw backupErro(BK_ERRO_SENHA, "senha"); }
  let payload;
  try { payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plain)); }
  catch (e) { throw backupErro(BK_ERRO_DANIFICADO); }
  if (!payload || !Array.isArray(payload.items) || (payload.app && payload.app !== BK_APP)) throw backupErro(BK_ERRO_NAO_COPIA);
  return payload;
}
async function decifrarBackup(obj, senha) {
  return decifrarValidado(validarEnvelope(obj), senha);
}

/* Folha de senha (#backupSheet): um modo para cifrar, outro para abrir.
   Fluxo de exportar em DOIS toques (iPhone): 1) "Cifrar backup" — PBKDF2 +
   cifra + verificação (segundos; o gesto do toque expira); 2) "Salvar /
   compartilhar arquivo" — toque novo, gesto fresco para o share. O File
   pronto e o envelope de importação ficam só em memória e somem ao fechar. */
let backupEstado = null;
function backupEl(id) { return document.getElementById(id); }
function backupAberta() { const el = backupEl("backupSheet"); return !!(el && !el.hidden); }
function backupMostrarErro(msg) {
  const el = backupEl("backupErro");
  if (!el) return;
  el.textContent = msg || "";
  el.hidden = !msg;
}
function backupStatus(msg) { const el = backupEl("backupStatus"); if (el) el.textContent = msg || ""; }
function backupOcupado(sim) {
  if (backupEstado) backupEstado.ocupado = !!sim;
  ["backupAcao", "backupSalvar", "backupMostrar", "backupSenha", "backupSenha2"].forEach((id) => {
    const el = backupEl(id);
    if (el) el.disabled = !!sim;
  });
}
function backupSenhaVisivel(sim) {
  ["backupSenha", "backupSenha2"].forEach((id) => { const el = backupEl(id); if (el) el.type = sim ? "text" : "password"; });
  const b = backupEl("backupMostrar");
  if (b) { b.setAttribute("aria-pressed", sim ? "true" : "false"); b.textContent = sim ? "🙈 Ocultar senha" : "👁️ Mostrar senha"; }
}
function backupLimparCampos() {
  ["backupSenha", "backupSenha2"].forEach((id) => { const el = backupEl(id); if (el) el.value = ""; });
  backupSenhaVisivel(false);
}
function openBackupSheet(modo, dados) {
  const sheet = backupEl("backupSheet");
  if (!sheet) return;
  const jaAberta = !sheet.hidden;
  backupEstado = Object.assign({ modo, ocupado: false, file: null, tamanho: 0,
    abridor: jaAberta && backupEstado ? backupEstado.abridor : document.activeElement }, dados || {});
  backupLimparCampos();
  backupMostrarErro("");
  backupStatus("");
  backupOcupado(false);
  const exportar = modo === "exportar";
  backupEl("backupTitle").textContent = exportar ? "🔒 Backup cifrado (com senha)" : "🔒 Abrir backup cifrado";
  backupEl("backupIntro").textContent = exportar
    ? "Crie uma senha para proteger o arquivo. Use uma frase que só vocês dois sabem (ex.: 4 palavras) — evite datas e nomes."
    : "Digite a senha usada quando este backup foi criado." + (dados && dados.nomeArquivo ? " Arquivo: " + dados.nomeArquivo : "");
  backupEl("backupConfirmaCampo").hidden = !exportar;
  backupEl("backupAviso").hidden = !exportar;
  backupEl("backupResumo").hidden = !exportar;
  backupEl("backupResumo").textContent = exportar ? (dados && dados.resumo) || "" : "";
  const senha = backupEl("backupSenha");
  senha.autocomplete = exportar ? "new-password" : "current-password";
  backupEl("backupAcao").hidden = false;
  backupEl("backupAcao").textContent = exportar ? "🔒 Cifrar backup" : "🔓 Abrir backup";
  backupEl("backupSalvar").hidden = true;
  backupEl("sheetBackdrop").hidden = false;
  sheet.hidden = false;
  if (!jaAberta) history.pushState({ backup: true }, "");
  requestAnimationFrame(() => { try { senha.focus(); } catch (e) { /* sem foco */ } });
}
function closeBackupSheet(fromPop) {
  const sheet = backupEl("backupSheet");
  if (!sheet || sheet.hidden) return;
  const abridor = backupEstado && backupEstado.abridor;
  backupEstado = null; // solta File/envelope/payload da memória e invalida operação em andamento
  backupLimparCampos();
  backupMostrarErro("");
  backupStatus("");
  sheet.hidden = true;
  const outra = ["profileSheet", "publishSheet", "cropSheet"].some((id) => { const el = backupEl(id); return el && !el.hidden; });
  if (!outra) backupEl("sheetBackdrop").hidden = true;
  if (!fromPop && history.state && history.state.backup) { overlayPopSkip++; history.back(); }
  if (abridor && typeof abridor.focus === "function" && abridor.isConnected) {
    try { abridor.focus(); } catch (e) { /* sem foco */ }
  }
}
/* Passo 0 (toque em "🔒 Backup cifrado"): confere ambiente e tamanho e abre
   a folha com o resumo. A cifra só acontece no "Cifrar backup". */
function exportarCifrado() {
  if (!authorized) return;
  if (!backupCifradoDisponivel()) {
    snackbar("Backup cifrado precisa do app no endereço oficial (https). A cópia sem senha continua disponível.", 7000);
    return;
  }
  const payload = montarPayloadCopia();
  if (!payload) { snackbar("Nada para exportar ainda. Publique uma foto ou texto primeiro 🌻"); return; }
  const tamanho = new Blob([JSON.stringify(payload)]).size;
  if (tamanho > BK_MAX_PAYLOAD) {
    snackbar("Cópia grande demais para o backup cifrado (" + fmtSize(tamanho) + "): o arquivo passaria do limite de importação (120 MB) e não abriria no outro celular. Use a cópia sem senha por enquanto.", 9000);
    return;
  }
  const n = payload.items.length;
  const videos = payload.items.some((i) => i.mediaType === "video");
  const resumo = n + (n === 1 ? " item" : " itens") + " · arquivo de ~" + fmtSize(Math.ceil(tamanho * 4 / 3) + 400) +
    ". Stories não vão (duram 24h)." +
    (videos ? " Vídeos vão só com capa e dados (o vídeo em si fica na nuvem do casal)." : "") +
    (tamanho > BK_AVISO_BYTES ? " ⚠️ Cópia grande: feche outros apps e deixe o celular na tomada; pode demorar." : "") +
    " O arquivo só abre no app atualizado (v72 ou mais nova).";
  openBackupSheet("exportar", { resumo });
}
async function backupConfirmar(ev) {
  if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
  const estado = backupEstado;
  if (!estado || estado.ocupado) return;
  const senha = backupEl("backupSenha").value;
  backupMostrarErro("");
  if (estado.modo === "exportar") {
    const confirma = backupEl("backupSenha2").value;
    if (senhaTamanho(senha) < BK_SENHA_MIN) { backupMostrarErro("A senha precisa ter pelo menos " + BK_SENHA_MIN + " caracteres. Dica: uma frase curta vale mais que uma palavra difícil."); backupEl("backupSenha").focus(); return; }
    if (senhaTamanho(senha) > BK_SENHA_MAX) { backupMostrarErro("Senha longa demais (máx. " + BK_SENHA_MAX + " caracteres)."); return; }
    if (senhaNormalizada(senha) !== senhaNormalizada(confirma)) { backupMostrarErro("As duas senhas não são iguais — confira e digite de novo."); backupEl("backupSenha2").focus(); return; }
    const payload = montarPayloadCopia();
    if (!payload) { backupMostrarErro("Nada para exportar ainda."); return; }
    backupOcupado(true);
    backupStatus("Cifrando… não feche o app 🌻");
    try {
      let json = JSON.stringify(payload);
      if (new Blob([json]).size > BK_MAX_PAYLOAD) throw backupErro("Cópia grande demais para o backup cifrado — use a cópia sem senha por enquanto.", "tamanho");
      const r = await cifrarBackup(json, senha);
      json = null;
      if (backupEstado !== estado) return; // folha fechada no meio
      estado.file = new File(r.partes, "galeria-lenara-" + todayLocal() + "-backup-cifrado.json", { type: "application/json" });
      estado.tamanho = r.tamanho;
      backupLimparCampos(); // a senha não é mais necessária nesta folha
      backupOcupado(false);
      backupEl("backupAcao").hidden = true;
      backupEl("backupSalvar").hidden = false;
      backupStatus("Pronto 🌻 (" + fmtSize(r.tamanho) + ") — conferido: a senha digitada abre este arquivo. Toque em salvar.");
      try { backupEl("backupSalvar").focus(); } catch (e) { /* sem foco */ }
    } catch (e) {
      if (backupEstado !== estado) return;
      backupOcupado(false);
      backupStatus("");
      backupMostrarErro(e && e.backupTipo === "tamanho" ? e.message : "Não consegui criar o backup cifrado neste aparelho. Nada foi salvo; tente de novo.");
    }
    return;
  }
  /* importar */
  if (!senhaNormalizada(senha)) { backupMostrarErro("Digite a senha do backup."); return; }
  backupOcupado(true);
  backupStatus("Abrindo backup… 🌻");
  let payload;
  try {
    payload = await decifrarValidado(estado.envelope, senha);
  } catch (e) {
    if (backupEstado !== estado) return;
    backupOcupado(false);
    backupStatus("");
    backupMostrarErro(e && e.message ? e.message : BK_ERRO_SENHA); // folha fica aberta: tenta de novo sem reescolher o arquivo
    const campo = backupEl("backupSenha");
    try { campo.focus(); campo.select(); } catch (e2) { /* sem foco */ }
    return;
  }
  if (backupEstado !== estado) return;
  closeBackupSheet();
  await importarPayload(payload, { cifrado: true });
}
/* Passo 2 da exportação: toque NOVO = gesto fresco para o share do iPhone. */
async function backupSalvarArquivo() {
  const estado = backupEstado;
  if (!estado || estado.ocupado || !estado.file) return;
  const tamanho = estado.tamanho;
  const via = await entregarArquivo(estado.file, "Backup cifrado da galeria 🔒");
  if (via === "abort") { if (backupEstado === estado) backupStatus("Cancelado — toque em salvar de novo quando quiser."); return; }
  if (backupEstado === estado) closeBackupSheet();
  snackbar("Backup cifrado pronto 🌻 (" + fmtSize(tamanho) + ") — guarde o arquivo e a senha em lugares diferentes.", 8000);
}
/* Importar cifrado: valida o envelope (rápido, sem PBKDF2) e só então pede
   a senha na folha — sem reescolher o arquivo a cada tentativa. */
function abrirImportarCifrado(obj, nomeArquivo) {
  if (!backupCifradoDisponivel()) {
    snackbar("Backup cifrado precisa do app no endereço oficial (https) para abrir.", 7000);
    return;
  }
  let envelope;
  try { envelope = validarEnvelope(obj); }
  catch (e) { snackbar(e && e.message ? e.message : BK_ERRO_DANIFICADO, 7000); return; }
  openBackupSheet("importar", { envelope, nomeArquivo: String(nomeArquivo || "").slice(0, 120) });
}
/* v57/v61: importação validada — tamanho do arquivo, id seguro para o
   Firestore (sem "/"), autor só do casal, emoji só da lista fechada,
   mídia só data: do tipo certo, textos cortados no limite da regra;
   item sem conteúdo válido é ignorado. */
const IMPORT_MAX_BYTES = 120 * 1024 * 1024;
const IMPORT_ID_RE = /^[A-Za-z0-9_.-]{1,128}$/;
const IMPORT_IMG_RE = /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const IMPORT_AUDIO_RE = /^data:audio\/[A-Za-z0-9.+-]+;base64,[A-Za-z0-9+/=]+$/;
const IMPORT_FILE_RE = /^data:(application|text|audio)\/[A-Za-z0-9.+-]+;base64,[A-Za-z0-9+/=]+$/;
function importImg(v) {
  return typeof v === "string" && v.length < 1.5 * 1024 * 1024 && IMPORT_IMG_RE.test(v) ? v : "";
}
function importMedia(v, re) {
  return typeof v === "string" && v.length < 1.5 * 1024 * 1024 && re.test(v) ? cleanDataUrlMime(v) : "";
}
function importStr(v, max) { return (typeof v === "string" || typeof v === "number") ? String(v).slice(0, max) : ""; }
function importNum(v, lim) { return typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= lim ? v : null; }
/* Regra 703: tempos só em [0, agora+366 dias] (tetoTempoMs da regra);
   cópia com data gigante/negativa é capada, não recusada na nuvem. */
function importTempo(v, teto) {
  const n = importNum(v, 1e14);
  return n === null ? 0 : Math.min(Math.max(n, 0), teto);
}
function importIdOk(v) {
  const id = String(v || "");
  return IMPORT_ID_RE.test(id) && !/^\.+$/.test(id) && !/^__.*__$/.test(id) ? id : "";
}
function importItemValido(i) {
  if (!i || typeof i !== "object" || !importIdOk(i.id)) return false;
  const type = i.type === undefined ? "photo" : i.type;
  if (!EXPORT_TYPES.includes(type)) return false; // story e desconhecidos não entram
  if (i.author && !PAIR_ROLES.includes(i.author)) return false;
  if (type === "story") return (importNum(i.expiresAt, 1e14) || 0) > Date.now() &&
    !!(importImg(i.dataUrl) || importImg(i.thumb));
  if (type === "text") return !!importStr(i.text, 5000).trim();
  /* v70: vídeo entra só como manifesto pronto (capa + mime da lista fechada) */
  if (i.mediaType === "video") return (type === "photo" || (type === "chat" && PAIR_ROLES.includes(i.author))) &&
    !!importImg(i.thumb) && /^video\/(mp4|webm)$/.test(cleanMime(i.mime)) && i.videoReady === true &&
    Number.isInteger(i.videoChunks) && i.videoChunks >= 1 && i.videoChunks <= 20 &&
    typeof i.fileSize === "number" && i.fileSize > 0 && i.fileSize <= 12000000;
  if (type === "photo") return !!(importImg(i.dataUrl) || importImg(i.thumb));
  if (type === "comment") return !!importIdOk(i.targetId) && !!importStr(i.text, 300).trim() && PAIR_ROLES.includes(i.author);
  if (type === "like") return !!importIdOk(i.targetId) && PAIR_ROLES.includes(i.author);
  if (type === "reaction") return !!importIdOk(i.targetId) && PAIR_ROLES.includes(i.author) &&
    REACTION_EMOJIS.includes(normEmoji(i.emoji));
  if (type === "profile") return PAIR_ROLES.includes(i.author) && String(i.id) === "profile-" + i.author &&
    !!(importStr(i.bio, 500).trim() || importImg(i.dataUrl) || importImg(i.thumb) || safeSpotifyUrl(i.spotifyUrl || ""));
  /* chat: texto, foto, áudio ou arquivo — sempre de um dos dois */
  if (!PAIR_ROLES.includes(i.author)) return false;
  if (i.kind === "audio") return !!importMedia(i.dataUrl, IMPORT_AUDIO_RE);
  if (i.mediaType === "image") return !!(importImg(i.dataUrl) || importImg(i.thumb));
  if (i.mediaType === "file") return !!(importMedia(i.dataUrl, IMPORT_FILE_RE) || importImg(i.dataUrl));
  return !!importStr(i.text, 5000).trim();
}
async function importCopy(input) {
  if (!authorized) { input.value = ""; return; }
  const f = (input.files || [])[0];
  input.value = "";
  if (!f) return;
  if (f.size > IMPORT_MAX_BYTES) { snackbar("Arquivo grande demais para importar (máx. 120 MB)."); return; }
  let payload;
  try { payload = JSON.parse(await f.text()); }
  catch (e) { snackbar("Esse arquivo não é uma cópia da galeria."); return; }
  /* v72: detecção PELO CONTEÚDO (nunca por nome/extensão/MIME): envelope
     cifrado pede a senha na folha; o resto segue o caminho em claro de
     sempre (cópia antiga v3/v4 e anexo do backup por e-mail). */
  if (ehEnvelopeCifrado(payload)) { abrirImportarCifrado(payload, f.name); return; }
  await importarPayload(payload, { cifrado: false });
}
/* v72: segunda metade da importação (igual à de antes): válidos/novos/
   repetidos/inválidos, confirm, idbPut, flush. Serve à cópia em claro e ao
   payload já decifrado — decifrar não é confiar, valida igual. */
async function importarPayload(payload, opcoes) {
  const cifrado = !!(opcoes && opcoes.cifrado);
  const incoming = Array.isArray(payload && payload.items) ? payload.items : null;
  if (!incoming || (payload.app && payload.app !== "galeria-lenara")) {
    snackbar("Esse arquivo não é uma cópia da galeria."); return;
  }
  const known = new Set(items.map((i) => i.id));
  const vistos = new Set();
  const validos = incoming.filter(importItemValido);
  const novos = validos.filter((i) => {
    const id = String(i.id);
    if (known.has(id) || vistos.has(id)) return false;
    vistos.add(id); return true;
  });
  const invalidos = incoming.length - validos.length;
  const repetidos = validos.length - novos.length;
  if (!novos.length) {
    snackbar(invalidos && !validos.length ? "Nenhum item válido nessa cópia."
      : "Nada novo: essa cópia já está neste aparelho 🌻");
    return;
  }
  if (!confirm("Importar " + novos.length + (novos.length === 1 ? " item novo" : " itens novos") +
      (PAIR_ROLES.includes(payload.exportedBy) ? " de " + payload.exportedBy : "") +
      (cifrado ? " (backup cifrado 🔒)" : " (cópia antiga, sem senha)") +
      "?\n\nJunta com o que já tem aqui, sem apagar nada" +
      (repetidos ? " e sem duplicar " + repetidos + " repetido(s)" : "") +
      (invalidos ? " (" + invalidos + " inválido(s) ignorado(s))" : "") + ".")) return;
  let added = 0, falhou = 0;
  const tetoTempo = Date.now() + 366 * 86400000; // regra 703: tetoTempoMs
  for (const r of novos) {
    const type = r.type === undefined ? "photo" : r.type;
    const date = importStr(r.date, 10);
    const lat = importNum(r.lat, 90), lng = importNum(r.lng, 180);
    const autor = PAIR_ROLES.includes(r.author) ? r.author
      : (PAIR_ROLES.includes(payload.exportedBy) ? payload.exportedBy : (profile.role || "Vitor"));
    const createdAt = importTempo(r.createdAt, tetoTempo) || Date.now();
    const thumb = importImg(r.thumb);
    let dataUrlBruto = type === "text" || type === "like" || type === "reaction" || type === "comment" ? ""
      : (importImg(r.dataUrl) || importMedia(r.dataUrl, IMPORT_AUDIO_RE) ||
         importMedia(r.dataUrl, IMPORT_FILE_RE) || thumb);
    if (type === "profile" && !dataUrlBruto) dataUrlBruto = thumb;
    /* Regra 703 (videoOk): mediaType video só em photo/chat e com
       manifesto completo (capa, mime video/(mp4|webm), pronto,
       pedaços e fileSize cabendo neles). Fora disso limpa o
       manifesto e rebaixa o mediaType pelo conteúdo que sobrou,
       em vez de importar um item que a nuvem recusa. */
    const fileSizeBruto = Math.max(0, importNum(r.fileSize, 1e9) || 0);
    const videoValido = r.mediaType === "video" && (type === "photo" || type === "chat") &&
      !!thumb && /^video\/(mp4|webm)$/.test(cleanMime(r.mime)) && r.videoReady === true &&
      Number.isInteger(r.videoChunks) && r.videoChunks >= 1 && r.videoChunks <= 20 &&
      fileSizeBruto >= 1 && fileSizeBruto <= 12000000 &&
      fileSizeBruto <= r.videoChunks * 600000 && fileSizeBruto > (r.videoChunks - 1) * 600000;
    const casado = videoValido
      ? { mime: cleanMime(r.mime), dataUrl: "" }
      : casarMimeDataUrl(r.mime, dataUrlBruto);
    /* sem manifesto, mime de vídeo solto também morre no videoOk */
    if (!videoValido && casado.mime.startsWith("video/")) casado.mime = "";
    const mediaType = videoValido ? "video"
      : r.mediaType === "video"
        ? (type === "photo" ? "image"
          : type === "chat" ? (casado.mime.startsWith("image/") ? "image"
            : casado.mime.startsWith("audio/") ? "audio" : casado.dataUrl ? "file" : "")
          : "")
        : ["image", "audio", "file"].includes(r.mediaType) ? r.mediaType
        : (type === "photo" ? "image" : "");
    const item = {
      ...baseItem(type),
      id: String(r.id),
      caption: importStr(r.caption, CAPTION_MAX),
      text: importStr(r.text, type === "comment" ? 300 : 5000),
      place: importStr(r.place, 80),
      lat: lat !== null && lng !== null ? lat : null,
      lng: lat !== null && lng !== null ? lng : null,
      date: /^\d{4}-\d{2}-\d{2}$/.test(date) && parseDate(date) ? date : todayLocal(),
      author: autor, favorite: !!r.favorite, archived: !!r.archived,
      hideLikes: !!r.hideLikes, commentsOff: !!r.commentsOff,
      pinned: !!r.pinned, pinnedAt: importTempo(r.pinnedAt, tetoTempo),
      mediaType,
      kind: r.kind === "audio" ? "audio" : "",
      mime: casado.mime,
      dataUrl: casado.dataUrl,
      thumb,
      carouselId: importIdOk(r.carouselId),
      carouselIndex: Number.isInteger(r.carouselIndex) && r.carouselIndex >= 0 && r.carouselIndex < 50 ? r.carouselIndex : 0,
      targetId: importIdOk(r.targetId),
      parentId: importIdOk(r.parentId) === String(r.id) ? "" : importIdOk(r.parentId),
      replyAuthor: PAIR_ROLES.includes(r.replyAuthor) && r.replyAuthor !== autor ? r.replyAuthor : "",
      emoji: type === "reaction" ? normEmoji(r.emoji) : "",
      bio: importStr(r.bio, 500),
      spotifyUrl: safeSpotifyUrl(r.spotifyUrl || ""), spotifyTitle: importStr(r.spotifyTitle, 200),
      fileName: importStr(r.fileName, 255),
      fileSize: fileSizeBruto,
      durationMs: Math.min(3600000, Math.max(0, importNum(r.durationMs, 1e9) || 0)),
      replyTo: importIdOk(r.replyTo), replyText: importStr(r.replyText, 1000),
      readBy: Array.isArray(r.readBy) ? [...new Set(r.readBy.filter((x) => PAIR_ROLES.includes(x)))] : [],
      seenAt: importTempo(r.seenAt, tetoTempo),
      createdAt,
      /* updatedAt segue capado em agora (ordenação), só ganha o piso 0 */
      pendingSync: true, updatedAt: Math.min(importTempo(r.updatedAt, tetoTempo) || createdAt, Date.now()),
    };
    if (type === "story") item.expiresAt = importTempo(r.expiresAt, tetoTempo);
    if (type === "chat" && item.kind === "audio" && item.mediaType !== "video") item.mediaType = "audio";
    if (item.mediaType === "video") { // v70: manifesto validado; bytes vêm da nuvem no ▶
      item.dataUrl = ""; item.fileName = ""; item.videoReady = true; item.videoChunks = r.videoChunks;
      item.durationMs = Math.min(60000, item.durationMs);
    }
    try { await idbPut(item); items.push(item); added++; }
    catch (e) { console.error("importar", e); falhou++; if (e && e.name === "QuotaExceededError") break; }
  }
  render(); renderChat(); vibrate(25);
  $("copyInfo").textContent = copySummary();
  if (window.GaleriaSync) GaleriaSync.flush();
  snackbar(added + (added === 1 ? " item importado" : " itens importados") + " 🌻" +
    (falhou || added < novos.length ? " ⚠️ " + (novos.length - added) + " não couberam neste aparelho (armazenamento cheio?)." : ""), 8000);
}

function purgeExpiredStories() {
  const now = Date.now();
  let changed = false;
  const comSync = !!(window.GaleriaSync && GaleriaSync.configured);
  items = items.filter((i) => {
    if (isStory(i) && (i.expiresAt || 0) <= now && comSync && (!i.deleted || i.pendingSync)) {
      /* v70: story de vídeo expirado vira tombstone na fila — o sync apaga
         os chunks na nuvem. Fica escondido (deleted) até a nuvem confirmar. */
      soltarObjUrl(i);
      if (!i.deleted) {
        i.deleted = true; i.blob = null; i.pendingSync = true; i.updatedAt = now;
        Promise.resolve().then(() => idbPut(i)).catch(() => {});
        changed = true;
      }
      return true;
    }
    if (isStory(i) && (i.expiresAt || 0) <= now) {
      // v57: não deixa rejeição solta e libera o blob do vídeo expirado
      Promise.resolve().then(() => idbDelete(i.id)).catch(() => {});
      if (i._objUrl) { try { URL.revokeObjectURL(i._objUrl); } catch (e) {} i._objUrl = null; }
      changed = true; return false;
    }
    return true;
  });
  if (changed) render();
  if (changed && comSync && items.some((i) => i.deleted && i.pendingSync))
    setTimeout(() => { try { GaleriaSync.flush(); } catch (e) {} }, 0);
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
  if (m.mediaType === "video") return "🎬 Vídeo";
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
let voiceId = null, voiceDurMs = 0, voiceUrl = "";
/* data: URL -> Blob de forma SÍNCRONA: no iOS, play()/share() precisam
   acontecer ainda dentro do toque; um await fetch() perde esse gesto. */
function chatDataUrlToBlob(dataUrl, typeOverride) {
  const s = String(dataUrl || ""), i = s.indexOf(",");
  if (s.slice(0, 5) !== "data:" || i < 0) return null;
  const head = s.slice(5, i), body = s.slice(i + 1);
  const type = typeOverride || head.split(";")[0] || "application/octet-stream";
  let bytes;
  if (/;base64/i.test(head)) {
    const bin = atob(body); bytes = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
  } else bytes = new TextEncoder().encode(decodeURIComponent(body));
  return new Blob([bytes], { type });
}
/* Safari toca blob: com mais confiabilidade que data: longos (e permite
   seek); a URL anterior é sempre revogada para não vazar memória. */
function setVoiceSrc(dataUrl) {
  const old = voiceUrl; voiceUrl = "";
  let src = dataUrl || "";
  try { const b = chatDataUrlToBlob(src); if (b) { voiceUrl = URL.createObjectURL(b); src = voiceUrl; } } catch (e) {}
  voice.src = src; /* troca antes de revogar a anterior */
  if (old) { try { URL.revokeObjectURL(old); } catch (e) {} }
}
const chatAudioProbe = document.createElement("audio");
function chatCanPlayAudio(mime, dataUrl) {
  let full = String(mime || "");
  if (!full && String(dataUrl || "").slice(0, 5) === "data:") full = String(dataUrl).slice(5).split(/[;,]/)[0];
  if (!full) return true;
  /* Com codecs a resposta é precisa ("" = não toca); sem codecs vale o "maybe". */
  return chatAudioProbe.canPlayType(full) !== "";
}
function chatAudioExt(mime) {
  const m = String(mime || "").toLowerCase();
  if (m.includes("mp4") || m.includes("aac") || m.includes("m4a")) return "m4a";
  if (m.includes("webm")) return "webm";
  if (m.includes("ogg")) return "ogg";
  if (m.includes("mpeg") || m.includes("mp3")) return "mp3";
  return "audio";
}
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
voice.addEventListener("error", () => { if (voice.src) { voiceId = null; paintVoice(); } });
function toggleVoice(m) {
  if (voiceId === m.id && !voice.paused) { voice.pause(); return; }
  if (voiceId !== m.id) { setVoiceSrc(m.dataUrl); voiceId = m.id; voiceDurMs = m.durationMs || 0; }
  const amb = $("ambAudio"); if (amb && !amb.paused) amb.pause();
  voice.play().catch(() => snackbar("Não consegui tocar este áudio neste aparelho."));
  paintVoice();
}
function openChatPhoto(m) {
  /* v67: só data:image base64 (safeImgUrl); foto cheia primeiro. Sem src
     seguro, não atribui nada inseguro — mostra só a legenda. */
  const photoSrc = safeImgUrl(m.dataUrl) || safeImgUrl(m.thumb);
  const photoImg = $("chatPhotoImg");
  if (photoSrc) photoImg.src = photoSrc; else photoImg.removeAttribute("src");
  $("chatPhotoCaption").textContent = m.text || "";
  $("chatPhotoViewer").hidden = false;
}
/* v67: fechar a foto do chat solta o bitmap (src cheio do dataUrl) */
function closeChatPhoto() {
  $("chatPhotoViewer").hidden = true;
  $("chatPhotoImg").removeAttribute("src");
  if (typeof pararChatVideo === "function") pararChatVideo(); // v70
}
const chatIsIOS = /iP(hone|ad|od)/.test(navigator.userAgent || "") ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const CHAT_FILE_TYPES = { pdf:"application/pdf", txt:"text/plain", md:"text/markdown", csv:"text/csv", doc:"application/msword", docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document", xls:"application/vnd.ms-excel", xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ppt:"application/vnd.ms-powerpoint", pptx:"application/vnd.openxmlformats-officedocument.presentationml.presentation", zip:"application/zip", mp3:"audio/mpeg", m4a:"audio/mp4", ogg:"audio/ogg" };
function downloadChatFile(m) {
  /* v59: nome/MIME do documento não são confiáveis — mapa fechado ext→MIME,
     extensão fora da lista vira .txt octet-stream (nunca text/html same-origin). */
  // biome-ignore lint/suspicious/noControlCharactersInRegex: remover controles/bidi do nome é o objetivo
  let name = String(m.fileName || "arquivo").replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, "").replace(/[\\/?%*:|"<>]/g, "_").replace(/^\.+/, "").slice(0, 120) || "arquivo";
  const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  const mime = CHAT_FILE_TYPES[ext] || "application/octet-stream";
  if (!CHAT_FILE_TYPES[ext]) name += ".txt";
  let blob = null;
  try { blob = chatDataUrlToBlob(m.dataUrl, mime); } catch (e) { blob = null; }
  if (!blob || !blob.size) { snackbar("Não consegui baixar o arquivo."); return; }
  const saveViaLink = () => {
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (e) { snackbar("Não consegui baixar o arquivo."); }
  };
  /* iPhone (Safari e PWA): <a download> com blob é instável; a folha de
     compartilhar ("Salvar em Arquivos") é o caminho confiável. Chamado
     sem await antes, para manter o gesto do toque. Android baixa direto. */
  if (chatIsIOS && navigator.share && navigator.canShare) {
    try {
      const file = new File([blob], name, { type: blob.type || "application/octet-stream" });
      if (navigator.canShare({ files: [file] })) {
        navigator.share({ title: name, files: [file] }).catch((e) => {
          if (!e || e.name !== "AbortError") saveViaLink();
        });
        return;
      }
    } catch (e) {}
  }
  saveViaLink();
}
/* Estado do painel: evita reconstruir o chat sem mudança real, mantém a
   posição de quem lê mensagens antigas e "gruda" no fim só quando a pessoa
   já está no fim (inclusive quando fotos terminam de carregar). */
let chatRenderKey = "", chatLastId = "", chatStick = true, chatSeenTimer = null, chatBoxReady = false;
function chatNearBottom(box, px) { return box.scrollHeight - box.scrollTop - box.clientHeight < (px || 160); }
function chatScrollBottom() {
  const box = $("chatMessages"); if (!box) return;
  box.scrollTop = box.scrollHeight; chatStick = true;
  const nb = $("chatNewBtn"); if (nb) nb.hidden = true;
}
function chatBoxSetup(box) {
  if (chatBoxReady) return; chatBoxReady = true;
  box.setAttribute("aria-live", "off"); /* rebuild não pode reler tudo; avisos vão para #chatLive */
  const panel = $("chatPanel");
  const live = document.createElement("div");
  live.id = "chatLive"; live.className = "sr-only"; live.setAttribute("aria-live", "polite");
  const nb = document.createElement("button");
  nb.type = "button"; nb.id = "chatNewBtn"; nb.className = "chat-new-btn"; nb.hidden = true;
  nb.textContent = "↓ Nova mensagem";
  nb.onclick = () => chatScrollBottom();
  panel.append(live, nb);
  box.addEventListener("scroll", () => {
    chatStick = chatNearBottom(box, 80);
    if (chatStick) nb.hidden = true;
  }, { passive: true });
  box.addEventListener("load", (e) => {
    if (e.target && e.target.tagName === "IMG" && chatStick) box.scrollTop = box.scrollHeight;
  }, true);
}
function queueChatSeen() {
  if (chatSeenTimer) return;
  chatSeenTimer = setTimeout(() => {
    chatSeenTimer = null;
    if (!$("chatPanel").hidden && !document.hidden) markChatSeen();
  }, 400);
}
function renderChat() {
  if (!authorized || !gateEntered) return; /* v78: chat só depois de Entrar */
  const other = profile.role === "Lenara" ? "Vitor" : "Lenara";
  $("chatName").textContent = other;
  const av = $("chatAvatar"); av.className = "avatar clickable";
  fillAvatar(av, other);
  av.onclick = () => openProfileOf(other);
  av.setAttribute("role", "button");
  av.setAttribute("aria-label", "Ver perfil de " + other);
  const box = $("chatMessages"); if (!box) return;
  chatBoxSetup(box);
  /* Fechado: não reconstrói (render() chama isto a cada sync/curtida). */
  if ($("chatPanel").hidden) { chatRenderKey = ""; return; }
  const list = chatMessages();
  const hasMore = !!(window.GaleriaSync && GaleriaSync.chatHasMore && GaleriaSync.chatHasMore());
  const key = profile.role + "|" + dataCuiaba() + "|" + (hasMore ? 1 : 0) + "|" + list.map((m) => m.id + ":" + (m.updatedAt || 0) + ":" +
    (m.pendingSync ? 1 : 0) + ":" + (m.syncState || "") + ":" + (m.syncLastErrorCode || "") + ":" + (m.readBy || []).join(",") + ":" + (m.dataUrl || m.thumb ? 1 : 0)).join(";");
  if (key === chatRenderKey) return;
  chatRenderKey = key;
  const nearBottom = chatNearBottom(box, 160);
  const prevTop = box.scrollTop;
  const ids = new Set(list.map((x) => x.id));
  const lastMsg = list[list.length - 1];
  const newLast = !!lastMsg && lastMsg.id !== chatLastId;
  const firstPaint = !chatLastId;
  chatLastId = lastMsg ? lastMsg.id : "";
  box.innerHTML = "";
  if (!list.length) {
    const empty = document.createElement("p");
    empty.className = "chat-empty";
    empty.textContent = "Nenhuma mensagem ainda. Manda a primeira 🌻";
    box.appendChild(empty); return;
  }
  if (hasMore) {
    const older = document.createElement("button");
    older.type = "button"; older.className = "chat-older"; older.textContent = "Ver mensagens anteriores";
    older.onclick = async () => {
      const h = box.scrollHeight, y = box.scrollTop; older.disabled = true;
      let ok = false;
      try { ok = await GaleriaSync.loadOlderChat(); } catch (e) { ok = false; }
      /* nada novo (fim do histórico ou erro): reabilita/remove o botão */
      if (!ok) { older.disabled = false; renderChat(); return; }
      requestAnimationFrame(() => { box.scrollTop = y + Math.max(0, box.scrollHeight - h); });
    };
    box.appendChild(older);
  }
  let lastDay = "";
  for (const m of list) {
    /* v111: dia/hora do chat em America/Cuiaba com ano; ts invalido
       nao inventa "agora" (antes caia na hora atual). */
    const tsChat = tsPlausivel(m.createdAt);
    const day = tsChat
      ? new Date(tsChat).toLocaleDateString("pt-BR",
          { timeZone: "America/Cuiaba", day: "2-digit", month: "long", year: "numeric" })
      : "sem data";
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
      const canPlay = chatCanPlayAudio(m.mime, m.dataUrl);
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
        const dl = document.createElement("button");
        dl.type = "button"; dl.className = "chat-voice-dl"; dl.textContent = "Baixar";
        dl.onclick = () => downloadChatFile({ dataUrl: m.dataUrl, mime: m.mime,
          fileName: "audio-" + m.id + "." + chatAudioExt(m.mime || m.dataUrl.slice(5, 40)) });
        row.append(warn, dl);
      }
      el.appendChild(row);
    } else if (m.mediaType === "image" && (safeImgUrl(m.thumb) || safeImgUrl(m.dataUrl))) {
      /* v67: bolha só com src seguro (miniatura primeiro); sem src seguro
         cai no ramo de texto (else) abaixo. */
      const photoSrc = safeImgUrl(m.thumb) || safeImgUrl(m.dataUrl);
      el.classList.add("has-photo");
      const pb = document.createElement("button");
      pb.type = "button"; pb.className = "chat-photo-btn";
      pb.setAttribute("aria-label", "Ampliar foto");
      const img = document.createElement("img");
      img.src = photoSrc; img.alt = m.text || "Foto enviada no chat"; img.loading = "lazy"; img.decoding = "async";
      pb.appendChild(img); pb.onclick = () => openChatPhoto(m);
      el.appendChild(pb);
      if (m.text) el.appendChild(document.createTextNode(m.text));
    } else if (m.mediaType === "video") {
      /* v70: capa + ▶ + duração; o vídeo só baixa ao tocar */
      el.classList.add("has-photo");
      const vb = document.createElement("button");
      vb.type = "button"; vb.className = "chat-photo-btn chat-video-btn";
      vb.setAttribute("aria-label", "Tocar vídeo de " + durFalada(m.durationMs));
      const capa = safeImgUrl(m.thumb);
      if (capa) {
        const img = document.createElement("img");
        img.src = capa; img.alt = ""; img.loading = "lazy"; img.decoding = "async";
        vb.appendChild(img);
      }
      const play = document.createElement("span"); play.className = "chat-video-play"; play.textContent = "▶"; play.setAttribute("aria-hidden", "true");
      const dur = document.createElement("span"); dur.className = "chat-video-dur"; dur.textContent = fmtDur(m.durationMs); dur.setAttribute("aria-hidden", "true");
      vb.append(play, dur); vb.onclick = () => openChatVideo(m);
      el.appendChild(vb);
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
    const meta = document.createElement("small"); meta.className = "exact-time";
    const seen = (m.readBy || []).some((r) => r !== profile.role);
    meta.textContent = fmtExato(tsChat) +
      (mine ? (m.pendingSync ? " ◷" : seen ? " ✓✓" : " ✓") : "");
    if (mine && seen) meta.classList.add("seen");
    el.appendChild(meta);
    const seloChat = syncRetryBadge([m]);
    if (seloChat) el.appendChild(seloChat);
    const rb = document.createElement("button");
    rb.type = "button"; rb.className = "chat-reply-btn"; rb.textContent = "↩";
    rb.setAttribute("aria-label", "Responder a " + replyAuthorLabel(m.author));
    rb.onclick = () => startReply(m);
    el.appendChild(rb);
    box.appendChild(el);
  }
  paintVoice();
  const mineNew = newLast && lastMsg.author === profile.role;
  if (firstPaint || nearBottom || mineNew) chatScrollBottom();
  else {
    box.scrollTop = prevTop; /* quem lê mensagens antigas não é puxado */
    if (newLast) { const nb = $("chatNewBtn"); if (nb) nb.hidden = false; }
  }
  if (newLast && !firstPaint && lastMsg.author !== profile.role) {
    const live = $("chatLive");
    if (live) live.textContent = replyAuthorLabel(lastMsg.author) + ": " + chatQuoteText(lastMsg);
  }
  if (!document.hidden && list.some((m) => m.author !== profile.role && !(m.readBy || []).includes(profile.role)))
    queueChatSeen();
}
async function markChatSeen() {
  if (!authorized || !gateEntered) return; /* v78: não marca como vista atrás do gate */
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
  items.push(item);
  try { await idbPut(item); }
  catch (e) { snackbar("Não consegui salvar no aparelho (pouco espaço?). Vou tentar sincronizar mesmo assim."); }
  renderChat(); vibrate(10);
  if (window.GaleriaSync) GaleriaSync.flush();
  notifyPartnerEmail("chat");
}
async function sendChat(text) {
  if (!authorized) return;
  if (!profile.role) { $("chatInput").value = text; openProfile(true); return; }
  const item = { ...baseItem("chat"), text, author: profile.role, ...replyFields() };
  await pushChatItem(item);
}
/* ---- Anexos do chat: foto (galeria/câmera) e arquivo, limites do Firestore ---- */
const MAX_CHAT_FILE = 650 * 1024;
const CHAT_FILE_EXTS = ["pdf","txt","md","csv","doc","docx","xls","xlsx","ppt","pptx","zip","mp3","m4a","ogg"];
async function sendChatPhotos(files) {
  if (!authorized) return;
  if (!profile.role) { openProfile(true); return; }
  const list = [...files].slice(0, 10);
  if (files.length > 10) snackbar("Enviei as 10 primeiras fotos 🌻");
  let legenda = $("chatInput").value.trim(); $("chatInput").value = "";
  const reply = replyFields();
  for (const f of list) {
    if (f.size > 25 * 1024 * 1024) { snackbar("Foto muito grande (máx. 25 MB). Tente outra 🌻"); continue; }
    /* v95 GIF: animado não passa pelo canvas (viraria JPEG estático).
       ≤650 KB = MAX_CHAT_FILE; SAFE_IMG_RE e mime das regras já
       aceitam image/gif. thumb "" (bolha usa thumb||dataUrl). */
    if ((f.type || "") === "image/gif") {
      if (f.size > MAX_CHAT_FILE) { snackbar("GIF grande demais para sincronizar (máx. 650 KB). Escolha outro 🌻"); continue; }
      const gifUrl = await new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(r.result); r.onerror = rej;
        r.readAsDataURL(f);
      }).catch(() => "");
      if (!gifUrl) { snackbar("Não consegui ler esse GIF neste aparelho."); continue; }
      const gifItem = { ...baseItem("chat"), text: legenda, author: profile.role,
        mediaType: "image", mime: "image/gif", dataUrl: gifUrl, thumb: "", ...reply };
      legenda = "";
      await pushChatItem(gifItem);
      continue;
    }
    try {
      const { dataUrl, thumb } = await photoToDataUrls(f); // v64: chat com a mesma qualidade máxima
      const item = { ...baseItem("chat"), text: legenda, author: profile.role,
        mediaType: "image", mime: "image/jpeg", dataUrl, thumb, ...reply };
      legenda = "";
      await pushChatItem(item);
    } catch (e) { snackbar("Não consegui ler essa foto neste aparelho. Tente tirar pela câmera ou escolha outra."); }
  }
}
async function sendChatFile(f) {
  if (!authorized) return;
  if (!profile.role) { openProfile(true); return; }
  if (!f || !f.size) { snackbar("Esse arquivo está vazio."); return; }
  if ((f.type || "").startsWith("image/")) { await sendChatPhotos([f]); return; }
  if (isVideoFile(f)) { await sendChatVideo(f); return; } // v70: vídeo vai em pedaços pela nuvem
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
  /* regra 703: mime e cabeça do dataUrl casados e na lista fechada
     (ex.: .m4a audio/x-m4a→audio/mp4 nos dois; tipo fora da lista
     vira octet-stream casado, bytes intactos) */
  const casado = casarMimeDataUrl(f.type, cleanDataUrlMime(dataUrl));
  const item = { ...baseItem("chat"), text: legenda, author: profile.role,
    mediaType: "file", mime: casado.mime,
    fileName: String(f.name || "arquivo").slice(0, 120), fileSize: f.size,
    dataUrl: casado.dataUrl, thumb: "", ...replyFields() };
  await pushChatItem(item);
}
/* v70: vídeo no chat — mesmo pipeline do feed (até 60 s / ~12 MB; MP4/WebM
   dentro do limite vai original; o resto converte aqui, ≤720p). */
let chatVideoBusy = false;
async function sendChatVideo(f) {
  if (!authorized) return;
  if (!profile.role) { openProfile(true); return; }
  if (chatVideoBusy) { snackbar("Ainda estou preparando o vídeo anterior — espere terminar 🌻"); return; }
  chatVideoBusy = true;
  const ctrl = { cancelado: false, erro: null };
  try {
    snackbar("🎬 Lendo o vídeo…", 4000);
    const info = await sondarVideo(f);
    const recusa = videoRecusado(f, info);
    if (recusa) { snackbar(recusa, 8000); return; }
    let marco = -1;
    if (!videoPassaDireto(f, info)) snackbar("🎬 Preparando o vídeo (leva o tempo dele, " + fmtDur(info.durationMs) + ") — deixe o app aberto nesta tela…", 8000);
    const prep = await prepararVideo(f, info, (fr) => {
      const pct = Math.round(fr * 100);
      if (Math.floor(pct / 25) !== marco) { marco = Math.floor(pct / 25); snackbar("🎬 Preparando o vídeo… " + pct + "%", 4000); }
    }, ctrl);
    const legenda = $("chatInput").value.trim(); $("chatInput").value = "";
    const item = { ...baseItem("chat"), text: legenda, author: profile.role, ...videoCampos(prep, info), ...replyFields() };
    await pushChatItem(item);
    snackbar("🎬 Vídeo no chat — sobe para a nuvem em segundo plano (◷ até terminar).", 5000);
  } catch (e) {
    snackbar("⚠️ " + mensagemErroVideo(e) + " (código: " + String((e && (e.code || e.name)) || "desconhecido") + ")", 9000);
  } finally { chatVideoBusy = false; }
}
let chatVideoToken = 0;
function openChatVideo(m) {
  const v = $("chatVideo");
  if (!v) return;
  const token = ++chatVideoToken;
  pausarVideos();
  const photoImg = $("chatPhotoImg");
  const capa = safeImgUrl(m.thumb);
  if (capa) photoImg.src = capa; else photoImg.removeAttribute("src");
  photoImg.hidden = false; v.hidden = true;
  $("chatPhotoCaption").textContent = (m.text ? m.text + " · " : "") + "🎬 preparando o vídeo…";
  $("chatPhotoViewer").hidden = false;
  ensureVideoBlob(m, (i, n) => {
    if (token === chatVideoToken) $("chatPhotoCaption").textContent = "🎬 baixando vídeo… " + i + "/" + n;
  }).then(() => {
    if (token !== chatVideoToken || $("chatPhotoViewer").hidden) return;
    const it = items.find((x) => x.id === m.id) || m;
    photoImg.hidden = true; photoImg.removeAttribute("src");
    v.hidden = false; v.src = videoSrc(it);
    $("chatPhotoCaption").textContent = m.text || "";
    const amb = $("ambAudio"); if (amb && !amb.paused) amb.pause();
    v.play().catch(() => { /* toca pelo controle nativo */ });
  }).catch((e) => {
    if (token !== chatVideoToken) return;
    $("chatPhotoCaption").textContent = "⚠️ " + mensagemErroVideo(e);
  });
}
function pararChatVideo() {
  chatVideoToken++;
  const v = $("chatVideo");
  if (v) { try { v.pause(); v.removeAttribute("src"); v.load(); } catch (e) {} v.hidden = true; }
  const img = $("chatPhotoImg"); if (img) img.hidden = false;
}
/* ---- Áudio do chat: gravar (máx. 60s), prévia, enviar, ouvir ---- */
let rec = null, recStream = null, recChunks = [], recBytes = 0, recStart = 0, recTimer = null, recPreview = null;
/* recToken invalida gravações em andamento (cancelar/fechar durante o pedido
   de permissão ou durante o preparo da prévia); recStarting evita 2 streams
   com toque duplo no 🎤 (o 1º ficaria com o microfone aceso no iPhone). */
let recToken = 0, recStarting = false;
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
  recToken++;
  if (rec) { rec.onstop = null; rec.ondataavailable = null; rec.onerror = null; }
  if (rec && rec.state !== "inactive") { try { rec.stop(); } catch (e) {} }
  recCleanup(); recPreview = null; recBar(false);
  if (voiceId === "preview" && !voice.paused) voice.pause();
}
async function startRecording() {
  if (!profile.role) { openProfile(true); return; }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
    snackbar("Este navegador não libera o microfone aqui. Abra no Chrome/Safari."); return;
  }
  if (isInAppBrowser()) { snackbar("Abra esta página no Chrome/Safari para gravar áudio."); return; }
  if (rec || recStarting) return;
  const token = ++recToken;
  recStarting = true;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    recStarting = false;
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
  recStarting = false;
  /* Fechou o chat ou cancelou enquanto o iOS pedia permissão: solta o mic. */
  if (token !== recToken || $("chatPanel").hidden) { stream.getTracks().forEach((t) => t.stop()); return; }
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
  rec.onerror = () => {
    if (!rec) return;
    if (Date.now() - recStart < 800) { recCancel(); snackbar("A gravação foi interrompida."); return; }
    if (rec.state === "recording") stopRecording(); else finishRecording(); /* sem onstop: não deixa o mic aceso */
  };
  rec.onstop = finishRecording;
  recStart = Date.now();
  try { rec.start(250); } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    rec = null; recStream = null; recBar(false);
    snackbar("⚠️ Não consegui começar a gravação. Toque no 🎤 de novo.");
    return;
  }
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
  if (!rec) return; /* já finalizada (onerror + onstop) ou cancelada */
  const token = recToken;
  const durationMs = Date.now() - recStart;
  const mime = cleanMime((rec && rec.mimeType) || (recChunks[0] && recChunks[0].type)) || "audio/mp4";
  const blob = new Blob(recChunks, { type: mime });
  recCleanup();
  if (durationMs < 800 || !blob.size) { recPreview = null; recBar(false); snackbar("Áudio muito curto, descartado."); return; }
  if (blob.size > 512 * 1024) { recPreview = null; recBar(false); snackbar("Áudio muito grande para sincronizar. Grave mais curto 🌻"); return; }
  const raw = await new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || "")); r.onerror = () => resolve("");
    r.readAsDataURL(blob);
  });
  if (token !== recToken) return; /* cancelou/fechou durante o preparo */
  const payload = raw.split(",")[1] || "";
  if (!payload) { recBar(false); snackbar("Não consegui preparar o áudio."); return; }
  recPreview = { dataUrl: "data:" + mime + ";base64," + payload, mime, durationMs };
  $("chatRecDot").hidden = true; $("chatRecStop").hidden = true;
  $("chatRecPlay").hidden = false; $("chatRecSend").hidden = false;
  $("chatRecTime").textContent = "Prévia · " + fmtClock(durationMs);
}
async function sendChatAudio() {
  if (!recPreview) return;
  const p = recPreview; recPreview = null; recBar(false);
  if (voiceId === "preview") { voice.pause(); voiceId = null; }
  const item = { ...baseItem("chat"), kind: "audio", mediaType: "audio", text: "",
    author: profile.role, dataUrl: cleanDataUrlMime(p.dataUrl), mime: cleanMime(p.mime) || "audio/mp4", durationMs: p.durationMs,
    ...replyFields() };
  await pushChatItem(item);
}
/* Teclado virtual: o iOS ignora interactive-widget e não encolhe o layout;
   o painel acompanha o visualViewport (altura e deslocamento) para o campo
   de texto ficar acima do teclado. No Android (resizes-content) vira no-op. */
let chatVVBound = false;
function chatViewportFit() {
  const p = $("chatPanel"), vv = window.visualViewport;
  if (!p || p.hidden || !vv) return;
  if (vv.scale && Math.abs(vv.scale - 1) > 0.01) return; /* pinça-zoom: não redimensiona */
  const box = $("chatMessages");
  const stick = box && chatNearBottom(box, 80);
  p.style.setProperty("--chat-vh", Math.round(vv.height) + "px");
  p.style.setProperty("--chat-top", Math.max(0, Math.round(vv.offsetTop)) + "px");
  p.classList.toggle("kb-open", vv.height < window.innerHeight * 0.8);
  if (stick && box) box.scrollTop = box.scrollHeight;
}
function openChat() {
  pausarVideos(); // v70
  if (window.loadArt) loadArt(); // arte do fundo do chat, sob demanda
  if (!$("chatPanel").hidden) { chatScrollBottom(); return; }
  $("chatPanel").hidden = false;
  if (window.visualViewport && !chatVVBound) {
    chatVVBound = true;
    visualViewport.addEventListener("resize", chatViewportFit);
    visualViewport.addEventListener("scroll", chatViewportFit);
  }
  chatViewportFit();
  chatRenderKey = ""; renderChat(); chatScrollBottom(); markChatSeen();
  history.pushState({ chat: true }, "");
  /* Só foca sozinho com teclado físico: no celular o teclado cobriria metade
     das mensagens logo ao abrir (e o iOS nem abre fora de um toque). */
  if (window.matchMedia && matchMedia("(hover: hover) and (pointer: fine)").matches)
    setTimeout(() => $("chatInput").focus(), 60);
}
function closeChat(fromPop) {
  cancelReply(); recCancel();
  if (!voice.paused) voice.pause();
  $("chatAttachMenu").hidden = true;
  closeChatPhoto();
  $("chatPanel").hidden = true;
  const p = $("chatPanel");
  p.style.removeProperty("--chat-vh"); p.style.removeProperty("--chat-top"); p.classList.remove("kb-open");
  if (!fromPop && history.state && history.state.chat) { overlayPopSkip++; history.back(); }
}
function isInAppBrowser() {
  return /WhatsApp|Instagram|FBAN|FBAV|FB_IAB|FBIOS|Messenger|Line\/|MicroMessenger/i
    .test(navigator.userAgent || "");
}
let authBackupTimer = null;
/* v78: gate com sessão autorizada — mostra só o "Entrar", esconde o login.
   Guarda se o Plano B estava aberto para restaurá-lo ao sair/trocar. */
let gatePlanBEstavaAberto = null;
function mostrarGateEntrar() {
  document.body.classList.add("locked");
  const enterBtn = $("gateEnterBtn");
  if (enterBtn) enterBtn.hidden = false;
  const loginBtn = $("gateLoginBtn");
  if (loginBtn) loginBtn.hidden = true;
  /* v78 revisão: "Usar outra conta" continua visível sob o Entrar
     (conta autorizada errada troca sem logout escondido); só o
     "Continuar com e-mail" some, pois já há sessão. */
  const emailToggle = $("gateEmailToggle");
  if (emailToggle) emailToggle.hidden = true;
  const switchBtn = $("gateSwitchBtn");
  if (switchBtn) switchBtn.hidden = false;
  const planB = $("gatePlanB");
  if (planB) {
    if (gatePlanBEstavaAberto === null) gatePlanBEstavaAberto = !planB.hidden;
    planB.hidden = true;
  }
  const toggle = $("gateEmailToggle");
  if (toggle) toggle.setAttribute("aria-expanded", "false");
  const banner = $("inAppBanner");
  if (banner) banner.hidden = true; /* já autorizado: aviso de navegador de app não cabe */
  /* Foco só se ele seria perdido (estava no login recém-escondido). */
  const ae = document.activeElement;
  if (enterBtn && (!ae || ae === document.body || ae.hidden || ae.closest("[hidden]"))) {
    try { enterBtn.focus({ preventScroll: true }); } catch (e) {}
  }
}
function restaurarGateLogin() {
  document.body.classList.add("locked");
  const enterBtn = $("gateEnterBtn");
  if (enterBtn) enterBtn.hidden = true;
  const loginBtn = $("gateLoginBtn");
  if (loginBtn) loginBtn.hidden = false;
  const emailToggle = $("gateEmailToggle");
  if (emailToggle) emailToggle.hidden = false;
  const switchBtn = $("gateSwitchBtn");
  if (switchBtn) switchBtn.hidden = true;
  const planB = $("gatePlanB");
  const abrirPlanB = gatePlanBEstavaAberto !== null
    ? gatePlanBEstavaAberto : (gateLinkNaUrl() || isInAppBrowser());
  gatePlanBEstavaAberto = null;
  if (planB) planB.hidden = !abrirPlanB;
  const toggle = $("gateEmailToggle");
  if (toggle) toggle.setAttribute("aria-expanded", String(!!abrirPlanB));
  const banner = $("inAppBanner");
  if (banner) banner.hidden = !isInAppBrowser();
  const ae = document.activeElement;
  if (loginBtn && (!ae || ae === document.body || ae.hidden || ae.closest("[hidden]"))) {
    try { loginBtn.focus({ preventScroll: true }); } catch (e) {}
  }
}
/* v59/v78: gate não é só CSS — conteúdo sai do DOM ao travar (logout,
   conta não autorizada ou troca de conta depois de já ter entrado). */
function limparConteudoGate() {
  limparShowcaseFotos();
  ["gallery","chatMessages","notifList","profileContent","storiesRow","searchGrid","poesiaCard","storyBar","storyMedia","lbCaption","cfgActivity","igHighlights"].forEach((id) => { const el = $(id); if (el) el.innerHTML = ""; });
  ["chatPanel","lightbox","storyViewer","notifPanel","profileSheet","publishSheet","postMenuSheet","cfgPanel","mapSheet","cropSheet","backupSheet","chatPhotoViewer"].forEach((id) => { const el = $(id); if (el) el.hidden = true; });
  ["lbImg","storyMedia"].forEach((id) => { const el = $(id); if (el && el.removeAttribute) el.removeAttribute("src"); });
}
/* v78: toque/clique (e Enter/Espaço nativos do <button>) no "Entrar":
   só aqui destrava, renderiza e agenda backup/push — como o onAuth fazia. */
function entrarNaGaleria() {
  if (!authorized || gateEntered) return;
  gateEntered = true;
  gateEnteredEmail = gateAuthEmail;
  document.body.classList.remove("locked");
  const enterBtn = $("gateEnterBtn");
  if (enterBtn) enterBtn.hidden = true;
  if (window.loadArt) loadArt(); // arte do fundo/showcase, sob demanda
  render(); renderChat();
  clearTimeout(authBackupTimer); // trocar de conta não agenda backup duplicado
  authBackupTimer = setTimeout(() => backupAutomatico(gateEnteredEmail), 8000); // espera o sync assentar
  setTimeout(pushAutoCura, 3000); // v72: re-registra a inscrição deste aparelho (idempotente)
  /* Foco sai do botão que some e vai para o conteúdo principal. */
  const main = $("main") || $("tabHome");
  if (main) {
    if (main.id === "main" && !main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1");
    try { main.focus({ preventScroll: true }); } catch (e) { try { main.focus(); } catch (e2) {} }
  }
}
function onAuth(email, ok) {
  const contaAnterior = gateAuthEmail;
  authorized = !!ok;
  email = String(email || "").trim().toLowerCase();
  const se = $("settingsEmail");
  if (se) se.textContent = email ? "Conectado como " + email : "Nenhuma conta conectada.";
  const gateLogout = $("gateLogoutBtn");
  if (gateLogout) gateLogout.hidden = !email;
  const gateMsg = $("gateMsg");
  if (authorized) {
    gateAuthEmail = email;
    /* Troca de conta depois de já ter entrado: volta ao gate e pede o
       Entrar de novo, sem deixar o conteúdo da conta anterior no DOM. */
    if (gateEntered && contaAnterior && email && contaAnterior !== email) {
      gateEntered = false;
      gateEnteredEmail = "";
      clearTimeout(authBackupTimer);
      limparConteudoGate();
    }
    /* Cache misto (HTML antigo sem #gateEnterBtn): não prender a pessoa
       no gate sem botão — entra como antes da v78. */
    if (!gateEntered && !$("gateEnterBtn")) {
      gateEntered = true;
      gateEnteredEmail = email;
    }
    /* v67: papel vem de GaleriaSync.coupleRole (índice na lista de hashes
       da config: 0 = Vitor, 1 = Lenara). A config não tem mais e-mail em
       claro, então comparar com coupleEmails[1] classificaria a Lenara
       como Vitor. Lógica antiga só se a função não existir. */
    const syncRole = window.GaleriaSync && typeof GaleriaSync.coupleRole === "function"
      ? GaleriaSync.coupleRole(email) : null;
    profile.role = syncRole !== null
      ? (syncRole || null)
      : (email === String(((window.GALERIA_FIREBASE || {}).coupleEmails || [])[1] || "").trim().toLowerCase() ? "Lenara" : "Vitor");
    saveProfile().catch(() => {}); // IndexedDB indisponível não pode travar a entrada
    if (gateEntered) {
      /* Já tocou em Entrar (ou cache misto sem botão): onAuth repetido da
         mesma conta segue dentro, sem voltar ao gate. */
      document.body.classList.remove("locked");
      const enterBtn = $("gateEnterBtn");
      if (enterBtn) enterBtn.hidden = true;
      if (gateMsg) gateMsg.textContent = "Bem-vindo(a), " + profile.role + " 🌻";
      render(); renderChat();
      clearTimeout(authBackupTimer); // trocar de conta não agenda backup duplicado
      authBackupTimer = setTimeout(() => backupAutomatico(email), 8000); // espera o sync assentar
      setTimeout(pushAutoCura, 3000); // v72: re-registra a inscrição deste aparelho (idempotente)
    } else {
      /* v78: autorizado, mas ainda no gate — nada de feed/chat, backup
         ou push antes do toque em Entrar. */
      clearTimeout(authBackupTimer);
      mostrarGateEntrar();
      if (gateMsg) gateMsg.textContent = "Bem-vindo(a), " + profile.role + " 🌻 Toque em Entrar para abrir a galeria.";
      if (window.loadArt) loadArt(); // arte da tela de entrada, sob demanda
    }
  } else {
    /* Não autorizado/logout: reseta o "entrou" e restaura o login.
       Limpa só o perfil errado; fotos/textos locais NÃO são apagados. */
    gateEntered = false;
    gateEnteredEmail = "";
    gateAuthEmail = "";
    clearTimeout(authBackupTimer);
    restaurarGateLogin();
    limparConteudoGate();
    if (profile.role) { profile.role = null; saveProfile().catch(() => {}); }
    try { localStorage.removeItem("galeria-perfil"); } catch (e) {}
    const pc = $("profileCurrent");
    if (pc) pc.textContent = email
      ? "Conta atual não autorizada. Toque em Trocar de conta."
      : "Nenhuma conta autorizada neste aparelho.";
    if (gateMsg) gateMsg.textContent = (email
      ? "⛔ Essa conta não está autorizada. Toque em “Usar outra conta” e escolha o e-mail certo."
      : "Entre com o Google usando o e-mail autorizado de vocês.") +
      (navigator.onLine === false
        ? " Sem internet agora — o login precisa de conexão; tente de novo ao reconectar." : "");
    if (window.loadArt) loadArt(); // arte da tela de entrada, sob demanda
  }
}
/* v61: ao rolar o feed até perto do fim, pede fotos mais antigas
   (contrato frente 1: GaleriaSync.loadOlderPhotos() → Promise<boolean>,
   false = acabou ou erro; sem a função, nada acontece). */
let olderPhotosBusy = false, olderPhotosWaitUntil = 0;
async function maybeLoadOlderPhotos() {
  if (!authorized || !gateEntered || view !== "home" || olderPhotosBusy || Date.now() < olderPhotosWaitUntil) return;
  if (!window.GaleriaSync || typeof GaleriaSync.loadOlderPhotos !== "function") return;
  const altura = document.documentElement.scrollHeight;
  if (window.innerHeight + (window.scrollY || 0) < altura - 1200) return;
  olderPhotosBusy = true;
  const antes = items.length;
  try {
    const ok = await GaleriaSync.loadOlderPhotos();
    if (ok === false || items.length === antes) olderPhotosWaitUntil = Date.now() + 30000;
  } catch (e) { olderPhotosWaitUntil = Date.now() + 30000; }
  finally { olderPhotosBusy = false; }
}
window.addEventListener("scroll", () => { maybeLoadOlderPhotos(); }, { passive: true });
/* v61: offline/online ditos com clareza onde o app.js controla a tela */
window.addEventListener("offline", () => {
  const msg = "Sem internet agora — o que você fizer fica guardado neste aparelho e envia sozinho ao reconectar.";
  syncStatus("⏳ " + msg, "⏳ Sem internet");
  if (authorized && gateEntered) snackbar(msg, 7000); /* v78: sem snackbar atrás do gate */
});
window.addEventListener("online", () => {
  if (authorized && gateEntered) snackbar("Internet de volta 🌻 sincronizando…");
  if (window.GaleriaSync) GaleriaSync.flush();
  maybeLoadOlderPhotos();
});
const AUTOCURA_KEY = "galeria-autocura-v68";
function cacheMisto() {
  const cfg = window.GALERIA_FIREBASE || {};
  const temHashes = Array.isArray(cfg.coupleEmailHashes) && cfg.coupleEmailHashes.length > 0;
  return temHashes && !!window.GaleriaSync && typeof window.GaleriaSync.coupleRole !== "function";
}
async function autoCuraCacheMisto() {
  if (window.__galeriaFramed || !cacheMisto() || !navigator.onLine) return false;
  try { if (localStorage.getItem(AUTOCURA_KEY)) return false; localStorage.setItem(AUTOCURA_KEY, String(Date.now())); }
  catch (e) { return false; } // sem localStorage não dá para garantir "uma vez só": não arrisca laço
  const gateMsg = $("gateMsg");
  if (gateMsg) gateMsg.textContent = "Atualizando o app… suas fotos e textos ficam guardados. 🌻";
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith("galeria-lenara-")).map((k) => caches.delete(k)));
    }
  } catch (e) {}
  try {
    const srcs = [...document.scripts].map((s) => s.src).filter((u) => /firebase-(?:config|sync)\.js|app\.js/.test(u || ""));
    await Promise.all(srcs.map((u) => fetch(u, { cache: "reload" }).catch(() => {})));
  } catch (e) {}
  location.reload();
  return true;
}
/* v68: handlers do gate nunca ficam mudos. Se o firebase-sync.js não
   carregou (cache velho, rede, bloqueio), o toque explica o que houve e
   aponta o "Atualizar o app" em vez de não fazer nada. */
function semSyncAviso() {
  const msg = "⚠️ O login ainda não carregou neste aparelho (app desatualizado ou sem internet). Toque em “Atualizar o app” (em “Precisa de ajuda?”, aqui embaixo); suas fotos e textos locais ficam guardados.";
  const gateMsg = $("gateMsg");
  if (gateMsg) gateMsg.textContent = msg;
  try { syncStatus(msg, "⚠️ Login não carregou"); } catch (e) {}
}
function comSync(fn) {
  if (window.GaleriaSync && typeof GaleriaSync[fn] === "function") return true;
  semSyncAviso();
  return false;
}
function syncStatus(text, seal) {
  const gateMsg = $("gateMsg");
  /* v78: autorizado aguardando o Entrar mantém o "Bem-vindo(a)…" no gate;
     status de sync nunca destrava nem sobrescreve essa mensagem. */
  if (gateMsg && !authorized)
    gateMsg.textContent = /^Entre com Google ou pelo link/.test(text || "") ? "" : text; /* v97: botões já dizem */
  const info = $("syncInfo"); if (info) info.textContent = text;
  const s = $("syncSeal"); if (s && seal) { s.textContent = seal; s.title = text; }
  const note = $("syncNote");
  if (note && window.GaleriaSync && GaleriaSync.configured)
    note.textContent = "☁️ " + text;
  const cs = $("chatStatus");
  if (cs) cs.textContent = window.GaleriaSync && GaleriaSync.configured
    ? "sincronizado entre vocês" : "aguardando configuração";
  /* v61: fila mudou (erro/sucesso) → selo "não enviou" aparece/some já.
     v78: só depois de Entrar — sync atrás do gate não renderiza nada. */
  if (authorized && gateEntered) { render(); renderChat(); }
}
async function applyRemoteCore(remote) {
  if (!remote || !remote.id) return false;
  /* v59: documento remoto não injeta URL externa nem link forjado. */
  remote = { ...remote };
  delete remote.srcUrl; delete remote.remoteUrl;
  remote.thumb = safeImgUrl(remote.thumb);
  if (remote.mime) remote.mime = cleanMime(remote.mime);
  if (remote.kind === "audio") remote.dataUrl = /^data:audio\//.test(remote.dataUrl || "") ? cleanDataUrlMime(remote.dataUrl) : "";
  else if (remote.mediaType === "file") remote.dataUrl = /^data:(application\/|text\/|audio\/|image\/(jpeg|png|webp|gif))/.test(remote.dataUrl || "") ? cleanDataUrlMime(remote.dataUrl) : "";
  else remote.dataUrl = safeImgUrl(remote.dataUrl);
  /* v70: vídeo vem só como manifesto + capa; os bytes ficam nos chunks e
     só descem quando alguém toca ▶. Mime fora da lista fechada vira "". */
  if (remote.mediaType === "video") {
    remote.dataUrl = "";
    if (!/^video\/(mp4|webm)$/.test(remote.mime || "")) remote.mime = "";
    delete remote.blob; delete remote.videoUploaded;
  }
  if (remote.spotifyUrl) remote.spotifyUrl = safeSpotifyUrl(remote.spotifyUrl);
  /* v60: vínculo e reação vindos da nuvem só com valores conhecidos (texto nunca vira HTML) */
  if ("parentId" in remote) remote.parentId = (typeof remote.parentId === "string" && ID_RE.test(remote.parentId) && remote.parentId !== remote.id) ? remote.parentId : "";
  if ("replyAuthor" in remote) remote.replyAuthor = PAIR_ROLES.includes(remote.replyAuthor) ? remote.replyAuthor : "";
  if ("emoji" in remote) remote.emoji = REACTION_EMOJIS.includes(normEmoji(remote.emoji)) ? normEmoji(remote.emoji) : "";
  if (remote.deleted) { remote.emoji = ""; remote.parentId = ""; remote.replyAuthor = ""; }
  const local = items.find((i) => i.id === remote.id);
  /* v76: relógio adiantado não vence tudo; updatedAt futuro é limitado
     e tombstone remoto sempre vence edição local não deletada. */
  if (remote.updatedAt && remote.updatedAt > Date.now() + 86400000) remote = { ...remote, updatedAt: Date.now() };
  if (local && remote.deleted && !local.deleted) { /* exclusão vence */ }
  else if (local && (local.updatedAt || 0) > (remote.updatedAt || 0)) {
    /* v109: imutável remoto não entra no last-write-wins — adota
       author/type/authorEmail da nuvem mesmo com local mais novo,
       senão o flush reenvia divergente e a regra recusa para sempre. */
    let mudouImutavel = false;
    for (const c of ["author", "type", "authorEmail"])
      if (remote[c] && local[c] !== remote[c]) { local[c] = remote[c]; mudouImutavel = true; }
    if (mudouImutavel) await idbPut(local);
    return false;
  }
  /* v57: mesmo item, mesma versão e nada novo → não regrava no IndexedDB
     (cada abertura do app recebia TODAS as fotos de novo do snapshot inicial). */
  if (local && !local.pendingSync && remote.updatedAt && local.updatedAt === remote.updatedAt &&
      (!remote.dataUrl || local.dataUrl) && !!local.deleted === !!remote.deleted) return false;
  /* v57: eco da própria gravação (mesma versão) não tira o item da fila;
     quem limpa pendingSync é o flush, depois que a nuvem confirma. */
  const keepPending = !!(local && local.pendingSync && (local.updatedAt || 0) >= (remote.updatedAt || 0));
  const merged = { ...(local || {}), ...remote, pendingSync: keepPending };
  if (local && local.dataUrl && !merged.dataUrl) merged.dataUrl = local.dataUrl;
  if (local && local.blob && !merged.blob) merged.blob = local.blob;
  /* v70: apagado na nuvem → o vídeo baixado sai deste aparelho também. */
  if (merged.deleted && merged.mediaType === "video") {
    if (local && typeof soltarObjUrl === "function") soltarObjUrl(local);
    merged.blob = null;
  }
  if (merged.type === "chat" && merged.dataUrl) merged.mediaSynced = true;
  if (local) Object.assign(local, merged); else items.push(merged);
  await idbPut(merged);
  return true;
}
async function applyRemote(remote) { if (await applyRemoteCore(remote)) { render(); renderChat(); } }
/* v57: um render por snapshot, e só se algo mudou; chat sozinho não
   redesenha a galeria inteira. Erro de gravação local (ex.: sem espaço
   no iPhone) não interrompe o resto do lote e é avisado pelo sync. */
async function applyRemoteBatch(list) {
  let changedChat = false, changedOther = false, incomingChat = false, firstErr = null;
  for (const remote of list || []) {
    try {
      if (!(await applyRemoteCore(remote))) continue;
      if (remote.type === "chat") {
        changedChat = true;
        if (remote.author && remote.author !== profile.role) incomingChat = true;
      } else changedOther = true;
    } catch (e) { firstErr = firstErr || e; }
  }
  if (changedOther) { render(); renderChat(); }
  else if (changedChat) { renderChat(); updateChatBadge(); updateNotifBadge(); }
  /* chat aberto e na tela: mensagem nova já conta como vista (✓✓ do outro lado) */
  if (incomingChat && !document.hidden) {
    const cp = $("chatPanel");
    if (cp && !cp.hidden && authorized && gateEntered) markChatSeen();
  }
  if (firstErr) throw firstErr;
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
  const sorted = items
    .filter((i) => !i.deleted && i.author && i.author !== profile.role &&
      NOTIF_TYPES[i.type] && (i.type !== "story" || storyAlive(i)) && !poesiaFutura(i))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || String(b.id).localeCompare(String(a.id)));
  const seenKeys = new Set(), out = [];
  for (const i of sorted) {
    const key = (i.type === "like" || i.type === "comment")
      ? i.type + "|" + i.author + "|" + (i.targetId || "") : i.id;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key); out.push(i);
    if (out.length >= 60) break;
  }
  return out;
}
function notifSeenAt() {
  try { return Number(localStorage.getItem("galeria-notif-vistas") || 0); } catch (e) { return 0; }
}
function galeriaPrefs() { try { return { bell: true, email: true, backupEmail: true, ...JSON.parse(localStorage.getItem("galeria-prefs") || "{}"), dark: true }; } catch (e) { return { bell: true, email: true, dark: true, backupEmail: true }; } } /* v97: AMOLED único, claro migra */
function applyDarkMode() {
  /* v97 ordem Vitor: AMOLED único, sem opção clara */
  document.documentElement.dataset.theme = "dark";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = "#000000";
}
function updateNotifBadge() {
  if (!gateEntered) return; /* v78: selo só depois de Entrar */
  const badge = $("notifBadge"); if (!badge) return;
  if (!galeriaPrefs().bell) { badge.hidden = true; return; }
  const seen = notifSeenAt();
  const n = notifications().filter((i) => (i.createdAt || 0) > seen).length;
  badge.hidden = !n; badge.textContent = n > 9 ? "9+" : n; seloDoIcone(n);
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
    else if (n.type === "chat" && n.mediaType === "video") { icon = "🎬"; label = "mandou um vídeo no chat"; }
    else if (n.type === "photo" && n.mediaType === "video") { icon = "🎬"; label = "publicou um vídeo"; }
    else if (n.type === "story" && n.mediaType === "video") { icon = "⭕"; label = "postou um story em vídeo"; }
    else if (n.type === "chat" && n.mediaType === "file") { icon = "📎"; label = "mandou um arquivo no chat"; }
    const row = document.createElement("button"); row.type = "button";
    row.className = "notif-row" + ((n.createdAt || 0) > seen ? " unread" : "");
    row.appendChild(avatarEl(n.author));
    const body = document.createElement("span"); body.className = "notif-body";
    const line = document.createElement("span");
    const b = document.createElement("strong"); b.textContent = n.author + " ";
    line.append(b, document.createTextNode(label + " " + icon));
    const when = document.createElement("small"); when.className = "exact-time";
    when.textContent = n.type === "like"
      ? relExato(acaoTs(n), n.date) : relExato(n.createdAt, n.date);
    body.append(line, when); row.appendChild(body);
    const thumbItem = (n.type === "like" || n.type === "comment")
      ? items.find((i) => i.id === n.targetId) : n;
    if (thumbItem && (thumbItem.thumb || thumbItem.dataUrl) && n.type !== "chat") {
      const img = document.createElement("img"); img.className = "notif-thumb";
      img.src = mediaThumbSrc(thumbItem); img.alt = ""; row.appendChild(img);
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
  if (!fromPop && history.state && history.state.notif) { overlayPopSkip++; history.back(); }
  updateNotifBadge();
}

/* ---------------- Aviso por e-mail via Apps Script (v22) ----------------
   Só chama se notifyEmailUrl estiver preenchida no firebase-config.js.
   Manda apenas o token de login + o tipo: nenhum conteúdo da galeria.
   Quem decide destinatário e anti-spam é o script (apps-script/Code.gs). */
/* v57: fetch com prazo (AbortController) e keepalive — o aviso não fica
   pendurado em rede ruim e não é cortado se o PWA for para o fundo
   logo depois de publicar (iOS suspende a página). */
function fetchComPrazo(url, opts, ms) {
  const ctrl = window.AbortController ? new AbortController() : null;
  const t = ctrl ? setTimeout(() => ctrl.abort(), ms) : 0;
  return fetch(url, ctrl ? { ...opts, signal: ctrl.signal } : opts).finally(() => clearTimeout(t));
}
function comPrazo(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
}
async function notifyPartnerEmail(type) {
  notifyPartnerPush(type); // v72: push real nos mesmos eventos (fire-and-forget)
  try {
    const url = (window.GALERIA_FIREBASE || {}).notifyEmailUrl || "";
    if (!url || !authorized || !gateEntered || !galeriaPrefs().email || !window.GaleriaSync || !GaleriaSync.getIdToken) return;
    if (navigator.onLine === false) return;
    const idToken = await comPrazo(GaleriaSync.getIdToken(), 15000);
    if (!idToken) return;
    fetchComPrazo(url, {
      method: "POST", mode: "no-cors", keepalive: true,
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ idToken, type }),
    }, 20000).catch(() => {});
  } catch (e) { /* e-mail é extra: nunca quebra o app */ }
}


/* ---------------- v72: Push real (Web Push via /api/push) ----------------
   Servidor: api/push.js (Function da Vercel, mesma origem — connect-src
   'self' já cobre; CSP intocada). O cliente só manda tipo fechado; quem
   recebe, o texto e o "remetente nunca recebe o próprio" são decididos no
   servidor a partir do token. Payload do push sem conteúdo.
   - Permissão só depois do toque no botão (Configurações → Notificações).
   - Opt-in é por pessoa neste aparelho (galeria-push-optin-<papel>): se a
     outra pessoa entrar neste celular, não herda a inscrição.
   - Auto-cura ao entrar: com permissão + opt-in, re-registra (idempotente),
     troca a inscrição se a chave pública mudou e refaz a que o "Atualizar
     app" (que desregistra o SW) ou o pushsubscriptionchange derrubaram.
   - Sair: apaga a inscrição no servidor e cancela no aparelho (endpoint
     morto → servidor limpa no próximo envio, mesmo se a rede falhar).
   - Com inscrição ativa, o aviso local antigo (intervalo de 12 s) não roda
     — sem duplicar. */
const PUSH_API = "/api/push";
const PUSH_OPTIN = "galeria-push-optin-";
const PUSH_DONO = "galeria-push-dono";
const PUSH_TIPOS = ["photo", "text", "story", "chat", "like", "comment", "call"];
let pushAtivo = false, pushOcupado = false, pushUltimoErro = null, pushCuraEm = 0;
function pushLs(k, v) {
  try {
    if (v === undefined) return localStorage.getItem(k);
    if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v);
  } catch (e) {}
  return null;
}
function pushIOS() {
  const ua = navigator.userAgent || "";
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}
function pushInstalado() {
  return navigator.standalone === true || !!(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
}
function pushSuporte() {
  if (pushIOS() && !pushInstalado()) return "ios-instalar";
  if (!("serviceWorker" in navigator) || !("Notification" in window) || !("PushManager" in window)) return "nao";
  return "ok";
}
function pushPlataforma() {
  const ua = navigator.userAgent || "";
  if (pushIOS()) return "ios";
  if (/Android/i.test(ua)) return "android";
  if (/Windows|Macintosh|Linux|CrOS/.test(ua)) return "desktop";
  return "other";
}
function pushDeB64u(s) {
  const b = atob(String(s).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}
function pushParaB64u(buf) {
  const bytes = new Uint8Array(buf);
  let b = "";
  for (let i = 0; i < bytes.length; i++) b += String.fromCharCode(bytes[i]);
  return btoa(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function pushErro(codigo, status) { const e = new Error(codigo); e.codigo = codigo; e.status = status || 0; return e; }
async function pushApi(corpo, opts) {
  const o = opts || {};
  const idToken = o.token || await comPrazo(GaleriaSync.getIdToken(), 15000);
  if (!idToken) throw pushErro("sessao", 401);
  const headers = { "Content-Type": "application/json", Authorization: "Bearer " + idToken };
  /* App Check (frente de segurança): se ela expuser GaleriaSync.appCheckToken(),
     o token vai junto para a Function repassar ao Firestore. Sem isso, no-op. */
  if (typeof GaleriaSync.appCheckToken === "function") {
    try { const ac = await comPrazo(GaleriaSync.appCheckToken(), 3000); if (ac) headers["X-Firebase-AppCheck"] = ac; } catch (e) {}
  }
  let r;
  try {
    r = await fetchComPrazo(PUSH_API, {
      method: "POST", cache: "no-store", credentials: "same-origin", keepalive: !!o.keepalive,
      headers,
      body: JSON.stringify(corpo),
    }, o.ms || 15000);
  } catch (e) { throw pushErro("rede"); }
  let json = null;
  try { json = await r.json(); } catch (e) {}
  if (!r.ok) throw pushErro((json && json.error) || "http", r.status);
  return json || {};
}
async function pushChavePublica() {
  let r;
  try { r = await fetchComPrazo(PUSH_API, { cache: "no-store", credentials: "same-origin" }, 10000); }
  catch (e) { throw pushErro("rede"); }
  if (!r.ok) throw pushErro("config", r.status);
  const j = await r.json().catch(() => null);
  if (!j || typeof j.vapidPublicKey !== "string" || !/^[A-Za-z0-9_-]{80,100}$/.test(j.vapidPublicKey)) throw pushErro("config");
  return j.vapidPublicKey;
}
function pushMotivo(e) {
  const st = (e && e.status) || 0, c = (e && e.codigo) || "";
  if (c === "negado") return "permissão bloqueada no aparelho";
  if (c === "sem-permissao") return "permissão não concedida";
  if (c === "rede") return "sem conexão";
  if (st === 503) return "servidor de avisos ainda não configurado";
  if (st === 404) return "indisponível neste endereço do app";
  if (st === 401 || st === 403 || c === "sessao") return "sessão — entre de novo";
  if (st === 429) return "muitas tentativas, aguarde alguns segundos";
  return "erro inesperado";
}
/* Garante a inscrição deste aparelho para quem está logado. pedir=true só
   no toque (requestPermission é a 1ª coisa assíncrona: continua no gesto). */
async function pushGarantir(pedir) {
  const papel = profile.role;
  if (pedir && Notification.permission === "default") {
    const p = await Notification.requestPermission();
    if (p !== "granted") throw pushErro(p === "denied" ? "negado" : "sem-permissao");
  }
  if (!authorized || !papel || !window.GaleriaSync || !GaleriaSync.getIdToken) throw pushErro("sessao", 401);
  if (Notification.permission !== "granted") throw pushErro(Notification.permission === "denied" ? "negado" : "sem-permissao");
  const chave = await pushChavePublica();
  const reg = await comPrazo(navigator.serviceWorker.ready, 10000);
  if (!reg || !reg.pushManager) throw pushErro("sw");
  let sub = await reg.pushManager.getSubscription();
  const dono = pushLs(PUSH_DONO);
  let chaveIgual = true;
  try {
    const k = sub && sub.options && sub.options.applicationServerKey;
    if (k) chaveIgual = pushParaB64u(k) === chave;
  } catch (e) { chaveIgual = false; }
  if (sub && ((dono && dono !== papel) || !chaveIgual)) { await sub.unsubscribe().catch(() => {}); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushDeB64u(chave) });
  const j = sub.toJSON();
  await pushApi({
    action: "subscribe", platform: pushPlataforma(),
    subscription: {
      endpoint: j.endpoint,
      expirationTime: typeof j.expirationTime === "number" ? Math.round(j.expirationTime) : null,
      keys: { p256dh: j.keys && j.keys.p256dh, auth: j.keys && j.keys.auth },
    },
  });
  pushLs(PUSH_DONO, papel);
  pushLs(PUSH_OPTIN + papel, "1");
  pushAtivo = true;
  pushUltimoErro = null;
}
/* motivo "usuario" tira o opt-in; "logout" mantém (volta sozinho quando a
   MESMA pessoa entrar de novo). token: pego antes de travar no logout. */
async function pushDesativar(motivo, token) {
  const papel = pushLs(PUSH_DONO) || profile.role;
  let sub = null, servidorOk = true;
  try {
    if ("serviceWorker" in navigator) {
      const reg = await comPrazo(navigator.serviceWorker.getRegistration(), 3000);
      sub = reg && reg.pushManager ? await reg.pushManager.getSubscription() : null;
    }
  } catch (e) {}
  if (sub) {
    servidorOk = false;
    try { await pushApi({ action: "unsubscribe", endpoint: sub.endpoint }, { token, ms: 5000, keepalive: true }); servidorOk = true; } catch (e) {}
    try { await sub.unsubscribe(); } catch (e) {}
  }
  pushLs(PUSH_DONO, null);
  if (motivo === "usuario" && papel) pushLs(PUSH_OPTIN + papel, "0"); /* "0" = desligou de propósito; ausência = nunca ativou/perdeu storage */
  pushAtivo = false;
  pushUi();
  return servidorOk;
}
async function pushAutoCura() {
  if (!authorized || !gateEntered || !profile.role || pushOcupado) return; /* v78: push só depois de Entrar */
  const papel = profile.role, dono = pushLs(PUSH_DONO);
  if (pushSuporte() !== "ok") { pushAtivo = false; pushUi(); return; }
  if (dono && dono !== papel) {
    /* Outra pessoa entrou neste aparelho e a saída anterior não limpou:
       cancela a inscrição do dono antigo aqui (o endpoint morre e o
       servidor apaga o registro no próximo envio). */
    try {
      const reg = await comPrazo(navigator.serviceWorker.getRegistration(), 3000);
      const sub = reg && reg.pushManager ? await reg.pushManager.getSubscription() : null;
      if (sub) await sub.unsubscribe();
    } catch (e) {}
    pushLs(PUSH_DONO, null);
    pushAtivo = false;
  }
  if (Notification.permission !== "granted" || pushLs(PUSH_OPTIN + papel) === "0") { pushAtivo = false; pushUi(); return; } /* permissão concedida sem opt-in (storage limpo/troca de SW): re-inscreve sozinho */
  if (Date.now() - pushCuraEm < 60000) return;
  pushCuraEm = Date.now();
  pushOcupado = true; pushUi();
  try { await pushGarantir(false); } catch (e) { pushAtivo = false; pushUltimoErro = e; }
  finally { pushOcupado = false; pushUi(); }
}
/* Push pretendido e sem erro conhecido: o aviso local de 12 s fica de fora
   (inclusive nos segundos entre abrir o app e a auto-cura confirmar). */
function pushCobre() {
  return pushAtivo || (!pushUltimoErro && !!profile.role && pushSuporte() === "ok" &&
    Notification.permission === "granted" && pushLs(PUSH_OPTIN + profile.role) !== "0");
}
function pushUi() {
  const btn = $("prefPushBtn"), st = $("prefPushState"), teste = $("prefPushTestBtn");
  if (!btn || !st) return;
  const sup = pushSuporte();
  let txt;
  if (sup === "ios-instalar") txt = "no iPhone: adicione o app à Tela de Início (Compartilhar → Adicionar à Tela de Início) e abra pelo ícone";
  else if (sup !== "ok") txt = "não suportado neste navegador";
  else if (Notification.permission === "denied") txt = "bloqueadas — libere nas configurações do aparelho e toque de novo";
  else if (pushOcupado) txt = "conferindo…";
  else if (pushAtivo) txt = "ativadas neste aparelho ✓ — toque para desativar";
  else if (pushUltimoErro) txt = "não ativou (" + pushMotivo(pushUltimoErro) + ") — toque para tentar de novo";
  else txt = "toque para ativar";
  st.textContent = txt;
  btn.setAttribute("aria-pressed", pushAtivo ? "true" : "false");
  if (teste) teste.hidden = !pushAtivo;
}
function pushIniciarUi() {
  const btn = $("prefPushBtn"), teste = $("prefPushTestBtn");
  pushUi();
  if (btn) btn.addEventListener("click", () => {
    if (pushOcupado) return;
    if (pushAtivo) {
      pushOcupado = true; pushUi();
      pushDesativar("usuario").then((ok) => snackbar(ok
        ? "Notificações desativadas neste aparelho."
        : "Desativei neste aparelho; o servidor confirma na próxima conexão."))
        .finally(() => { pushOcupado = false; pushUi(); });
      return;
    }
    const sup = pushSuporte();
    if (sup === "ios-instalar") { snackbar("No iPhone, as notificações só funcionam com o app instalado: Compartilhar → Adicionar à Tela de Início, abra pelo ícone e ative aqui.", 9000); return; }
    if (sup !== "ok") { snackbar("Notificações não suportadas neste navegador."); return; }
    if (Notification.permission === "denied") { snackbar("Notificações bloqueadas: libere nas configurações do aparelho (ou do navegador) para este app e toque de novo.", 8000); return; }
    pushOcupado = true; pushUltimoErro = null;
    const p = pushGarantir(true); // permissão pedida dentro do toque
    pushUi();
    p.then(() => snackbar("Notificações ativadas neste aparelho 📲"))
      .catch((e) => { pushAtivo = false; pushUltimoErro = e; snackbar("Não consegui ativar: " + pushMotivo(e) + ". Toque para tentar de novo.", 7000); })
      .finally(() => { pushOcupado = false; pushUi(); });
  });
  if (teste) teste.addEventListener("click", () => {
    teste.disabled = true;
    pushApi({ action: "test" }, { ms: 15000 })
      .then((r) => snackbar(r && r.sent > 0
        ? "Teste enviado ✓ — deve chegar em alguns segundos."
        : "Nenhum aparelho seu ativo no servidor — desative e ative de novo."))
      .catch((e) => snackbar("Teste não saiu: " + pushMotivo(e) + "."))
      .finally(() => { teste.disabled = false; });
  });
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", (e) => {
      if (e.data && e.data.type === "galeria-push-renovada") { pushCuraEm = 0; pushAutoCura(); }
    });
  }
}
/* Mesmos eventos do e-mail. Sem bloquear nada: prazo curto + keepalive. */
window.GaleriaPushAvisar = function (type) { return notifyPartnerPush(type); };
function notifyPartnerPush(type) {
  try {
    if (!authorized || !gateEntered || !PUSH_TIPOS.includes(type) || navigator.onLine === false) return null;
    if (!window.GaleriaSync || !GaleriaSync.getIdToken) return null;
    return pushApi({ action: "send", type }, { ms: 8000, keepalive: true }).catch(() => null);
  } catch (e) { /* push é extra: nunca quebra o app */ }
}
/* Sair da conta: pega o token (cache, ≤1,5 s), trava NA HORA (v62) e só
   depois apaga a inscrição deste aparelho no servidor e no navegador. */
async function sairDaConta() {
  const temPush = pushAtivo || !!pushLs(PUSH_DONO);
  let token = "";
  if (temPush && window.GaleriaSync && GaleriaSync.getIdToken) {
    try { token = await comPrazo(GaleriaSync.getIdToken(), 1500); } catch (e) {}
  }
  GaleriaSync.logout();
  if (temPush) pushDesativar("logout", token).catch(() => {});
}

/* ---------------- Backup automático por e-mail a cada login ----------------
   Ao entrar (1x por sessão do aparelho), espera a sincronização assentar
   e manda a cópia JSON para o Apps Script, que valida o token e envia
   o anexo SOMENTE aos dois e-mails fixos do casal. Anti-spam e limite
   de tamanho também são impostos no servidor (apps-script/Code.gs).
   Se passar do teto, reduz: sem dataUrl (fica thumb), depois sem thumb. */
const BACKUP_MAX_BYTES = 8 * 1024 * 1024;
function backupPayload(nivel) {
  /* v70: vídeo entra como manifesto + capa (sem bytes: blob e dataUrl fora) */
  const list = items.filter((i) => !i.deleted && (typeof poesiaFutura !== "function" || !poesiaFutura(i)) && (!isStory(i) || storyAlive(i))).map((i) => {
    const o = { ...i };
    delete o.blob; delete o._objUrl; delete o.srcUrl; delete o.localOnly; delete o.syncAttempts;
    delete o.videoUploaded;
    if (o.mediaType === "video") o.dataUrl = "";
    delete o.pendingSync; delete o.syncState; delete o.syncBlockedVer; delete o.syncQuarantine;
    delete o.syncNextRetryAt; delete o.syncLastErrorCode; delete o.mediaSynced;
    if (o.mime) o.mime = cleanMime(o.mime);
    if (o.dataUrl) o.dataUrl = cleanDataUrlMime(o.dataUrl);
    if (nivel >= 1) delete o.dataUrl;
    if (nivel >= 2) delete o.thumb;
    return o;
  });
  return {
    app: "galeria-lenara", version: 4, backup: true,
    exportedAt: new Date().toISOString(), exportedBy: profile.role || "",
    reduzido: nivel, items: list,
  };
}
/* v57: uma tentativa por vez (onAuth pode disparar 2x), marca de "feito"
   só depois do envio (falha de rede tenta no próximo login), prazo de
   90 s e sem rodar offline. */
let backupEmAndamento = false;
async function backupAutomatico(email) {
  if (!gateEntered) return; /* v78: backup automático só depois de Entrar */
  if (!galeriaPrefs().backupEmail) return; // v76: toggle nas configurações
  if (backupEmAndamento) return;
  const chave = "galeria-backup-login-" + email;
  try {
    const url = (window.GALERIA_FIREBASE || {}).notifyEmailUrl || "";
    if (!url || !authorized || !window.GaleriaSync || !GaleriaSync.getIdToken) return;
    try { if (sessionStorage.getItem(chave)) return; } catch (e) {}
    if (navigator.onLine === false) {
      snackbar("Backup por e-mail não enviado agora (sem internet) — tento de novo no próximo login.", 7000);
      return;
    }
    backupEmAndamento = true;
    let json = "", nivelUsado = 0;
    for (let nivel = 0; nivel <= 2; nivel++) {
      json = JSON.stringify(backupPayload(nivel));
      nivelUsado = nivel;
      if (new Blob([json]).size <= BACKUP_MAX_BYTES) break;
      if (nivel === 2) {
        snackbar("⚠️ Backup por e-mail NÃO enviado: a cópia ficou grande demais mesmo reduzida. " +
          "Exporte uma cópia manual em Configurações para guardar tudo.", 10000);
        return; // sem marca de feito: tenta de novo no próximo login
      }
    }
    const idToken = await comPrazo(GaleriaSync.getIdToken(), 15000);
    if (!idToken) throw new Error("sem token");
    /* no-cors: a resposta é opaca, NÃO dá para confirmar que o e-mail
       saiu — a mensagem diz "solicitado", nunca sucesso garantido. */
    await fetchComPrazo(url, {
      method: "POST", mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ idToken, type: "backup", backup: json }),
    }, 90000);
    try { sessionStorage.setItem(chave, "1"); } catch (e) {}
    snackbar(nivelUsado === 0
      ? "Backup por e-mail solicitado 🌻 confira o e-mail para confirmar se chegou."
      : "Backup por e-mail solicitado (reduzido por tamanho) 🌻 Cópia completa: Configurações → Exportar.", 6000);
  } catch (e) {
    snackbar("⚠️ Não consegui solicitar o backup por e-mail (rede ou sessão). Tento de novo no próximo login.", 8000);
  } finally { backupEmAndamento = false; }
}

/* ---------------- Foto de perfil: arrastar/zoom, 320px (v22) ---------------- */
let crop = null;
function openCrop(file) {
  if (file && file.type && !/^image\//i.test(file.type)) { snackbar("Escolha uma imagem para a foto de perfil."); return; }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    const reopen = !!crop;
    if (crop) URL.revokeObjectURL(crop.url); // escolher outra foto sem fechar: solta a anterior
    crop = { img, url, scale: 1, x: 0, y: 0 };
    const box = $("cropBox"), el = $("cropImg");
    el.src = url;
    $("cropZoom").value = "1";
    $("sheetBackdrop").hidden = false;
    $("cropSheet").hidden = false;
    requestAnimationFrame(() => layoutCrop(true));
    if (!reopen) history.pushState({ crop: true }, "");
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
  if (!fromPop && history.state && history.state.crop) { overlayPopSkip++; history.back(); }
}
async function saveCrop() {
  if (!crop || crop.saving) return; // toque duplo no Salvar
  if (!profile.role) { snackbar("Entre na conta antes de trocar a foto."); return; }
  crop.saving = true;
  let dataUrl;
  try {
    const { box, base } = cropBase();
    const s = base * crop.scale;
    const canvas = document.createElement("canvas");
    canvas.width = 320; canvas.height = 320;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff8e6"; ctx.fillRect(0, 0, 320, 320);
    ctx.drawImage(crop.img,
      -crop.x / s, -crop.y / s, box / s, box / s, 0, 0, 320, 320);
    dataUrl = canvas.toDataURL("image/jpeg", 0.82);
  } catch (e) {
    crop.saving = false;
    snackbar("Não consegui recortar essa foto. Tente outra.");
    return;
  }
  const id = "profile-" + profile.role;
  let item = items.find((i) => i.id === id);
  if (!item) { item = { ...baseItem("profile"), id }; items.push(item); }
  Object.assign(item, {
    type: "profile", author: profile.role, dataUrl, thumb: dataUrl,
    /* regra 703: limpa mime velho (podia descasar do JPEG novo) */
    mime: "",
    caption: "", text: "", deleted: false,
    updatedAt: Date.now(), pendingSync: true,
  });
  try { await idbPut(item); } catch (e) { /* fica na memória e sobe no sync */ }
  closeCrop(); render(); renderChat(); vibrate(20);
  snackbar("Foto de perfil atualizada 🌻 sincronizando…");
  if (window.GaleriaSync) GaleriaSync.flush();
}
function setupCrop() {
  const box = $("cropBox");
  /* v57: um dedo arrasta, dois dedos fazem pinça (zoom). Antes o 2º dedo
     reiniciava o arrasto e a foto pulava; pointercancel/lostpointercapture
     (iOS ao rolar/gesto do sistema) também zeram o estado. */
  const ptrs = new Map();
  let drag = null, pinch = null;
  const zoomAround = (scale, cx, cy) => {
    const { base } = cropBase();
    const ix = (cx - crop.x) / (base * crop.scale);
    const iy = (cy - crop.y) / (base * crop.scale);
    crop.scale = Math.min(3, Math.max(1, scale));
    crop.x = cx - ix * base * crop.scale;
    crop.y = cy - iy * base * crop.scale;
    $("cropZoom").value = String(crop.scale);
    layoutCrop(false);
  };
  const startGesture = () => {
    const pts = [...ptrs.values()];
    drag = null; pinch = null;
    if (pts.length === 1) drag = { x: pts[0].x - crop.x, y: pts[0].y - crop.y };
    else if (pts.length >= 2) {
      const r = box.getBoundingClientRect();
      pinch = {
        d: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
        scale: crop.scale,
        cx: (pts[0].x + pts[1].x) / 2 - r.left, cy: (pts[0].y + pts[1].y) / 2 - r.top,
      };
    }
  };
  box.addEventListener("pointerdown", (e) => {
    if (!crop) return;
    e.preventDefault();
    if (e.isPrimary) ptrs.clear(); // novo gesto: descarta dedos "presos" de antes
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { box.setPointerCapture(e.pointerId); } catch (err) {}
    startGesture();
  });
  box.addEventListener("pointermove", (e) => {
    if (!crop || !ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && ptrs.size >= 2) {
      const pts = [...ptrs.values()];
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      zoomAround(pinch.scale * d / pinch.d, pinch.cx, pinch.cy);
    } else if (drag) {
      crop.x = e.clientX - drag.x; crop.y = e.clientY - drag.y;
      layoutCrop(false);
    }
  });
  const endPtr = (e) => {
    if (!ptrs.delete(e.pointerId)) return;
    if (crop && ptrs.size) startGesture(); else { drag = null; pinch = null; }
  };
  ["pointerup", "pointercancel", "lostpointercapture"].forEach((ev) =>
    box.addEventListener(ev, endPtr));
  box.addEventListener("gesturestart", (e) => e.preventDefault()); // iOS: pinça não dá zoom na página
  /* Mac/PC: roda do mouse ou pinça do trackpad também dá zoom. */
  box.addEventListener("wheel", (e) => {
    if (!crop) return;
    e.preventDefault();
    const r = box.getBoundingClientRect();
    zoomAround(crop.scale * Math.exp(-e.deltaY / 300), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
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
    const lat = aprox(pos.coords.latitude), lng = aprox(pos.coords.longitude);
    /* v76: dentro do mapa, GPS só vira lugar ao confirmar; cancelar não grava. */
    if (onDone) onDone(lat, lng);
    else setPendingLocation(lat, lng, "");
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
  $("mapSub").textContent = [fmtExato(p.createdAt) || fmtDate(p.date), p.author ? "por " + p.author : ""].filter(Boolean).join(" · ");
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
  if (!fromPop && history.state && history.state.map) { overlayPopSkip++; history.back(); }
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
  $("sheetBackdrop").addEventListener("click", () => {
    if (backupAberta()) { if (!(backupEstado && backupEstado.ocupado)) closeBackupSheet(); }
    else if (!$("cropSheet").hidden) closeCrop();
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
  /* v70: 🎬 Filmar (câmera de vídeo do aparelho) e Cancelar do preparo */
  const filmInput = $("filmInput");
  if (filmInput) filmInput.addEventListener("change", (e) => onFilesChosen(e.target));
  const publishCancelBtn = $("publishCancelBtn");
  if (publishCancelBtn) publishCancelBtn.addEventListener("click", () => {
    if (videoCtrl) { videoCtrl.cancelado = true; progressoPublicar("cancelando…", null); }
  });
  $("storyCameraInput").addEventListener("change", (e) => onStoryChosen(e.target));
  $("storyGalleryInput").addEventListener("change", (e) => onStoryChosen(e.target));
  $("textInput").addEventListener("input", refreshPublishBtn);
  $("publishBtn").addEventListener("click", publish);
  $("useLocationBtn").addEventListener("click", () => useMyLocation());
  ["placeInput", "textPlaceInput"].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener("input", () => {
      if (pendingLocation && el.value.trim() !== (pendingLocation.query || el.value.trim())) {
        pendingLocation = null; $("clearLocationBtn").hidden = true;
        $("locationStatus").textContent = "Nome alterado — escolha o lugar no mapa para confirmar o pin.";
      }
    });
  });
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
    /* v70: vídeos da galeria vão um a um pelo pipeline de vídeo */
    const fotos = files.filter((f) => !isVideoFile(f)), videos = files.filter(isVideoFile);
    (async () => {
      if (fotos.length) await sendChatPhotos(fotos);
      for (const v of videos) await sendChatVideo(v);
    })();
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
    setVoiceSrc(recPreview.dataUrl); voiceId = "preview";
    voice.play().catch(() => snackbar("Não consegui tocar a prévia."));
  });
  $("chatPhotoClose").addEventListener("click", () => { closeChatPhoto(); });
  $("chatPhotoViewer").addEventListener("click", (e) => {
    if (e.target.id === "chatPhotoViewer") closeChatPhoto();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { // v70: app em segundo plano pausa qualquer vídeo
      pausarVideos();
      ["lbVideo", "chatVideo"].forEach((id) => { const v = $(id); if (v && !v.paused) v.pause(); });
    }
    if (document.hidden && rec && rec.state === "recording") stopRecording();
    if (!document.hidden && !$("chatPanel").hidden) { renderChat(); markChatSeen(); }
  });
  $("chatForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = $("chatInput").value.trim();
    if (!text) return;
    $("chatInput").value = "";
    $("chatInput").dispatchEvent(new Event("input", { bubbles: true }));
    sendChat(text);
  });
  $("gateLoginBtn").addEventListener("click", () => {
    const gateMsg = $("gateMsg");
    if (gateMsg) gateMsg.textContent = "Abrindo o login do Google…";
    if (comSync("login")) GaleriaSync.login();
  });
  /* v78: "Entrar" com sessão já autorizada (cache misto sem o botão: guarda) */
  const gateEnterBtn = $("gateEnterBtn");
  if (gateEnterBtn) gateEnterBtn.addEventListener("click", entrarNaGaleria);
  const switchAccount = () => {
    closeProfile();
    const gateMsg = $("gateMsg");
    if (gateMsg) gateMsg.textContent = "Escolha o e-mail certo…";
    if (comSync("switchAccount")) GaleriaSync.switchAccount();
  };
  $("gateSwitchBtn").addEventListener("click", () => {
    gateLiquidTransicao(null); // escorre junto, sem atrasar o popup
    switchAccount();
  });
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
    if (comSync("logout")) sairDaConta();
  });
  const emailLinkBtn = $("gateEmailLinkBtn");
  if (emailLinkBtn) emailLinkBtn.addEventListener("click", () => {
    const input = $("gateEmailInput");
    if (comSync("emailLink")) GaleriaSync.emailLink(input ? input.value : "");
  });
  const emailInput = $("gateEmailInput");
  if (emailInput) emailInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); emailLinkBtn && emailLinkBtn.click(); }
  });
  const updateBtn = $("gateUpdateBtn");
  if (updateBtn) updateBtn.addEventListener("click", updateApp);
  bindGateExtras(emailInput, emailLinkBtn);
  bindGateEstilos();
  $("cancelProfileBtn").addEventListener("click", () => closeProfile());
  $("profileVitor").addEventListener("click", () => chooseProfile("Vitor"));
  $("profileLenara").addEventListener("click", () => chooseProfile("Lenara"));
  $("exportBtn").addEventListener("click", exportCopy);
  $("importInput").addEventListener("change", (e) => importCopy(e.target));
  /* v72: backup cifrado — cifrar (passo 1) e salvar (passo 2) são toques separados */
  /* Cache misto (HTML v71 + app.js v72): elementos podem faltar — nunca derrubar o bind(). */
  const bk = (id, ev, fn) => { const el = backupEl(id); if (el) el.addEventListener(ev, fn); };
  bk("backupBtn", "click", exportarCifrado);
  bk("backupForm", "submit", backupConfirmar);
  bk("backupSalvar", "click", backupSalvarArquivo);
  bk("backupMostrar", "click", () =>
    backupSenhaVisivel(backupEl("backupMostrar").getAttribute("aria-pressed") !== "true"));
  bk("backupCancelar", "click", () => { if (!(backupEstado && backupEstado.ocupado)) closeBackupSheet(); });

  $("tabHome").addEventListener("click", () => setView("home"));
  $("tabSearch").addEventListener("click", () => { setView("search"); setTimeout(() => $("searchInput").focus(), 60); });
  $("tabProfile").addEventListener("click", () => { profileWho = profile.role; setView("profile"); });
  $("settingsBtn").addEventListener("click", () => openCfg());
  $("notifBtn").addEventListener("click", () => { vibrate(); openNotif(); });
  $("notifClose").addEventListener("click", () => closeNotif());
  $("profileBack").addEventListener("click", () => setView("home"));
  $("avatarInput").addEventListener("change", (e) => {
    const f = (e.target.files || [])[0]; e.target.value = "";
    if (f) openCrop(f);
  });
  setupCrop();
  $("viewVitor").addEventListener("click", () => { profileWho = "Vitor"; render(); });
  $("viewLenara").addEventListener("click", () => { profileWho = "Lenara"; render(); });
  document.querySelectorAll("[data-ptab]").forEach((b) =>
    b.addEventListener("click", () => { profileTab = b.dataset.ptab; render(); }));
  const buscaDeb20 = debounce20((v) => { search = v; render(); }, 150);
  $("searchInput").addEventListener("input", (e) => buscaDeb20(e.target.value.trim().toLowerCase()));
  const searchClearBtn = $("searchClear");
  if (searchClearBtn) searchClearBtn.addEventListener("click", () => {
    search = ""; $("searchInput").value = ""; limparFiltros20(); render(); $("searchInput").focus();
  });
  const chatInputEl = $("chatInput"), chatSendEl = $("chatSendBtn"), chatMicEl = $("chatMicBtn");
  if (chatInputEl && chatSendEl) {
    /* v97 composer 1 linha: 🎤 só vazio, ➤ só com texto */
    const syncChatSend = () => {
      const tem = !!chatInputEl.value.trim();
      chatSendEl.disabled = !tem;
      chatSendEl.hidden = !tem;
      if (chatMicEl) chatMicEl.hidden = tem;
    };
    chatInputEl.addEventListener("input", syncChatSend); syncChatSend();
  }
  const storyLikeBtn = $("storyLike");
  if (storyLikeBtn) storyLikeBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    const st = storyList[storyIndex]; if (!st) return;
    await toggleLike(st);
    const liked = !!myLike(st.id);
    storyLikeBtn.textContent = liked ? "🌻" : "🤍";
    storyLikeBtn.setAttribute("aria-pressed", String(liked));
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!$("lightbox").hidden) closeLightbox();
    else if (!$("storyViewer").hidden) closeStory();
    else if (!$("cfgPanel").hidden) closeCfg();
    else if (!$("notifPanel").hidden) closeNotif();
    else if (!$("chatPanel").hidden) closeChat();
    else if (!$("postMenuSheet").hidden) closePostMenu();
  });

  $("lbClose").addEventListener("click", () => closeLightbox());
  $("postViewBack").addEventListener("click", () => closePostView());
  $("lbPrev").addEventListener("click", () => { if (lightboxIndex > 0) { lightboxIndex--; showLightbox(); } });
  $("lbNext").addEventListener("click", () => { if (lightboxIndex < lightboxList.length - 1) { lightboxIndex++; showLightbox(); } });
  $("lbFav").addEventListener("click", async () => {
    const p = currentPhoto(); if (!p) return;
    vibrate(); await toggleFav(p); showLightbox();
  });
  $("lbEdit").addEventListener("click", async () => {
    const p = currentPhoto(); if (!p) return;
    const novo = prompt("Nova legenda (máx. " + CAPTION_MAX + " caracteres):", p.caption || "");
    if (novo === null || !captionOk(novo.trim())) return;
    p.caption = novo.trim();
    await touchItem(p); showLightbox();
    snackbar("Legenda atualizada 🌻");
  });
  $("lbDelete").addEventListener("click", async () => {
    const p = currentPhoto(); if (!p) return;
    const msg = p.mediaType === "video" ? "Apagar este vídeo para vocês dois? Não dá para desfazer." : "Apagar esta foto para vocês dois? Não dá para desfazer.";
    if (!confirm(msg)) return; /* cancelar mantém você na foto */
    closeLightbox();
    await deleteItem(p, msg, true);
  });
  $("lbShare").addEventListener("click", async () => {
    const p = currentPhoto(); if (!p) return;
    const text = "Link privado da nossa galeria 🌻 Só os dois e-mails autorizados entram; quem receber não consegue abrir.";
    try {
      if (navigator.share) await navigator.share({ title: "Galeria privada 🌻", text, url: location.href });
      else { await navigator.clipboard.writeText(text + " " + location.href); snackbar("Link copiado 🌻"); }
    } catch (e) {}
  });

  // Gestos lightbox: deslizar troca, p/ baixo fecha, toque duplo curte (v75) e amplia
  let startX = 0, startY = 0, lastTap = 0, lbMulti = false;
  const lb = $("lightbox");
  lb.addEventListener("touchstart", (e) => {
    if (e.touches.length > 1) { lbMulti = true; return; }
    /* v70: arrastar a barra do vídeo não troca de foto nem fecha */
    if (e.target && e.target.closest && e.target.closest("#lbVideo")) { lbMulti = true; return; }
    lbMulti = false;
    startX = e.changedTouches[0].clientX; startY = e.changedTouches[0].clientY;
  }, { passive: true });
  lb.addEventListener("touchend", (e) => {
    // pinça (2 dedos) não é swipe; com a foto ampliada o gesto é só para olhar
    if (lbMulti) { if (!e.touches.length) lbMulti = false; return; }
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
  $("lbImg").addEventListener("click", (e) => {
    const now = Date.now();
    if (now - lastTap < 450) {
      const atual = currentPhoto();
      doubleTapLike(atual && atual.carouselId ? groupOf(atual)[0] : atual, $("lbBurst"));
      const img = $("lbImg");
      // v57: amplia em volta do ponto tocado (antes sempre no centro)
      if (!img.classList.contains("zoomed")) {
        const r = img.getBoundingClientRect();
        if (r.width && r.height && e.clientX) {
          const ox = Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100));
          const oy = Math.max(0, Math.min(100, ((e.clientY - r.top) / r.height) * 100));
          img.style.transformOrigin = ox.toFixed(1) + "% " + oy.toFixed(1) + "%";
        }
      }
      img.classList.toggle("zoomed");
      lastTap = 0;
    } else lastTap = now;
  });

  /* v76: pinça amplia de verdade e arrastar move a foto ampliada. */
  let pinchD = 0, pinchScale = 1, panX = 0, panY = 0, panStart = null;
  const lbImgEl = $("lbImg");
  const applyZoom = () => {
    lbImgEl.style.transform = pinchScale > 1.01
      ? "translate(" + panX + "px," + panY + "px) scale(" + pinchScale.toFixed(2) + ")" : "";
    lbImgEl.classList.toggle("zoomed", pinchScale > 1.01);
  };
  lb.addEventListener("touchmove", (e) => {
    if (e.touches.length === 2) {
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY);
      if (!pinchD) pinchD = d;
      pinchScale = Math.max(1, Math.min(4, pinchScale * (d / pinchD)));
      pinchD = d; applyZoom();
      if (e.cancelable) e.preventDefault();
    } else if (e.touches.length === 1 && pinchScale > 1.01) {
      const t = e.touches[0];
      if (!panStart) panStart = { x: t.clientX - panX, y: t.clientY - panY };
      panX = t.clientX - panStart.x; panY = t.clientY - panStart.y;
      applyZoom();
      if (e.cancelable) e.preventDefault();
    }
  }, { passive: false });
  lb.addEventListener("touchend", () => {
    pinchD = 0; panStart = null;
    if (pinchScale <= 1.01) { pinchScale = 1; panX = 0; panY = 0; applyZoom(); }
  }, { passive: true });
  window.__lbResetZoom = () => { pinchScale = 1; panX = 0; panY = 0; pinchD = 0; applyZoom(); };

  // Story: toque navega, deslizar p/ baixo fecha, segurar pausa
  $("storyClose").addEventListener("click", () => closeStory());
  // v57: segurar pausa (como prometido no comentário); o toque que solta não avança
  let storyHoldTimer = null, storyHeld = false, storySwallowClick = false;
  $("storyNextZone").addEventListener("click", () => { if (storySwallowClick) { storySwallowClick = false; return; } nextStory(); });
  $("storyPrevZone").addEventListener("click", () => { if (storySwallowClick) { storySwallowClick = false; return; } prevStory(); });
  $("storyDelete").addEventListener("click", async () => {
    const s = storyList[storyIndex]; if (!s) return;
    if (!confirm("Apagar este story agora para vocês dois? Não dá para desfazer.")) return;
    closeStory();
    await deleteItem(s, "", true);
  });
  let storyStartY = 0, storyStartX = 0;
  const sv = $("storyViewer");
  const storyRelease = () => {
    clearTimeout(storyHoldTimer); storyHoldTimer = null;
    if (storyHeld) {
      storyHeld = false; resumeStory();
      storySwallowClick = true; setTimeout(() => { storySwallowClick = false; }, 450);
      return true;
    }
    return false;
  };
  sv.addEventListener("touchstart", (e) => {
    storyStartY = e.changedTouches[0].clientY; storyStartX = e.changedTouches[0].clientX;
    if (e.target.closest && e.target.closest("#storyClose, #storyDelete")) return;
    clearTimeout(storyHoldTimer);
    storyHoldTimer = setTimeout(() => { storyHeld = true; pauseStory(); }, 230);
  }, { passive: true });
  sv.addEventListener("touchmove", (e) => {
    const t = e.changedTouches[0];
    if (!storyHeld && (Math.abs(t.clientY - storyStartY) > 12 || Math.abs(t.clientX - storyStartX) > 12)) {
      clearTimeout(storyHoldTimer); storyHoldTimer = null;
    }
  }, { passive: true });
  sv.addEventListener("touchend", (e) => {
    const dy = e.changedTouches[0].clientY - storyStartY;
    const dx = e.changedTouches[0].clientX - storyStartX;
    const wasHeld = storyRelease();
    // limiar de direção: só fecha se o gesto for de fato para baixo
    if (dy > 90 && Math.abs(dy) > Math.abs(dx) * 1.2) { closeStory(); return; }
    if (!wasHeld && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      storySwallowClick = true; setTimeout(() => { storySwallowClick = false; }, 450);
      if (dx < 0) nextStory(); else prevStory();
    }
  }, { passive: true });
  sv.addEventListener("touchcancel", storyRelease, { passive: true });
  sv.addEventListener("contextmenu", (e) => e.preventDefault());
  /* v75: dois toques no CENTRO do story curte com coração; as zonas
     laterais seguem avançando/voltando e segurar segue pausando. */
  let storyLastTap = 0;
  sv.addEventListener("click", (e) => {
    if (storySwallowClick) return;
    if (e.target.closest && e.target.closest("#storyClose, #storyDelete, .story-zone")) return;
    const r = sv.getBoundingClientRect();
    const x = (e.clientX - r.left) / Math.max(1, r.width);
    if (x < 0.34 || x > 0.66) return;
    const now = Date.now();
    if (now - storyLastTap < 450) {
      storyLastTap = 0;
      doubleTapLike(storyList[storyIndex], $("storyBurst"));
    } else storyLastTap = now;
  });
  document.addEventListener("visibilitychange", () => {
    if ($("storyViewer").hidden) return;
    if (document.hidden) pauseStory(); else if (!storyHeld) resumeStory();
  });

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
    // Câmera retrô aberta por cima: o "voltar" fecha só a câmera (e o voltar
    // que a própria câmera faz ao fechar é ignorado aqui).
    if (window.GaleriaCamera && typeof window.GaleriaCamera.handlePop === "function" &&
      window.GaleriaCamera.handlePop()) return;
    // v57: o history.back() feito pelo botão ✕ do lightbox/story já fechou o painel; não fecha outro por engano
    if (overlayPopSkip > 0) { overlayPopSkip--; return; }
    if (backupAberta()) closeBackupSheet(true); // v72: fica por cima do perfil
    else if (!$("mapSheet").hidden) closeMapSheet(true);
    else if (!$("postMenuSheet").hidden) closePostMenu(true);
    else if (!$("cfgPanel").hidden) closeCfg(true);
    else if (!$("notifPanel").hidden) closeNotif(true);
    else if (!$("cropSheet").hidden) closeCrop(true);
    else if (!$("chatPanel").hidden) closeChat(true);
    else if (!$("storyViewer").hidden) { if (!(history.state && history.state.story)) closeStory(true); }
    else if (!$("lightbox").hidden) { if (!(history.state && history.state.lightbox)) closeLightbox(true); }
    else if (!$("postView").hidden) { if (!(history.state && history.state.postView)) closePostView(true); }
    else if (!$("profileSheet").hidden) closeProfile(true);
    else if (!$("publishSheet").hidden) closeSheet(true);
  });
  document.addEventListener("keydown", (e) => {
    if (backupAberta()) { // v72: Esc fecha a folha de senha (se não estiver cifrando)
      if (e.key === "Escape" && !(backupEstado && backupEstado.ocupado)) closeBackupSheet();
    } else if (!$("lightbox").hidden) {
      if (e.key === "ArrowRight") $("lbNext").click();
      if (e.key === "ArrowLeft") $("lbPrev").click();
      if (e.key === "Escape") closeLightbox();
    } else if (!$("postView").hidden && e.key === "Escape") {
      closePostView();
    } else if (!$("storyViewer").hidden) {
      if (e.key === "ArrowRight") nextStory();
      if (e.key === "ArrowLeft") prevStory();
      if (e.key === "Escape") closeStory();
    }
  });
}
function setView(v) {
  const apply = () => {
    pausarVideos(); // v70: trocar de aba pausa o vídeo
    view = v; openReactionFor = null;
    $("tabHome").classList.toggle("active", v === "home");
    $("tabSearch").classList.toggle("active", v === "search");
    $("tabProfile").classList.toggle("active", v === "profile");
    [["tabHome","home"],["tabSearch","search"],["tabProfile","profile"]].forEach(([id,vv]) => {
      const el = $(id); if (el) { if (v === vv) el.setAttribute("aria-current","page"); else el.removeAttribute("aria-current"); }
    });
    renderNow(); // síncrono: a View Transition fotografa o DOM novo
  };
  vibrate(8);
  if (view === v) { apply(); return; }
  transicao(apply, "view-" + v);
}


/* v60: fileira de reações fecha ao tocar fora. Fecha no clique (não no pointerdown)
   e redesenha depois do clique: trocar o DOM antes perderia o alvo do toque
   (curtir, por exemplo). Sem preventDefault: o toque segue o curso normal. */
document.addEventListener("click", (e) => {
  if (openReactionFor === null) return;
  const t = e.target;
  if (t && t.closest && t.closest(".reaction-picker, .react-btn")) return;
  openReactionFor = null;
  setTimeout(renderNow, 0);
}, true);
/* v60: Esc fecha a fileira e devolve o foco ao botão Reagir daquele comentário */
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || openReactionFor === null) return;
  const id = openReactionFor; openReactionFor = null;
  renderNow(); focusAfterRender("react|" + id);
});
/* v72 (nova tela de login): uma ação principal visível, resto sob demanda.
   - Plano B (e-mail) recolhido; abre pelo “Continuar com e-mail”, sozinho
     quando a URL veio do link do e-mail (mode=signIn/oobCode) e no
     navegador de app (WhatsApp/Instagram), onde o Google não funciona.
   - “Precisa de ajuda?” (details) guarda Sair/Atualizar.
   - Mensagem do #gateMsg nunca aponta para botão escondido: se cita
     “Atualizar o app” abre a ajuda; se cita o Plano B abre o Plano B;
     se cita “Usar outra conta” ele vira botão contornado em destaque.
   Tudo aqui é extra com guarda: os handlers de login (popup síncrono)
   continuam no bind, intocados. */
function gateLinkNaUrl() {
  try {
    const q = new URLSearchParams(location.search);
    return q.get("mode") === "signIn" || q.has("oobCode");
  } catch { return false; }
}

/* v80 (20 agentes — ENG. REVERSA/FRONTEND/DESIGNER): 5 visuais da
   entrada dos vídeos de referência, recriados com código próprio na
   identidade do casal + efeito líquido na troca. A escolha fica só
   neste aparelho (localStorage), nada muda no acesso: Google real,
   Entrar v78, outra conta e Plano B seguem os mesmos handlers. */
const GATE_ESTILOS = ["cheia", "minimal", "glass"]; /* v98: 6 visuais -> 3 (ordem Vitor); salvo removido migra p/ cheia em gateEstiloSalvo */
const GATE_ESTILO_NOMES = {
  cheia: "Tela cheia",
  minimal: "Tela limpa", glass: "Vidro do Jardim",
};
let gateLiquidOcupado = false;
let gateLiquidFila = null;
function gateEstiloSalvo() {
  try {
    /* v96: a entrada nova (arte tela cheia, botões embaixo) vira o
       padrão uma única vez; depois a escolha da pessoa manda. */
    if (localStorage.getItem("galeria-gate-v96") !== "1") {
      localStorage.setItem("galeria-gate-v96", "1");
      return "cheia";
    }
    const v = localStorage.getItem("galeria-gate-estilo");
    return GATE_ESTILOS.includes(v) ? v : "cheia";
  } catch (e) { return "cheia"; }
}
function aplicarGateEstilo(estilo, anunciar) {
  const gate = $("authGate");
  if (!gate || !GATE_ESTILOS.includes(estilo)) return;
  gate.dataset.gateStyle = estilo;
  gate.querySelectorAll("[data-gate-style-option]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.gateStyleOption === estilo));
  });
  try { localStorage.setItem("galeria-gate-estilo", estilo); } catch (e) {}
  if (anunciar) {
    const st = $("gateStyleStatus");
    if (st) st.textContent = "Visual " + GATE_ESTILO_NOMES[estilo] + " escolhido. Fica salvo neste aparelho.";
  }
}
/* Líquido: painel dourado/azul escorre cobrindo o gate com a borda
   ondulando — offsets senoidais por fileira com fase sorteada a cada
   troca (nenhuma troca lidera com a mesma parte da borda). No meio,
   já coberto, a mutação acontece; depois o painel escorre revelando.
   Reduced-motion: troca instantânea, sem animação nenhuma. */
function gateLiquidTransicao(mutacao) {
  const gate = $("authGate");
  const painel = $("gateLiquid");
  const reduzido = window.matchMedia &&
    matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!gate || !painel || reduzido || document.hidden) {
    if (mutacao) mutacao();
    return Promise.resolve(false);
  }
  if (gateLiquidOcupado) { gateLiquidFila = mutacao; return Promise.resolve(false); }
  gateLiquidOcupado = true;
  const fase = Math.random() * Math.PI * 2;
  painel.dataset.liquidPhase = fase.toFixed(4);
  gate.dataset.liquid = "1";
  const fileiras = 14;
  const offsets = [];
  let min = Infinity, max = -Infinity;
  for (let i = 0; i <= fileiras; i++) {
    const bruto = Math.sin(fase + i * 0.55);
    offsets.push(bruto);
    if (bruto < min) min = bruto;
    if (bruto > max) max = bruto;
  }
  const norm = offsets.map((v) => (max === min ? 0.5 : (v - min) / (max - min)));
  const borda = (base, amplitude) => norm.map((o, i) =>
    (base + (o - 0.5) * amplitude).toFixed(2) + "% " +
    ((i / fileiras) * 100).toFixed(2) + "%");
  const poligonoCobrir = (base) =>
    "polygon(0% 0%, " + borda(base, 16).join(", ") + ", 0% 100%)";
  const poligonoRevelar = (base) =>
    "polygon(" + borda(base, 16).join(", ") + ", 100% 100%, 100% 0%)";
  const duracao = 680;
  const inicio = performance.now();
  let mutou = false;
  return new Promise((resolve) => {
    const passo = (agora) => {
      const t = Math.min(1, (agora - inicio) / duracao);
      const suave = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      if (t < 0.5) {
        painel.style.clipPath = poligonoCobrir(-14 + suave * 2 * 128);
      } else {
        if (!mutou) { mutou = true; if (mutacao) mutacao(); }
        painel.style.clipPath = poligonoRevelar(-14 + (suave - 0.5) * 2 * 128);
      }
      if (t < 1) { requestAnimationFrame(passo); return; }
      painel.style.clipPath = "polygon(0% 0%, 0% 0%, 0% 100%)";
      delete gate.dataset.liquid;
      gateLiquidOcupado = false;
      const fila = gateLiquidFila;
      gateLiquidFila = null;
      if (fila) gateLiquidTransicao(fila);
      resolve(true);
    };
    requestAnimationFrame(passo);
  });
}
function bindGateEstilos() {
  const gate = $("authGate");
  if (!gate) return;
  aplicarGateEstilo(gateEstiloSalvo(), false);
  const botoes = Array.from(gate.querySelectorAll("[data-gate-style-option]"));
  botoes.forEach((btn, idx) => {
    btn.addEventListener("click", () => {
      const estilo = btn.dataset.gateStyleOption;
      if (gate.dataset.gateStyle === estilo) return;
      gateLiquidTransicao(() => aplicarGateEstilo(estilo, true));
    });
    btn.addEventListener("keydown", (e) => {
      if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(e.key)) return;
      e.preventDefault();
      const passo = (e.key === "ArrowRight" || e.key === "ArrowDown") ? 1 : -1;
      const alvo = botoes[(idx + passo + botoes.length) % botoes.length];
      alvo.focus();
      alvo.click();
    });
  });
}
function bindGateExtras(emailInput, emailLinkBtn) {
  const gate = $("authGate");
  const planB = $("gatePlanB");
  const toggle = $("gateEmailToggle");
  const help = $("gateHelp");
  const msg = $("gateMsg");
  const banner = $("inAppBanner");
  const setPlanB = (open, focar) => {
    if (!planB || !toggle) return;
    planB.hidden = !open;
    toggle.setAttribute("aria-expanded", String(!!open));
    if (open) { try { planB.scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch (e) {} }
    if (open && focar && emailInput) emailInput.focus();
  };
  const rotuloEmail = () => {
    if (!emailLinkBtn) return;
    const v = emailInput ? String(emailInput.value || "").trim() : "";
    const t = /^https?:\/\//i.test(v) ? "Entrar com o link colado"
      : gateLinkNaUrl() ? "Concluir entrada" : "Enviar link para meu e-mail";
    if (emailLinkBtn.textContent !== t) emailLinkBtn.textContent = t;
  };
  if (toggle) toggle.addEventListener("click", () => {
    const abrir = !!planB?.hidden;
    gateLiquidTransicao(() => setPlanB(abrir, true));
  });
  /* v96: etiqueta "Último uso" — o método fica gravado só neste
     aparelho (firebase-sync grava após autenticação validada). */
  const aplicarUltimoUso = () => {
    let metodo = "";
    try { metodo = localStorage.getItem("galeria-ultimo-login") || ""; } catch (e) {}
    document.querySelectorAll("[data-ultimo-uso]").forEach((el) => {
      el.hidden = el.dataset.ultimoUso !== metodo;
    });
  };
  aplicarUltimoUso();
  window.addEventListener("storage", (e) => {
    if (!e || e.key === "galeria-ultimo-login") aplicarUltimoUso();
  });
  /* v96: rodapé privacidade/termos — texto curto e honesto, sem sair
     do gate e sem página pública nova. */
  const legal = $("gateLegal");
  const legalTitulo = $("gateLegalTitle");
  const legalTexto = $("gateLegalText");
  const legalBtns = { privacidade: $("gatePrivacyBtn"), termos: $("gateTermsBtn") };
  const LEGAL = {
    privacidade: ["Política de privacidade",
      "Esta galeria é privada, só do Vitor e da Lenara. Fotos, textos e mensagens ficam guardados na conta do casal e neste aparelho; nada é vendido nem usado para anúncio. O login usa só o e-mail autorizado de vocês, e a etiqueta \u201cÚltimo uso\u201d fica só neste aparelho."],
    termos: ["Termos de uso",
      "Uso pessoal do Vitor e da Lenara: só os dois e-mails autorizados entram. Não compartilhe o acesso nem o link de entrada por e-mail. O conteúdo publicado aqui é do casal e continua sendo de vocês."],
  };
  let legalAberto = "";
  const fecharLegal = () => {
    legalAberto = "";
    if (legal) legal.hidden = true;
    Object.values(legalBtns).forEach((b) => b && b.setAttribute("aria-expanded", "false"));
  };
  Object.entries(legalBtns).forEach(([chave, btn]) => {
    if (!btn || !legal) return;
    btn.addEventListener("click", () => {
      if (legalAberto === chave) { fecharLegal(); return; }
      legalAberto = chave;
      if (legalTitulo) legalTitulo.textContent = LEGAL[chave][0];
      if (legalTexto) legalTexto.textContent = LEGAL[chave][1];
      legal.hidden = false;
      Object.entries(legalBtns).forEach(([k, b]) =>
        b && b.setAttribute("aria-expanded", String(k === chave)));
    });
  });
  const legalClose = $("gateLegalClose");
  if (legalClose) legalClose.addEventListener("click", () => {
    const voltar = legalBtns[legalAberto];
    fecharLegal();
    if (voltar) voltar.focus();
  });
  if (emailInput) emailInput.addEventListener("input", rotuloEmail);
  const reagir = () => {
    const t = msg ? msg.textContent || "" : "";
    if (gate) gate.classList.toggle("gate-promote-switch", /Usar outra conta/.test(t));
    const swBtn = $("gateSwitchBtn");
    if (swBtn && /Usar outra conta/.test(t)) swBtn.hidden = false;
    if (help && /Atualizar o app|Sair desta conta/.test(t)) help.open = true;
    if (/Continuar com e-mail|Enviar link para meu e-mail|Concluir entrada|link colado|e-mail autorizado aqui|Digite seu e-mail|digite seu e-mail/.test(t)) setPlanB(true, false);
    rotuloEmail();
  };
  if (msg && "MutationObserver" in window)
    new MutationObserver(reagir).observe(msg, { childList: true, characterData: true, subtree: true });
  if (banner && !banner.hidden) {
    if (gate) gate.classList.add("gate-inapp");
    setPlanB(true, false);
  }
  if (gateLinkNaUrl()) setPlanB(true, false);
  reagir();
}
/* v18/v57: versão nova do service worker recarrega a página de forma
   controlada: espera o usuário terminar (publicando, câmera, chat com texto,
   digitando) e nunca entra em loop (trava com horário em sessionStorage, que
   libera de novo depois de 1 min — antes ficava travada a sessão inteira e o
   PWA aberto por dias misturava página velha com SW novo). */
function swUserBusy() {
  try {
    if (document.querySelector(".dazz-cam")) return true;
    const open = (id) => { const el = $(id); return !!(el && !el.hidden); };
    if (open("publishSheet") || open("cropSheet") || open("profileSheet") || open("mapSheet")) return true;
    if (open("backupSheet")) return true; // v72: nunca recarregar no meio do backup cifrado
    if (document.body.classList.contains("locked")) {
      /* v78: no gate aguardando Entrar/login, recarregar aqui evita
         entrar no feed e recarregar sozinho pedindo Entrar de novo.
         Só é ocupado se há e-mail digitado no Plano B. */
      const em = $("gateEmailInput");
      return !!(em && em.value && !$("gatePlanB").hidden);
    }
    const a = document.activeElement;
    if (a && (a.tagName === "TEXTAREA" || (a.tagName === "INPUT" && /^(text|search|email|url|tel|)$/i.test(a.type || ""))) && a.value) return true;
    if (open("chatPanel")) { const t = document.querySelector("#chatPanel textarea, #chatPanel input[type=text]"); if (t && t.value) return true; }
  } catch (e) {}
  return false;
}
function registerServiceWorker(path) {
  if (!("serviceWorker" in navigator)) return;
  let hadController = !!navigator.serviceWorker.controller;
  let waitTimer = null;
  const reloadNow = () => {
    try {
      const last = Number(sessionStorage.getItem("galeria-sw-reloaded-at") || 0);
      if (Date.now() - last < 60000) return; // proteção contra loop
      sessionStorage.setItem("galeria-sw-reloaded-at", String(Date.now()));
    } catch (e) {}
    location.reload();
  };
  const tryReload = () => {
    if (document.hidden || !swUserBusy()) { clearInterval(waitTimer); waitTimer = null; reloadNow(); }
  };
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) { hadController = true; return; } // primeira instalação: sem recarga
    if (waitTimer) return;
    if (!swUserBusy()) { reloadNow(); return; }
    try { snackbar("Nova versão do app pronta 🌻 Atualiza assim que você terminar.", 5000); } catch (e) {}
    waitTimer = setInterval(tryReload, 3000);
    document.addEventListener("visibilitychange", tryReload);
  });
  navigator.serviceWorker.register(path, { updateViaCache: "none" })
    .then((reg) => {
      if (reg.update) reg.update().catch(() => {});
      /* PWA do iPhone/Android fica dias aberto: procura versão nova ao
         voltar para o app (no máximo a cada 30 min). */
      let lastCheck = Date.now();
      document.addEventListener("visibilitychange", () => {
        if (document.hidden || Date.now() - lastCheck < 1800000) return;
        lastCheck = Date.now();
        if (navigator.onLine !== false && reg.update) reg.update().catch(() => {});
      });
    })
    .catch(() => {});
}
/* Botão “Atualizar o app” (gate, em “Precisa de ajuda?”): limpa cache do service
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
      await Promise.all(keys.filter((k) => k.startsWith("galeria-lenara-")).map((k) => caches.delete(k)));
    }
  } catch (e) {}
  try {
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      /* v71: escopo dinâmico. GitHub Pages (origem compartilhada com outros
         projetos) = só /galeria-lenara/; Vercel (origem própria) = "/". */
      const swBase = location.pathname.startsWith("/galeria-lenara/") ? "/galeria-lenara/" : "/";
      const swScope = location.origin + swBase;
      await Promise.all(regs.filter((r) => r.scope === swScope).map((r) => r.unregister()));
    }
  } catch (e) {}
  try { sessionStorage.setItem("galeria-sw-reloaded-at", String(Date.now())); } catch (e) {}
  location.reload();
}


/* Pull-to-refresh: puxar para baixo no topo atualiza (SW + dados/sync) */
function setupPullRefresh() {
  const box = $("pullRefresh"), flower = $("pullFlower"), text = $("pullText");
  if (!box) return;
  let startY = null, pulling = false, dist = 0, refreshing = false;
  const THRESHOLD = 78;
  let lastReady = null;
  const reset = () => { pulling = false; dist = 0; lastReady = null; box.style.transform = ""; flower.style.transform = ""; box.classList.remove("ready", "pulling"); };
  document.addEventListener("touchstart", (e) => {
    if (refreshing || !authorized || !gateEntered || window.scrollY > 2) { startY = null; return; }
    if (!$("chatPanel").hidden || !$("lightbox").hidden || !$("storyViewer").hidden ||
        !$("publishSheet").hidden || !$("profileSheet").hidden ||
        !$("notifPanel").hidden || !$("cropSheet").hidden) { startY = null; return; }
    startY = e.changedTouches[0].clientY; pulling = false; dist = 0;
  }, { passive: true });
  /* v57: touchmove PASSIVO. Um listener não-passivo no document fazia toda
     rolagem esperar a thread principal (jank no Android). O overscroll do
     navegador já está desligado no CSS (html/body overscroll-behavior-y:none),
     então não precisamos de preventDefault. */
  document.addEventListener("touchmove", (e) => {
    if (startY === null || refreshing) return;
    dist = e.changedTouches[0].clientY - startY;
    if (dist > 12 && window.scrollY <= 2) {
      if (!pulling) { pulling = true; box.classList.add("pulling"); }
      const shown = Math.min(96, dist * 0.55);
      box.style.transform = "translate(-50%," + shown + "px)";
      flower.style.transform = "rotate(" + (dist * 2.2) + "deg) scale(" + Math.min(1.25, 0.8 + dist / 220) + ")";
      const ready = dist >= THRESHOLD;
      if (ready !== lastReady) {
        lastReady = ready;
        box.classList.toggle("ready", ready);
        text.textContent = ready ? "Solte para atualizar 🌻" : "Puxe para atualizar";
      }
    } else if (dist < -8 || (pulling && window.scrollY > 2)) { startY = null; reset(); }
  }, { passive: true });
  document.addEventListener("touchcancel", () => {
    if (startY === null || refreshing) return;
    startY = null; reset();
  }, { passive: true });
  document.addEventListener("touchend", async () => {
    if (startY === null) return;
    const should = pulling && dist >= THRESHOLD;
    startY = null;
    if (!should) { reset(); return; }
    refreshing = true;
    box.classList.remove("pulling");
    box.classList.add("refreshing");
    box.style.transform = "translate(-50%,72px)";
    text.textContent = "Atualizando…";
    vibrate(20);
    try {
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && reg.update && navigator.onLine !== false) reg.update().catch(() => {});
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
  try { items = await idbAll(); } catch (e) { items = []; } itemsCarregados = true;
  // migração sem perder nada: limpa marcas da era com servidor
  for (const i of items) {
    if (!i.type) i.type = /^poesia-/.test(i.id || "") ? "text"
      : /^like-/.test(i.id || "") ? "like"
      : /^reaction-/.test(i.id || "") ? "reaction"
      : /^profile-/.test(i.id || "") ? "profile" : "photo";
    if (i.remoteUrl && !i.dataUrl && !i.thumb) i.srcUrl = i.remoteUrl;
    let dirty = false;
    /* v109: limpa resíduo da quarentena v107 e rearma a fila — o
       reparo silencioso do flush destrava na primeira rodada. */
    if (i.syncQuarantine || i.syncState === "quarantine") {
      delete i.syncQuarantine;
      if (i.syncState === "quarantine") i.syncState = "";
      i.syncLastErrorCode = ""; i.syncAttempts = 0; i.syncNextRetryAt = 0;
      delete i.syncBlockedVer; dirty = true;
    }
    for (const k of ["pending", "localOnly", "authorName"]) {
      if (k in i) { delete i[k]; dirty = true; }
    }
    if (i.pendingSync) { // v61: destrava áudio antigo recusado pelo ;codecs=
      const m = cleanMime(i.mime);
      if (i.mime && m !== i.mime) { i.mime = m; dirty = true; }
      const d = cleanDataUrlMime(i.dataUrl);
      if (i.dataUrl && d !== i.dataUrl) { i.dataUrl = d; dirty = true; }
    }
    if (dirty) await idbPut(i);
  }
  purgeExpiredStories();
  render(); renderChat();
  /* v67: dentro de frame (outra página embutindo a galeria) não inicia
     login/sync — o gate segue travado e o inline do <head> troca o body
     pela mensagem anti-frame. */
  /* v68: auto-cura da mistura de cache (config nova só com hashes +
     firebase-sync.js antigo, sem coupleRole). Uma vez por versão, com
     internet: apaga só os caches do service worker, rebusca os scripts
     ignorando o cache HTTP e recarrega. IndexedDB (fotos/textos) e a
     sessão de login NÃO são tocados. */
  if (await autoCuraCacheMisto()) return;
  if (window.GaleriaSync && !window.__galeriaFramed) GaleriaSync.init({
    getItems: () => items,
    saveItem: (item) => idbPut(item),
    applyRemote, applyRemoteBatch, onStatus: syncStatus, onAuth,
  });
  setInterval(purgeExpiredStories, 60000);
  /* v100: tick do temporizador — "agora/há X min" não congela com o
     app aberto (antes só atualizava quando algo disparava render).
     30s, só visível e dentro do gate; patch por assinatura troca só
     cabeçalho/ações e preserva rascunho/teclado do comentário.
     v111: o tick e a RETOMADA do PWA (pageshow + visibilitychange
     visivel — antes o rotulo voltava congelado ate o proximo tick)
     tambem atualizam as superficies abertas fora do feed: chat
     (separador da meia-noite; rascunho mora fora da lista e a chave
     so muda com o dia/mensagem), notificacoes (foco preservado),
     atividade expandida e o relogio do story aberto. */
  const atualizarTemposAbertos = () => {
    if (document.hidden || !gateEntered) return;
    render();
    if (!$("chatPanel").hidden) renderChat();
    if (!$("notifPanel").hidden) {
      const linhas = [...$("notifList").querySelectorAll(".notif-row")];
      const foco = linhas.indexOf(document.activeElement);
      renderNotif();
      if (foco >= 0) {
        const nova = $("notifList").querySelectorAll(".notif-row")[foco];
        if (nova) nova.focus({ preventScroll: true });
      }
    }
    const atividade = $("cfgActivity");
    if (atividade && !atividade.hidden) renderActivity();
    atualizarStoryTime();
  };
  setInterval(atualizarTemposAbertos, 30000);
  document.addEventListener("visibilitychange", atualizarTemposAbertos);
  window.addEventListener("pageshow", atualizarTemposAbertos);
  registerServiceWorker("../sw.js");
  /* sem perfil/login autorizado, a tela de entrada obrigatória fica */
})();

/* v25: Ilha Dinâmica simulada + som ambiente + Início atualiza */
let islandTimer=null;
function island(icon,text,ms){ /* v110: sem Ilha Dinâmica fake */ }
const _syncStatus=syncStatus;
syncStatus=function(text,seal){ _syncStatus(text,seal);
  if(!gateEntered) return; /* v78: ilha dinâmica não aparece atrás do gate */
  if(/sincronizado/i.test(text||"")) island("☁️","Sincronizado entre vocês");
  else if(/enviando|publicando/i.test(text||"")) island("⬆️",text);
};
const _snackbar=snackbar;
snackbar=function(msg,ms){ _snackbar(msg,ms); /* v97: toast é o aviso único; ilha não duplica a mesma mensagem */ };
/* v110: sem som ambiente (ordem Vitor 30/12). */
function ambToggle(){}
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
  const burst = likeBurstEl();
  const slides = p._slides;
  slides.forEach((sl, slideIndex) => {
    const d = document.createElement("div"); d.className = "carousel-slide";
    if (sl.mediaType === "video") {
      /* v70: vídeo como item do carrossel (capa + ▶ + duração, toca no lugar) */
      d.classList.add("carousel-slide-video");
      const box = videoBox(sl, p); // v75: dois toques curte o carrossel (p), não só o slide
      if (slideIndex === 0) feedAspect(wrap, box.querySelector(".video-poster"));
      d.appendChild(box); track.appendChild(d);
      return;
    }
    const img = document.createElement("img"); img.loading = "lazy"; img.decoding = "async";
    img.width = 1080; img.height = 1350; // reserva 4:5; 1ª foto define --ar do carrossel (v58)
    if (slideIndex === 0) feedAspect(wrap, img);
    img.src = mediaSrc(sl); img.alt = sl.caption || "Foto de Vitor e Lenara";
    bindDoubleTap(img, "carrossel-" + sl.id,
      () => openLightbox(sl.id),
      () => doubleTapLike(p, burst));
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
      track._idx = i;
      if (i === carLast) return; carLast = i;
      memApply(wrap); // v67: janela de memória acompanha o slide (±1)
      wrap.querySelectorAll(".video-box video").forEach((v) => { if (!v.paused) v.pause(); }); // v70: trocou de slide, pausa
      count.textContent = (i + 1) + "/" + slides.length;
      dotEls.forEach((d, j) => d.classList.toggle("on", j === i));
    });
  }, { passive: true });
  wrap.append(track, count, dots, burst);
  track._idx = 0;
  memWatchCarousel(wrap, track); // v67
  wrap.setAttribute("aria-roledescription", "carrossel");
  wrap.setAttribute("aria-label", slides.length + (slides.some((s) => s.mediaType === "video") ? " fotos e vídeos" : " fotos"));
  carouselResizeHook();
  return wrap;
}
/* v57: ao girar/redimensionar, cada carrossel volta para o slide em que estava (scrollLeft em px ficava no meio) */
var carouselResizeBound; // var sem valor inicial: carouselEl pode rodar antes desta linha
function carouselResizeHook() {
  if (carouselResizeBound) return; carouselResizeBound = true;
  let t = null;
  const fix = () => {
    clearTimeout(t);
    t = setTimeout(() => {
      document.querySelectorAll(".carousel-track").forEach((tr) => {
        const w = tr.clientWidth; if (!w) return;
        const want = (tr._idx || 0) * w;
        if (Math.abs(tr.scrollLeft - want) > 2) tr.scrollLeft = want;
      });
    }, 120);
  };
  window.addEventListener("resize", fix, { passive: true });
  window.addEventListener("orientationchange", fix, { passive: true });
}
/* ---- Perfil IG: bio, destaques, botões ---- */
function profileItem(author) { return items.find((i) => i.id === "profile-" + author && !i.deleted); }
function renderIgProfile(who, mine) {
  const own = who === profile.role;
  const it = profileItem(who);
  const bio = $("igBio");
  if (bio) bio.textContent = fixMojibake(it && it.bio) || (who === "Lenara" ? "girassóis para o Vitor 🌻" : "girassóis para a Lenara 🌻");
  const edit = $("igEditBtn"); if (edit) edit.hidden = !own;
  const archTab = $("ptabArchived"); if (archTab) archTab.hidden = !own;
  const spotBtn = $("igSpotifyBtn");
  if (spotBtn) {
    const titulo = it && it.spotifyTitle;
    spotBtn.textContent = "🎧";
    spotBtn.setAttribute("aria-label", titulo ? "Nossa música no Spotify: " + titulo : "Nossa música no Spotify");
    spotBtn.title = titulo ? "Nossa música: " + titulo : "Nossa música no Spotify";
  }
  const musicName = $("igMusicName");
  if (musicName) {
    try { const tr = AMBIENT_TRACKS[ambIdx || 0];
      if (tr) musicName.textContent = tr.t + " · " + tr.a; } catch (e) {}
  }
  const box = $("igHighlights"); if (!box) return;
  box.innerHTML = "";
  const addHl = (label, imgSrc, icon, fn, video) => {
    const b = document.createElement("button"); b.type = "button"; b.className = "ig-hl";
    const ring = document.createElement("span"); ring.className = "ig-hl-ring";
    if (imgSrc) { const im = document.createElement("img"); im.src = imgSrc; im.alt = ""; ring.appendChild(im); }
    else { const sp = document.createElement("span"); sp.textContent = icon; ring.appendChild(sp); }
    if (video) { // v70: selo ▶ no destaque de vídeo
      const pl = document.createElement("span"); pl.className = "thumb-play"; pl.textContent = "▶"; pl.setAttribute("aria-hidden", "true");
      ring.appendChild(pl); b.setAttribute("aria-label", label + " (vídeo)");
    }
    const sm = document.createElement("small"); sm.textContent = label;
    b.append(ring, sm); b.addEventListener("click", fn); box.appendChild(b);
  };
  const stories = activeStories().filter((s) => s.author === who);
  const favsHl = groupCarousel(mine.filter((i) => isFav(i, who) && i.type !== "text")).slice(0, 5);
  box.hidden = !stories.length && !favsHl.length;
  if (box.hidden) return;
  if (stories.length) addHl("hoje", mediaThumbSrc(stories[stories.length - 1]), "⭕",
    () => openStory(0, stories), stories[stories.length - 1].mediaType === "video");
  favsHl.forEach((p) =>
    addHl(p.caption || fmtDate(p.date) || "favorita", mediaThumbSrc(p), "⭐", () => openLightbox(p.id), p.mediaType === "video"));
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
  /* v57: estado capturado ANTES de alternar — em post único, p é o
     próprio item e a mensagem saía invertida ("Removido" ao salvar) */
  const wasFav = isFav(p), wasArch = !!p.archived, wasPin = !!p.pinned;
  row("🔖", wasFav ? "Remover dos salvos" : "Salvar", async () => {
    await toggleFav(p);
    snackbar(wasFav ? "Removido dos seus salvos" : "Salvo para você 🔖");
  });
  row("↗", "Copiar link privado", async () => {
    const text = "Link privado da nossa galeria 🌻 Só os dois e-mails autorizados entram; quem receber não consegue abrir.";
    try {
      if (navigator.share) await navigator.share({ title: "Galeria privada 🌻", text, url: location.href });
      else { await navigator.clipboard.writeText(text + " " + location.href); snackbar("Link copiado 🌻"); }
    } catch (e) {}
  });
  if (own) {
    row("🗄️", wasArch ? "Desarquivar" : "Arquivar", async () => {
      await toggleGroupFlag(p, "archived", !wasArch);
      snackbar(wasArch ? "De volta ao feed 🌻" : "Arquivado 🗄️ (Configurações → Arquivados)");
    });
    row("🙈", p.hideLikes ? "Reexibir número de curtidas" : "Ocultar número de curtidas", async () => {
      await toggleGroupFlag(p, "hideLikes", !p.hideLikes);
    });
    row("💬", p.commentsOff ? "Ativar comentários" : "Desativar comentários", async () => {
      await toggleGroupFlag(p, "commentsOff", !p.commentsOff);
    });
    row("✏️", "Editar legenda", async () => {
      const novo = prompt("Nova legenda (máx. " + CAPTION_MAX + " caracteres):", p.caption || "");
      if (novo === null || !captionOk(novo.trim())) return;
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
    row("📌", wasPin ? "Desafixar do topo" : "Fixar no topo", async () => {
      if (!wasPin && groupCarousel(items.filter((i) => i.author === profile.role && i.pinned && !i.deleted && !i.archived)).length >= 3) {
        snackbar("Máximo de 3 fixados 📌 Desafixe um antes."); return;
      }
      await toggleGroupFlag(p, "pinned", !wasPin, { pinnedAt: !wasPin ? Date.now() : 0 });
      snackbar(wasPin ? "Desafixado" : "Fixado no topo 📌");
    });
    row("🗑️", "Excluir", async () => {
      if (!confirm("Excluir esta publicação" + (groupOf(p).length > 1 ? " e suas " + groupOf(p).length + " fotos/vídeos" : "") + " para vocês dois? Não dá para desfazer.")) return;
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
  if (!fromPop && history.state && history.state.postMenu) { overlayPopSkip++; history.back(); }
}
/* ---- Configurações e atividade ---- */
function openCfg() {
  const prefs = galeriaPrefs();
  $("prefBell").checked = prefs.bell; $("prefEmail").checked = prefs.email;
  if ($("prefBackupEmail")) $("prefBackupEmail").checked = prefs.backupEmail !== false;
  applyDarkMode(prefs.dark);
  const it = profileItem(profile.role);
  $("cfgBioInput").value = (it && it.bio) || "";
  if ($("cfgSearch")) $("cfgSearch").value = "";
  if ($("cfgPoesiasFile")) $("cfgPoesiasFile").value = "";
  if ($("cfgPoesiasStatus")) $("cfgPoesiasStatus").textContent = "";
  const impDetails = $("cfgImportPoesiasDetails");
  if (impDetails) { impDetails.hidden = profile.role !== "Vitor"; impDetails.open = false; }
  $("cfgPanel").hidden = false;
  history.pushState({ cfg: true }, "");
}
function closeCfg(fromPop) {
  $("cfgPanel").hidden = true;
  if (!fromPop && history.state && history.state.cfg) { overlayPopSkip++; history.back(); }
}
function renderActivity() {
  const box = $("cfgActivity"); box.innerHTML = "";
  const mine = items.filter((i) => !i.deleted && !poesiaFutura(i) && i.author === profile.role &&
    ["photo", "text", "story", "like", "comment", "chat"].includes(i.type))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 30);
  if (!mine.length) { box.textContent = "Nenhuma atividade ainda 🌻"; return; }
  const labels = { photo: "📷 publicou foto", text: "✍️ publicou texto", story: "⭕ postou story",
    like: "🌻 curtiu", comment: "💬 comentou", chat: "💬 mandou mensagem" };
  mine.forEach((i) => {
    const row = document.createElement("div"); row.className = "cfg-act";
    const t = document.createElement("span"); t.textContent = labels[i.type] || i.type;
    const when = document.createElement("small"); when.className = "exact-time";
    when.textContent = i.type === "like"
      ? relExato(acaoTs(i), i.date) : relExato(i.createdAt, i.date);
    row.append(t, when); box.appendChild(row);
  });
}
/* v76: sair e apagar deste aparelho — limpa IndexedDB local, caches do
   app, preferências e inscrição push; não apaga nada da nuvem. */
async function sairEApagarAparelho() {
  try { if (window.GaleriaSync && GaleriaSync.unsubscribePush) await GaleriaSync.unsubscribePush(); } catch (e) {}
  try { if (comSync("logout")) await sairDaConta(); } catch (e) {}
  try {
    const db = await openDB(); db.close(); dbPromise = null;
    await new Promise((res) => { const r = indexedDB.deleteDatabase(DB_NAME);
      r.onsuccess = r.onerror = r.onblocked = () => res(); });
  } catch (e) {}
  try { Object.keys(localStorage).filter((k) => k.startsWith("galeria")).forEach((k) => localStorage.removeItem(k)); } catch (e) {}
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith("galeria-lenara-")).map((k) => caches.delete(k)));
    }
  } catch (e) {}
  items = []; authorized = false; gateEntered = false; gateAuthEmail = ""; gateEnteredEmail = ""; profile.role = null;
  document.body.classList.add("locked");
  location.reload();
}

/* v85: importação única das 365 poesias por arquivo, só Vitor logado.
   Payload nunca vai no deploy: o Vitor escolhe o JSON no aparelho.
   Create-only idempotente: existente é pulada, nada é apagado. */
async function importarPoesiasArquivo() {
  const status = $("cfgPoesiasStatus");
  const btn = $("cfgPoesiasImportBtn");
  const input = $("cfgPoesiasFile");
  const dizer = (t) => { if (status) status.textContent = t; };
  const sessao = window.firebase && window.firebase.auth && window.firebase.auth().currentUser;
  const papelSessao = sessao && window.GaleriaSync && GaleriaSync.coupleRole
    ? GaleriaSync.coupleRole(sessao.email || "") : "";
  if (profile.role !== "Vitor" || papelSessao !== "Vitor" || !sessao.emailVerified) {
    dizer("Só o Vitor pode importar as poesias."); return;
  }
  if (!navigator.onLine) { dizer("Sem internet: conecte e tente de novo. Nada foi importado."); return; }
  const file = input && input.files && input.files[0];
  if (!file) { dizer("Escolha primeiro o arquivo poesias-payload.json 🌻"); return; }
  if (file.size > 5 * 1024 * 1024) { dizer("Arquivo grande demais para ser o das poesias."); return; }

  btn.disabled = true;
  try {
    dizer("Lendo o arquivo…");
    const payload = JSON.parse(await file.text());
    if (!Array.isArray(payload) || payload.length !== 365) {
      dizer("Arquivo inválido: esperava 365 poesias, achei " + (Array.isArray(payload) ? payload.length : 0) + ".");
      return;
    }
    const vistos = new Set();
    const limpos = [];
    for (const p of payload) {
      const m = p && typeof p.id === "string" && p.id.match(/^poesia-(\d{4}-\d{2}-\d{2})$/);
      if (!m || p.type !== "text" || p.date !== m[1] || vistos.has(p.id) ||
          typeof p.text !== "string" || !p.text || p.text.length > 5000 ||
          p.author !== "Vitor" ||
          !Number.isFinite(p.createdAt) || !Number.isFinite(p.updatedAt)) {
        dizer("Arquivo inválido: uma poesia está fora do formato esperado. Nada foi importado.");
        return;
      }
      vistos.add(p.id);
      limpos.push({ id: p.id, type: "text", author: "Vitor", caption: "Para Lenara 🌻",
        date: p.date, text: p.text, createdAt: 1797609600000, updatedAt: 1797609600000 });
    }
    limpos.sort((a, b) => a.date.localeCompare(b.date));
    const inicio = Date.UTC(2026, 11, 19);
    for (let i = 0; i < limpos.length; i++) {
      const esperado = new Date(inicio + i * 86400000).toISOString().slice(0, 10);
      if (limpos[i].date !== esperado) {
        dizer("Arquivo inválido: as datas não são as 365 esperadas em sequência. Nada foi importado.");
        return;
      }
    }
    let hash = "indisponível neste navegador";
    if (window.crypto && crypto.subtle) {
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      hash = [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 16) + "…";
    }
    if (!confirm("Importar as poesias de " + limpos[0].date + " até " + limpos[364].date +
        "?\nArquivo SHA-256: " + hash.slice(0, 16) + "…\nAs que já existem serão puladas.")) {
      dizer("Importação cancelada. Nada foi importado."); return;
    }
    const col = window.firebase.firestore().collection("photos");
    let criadas = 0, puladas = 0;
    const erros = [];
    for (let i = 0; i < limpos.length; i += 100) {
      const lote = limpos.slice(i, i + 100);
      dizer("Importando… " + Math.min(i + lote.length, limpos.length) + " de " + limpos.length);
      try {
        const feitas = await window.firebase.firestore().runTransaction(async (tx) => {
          const snaps = await Promise.all(lote.map((p) => tx.get(col.doc(p.id))));
          let n = 0;
          lote.forEach((p, j) => {
            if (snaps[j].exists) { puladas++; return; }
            tx.set(col.doc(p.id), p); n++;
          });
          return n;
        });
        criadas += feitas;
      } catch (e) { erros.push(String((e && e.code) || e)); }
    }
    const hoje = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Cuiaba", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date());
    const deHoje = await col.doc("poesia-" + hoje).get({ source: "server" });
    const dadosHoje = deHoje.exists ? deHoje.data() : null;
    const hojeOk = !!(dadosHoje && dadosHoje.type === "text" && dadosHoje.author === "Vitor" &&
      !dadosHoje.deleted && typeof dadosHoje.text === "string" && dadosHoje.text);
    const resultado = { criadas, puladas, poesiaDeHojeExiste: hojeOk };
    dizer("Pronto 🌻 Criadas: " + criadas + " · Puladas (já existiam): " + puladas +
      " · Poesia de hoje existe: " + (hojeOk ? "sim" : "não") +
      (erros.length ? " · Erros: " + erros.join(", ") + " — rode de novo para completar" : ""));
    if (input) input.value = "";
    return resultado;
  } catch (e) {
    dizer("Não deu para importar: " + String((e && e.code) || (e && e.message) || e));
  } finally {
    btn.disabled = false;
  }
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
  else if (action === "importPoesias") { if (profile.role === "Vitor") expand("cfgImportPoesias"); }
  else if (action === "privacy") expand("cfgPrivacy");
  else if (action === "switch") { if (comSync("switchAccount")) GaleriaSync.switchAccount(); }
  else if (action === "update") {
    if (confirm("Atualizar o app? Fotos e textos locais não são apagados.")) updateApp();
  }
  else if (action === "logoutErase") {
    if (!confirm("Sair e apagar deste aparelho? A cópia local, preferências e notificações deste celular serão removidas. O que já sincronizou continua na nuvem e volta no próximo login.")) return;
    closeCfg(); sairEApagarAparelho();
  }
  else if (action === "logout") {
    const pending = items.filter((i) => i.pendingSync).length;
    if (!confirm("Sair da conta" + (profile.role ? " de " + profile.role : "") + "? Você voltará para a tela de login." +
      (pending ? " " + pending + " item(ns) aguardando sincronizar sobem no próximo login." : "") +
      " Fotos e textos NÃO são apagados.")) return;
    closeCfg();
    if (comSync("logout")) sairDaConta();
  }
}
document.addEventListener("DOMContentLoaded", () => {
  const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
  on("cfgBack", "click", () => closeCfg());
  on("postMenuCancel", "click", () => closePostMenu());
  on("sheetBackdrop", "click", () => { if (!$("postMenuSheet").hidden) closePostMenu(); });
  on("cfgBioSave", "click", saveBio);
  on("cfgPoesiasImportBtn", "click", importarPoesiasArquivo);
  on("cfgAvatarBtn", "click", () => $("avatarInput").click());
  on("igEditBtn", "click", () => { openCfg(); $("cfgEdit").hidden = false; });
  on("igMusicPill", "click", () => { if (typeof ambToggle === "function") ambToggle(); });
  on("igSpotifyBtn", "click", async () => {
    /* Sem embed (decisão CEO v51): cartão de link. Só aceita open.spotify.com. */
    const who = profileWho || profile.role;
    const it = profileItem(who);
    const url = safeSpotifyUrl(it && it.spotifyUrl);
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
    /* regra 703: spotifyUrl até 500. Não corta calado (quebraria o
       link): recusa com aviso, no padrão do link inválido acima. */
    if (limpo.length > 500) {
      snackbar("Link do Spotify longo demais (máx. 500 caracteres) 🎧 Cole o link curto da música/playlist. Não salvei nada.", 7000); return;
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
  document.querySelectorAll("[data-cfg]").forEach((b) =>
    b.addEventListener("click", () => cfgAction(b.dataset.cfg)));
  const cfgDeb20 = debounce20((q) => {
    document.querySelectorAll("[data-cfg],[data-vinte]").forEach((b) => {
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
  }, 120);
  on("cfgSearch", "input", (e) => cfgDeb20(e.target.value.trim().toLowerCase()));
  const savePrefs = () => {
    try { localStorage.setItem("galeria-prefs", JSON.stringify({
      bell: $("prefBell").checked, email: $("prefEmail").checked, dark: true,
      backupEmail: $("prefBackupEmail") ? $("prefBackupEmail").checked : true })); } catch (e) {}
    updateNotifBadge();
    snackbar("Notificações atualizadas 🔔");
  };
  on("prefBell", "change", savePrefs);
  on("prefEmail", "change", savePrefs);
  on("prefBackupEmail", "change", savePrefs);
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
    /* v57: le todas as posicoes ANTES de escrever classes (antes era
       ler/escrever alternado = 1 layout forcado por card a cada render). */
    const watch = function (root) {
      const fresh = [];
      root.querySelectorAll(".post-card,.month-title,.poesia-card,.profile-head")
        .forEach(function (el) { if (!el.classList.contains("fx-reveal")) fresh.push(el); });
      if (!fresh.length) return;
      const limit = window.innerHeight * 0.94;
      const tops = fresh.map(function (el) { return el.getBoundingClientRect().top; });
      fresh.forEach(function (el, i) {
        el.classList.add("fx-reveal");
        /* Anti-flicker: card ja visivel (re-render de like/sync) entra sem animar */
        if (tops[i] < limit) el.classList.add("fx-in", "fx-noanim");
        else io.observe(el);
      });
    };
    watch(document);
    const gallery = document.getElementById("gallery");
    if (gallery && "MutationObserver" in window) {
      /* subtree: contagem de like etc. dispara muito; junta tudo em 1 rAF */
      let watchQueued = false;
      new MutationObserver(function () {
        if (watchQueued) return; watchQueued = true;
        requestAnimationFrame(function () { watchQueued = false; watch(gallery); });
      }).observe(gallery, { childList: true, subtree: true });
    }
  }

  /* Parallax: capa e ceu deslizam mais devagar que a rolagem */
  /* v57: no celular (toque) o .sky-art nao tem will-change (v47, memoria
     de GPU), entao mexer nele a cada frame repinta o fundo de tela cheia.
     O ceu ja se move pelo .sky-svg (v49, camada propria). So desktop. */
  const layers = fine ? [
    { el: document.querySelector(".sky-art"), k: 0.03, max: 18, s: 1.08 }
  ].filter(function (l) { return l.el; }) : [];
  if (layers.length) {
    FxSched.add(function (ev) {
      /* leituras primeiro (offsetParent), escritas depois: sem thrash */
      const vis = layers.map(function (l) { return l.el.offsetParent !== null; });
      layers.forEach(function (l, i) {
        if (!vis[i]) return;
        const d = Math.round(Math.max(-l.max, Math.min(l.max, ev.y * l.k)) * 10) / 10;
        if (l._lastD === d) return; l._lastD = d;
        l.el.style.transform = "scale(" + l.s + ") translateY(" + d + "px)";
      });
    });
    FxSched.wake();
  }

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
          try { localStorage.setItem("galeria-showcase-dia", todayLocal()); } catch (e) {}
          section.hidden = true;
          var target = document.querySelector(".stories-wrap");
          if (target) {
            var y = target.getBoundingClientRect().top + window.scrollY - 84;
            window.scrollTo({ top: Math.max(0, y), behavior: reduced ? "auto" : "smooth" });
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
      /* v67: src pode ter saído (memória do feed): fingerprint da criação primeiro */
      return "f:" + (img ? (img.dataset.mfp || fp(img.getAttribute("src"))) : "txt:" + fp(txt ? txt.textContent : "")) +
        "|" + (who ? who.textContent : "") + "|" + (cap ? cap.textContent.slice(0, 60) : "");
    }

    function layersOf(el, kind) {
      var host = null, layers = [];
      if (kind === "post") {
        host = el.querySelector(".post-media, .carousel");
        if (host) {
          host.querySelectorAll(".post-media img, .carousel-slide img")
            .forEach(function (im) {
              layers.push({ el: im, scale: 1.08, k: 0.035, cap: 40, curY: null }); // v58: parallax leve, sem re-cortar a foto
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
          ((1 - p) * 40).toFixed(1) + "px,0)"; // v58: sem scale(.94) na entrada
        e.el.style.opacity = e.seen && e.curP >= 1 ? "" : Math.min(1, e.curP * 1.6).toFixed(3);
      } else if (!(e.seen && e.curP >= 1)) {
        e.el.style.transform = "translate3d(0," + ((1 - p) * 40).toFixed(1) +
          "px,0)"; // v58: entrada só deslize+opacidade, foto nunca encolhe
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


/* v47/v61: arte fora do caminho crítico + notificação do aparelho.
   art.js (788 KB) NÃO carrega na abertura: só sob demanda, quando uma
   imagem [data-art] está prestes a aparecer (gate/fundo/showcase/chat)
   ou quando onAuth/openChat chamam loadArt(). Idempotente; se falhar,
   as imagens ficam vazias (alt) e a próxima chamada tenta de novo.
   CONTRATO outras frentes: app/index.html não tem <script> do art.js
   (conferido na v61) e não deve ganhar um; a frente do SW deve tirar
   "./art.js" do precache para ele sair da carga inicial de verdade. */
(function(){
  function assignArt(){ var art=window.GALERIA_ART||{}; document.querySelectorAll("[data-art]").forEach(function(img){ var src=art[img.getAttribute("data-art")]; if(src&&!img.src) img.src=src; }); }
  var artLoading=null;
  function loadArt(){
    if(window.GALERIA_ART){assignArt();return Promise.resolve(true);}
    if(artLoading) return artLoading;
    artLoading=new Promise(function(resolve){
      var s=document.createElement("script"); s.src="../art.js";
      s.onload=function(){assignArt();resolve(true);};
      s.onerror=function(){artLoading=null;resolve(false);};
      document.head.appendChild(s);
    });
    return artLoading;
  }
  window.loadArt=loadArt;
  var artImgs=document.querySelectorAll("[data-art]");
  if(artImgs.length&&"IntersectionObserver" in window){
    var io=new IntersectionObserver(function(es){
      if(es.some(function(e){return e.isIntersecting;})){io.disconnect();loadArt();}
    },{rootMargin:"240px"});
    artImgs.forEach(function(img){io.observe(img);});
  } else if(artImgs.length){
    if("requestIdleCallback" in window) requestIdleCallback(loadArt,{timeout:3000}); else setTimeout(loadArt,1200);
  }
  /* v72: botão real de push (Configurações → Notificações); ver pushIniciarUi. */
  pushIniciarUi();
  var lastNotified=0; try{lastNotified=Number(localStorage.getItem("galeria-notif-aparelho")||0);}catch(e){}
  setInterval(function(){
    try{
      /* v72: só fallback — com push real ativo neste aparelho, não duplica */
      if(!authorized||!gateEntered||!("Notification" in window)||pushCobre()||Notification.permission!=="granted"||!document.hidden||!profile.role) return;
      var list=notifications().filter(function(n){return (n.createdAt||0)>lastNotified;});
      if(!list.length) return;
      var n=list[0]; lastNotified=n.createdAt||Date.now();
      try{localStorage.setItem("galeria-notif-aparelho",String(lastNotified));}catch(e){}
      var label=(NOTIF_TYPES[n.type]||["🌻","fez algo na galeria"])[1];
      if(navigator.serviceWorker&&navigator.serviceWorker.ready) navigator.serviceWorker.ready.then(function(reg){ reg.showNotification("Vitor & Lenara 🌻",{body:n.author+" "+label,icon:"../icons/icon-192.png?v=117",tag:"galeria-"+n.id,data:{url:"./app/"}}); }).catch(function(){});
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
    var docH = 1, lastY = window.scrollY || 0, accDown = 0, accUp = 0, tick = false, lastSky = "";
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
        var skyT = "translate3d(0," + (-p * 34).toFixed(1) +
          "px,0) rotate(" + (p * 5 - 2.5).toFixed(2) + "deg) scale(1.06)";
        if (skyT !== lastSky) { lastSky = skyT; sky.style.transform = skyT; }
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
      var src = img ? (img.dataset.mfp || img.getAttribute("src") || "") : ""; /* v67 */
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

/* ================= v116 — os 20 itens (só UI local) ================= */
function limparFiltros20() {
  filtros20.tipo = ""; filtros20.autor = ""; filtros20.fav = false; filtros20.mes = ""; filtros20.ordem = "recentes";
  document.querySelectorAll("[data-vf-tipo],[data-vf-autor]").forEach((b) => {
    const on = !(b.dataset.vfTipo || b.dataset.vfAutor);
    b.classList.toggle("active", on); b.setAttribute("aria-pressed", String(on));
  });
  const fav = document.querySelector("[data-vf-fav]"); if (fav) { fav.classList.remove("active"); fav.setAttribute("aria-pressed","false"); }
  if ($("vfMes")) $("vfMes").value = ""; if ($("vfOrdem")) $("vfOrdem").value = "recentes";
}
function renderBuscaGlobal20(total) {
  const box = $("globalResults"), count = $("searchCount");
  if (!box || !count) return;
  const q = semAcento(search).trim();
  count.textContent = total + (total === 1 ? " resultado" : " resultados") +
    (q ? " para “" + search + "”" : "") + " nos itens já carregados";
  box.innerHTML = "";
  if (!q) return;
  const casa = (t) => semAcento(t || "").includes(q);
  const secoes = [
    ["💬 Comentários", items.filter((i) => i.type === "comment" && !i.deleted && casa(i.text)).slice(0,5),
      (i) => ({ rotulo: (i.author || "") + ": " + i.text, abrir: () => openPostView(i.targetId) })],
    ["💌 Chat", items.filter((i) => i.type === "chat" && !i.deleted && casa(i.text)).slice(0,5),
      (i) => ({ rotulo: (i.author || "") + ": " + i.text, abrir: () => openChat() })],
    ["🌻 Poesias", items.filter((i) => /^poesia-\d{4}-\d{2}-\d{2}$/.test(i.id || "") && !poesiaFutura(i) && (casa(i.caption) || casa(i.text))).slice(0,5),
      (i) => ({ rotulo: i.caption || "Poesia", abrir: () => openPostView(i.id) })],
    ["⭕ Stories", activeStories().filter((i) => casa(i.caption)).slice(0,5),
      (i) => ({ rotulo: (i.author || "") + ": " + (i.caption || "story"), abrir: () => openStory(0, activeStories().filter((s) => s.author === i.author)) })],
  ];
  secoes.forEach(([titulo, lista, mapa]) => {
    if (!lista.length) return;
    const h = document.createElement("h3"); h.className = "vinte-global-title"; h.textContent = titulo; box.appendChild(h);
    const holder = document.createElement("div"); box.appendChild(holder);
    renderLista20(holder, lista, (i) => {
      const d = mapa(i); const b = document.createElement("button");
      b.type = "button"; b.className = "vinte-global-item"; b.textContent = d.rotulo;
      b.addEventListener("click", d.abrir); return b;
    }, "");
  });
}
function abrirVinte20(titulo, montar) {
  $("vinteTitle").textContent = titulo;
  const body = $("vinteBody"); body.innerHTML = ""; montar(body);
  $("vinteSheet").hidden = false; $("sheetBackdrop").hidden = false;
  $("vinteClose").focus();
}
function fecharVinte20() { $("vinteSheet").hidden = true; if ($("publishSheet").hidden) $("sheetBackdrop").hidden = true; }
function linha20(body, texto, forte) {
  const p = document.createElement("p"); p.className = "vinte-line" + (forte ? " forte" : "");
  p.textContent = texto; body.appendChild(p); return p;
}
function botao20(body, texto, fn) {
  const b = document.createElement("button"); b.type = "button"; b.className = "primary-btn vinte-btn";
  b.textContent = texto; b.addEventListener("click", fn); body.appendChild(b); return b;
}
async function mostrarPlano20() {
  abrirVinte20("Plano do casal 🌻", (body) => {
    linha20(body, "Plano atual: Grátis — R$ 0, sem cartão e sem cobrança aqui dentro.", true);
    linha20(body, "Firebase Spark (grátis) guarda fotos, textos e chat; Vercel Hobby (grátis) serve o app.");
    linha20(body, "Se um limite grátis acabar, o app avisa e espera a virada do limite — nada é cobrado sozinho.");
    const uso = linha20(body, "Contando o que está neste aparelho…");
    const total = items.filter((i) => !i.deleted).length;
    let txt = total + " itens guardados neste aparelho.";
    if (navigator.storage && navigator.storage.estimate) {
      navigator.storage.estimate().then((e) => {
        if (e && e.usage) uso.textContent = txt + " Uso local aproximado: " + Math.max(1, Math.round(e.usage / 1048576)) + " MB (só deste aparelho, não é cota da nuvem).";
        else uso.textContent = txt;
      }).catch(() => { uso.textContent = txt; });
    } else uso.textContent = txt;
  });
}
function mostrarBoasVindas20() {
  abrirVinte20("Boas-vindas 🌻", (body) => {
    linha20(body, profile.role ? "Você entrou como " + profile.role + " — quem você é vem do e-mail do login, ninguém publica como o outro." : "Entre com o e-mail do casal para começar.", true);
    const instalado = window.matchMedia("(display-mode: standalone)").matches || !!navigator.standalone;
    const notif = "Notification" in window && Notification.permission === "granted";
    const jaPublicou = items.some((i) => i.author === profile.role && !["chat","like","comment","reaction","profile"].includes(i.type) && !i.deleted);
    const jaChat = items.some((i) => i.type === "chat" && i.author === profile.role && !i.deleted);
    [[instalado, "App instalado na tela inicial (no iPhone: Compartilhar → Adicionar à Tela de Início)"],
     [notif, "Notificações ativadas neste aparelho (Configurações → Notificações)"],
     [jaPublicou, "Primeira publicação feita (toque no + aqui embaixo)"],
     [jaChat, "Primeira mensagem no chat"]].forEach(([ok, txt]) => linha20(body, (ok ? "✅ " : "⬜ ") + txt));
    botao20(body, "Entendi 🌻", () => {
      try { localStorage.setItem("galeria-onboarding-" + (profile.role || "casal"), "1"); } catch (e) {}
      fecharVinte20();
    });
  });
}
function mostrarIndicar20() {
  abrirVinte20("Indicar 💌", (body) => {
    linha20(body, "A galeria de vocês é fechada: indicar não abre a porta para ninguém e não mostra foto, legenda, lugar nem o link privado de vocês.", true);
    linha20(body, "Texto pronto para indicar a ideia (sem dados do casal):");
    const ta = document.createElement("textarea"); ta.className = "vinte-textarea"; ta.readOnly = true; ta.rows = 4;
    ta.value = "Conheço uma galeria privada feita sob medida para um casal, só os dois entram. Não é cadastro aberto — é um projeto fechado, feito com carinho. 🌻";
    body.appendChild(ta);
    botao20(body, "Copiar texto de indicação", async () => {
      try { await navigator.clipboard.writeText(ta.value); snackbar("Texto copiado 💌"); }
      catch (e) { ta.select(); snackbar("Selecione e copie o texto 🌻"); }
    });
    linha20(body, "E para quem tem loja, o StoK (estoque para lojas) é o produto aberto do Vitor:");
    const a = document.createElement("a"); a.className = "primary-btn vinte-btn"; a.textContent = "Conhecer o StoK";
    a.href = "https://vferreiras.github.io/ESTOQUE-G/"; a.target = "_blank"; a.rel = "noopener noreferrer";
    body.appendChild(a);
  });
}
function mostrarAtalhos20() {
  abrirVinte20("Atalhos de teclado ⌨️", (body) => {
    [["/", "Buscar"], ["1", "Início"], ["2", "Buscar"], ["3", "Chat"], ["4", "Perfil"],
     ["n", "Publicar"], ["?", "Esta ajuda"], ["Esc", "Fechar tela aberta"],
     ["← →", "Foto/story anterior e próximo"]].forEach(([k, d]) => linha20(body, k + "  —  " + d));
    linha20(body, "Atalhos não disparam enquanto você digita numa mensagem ou legenda.");
  });
}
(function init20() {
  const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
  on("vinteClose", "click", fecharVinte20);
  document.querySelectorAll("[data-vinte]").forEach((b) => b.addEventListener("click", () => {
    ({ plano: mostrarPlano20, boasvindas: mostrarBoasVindas20, indicar: mostrarIndicar20, atalhos: mostrarAtalhos20 })[b.dataset.vinte]?.();
  }));
  /* filtros avançados */
  document.querySelectorAll("[data-vf-tipo]").forEach((b) => b.addEventListener("click", () => {
    filtros20.tipo = b.dataset.vfTipo;
    document.querySelectorAll("[data-vf-tipo]").forEach((x) => { const on2 = x === b; x.classList.toggle("active", on2); x.setAttribute("aria-pressed", String(on2)); });
    render();
  }));
  document.querySelectorAll("[data-vf-autor]").forEach((b) => b.addEventListener("click", () => {
    filtros20.autor = b.dataset.vfAutor;
    document.querySelectorAll("[data-vf-autor]").forEach((x) => { const on2 = x === b; x.classList.toggle("active", on2); x.setAttribute("aria-pressed", String(on2)); });
    render();
  }));
  document.querySelectorAll("[data-vf-fav]").forEach((b) => b.addEventListener("click", () => {
    filtros20.fav = !filtros20.fav; b.classList.toggle("active", filtros20.fav);
    b.setAttribute("aria-pressed", String(filtros20.fav)); render();
  }));
  on("vfMes", "change", (e) => { filtros20.mes = e.target.value; render(); });
  on("vfOrdem", "change", (e) => { filtros20.ordem = e.target.value; render(); });
  on("vfLimpar", "click", () => { limparFiltros20(); render(); });
  on("vfAntigas", "click", async (e) => {
    if (!window.GaleriaSync || !GaleriaSync.loadOlderPhotos) { snackbar("Entre para carregar memórias mais antigas 🌻"); return; }
    e.target.disabled = true; e.target.textContent = "Carregando…";
    try { const mais = await GaleriaSync.loadOlderPhotos(); snackbar(mais ? "Memórias mais antigas carregadas 🌻" : "Você já está vendo tudo que há 🌻"); }
    catch (err) { snackbar("Não consegui carregar agora. Tente de novo."); }
    e.target.disabled = false; e.target.textContent = "Carregar memórias mais antigas"; render();
  });
  /* rascunho que salva sozinho (só neste aparelho) */
  const campos = ["chatInput","captionInput","placeInput","textInput","textPlaceInput","storyCaptionInput","cfgBioInput"];
  const chave = (id) => "galeria-rascunho-" + (profile.role || "casal") + "-" + id;
  const salvar = debounce20((id, v) => { try { v ? localStorage.setItem(chave(id), v) : localStorage.removeItem(chave(id)); } catch (e) {} }, 400);
  campos.forEach((id) => {
    const el = $(id); if (!el) return;
    el.addEventListener("input", () => {
      salvar(id, el.value);
      const max = Number(el.getAttribute("maxlength") || 0);
      if (max && el.value.length >= max) { el.setAttribute("aria-invalid", "true"); snackbar("Limite de " + max + " caracteres neste campo 🌻"); }
      else el.removeAttribute("aria-invalid");
    });
  });
  const restaurar = () => campos.forEach((id) => {
    const el = $(id); if (!el || el.value) return;
    try { const v = localStorage.getItem(chave(id)); if (v) { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); } } catch (e) {}
  });
  setInterval(restaurar, 2000); restaurar();
  window.addEventListener("pagehide", () => campos.forEach((id) => {
    const el = $(id); if (!el) return;
    try { el.value ? localStorage.setItem(chave(id), el.value) : localStorage.removeItem(chave(id)); } catch (e) {}
  }));
  on("chatForm", "submit", () => { try { localStorage.removeItem(chave("chatInput")); } catch (e) {} });
  /* fechar publicar: avisa antes de descartar mídia; texto fica no rascunho */
  let tentouPublicar = false;
  document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest("#publishBtn")) tentouPublicar = true; }, true);
  const closeSheetOrig = closeSheet;
  closeSheet = function (fromPop) {
    const temMidia = (pendingFiles && pendingFiles.length) || storyFile;
    if (!fromPop && temMidia && !tentouPublicar &&
        !confirm("Fechar sem publicar? A foto/vídeo escolhida sai daqui (o texto fica salvo como rascunho neste aparelho).")) return;
    if (tentouPublicar) campos.forEach((id) => { try { localStorage.removeItem(chave(id)); } catch (e) {} });
    tentouPublicar = false;
    closeSheetOrig(fromPop);
  };
  /* selecionar vários na grade do perfil */
  const atualizarSelecao = () => {
    $("selectCount").textContent = selectMode20 ? selected20.size + " selecionado(s)" : "";
    ["selectFavBtn","selectArchiveBtn","selectDeleteBtn"].forEach((id) => { $(id).hidden = !selectMode20 || !selected20.size; });
    $("selectModeBtn").textContent = selectMode20 ? "Cancelar seleção" : "Selecionar vários";
    $("selectModeBtn").setAttribute("aria-pressed", String(selectMode20));
    document.querySelectorAll("#profileContent .search-thumb").forEach((t) =>
      t.classList.toggle("vinte-selected", selected20.has(t.dataset.postId)));
  };
  on("selectModeBtn", "click", () => { selectMode20 = !selectMode20; if (!selectMode20) selected20.clear(); atualizarSelecao(); });
  const pc = $("profileContent");
  if (pc) pc.addEventListener("click", (e) => {
    if (!selectMode20) return;
    const t = e.target.closest && e.target.closest(".search-thumb");
    if (!t || !t.dataset.postId) return;
    e.preventDefault(); e.stopPropagation();
    selected20.has(t.dataset.postId) ? selected20.delete(t.dataset.postId) : selected20.add(t.dataset.postId);
    atualizarSelecao();
  }, true);
  const selecionados = () => [...selected20].map((id) => items.find((i) => i.id === id)).filter(Boolean);
  on("selectFavBtn", "click", async () => { for (const p of selecionados()) if (!isFav(p)) await toggleFav(p); snackbar("Salvos ⭐"); });
  on("selectArchiveBtn", "click", async () => {
    const lista = selecionados().filter((p) => p.author === profile.role);
    if (!lista.length) { snackbar("Só dá para arquivar publicações suas 🌻"); return; }
    if (!confirm("Arquivar " + lista.length + " publicação(ões) suas? Dá para desarquivar depois.")) return;
    for (const p of lista) await toggleGroupFlag(p, "archived", true);
    selected20.clear(); atualizarSelecao(); snackbar("Arquivado 🗄️");
  });
  on("selectDeleteBtn", "click", async () => {
    const lista = selecionados().filter((p) => p.author === profile.role);
    if (!lista.length) { snackbar("Só dá para apagar publicações suas 🌻"); return; }
    if (!confirm("Apagar " + lista.length + " publicação(ões) suas para vocês dois? Não dá para desfazer.")) return;
    for (const p of lista) for (const it of groupOf(p)) await deleteItem(it, "", true);
    selected20.clear(); atualizarSelecao();
  });
  new MutationObserver(() => { if (selectMode20) atualizarSelecao(); })
    .observe(pc || document.body, { childList: true, subtree: true });
  /* atalhos globais */
  document.addEventListener("keydown", (e) => {
    if (!authorized || !gateEntered || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    if (!$("vinteSheet").hidden && e.key === "Escape") { fecharVinte20(); return; }
    if (e.key === "/") { e.preventDefault(); setView("search"); setTimeout(() => $("searchInput").focus(), 60); }
    else if (e.key === "1") setView("home");
    else if (e.key === "2") { setView("search"); setTimeout(() => $("searchInput").focus(), 60); }
    else if (e.key === "3") openChat();
    else if (e.key === "4") setView("profile");
    else if (e.key === "n" || e.key === "N") openSheet("photo");
    else if (e.key === "?") mostrarAtalhos20();
  });
  /* instalar no Android quando o navegador oferece */
  let promptInstalar = null;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); promptInstalar = e;
    const b = $("installAppBtn"); if (b) b.hidden = false;
  });
  window.addEventListener("appinstalled", () => { const b = $("installAppBtn"); if (b) b.hidden = true; snackbar("App instalado 🌻"); });
  on("installAppBtn", "click", async () => { if (promptInstalar) { promptInstalar.prompt(); promptInstalar = null; } });
  /* boas-vindas uma vez por aparelho+papel */
  const checarOnboarding = setInterval(() => {
    if (!authorized || !gateEntered || !profile.role) return;
    clearInterval(checarOnboarding);
    let visto = true;
    try { visto = !!localStorage.getItem("galeria-onboarding-" + profile.role); } catch (e) {}
    if (!visto) setTimeout(mostrarBoasVindas20, 1200);
  }, 1000);
  setTimeout(() => clearInterval(checarOnboarding), 120000);
})();
