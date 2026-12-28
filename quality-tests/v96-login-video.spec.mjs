// v96 — 7 funções do vídeo @buzzep.ia na entrada da Galeria Lenara:
// 1) sem abas Entrar/Cadastrar; 2) Google primeiro (Apple NÃO é método
// ativo no Firebase Auth do casal: nenhum botão Apple, nunca falso);
// 3) "Continuar com e-mail" abre o formulário só no toque; 4) menos
// texto, sem cartão branco, marca sobre o fundo; 5) arte full-bleed,
// botões embaixo; 6) rodapé privacidade/termos; 7) etiqueta
// "Último uso" (localStorage, gravada só após autenticação validada).
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

async function abrir(page, { tema = "claro", vp = { width: 390, height: 844 }, ultimo = null } = {}) {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:"))
      return route.continue();
    return route.abort();
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  if (tema === "escuro" || ultimo)
    await page.addInitScript(({ tema, ultimo }) => {
      if (tema === "escuro") localStorage.setItem("galeria-prefs", JSON.stringify({ dark: true }));
      if (ultimo) localStorage.setItem("galeria-ultimo-login", ultimo);
    }, { tema, ultimo });
  await page.setViewportSize(vp);
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await expect(page.locator("#authGate")).toBeVisible();
  return erros;
}

