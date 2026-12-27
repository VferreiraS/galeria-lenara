/*
 * gifs.js — Galeria Lenara v95 · Frente 3 (GIFs + figurinhas do chat)
 *
 * Botão "GIF" ao lado do anexar (#chatAttachBtn) abre painel com:
 *  1) Figurinhas locais ORIGINAIS animadas do tema (girassol, coração,
 *     fogos, lua, buquê) desenhadas em canvas por este código — preview
 *     animado no painel; ao tocar, grava ~1,6 s com
 *     canvas.captureStream + MediaRecorder (MP4 se o aparelho grava,
 *     senão WebM) e envia pelo MESMO caminho do chat. Sem
 *     MediaRecorder, cai para PNG do quadro mais bonito.
 *  2) GIFs livres da Wikimedia Commons (API pública, SEM chave/conta,
 *     custo zero): busca, filtra mime image/gif, mostra crédito
 *     (autor/licença/fonte) e, ao tocar, baixa o thumb animado,
 *     vira File image/gif e dispara `change` em #chatGalleryInput.
 *
 * Envio = reutilizar o pipeline existente: cria File, coloca em
 * #chatGalleryInput via DataTransfer e dispara change; quem trata é
 * onChatPhotos/sendChatPhotos/sendChatVideo do app.js (compressão,
 * limites e sync já prontos). ATENÇÃO integração (montagem): hoje
 * sendChatPhotos passa TODO arquivo por photoToDataUrls (canvas JPEG),
 * o que achataria o GIF num quadro estático. O patch mínimo exigido
 * está em frentes-v95/frente3-gifs.md (desvio image/gif ≤650 KB lido
 * como dataUrl original; regras do Firestore e SAFE_IMG_RE já aceitam
 * image/gif — conferido). Figurinha em vídeo já entra animada hoje
 * pelo pipeline de vídeo (sendChatVideo).
 *
 * Tenor/GIPHY: exigem chave de API — NÃO usados, nenhuma chave de
 * terceiros embutida. Ponto de entrada futuro documentado no relatório
 * (pendência opcional do Vitor, com chave própria).
 *
 * CSP necessária (montagem, vercel.json — rota /app):
 *   connect-src ... https://commons.wikimedia.org https://upload.wikimedia.org https://thumb.wikimedia.org
 *   img-src 'self' data: blob: https://thumb.wikimedia.org https://upload.wikimedia.org ...
 * (thumb.wikimedia.org já está no img-src; upload entra nos dois porque
 * GIF pequeno vem sem escala de upload.wikimedia.org e o fetch do
 * arquivo final pode cair em qualquer um dos dois hosts.)
 *
 * Segurança: ZERO innerHTML (createElement/textContent), sem inline
 * style/handler, URLs da API só aceitas em https nos hosts
 * thumb/upload.wikimedia.org (allowlist), crédito do autor é texto
 * puro (HTML do extmetadata é descartado via DOMParser+textContent).
 * Acessível: alvos ≥44px, aria-expanded/controls, Esc fecha, foco
 * volta ao botão, status aria-live, reduced-motion = preview parado
 * (quadro final) sem rAF.
 * API: window.GaleriaGifs = { abrir, fechar, estado, buscar,
 * enviarFigurinha, filtrarGifs } (diagnóstico/testes, sem dado do casal).
 */
