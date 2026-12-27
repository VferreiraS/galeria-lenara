// vNN — nova tela de login (decisão do General Vitor, 22/12/2026):
// "tela de login mais bonita e profissional, esta contém muita poluição
// visual". Uma ação principal (Google), resto sob demanda.
// Rodar isolado:
// npx playwright test -c playwright.quality.config.mjs quality-tests/vNN-gate-redesign.spec.mjs
//
// Alvo: página REAL do app (/app/), deslogada, sem dado real. Função
// provada com espião no lugar do GaleriaSync (sem rede, sem Google):
// o clique chama login/switch/logout/emailLink na hora (síncrono) e com
// o valor exato digitado/colado.
// Limitações honestas: não prova o popup real do Google, o link real do
// e-mail nem o aparelho real (iPhone/Android, teclado virtual, PWA);
// prova o Chromium local nos tamanhos de tela da matriz.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const IN_APP_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 300.0";
const MSG_LONGA = "⚠️ A janela do Google fechou antes de concluir. Toque em “Usar outra conta” e escolha o e-mail certo; se fechar de novo, abra o link no Chrome (não no app instalado). (código: auth/popup-closed-by-user)";

async function abrir(page, { tema = "claro", vp = { width: 390, height: 844 }, url = "/app/" } = {}) {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.emulateMedia({ reducedMotion: "reduce" });
  if (tema === "escuro") await page.addInitScript(() => localStorage.setItem("galeria-prefs", JSON.stringify({ dark: true })));
  await page.setViewportSize(vp);
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  return erros;
}

async function espiao(page) {
  await page.evaluate(() => {
    window.__calls = [];
    const rec = (n) => (...a) => { window.__calls.push([n, ...a]); };
    window.GaleriaSync = { login: rec("login"), switchAccount: rec("switchAccount"), logout: rec("logout"), emailLink: rec("emailLink"), flush() {} };
  });
}

test("estático: IDs do gate, marcação nova e rótulos antigos fora das mensagens", () => {
  const html = ler("app/index.html");
  for (const id of ["authGate", "inAppBanner", "copyLinkBtn", "gateLoginBtn", "gateSwitchBtn", "gateLogoutBtn",
    "gateEmailInput", "gateEmailLinkBtn", "gateUpdateBtn", "gateMsg"])
    expect(html.split(`id="${id}"`).length - 1, id).toBe(1);
  expect(html).toContain('<body class="locked">');
  expect(html).toMatch(/<h1 id="gateTitle"[^>]*>Vitor &amp; Lenara<\/h1>/);
  expect(html).toContain('aria-controls="gatePlanB"');
  expect(html).toMatch(/id="gatePlanB"[^>]*hidden/);
  expect(html).toMatch(/id="inAppBanner"[^>]*role="alert"/);
  expect(html).toMatch(/id="gateMsg"[^>]*role="status"/);
  expect(html).not.toMatch(/<img[^>]+googleusercontent|<img[^>]+google\.com/); // "G" inline, sem asset externo
  for (const src of [ler("app.js"), ler("firebase-sync.js")]) {
    expect(src).not.toContain("Trocar de conta / Entrar com outro e-mail”");
    expect(src).not.toContain("Atualizar app (corrige tela antiga)");
    expect(src).not.toContain("“Entrar pelo e-mail”");
    expect(src).not.toContain("Toque em Trocar de conta e");
  }
  // CSP e scripts inline do head intocados (hash)
  expect(html).toContain("https://apis.google.com https://www.gstatic.com");
  expect(html).toContain("'sha256-FQLF4xPXcAn5zO4960OKjHuQASorjU7sEB0uiasXaCA='");
});

test("Plano B: recolhido por padrão, abre/fecha com aria-expanded e foca o campo", async ({ page }) => {
  const erros = await abrir(page);
  const toggle = page.locator("#gateEmailToggle");
  await expect(page.locator("#gatePlanB")).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toHaveAttribute("aria-controls", "gatePlanB");
  await toggle.click();
  await expect(page.locator("#gatePlanB")).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#gateEmailInput")).toBeFocused();
  const inp = page.locator("#gateEmailInput");
  await expect(inp).toHaveAttribute("autocomplete", "email");
  await expect(inp).toHaveAttribute("autocapitalize", "none");
  await expect(inp).toHaveAttribute("spellcheck", "false");
  await expect(inp).toHaveAttribute("enterkeyhint", "go");
  await expect(inp).toHaveAttribute("aria-describedby", "gateEmailHelp");
  await expect(page.locator("#gateEmailHelp")).toHaveText("Link sem senha — ou cole aqui o link recebido.");
  const fonte = await inp.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(fonte, "fonte >= 16px evita zoom no iPhone").toBeGreaterThanOrEqual(16);
  expect((await inp.boundingBox()).height).toBeGreaterThanOrEqual(52);
  expect((await page.locator("#gateEmailLinkBtn").boundingBox()).height).toBeGreaterThanOrEqual(52);
  await toggle.click();
  await expect(page.locator("#gatePlanB")).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(erros).toEqual([]);
});