test("estático: sem abas, sem Apple, ordem e rodapé das 7 funções", () => {
  const html = ler("app/index.html");
  const gate = html.slice(html.indexOf('id="authGate"'), html.indexOf("</section>", html.indexOf('id="authGate"')));
  expect(gate).not.toContain("Cadastrar");
  expect(gate).not.toMatch(/role="tab|gate-tab/);
  expect(gate.toLowerCase()).not.toContain("apple");
  expect(ler("firebase-sync.js")).not.toContain("OAuthProvider(\"apple");
  expect(gate.indexOf('id="gateLoginBtn"')).toBeLessThan(gate.indexOf('id="gateEmailToggle"'));
  expect(gate).toContain("Continuar com e-mail");
  expect(gate).toContain("Política de privacidade");
  expect(gate).toContain("Termos de uso");
  expect(gate.split("Último uso").length - 1).toBe(2);
  expect(gate).toContain('data-gate-style="cheia"');
  // etiqueta só nasce de autenticação validada, não do toque
  const sync = ler("firebase-sync.js");
  expect(sync).toContain('localStorage.setItem("galeria-ultimo-login"');
  expect(ler("app.js")).toContain("galeria-ultimo-login");
  expect(ler("styles.css")).toContain('data-gate-style="cheia"');
  expect(ler("sw.js")).toContain('const CACHE = "galeria-lenara-v99"');
  expect(html).toContain("versão v99");
});

for (const tema of ["claro", "escuro"]) {
  test(`tela cheia (${tema}): arte inteira, botões embaixo, sem cartão`, async ({ page }) => {
    const erros = await abrir(page, { tema });
    await expect(page.locator("#authGate")).toHaveAttribute("data-gate-style", "cheia");
    const m = await page.evaluate(() => {
      const arte = document.querySelector(".auth-gate-art").getBoundingClientRect();
      const google = document.getElementById("gateLoginBtn").getBoundingClientRect();
      const email = document.getElementById("gateEmailToggle").getBoundingClientRect();
      const corpo = document.querySelector(".gate-body");
      const rodape = document.querySelector(".gate-footer").getBoundingClientRect();
      return {
        arte: { w: arte.width, h: arte.height, x: arte.x, y: arte.y },
        vw: innerWidth, vh: innerHeight,
        googleY: google.y, googleH: google.height,
        emailY: email.y, emailH: email.height,
        corpoBg: getComputedStyle(corpo).backgroundColor,
        rodapeY: rodape.y,
        titulo: document.getElementById("gateTitle").getBoundingClientRect().y,
      };
    });
    expect(m.arte.x).toBeLessThanOrEqual(0);
    expect(m.arte.y).toBeLessThanOrEqual(0);
    expect(m.arte.w).toBeGreaterThanOrEqual(m.vw - 1);
    expect(m.arte.h).toBeGreaterThanOrEqual(m.vh - 1);
    expect(m.googleY).toBeGreaterThan(m.vh * 0.5);
    expect(m.emailY).toBeGreaterThan(m.googleY);
    expect(m.googleH).toBeGreaterThanOrEqual(52);
    expect(m.emailH).toBeGreaterThanOrEqual(52);
    expect(m.corpoBg).toBe("rgba(0, 0, 0, 0)");
    expect(m.rodapeY).toBeGreaterThan(m.emailY);
    expect(m.titulo).toBeLessThan(m.vh * 0.45);
    // menos texto: seletor de visual recolhido na ajuda
    await expect(page.locator(".gate-style-picker")).toBeHidden();
    await expect(page.locator("#gatePlanB")).toBeHidden();
    expect(erros).toEqual([]);
  });
}

test("Continuar com e-mail: formulário só após o toque", async ({ page }) => {
  const erros = await abrir(page);
  await expect(page.locator("#gateEmailInput")).toBeHidden();
  await page.locator("#gateEmailToggle").click();
  await expect(page.locator("#gatePlanB")).toBeVisible();
  await expect(page.locator("#gateEmailInput")).toBeFocused();
  await page.locator("#gateEmailToggle").click();
  await expect(page.locator("#gatePlanB")).toBeHidden();
  expect(erros).toEqual([]);
});

for (const [ultimo, seletor] of [["google", "#gateLoginBtn"], ["email", "#gateEmailToggle"]]) {
  test(`etiqueta Último uso no método ${ultimo}`, async ({ page }) => {
    const erros = await abrir(page, { ultimo });
    await expect(page.locator(`${seletor} .gate-ultimo`)).toBeVisible();
    await expect(page.locator(`${seletor} .gate-ultimo`)).toHaveText("Último uso");
    const visiveis = await page.locator(".gate-ultimo:visible").count();
    expect(visiveis).toBe(1);
    expect(erros).toEqual([]);
  });
}

test("sem uso anterior: nenhuma etiqueta", async ({ page }) => {
  const erros = await abrir(page);
  expect(await page.locator(".gate-ultimo:visible").count()).toBe(0);
  expect(erros).toEqual([]);
});

test("rodapé: privacidade e termos abrem texto honesto e fecham", async ({ page }) => {
  const erros = await abrir(page);
  for (const [btn, titulo] of [["#gatePrivacyBtn", "Política de privacidade"], ["#gateTermsBtn", "Termos de uso"]]) {
    const b = page.locator(btn);
    expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await b.click();
    await expect(page.locator("#gateLegal")).toBeVisible();
    await expect(page.locator("#gateLegalTitle")).toHaveText(titulo);
    const texto = await page.locator("#gateLegalText").textContent();
    expect(texto.length).toBeGreaterThan(80);
    await expect(b).toHaveAttribute("aria-expanded", "true");
    await page.locator("#gateLegalClose").click();
    await expect(page.locator("#gateLegal")).toBeHidden();
    await expect(b).toBeFocused();
  }
  expect(erros).toEqual([]);
});

for (const vp of [{ width: 320, height: 568 }, { width: 360, height: 740 }, { width: 390, height: 844 }]) {
  test(`sem rolagem nem overflow ${vp.width}x${vp.height}`, async ({ page }) => {
    const erros = await abrir(page, { vp });
    const m = await page.evaluate(() => {
      const g = document.getElementById("authGate");
      return { sh: g.scrollHeight, ch: g.clientHeight, sw: document.documentElement.scrollWidth, vw: innerWidth };
    });
    expect(m.sw).toBeLessThanOrEqual(m.vw);
    expect(m.sh).toBeLessThanOrEqual(m.ch + 1);
    expect(erros).toEqual([]);
  });
}

test("axe no gate tela cheia: critical + serious = 0", async ({ page }) => {
  const erros = await abrir(page);
  const r = await new AxeBuilder({ page }).include("#authGate").analyze();
  const graves = r.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(graves, JSON.stringify(graves.map((v) => [v.id, v.nodes.map((n) => n.target)]))).toEqual([]);
  expect(erros).toEqual([]);
});