(function () {
  "use strict";
  if (window.GaleriaGifs || window.__galeriaFramed) return;

  const API = "https://commons.wikimedia.org/w/api.php";
  const HOSTS_OK = ["thumb.wikimedia.org", "upload.wikimedia.org"];
  /* 650 KB = MAX_CHAT_FILE do app.js; em base64 ≈ 867 mil caracteres,
     abaixo do teto de mídia das regras (dataUrl+thumb ≤ 950 mil). */
  const MAX_GIF_BYTES = 650 * 1024;
  const FIG_MS = 1600;
  const FIG_LADO = 480;
  const mqReduzido = window.matchMedia
    ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

  const TERMOS = [
    { rotulo: "❤️ Coração", busca: "heart animation" },
    { rotulo: "🌻 Girassol", busca: "sunflower animation" },
    { rotulo: "🤗 Abraço", busca: "hug animation" },
    { rotulo: "💋 Beijo", busca: "kiss animation" },
    { rotulo: "🥺 Saudade", busca: "miss you animation" },
    { rotulo: "💛 Te amo", busca: "love animation" }
  ];
  /* Busca livre em português acha pouco no Commons: traduz o básico. */
  const TRADUZ = {
    coracao: "heart", "coração": "heart", girassol: "sunflower",
    abraco: "hug", "abraço": "hug", beijo: "kiss", saudade: "miss you",
    amor: "love", lua: "moon", estrela: "star", fogos: "fireworks",
    flor: "flower", gato: "cat", cachorro: "dog", danca: "dance",
    "dança": "dance", feliz: "happy", aniversario: "birthday",
    "aniversário": "birthday", obrigado: "thank you", bomdia: "good morning"
  };

  let aberto = false;
  let buscando = false;
  let enviando = false;
  let termoAtual = "";
  let resultados = [];
  let ultimoArquivo = null;
  let jaBuscou = false;
  let abortBusca = null;
  let rafPreview = 0;
  let inicioPreview = 0;

  let btn = null;
  let painel = null;
  let grade = null;
  let statusEl = null;
  let buscaInput = null;
  const previews = []; // {canvas, ctx, desenhar}

  function el(tag, classe, texto) {
    const n = document.createElement(tag);
    if (classe) n.className = classe;
    if (texto != null) n.textContent = texto;
    return n;
  }

  function urlSegura(u) {
    try {
      const x = new URL(String(u || ""));
      if (x.protocol !== "https:" || HOSTS_OK.indexOf(x.hostname) < 0) return "";
      x.search = ""; // fora utm_* da API
      return x.href;
    } catch { return ""; }
  }

  function textoPuro(html) {
    if (!html) return "";
    try {
      const doc = new DOMParser().parseFromString(String(html), "text/html");
      return (doc.body.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80);
    } catch { return ""; }
  }

  /* Filtro puro (testável): só GIF animado com thumb em host permitido. */
  function filtrarGifs(json) {
    const pages = (json && json.query && json.query.pages) || {};
    return Object.keys(pages)
      .map((k) => pages[k])
      .sort((a, b) => (a.index || 0) - (b.index || 0))
      .map((p) => {
        const info = (p.imageinfo && p.imageinfo[0]) || {};
        const meta = info.extmetadata || {};
        return {
          titulo: String(p.title || "").replace(/^File:/, "").replace(/\.gif$/i, ""),
          mime: info.mime || "",
          thumb: urlSegura(info.thumburl),
          original: urlSegura(info.url),
          fonte: /^https:\/\/commons\.wikimedia\.org\//.test(info.descriptionurl || "")
            ? info.descriptionurl : "",
          licenca: textoPuro(meta.LicenseShortName && meta.LicenseShortName.value),
          autor: textoPuro(meta.Artist && meta.Artist.value)
        };
      })
      .filter((g) => g.mime === "image/gif" && g.thumb);
  }

  function avisar(msg) {
    if (statusEl) statusEl.textContent = msg;
  }

  /* ---------- envio pelo caminho existente do chat ---------- */
  function enviarArquivo(file) {
    const input = document.getElementById("chatGalleryInput");
    if (!input) { avisar("Não achei o campo de anexar do chat. Feche e abra o chat de novo 🌻"); return false; }
    let dt = null;
    try { dt = new DataTransfer(); dt.items.add(file); } catch { dt = null; }
    if (!dt) {
      avisar("Este aparelho não deixa enviar assim. Atualize o navegador e tente de novo 🌻");
      return false;
    }
    input.files = dt.files;
    ultimoArquivo = { nome: file.name, tipo: file.type, tamanho: file.size };
    input.dispatchEvent(new Event("change", { bubbles: true }));
    fechar();
    return true;
  }

  /* Thumb menor derivado (…/330px-Nome.gif → …/200px-Nome.gif) para
     caber no limite sem perder a animação; só em thumb.wikimedia.org. */
  function thumbMenor(url, largura) {
    if (!/^https:\/\/thumb\.wikimedia\.org\//.test(url)) return "";
    const menor = url.replace(/\/\d+px-/, "/" + largura + "px-");
    return menor === url ? "" : menor;
  }

  async function baixarGif(gif) {
    const tentativas = [gif.thumb, thumbMenor(gif.thumb, 200), thumbMenor(gif.thumb, 160)]
      .filter(Boolean);
    let grande = false;
    for (const url of tentativas) {
      const resp = await fetch(url, { mode: "cors", credentials: "omit" });
      if (!resp.ok) continue;
      const blob = await resp.blob();
      if (blob.size > MAX_GIF_BYTES) { grande = true; continue; }
      if (!blob.size) continue;
      return { blob: blob, grande: false };
    }
    return { blob: null, grande: grande };
  }

  async function enviarGif(gif) {
    if (enviando) return;
    enviando = true;
    avisar("Baixando o GIF… 🌻");
    try {
      const { blob, grande } = await baixarGif(gif);
      if (!blob) {
        avisar(grande
          ? "Esse GIF é grande demais para sincronizar (máx. 650 KB). Escolha outro, menorzinho 🌻"
          : "Não consegui baixar esse GIF agora (rede ou fonte). Tente outro 🌻");
        return;
      }
      const nome = "gif-" + (gif.titulo || "amor").toLowerCase()
        .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) + ".gif";
      enviarArquivo(new File([blob], nome || "gif.gif", { type: "image/gif" }));
    } catch {
      avisar("Não consegui baixar esse GIF agora (rede ou fonte). Tente outro 🌻");
    } finally { enviando = false; }
  }

  /* ---------- busca no Wikimedia Commons (sem chave) ---------- */
  function montarUrlBusca(termo) {
    const p = new URLSearchParams({
      action: "query", format: "json", origin: "*",
      generator: "search", gsrsearch: termo, gsrnamespace: "6",
      gsrlimit: "24", prop: "imageinfo",
      iiprop: "url|size|mime|extmetadata",
      iiextmetadatafilter: "LicenseShortName|Artist",
      iiurlwidth: "240"
    });
    return API + "?" + p.toString();
  }

  function renderResultados() {
    grade.textContent = "";
    for (const gif of resultados) {
      const card = el("div", "gif-card");
      const botao = el("button", "gif-enviar");
      botao.type = "button";
      botao.setAttribute("aria-label", "Enviar GIF " + gif.titulo);
      const img = el("img", "gif-img");
      img.src = gif.thumb;
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";
      botao.appendChild(img);
      botao.addEventListener("click", () => enviarGif(gif));
      card.appendChild(botao);
      const credito = el("div", "gif-credito");
      const linha = [gif.autor, gif.licenca].filter(Boolean).join(" · ");
      if (linha) credito.appendChild(el("span", "gif-licenca", linha));
      if (gif.fonte) {
        const a = el("a", "gif-fonte", "fonte ↗");
        a.href = gif.fonte;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        credito.appendChild(a);
      }
      card.appendChild(credito);
      grade.appendChild(card);
    }
  }

  async function buscar(termoBruto) {
    let termo = String(termoBruto || "").trim().toLowerCase();
    if (!termo) return;
    const traduzido = TRADUZ[termo.replace(/\s+/g, "")] || TRADUZ[termo];
    if (traduzido) termo = traduzido;
    if (!/animation|gif/.test(termo)) termo += " animation";
    termoAtual = termo;
    if (abortBusca) abortBusca.abort();
    abortBusca = typeof AbortController !== "undefined" ? new AbortController() : null;
    buscando = true;
    avisar("Procurando GIFs livres… 🌻");
    const timer = setTimeout(() => { if (abortBusca) abortBusca.abort(); }, 12000);
    try {
      const resp = await fetch(montarUrlBusca(termo), {
        mode: "cors", credentials: "omit",
        signal: abortBusca ? abortBusca.signal : undefined
      });
      if (!resp.ok) throw new Error("http " + resp.status);
      resultados = filtrarGifs(await resp.json()).slice(0, 18);
      jaBuscou = true;
      renderResultados();
      avisar(resultados.length
        ? resultados.length + " GIFs livres da Wikimedia Commons — toque para enviar 💛"
        : "Nenhum GIF livre achado para isso. Tente “coração” ou “girassol” 🌻");
    } catch (e) {
      if (e && e.name === "AbortError" && termoAtual !== termo) return;
      resultados = [];
      renderResultados();
      avisar("Não consegui buscar GIFs agora (sem rede?). As figurinhas aqui em cima funcionam offline 🌻");
    } finally {
      clearTimeout(timer);
      buscando = false;
    }
  }

  /* ---------- figurinhas originais (canvas, arte própria) ---------- */
  function fundo(ctx, s) {
    const g = ctx.createLinearGradient(0, 0, 0, s);
    g.addColorStop(0, "#0e1e40"); g.addColorStop(1, "#1d3a73");
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = "rgba(255,248,230,.75)";
    for (let i = 0; i < 26; i++) {
      const x = ((i * 137.5) % 100) / 100 * s;
      const y = ((i * 89.3) % 100) / 100 * s;
      ctx.beginPath(); ctx.arc(x, y, s * 0.006, 0, 7); ctx.fill();
    }
  }
  function girassol(ctx, cx, cy, r, abre, giro) {
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(giro || 0);
    for (let i = 0; i < 14; i++) {
      ctx.save(); ctx.rotate((i / 14) * Math.PI * 2);
      ctx.fillStyle = i % 2 ? "#f5b921" : "#ffcf3f";
      ctx.beginPath();
      ctx.ellipse(r * 0.72 * abre, 0, r * 0.55 * abre, r * 0.2 * abre, 0, 0, 7);
      ctx.fill(); ctx.restore();
    }
    ctx.fillStyle = "#6b3f12";
    ctx.beginPath(); ctx.arc(0, 0, r * 0.42, 0, 7); ctx.fill();
    ctx.fillStyle = "#8a5a1e";
    for (let i = 0; i < 18; i++) {
      const a = i * 2.4, d = r * 0.34 * Math.sqrt(i / 18);
      ctx.beginPath(); ctx.arc(Math.cos(a) * d, Math.sin(a) * d, r * 0.045, 0, 7); ctx.fill();
    }
    ctx.restore();
  }
  function coracao(ctx, cx, cy, r, cor) {
    ctx.save(); ctx.translate(cx, cy); ctx.scale(r / 50, r / 50);
    ctx.fillStyle = cor;
    ctx.beginPath();
    ctx.moveTo(0, 34);
    ctx.bezierCurveTo(-52, 2, -38, -36, -16, -36);
    ctx.bezierCurveTo(-5, -36, 0, -27, 0, -20);
    ctx.bezierCurveTo(0, -27, 5, -36, 16, -36);
    ctx.bezierCurveTo(38, -36, 52, 2, 0, 34);
    ctx.fill(); ctx.restore();
  }
  const FIGURINHAS = [
    { id: "girassol", rotulo: "Girassol", nome: "Girassol florescendo", desenhar(ctx, s, t) {
      fundo(ctx, s);
      const abre = 0.25 + 0.75 * Math.min(1, t * 1.6);
      ctx.strokeStyle = "#3e7d3a"; ctx.lineWidth = s * 0.03; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(s / 2, s * 0.98);
      ctx.quadraticCurveTo(s * 0.44, s * 0.72, s / 2, s * 0.56); ctx.stroke();
      girassol(ctx, s / 2, s * 0.42, s * 0.34, abre, Math.sin(t * 6.28) * 0.06);
    } },
    { id: "coracao", rotulo: "Coração", nome: "Coração pulsando", desenhar(ctx, s, t) {
      fundo(ctx, s);
      const pulso = 1 + 0.16 * Math.abs(Math.sin(t * Math.PI * 2));
      coracao(ctx, s / 2, s / 2, s * 0.34 * pulso, "#e8456b");
      coracao(ctx, s * 0.24, s * 0.26, s * 0.1 * (2 - pulso), "#ff8fab");
      coracao(ctx, s * 0.78, s * 0.72, s * 0.09 * pulso, "#ff8fab");
    } },
    { id: "fogos", rotulo: "Fogos", nome: "Fogos de artifício", desenhar(ctx, s, t) {
      fundo(ctx, s);
      const cores = ["#ffcf3f", "#ff8fab", "#7fb2e5"];
      for (let b = 0; b < 3; b++) {
        const fase = (t + b / 3) % 1;
        const cx = s * (0.28 + b * 0.22), cy = s * (0.34 + (b % 2) * 0.14);
        ctx.fillStyle = cores[b];
        for (let i = 0; i < 22; i++) {
          const a = (i / 22) * Math.PI * 2;
          const d = fase * s * 0.3;
          ctx.globalAlpha = 1 - fase;
          ctx.beginPath();
          ctx.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d + fase * fase * s * 0.08, s * 0.012, 0, 7);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      girassol(ctx, s / 2, s * 0.86, s * 0.13, 1, 0);
    } },
    { id: "lua", rotulo: "Lua", nome: "Lua e coração", desenhar(ctx, s, t) {
      fundo(ctx, s);
      const balanco = Math.sin(t * Math.PI * 2) * s * 0.02;
      ctx.fillStyle = "#f7d154";
      ctx.beginPath(); ctx.arc(s * 0.44, s * 0.44 + balanco, s * 0.3, 0, 7); ctx.fill();
      ctx.fillStyle = "#14264c";
      ctx.beginPath(); ctx.arc(s * 0.58, s * 0.36 + balanco, s * 0.26, 0, 7); ctx.fill();
      coracao(ctx, s * 0.72, s * 0.68 + Math.cos(t * Math.PI * 2) * s * 0.02, s * 0.14, "#e8456b");
    } },
    { id: "buque", rotulo: "Buquê", nome: "Buquê de girassóis", desenhar(ctx, s, t) {
      fundo(ctx, s);
      const balanco = Math.sin(t * Math.PI * 2) * 0.05;
      ctx.strokeStyle = "#3e7d3a"; ctx.lineWidth = s * 0.022; ctx.lineCap = "round";
      for (const dx of [-0.16, 0, 0.16]) {
        ctx.beginPath(); ctx.moveTo(s / 2, s * 0.92);
        ctx.lineTo(s * (0.5 + dx), s * 0.44); ctx.stroke();
      }
      girassol(ctx, s * 0.34, s * 0.36, s * 0.2, 1, balanco);
      girassol(ctx, s * 0.66, s * 0.36, s * 0.2, 1, -balanco);
      girassol(ctx, s / 2, s * 0.26, s * 0.24, 1, balanco / 2);
      coracao(ctx, s / 2, s * 0.8, s * 0.1, "#e8456b");
    } }
  ];

  function mimeGravadorFig() {
    if (!window.MediaRecorder || typeof MediaRecorder.isTypeSupported !== "function") return "";
    const lista = ["video/mp4;codecs=avc1.42E01F", "video/mp4",
      "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
    for (const m of lista) {
      try { if (MediaRecorder.isTypeSupported(m)) return m; } catch { /* segue */ }
    }
    return "";
  }

  function gravarFigurinha(fig) {
    return new Promise((resolve) => {
      const canvas = document.createElement("canvas");
      canvas.width = FIG_LADO; canvas.height = FIG_LADO;
      const ctx = canvas.getContext("2d");
      const mime = mimeGravadorFig();
      const podeGravar = mime && typeof canvas.captureStream === "function";
      if (!podeGravar) {
        fig.desenhar(ctx, FIG_LADO, 0.72);
        canvas.toBlob((blob) => resolve(blob
          ? new File([blob], "figurinha-" + fig.id + ".png", { type: "image/png" }) : null),
          "image/png");
        return;
      }
      const stream = canvas.captureStream(30);
      let rec = null;
      try {
        rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1200000 });
      } catch { rec = null; }
      if (!rec) {
        fig.desenhar(ctx, FIG_LADO, 0.72);
        canvas.toBlob((blob) => resolve(blob
          ? new File([blob], "figurinha-" + fig.id + ".png", { type: "image/png" }) : null),
          "image/png");
        return;
      }
      const partes = [];
      rec.ondataavailable = (e) => { if (e.data && e.data.size) partes.push(e.data); };
      rec.onstop = () => {
        stream.getTracks().forEach((tr) => { tr.stop(); });
        const tipo = mime.split(";")[0];
        const ext = tipo === "video/mp4" ? "mp4" : "webm";
        const blob = new Blob(partes, { type: tipo });
        resolve(blob.size
          ? new File([blob], "figurinha-" + fig.id + "." + ext, { type: tipo }) : null);
      };
      rec.onerror = () => resolve(null);
      const t0 = performance.now();
      const quadro = (agora) => {
        const t = Math.min(1, (agora - t0) / FIG_MS);
        fig.desenhar(ctx, FIG_LADO, t);
        if (t < 1 && rec.state === "recording") requestAnimationFrame(quadro);
        else if (rec.state === "recording") rec.stop();
      };
      fig.desenhar(ctx, FIG_LADO, 0);
      rec.start(200);
      requestAnimationFrame(quadro);
      setTimeout(() => { if (rec.state === "recording") rec.stop(); }, FIG_MS + 1500);
    });
  }

  async function enviarFigurinha(id) {
    if (enviando) return false;
    const fig = FIGURINHAS.find((f) => f.id === id) || FIGURINHAS[0];
    enviando = true;
    avisar("Preparando a figurinha… 🌻");
    try {
      const file = await gravarFigurinha(fig);
      if (!file) { avisar("Não consegui gerar a figurinha neste aparelho 🌻"); return false; }
      return enviarArquivo(file);
    } finally { enviando = false; }
  }

  /* ---------- previews animados (pausam ao fechar) ---------- */
  function pararPreviews() {
    if (rafPreview) cancelAnimationFrame(rafPreview);
    rafPreview = 0;
  }
  function rodarPreviews() {
    pararPreviews();
    if (mqReduzido && mqReduzido.matches) {
      for (const p of previews) p.desenhar(p.ctx, p.canvas.width, 0.72);
      return;
    }
    inicioPreview = performance.now();
    const passo = (agora) => {
      if (!aberto) return;
      const t = ((agora - inicioPreview) % FIG_MS) / FIG_MS;
      for (const p of previews) p.desenhar(p.ctx, p.canvas.width, t);
      rafPreview = requestAnimationFrame(passo);
    };
    rafPreview = requestAnimationFrame(passo);
  }

  /* ---------- painel ---------- */
  function montar() {
    const form = document.getElementById("chatForm");
    const anexar = document.getElementById("chatAttachBtn");
    if (!form || !anexar || btn) return false;

    btn = el("button", "gif-btn chat-attach-item", "🎞️ GIF");
    btn.type = "button";
    btn.id = "chatGifBtn";
    btn.setAttribute("aria-label", "Enviar GIF ou figurinha");
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-controls", "chatGifPanel");
    const menuAnexos = document.getElementById("chatAttachMenu");
    if (menuAnexos) menuAnexos.appendChild(btn);
    else anexar.after(btn);
    btn.addEventListener("click", () => { if (aberto) fechar(); else abrir(); });

    painel = el("section", "gif-panel");
    painel.id = "chatGifPanel";
    painel.hidden = true;
    painel.setAttribute("aria-label", "GIFs e figurinhas");

    painel.appendChild(el("h3", "gif-titulo-sec", "Figurinhas de vocês 🌻"));
    const figGrade = el("div", "gif-fig-grade");
    for (const fig of FIGURINHAS) {
      const b = el("button", "gif-fig");
      b.type = "button";
      b.setAttribute("aria-label", "Enviar figurinha " + (fig.nome || fig.rotulo));
      const canvas = el("canvas", "gif-fig-canvas");
      canvas.width = 192; canvas.height = 192;
      canvas.setAttribute("aria-hidden", "true");
      b.appendChild(canvas);
      b.appendChild(el("span", "gif-fig-rotulo", fig.rotulo));
      b.addEventListener("click", () => enviarFigurinha(fig.id));
      figGrade.appendChild(b);
      previews.push({ canvas: canvas, ctx: canvas.getContext("2d"), desenhar: fig.desenhar });
    }
    painel.appendChild(figGrade);

    painel.appendChild(el("h3", "gif-titulo-sec", "GIFs livres 💛"));
    const buscaForm = el("form", "gif-busca");
    buscaInput = el("input", "gif-busca-input");
    buscaInput.type = "search";
    buscaInput.placeholder = "Buscar GIF…";
    buscaInput.setAttribute("aria-label", "Buscar GIF");
    buscaInput.autocomplete = "off";
    buscaInput.maxLength = 60;
    const buscaBtn = el("button", "gif-busca-btn", "Buscar");
    buscaBtn.type = "submit";
    buscaForm.appendChild(buscaInput);
    buscaForm.appendChild(buscaBtn);
    buscaForm.addEventListener("submit", (e) => {
      e.preventDefault();
      buscar(buscaInput.value);
    });
    painel.appendChild(buscaForm);

    const chips = el("div", "gif-chips");
    for (const termo of TERMOS) {
      const chip = el("button", "gif-chip", termo.rotulo);
      chip.type = "button";
      chip.addEventListener("click", () => {
        buscaInput.value = termo.rotulo.replace(/^\S+\s/, "");
        buscar(termo.busca);
      });
      chips.appendChild(chip);
    }
    painel.appendChild(chips);

    statusEl = el("p", "gif-status");
    statusEl.setAttribute("aria-live", "polite");
    painel.appendChild(statusEl);

    grade = el("div", "gif-grade");
    painel.appendChild(grade);
    painel.appendChild(el("p", "gif-nota",
      "GIFs livres da Wikimedia Commons · figurinhas do app 🌻"));

    form.before(painel);
    /* Esc fecha só o painel (captura, antes do handler do app que
       fecharia o chat inteiro) — vale com foco em qualquer lugar. */
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && aberto) {
        e.stopPropagation();
        fechar();
        btn.focus();
      }
    }, true);
    const fecharChat = document.getElementById("chatClose");
    if (fecharChat) fecharChat.addEventListener("click", fechar);
    return true;
  }

  function abrir() {
    if (!montar() && !painel) return;
    const menu = document.getElementById("chatAttachMenu");
    if (menu) menu.hidden = true;
    const anexar = document.getElementById("chatAttachBtn");
    if (anexar) anexar.setAttribute("aria-expanded", "false");
    aberto = true;
    painel.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    rodarPreviews();
    if (!jaBuscou && !buscando) buscar("heart animation");
  }

  function fechar() {
    aberto = false;
    pararPreviews();
    if (painel) painel.hidden = true;
    if (btn) btn.setAttribute("aria-expanded", "false");
  }

  function estado() {
    return {
      aberto: aberto,
      buscando: buscando,
      enviando: enviando,
      termo: termoAtual,
      resultados: resultados.length,
      figurinhas: FIGURINHAS.map((f) => f.id),
      ultimoArquivo: ultimoArquivo,
      fonte: "wikimedia-commons",
      tenor: false,
      maxGifBytes: MAX_GIF_BYTES
    };
  }

  function iniciar() { montar(); }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", iniciar);
  } else iniciar();

  window.GaleriaGifs = {
    abrir: abrir, fechar: fechar, estado: estado,
    buscar: buscar, enviarFigurinha: enviarFigurinha, filtrarGifs: filtrarGifs
  };
})();
