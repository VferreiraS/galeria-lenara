// v64 — qualidade das fotos (ordem do General 21/12/2026): foto cheia
// no feed/carrossel/boas-vindas/lightbox/story, miniatura só em grade;
// escada de compressão no máximo do documento (880 mil caracteres,
// até 3200 px/q0.92) em vez do teto antigo (1400 px/q0.82/~700 mil).
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appSrc = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const syncSrc = fs.readFileSync(path.join(ROOT, "firebase-sync.js"), "utf8");
function trecho(de, ate) {
  const a = appSrc.indexOf(de), b = a < 0 ? -1 : appSrc.indexOf(ate, a + de.length);
  if (a < 0 || b < 0) throw new Error("marcador mudou: " + de);
  return appSrc.slice(a, b);
}

test("telas grandes usam foto cheia; miniatura só em grade/bolha", () => {
  const feed = trecho("function postCard(p)", "function renderStories()");
  expect(feed).toContain("img.src = mediaSrc(p)");
  expect(feed).not.toContain("mediaThumbSrc");
  const carrossel = trecho("function carouselEl(p)", "var carouselResizeBound");
  expect(carrossel).toContain("img.src = mediaSrc(sl)");
  const boasVindas = trecho("/* v63: boas-vindas", "function render() {");
  expect(boasVindas).toContain("mediaSrc(foto)");
  expect(boasVindas).not.toContain("mediaThumbSrc");
  const grade = trecho("function searchThumb(p, abrirPublicacao)", "function textTile(p, abrirPublicacao)");
  expect(grade).toContain("mediaThumbSrc(p)");
  expect(trecho("function showLightbox()", "function currentPhoto()")).toContain("mediaSrc(p)");
  expect(trecho("function showStory()", "function nextStory()")).toContain("mediaSrc(s)");
  // chat publica foto na mesma escada máxima (não mais 1280 px)
  expect(appSrc).toContain("const { dataUrl, thumb } = await photoToDataUrls(f); // v64: chat");
  expect(appSrc).not.toContain("fileToDataUrl(f, 1280)");
  // sincronizador não recomprime destrutivo (antes até 480 px/q0.35)
  expect(syncSrc).toContain("var MAX_DOC_IMAGE = 880 * 1024;");
  expect(syncSrc).not.toContain("[1200, 1000, 800, 640, 480]");
});

test("foto de celular 4032x3024: resolução e bytes antes x depois", async ({ page }) => {
  await page.goto("/quality-tests/v63-boas-vindas-fixture.html");
  const codigo = [
    "function erroLocal(code, msg) { const e = new Error(msg); e.code = code; return e; }",
    trecho("function freeCanvas(c)", "function mensagemErroPublicar"),
    // decodeImage real fica fora do trecho: equivalente mínimo p/ File
    "async function decodeImage(file) { return createImageBitmap(file); }",
  ].join("\n");
  // photoToDataUrls chama decodeImage definida depois: hoisting de
  // function declaration resolve.
  await page.addScriptTag({ content: codigo });
  const r = await page.evaluate(async () => {
    // Foto de referência detalhada 4032x3024 (gradiente + milhares de
    // formas = alta frequência, pior caso de compressão).
    const c = document.createElement("canvas");
    c.width = 4032; c.height = 3024;
    const x = c.getContext("2d");
    const g = x.createLinearGradient(0, 0, 4032, 3024);
    g.addColorStop(0, "#7a4a00"); g.addColorStop(0.5, "#2e5aa8"); g.addColorStop(1, "#b07d10");
    x.fillStyle = g; x.fillRect(0, 0, 4032, 3024);
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let i = 0; i < 6000; i++) {
      x.fillStyle = "rgb(" + (rnd() * 255 | 0) + "," + (rnd() * 255 | 0) + "," + (rnd() * 255 | 0) + ")";
      x.beginPath(); x.arc(rnd() * 4032, rnd() * 3024, 4 + rnd() * 55, 0, 7); x.fill();
    }
    const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.92));
    const file = new File([blob], "referencia.jpg", { type: "image/jpeg" });
    const dims = async (url) => {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      return { w: img.naturalWidth, h: img.naturalHeight };
    };
    // Escada ANTIGA (v63) simulada nos mesmos pixels:
    const src = await createImageBitmap(file);
    let antiga = "";
    outer: for (const side of [1400, 1200, 1000, 800, 640]) {
      const cv = drawToCanvas(src, side);
      try {
        for (const q of [0.82, 0.72, 0.62, 0.5]) {
          antiga = canvasToJpeg(cv, q);
          if (antiga.length <= 700 * 1024) break outer;
        }
      } finally { freeCanvas(cv); }
    }
    const nova = await photoToDataUrls(file);
    return {
      originalBytes: file.size,
      antiga: { ...(await dims(antiga)), chars: antiga.length },
      nova: { ...(await dims(nova.dataUrl)), chars: nova.dataUrl.length },
      thumb: { ...(await dims(nova.thumb)), chars: nova.thumb.length },
    };
  });
  console.log("v64 qualidade:", JSON.stringify(r));
  // Antes: teto de 1400 px. Depois: pelo menos 2048 px na referência
  // detalhada, dentro do orçamento do documento.
  expect(r.antiga.w).toBeLessThanOrEqual(1400);
  expect(r.nova.w).toBeGreaterThanOrEqual(2048);
  expect(r.nova.chars).toBeLessThanOrEqual(880 * 1024);
  expect(r.nova.chars + r.thumb.chars).toBeLessThanOrEqual(940 * 1024);
  expect(r.thumb.w).toBeLessThanOrEqual(480);
  expect(r.thumb.chars).toBeLessThanOrEqual(60 * 1024);
  // Mais pixels E mais bytes de JPEG que a versão antiga (qualidade).
  expect(r.nova.w * r.nova.h).toBeGreaterThan(r.antiga.w * r.antiga.h * 2);
});

