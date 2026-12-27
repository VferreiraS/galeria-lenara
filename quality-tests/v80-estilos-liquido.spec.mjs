// v80 — 5 visuais da entrada + efeito líquido (20 agentes, 23/12/2026).
// Ordem do Vitor a partir de 2 vídeos: Split/Minimal/Glass/Social/
// Creative + liquid (painel escorre, borda ondulando, fase aleatória).
// Sem login real, sem dado do casal: rede externa abortada, auth só
// simulada via onAuth global com e-mail fixture .invalid.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const ESTILOS = ["cheia", "split", "minimal", "glass", "social", "creative"];

async function abrir(page, { tema = "claro", vp = { width: 390, height: 844 }, reducedMotion = false } = {}) {
  const erros = [];
  page.on("pageerror", (e) => erros.push("pageerror: " + e.message));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    if (/Failed to load resource.*net::|net::ERR_/.test(msg.text())) return;
    erros.push("console: " + msg.text());
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:"))
      return route.continue();
    return route.abort();
  });
  if (reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
  if (tema === "escuro")
    await page.addInitScript(() => localStorage.setItem("galeria-prefs", JSON.stringify({ dark: true })));
  await page.setViewportSize(vp);
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(800);
  await expect(page.locator("#authGate")).toBeVisible();
  return erros;
}

test("bump v97 consistente (?v=, CACHE, versão visível, sem ?v=86)", () => {
  for (const f of ["app/index.html", "index.html", "sw.js", "manifest.webmanifest", "app.js", "firebase-sync.js"]) {
    expect(ler(f), f).not.toContain("?v=83");
    expect(ler(f), f).toMatch(/v97|v=97/);
  }
  expect(ler("sw.js")).toContain('const CACHE = "galeria-lenara-v97"');
  expect(ler("app/index.html")).toContain("versão v97");
});

test("estático: seletor com 6 estilos (v96 Tela cheia) + painel líquido no gate", () => {
  const html = ler("app/index.html");
  const gate = html.slice(html.indexOf('id="authGate"'), html.indexOf("</section>", html.indexOf('id="authGate"')));
  for (const e of ESTILOS) expect(gate).toContain(`data-gate-style-option="${e}"`);
  expect(gate).toContain('id="gateLiquid"');
  expect(gate).toContain('aria-hidden="true"');
  expect(ler("app.js")).toContain("gateLiquidTransicao");
  expect(ler("app.js")).toContain("galeria-gate-estilo");
  expect(ler("styles.css")).toContain(".gate-liquid");
  for (const e of ESTILOS) expect(ler("styles.css")).toContain(`data-gate-style="${e}"`);
});

test("troca os 6 estilos com líquido, salva no aparelho e persiste", async ({ page }) => {
  const erros = await abrir(page);
  const gate = page.locator("#authGate");
  await expect(gate).toHaveAttribute("data-gate-style", "cheia"); // v96 padrão
  await page.locator("#gateHelp > summary").click(); // v96: seletor dentro da ajuda
  const fases = new Set();
  for (const estilo of ["minimal", "glass", "social", "creative", "split", "cheia"]) {
    const btn = page.locator(`[data-gate-style-option="${estilo}"]`);
    await btn.scrollIntoViewIfNeeded();
    await expect(btn).toBeVisible();
    const box = await btn.boundingBox();
    expect(box.height, estilo + " alvo >= 44px").toBeGreaterThanOrEqual(44);
    await btn.click();
    await expect.poll(() => gate.getAttribute("data-gate-style")).toBe(estilo);
    await expect(btn).toHaveAttribute("aria-pressed", "true");
    const fase = await page.locator("#gateLiquid").getAttribute("data-liquid-phase");
    expect(fase, "fase do líquido registrada").toBeTruthy();
    fases.add(fase);
    // login real continua na tela em todo estilo (sem formulário falso)
    await expect(page.locator("#gateLoginBtn")).toBeVisible();
    await page.waitForTimeout(750); // líquido termina antes da próxima troca
  }
  expect(fases.size, "fase diferente a cada troca").toBeGreaterThanOrEqual(5);
  await page.locator('[data-gate-style-option="glass"]').click();
  await expect.poll(() => gate.getAttribute("data-gate-style")).toBe("glass");
  await page.waitForTimeout(750);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(800);
  await expect(gate).toHaveAttribute("data-gate-style", "glass");
  await expect(page.locator('[data-gate-style-option="glass"]')).toHaveAttribute("aria-pressed", "true");
  expect(erros).toEqual([]);
});

