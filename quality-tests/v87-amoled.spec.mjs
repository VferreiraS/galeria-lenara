// v90 — AMOLED: tema escuro e landing em preto puro #000 (fundos
// computados rgb(0,0,0) sem gradiente), claro inalterado, Natal v86
// removido na v93, theme-color #000000 no escuro / #14264c no claro.
// Manifest mantém background #232325/theme #14264c de propósito:
// splash casa com o canto do ícone e o claro não muda (frente 3).
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const EMAIL_OK = "autorizado@fixture.invalid";
const PRETO = "rgb(0, 0, 0)";

async function abrir(page, { escuro = false } = {}) {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    return route.abort();
  });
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
  await expect(page.locator("#authGate")).toBeHidden();
  await page.waitForTimeout(400);
}

function fundos(page, seletores) {
  return page.evaluate((sels) => Object.fromEntries(sels.map((s) => {
    const el = document.querySelector(s);
    if (!el) return [s, null];
    const cs = getComputedStyle(el);
    return [s, { cor: cs.backgroundColor, imagem: cs.backgroundImage, display: cs.display }];
  })), seletores);
}
function expectPretoPuro(mapa, seletores) {
  for (const s of seletores) {
    expect(mapa[s], s + " existe").not.toBeNull();
    expect(mapa[s].cor, s + " backgroundColor").toBe(PRETO);
    expect(mapa[s].imagem, s + " sem gradiente por cima").toBe("none");
  }
}
const metaTheme = (page) =>
  page.evaluate(() => document.querySelector('meta[name="theme-color"]').content);

test("bump v97 consistente e precache", () => {
  for (const f of ["app/index.html", "index.html", "sw.js", "manifest.webmanifest", "app.js", "firebase-sync.js"]) {
    expect(ler(f), f).not.toContain("?v=87");
    expect(ler(f), f).toMatch(/v97|v=97/);
  }
  expect(ler("sw.js")).toContain('const CACHE = "galeria-lenara-v97"');
  for (const a of ["./styles.css?v=97", "./landing.css?v=97"])
    expect(ler("sw.js")).toContain(a);
  expect(ler("app/index.html")).toContain("versão v97");
  // CSP: hash do script inline de tema acompanha o #000000 (3 lugares)
  const hash = "sha256-B4XpE6M1JUUsPD9EyaWdZ6X1V+JK43+ZRuMKya++iI4=";
  expect(ler("app/index.html")).toContain(hash);
  expect(ler("vercel.json").split(hash).length - 1).toBe(2);
});

test("escuro: gate preto puro nos 5 estilos de entrada + theme-color #000000", async ({ page }) => {
  const erros = await abrir(page, { escuro: true });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await metaTheme(page)).toBe("#000000");
  for (const estilo of ["split", "minimal", "glass", "social", "creative"]) {
    await page.evaluate((e) => document.querySelector(`[data-gate-style-option="${e}"]`).click(), estilo);
    await page.waitForTimeout(150);
    expectPretoPuro(await fundos(page, ["html", "body", "#authGate"]), ["html", "body", "#authGate"]);
  }
  expect(erros).toEqual([]);
});

test("escuro: feed, topbar e nav pretos puros após Entrar", async ({ page }) => {
  const erros = await abrir(page, { escuro: true });
  await destrancar(page);
  const sels = ["body", "#main", "#gallery", ".topbar", ".bottom-nav"];
  expectPretoPuro(await fundos(page, sels), sels);
  const sky = (await fundos(page, [".sky"]))[".sky"];
  expect(sky.display === "none" || (sky.cor === PRETO && sky.imagem === "none"),
    ".sky não pode repintar o feed de azul: " + JSON.stringify(sky)).toBe(true);
  expect(await metaTheme(page)).toBe("#000000");
  expect(erros).toEqual([]);
});

test("claro inalterado: azul-noite v86, meta #14264c, nada preto", async ({ page }) => {
  const erros = await abrir(page);
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
  expect(await metaTheme(page)).toBe("#14264c");
  const gate = await fundos(page, ["body"]);
  expect(gate.body.imagem).toContain("linear-gradient");
  expect(gate.body.imagem).toContain("rgb(29, 58, 116)");
  await destrancar(page);
  const f = await fundos(page, ["body", ".topbar", ".bottom-nav"]);
  expect(f.body.cor).toBe("rgb(20, 38, 76)");
  expect(f.body.imagem).toBe("none");
  expect(f[".topbar"].cor).not.toBe(PRETO);
  expect(f[".bottom-nav"].cor).not.toBe(PRETO);
  expect(erros).toEqual([]);
});

test("interruptor #prefDark: liga/desliga, theme-color acompanha e persiste", async ({ page }) => {
  await abrir(page);
  const alternar = () => page.evaluate(() => document.getElementById("prefDark").click());
  await alternar();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await metaTheme(page)).toBe("#000000");
  expectPretoPuro(await fundos(page, ["body"]), ["body"]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await metaTheme(page)).toBe("#000000");
  // abrir Configurações sincroniza o checkbox (openCfg/applyDarkMode)
  await page.evaluate(() => { document.getElementById("prefDark").checked = true; });
  await alternar();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
  expect(await metaTheme(page)).toBe("#14264c");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
  expect(await metaTheme(page)).toBe("#14264c");
});

test("sem Natal no escuro (v93) e fundo continua preto puro", async ({ page }) => {
  const erros = await abrir(page, { escuro: true });
  await expect(page.locator("html")).not.toHaveAttribute("data-natal", "on");
  await expect(page.locator(".natal-pisca .natal-lampada")).toHaveCount(0);
  await expect(page.locator(".natal-arvore-btn")).toHaveCount(0);
  await expect(page.locator("#prefNatal")).toHaveCount(0);
  expectPretoPuro(await fundos(page, ["body", "#authGate"]), ["body", "#authGate"]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await expect(page.locator(".natal-arvore-btn")).toHaveCount(0);
  expectPretoPuro(await fundos(page, ["body", "#authGate"]), ["body", "#authGate"]);
  expect(erros).toEqual([]);
});

test("landing AMOLED: body preto puro e theme-color #000000", async ({ page }) => {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    return route.abort();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(600);
  expectPretoPuro(await fundos(page, ["body"]), ["body"]);
  expect(await metaTheme(page)).toBe("#000000");
});

for (const escuro of [false, true]) {
  test(`axe gate ${escuro ? "escuro AMOLED" : "claro"} sem crítico/sério`, async ({ page }) => {
    await abrir(page, { escuro });
    const res = await new AxeBuilder({ page }).include("#authGate").analyze();
    const graves = res.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(graves, JSON.stringify(graves.map((v) => [v.id, v.nodes.map((n) => n.target)]))).toEqual([]);
  });
}

test("axe topbar/nav no escuro AMOLED sem crítico/sério", async ({ page }) => {
  await abrir(page, { escuro: true });
  await destrancar(page);
  for (const s of [".topbar", ".bottom-nav"]) {
    const res = await new AxeBuilder({ page }).include(s).analyze();
    const graves = res.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(graves, s).toEqual([]);
  }
});
