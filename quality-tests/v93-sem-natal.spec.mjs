// v93 — sem enfeites de Natal (ordem do Vitor 26/12/2026): nada de
// pisca-pisca, árvore, guirlanda, trenó, neve, saudação/cartão nem
// interruptor Natal; AMOLED, buquê e animações seguem intactos.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const EMAIL_OK = "autorizado@fixture.invalid";
const SELETORES_NATAL = [
  "#natalRoot", ".natal-root", ".natal-pisca", ".natal-lampada",
  ".natal-arvore-btn", ".natal-guirlanda-topo", ".natal-treno",
  ".natal-neve-canvas", "#natalSaudacao", "#natalCard",
  "#prefNatal", ".natal-toggle", ".natal-toggle-nota",
];

async function abrir(page, { escuro = false, natalAntigo = false } = {}) {
  const erros = [];
  const pedidos = [];
  page.on("pageerror", (e) => erros.push(e.message));
  page.on("request", (r) => pedidos.push(r.url()));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    return route.abort();
  });
  if (escuro) await page.addInitScript(() => localStorage.setItem("galeria-prefs", JSON.stringify({ dark: true })));
  if (natalAntigo) await page.addInitScript(() => localStorage.setItem("galeria-natal", "on"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await expect(page.locator("#authGate")).toBeVisible();
  await expect.poll(() => page.evaluate(() => typeof window.onAuth)).toBe("function");
  return { erros, pedidos };
}

async function destrancar(page) {
  await page.evaluate((e) => window.onAuth(e, true), EMAIL_OK);
  await expect(page.locator("#gateEnterBtn")).toBeVisible();
  await page.locator("#gateEnterBtn").click();
  await expect(page.locator("body")).not.toHaveClass(/locked/);
  await expect(page.locator("#authGate")).toBeHidden();
  await page.waitForTimeout(400);
}

async function expectSemNatal(page) {
  await expect(page.locator("html")).not.toHaveAttribute("data-natal", "on");
  for (const sel of SELETORES_NATAL)
    await expect(page.locator(sel), sel).toHaveCount(0);
  const sobras = await page.evaluate(() => ({
    classes: document.querySelectorAll('[class*="natal"]').length,
    api: typeof window.GaleriaNatal,
    texto: /Feliz Natal|panetone|🎄/.test(document.body.innerText),
  }));
  expect(sobras).toEqual({ classes: 0, api: "undefined", texto: false });
}

test("bump v99 consistente, natal fora do precache e do repo", () => {
  for (const f of ["app/index.html", "index.html", "sw.js", "manifest.webmanifest", "app.js", "firebase-sync.js"]) {
    expect(ler(f), f).not.toContain("?v=92");
    expect(ler(f), f).toMatch(/v99|v=99/);
  }
  expect(ler("sw.js")).toContain('const CACHE = "galeria-lenara-v99"');
  expect(ler("app/index.html")).toContain("versão v99");
  for (const f of ["app/index.html", "index.html", "sw.js", "styles.css"]) {
    expect(ler(f), f).not.toContain("natal.css");
    expect(ler(f), f).not.toContain("natal.js");
    expect(ler(f), f).not.toContain("prefNatal");
    expect(ler(f), f).not.toContain("data-natal");
  }
  expect(ler("styles.css")).not.toContain("natal-");
  for (const f of []) {
  }
  expect(fs.existsSync(path.join(ROOT, "natal.js"))).toBe(false);
  expect(fs.existsSync(path.join(ROOT, "natal.css"))).toBe(false);
  // o que fica continua no precache
  for (const a of ["./styles.css?v=99", "./buque.css?v=99", "./buque.js?v=99", "./animacoes.css?v=99", "./animacoes.js?v=99"])
    expect(ler("sw.js")).toContain(a);
});

test("gate sem Natal: sem pisca/árvore/guirlanda/trenó/neve/saudação, login intacto", async ({ page }) => {
  const { erros, pedidos } = await abrir(page);
  await expectSemNatal(page);
  await expect(page.locator("#gateLoginBtn")).toBeVisible();
  expect(pedidos.filter((u) => /natal\.(js|css)/.test(u))).toEqual([]);
  expect(erros).toEqual([]);
});

test("preferência antiga galeria-natal=on não ressuscita enfeite", async ({ page }) => {
  const { erros } = await abrir(page, { natalAntigo: true });
  await expectSemNatal(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await expectSemNatal(page);
  expect(erros).toEqual([]);
});

test("feed e configurações sem Natal; escuro e buquê seguem lá", async ({ page }) => {
  const { erros } = await abrir(page, { escuro: true });
  await destrancar(page);
  await expectSemNatal(page);
  await expect(page.locator("#buqueCanvas")).toHaveCount(1);
  // Configurações montou (ausência não é tela vazia): toggles que ficam
  await expect(page.locator("#cfgAppearance #prefDark")).toHaveCount(0); // v97 AMOLED único
  await expect(page.locator("#cfgAppearance #prefBuque")).toHaveCount(1);
  await expect(page.locator("#cfgAppearance")).not.toContainText("Natal");
  expect(erros).toEqual([]);
});

for (const escuro of [false, true]) {
  test(`axe gate sem Natal ${escuro ? "escuro AMOLED" : "claro"} sem crítico/sério`, async ({ page }) => {
    await abrir(page, { escuro });
    const res = await new AxeBuilder({ page }).include("#authGate").analyze();
    const graves = res.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(graves, JSON.stringify(graves.map((v) => [v.id, v.nodes.map((n) => n.target)]))).toEqual([]);
  });
}
