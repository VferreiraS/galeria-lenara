// v78 — botão "Entrar" no gate (ordem do Vitor, 23/12/2026): com sessão
// autorizada o app NÃO abre sozinho; fica travado no gate mostrando
// "Entrar" (login escondido) e só destrava no clique/teclado da pessoa.
// Rodar isolado:
// npx playwright test -c playwright.quality.config.mjs quality-tests/v78-entrar.spec.mjs
//
// Como simular auth sem dado real/login: `onAuth(email, ok)` é função
// global do app.js (clássico, sem módulo) — o mesmo caminho que o
// firebase-sync chama e que o v74-gate-redesign já usa via evaluate.
// E-mail é fixture .invalid, rede externa é abortada na rota (nenhum
// Firebase/Google de verdade) e nenhum conteúdo do casal é lido.
// Limitações honestas: não prova a sessão real persistida do Firebase
// no aparelho (iPhone/Android/PWA) nem o popup do Google; prova o
// contrato do gate no Chromium local a partir do onAuth.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const EMAIL_OK = "autorizado@fixture.invalid";
const EMAIL_FORA = "fora@fixture.invalid";

async function abrir(page, { tema = "claro", vp = { width: 390, height: 844 }, reducedMotion = false } = {}) {
  const erros = [];
  page.on("pageerror", (e) => erros.push("pageerror: " + e.message));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    if (/Failed to load resource.*net::|net::ERR_/.test(msg.text())) return; // rede externa abortada abaixo
    erros.push("console: " + msg.text());
  });
  // Sem rede externa: só o servidor local de teste (e data:/blob:).
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:"))
      return route.continue();
    return route.abort();
  });
  if (reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
  if (tema === "escuro") await page.addInitScript(() => localStorage.setItem("galeria-prefs", JSON.stringify({ dark: true })));
  await page.setViewportSize(vp);
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await expect.poll(() => page.evaluate(() => typeof window.onAuth), { message: "onAuth global do app.js" }).toBe("function");
  return erros;
}

// Chama onAuth e lê o estado na MESMA tarefa síncrona: nenhum callback
// assíncrono (sync/Firebase) entra entre a chamada e a leitura.
function onAuthEler(page, email, ok) {
  return page.evaluate(([e, o]) => {
    window.onAuth(e, o);
    const enter = document.getElementById("gateEnterBtn");
    const login = document.getElementById("gateLoginBtn");
    const gate = document.getElementById("authGate");
    const main = document.getElementById("main");
    const visivel = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.display !== "none" && cs.visibility !== "hidden";
    };
    return {
      travado: document.body.classList.contains("locked"),
      gateVisivel: visivel(gate),
      entrarExiste: !!enter,
      entrarHidden: enter ? enter.hidden : null,
      entrarVisivel: visivel(enter),
      loginVisivel: visivel(login),
      mainDisplay: main ? getComputedStyle(main).display : null,
    };
  }, [email, ok]);
}

test("estático: #gateEnterBtn.gate-enter-btn nasce hidden dentro do gate", () => {
  const html = ler("app/index.html");
  expect(html.split('id="gateEnterBtn"').length - 1, "id único").toBe(1);
  const btn = html.match(/<button[^>]*id="gateEnterBtn"[^>]*>([\s\S]*?)<\/button>/);
  expect(btn, "botão gateEnterBtn no HTML").not.toBeNull();
  expect(btn[0]).toContain('class="gate-enter-btn"');
  expect(btn[0]).toContain('type="button"');
  expect(btn[0], "hidden no HTML: não aparece antes do onAuth autorizado").toMatch(/\bhidden\b/);
  expect(btn[1]).toContain("Entrar");
  // dentro do #authGate (antes do fechamento da section do gate)
  const gateIni = html.indexOf('id="authGate"');
  const gateFim = html.indexOf("</section>", gateIni);
  const btnPos = html.indexOf('id="gateEnterBtn"');
  expect(btnPos).toBeGreaterThan(gateIni);
  expect(btnPos).toBeLessThan(gateFim);
  expect(html).toContain('<body class="locked">'); // nasce travado
  // fonte: app.js conhece o botão e styles.css estiliza a classe
  expect(ler("app.js")).toContain("gateEnterBtn");
  expect(ler("styles.css")).toContain(".gate-enter-btn");
});

