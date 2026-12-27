// v95 · Frente 3 — GIFs (Wikimedia Commons sem chave) + figurinhas
// locais originais no chat. O módulo ainda não está no index.html
// (integração é da montagem): o spec injeta gifs.js/gifs.css na
// página real /app/ e mocka a API do Commons e os thumbs — nada de
// rede externa de verdade, nenhum dado do casal.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// A CSP (meta no app/index.html + vercel.json) ainda não libera o
// Commons — a montagem acrescenta os hosts (ver frente3-gifs.md).
// bypassCSP simula a CSP já integrada; sem ele o fetch mockado é
// bloqueado pela política atual, como aconteceria em produção.
test.use({ bypassCSP: true });

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const GIF_1PX = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

const MOCK_COMMONS = {
  query: {
    pages: {
      1: {
        index: 1, title: "File:Animated Heart.gif",
        imageinfo: [{
          mime: "image/gif", size: 3000000,
          thumburl: "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/62/Animated_Heart.gif/330px-Animated_Heart.gif?utm_source=commons",
          url: "https://upload.wikimedia.org/wikipedia/commons/6/62/Animated_Heart.gif",
          descriptionurl: "https://commons.wikimedia.org/wiki/File:Animated_Heart.gif",
          extmetadata: {
            LicenseShortName: { value: "CC BY-SA 4.0" },
            Artist: { value: "<a href=\"https://example.invalid\">Autora Exemplo</a>" }
          }
        }]
      },
      2: {
        index: 2, title: "File:Heart photo.jpg",
        imageinfo: [{
          mime: "image/jpeg",
          thumburl: "https://thumb.wikimedia.org/x/330px-Heart_photo.jpg",
          url: "https://upload.wikimedia.org/x/Heart_photo.jpg",
          descriptionurl: "https://commons.wikimedia.org/wiki/File:Heart_photo.jpg",
          extmetadata: {}
        }]
      },
      3: {
        index: 3, title: "File:Heart-beat.gif",
        imageinfo: [{
          mime: "image/gif", size: 9458,
          thumburl: "https://upload.wikimedia.org/wikipedia/commons/5/50/Heart-beat.gif",
          url: "https://upload.wikimedia.org/wikipedia/commons/5/50/Heart-beat.gif",
          descriptionurl: "https://commons.wikimedia.org/wiki/File:Heart-beat.gif",
          extmetadata: { LicenseShortName: { value: "Public domain" } }
        }]
      },
      4: {
        index: 4, title: "File:Malicioso.gif",
        imageinfo: [{
          mime: "image/gif",
          thumburl: "https://evil.example.invalid/330px-Malicioso.gif",
          url: "https://evil.example.invalid/Malicioso.gif",
          descriptionurl: "https://evil.example.invalid/",
          extmetadata: {}
        }]
      }
    }
  }
};

async function abrirChat(page, { gifGrande = false } = {}) {
  const erros = [];
  const buscas = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url)
      || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    if (url.startsWith("https://commons.wikimedia.org/w/api.php")) {
      buscas.push(url);
      return route.fulfill({ contentType: "application/json", body: JSON.stringify(MOCK_COMMONS) });
    }
    if (/^https:\/\/(thumb|upload)\.wikimedia\.org\//.test(url)) {
      return route.fulfill({
        contentType: "image/gif",
        body: gifGrande ? Buffer.alloc(700 * 1024, 1) : GIF_1PX
      });
    }
    return route.abort();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await expect.poll(() => page.evaluate(() => typeof window.onAuth)).toBe("function");
  await page.evaluate((e) => window.onAuth(e, true), "autorizado@fixture.invalid");
  await expect(page.locator("#gateEnterBtn")).toBeVisible({ timeout: 15000 });
  await page.evaluate(() => document.getElementById("gateEnterBtn").click());
  await expect(page.locator("body")).not.toHaveClass(/locked/);
  await page.addStyleTag({ url: "/gifs.css" });
  await page.addScriptTag({ url: "/gifs.js" });
  await page.evaluate(() => document.getElementById("tabChat").click());
  await expect(page.locator("#chatPanel")).toBeVisible({ timeout: 15000 });
  await page.evaluate(() => {
    window.__changes = [];
    document.addEventListener("change", (e) => {
      if (e.target && e.target.id === "chatGalleryInput") {
        window.__changes.push([...e.target.files]
          .map((f) => ({ name: f.name, type: f.type, size: f.size })));
      }
    }, true);
  });
  return { erros, buscas };
}

test("estático: sem innerHTML, sem chave, hosts e CSP documentados", () => {
  const js = ler("gifs.js");
  const css = ler("gifs.css");
  expect(js).not.toMatch(/\.innerHTML\s*=/);
  expect(js.toLowerCase()).not.toContain("tenor.googleapis");
  expect(js.toLowerCase()).not.toContain("api.giphy");
  expect(js).not.toMatch(/api[_-]?key\s*[:=]\s*["'][^"']+["']/i);
  expect(js).toContain("commons.wikimedia.org/w/api.php");
  expect(js).toContain("thumb.wikimedia.org");
  expect(js).toContain("upload.wikimedia.org");
  expect(js).toContain("chatGalleryInput");
  expect(js).toContain("captureStream");
  expect(js).toContain("MediaRecorder");
  expect(css).toContain("min-height: 44px");
  expect(css).toContain("prefers-reduced-motion");
  expect(css).toContain('html[data-theme="dark"]');
});

