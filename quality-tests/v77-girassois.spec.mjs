// v77 — girassóis com parallax do celular no lugar das estrelas
// (ordem do Vitor, 23/12/2026). Canvas em starlight.js, API
// window.__starlight mantida. Sem login, sem dado real do casal.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const starlightSrc = ler("starlight.js");

async function abrir(page, { reducedMotion = false } = {}) {
  const erros = [];
  page.on("pageerror", (e) => erros.push("pageerror: " + e.message));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    if (/Failed to load resource.*net::|net::ERR_/.test(msg.text())) return;
    erros.push("console: " + msg.text());
  });
  if (reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(700);
  await expect.poll(() => page.evaluate(() => typeof window.__starlight?.estado))
    .toBe("function");
  return erros;
}

test("sem estrelas: código desenha girassóis, não céu estrelado", () => {
  for (const proibido of ["desenharEstrela", "nebulosa", "planeta", "aurora", "meteoro"]) {
    expect(starlightSrc.includes(proibido), "starlight.js ainda tem " + proibido).toBe(false);
  }
  expect(starlightSrc).toContain("desenharGirassolSprite");
  expect(starlightSrc).toContain("DeviceOrientationEvent");
  expect(starlightSrc).toContain("requestPermission");
});

test("bump v98 consistente (?v=, CACHE, versão visível)", () => {
  expect(ler("sw.js")).toContain('const CACHE = "galeria-lenara-v98"');
  expect(ler("app/index.html")).toContain("versão v98");
  expect(ler("app/index.html")).toContain("starlight.js?v=98");
  expect(ler("app/index.html")).not.toMatch(/\?v=(?!98)\d+/);
  expect(ler("sw.js")).not.toMatch(/\?v=(?!98)\d+/);
});

test("girassóis presentes: estado e pixels amarelos no canvas", async ({ page }) => {
  const erros = await abrir(page);
  const r = await page.evaluate(() => {
    const est = window.__starlight.estado();
    const canvas = document.getElementById("starlightCanvas");
    const ctx = canvas.getContext("2d");
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let amarelos = 0;
    let marrons = 0;
    for (let i = 0; i < img.length; i += 16) {
      const [rr, gg, bb] = [img[i], img[i + 1], img[i + 2]];
      if (rr > 140 && gg > 95 && gg < 200 && bb < 90 && rr - bb > 70) amarelos++; // pétala
      if (rr > 35 && rr < 120 && gg > 18 && gg < 80 && bb < 40) marrons++; // centro
    }
    return { girassois: est.girassois, amarelos, marrons, tema: est.tema };
  });
  expect(r.girassois).toBeGreaterThanOrEqual(20);
  expect(r.amarelos, "sem pixels de pétala amarela").toBeGreaterThan(200);
  expect(r.marrons, "sem pixels de centro marrom").toBeGreaterThan(20);
  expect(erros).toEqual([]);
});

test("orientação simulada move o parallax (calibra e inclina)", async ({ page }) => {
  const erros = await abrir(page);
  await page.evaluate(() => {
    const api = window.__starlight;
    api.recalibrar();
    for (let i = 0; i < 5; i++) api.simularOrientacao(0, 50); // calibra no centro
    api.simularOrientacao(18, 50); // inclina p/ direita: alvo.x -> -1
  });
  await expect.poll(
    () => page.evaluate(() => window.__starlight.estado().parallax.alvo.x),
  ).toBeLessThan(-0.9);
  // Suavização leva o atual junto em ~meio segundo de quadros.
  await expect.poll(
    () => page.evaluate(() => window.__starlight.estado().parallax.atual.x),
    { timeout: 3000 },
  ).toBeLessThan(-0.7);
  const fonte = await page.evaluate(() => window.__starlight.estado().parallax.fonte);
  expect(fonte).toBe("giro");
  expect(erros).toEqual([]);
});

