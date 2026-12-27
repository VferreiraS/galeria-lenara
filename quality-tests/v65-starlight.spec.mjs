// v65 — efeito Starlight (missão Starlight, 21/12/2026): canvas
// decorativo no app sem atrapalhar o gate nem a acessibilidade.
// Rodar isolado:
// npx playwright test -c playwright.quality.config.mjs quality-tests/v65-starlight.spec.mjs
//
// Como funciona: diferente das specs de fixture (v62/v63), aqui o alvo
// é a página REAL do app (/app/), deslogada, servida pelo servidor
// local do playwright.quality.config.mjs — é nela que o canvas, o
// window.__starlight e o gate trancado precisam coexistir. Sem login,
// sem dado real do casal: o gate tem de continuar fechado.
//
// Limitações honestas:
// - Não prova login real, sincronização nem aparelho real
//   (PWA Android/iPhone); prova o estado deslogado no Chromium local.
// - "Sem erros de console": pageerror e console.error contam todos,
//   exceto falha de rede de recurso (net::ERR_*, ex.: Firebase sem
//   internet no ambiente de teste), que não é erro do código do app.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const indexSrc = fs.readFileSync(path.join(ROOT, "app", "index.html"), "utf8");
const stylesSrc = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
const starlightPath = path.join(ROOT, "starlight.js");

async function abrir(page, { reducedMotion = false } = {}) {
  const erros = [];
  page.on("pageerror", (e) => erros.push("pageerror: " + e.message));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const texto = msg.text();
    if (/Failed to load resource.*net::|net::ERR_/.test(texto)) return; // rede, não código
    erros.push("console: " + texto);
  });
  if (reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  // Dá tempo de os scripts do app (e o efeito) inicializarem e de o
  // callback de auth confirmar o estado deslogado.
  await page.waitForTimeout(800);
  return erros;
}

async function gateTrancado(page) {
  await expect(page.locator("body")).toHaveClass(/locked/);
  await expect(page.locator("#authGate")).toBeVisible();
  await expect(page.locator("#gateLoginBtn")).toBeVisible();
  // Nenhum conteúdo do casal visível deslogado: feed e barra somem.
  await expect(page.locator("#main")).toBeHidden();
  await expect(page.locator(".topbar")).toBeHidden();
  const fotosVisiveis = await page.evaluate(() =>
    [...document.querySelectorAll("#main img")].filter((img) => {
      const r = img.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(img).display !== "none";
    }).length);
  expect(fotosVisiveis, "foto do casal visível com o gate trancado").toBe(0);
}

test("guarda: starlight.js existe e está ligado no app", () => {
  expect(fs.existsSync(starlightPath),
    "starlight.js não existe na raiz — efeito ainda não integrado").toBe(true);
  const starlightSrc = fs.readFileSync(starlightPath, "utf8");
  expect(indexSrc, "app/index.html sem canvas#starlightCanvas").toContain('id="starlightCanvas"');
  expect(indexSrc, "app/index.html não carrega starlight.js").toContain("starlight.js");
  expect(starlightSrc, "starlight.js não expõe window.__starlight").toContain("__starlight");
  expect(starlightSrc, "starlight.js sem regenerar()").toContain("regenerar");
  expect(starlightSrc + stylesSrc,
    "ninguém trata prefers-reduced-motion (starlight.js/styles.css)")
    .toContain("prefers-reduced-motion");
});

test("canvas presente, aria-hidden e sem capturar toque", async ({ page }) => {
  const erros = await abrir(page);
  const canvas = page.locator("canvas#starlightCanvas");
  await expect(canvas, "canvas#starlightCanvas ausente na página do app").toHaveCount(1);
  await expect(canvas).toHaveAttribute("aria-hidden", "true");
  const estilo = await canvas.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      pointerEvents: cs.pointerEvents,
      largura: el.width,
      altura: el.height,
      focavel: el.tabIndex >= 0,
    };
  });
  expect(estilo.pointerEvents, "canvas precisa de pointer-events: none").toBe("none");
  expect(estilo.focavel, "canvas decorativo não pode receber foco").toBe(false);
  expect(estilo.largura, "canvas sem largura desenhável").toBeGreaterThan(0);
  expect(estilo.altura, "canvas sem altura desenhável").toBeGreaterThan(0);
  expect(erros, "erros de console/página no app").toEqual([]);
});

test("window.__starlight existe e regenerar() muda a seed", async ({ page }) => {
  const erros = await abrir(page);
  await expect.poll(
    () => page.evaluate(() => typeof window.__starlight),
    { message: "window.__starlight não foi exposto pelo efeito" },
  ).toBe("object");
  const r = await page.evaluate(async () => {
    const lerSeed = () => {
      const api = window.__starlight;
      if (typeof api.getSeed === "function") return api.getSeed();
      if (api.seed !== undefined) return api.seed;
      if (api.semente !== undefined) return api.semente;
      if (api.estado && api.estado.seed !== undefined) return api.estado.seed;
      if (api.state && api.state.seed !== undefined) return api.state.seed;
      return undefined;
    };
    const s = window.__starlight;
    if (typeof s.regenerar !== "function") return { erro: "regenerar não é função" };
    const antes = lerSeed();
    let depois = antes;
    let retorno;
    // Até 5 tentativas: seed aleatória pode repetir por azar uma vez.
    for (let i = 0; i < 5 && depois === antes; i++) {
      retorno = await s.regenerar();
      depois = lerSeed();
      if (depois === undefined && retorno !== undefined) depois = retorno;
    }
    return { antes, depois, retorno };
  });
  expect(r.erro, "API do __starlight incompleta").toBeUndefined();
  expect(r.antes, "seed inicial não exposta (seed/getSeed/estado.seed)").not.toBeUndefined();
  expect(r.depois, "regenerar() não mudou a seed: " + JSON.stringify(r)).not.toBe(r.antes);
  expect(erros, "erros de console/página no app").toEqual([]);
});

test("reduced-motion: efeito não quebra e gate segue trancado", async ({ page }) => {
  const erros = await abrir(page, { reducedMotion: true });
  const reduzido = await page.evaluate(() =>
    matchMedia("(prefers-reduced-motion: reduce)").matches);
  expect(reduzido, "emulação de reduced-motion não pegou").toBe(true);
  // Canvas pode ficar parado/escondido, mas tem de existir e o
  // regenerar() não pode lançar exceção nesse modo.
  await expect(page.locator("canvas#starlightCanvas")).toHaveCount(1);
  const r = await page.evaluate(async () => {
    if (!window.__starlight) return "sem __starlight";
    try {
      await window.__starlight.regenerar();
      return "ok";
    } catch (e) {
      return "lançou: " + e.message;
    }
  });
  expect(r, "regenerar() em reduced-motion").toBe("ok");
  await gateTrancado(page);
  expect(erros, "erros de console/página em reduced-motion").toEqual([]);
});

test("gate continua trancado sem conteúdo do casal, sem erros", async ({ page }) => {
  const erros = await abrir(page);
  await gateTrancado(page);
  // O efeito não pode ter destrancado nada nem vazado foto/texto:
  // segue deslogado mesmo depois de regenerar o céu.
  await page.evaluate(async () => {
    if (window.__starlight && typeof window.__starlight.regenerar === "function") {
      await window.__starlight.regenerar();
    }
  });
  await gateTrancado(page);
  expect(erros, "erros de console/página no app").toEqual([]);
});
