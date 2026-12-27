// v67 — performance do Starlight (frente 4/5, 21/12/2026): throttle
// ~30fps, pausa sob tela opaca/modal, economia de dados (saveData),
// reduced-motion estático e pausa com a aba oculta.
// Rodar isolado:
// npx playwright test -c playwright.quality.config.mjs quality-tests/v67-starlight-perf.spec.mjs
//
// Como funciona: igual à v65, o alvo é a página REAL do app (/app/),
// deslogada, com o gate trancado — sem login e sem dado do casal. O
// diagnóstico vem de window.__starlight.estado() (só leitura).
//
// Limitações honestas:
// - Chromium headless ≠ celular real: o rAF do headless roda ~60Hz e
//   não prova bateria/temperatura nem tela de 120Hz; as tolerâncias de
//   fps são folgadas de propósito para não flakar.
// - Para provar o #lightbox fora do gate, o teste tira body.locked na
//   mão (simulação de "logado"), sem login real. Se o auth re-trancar
//   no meio, o teste usa também uma .sheet (#publishSheet) e só afirma
//   enquanto o body estiver de fato destrancado (ver comentário lá).
// - "Sem erros de console": conta pageerror e console.error, exceto
//   falha de rede de recurso (net::ERR_*), que não é erro do app.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const starlightSrc = fs.readFileSync(path.join(ROOT, "starlight.js"), "utf8");

function coletarErros(page) {
  const erros = [];
  page.on("pageerror", (e) => erros.push("pageerror: " + e.message));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const texto = msg.text();
    if (/Failed to load resource.*net::|net::ERR_/.test(texto)) return; // rede, não código
    erros.push("console: " + texto);
  });
  return erros;
}

