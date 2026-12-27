// v70 — vídeo no feed/story/chat sem Storage: arquivo em pedaços base64
// (subcoleção chunks do item), capa JPEG, um vídeo tocando por vez,
// limite recusado antes de gravar, exclusão sem órfão e fila que cede a vez.
// Rodar isolado: npx playwright test -c playwright.quality.config.mjs quality-tests/v70-video.spec.mjs
//
// Como funciona: a fixture (v70-video-fixture.html) NÃO replica o app. Este
// spec lê app.js / firebase-sync.js e injeta os trechos reais (bloco v70 de
// vídeo do app; fatiar/remontar/enviar/apagar pedaços do sync). Só
// Firestore, IndexedDB e login são stubs — nenhum dado real, nenhuma rede.
// Se um marcador mudar de lugar, o spec falha de propósito (guarda
// anti-deriva, mesmo padrão de v61-sync-backup.spec.mjs).
//
// Limitações honestas (o que este spec NÃO prova):
// - Regra do Firestore lida como texto: sem emulador (Java ausente), não
//   prova a regra publicada no console.
// - Vídeo sintético webm/VP8 do Chromium: não prova MOV/HEVC do iPhone
//   tocando no Android (nem o contrário), Safari/PWA instalada, conversão
//   real (converterVideo), quota do IndexedDB com vídeo grande, rede móvel,
//   nem os dois celulares do casal. Isso é checklist manual pós-publicação.
// - Firestore falso: conta sets/deletes; não mede o tamanho real que o
//   servidor calcula (o teto de 1 MiB é conferido pelo JSON do pedaço, com
//   folga).
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (nome) => fs.readFileSync(path.join(ROOT, nome), "utf8");
const appSrc = ler("app.js");
const syncSrc = ler("firebase-sync.js");
const rulesSrc = ler("firestore.rules");

/* Extrai uma função nomeada pelo balanceamento de chaves (respeita strings,
   template literals e comentários). Falha alto se a função sumir/mudar de
   nome: é a guarda anti-deriva, não um teste frágil disfarçado. */
function extrairFuncao(src, nome, { opcional = false } = {}) {
  const cab = new RegExp("(async\\s+)?function\\s+" + nome + "\\s*\\(").exec(src);
  if (!cab) {
    if (opcional) return "";
    throw new Error("função não encontrada (marcador mudou?): " + nome);
  }
  let i = src.indexOf("{", cab.index);
  if (i < 0) throw new Error("função sem corpo: " + nome);
  let profundidade = 0;
  let estado = "codigo"; // codigo | simples | dupla | template | linha | bloco
  for (; i < src.length; i++) {
    const c = src[i];
    const d = src[i + 1] || "";
    if (estado === "linha") {
      if (c === "\n") estado = "codigo";
      continue;
    }
    if (estado === "bloco") {
      if (c === "*" && d === "/") {
        estado = "codigo";
        i++;
      }
      continue;
    }
    if (estado === "simples" || estado === "dupla" || estado === "template") {
      if (c === "\\") {
        i++;
        continue;
      }
      const fecha = estado === "simples" ? "'" : estado === "dupla" ? '"' : "`";
      if (c === fecha) estado = "codigo";
      continue;
    }
    if (c === "/" && d === "/") {
      estado = "linha";
      i++;
      continue;
    }
    if (c === "/" && d === "*") {
      estado = "bloco";
      i++;
      continue;
    }
    if (c === "'") {
      estado = "simples";
      continue;
    }
    if (c === '"') {
      estado = "dupla";
      continue;
    }
    if (c === "`") {
      estado = "template";
      continue;
    }
    if (c === "{") profundidade++;
    if (c === "}") {
      profundidade--;
      if (profundidade === 0) return src.slice(cab.index, i + 1);
    }
  }
  throw new Error("função sem fechamento: " + nome);
}

function trecho(src, de, ate) {
  const a = src.indexOf(de);
  const b = a < 0 ? -1 : src.indexOf(ate, a + de.length);
  if (a < 0 || b < 0) throw new Error("marcador mudou: '" + de + "' ... '" + ate + "'");
  return src.slice(a, b);
}

function constSeta(src, nome) {
  const m = new RegExp("const\\s+" + nome + "\\s*=.*").exec(src);
  if (!m) throw new Error("const não encontrada (marcador mudou?): " + nome);
  return m[0];
}