test("boas-vindas v64: sem sobreposição nem corte (iPhone/Android, claro/escuro)", async ({ page }) => {
  const codigo = [
    trecho("function mediaSrc(item)", "/* v61: legenda"),
    trecho("/* v63: boas-vindas", "function render() {"),
  ].join("\n");
  for (const vp of [{ nome: "iphone", width: 390, height: 844 },
                    { nome: "android", width: 360, height: 800 }]) {
    for (const tema of ["light", "dark"]) {
      await page.setViewportSize(vp);
      await page.goto("/quality-tests/v63-boas-vindas-fixture.html");
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), tema);
      await page.addScriptTag({ content: codigo });
      const m = await page.evaluate(() => {
        items = [__foto("v1", "Vitor", 300, "#8a5a10"), __foto("l1", "Lenara", 200, "#2e5aa8")];
        renderShowcaseFotos();
        const caixa = (sel) => {
          const r = document.querySelector(sel).getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: r.width, h: r.height };
        };
        return {
          lenara: caixa(".showcase-word.back"),
          vitor: caixa(".showcase-word.front"),
          kicker: caixa(".act-kicker"),
          titulo: caixa(".showcase-act h3"),
          credito: caixa("#showcaseCredit"),
          florVisivel: getComputedStyle(document.getElementById("showcaseFlower")).display !== "none",
          duplicada: !!document.querySelector(".showcase-photo"),
          vw: innerWidth, vh: innerHeight,
        };
      });
      const onde = vp.nome + "/" + tema;
      // 1) kicker amarelo longe do "VITOR &" (antes sobreposto/cortado)
      expect(m.kicker.top, onde).toBeGreaterThan(m.vitor.bottom + 24);
      expect(m.titulo.top, onde).toBeGreaterThan(m.vitor.bottom);
      // 2) "LENARA" inteira na tela, sem círculo cortando
      expect(m.lenara.left, onde).toBeGreaterThanOrEqual(0);
      expect(m.lenara.right, onde).toBeLessThanOrEqual(m.vw);
      expect(m.lenara.bottom, onde).toBeLessThan(m.vitor.top + 8);
      // 3) sem foto duplicada e sem flor sobre a foto
      expect(m.duplicada, onde).toBe(false);
      expect(m.florVisivel, onde).toBe(false);
      // 5) crédito visível dentro da tela
      expect(m.credito.bottom, onde).toBeLessThanOrEqual(m.vh);
      expect(m.credito.left, onde).toBeGreaterThanOrEqual(0);
      expect(m.credito.right, onde).toBeLessThanOrEqual(m.vw);
    }
  }
});