async function abrir(page, { reducedMotion = false } = {}) {
  const erros = coletarErros(page);
  if (reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(800); // scripts + callback de auth deslogado
  await expect.poll(() => page.evaluate(() => typeof window.__starlight?.estado)).toBe("function");
  return erros;
}

const estado = (page) => page.evaluate(() => window.__starlight.estado());

// Quantos quadros o céu desenhou numa janela de `ms`.
async function quadrosEm(page, ms) {
  const antes = (await estado(page)).quadrosDesenhados;
  await page.waitForTimeout(ms);
  return (await estado(page)).quadrosDesenhados - antes;
}

async function gateTrancado(page) {
  await expect(page.locator("body")).toHaveClass(/locked/);
  await expect(page.locator("#authGate")).toBeVisible();
  await expect(page.locator("#main")).toBeHidden();
  const fotosVisiveis = await page.evaluate(() =>
    [...document.querySelectorAll("#main img")].filter((img) => {
      const r = img.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(img).display !== "none";
    }).length);
  expect(fotosVisiveis, "foto do casal visível com o gate trancado").toBe(0);
}

const setHidden = (page, sel, valor) =>
  page.evaluate(([s, v]) => { document.querySelector(s).hidden = v; }, [sel, valor]);

test("guarda de fonte: throttle, saveData, cobertura e sem APIs proibidas", () => {
  expect(starlightSrc, "sem throttle de ~30fps").toMatch(/1000\s*\/\s*30|33\.3/);
  expect(starlightSrc, "sem tratamento de saveData").toContain("saveData");
  for (const sel of ["#lightbox", "#storyViewer", "#chatPhotoViewer", ".dazz-cam"]) {
    expect(starlightSrc, "seletor de cobertura ausente: " + sel).toContain(sel);
  }
  expect(starlightSrc, "sem MutationObserver").toContain("MutationObserver");
  expect(starlightSrc, "estado() de diagnóstico ausente").toContain("estado");
  for (const proibido of ["eval(", "fetch(", "innerHTML", "localStorage"]) {
    expect(starlightSrc.includes(proibido), "starlight.js usa " + proibido).toBe(false);
  }
});

// Throttle em duas camadas:
// (a) tempo real: mede rAF e quadros em 1,2s. Se o host estiver lento
//     (rAF do headless < ~37Hz, comum com outras suítes rodando), todo
//     tick já passa de 33ms e não há o que pular — aí só exige quadros
//     > 0 e <= ticks; com rAF rápido exige 18..45 e quadros < ticks.
// (b) determinística: troca o rAF por um relógio manual com timestamps
//     exatos de 60Hz e 120Hz e chama o loop REAL do starlight.js — prova
//     ~30fps (1 a cada 2 / 1 a cada 4) independente da carga da máquina.
test("throttle real: ~30fps e pula rAFs", async ({ page }) => {
  const erros = await abrir(page);
  const r = await page.evaluate(async () => {
    const api = window.__starlight;
    let ticks = 0;
    let vivo = true;
    const conta = () => { if (!vivo) return; ticks++; requestAnimationFrame(conta); };
    requestAnimationFrame(conta);
    const q0 = api.estado().quadrosDesenhados;
    await new Promise((ok) => setTimeout(ok, 1200));
    vivo = false;
    return { quadros: api.estado().quadrosDesenhados - q0, ticks, est: api.estado() };
  });
  expect(r.est.fpsAlvo).toBe(30);
  expect(r.est.rodando, "céu deveria estar animando no gate").toBe(true);
  expect(r.est.coberta, "gate não pode contar como cobertura").toBe(false);
  const info = "quadros em 1,2s: " + JSON.stringify(r);
  expect(r.quadros, info).toBeGreaterThan(0);
  expect(r.quadros, info).toBeLessThanOrEqual(r.ticks + 1);
  if (r.ticks >= 45) {
    // 1,2s a 30fps ≈ 36 quadros; folga para headless.
    expect(r.quadros, info).toBeGreaterThanOrEqual(18);
    expect(r.quadros, info).toBeLessThanOrEqual(45);
    expect(r.quadros, "não pulou rAF (desenha em todo tick): " + info).toBeLessThan(r.ticks);
  }

  // (b) relógio manual: 1s de ticks a 120Hz e depois a 60Hz.
  const d = await page.evaluate(async () => {
    const api = window.__starlight;
    const fila = new Map();
    let prox = 0;
    window.requestAnimationFrame = (cb) => { prox++; fila.set(prox, cb); return prox; };
    window.cancelAnimationFrame = (id) => { fila.delete(id); };
    // Espera o rAF real pendente disparar e reagendar no relógio manual.
    for (let i = 0; i < 50 && fila.size === 0; i++) await new Promise((ok) => setTimeout(ok, 20));
    let t = performance.now();
    const tick = (ts) => {
      const cbs = [...fila.values()];
      fila.clear();
      for (const cb of cbs) cb(ts);
    };
    t += 1000 / 60;
    tick(t); // alinha ultimoTs ao relógio manual
    const rodar = (hz) => {
      const q0 = api.estado().quadrosDesenhados;
      for (let i = 0; i < hz; i++) {
        t += 1000 / hz;
        tick(t);
      }
      return api.estado().quadrosDesenhados - q0;
    };
    return { agendado: fila.size > 0, q120: rodar(120), q60: rodar(60) };
  });
  test.info().annotations.push({
    type: "medidas",
    description: JSON.stringify({ tempoReal: { quadros: r.quadros, ticks: r.ticks }, manual: d }),
  });
  expect(d.agendado, "loop não reagendou no relógio manual: " + JSON.stringify(d)).toBe(true);
  // 1s a 120Hz: 1 desenho a cada 4 ticks (~30). 1s a 60Hz: 1 a cada 2 (~30).
  expect(d.q120, "120Hz: " + JSON.stringify(d)).toBeGreaterThanOrEqual(28);
  expect(d.q120, "120Hz: " + JSON.stringify(d)).toBeLessThanOrEqual(32);
  expect(d.q60, "60Hz (não pode cair p/ 20fps): " + JSON.stringify(d)).toBeGreaterThanOrEqual(28);
  expect(d.q60, "60Hz: " + JSON.stringify(d)).toBeLessThanOrEqual(32);
  expect(erros, "erros de console/página").toEqual([]);
});

test("pausa sob tela opaca/modal e NÃO pausa no gate", async ({ page }) => {
  const erros = await abrir(page);

  // 1) #chatPhotoViewer: visível mesmo com body.locked => cobre e pausa.
  await setHidden(page, "#chatPhotoViewer", false);
  await expect.poll(async () => (await estado(page)).coberta).toBe(true);
  let est = await estado(page);
  expect(est.rodando, "loop deveria parar sob #chatPhotoViewer").toBe(false);
  expect(await quadrosEm(page, 600), "desenhou sob #chatPhotoViewer").toBe(0);
  await setHidden(page, "#chatPhotoViewer", true);
  await expect.poll(async () => (await estado(page)).rodando).toBe(true);
  expect((await estado(page)).coberta).toBe(false);
  expect(await quadrosEm(page, 600), "não retomou após fechar #chatPhotoViewer").toBeGreaterThan(0);

  // 2) Caso do gate: body.locked + lightbox hidden=false => CSS força
  //    display:none, então o céu (fundo do gate) NÃO pode congelar.
  await setHidden(page, "#lightbox", false);
  await page.waitForTimeout(100);
  est = await estado(page);
  expect(est.coberta, "lightbox escondido pelo CSS do gate contou como cobertura").toBe(false);
  expect(est.rodando).toBe(true);
  expect(await quadrosEm(page, 600), "céu do gate congelou à toa").toBeGreaterThan(0);

  // 3) Fora do gate (body.locked removido na mão, simulando logado):
  //    lightbox aberto passa a ser visível => pausa. O auth pode
  //    re-trancar o body; por isso a afirmação é condicionada ao body
  //    estar destrancado no momento, e repetimos com #publishSheet.
  const provas = [];
  for (const sel of ["#lightbox", "#publishSheet"]) {
    await page.evaluate(() => document.body.classList.remove("locked"));
    await setHidden(page, sel, false);
    await page.waitForTimeout(150);
    const r = await page.evaluate((s) => {
      const el = document.querySelector(s);
      return {
        destrancado: !document.body.classList.contains("locked"),
        visivel: !el.hidden && getComputedStyle(el).display !== "none",
        est: window.__starlight.estado(),
      };
    }, sel);
    if (r.destrancado && r.visivel) {
      expect(r.est.coberta, sel + " visível deveria cobrir").toBe(true);
      expect(r.est.rodando, sel + " visível deveria parar o loop").toBe(false);
      expect(await quadrosEm(page, 600), "desenhou sob " + sel).toBe(0);
      provas.push(sel);
    }
    await setHidden(page, sel, true);
    await page.evaluate(() => document.body.classList.add("locked"));
    await expect.poll(async () => (await estado(page)).rodando).toBe(true);
  }
  expect(provas.length, "nenhuma prova de lightbox/sheet fora do gate foi possível").toBeGreaterThan(0);

  await gateTrancado(page);
  expect(erros, "erros de console/página").toEqual([]);
});

test("saveData: DPR 1 com economia de dados; controle sem saveData usa 1,5", async ({ browser }) => {
  const opcoes = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 };

  const ctxEconomia = await browser.newContext(opcoes);
  const ctxControle = await browser.newContext(opcoes);
  try {
    await ctxEconomia.addInitScript(() => {
      Object.defineProperty(navigator, "connection", {
        configurable: true,
        value: { saveData: true, addEventListener() {} },
      });
    });
    const p1 = await ctxEconomia.newPage();
    const erros1 = coletarErros(p1);
    await p1.goto("/app/", { waitUntil: "domcontentloaded" });
    await expect.poll(() => p1.evaluate(() => typeof window.__starlight?.estado)).toBe("function");
    const r1 = await p1.evaluate(() => ({
      w: document.getElementById("starlightCanvas").width,
      est: window.__starlight.estado(),
    }));
    expect(r1.est.economiaDados, "saveData não detectado").toBe(true);
    expect(r1.w, "com saveData o canvas devia ficar em DPR 1 (<=390)").toBeLessThanOrEqual(390);
    expect(erros1, "erros com saveData").toEqual([]);

    const p2 = await ctxControle.newPage();
    const erros2 = coletarErros(p2);
    await p2.goto("/app/", { waitUntil: "domcontentloaded" });
    await expect.poll(() => p2.evaluate(() => typeof window.__starlight?.estado)).toBe("function");
    const r2 = await p2.evaluate(() => ({
      w: document.getElementById("starlightCanvas").width,
      est: window.__starlight.estado(),
    }));
    expect(r2.est.economiaDados).toBe(false);
    expect(r2.w, "sem saveData o teto 1,5 devia dar ~585").toBeGreaterThan(390);
    expect(erros2, "erros sem saveData").toEqual([]);
  } finally {
    await ctxEconomia.close();
    await ctxControle.close();
  }
});

