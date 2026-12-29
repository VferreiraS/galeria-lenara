// v75 — dois toques curte igual Instagram (foto, carrossel e vídeo do
// feed; coração grande animado; já curtido não descurte nem duplica).
// Rodar isolado: npx playwright test -c playwright.quality.config.mjs quality-tests/v75-dois-toques.spec.mjs
//
// Como funciona: a fixture NÃO replica o app. Este spec lê app.js e
// injeta os trechos reais (curtida + coração, videoBox, postCard,
// carrossel, postActions). Só login, Firebase, IndexedDB e
// notificações são stubs — nenhum dado real, nenhuma rede.
// Não cobre: lightbox/story (handlers no init do app, conferidos por
// guarda de fonte), Safari/iOS, PWA instalada nem os celulares reais.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appSrc = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const cssSrc = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
const appHtml = fs.readFileSync(path.join(ROOT, "app", "index.html"), "utf8");

function trecho(de, ate) {
  const a = appSrc.indexOf(de), b = a < 0 ? -1 : appSrc.indexOf(ate, a + de.length);
  if (a < 0 || b < 0) throw new Error("marcador do app.js mudou: '" + de + "' ... '" + ate + "'");
  return appSrc.slice(a, b);
}

const CODIGO = [
  trecho("const likesFor", "/* v60: desempate"),
  trecho("function favSet", "const myLike"),
  trecho("const myLike", "/* v60: comentário"),
  trecho("const tapRegistry", "function videoBox(p, likePost)"),
  trecho("function videoBox(p, likePost)", "async function toggleBoxVideo"),
  trecho("function feedAspect(box, img)", "function renderStories()"),
  trecho("function carouselEl(p)", "var carouselResizeBound"),
  trecho("function postActions(p, opts) {", "/* ---------------- Poesias 365"),
].join("\n");