/* Remove comentários de bloco e de linha (para asserções de fonte não
   casarem com a explicação histórica nos comentários). */
function semComentarios(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");
}

/* firebase-sync.js: trecho real de pedaços, dentro de um IIFE próprio (as
   var do sync têm o mesmo nome das const do app). db/hooks ficam globais
   na fixture, como no fechamento do IIFE original. */
function codigoSync() {
  const bloco = [
    extrairFuncao(syncSrc, "normalizeMime"),
    trecho(syncSrc, "var VIDEO_CHUNK_CHARS", "var retryTimer = null"),
  ].join("\n");
  return (
    "(function () {\n" +
    bloco +
    "\nwindow.__sync = { VIDEO_CHUNK_CHARS, VIDEO_CHUNK_BYTES, " +
    "VIDEO_MAX_CHUNKS, VIDEO_MAX_BYTES, VIDEO_MIMES, chunkId, videoChunkCount, pedacoVideoB64, " +
    "base64ParaBytes, videoManifestoOk, montarVideo, enviarChunksVideo, apagarChunksVideo };\n})();"
  );
}

/* app.js: helpers de que o bloco v70 depende + o bloco v70 inteiro. */
function codigoApp() {
  return [
    constSeta(appSrc, "SAFE_IMG_RE"),
    constSeta(appSrc, "safeImgUrl"),
    extrairFuncao(appSrc, "erroLocal"),
    extrairFuncao(appSrc, "freeCanvas"),
    extrairFuncao(appSrc, "canvasToJpeg"),
    constSeta(appSrc, "THUMB_MAX_CHARS"),
    extrairFuncao(appSrc, "cleanMime"),
    trecho(appSrc, "const VIDEO_MAX_MS", "/* ---------------- Datas / filtros"),
    // v75: videoBox usa o coração dos dois toques (definido junto da curtida)
    extrairFuncao(appSrc, "likeBurstEl"),
    extrairFuncao(appSrc, "showLikeBurst"),
    extrairFuncao(appSrc, "doubleTapLike"),
    "function vibrate(){} function toggleLike(){}",
  ].join("\n");
}

async function abrir(page) {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.goto("/quality-tests/v70-video-fixture.html");
  await page.addScriptTag({ content: codigoSync() });
  await page.addScriptTag({ content: codigoApp() });
  expect(erros, "erro ao injetar código real").toEqual([]);
  return erros;
}

/* Vídeo sintético; devolve false (e o teste pula com motivo) se o
   Chromium da VM não gravar webm. */
async function semGravador(page) {
  return !(await page.evaluate(() => window.__suportaGravar()));
}

test("guarda: marcadores do app e do sync existem", () => {
  expect(() => codigoSync()).not.toThrow();
  expect(() => codigoApp()).not.toThrow();
  for (const nome of [
    "chunkId",
    "videoChunkCount",
    "erroVideo",
    "pedacoVideoB64",
    "base64ParaBytes",
    "videoManifestoOk",
    "montarVideo",
    "comPrazoSync",
    "chunksRef",
    "enviarChunksVideo",
    "apagarChunksVideo",
    "baixarVideo",
  ]) {
    expect(() => extrairFuncao(syncSrc, nome), "firebase-sync.js: " + nome).not.toThrow();
  }
  for (const nome of [
    "fmtDur",
    "durFalada",
    "sondarVideo",
    "videoRecusado",
    "videoPassaDireto",
    "capaDoVideo",
    "luminanciaMedia",
    "pausarVideos",
    "videoBox",
    "toggleBoxVideo",
    "ensureVideoBlob",
    "mensagemErroVideo",
  ]) {
    expect(() => extrairFuncao(appSrc, nome), "app.js: " + nome).not.toThrow();
  }
});

