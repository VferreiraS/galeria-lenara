// v92 — animações mais reais (libs GitHub vendorizadas) + toque rico:
// tap interage, arrastar devagar mexe na cena, segurar carrega,
// deslize rápido troca, gesto nos chips não troca.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

async function abrir(page) {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    return route.abort();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await page.evaluate(() => window.onAuth("autorizado@fixture.invalid", true));
  await page.locator("#gateEnterBtn").click();
  await page.waitForTimeout(400);
  await page.locator("#buqueBtn").click();
  await expect(page.locator(".buque-overlay")).toBeVisible();
  return erros;
}
const interacoes = (page) => page.evaluate(() => window.GaleriaAnimacoes.estado().interacoes);
const atual = (page) => page.evaluate(() => window.GaleriaAnimacoes.atual());

test("libs vendorizadas com licença, sem CDN/eval, no precache", () => {
  for (const f of ["vendor/simplex-noise.js", "vendor/canvas-confetti.js"]) {
    const fonte = ler(f);
    expect(fonte.length, f).toBeGreaterThan(5000);
    expect(fonte, f).not.toContain("eval(");
    expect(fonte, f).not.toContain("new Function");
  }
  expect(ler("vendor/simplex-noise.js")).toContain("MIT License");
  expect(ler("vendor/canvas-confetti.js")).toContain("ISC License");
  expect(ler("sw.js")).toContain("./vendor/simplex-noise.js?v=99");
  expect(ler("sw.js")).toContain("./vendor/canvas-confetti.js?v=99");
  expect(ler("app/index.html")).toContain("../vendor/simplex-noise.js?v=99");
  expect(ler("animacoes.js")).not.toMatch(/https?:\/\//);
});

test("tap, arrastar devagar e segurar interagem sem trocar de animação", async ({ page }) => {
  const erros = await abrir(page);
  await page.locator('.anim-chip[data-anim="fogos"]').click();
  await page.waitForTimeout(600);
  const antes = await interacoes(page);
  /* tap no céu lança fogo */
  await page.mouse.click(195, 300);
  await page.waitForTimeout(250);
  expect(await interacoes(page)).toBeGreaterThan(antes);
  expect(await atual(page)).toBe("fogos");
  /* arrastar devagar: sequência de mini-fogos, sem trocar */
  const antesDrag = await interacoes(page);
  await page.mouse.move(80, 320);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) {
    await page.mouse.move(80 + i * 18, 320 - i * 6);
    await page.waitForTimeout(90);
  }
  await page.mouse.up();
  expect(await interacoes(page)).toBeGreaterThan(antesDrag);
  expect(await atual(page)).toBe("fogos");
  /* segurar carrega e soltar explode */
  const antesHold = await interacoes(page);
  await page.mouse.move(195, 280);
  await page.mouse.down();
  await page.waitForTimeout(650);
  await page.mouse.up();
  await page.waitForTimeout(250);
  expect(await interacoes(page)).toBeGreaterThanOrEqual(antesHold + 2);
  expect(await atual(page)).toBe("fogos");
  expect(erros).toEqual([]);
});

test("deslize rápido troca; gesto nos chips não troca", async ({ page }) => {
  await abrir(page);
  await page.locator('.anim-chip[data-anim="onda"]').click();
  await page.waitForTimeout(500);
  /* Deslize despachado síncrono: com mouse real, sob a carga da suíte
     completa os passos atrasam, a velocidade cai abaixo do limiar e o
     gesto vira "arrastar devagar" (flake visto em 25/12, 339/340). */
  await page.evaluate(() => {
    const canvas = document.querySelector(".anim-canvas");
    const ev = (type, x, y) => canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerId: 7, clientX: x, clientY: y,
    }));
    ev("pointerdown", 330, 400);
    ev("pointermove", 240, 402);
    ev("pointermove", 150, 405);
    ev("pointerup", 120, 405);
  });
  await expect.poll(() => atual(page)).toBe("jardim");
  /* arrastar sobre os chips não deve trocar junto */
  const chip = await page.locator('.anim-chip[data-anim="jardim"]').boundingBox();
  await page.mouse.move(chip.x + chip.width / 2, chip.y + chip.height / 2);
  await page.mouse.down();
  await page.mouse.move(chip.x - 140, chip.y + chip.height / 2, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect(await atual(page)).toBe("jardim");
});

test("cada animação responde ao toque (interacoes sobe)", async ({ page }) => {
  const erros = await abrir(page);
  for (const id of ["girassol", "ascii", "flores", "lavanda", "onda", "jardim"]) {
    await page.locator('.anim-chip[data-anim="' + id + '"]').click();
    await page.waitForTimeout(450);
    const antes = await interacoes(page);
    await page.mouse.click(195, 380);
    await page.waitForTimeout(200);
    expect(await interacoes(page), id).toBeGreaterThan(antes);
    expect(await atual(page)).toBe(id);
  }
  const estado = await page.evaluate(() => window.GaleriaAnimacoes.estado());
  expect(estado.libs.simplex).toBe(true);
  expect(estado.dpr).toBeLessThanOrEqual(1.5);
  expect(erros).toEqual([]);
});