test("reduced-motion estático e pausa/retomada com aba oculta", async ({ browser }) => {
  // Reduced-motion: sem loop, quadros estáveis, regenerar() não lança.
  const ctxRM = await browser.newContext({ reducedMotion: "reduce" });
  try {
    const pRM = await ctxRM.newPage();
    const errosRM = await abrir(pRM, { reducedMotion: true });
    const est = await estado(pRM);
    expect(est.reduzido).toBe(true);
    expect(est.rodando, "reduced-motion não pode ter loop").toBe(false);
    expect(await quadrosEm(pRM, 600), "reduced-motion animando").toBe(0);
    const r = await pRM.evaluate(() => {
      try { window.__starlight.regenerar(); return "ok"; } catch (e) { return "lançou: " + e.message; }
    });
    expect(r).toBe("ok");
    await gateTrancado(pRM);
    expect(errosRM, "erros em reduced-motion").toEqual([]);
  } finally {
    await ctxRM.close();
  }
});

test("aba oculta para o loop e volta; canvas decorativo intacto", async ({ page }) => {
  const erros = await abrir(page);
  // Host lento (headless sob carga) => só exige que esteja desenhando.
  expect(await quadrosEm(page, 600)).toBeGreaterThan(0);

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const est = await estado(page);
  expect(est.oculto).toBe(true);
  expect(est.rodando, "loop seguiu com a aba oculta").toBe(false);
  expect(await quadrosEm(page, 600), "desenhou com a aba oculta").toBe(0);

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(async () => (await estado(page)).rodando).toBe(true);
  expect(await quadrosEm(page, 600), "não retomou ao voltar a aba").toBeGreaterThan(0);

  const canvas = page.locator("canvas#starlightCanvas");
  await expect(canvas).toHaveAttribute("aria-hidden", "true");
  expect(await canvas.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
  await gateTrancado(page);
  expect(erros, "erros de console/página").toEqual([]);
});