test("Plano B abre sozinho quando a URL veio do link do e-mail (mode=signIn/oobCode)", async ({ page }) => {
  const erros = await abrir(page, { url: "/app/?apiKey=fixture&oobCode=fixture-code&mode=signIn&lang=pt" });
  await expect(page.locator("#gatePlanB")).toBeVisible();
  await expect(page.locator("#gateEmailToggle")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#gateEmailLinkBtn")).toHaveText("Concluir entrada");
  expect(erros).toEqual([]);
});

for (const tema of ["claro", "escuro"]) {
  test(`Google é a ação principal mensurável (${tema})`, async ({ page }) => {
    await abrir(page, { tema });
    const info = await page.evaluate(() => {
      const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
      const btns = [...document.querySelectorAll("#authGate button, #authGate summary")].filter(vis).filter((b) => !b.classList.contains("gate-style-btn")); // v80: seletor de visual não é ação de login
      const bg = (el) => getComputedStyle(el).backgroundColor;
      const cheio = (el) => { const c = bg(el); return c !== "rgba(0, 0, 0, 0)" && c !== "transparent"; };
      return {
        primeiro: btns[0] && btns[0].id,
        cheios: btns.filter(cheio).map((b) => b.id || b.tagName),
        google: { bg: bg(document.getElementById("gateLoginBtn")), h: document.getElementById("gateLoginBtn").getBoundingClientRect().height, cor: getComputedStyle(document.getElementById("gateLoginBtn")).color },
        secundarios: ["gateSwitchBtn", "gateEmailToggle"].map((id) => { const el = document.getElementById(id); return { id, h: el.getBoundingClientRect().height, w: el.getBoundingClientRect().width, cheio: cheio(el) }; }),
        resumo: document.querySelector("#gateHelp > summary").getBoundingClientRect().height,
        svg: !!document.querySelector("#gateLoginBtn svg[aria-hidden=true]"),
        texto: document.getElementById("gateLoginBtn").textContent.trim(),
      };
    });
    expect(info.primeiro).toBe("gateLoginBtn");
    expect(info.cheios, "v96: Google e Continuar com e-mail, nesta ordem").toEqual(["gateLoginBtn", "gateEmailToggle"]);
    expect(info.google.bg).toBe("rgb(255, 255, 255)");
    expect(info.google.cor).toBe("rgb(31, 31, 31)");
    expect(info.google.h).toBeGreaterThanOrEqual(52);
    expect(info.svg).toBe(true);
    expect(info.texto.replace("Último uso", "").trim()).toBe("Entrar com Google");
    for (const s of info.secundarios) {
      if (s.id === "gateSwitchBtn") { expect(s.cheio, s.id).toBe(false); expect(s.h, "v97 switch escondido no neutro").toBe(0); continue; }
      expect(s.h, s.id).toBeGreaterThanOrEqual(44);
      expect(s.w, s.id).toBeGreaterThanOrEqual(44);
    }
    expect(info.resumo).toBeGreaterThanOrEqual(44);
  });
}

test("função: login/trocar/sair/e-mail via espião, síncrono e com valor exato", async ({ page }) => {
  const erros = await abrir(page);
  await espiao(page);
  // popup do Google precisa nascer no mesmo toque: a chamada é síncrona
  const sinc = await page.evaluate(() => { document.getElementById("gateLoginBtn").click(); return window.__calls.slice(); });
  expect(sinc).toEqual([["login"]]);
  await page.evaluate(() => { window.__calls = []; });
  // v97: "Usar outra conta"/"Sair" só com sessão (conta não autorizada)
  await page.evaluate(() => onAuth("fora@fixture.invalid", false));
  await expect(page.locator("#gateSwitchBtn")).toBeVisible();
  await page.locator("#gateSwitchBtn").click();
  await page.locator("#gateHelp > summary").click();
  await page.locator("#gateLogoutBtn").click();
  expect(await page.evaluate(() => window.__calls)).toEqual([["switchAccount"], ["logout"]]);
  await page.evaluate(() => { window.__calls = []; });
  await page.locator("#gateEmailToggle").click();
  await page.locator("#gateEmailInput").fill("vitor@fixture.invalid");
  await page.locator("#gateEmailLinkBtn").click();
  await page.locator("#gateEmailInput").press("Enter");
  const link = "https://fixture.invalid/__/auth/action?apiKey=x&mode=signIn&oobCode=abc&continueUrl=https%3A%2F%2Ffixture.invalid%2Fapp%2F";
  await page.locator("#gateEmailInput").fill(link);
  await expect(page.locator("#gateEmailLinkBtn")).toHaveText("Entrar com o link colado");
  await page.locator("#gateEmailLinkBtn").click();
  expect(await page.evaluate(() => window.__calls)).toEqual([
    ["emailLink", "vitor@fixture.invalid"], ["emailLink", "vitor@fixture.invalid"], ["emailLink", link]]);
  await page.locator("#gateEmailInput").fill("");
  await expect(page.locator("#gateEmailLinkBtn")).toHaveText("Enviar link para meu e-mail");
  expect(erros).toEqual([]);
});

test("sem GaleriaSync: aviso honesto abre a ajuda com “Atualizar o app”, sem pageerror", async ({ page }) => {
  const erros = await abrir(page);
  await page.evaluate(() => { delete window.GaleriaSync; });
  await expect(page.locator("#gateHelp")).not.toHaveAttribute("open", "");
  await page.locator("#gateLoginBtn").click();
  await expect(page.locator("#gateMsg")).toContainText("Atualizar o app");
  await expect(page.locator("#gateHelp")).toHaveAttribute("open", "");
  await expect(page.locator("#gateUpdateBtn")).toBeVisible();
  await expect(page.locator(".gate-help-note")).toHaveText("Atualizar não apaga suas fotos e textos.");
  for (const id of ["gateSwitchBtn", "gateEmailLinkBtn"]) {
    await page.evaluate((i) => document.getElementById(i).click(), id);
    await expect(page.locator("#gateMsg")).toContainText("Atualizar o app");
  }
  expect(erros).toEqual([]);
});

test("conta não autorizada: “Usar outra conta” vira botão contornado de largura total", async ({ page }) => {
  const erros = await abrir(page);
  await page.evaluate(() => onAuth("fora@fixture.invalid", false));
  await expect(page.locator("#gateMsg")).toContainText("Usar outra conta");
  await expect(page.locator("#authGate")).toHaveClass(/gate-promote-switch/);
  const sw = page.locator("#gateSwitchBtn");
  await expect(sw).toBeVisible();
  const [b, g] = [await sw.boundingBox(), await page.locator("#gateLoginBtn").boundingBox()];
  expect(b.height).toBeGreaterThanOrEqual(52);
  expect(Math.abs(b.width - g.width)).toBeLessThanOrEqual(2);
  expect(await sw.evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth))).toBeGreaterThan(0);
  // mensagens que citam o Plano B abrem o Plano B junto
  await page.evaluate(() => { document.getElementById("gateMsg").textContent = "✉️ Você abriu pelo link do e-mail. Digite o mesmo e-mail autorizado aqui embaixo e toque em “Concluir entrada”."; });
  await expect(page.locator("#gatePlanB")).toBeVisible();
  expect(erros).toEqual([]);
});

