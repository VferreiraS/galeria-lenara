// v91 — aba só de animações na tela cheia do buquê (ordem do Vitor:
// as 7 animações do Instagram recriadas com código próprio).
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const IDS = ["girassol", "ascii", "fogos", "flores", "lavanda", "onda", "jardim"];

async function abrir(page, { escuro = false, reducedMotion = false } = {}) {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    return route.abort();
  });
  if (reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
  if (escuro) await page.addInitScript(() => localStorage.setItem("galeria-prefs", JSON.stringify({ dark: true })));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await expect.poll(() => page.evaluate(() => typeof window.onAuth)).toBe("function");
  await page.evaluate(() => window.onAuth("autorizado@fixture.invalid", true));
  await expect(page.locator("#gateEnterBtn")).toBeVisible();
  await page.locator("#gateEnterBtn").click();
  await expect(page.locator("body")).not.toHaveClass(/locked/);
  await page.waitForTimeout(400);
  return erros;
}

async function pixelsColoridos(page, seletor) {
  return page.evaluate((sel) => {
    const c = document.querySelector(sel);
    if (!c || c.hidden) return -1;
    const ctx = c.getContext("2d");
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 16) {
      if (d[i + 3] > 0 && (d[i] + d[i + 1] + d[i + 2]) > 90) n++;
    }
    return n;
  }, seletor);
}

test("bump v99 consistente e animacoes no precache", () => {
  for (const f of ["app/index.html", "index.html", "sw.js", "manifest.webmanifest", "app.js", "firebase-sync.js"]) {
    expect(ler(f), f).not.toContain("?v=91");
    expect(ler(f), f).toMatch(/v99|v=99/);
  }
  expect(ler("sw.js")).toContain('const CACHE = "galeria-lenara-v99"');
  expect(ler("sw.js")).toContain("./animacoes.css?v=99");
  expect(ler("sw.js")).toContain("./animacoes.js?v=99");
  expect(ler("app/index.html")).toContain("versão v99");
  expect(ler("app/index.html")).toContain("../animacoes.js?v=99");
  /* sem conteúdo de terceiros: nada de vídeo/áudio/título com copyright */
  const fonte = ler("animacoes.js");
  for (const proibido of ["tameimpala", "arcticmonkeys", "One More Hour", "Do I Wanna Know", "diamondart", "worldsinwaveforms", "arpita", "srii_tech", ".innerHTML"]) {
    expect(fonte.toLowerCase(), proibido).not.toContain(proibido.toLowerCase());
  }
});

test("aba abre no buquê com seletor das 7 animações, alvos 44px+", async ({ page }) => {
  const erros = await abrir(page);
  await page.locator("#buqueBtn").click();
  await expect(page.locator(".buque-overlay")).toBeVisible();
  const chips = page.locator(".anim-chip");
  await expect(chips).toHaveCount(7);
  for (let i = 0; i < 7; i++) {
    const box = await chips.nth(i).boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await expect(page.locator('.anim-chip[data-anim="girassol"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".buque-etiqueta")).toBeVisible();
  const lista = await page.evaluate(() => window.GaleriaAnimacoes.lista());
  expect(lista).toEqual(IDS);
  expect(erros).toEqual([]);
});

test("cada animação desenha de verdade (canvas não-vazio) e troca limpa", async ({ page }) => {
  const erros = await abrir(page);
  await page.locator("#buqueBtn").click();
  for (const id of IDS.slice(1)) {
    await page.locator('.anim-chip[data-anim="' + id + '"]').click();
    await expect(page.locator('.anim-chip[data-anim="' + id + '"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".anim-canvas")).toBeVisible();
    await expect(page.locator(".buque-etiqueta")).toBeHidden();
    await page.waitForTimeout(id === "fogos" ? 2600 : 1900);
    const n = await pixelsColoridos(page, ".anim-canvas");
    expect(n, id).toBeGreaterThan(240);
    const estado = await page.evaluate(() => window.GaleriaAnimacoes.estado());
    expect(estado.atual).toBe(id);
    expect(estado.rodando).toBe(true);
  }
  /* volta ao buquê: canvas dele visível, o da aba escondido */
  await page.locator('.anim-chip[data-anim="girassol"]').click();
  await expect(page.locator(".anim-canvas")).toBeHidden();
  await expect(page.locator(".buque-etiqueta")).toBeVisible();
  await page.waitForTimeout(1600);
  expect(await pixelsColoridos(page, ".buque-overlay > canvas")).toBeGreaterThan(120);
  expect(erros).toEqual([]);
});

test("setas trocam, repetir reinicia, Esc fecha e para o motor", async ({ page }) => {
  await abrir(page);
  await page.locator("#buqueBtn").click();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => page.evaluate(() => window.GaleriaAnimacoes.atual())).toBe("ascii");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => page.evaluate(() => window.GaleriaAnimacoes.atual())).toBe("girassol");
  await page.locator('.anim-chip[data-anim="jardim"]').click();
  await page.waitForTimeout(700);
  await page.locator(".buque-repetir").click();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.GaleriaAnimacoes.estado().rodando)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.locator(".buque-overlay")).toBeHidden();
  expect(await page.evaluate(() => window.GaleriaAnimacoes.estado().rodando)).toBe(false);
  /* reabrir mantém a última animação escolhida */
  await page.locator("#buqueBtn").click();
  await expect.poll(() => page.evaluate(() => window.GaleriaAnimacoes.atual())).toBe("jardim");
  await expect(page.locator(".anim-canvas")).toBeVisible();
});

test("reduced-motion: quadro estático desenhado, sem loop", async ({ page }) => {
  await abrir(page, { reducedMotion: true });
  await page.locator("#buqueBtn").click();
  for (const id of ["ascii", "lavanda", "jardim"]) {
    await page.locator('.anim-chip[data-anim="' + id + '"]').click();
    await page.waitForTimeout(350);
    expect(await page.evaluate(() => window.GaleriaAnimacoes.estado().rodando)).toBe(false);
    expect(await pixelsColoridos(page, ".anim-canvas"), id).toBeGreaterThan(240);
  }
});

for (const escuro of [false, true]) {
  test(`axe aba de animações ${escuro ? "escuro" : "claro"} sem crítico/sério`, async ({ page }) => {
    await abrir(page, { escuro });
    await page.locator("#buqueBtn").click();
    await page.locator('.anim-chip[data-anim="flores"]').click();
    await expect(page.locator(".buque-overlay")).toBeVisible();
    const res = await new AxeBuilder({ page }).include(".buque-overlay").analyze();
    const graves = res.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(graves).toEqual([]);
  });
}
