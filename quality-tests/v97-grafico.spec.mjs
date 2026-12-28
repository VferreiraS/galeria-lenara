// v97 — correção de erros gráficos (Demanda nº 1, 27/12/2026):
// login pequeno/paisagem sem chips sobre a marca, perfil claro
// legível, composer do chat utilizável, placeholders, chamada.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

test("estático: regras v97 presentes e versão casada", () => {
  const css = ler("styles.css");
  expect(css).toContain("v97: correção de erros gráficos");
  expect(css).toContain("#profileContent .post-card");
  expect(css).toContain("#cfgPanel .cfg-search input::placeholder");
  expect(ler("ceu.css")).toContain("#profileView:not([hidden])");
  expect(ler("chamada.css")).toContain("z-index: 140");
  expect(ler("sentidos.css")).not.toContain("#8a5a00");
  expect(ler("sw.js")).toContain('const CACHE = "galeria-lenara-v98"');
  expect(ler("app/index.html")).toContain("versão v98");
  expect(ler("app/index.html")).toContain("styles.css?v=98");
  expect(ler("app/index.html")).toContain('aria-label="Mensagem para o seu amor"');
});

async function abrirGate(page, vp) {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:"))
      return route.continue();
    return route.abort();
  });
  await page.setViewportSize(vp);
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1200);
  await expect(page.locator("#authGate")).toBeVisible();
}

test("login 320x568: título visível, sem chip da lua sobre a marca", async ({ page }) => {
  await abrirGate(page, { width: 320, height: 568 });
  const titulo = page.locator(".gate-title");
  await expect(titulo).toBeVisible();
  const caixa = await titulo.boundingBox();
  expect(caixa.y).toBeGreaterThan(50);
  const lua = page.locator(".ceu-lua-chip");
  if ((await lua.count()) > 0) await expect(lua.first()).toBeHidden();
  // sem rolagem horizontal
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(sw).toBeLessThanOrEqual(320);
});

test("login paisagem 844x390: botões largos, texto sem quebrar", async ({ page }) => {
  await abrirGate(page, { width: 844, height: 390 });
  const btn = page.locator("#gateLoginBtn");
  await expect(btn).toBeVisible();
  const caixa = await btn.boundingBox();
  expect(caixa.width).toBeGreaterThan(260);
  expect(caixa.height).toBeLessThan(76);
});

test("composer do chat em 360px: 1 linha, campo utilizável", async ({ page }) => {
  await abrirGate(page, { width: 360, height: 740 });
  const largura = await page.evaluate(() => {
    document.body.classList.remove("locked");
    const painel = document.getElementById("chatPanel");
    painel.hidden = false;
    const input = document.getElementById("chatInput");
    return input.getBoundingClientRect().width;
  });
  expect(largura).toBeGreaterThan(200);
});