test("navegador de app (Instagram): banner role=alert, Google escondido, Plano B aberto", async ({ browser }) => {
  const ctx = await browser.newContext({ userAgent: IN_APP_UA });
  const page = await ctx.newPage();
  const erros = await abrir(page);
  await expect(page.locator("#inAppBanner")).toBeVisible();
  await expect(page.locator("#inAppBanner")).toHaveAttribute("role", "alert");
  await expect(page.locator("#inAppBanner")).toContainText("Abra no Chrome ou Safari para entrar com o Google.");
  await expect(page.locator("#copyLinkBtn")).toBeVisible();
  await expect(page.locator("#gateLoginBtn")).toBeHidden();
  await expect(page.locator("#gateSwitchBtn")).toBeHidden();
  await expect(page.locator("#gatePlanB")).toBeVisible();
  await expect(page.locator("#gateEmailInput")).toBeVisible();
  expect(erros).toEqual([]);
  await ctx.close();
});

const MATRIZ = [
  { width: 320, height: 568 }, { width: 360, height: 800 }, { width: 390, height: 844 },
  { width: 430, height: 932 }, { width: 844, height: 390 },
];
const SEM_ROLAGEM = ["360x740", "375x667", "360x800", "390x844", "430x932"];

async function medir(page) {
  return page.evaluate(() => {
    const g = document.getElementById("authGate");
    const vw = document.documentElement.clientWidth;
    const fora = [...g.querySelectorAll("button, summary, input, p, h1, img")].filter((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      return r.left < -1 || r.right > vw + 1;
    }).map((el) => el.id || el.className || el.tagName);
    const cortado = [...g.querySelectorAll("button, p")].filter((el) => el.offsetParent && el.scrollWidth > el.clientWidth + 1).map((el) => el.id || el.className);
    return { sh: g.scrollHeight, ch: g.clientHeight, sw: g.scrollWidth, cw: g.clientWidth, docSw: document.documentElement.scrollWidth, vw, fora, cortado };
  });
}