test("bump v98 consistente (?v=, CACHE, versão visível)", () => {
  expect(ler("sw.js")).toContain('const CACHE = "galeria-lenara-v98"');
  expect(ler("app/index.html")).toContain("versão v98");
  expect(ler("app/index.html")).toContain("app.js?v=98");
  expect(ler("app/index.html")).toContain("styles.css?v=98");
  expect(ler("app/index.html")).not.toContain("?v=77");
  expect(ler("sw.js")).not.toContain("?v=77");
});

test("deslogado ao abrir: gate visível, body.locked e Entrar não aparece", async ({ page }) => {
  const erros = await abrir(page);
  await expect(page.locator("#authGate")).toBeVisible();
  await expect(page.locator("body")).toHaveClass(/locked/);
  await expect(page.locator("#gateEnterBtn")).toBeHidden();
  await expect(page.locator("#gateLoginBtn")).toBeVisible();
  // onAuth deslogado e conta não autorizada: idem, nunca mostra Entrar
  for (const [email, ok] of [["", false], [EMAIL_FORA, false]]) {
    const s = await onAuthEler(page, email, ok);
    expect(s.travado, `locked com onAuth(${email || "vazio"}, false)`).toBe(true);
    expect(s.gateVisivel).toBe(true);
    expect(s.entrarExiste).toBe(true);
    expect(s.entrarHidden).toBe(true);
    expect(s.entrarVisivel).toBe(false);
    expect(s.loginVisivel).toBe(true);
    expect(s.mainDisplay).toBe("none"); // app não entra sozinho
  }
  expect(erros).toEqual([]);
});

test("fluxo completo: autorizado fica travado com Entrar, clique destrava", async ({ page }) => {
  const erros = await abrir(page);
  const s = await onAuthEler(page, EMAIL_OK, true);
  // sessão autorizada NÃO abre o app: continua locked, gate na tela
  expect(s.travado, "onAuth autorizado mantém body.locked").toBe(true);
  expect(s.gateVisivel).toBe(true);
  expect(s.mainDisplay).toBe("none");
  expect(s.entrarHidden).toBe(false);
  expect(s.entrarVisivel, "Entrar aparece para o autorizado").toBe(true);
  expect(s.loginVisivel, "login (Google) escondido para o autorizado").toBe(false);
  // Nota: gateSwitchBtn/gateEmailToggle não são afirmados aqui — podem
  // ficar como saída ("usar outra conta") sem quebrar o contrato.

  const entrar = page.locator("#gateEnterBtn");
  await expect(entrar).toBeVisible();
  await expect(entrar).toBeEnabled();
  await expect(entrar).toContainText("Entrar");
  const box = await entrar.boundingBox();
  expect(box.height, "alvo de toque >= 44px").toBeGreaterThanOrEqual(44);
  expect(box.width, "alvo de toque >= 44px").toBeGreaterThanOrEqual(44);

  await entrar.click();
  await expect(page.locator("body")).not.toHaveClass(/locked/);
  await expect(page.locator("#authGate")).toBeHidden();
  const mainDisplay = await page.evaluate(() => getComputedStyle(document.getElementById("main")).display);
  expect(mainDisplay).not.toBe("none");
  expect(erros).toEqual([]);
});

