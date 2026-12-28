// v90 — buquê de girassóis de pontinhos no app todo (ordem do Vitor:
// "Quero que o app todo tenha EXATAMENTE ESSA ANIMAÇÃO") + tela cheia
// especial com etiqueta "Para Lenara", frases e código rolando.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const EMAIL_OK = "autorizado@fixture.invalid";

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
  await expect(page.locator("#authGate")).toBeVisible();
  await expect.poll(() => page.evaluate(() => typeof window.onAuth)).toBe("function");
  return erros;
}

async function destrancar(page) {
  await page.evaluate((e) => window.onAuth(e, true), EMAIL_OK);
  await expect(page.locator("#gateEnterBtn")).toBeVisible();
  await page.locator("#gateEnterBtn").click();
  await expect(page.locator("body")).not.toHaveClass(/locked/);
  await page.waitForTimeout(400);
}

test("bump v98 consistente e buque no precache (v90 atualizado na v90)", () => {
  for (const f of ["app/index.html", "index.html", "sw.js", "manifest.webmanifest", "app.js", "firebase-sync.js"]) {
    expect(ler(f), f).not.toContain("?v=89");
    expect(ler(f), f).toMatch(/v98|v=98/);
  }
  expect(ler("sw.js")).toContain('const CACHE = "galeria-lenara-v98"');
  expect(ler("sw.js")).toContain("./buque.css?v=98");
  expect(ler("sw.js")).toContain("./buque.js?v=98");
  expect(ler("app/index.html")).toContain("versão v98");
  expect(ler("app/index.html")).toContain("../buque.js?v=98");
});

test("ambiente no app todo: canvas fixo, sem bloquear toque, login intacto", async ({ page }) => {
  const erros = await abrir(page);
  const canvas = page.locator("#buqueCanvas");
  await expect(canvas).toHaveCount(1);
  const estilo = await canvas.evaluate((e) => {
    const cs = getComputedStyle(e);
    return { pos: cs.position, toque: cs.pointerEvents, opacidade: Number(cs.opacity) };
  });
  expect(estilo.pos).toBe("fixed");
  expect(estilo.toque).toBe("none");
  const caixa = await canvas.boundingBox();
  expect(caixa.width).toBeGreaterThanOrEqual(390);
  expect(caixa.height).toBeGreaterThanOrEqual(844);
  expect(estilo.opacidade).toBeGreaterThan(0.35); /* v90: mais discreto, atrás do conteúdo */
  expect(estilo.opacidade).toBeLessThan(0.92);
  const estado = await page.evaluate(() => window.GaleriaBuque.estado());
  expect(estado.ligado).toBe(true);
  expect(estado.particulas).toBeGreaterThan(800);
  await expect(page.locator("#gateLoginBtn")).toBeVisible();
  expect(erros).toEqual([]);
});

test("botão 🌻 abre tela cheia com etiqueta/frases/código, Esc fecha e devolve foco", async ({ page }) => {
  const erros = await abrir(page);
  await destrancar(page);
  const btn = page.locator("#buqueBtn");
  await expect(btn).toBeVisible();
  const box = await btn.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  await btn.click();
  const overlay = page.locator(".buque-overlay");
  await expect(overlay).toBeVisible();
  await expect(overlay).toHaveAttribute("aria-modal", "true");
  await expect(page.locator(".buque-etiqueta")).toContainText("Para Lenara");
  await expect(page.locator(".buque-frase").first()).toContainText("Flores de verdade murcham");
  await expect(page.locator(".buque-codigo")).toBeHidden(); // v97: código decorativo fora da cena
  await expect(page.locator(".buque-fechar")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(overlay).toBeHidden();
  await expect(btn).toBeFocused();
  expect(erros).toEqual([]);
});

test("interruptor Buquê desliga ambiente, persiste e religa", async ({ page }) => {
  await abrir(page);
  await destrancar(page);
  await page.evaluate(() => document.getElementById("prefBuque").click());
  await expect(page.locator("html")).toHaveAttribute("data-buque", "off");
  await expect(page.locator("#buqueCanvas")).toBeHidden();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await expect(page.locator("html")).toHaveAttribute("data-buque", "off");
  await page.evaluate(() => document.getElementById("prefBuque").click());
  await expect(page.locator("html")).toHaveAttribute("data-buque", "on");
  await expect(page.locator("#buqueCanvas")).toBeVisible();
});

test("reduced-motion: quadro estático, textos visíveis na tela cheia", async ({ page }) => {
  await abrir(page, { reducedMotion: true });
  const estado = await page.evaluate(() => window.GaleriaBuque.estado());
  expect(estado.reduzido).toBe(true);
  expect(estado.ambienteRodando).toBe(false);
  await destrancar(page);
  await page.locator("#buqueBtn").click();
  await expect(page.locator(".buque-etiqueta")).toHaveClass(/visivel/);
  await expect(page.locator(".buque-frase-2")).toHaveClass(/visivel/);
});

for (const escuro of [false, true]) {
  test(`axe tela cheia buquê ${escuro ? "escuro" : "claro"} sem crítico/sério`, async ({ page }) => {
    await abrir(page, { escuro });
    await destrancar(page);
    await page.locator("#buqueBtn").click();
    await expect(page.locator(".buque-overlay")).toBeVisible();
    const res = await new AxeBuilder({ page }).include(".buque-overlay").analyze();
    const graves = res.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(graves).toEqual([]);
  });
}