test("painel abre/fecha, botão GIF no menu do ＋, 5 figurinhas", async ({ page }) => {
  const { erros } = await abrirChat(page);
  const btn = page.locator("#chatGifBtn");
  await expect(page.locator("#chatAttachMenu #chatGifBtn")).toHaveCount(1);
  await page.locator("#chatAttachBtn").click();
  await expect(btn).toBeVisible();
  await expect(btn).toContainText("GIF");
  await btn.click();
  await expect(page.locator("#chatGifPanel")).toBeVisible();
  await expect(btn).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".gif-fig")).toHaveCount(5);
  await expect(page.locator(".gif-fig-canvas")).toHaveCount(5);
  await expect(page.locator(".gif-chip")).toHaveCount(6);
  const estado = await page.evaluate(() => window.GaleriaGifs.estado());
  expect(estado.aberto).toBe(true);
  expect(estado.fonte).toBe("wikimedia-commons");
  expect(estado.tenor).toBe(false);
  expect(estado.figurinhas).toEqual(["girassol", "coracao", "fogos", "lua", "buque"]);
  await page.keyboard.press("Escape");
  await expect(page.locator("#chatGifPanel")).toBeHidden();
  await expect(btn).toHaveAttribute("aria-expanded", "false");
  expect(erros, erros.join(" | ")).toEqual([]);
});

test("busca Commons mockada: filtra só GIF de host permitido + crédito", async ({ page }) => {
  const { buscas } = await abrirChat(page);
  await page.locator("#chatAttachBtn").click(); await page.locator("#chatGifBtn").click();
  // 4 resultados no mock, só 2 GIFs em host permitido sobrevivem
  await expect(page.locator(".gif-card")).toHaveCount(2);
  await expect(page.locator(".gif-status")).toContainText("Wikimedia Commons");
  const primeiro = page.locator(".gif-card").first();
  await expect(primeiro.locator(".gif-titulo")).toHaveCount(0); // v97 crédito 1 linha
  await expect(primeiro.locator(".gif-licenca")).toContainText("Autora Exemplo");
  await expect(primeiro.locator(".gif-licenca")).toContainText("CC BY-SA 4.0");
  await expect(primeiro.locator(".gif-fonte"))
    .toHaveAttribute("href", "https://commons.wikimedia.org/wiki/File:Animated_Heart.gif");
  const src = await primeiro.locator(".gif-img").getAttribute("src");
  expect(src).not.toContain("utm_");
  // chip Girassol busca em inglês (acha mais no Commons)
  await page.locator(".gif-chip", { hasText: "Girassol" }).click();
  await expect.poll(() => buscas.some((u) => u.includes("sunflower"))).toBe(true);
  await expect(page.locator(".gif-card")).toHaveCount(2);
});

test("tocar no GIF dispara change em #chatGalleryInput com File gif", async ({ page }) => {
  await abrirChat(page);
  await page.locator("#chatAttachBtn").click(); await page.locator("#chatGifBtn").click();
  await expect(page.locator(".gif-card")).toHaveCount(2);
  await page.locator(".gif-card").first().locator(".gif-enviar").click();
  await expect.poll(() => page.evaluate(() => window.__changes.length)).toBe(1);
  const changes = await page.evaluate(() => window.__changes);
  expect(changes[0]).toHaveLength(1);
  expect(changes[0][0].type).toBe("image/gif");
  expect(changes[0][0].name).toMatch(/\.gif$/);
  expect(changes[0][0].size).toBeGreaterThan(0);
  const estado = await page.evaluate(() => window.GaleriaGifs.estado());
  expect(estado.ultimoArquivo.tipo).toBe("image/gif");
  expect(estado.aberto).toBe(false); // painel fecha ao enviar
});

test("GIF grande demais: mensagem clara e nada é enviado", async ({ page }) => {
  await abrirChat(page, { gifGrande: true });
  await page.locator("#chatAttachBtn").click(); await page.locator("#chatGifBtn").click();
  await expect(page.locator(".gif-card")).toHaveCount(2);
  await page.locator(".gif-card").first().locator(".gif-enviar").click();
  await expect(page.locator(".gif-status")).toContainText("grande demais");
  await expect(page.locator(".gif-status")).toContainText("650 KB");
  expect(await page.evaluate(() => window.__changes.length)).toBe(0);
  await expect(page.locator("#chatGifPanel")).toBeVisible();
});

test("figurinha gera arquivo animado (vídeo) ou PNG e dispara change", async ({ page }) => {
  test.setTimeout(30000);
  await abrirChat(page);
  await page.locator("#chatAttachBtn").click(); await page.locator("#chatGifBtn").click();
  await page.locator(".gif-fig", { hasText: "Coração" }).first().click();
  await expect.poll(() => page.evaluate(() => window.__changes.length),
    { timeout: 15000 }).toBe(1);
  const changes = await page.evaluate(() => window.__changes);
  expect(changes[0][0].name).toMatch(/^figurinha-coracao\.(mp4|webm|png)$/);
  expect(["video/mp4", "video/webm", "image/png"]).toContain(changes[0][0].type);
  expect(changes[0][0].size).toBeGreaterThan(1000);
});