for (const tema of ["claro", "escuro"]) {
  for (const vp of [...MATRIZ, { width: 360, height: 740 }, { width: 375, height: 667 }]) {
    const nome = `${vp.width}x${vp.height}`;
    test(`sem overflow ${nome} ${tema}: fechado, msg longa, Plano B aberto e ajuda`, async ({ page }) => {
      const erros = await abrir(page, { tema, vp });
      const estados = {};
      estados.fechado = await medir(page);
      await page.evaluate((t) => { document.getElementById("gateMsg").textContent = t; }, MSG_LONGA);
      estados.msg = await medir(page);
      await expect(page.locator("#gateMsg")).toHaveText(MSG_LONGA); // erro inteiro, sem truncar
      await page.locator("#gateEmailToggle").click();
      estados.aberto = await medir(page);
      await page.locator("#gateHelp > summary").click();
      estados.ajuda = await medir(page);
      for (const [k, m] of Object.entries(estados)) {
        expect(m.sw, `${k}: rolagem horizontal`).toBeLessThanOrEqual(m.cw);
        expect(m.docSw, `${k}: documento mais largo que a tela`).toBeLessThanOrEqual(m.vw);
        expect(m.fora, `${k}: elemento fora da tela`).toEqual([]);
        expect(m.cortado, `${k}: texto cortado`).toEqual([]);
      }
      if (SEM_ROLAGEM.includes(nome))
        expect(estados.fechado.sh, "estado padrão sem rolagem").toBeLessThanOrEqual(estados.fechado.ch + 1);
      // tudo alcançável: o último item rola para a vista
      await page.locator(".app-version").scrollIntoViewIfNeeded();
      await expect(page.locator(".app-version")).toBeInViewport();
      await page.locator("#gateUpdateBtn").scrollIntoViewIfNeeded();
      await expect(page.locator("#gateUpdateBtn")).toBeInViewport();
      expect(erros).toEqual([]);
    });
  }
  for (const vp of MATRIZ) {
    test(`banner in-app sem overflow ${vp.width}x${vp.height} ${tema}`, async ({ browser }) => {
      const ctx = await browser.newContext({ userAgent: IN_APP_UA });
      const page = await ctx.newPage();
      const erros = await abrir(page, { tema, vp });
      await expect(page.locator("#inAppBanner")).toBeVisible();
      const m = await medir(page);
      expect(m.sw).toBeLessThanOrEqual(m.cw);
      expect(m.fora).toEqual([]);
      await page.locator("#gateEmailLinkBtn").scrollIntoViewIfNeeded();
      await expect(page.locator("#gateEmailLinkBtn")).toBeInViewport();
      expect(erros).toEqual([]);
      await ctx.close();
    });
  }
}

for (const tema of ["claro", "escuro"]) {
  test(`axe no #authGate (${tema}): critical + serious = 0, fechado e aberto`, async ({ page }) => {
    await abrir(page, { tema });
    const rodar = async (rot) => {
      const r = await new AxeBuilder({ page }).include("#authGate").analyze();
      const graves = r.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
      expect(graves, rot + ": " + JSON.stringify(graves.map((v) => [v.id, v.nodes.map((n) => n.target)]))).toEqual([]);
    };
    await rodar("fechado");
    await page.locator("#gateEmailToggle").click();
    await page.locator("#gateHelp > summary").click();
    await page.evaluate((t) => { document.getElementById("gateMsg").textContent = t; }, MSG_LONGA);
    await rodar("aberto");
  });
}

test("IDs únicos no documento e foco visível forte (anel) no input e no Google", async ({ page }) => {
  await abrir(page);
  const dup = await page.evaluate(() => {
    const c = {};
    document.querySelectorAll("[id]").forEach((el) => { c[el.id] = (c[el.id] || 0) + 1; });
    return Object.entries(c).filter(([, n]) => n > 1).map(([id]) => id);
  });
  expect(dup).toEqual([]);
  await page.locator("#gateEmailToggle").click();
  const anelInput = await page.locator("#gateEmailInput").evaluate((el) => getComputedStyle(el).boxShadow);
  expect(anelInput).toContain("255, 215, 94");
  await page.keyboard.press("Shift+Tab"); // volta para o toggle via teclado
  await page.locator("#gateLoginBtn").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  const anelGoogle = await page.locator("#gateLoginBtn").evaluate((el) => getComputedStyle(el).boxShadow);
  expect(anelGoogle).toContain("255, 215, 94");
});