async function abrir(page, { reducedMotion = false } = {}) {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  if (reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/quality-tests/v75-dois-toques-fixture.html");
  await page.addScriptTag({ content: CODIGO });
  await page.evaluate(() => {
    const foto = (cor) => {
      const c = document.createElement("canvas"); c.width = 1080; c.height = 1350;
      const x = c.getContext("2d"); x.fillStyle = cor; x.fillRect(0, 0, 1080, 1350);
      x.fillStyle = "#fff"; x.font = "90px sans-serif"; x.fillText("🌻", 450, 700);
      return c.toDataURL("image/jpeg", 0.9);
    };
    const base = { author: "Lenara", caption: "Foto fictícia", date: "2026-12-23", createdAt: Date.now() };
    const fotoPost = { ...base, id: "foto1", type: "photo", dataUrl: foto("#2e5aa8") };
    const videoPost = {
      ...base, id: "video1", type: "photo", mediaType: "video",
      thumb: foto("#8a5a10"), dataUrl: "", durationMs: 5000,
    };
    const slide1 = { ...base, id: "slide1", type: "photo", dataUrl: foto("#3d7a3d"), carouselId: "car1", carouselIndex: 0 };
    const slide2 = { ...base, id: "slide2", type: "photo", dataUrl: foto("#7a3d6e"), carouselId: "car1", carouselIndex: 1 };
    const carrossel = { ...slide1, _slides: [slide1, slide2] };
    items = [fotoPost, videoPost, slide1, slide2];
    const g = document.getElementById("gallery");
    for (const [id, p] of [["cardFoto", fotoPost], ["cardVideo", videoPost], ["cardCarrossel", carrossel]]) {
      const card = postCard(p); card.id = id; g.appendChild(card);
    }
  });
  expect(erros, "erro ao injetar código real").toEqual([]);
  return erros;
}

const estado = (page) => page.evaluate(() => ({
  likes: items.filter((i) => i.type === "like" && !i.deleted).map((i) => i.targetId),
  notify: window.__notify,
  flush: window.__flush,
  lightbox: window.__lightbox.slice(),
  videoToggles: window.__videoToggles,
}));

test("guarda: coração no feed/lightbox/story e handlers de dois toques existem", () => {
  expect(appSrc).toContain("function doubleTapLike(post, burst)");
  expect(appSrc).toContain('burst.textContent = "❤️"');
  expect(appSrc).toContain('doubleTapLike(likePost || p, burst)');
  expect(appSrc).toContain('doubleTapLike(storyList[storyIndex], $("storyBurst"))');
  expect(appSrc).toContain('doubleTapLike(atual && atual.carouselId ? groupOf(atual)[0] : atual, $("lbBurst"))');
  expect(appHtml).toContain('id="lbBurst" class="like-burst"');
  expect(appHtml).toContain('id="storyBurst" class="like-burst"');
  expect(cssSrc).toContain(".like-burst.show{animation:burst");
  expect(cssSrc).toContain("@media (prefers-reduced-motion:reduce){.like-burst.show{opacity:1}}");
});

test("foto: um toque não curte e abre; dois toques curte com coração; repetir não descurte nem duplica", async ({ page }) => {
  await abrir(page);
  const media = page.locator("#cardFoto .post-media");
  await media.click();
  await page.waitForTimeout(500);
  let e = await estado(page);
  expect(e.likes).toEqual([]);
  expect(e.lightbox).toEqual(["foto1"]);

  await media.dblclick();
  await expect(media.locator(".like-burst")).toHaveClass(/show/);
  await expect(media.locator(".like-burst")).toHaveText("❤️");
  e = await estado(page);
  expect(e.likes).toEqual(["foto1"]);
  expect(e.notify).toBe(1);
  expect(e.flush).toBe(1);

  await media.dblclick();
  await expect(media.locator(".like-burst")).toHaveClass(/show/);
  e = await estado(page);
  expect(e.likes).toEqual(["foto1"]); // não descurtiu, não duplicou
  expect(e.notify).toBe(1); // sem notificação duplicada
});

test("vídeo: um toque toca/pausa sem curtir; dois toques curte sem tocar/pausar", async ({ page }) => {
  await abrir(page);
  const box = page.locator("#cardVideo .video-box");
  await box.click();
  await page.waitForTimeout(500);
  let e = await estado(page);
  expect(e.videoToggles).toBe(1);
  expect(e.likes).toEqual([]);

  await box.dblclick();
  await expect(box.locator(".like-burst")).toHaveClass(/show/);
  await page.waitForTimeout(500);
  e = await estado(page);
  expect(e.likes).toEqual(["video1"]);
  expect(e.videoToggles).toBe(1); // dois toques não deram play/pause
  expect(e.notify).toBe(1);
});

test("carrossel: dois toques na foto curte a publicação (grupo)", async ({ page }) => {
  await abrir(page);
  await page.locator("#cardCarrossel .carousel-slide:first-child img").dblclick();
  await expect(page.locator("#cardCarrossel .like-burst")).toHaveClass(/show/);
  const e = await estado(page);
  expect(e.likes).toEqual(["slide1"]);
  expect(e.notify).toBe(1);
});

test("botão 🌻 continua curtindo e descurtindo", async ({ page }) => {
  await abrir(page);
  const btn = page.locator("#cardFoto .post-actions .action-btn").first();
  await btn.click();
  await expect.poll(async () => (await estado(page)).likes).toEqual(["foto1"]);
  await btn.click();
  await expect.poll(async () => (await estado(page)).likes).toEqual([]);
});

test("prefers-reduced-motion: coração aparece parado, sem animação", async ({ page }) => {
  await abrir(page, { reducedMotion: true });
  const media = page.locator("#cardFoto .post-media");
  await media.dblclick();
  const burst = media.locator(".like-burst");
  await expect(burst).toHaveClass(/show/);
  const opacidade = await burst.evaluate((el) => getComputedStyle(el).opacity);
  expect(Number(opacidade)).toBe(1);
  expect((await estado(page)).likes).toEqual(["foto1"]);
});