for (const tecla of ["Enter", "Space"]) {
  test(`teclado: foco no Entrar + ${tecla} destrava`, async ({ page }) => {
    const erros = await abrir(page);
    await onAuthEler(page, EMAIL_OK, true);
    const entrar = page.locator("#gateEnterBtn");
    await expect(entrar).toBeVisible();
    // espião de clique: prova que a tecla dispara click de verdade
    await page.evaluate(() => {
      window.__enterClicks = 0;
      document.getElementById("gateEnterBtn").addEventListener("click", () => { window.__enterClicks++; });
    });
    await entrar.focus();
    await expect(entrar).toBeFocused();
    await page.keyboard.press(tecla);
    await expect.poll(() => page.evaluate(() => window.__enterClicks)).toBeGreaterThanOrEqual(1);
    await expect(page.locator("body")).not.toHaveClass(/locked/);
    await expect(page.locator("#authGate")).toBeHidden();
    expect(erros).toEqual([]);
  });
}

test("autorizado e depois deslogado: Entrar some e o login volta", async ({ page }) => {
  const erros = await abrir(page);
  let s = await onAuthEler(page, EMAIL_OK, true);
  expect(s.entrarVisivel).toBe(true);
  expect(s.loginVisivel).toBe(false);
  for (const email of ["", EMAIL_FORA]) {
    s = await onAuthEler(page, email, false);
    expect(s.travado).toBe(true);
    expect(s.gateVisivel).toBe(true);
    expect(s.entrarHidden, `Entrar hidden após onAuth(${email || "vazio"}, false)`).toBe(true);
    expect(s.entrarVisivel).toBe(false);
    expect(s.loginVisivel, "login volta ao deslogar").toBe(true);
    // volta ao autorizado para o próximo ciclo partir do mesmo estado
    s = await onAuthEler(page, EMAIL_OK, true);
    expect(s.entrarVisivel).toBe(true);
    expect(s.travado).toBe(true);
  }
  expect(erros).toEqual([]);
});

for (const tema of ["claro", "escuro"]) {
  test(`Entrar >= 44px e sem overflow em 320px (${tema})`, async ({ page }) => {
    const erros = await abrir(page, { tema, vp: { width: 320, height: 568 } });
    await onAuthEler(page, EMAIL_OK, true);
    const entrar = page.locator("#gateEnterBtn");
    await expect(entrar).toBeVisible();
    const box = await entrar.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.x, "não vaza à esquerda").toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, "não vaza à direita").toBeLessThanOrEqual(320);
    const docSw = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(docSw, "documento sem rolagem horizontal").toBeLessThanOrEqual(320);
    expect(erros).toEqual([]);
  });
}

test("reduced-motion: sem transição/animação no Entrar e o fluxo destrava", async ({ page }) => {
  const erros = await abrir(page, { reducedMotion: true });
  await onAuthEler(page, EMAIL_OK, true);
  const entrar = page.locator("#gateEnterBtn");
  await expect(entrar).toBeVisible();
  const movimento = await entrar.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { transition: cs.transitionDuration, animation: cs.animationDuration, animationName: cs.animationName };
  });
  expect(movimento.transition, "transição zerada com reduced-motion").toBe("0s");
  expect(
    movimento.animation === "0s" || movimento.animationName === "none",
    `animação zerada com reduced-motion (${JSON.stringify(movimento)})`,
  ).toBe(true);
  await entrar.click();
  await expect(page.locator("body")).not.toHaveClass(/locked/);
  await expect(page.locator("#authGate")).toBeHidden();
  expect(erros).toEqual([]);
});

test("axe no gate autorizado (Entrar visível): critical + serious = 0", async ({ page }) => {
  const erros = await abrir(page);
  await onAuthEler(page, EMAIL_OK, true);
  await expect(page.locator("#gateEnterBtn")).toBeVisible();
  const r = await new AxeBuilder({ page }).include("#authGate").analyze();
  const graves = r.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(graves, JSON.stringify(graves.map((v) => [v.id, v.nodes.map((n) => n.target)]))).toEqual([]);
  expect(erros).toEqual([]);
});