test("teclado: setas trocam o estilo e o foco acompanha", async ({ page }) => {
  const erros = await abrir(page);
  await page.locator("#gateHelp > summary").click();
  const cheia = page.locator('[data-gate-style-option="cheia"]');
  await cheia.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator('[data-gate-style-option="split"]')).toBeFocused();
  await expect.poll(() => page.locator("#authGate").getAttribute("data-gate-style")).toBe("split");
  expect(erros).toEqual([]);
});

test("Plano B abre com líquido e foco no e-mail; Entrar v78 intacto", async ({ page }) => {
  const erros = await abrir(page);
  await page.locator("#gateEmailToggle").click();
  await expect(page.locator("#gatePlanB")).toBeVisible();
  await expect(page.locator("#gateEmailInput")).toBeFocused();
  await expect(page.locator("#gateEmailToggle")).toHaveAttribute("aria-expanded", "true");
  // autorizado segue esperando o Entrar, em qualquer estilo
  await page.evaluate(() => window.onAuth("autorizado@fixture.invalid", true));
  await expect(page.locator("#gateEnterBtn")).toBeVisible();
  await expect(page.locator("body")).toHaveClass(/locked/);
  await page.locator("#gateEnterBtn").click();
  await expect(page.locator("body")).not.toHaveClass(/locked/);
  expect(erros).toEqual([]);
});

test("reduced-motion: troca instantânea, sem líquido", async ({ page }) => {
  const erros = await abrir(page, { reducedMotion: true });
  await page.locator("#gateHelp > summary").click();
  await page.locator('[data-gate-style-option="creative"]').click();
  await expect(page.locator("#authGate")).toHaveAttribute("data-gate-style", "creative");
  const estado = await page.evaluate(() => ({
    liquid: document.getElementById("authGate").dataset.liquid || null,
    fase: document.getElementById("gateLiquid").dataset.liquidPhase || null,
  }));
  expect(estado.liquid).toBeNull();
  expect(estado.fase).toBeNull();
  expect(erros).toEqual([]);
});

for (const tema of ["claro", "escuro"]) {
  test(`320px sem overflow horizontal nos 6 estilos (${tema})`, async ({ page }) => {
    const erros = await abrir(page, { tema, vp: { width: 320, height: 568 } });
    for (const estilo of ESTILOS) {
      await page.evaluate((e) => {
        document.getElementById("authGate").dataset.gateStyle = e;
      }, estilo);
      await page.waitForTimeout(120);
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(sw, estilo).toBeLessThanOrEqual(320);
    }
    expect(erros).toEqual([]);
  });
}

test("axe no gate em cada estilo: critical + serious = 0", async ({ page }) => {
  const erros = await abrir(page);
  for (const estilo of ESTILOS) {
    await page.evaluate((e) => {
      document.getElementById("authGate").dataset.gateStyle = e;
      document.querySelectorAll("[data-gate-style-option]").forEach((b) =>
        b.setAttribute("aria-pressed", String(b.dataset.gateStyleOption === e)));
    }, estilo);
    await page.waitForTimeout(150);
    const r = await new AxeBuilder({ page }).include("#authGate").analyze();
    const graves = r.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(graves, estilo + " " + JSON.stringify(graves.map((v) => [v.id, v.nodes.map((n) => n.target)]))).toEqual([]);
  }
  expect(erros).toEqual([]);
});