test("evento deviceorientation real também alimenta o parallax", async ({ page }) => {
  // Chromium de teste expõe requestPermission (como iOS): simula o
  // conceder no chip e só então o listener de orientação liga.
  await page.addInitScript(() => {
    window.DeviceOrientationEvent.requestPermission = () => Promise.resolve("granted");
  });
  await abrir(page);
  await page.evaluate(() => window.onAuth("autorizado@fixture.invalid", true));
  await page.locator("#gateEnterBtn").click(); // v97 chip Mover só dentro do app
  const chip = page.locator("#girassolMovimentoBtn");
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(chip).toHaveCount(0);
  await expect.poll(() =>
    page.evaluate(() => window.__starlight.estado().parallax.permissao),
  ).toBe("concedido");
  // Sensor real dispara continuamente; repetir o disparo como ele
  // faria (sem leitura por 2s, o ambiente retoma — comportamento certo).
  await expect.poll(async () => page.evaluate(() => {
    if (!window.__calibrouV77) {
      window.__calibrouV77 = true;
      window.__starlight.recalibrar();
      for (let i = 0; i < 5; i++) {
        window.dispatchEvent(new DeviceOrientationEvent("deviceorientation",
          { gamma: 0, beta: 45 }));
      }
    }
    window.dispatchEvent(new DeviceOrientationEvent("deviceorientation",
      { gamma: -18, beta: 45 }));
    return window.__starlight.estado().parallax.alvo.x;
  })).toBeGreaterThan(0.9);
});

test("permissão negada: chip some e ambiente segue sem travar", async ({ page }) => {
  await page.addInitScript(() => {
    window.DeviceOrientationEvent.requestPermission = () => Promise.resolve("denied");
  });
  const erros = await abrir(page);
  await page.evaluate(() => window.onAuth("autorizado@fixture.invalid", true));
  await page.locator("#gateEnterBtn").click();
  const chip = page.locator("#girassolMovimentoBtn");
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(chip).toHaveCount(0);
  const est = await page.evaluate(() => window.__starlight.estado());
  expect(est.parallax.permissao).toBe("negado");
  expect(est.rodando).toBe(true); // fundo vivo no ambiente
  await expect(page.locator(".bottom-nav")).toBeVisible(); // nada travado
  expect(erros).toEqual([]);
});

test("reduced-motion: parado, sem parallax, sem chip", async ({ page }) => {
  const erros = await abrir(page, { reducedMotion: true });
  const r = await page.evaluate(async () => {
    const antes = window.__starlight.estado();
    await new Promise((res) => setTimeout(res, 600));
    const depois = window.__starlight.estado();
    return {
      rodando: depois.rodando,
      fonte: depois.parallax.fonte,
      atual: depois.parallax.atual,
      quadros: depois.quadrosDesenhados - antes.quadrosDesenhados,
      chip: !!document.getElementById("girassolMovimentoBtn"),
    };
  });
  expect(r.rodando).toBe(false);
  expect(r.fonte).toBe("nenhuma");
  expect(Math.abs(r.atual.x)).toBeLessThan(0.001);
  expect(r.quadros).toBeLessThanOrEqual(1);
  expect(r.chip).toBe(false);
  expect(erros).toEqual([]);
});

test("aba oculta pausa o desenho", async ({ page }) => {
  await abrir(page);
  const r = await page.evaluate(async () => {
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    const antes = window.__starlight.estado();
    await new Promise((res) => setTimeout(res, 500));
    const depois = window.__starlight.estado();
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    return {
      rodandoOculto: antes.rodando,
      quadros: depois.quadrosDesenhados - antes.quadrosDesenhados,
    };
  });
  expect(r.rodandoOculto).toBe(false);
  expect(r.quadros).toBe(0);
});

test("tema escuro redesenha com paleta escura", async ({ page }) => {
  await abrir(page);
  await page.evaluate(() =>
    document.documentElement.setAttribute("data-theme", "dark"));
  await page.waitForTimeout(400);
  const tema = await page.evaluate(() => window.__starlight.estado().tema);
  expect(tema).toBe("escuro");
});