test("1. pedaços: ida e volta idêntica (embaralhado/duplicado) e falhas nomeadas", async ({ page }) => {
  await abrir(page);
  const r = await page.evaluate(async () => {
    const S = window.__sync;
    const C = S.VIDEO_CHUNK_BYTES;
    const embaralhar = (arr, semente) => {
      const a = arr.slice();
      const rnd = window.__bytes(a.length * 4 + 4, semente);
      for (let i = a.length - 1; i > 0; i--) {
        const j = (rnd[i * 4] | (rnd[i * 4 + 1] << 8)) % (i + 1);
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    };
    async function docsDe(blob) {
      const n = S.videoChunkCount(blob.size),
        docs = [];
      for (let i = 0; i < n; i++) {
        docs.push({ id: S.chunkId(i), idx: i, data: await S.pedacoVideoB64(blob, i), author: "Lenara", createdAt: 1 });
      }
      return docs;
    }
    const tamanhos = [1, C - 1, C, C + 1, 1500000, Math.round(C * 3.5), S.VIDEO_MAX_BYTES];
    const ida = [];
    for (const [k, n] of tamanhos.entries()) {
      const bytes = window.__bytes(n, 70 + k);
      const blob = new Blob([bytes], { type: "video/mp4" });
      const docs = await docsDe(blob);
      const comDup = embaralhar(docs.concat(docs.slice(0, 1)), 7 + k); // embaralhado + 1 duplicado
      const volta = S.montarVideo(comDup, docs.length, n, "video/mp4");
      ida.push({
        n,
        pedacos: docs.length,
        tamanhoVolta: volta.size,
        tipo: volta.type,
        igual: (await window.__sha(bytes)) === (await window.__sha(await volta.arrayBuffer())),
      });
    }
    const erro = (fn) => {
      try {
        fn();
        return null;
      } catch (e) {
        return { code: e.code, idx: e.idx, msg: e.message };
      }
    };
    const n = 1500000;
    const docs = await docsDe(new Blob([window.__bytes(n, 99)]));
    const falta = erro(() =>
      S.montarVideo(
        embaralhar(
          docs.filter((d) => d.idx !== 1),
          3,
        ),
        3,
        n,
        "video/mp4",
      ),
    );
    const corrompido = erro(() =>
      S.montarVideo(
        docs.map((d) => (d.idx === 1 ? { ...d, data: "!!!!" + d.data.slice(4) } : d)),
        3,
        n,
        "video/mp4",
      ),
    );
    const curto = erro(() =>
      S.montarVideo(
        docs.map((d) => (d.idx === 0 ? { ...d, data: d.data.slice(0, 400) } : d)),
        3,
        n,
        "video/mp4",
      ),
    );
    const idTrocado = erro(() =>
      S.montarVideo(
        docs.map((d) => (d.idx === 2 ? { ...d, id: "9999" } : d)),
        3,
        n,
        "video/mp4",
      ),
    );
    const tamanho = erro(() => S.montarVideo(docs, 3, n + 1, "video/mp4"));
    const mime = erro(() => S.montarVideo(docs, 3, n, "video/quicktime"));
    const manifesto = erro(() => S.montarVideo(docs, 21, n, "video/webm"));
    const comCodecs = S.montarVideo(docs, 3, n, "video/webm;codecs=vp8").type;
    return { ida, falta, corrompido, curto, idTrocado, tamanho, mime, manifesto, comCodecs };
  });
  for (const caso of r.ida) {
    expect(caso.igual, "bytes diferentes após remontar " + caso.n + " bytes").toBe(true);
    expect(caso.tamanhoVolta).toBe(caso.n);
    expect(caso.tipo).toBe("video/mp4");
    expect(caso.pedacos).toBe(Math.ceil(caso.n / 600000));
  }
  expect(r.falta).toMatchObject({ code: "video/chunk-faltando", idx: 1 });
  expect(r.corrompido).toMatchObject({ code: "video/chunk-corrompido", idx: 1 });
  expect(r.curto).toMatchObject({ code: "video/chunk-corrompido", idx: 0 });
  // id do doc que não bate com o índice é descartado → pedaço faltando (nomeado)
  expect(r.idTrocado).toMatchObject({ code: "video/chunk-faltando", idx: 2 });
  expect(r.tamanho).toMatchObject({ code: "video/tamanho" });
  expect(r.mime).toMatchObject({ code: "video/mime" });
  expect(r.manifesto).toMatchObject({ code: "video/manifesto" });
  expect(r.comCodecs).toBe("video/webm");
});

test("2. pior caso: 12 MB = 20 pedaços, cada doc < 1 MiB e data ≤ 800000; 12 MB+1 fora", async ({ page }) => {
  await abrir(page);
  const r = await page.evaluate(async () => {
    const S = window.__sync;
    const blob = new Blob([window.__bytes(S.VIDEO_MAX_BYTES, 12)], { type: "video/mp4" });
    const n = S.videoChunkCount(blob.size);
    let maiorDoc = 0,
      maiorData = 0,
      multiplo4 = true;
    for (let i = 0; i < n; i++) {
      const data = await S.pedacoVideoB64(blob, i);
      const doc = { id: S.chunkId(i), idx: i, data, author: "Lenara", createdAt: Date.now() };
      maiorDoc = Math.max(maiorDoc, new Blob([JSON.stringify(doc)]).size);
      maiorData = Math.max(maiorData, data.length);
      if (data.length % 4) multiplo4 = false;
    }
    const manifesto = (videoChunks, fileSize) =>
      S.videoManifestoOk({
        mediaType: "video",
        deleted: false,
        videoReady: true,
        mime: "video/mp4",
        videoChunks,
        fileSize,
      });
    return {
      consts: {
        chars: S.VIDEO_CHUNK_CHARS,
        bytes: S.VIDEO_CHUNK_BYTES,
        max: S.VIDEO_MAX_CHUNKS,
        maxBytes: S.VIDEO_MAX_BYTES,
      },
      n,
      maiorDoc,
      maiorData,
      multiplo4,
      nMais1: S.videoChunkCount(S.VIDEO_MAX_BYTES + 1),
      ids: [S.chunkId(0), S.chunkId(9), S.chunkId(19)],
      manifesto12: manifesto(20, S.VIDEO_MAX_BYTES),
      manifesto12mais1: manifesto(21, S.VIDEO_MAX_BYTES + 1),
      manifestoContagemErrada: manifesto(3, 1500000 + 600000),
      manifestoMov: S.videoManifestoOk({
        mediaType: "video",
        videoReady: true,
        mime: "video/quicktime",
        videoChunks: 1,
        fileSize: 10,
      }),
      manifestoNaoPronto: S.videoManifestoOk({
        mediaType: "video",
        videoReady: false,
        mime: "video/mp4",
        videoChunks: 1,
        fileSize: 10,
      }),
    };
  });
  expect(r.consts).toEqual({ chars: 800000, bytes: 600000, max: 20, maxBytes: 12000000 });
  expect((r.consts.chars / 4) * 3).toBe(r.consts.bytes);
  expect(r.n).toBe(20);
  expect(r.maiorData).toBeLessThanOrEqual(800000);
  expect(r.multiplo4).toBe(true);
  expect(r.maiorDoc, "doc de pedaço no pior caso tem de caber em 1 MiB").toBeLessThan(1048576);
  expect(r.maiorDoc + 1024, "folga para o overhead do Firestore").toBeLessThan(1048576);
  expect(r.nMais1).toBe(21);
  expect(r.ids).toEqual(["0000", "0009", "0019"]);
  expect(r.manifesto12).toBe(true);
  expect(r.manifesto12mais1).toBe(false);
  expect(r.manifestoContagemErrada).toBe(false);
  expect(r.manifestoMov).toBe(false);
  expect(r.manifestoNaoPronto).toBe(false);
});

test("3. capa: sondarVideo dá duração, dimensões e JPEG não-preto dentro do teto", async ({ page }) => {
  await abrir(page);
  test.skip(
    await semGravador(page),
    "Chromium sem MediaRecorder/captureStream webm: não dá para gerar o vídeo sintético",
  );
  const r = await page.evaluate(async () => {
    const file = await window.__gerarVideo(2000, 300); // 0,3 s preto, depois colorido
    const info = await sondarVideo(file);
    const img = new Image();
    await new Promise((ok, falha) => {
      img.onload = ok;
      img.onerror = falha;
      img.src = info.thumb;
    });
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext("2d").drawImage(img, 0, 0);
    return {
      durationMs: info.durationMs,
      width: info.width,
      height: info.height,
      thumbIni: info.thumb.slice(0, 23),
      thumbLen: info.thumb.length,
      tetoApp: THUMB_MAX_CHARS,
      lum: luminanciaMedia(c),
      capaW: img.naturalWidth,
      capaH: img.naturalHeight,
      recusado: videoRecusado(file, info),
      tamanho: file.size,
    };
  });
  expect(r.durationMs).toBeGreaterThan(1500);
  expect(r.durationMs).toBeLessThan(2800);
  expect(r.width).toBeGreaterThan(0);
  expect(r.height).toBeGreaterThan(0);
  expect(r.thumbIni).toBe("data:image/jpeg;base64,");
  expect(r.thumbLen).toBeLessThanOrEqual(60000);
  expect(r.thumbLen).toBeLessThanOrEqual(r.tetoApp);
  expect(r.lum, "capa saiu preta (pegou o 1º quadro?)").toBeGreaterThan(18);
  // proporção da capa = proporção do vídeo (320×240)
  expect(Math.abs(r.capaW / r.capaH - r.width / r.height)).toBeLessThan(0.02);
  expect(r.recusado).toBeNull();
});

test("4. play/pause: tocar o 2º vídeo pausa o 1º (um por vez)", async ({ page }) => {
  test.setTimeout(45000);
  await abrir(page);
  test.skip(
    await semGravador(page),
    "Chromium sem MediaRecorder/captureStream webm: não dá para gerar o vídeo sintético",
  );
  await page.evaluate(async () => {
    const file = await window.__gerarVideo(5000, 0);
    const caixa = document.getElementById("videos");
    for (const id of ["v1", "v2"]) {
      const p = { id, author: "Vitor", caption: "", thumb: "", durationMs: 5000, blob: file, mediaType: "video" };
      items.push(p);
      const box = videoBox(p);
      box.id = "box-" + id;
      caixa.appendChild(box);
    }
  });
  // estrutura do card antes de tocar: capa + botão com rótulo pt-BR, sem <video>
  const estrutura = await page.evaluate(() => {
    const b = document.getElementById("box-v1");
    return {
      filhos: [...b.children].map((e) => e.tagName.toLowerCase() + "." + e.className),
      rotulo: b.querySelector(".video-play").getAttribute("aria-label"),
      temVideo: !!b.querySelector("video"),
    };
  });
  expect(estrutura.filhos).toEqual([
    "img.video-poster",
    "button.video-play",
    "span.video-duration",
    "span.video-status",
    "span.like-burst", // v75: coração dos dois toques
  ]);
  expect(estrutura.rotulo).toMatch(/^Tocar vídeo de Vitor, 5 segundos$/);
  expect(estrutura.temVideo).toBe(false);

  const estado = () =>
    page.evaluate(() =>
      ["box-v1", "box-v2"].map((id) => {
        const v = document.querySelector("#" + id + " video");
        return v ? { paused: v.paused, ended: v.ended, t: v.currentTime } : null;
      }),
    );
  await page.locator("#box-v1 .video-play").click();
  await expect
    .poll(async () => (await estado())[0]?.paused === false && (await estado())[0].t > 0, { timeout: 8000 })
    .toBe(true);
  await page.locator("#box-v2 .video-play").click();
  // 2º tocando de verdade (tempo andando e evento "play" já aplicado no rótulo)
  await expect
    .poll(async () => (await estado())[1]?.paused === false && (await estado())[1].t > 0, { timeout: 8000 })
    .toBe(true);
  await expect(page.locator("#box-v2 .video-play")).toHaveAttribute("aria-label", "Pausar vídeo");
  const [v1, v2] = await estado();
  expect(v1.paused, "1º vídeo continuou tocando junto com o 2º").toBe(true);
  expect(v1.ended, "1º parou por ter acabado, não por pausarVideos").toBe(false);
  expect(v2.paused).toBe(false);
  await expect(page.locator("#box-v1 .video-play")).toHaveAttribute("aria-label", /^Tocar vídeo de Vitor/);
  // tocar de novo no 2º (no vídeo: tocando, o botão fica sem pointer-events) pausa
  await page.locator("#box-v2").click();
  await expect.poll(async () => (await estado())[1].paused, { timeout: 4000 }).toBe(true);
});

test("5. acima do limite: recusado antes de qualquer escrita", async ({ page }) => {
  await abrir(page);
  const r = await page.evaluate(async () => {
    const S = window.__sync;
    const f = new File([new Uint8Array(10)], "x.mp4", { type: "video/mp4" });
    const longo = videoRecusado(f, { durationMs: 61000 });
    const noLimite = videoRecusado(f, { durationMs: 60000 });
    const vazio = videoRecusado(new File([], "v.mp4", { type: "video/mp4" }), { durationMs: 1000 });
    const passaDiretoGrande = videoPassaDireto({ type: "video/mp4", size: VIDEO_MAX_BYTES + 1 }, { durationMs: 1000 });
    const passaDiretoOk = videoPassaDireto(
      { type: "video/mp4;codecs=avc1", size: VIDEO_MAX_BYTES },
      { durationMs: 60000 },
    );
    const passaDiretoMov = videoPassaDireto({ type: "video/quicktime", size: 1000 }, { durationMs: 1000 });

    const mock = window.__mockDb();
    db = mock;
    let salvou = 0;
    hooks = {
      saveItem: async () => {
        salvou++;
      },
      getItems: () => [],
    };
    const item = {
      id: "grande",
      author: "Vitor",
      createdAt: 1,
      blob: new Blob([new Uint8Array(S.VIDEO_MAX_BYTES + 1)]),
    };
    let erro = null;
    try {
      await S.enviarChunksVideo(
        item,
        "photos",
        () => true,
        () => false,
      );
    } catch (e) {
      erro = { code: e.code, msg: e.message };
    }
    return {
      longo,
      noLimite,
      vazio,
      passaDiretoGrande,
      passaDiretoOk,
      passaDiretoMov,
      erro,
      sets: mock.log.sets.length,
      salvou,
      idbPuts: window.__idbPuts,
      msgTooLarge: mensagemErroVideo({ code: "local/too-large" }),
    };
  });
  expect(r.longo).toContain("1:01");
  expect(r.longo).toContain("Nada foi publicado");
  expect(r.longo).toContain("60 segundos");
  expect(r.noLimite).toBeNull();
  expect(r.vazio).toContain("nada foi publicado");
  expect(r.passaDiretoGrande, "acima de 12 MB não pode subir original").toBe(false);
  expect(r.passaDiretoOk).toBe(true);
  expect(r.passaDiretoMov).toBe(false);
  expect(r.erro).toMatchObject({ code: "local/too-large" });
  expect(r.erro.msg).toContain("12 MB");
  expect(r.sets, "nenhum pedaço pode ter sido gravado").toBe(0);
  expect(r.salvou).toBe(0);
  expect(r.idbPuts).toBe(0);
  expect(r.msgTooLarge).toContain("12 MB");
});

test("6. exclusão sem órfão: apagarChunksVideo remove todos os pedaços enviados", async ({ page }) => {
  await abrir(page);
  const r = await page.evaluate(async () => {
    const S = window.__sync;
    const mock = window.__mockDb();
    db = mock;
    hooks = { saveItem: async () => {}, getItems: () => [] };
    const resultados = {};
    for (const [col, id, n] of [
      ["photos", "vid-feed", 1500000],
      ["chat", "vid-chat", 700000],
    ]) {
      const item = {
        id,
        author: "Lenara",
        createdAt: 5,
        blob: new Blob([window.__bytes(n, 6)], { type: "video/webm" }),
      };
      const etapa = await S.enviarChunksVideo(
        item,
        col,
        () => true,
        () => false,
      );
      const antes = mock.chunksDe(col, id).length;
      const apagados = await S.apagarChunksVideo(col, id, item.videoChunks);
      resultados[col] = { etapa, antes, apagados, depois: mock.chunksDe(col, id).length, chunks: item.videoChunks };
    }
    // sem batch(): cai no delete um a um, mesmo resultado
    const semBatch = window.__mockDb();
    delete semBatch.batch;
    db = semBatch;
    const it = { id: "vid-2", author: "Vitor", createdAt: 5, blob: new Blob([window.__bytes(1300000, 8)]) };
    await S.enviarChunksVideo(
      it,
      "photos",
      () => true,
      () => false,
    );
    await S.apagarChunksVideo("photos", "vid-2", it.videoChunks);
    // n nunca passa do teto (nada de 500 deletes por engano)
    const teto = window.__mockDb();
    db = teto;
    const nTeto = await S.apagarChunksVideo("photos", "x", 999);
    return {
      resultados,
      semBatchResta: semBatch.chunksDe("photos", "vid-2").length,
      nTeto,
      commits: mock.log.commits,
      docsTotal: mock.docs.size,
    };
  });
  expect(r.resultados.photos).toEqual({ etapa: "ok", antes: 3, apagados: 3, depois: 0, chunks: 3 });
  expect(r.resultados.chat).toEqual({ etapa: "ok", antes: 2, apagados: 2, depois: 0, chunks: 2 });
  expect(r.commits).toBe(2);
  expect(r.docsTotal, "sobrou doc de pedaço órfão no mock").toBe(0);
  expect(r.semBatchResta).toBe(0);
  expect(r.nTeto).toBe(20);
});

test("7. fila não trava: cede a vez após 1 pedaço e retoma sem reenviar", async ({ page }) => {
  await abrir(page);
  const r = await page.evaluate(async () => {
    const S = window.__sync;
    const mock = window.__mockDb();
    db = mock;
    const salvos = [];
    hooks = {
      saveItem: async (i) => {
        salvos.push(i.videoUploaded);
      },
      getItems: () => [],
    };
    const bytes = window.__bytes(1500000, 77);
    const item = { id: "vid-fila", author: "Vitor", createdAt: 9, blob: new Blob([bytes], { type: "video/mp4" }) };
    let perguntas = 0;
    const r1 = await S.enviarChunksVideo(
      item,
      "photos",
      () => true,
      () => {
        perguntas++;
        return true;
      },
    );
    const depois1 = { uploaded: item.videoUploaded, sets: mock.log.sets.length, chunks: item.videoChunks };
    const r2 = await S.enviarChunksVideo(
      item,
      "photos",
      () => true,
      () => false,
    );
    const porIdx = {};
    mock.log.sets.forEach((s) => {
      porIdx[s.idx] = (porIdx[s.idx] || 0) + 1;
    });
    // remonta pelo que está no mock: o vídeo inteiro chegou
    const docs = mock.chunksDe("photos", "vid-fila").map((k) => mock.docs.get(k));
    const volta = S.montarVideo(docs, item.videoChunks, item.fileSize, "video/mp4");
    const igual = (await window.__sha(bytes)) === (await window.__sha(await volta.arrayBuffer()));
    // sessão trocou: para sem gravar; item apagado no meio: "excluido"
    const m2 = window.__mockDb();
    db = m2;
    const it2 = { id: "vid-s", author: "Vitor", createdAt: 9, blob: new Blob([window.__bytes(700000, 3)]) };
    const r3 = await S.enviarChunksVideo(
      it2,
      "photos",
      () => false,
      () => false,
    );
    const it3 = {
      id: "vid-x",
      author: "Vitor",
      createdAt: 9,
      deleted: true,
      blob: new Blob([window.__bytes(700000, 4)]),
    };
    const r4 = await S.enviarChunksVideo(
      it3,
      "photos",
      () => true,
      () => false,
    );
    // doc enviado tem exatamente as chaves da regra
    const chaves = Object.keys(docs[0]).sort();
    return {
      r1,
      depois1,
      perguntas,
      r2,
      final: item.videoUploaded,
      porIdx,
      salvos,
      igual,
      r3,
      r4,
      setsM2: m2.log.sets.length,
      chaves,
    };
  });
  expect(r.r1).toBe("pausado");
  expect(r.depois1).toEqual({ uploaded: 1, sets: 1, chunks: 3 });
  expect(r.perguntas).toBe(1);
  expect(r.r2).toBe("ok");
  expect(r.final).toBe(3);
  expect(r.porIdx, "pedaço reenviado na retomada").toEqual({ 0: 1, 1: 1, 2: 1 });
  expect(r.salvos).toEqual([1, 2, 3]);
  expect(r.igual).toBe(true);
  expect(r.r3).toBe("sessao");
  expect(r.r4).toBe("excluido");
  expect(r.setsM2).toBe(0);
  expect(r.chaves).toEqual(["author", "createdAt", "data", "id", "idx"]);
});

test("8a. estáticos: regras com chunks, hasOnly e mime de vídeo", () => {
  for (const col of ["photos/{itemId}", "chat/{messageId}"]) {
    expect(rulesSrc, "firestore.rules sem match /" + col + "/chunks/{chunkId}").toContain(
      "match /" + col + "/chunks/{chunkId}",
    );
  }
  expect(rulesSrc).toMatch(/hasOnly\(\[\s*'id',\s*'idx',\s*'data',\s*'author',\s*'createdAt'\s*\]\)/);
  for (const fn of ["videoOk", "videoManifestoOk", "chunkOk", "chunkImutavel", "intOk"]) {
    expect(rulesSrc, "firestore.rules sem function " + fn).toMatch(new RegExp("function\\s+" + fn + "\\s*\\("));
  }
  expect(rulesSrc).toMatch(/enumOk\('mediaType',\s*\[[^\]]*'video'[^\]]*\]\)/);
  expect(rulesSrc).toContain("video/(mp4|webm)");
  // teto da regra = constantes do sync (800000 chars, idx 0..19)
  expect(rulesSrc).toMatch(/s\.size\(\)\s*<=\s*800000/);
  expect(rulesSrc).toMatch(/i\s*<=\s*19/);
  // pai continua só com exclusão lógica; delete só nos pedaços
  const fotos = trecho(rulesSrc, "match /photos/{itemId} {", "match /chat/{messageId} {");
  expect(fotos).toContain("allow delete: if false;");
});

test("8b. estáticos: inputs aceitam vídeo, players e CSP media-src blob:", () => {
  const html = ler("app/index.html");
  const tag = (id) => {
    const m = new RegExp('<[^>]*\\bid="' + id + '"[^>]*>').exec(html);
    return m ? m[0] : "";
  };
  const accept = (id) => (/accept="([^"]*)"/.exec(tag(id)) || [])[1] || "";
  const faltando = [];
  for (const id of [
    "galleryInput",
    "filmInput",
    "storyGalleryInput",
    "chatGalleryInput",
    "chatFileInput",
    "lbVideo",
    "chatVideo",
    "publishProgress",
    "publishCancelBtn",
  ]) {
    if (!tag(id)) faltando.push(id);
  }
  expect(faltando, "app/index.html sem os ids: " + faltando.join(", ")).toEqual([]);
  for (const id of ["galleryInput", "storyGalleryInput", "chatGalleryInput", "chatFileInput", "filmInput"]) {
    expect(accept(id), "#" + id + " não aceita video/*").toContain("video/*");
  }
  expect(accept("galleryInput")).toContain("image/*");
  expect(tag("filmInput"), "#filmInput sem capture").toMatch(/capture="environment"/);
  for (const id of ["lbVideo", "chatVideo"]) {
    expect(tag(id), "#" + id + " precisa ser <video>").toMatch(/^<video\b/);
    expect(tag(id), "#" + id + " sem playsinline (iPhone abriria tela cheia)").toMatch(/playsinline/);
    expect(tag(id), "#" + id + " sem autoplay").not.toMatch(/\bautoplay\b/);
  }
  const csp = (/media-src([^;"]*)/.exec(html) || [])[1];
  expect(csp, "CSP sem media-src").toBeTruthy();
  expect(csp, "CSP media-src sem blob:").toMatch(/(^|\s)blob:(\s|$)/);
});

test("8c. estáticos: constantes iguais entre app e sync; flush sem atalho localOnly", async ({ page }) => {
  const num = (src, re) => {
    const m = re.exec(src);
    return m ? m[1] : null;
  };
  expect(num(appSrc, /const\s+VIDEO_CHUNK_BYTES\s*=\s*(\d+)/)).toBe("600000");
  expect(num(appSrc, /const\s+VIDEO_MAX_CHUNKS\s*=\s*(\d+)/)).toBe("20");
  expect(num(syncSrc, /var\s+VIDEO_CHUNK_CHARS\s*=\s*(\d+)/)).toBe("800000");
  expect(num(syncSrc, /var\s+VIDEO_MAX_CHUNKS\s*=\s*(\d+)/)).toBe("20");
  expect(num(appSrc, /const\s+VIDEO_MAX_MS\s*=\s*(\d+)/)).toBe("60000");
  // valores efetivos (expressões avaliadas) batem dos dois lados
  await abrir(page);
  const v = await page.evaluate(() => ({
    app: [VIDEO_CHUNK_BYTES, VIDEO_MAX_CHUNKS, VIDEO_MAX_BYTES],
    sync: [window.__sync.VIDEO_CHUNK_BYTES, window.__sync.VIDEO_MAX_CHUNKS, window.__sync.VIDEO_MAX_BYTES],
  }));
  expect(v.app).toEqual([600000, 20, 12000000]);
  expect(v.sync).toEqual(v.app);

  const flush = semComentarios(extrairFuncao(syncSrc, "flush"));
  expect(flush, "flush() ainda trata localOnly (vídeo não sairia do aparelho)").not.toMatch(/localOnly/);
  expect(flush).toContain("enviarChunksVideo(");
  expect(flush).toContain("apagarChunksVideo(");
  expect(semComentarios(syncSrc), "firebase-sync.js ainda marca localOnly").not.toMatch(/\blocalOnly\s*[:=]/);
  expect(appSrc).not.toContain("Vídeo ainda não sincroniza");
  expect(semComentarios(appSrc), "app.js ainda marca vídeo como localOnly").not.toMatch(/\blocalOnly\s*[:=]\s*true/);
});
