// v98 — 3 cortes aprovados por Vitor (28/12/2026): Compartilhar perfil
// fora; login 6 visuais -> 3 (cheia/minimal/glass, removido migra p/
// cheia); landing sem capítulos e sem CTA final repetido.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const REMOVIDOS = ["split", "social", "creative"];

async function abrir(page, rota = "/app/") {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:"))
      return route.continue();
    return route.abort();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(rota, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  return erros;
}

test("bump v99 consistente", () => {
  for (const f of ["index.html", "app/index.html", "sw.js", "manifest.webmanifest", "firebase-sync.js", "app.js"])
    expect(ler(f), f).not.toContain("?v=98");
  expect(ler("sw.js")).toContain('const CACHE = "galeria-lenara-v99"');
  expect(ler("app/index.html").split("versão v99").length - 1).toBe(2);
  expect(ler("app/index.html")).not.toMatch(/versão v(?!99)\d+/);
});

test("corte 1: Compartilhar perfil fora, Editar e lbShare ficam", async ({ page }) => {
  expect(ler("app/index.html")).not.toContain("igShareBtn");
  expect(ler("app.js")).not.toContain("igShareBtn");
  const erros = await abrir(page);
  await page.evaluate(() => {
    document.body.classList.remove("locked");
    document.getElementById("profileView").hidden = false;
  });
  await expect(page.locator("#igShareBtn")).toHaveCount(0);
  await expect(page.locator("#igEditBtn")).toHaveCount(1);
  await expect(page.locator("#lbShare")).toHaveCount(1); // foto não foi cortada
  const box = await page.locator("#igEditBtn").boundingBox();
  if (box) expect(box.height).toBeGreaterThanOrEqual(44);
  expect(erros).toEqual([]);
});

test("corte 2 estático: só cheia/minimal/glass", () => {
  const html = ler("app/index.html");
  const opcoes = [...html.matchAll(/data-gate-style-option="(\w+)"/g)].map((m) => m[1]);
  expect(opcoes).toEqual(["cheia", "minimal", "glass"]);
  for (const e of REMOVIDOS) {
    expect(ler("styles.css")).not.toContain(`data-gate-style="${e}"`);
    expect(ler("app.js")).not.toContain(`"${e}":`);
  }
  expect(ler("app.js")).toContain('GATE_ESTILOS = ["cheia", "minimal", "glass"]');
});

for (const removido of REMOVIDOS) {
  test(`corte 2 migração: salvo ${removido} abre em cheia e regrava`, async ({ page }) => {
    await page.addInitScript((estilo) => {
      if (sessionStorage.getItem("seed-v99")) return;
      sessionStorage.setItem("seed-v99", "1");
      localStorage.setItem("galeria-gate-v96", "1");
      localStorage.setItem("galeria-gate-estilo", estilo);
    }, removido);
    const erros = await abrir(page);
    await expect(page.locator("#authGate")).toHaveAttribute("data-gate-style", "cheia");
    await expect(page.locator('[data-gate-style-option="cheia"]')).toHaveAttribute("aria-pressed", "true");
    expect(await page.evaluate(() => localStorage.getItem("galeria-gate-estilo"))).toBe("cheia");
    await expect(page.locator("#gateLoginBtn")).toBeVisible();
    expect(erros).toEqual([]);
  });
}

for (const mantido of ["minimal", "glass"]) {
  test(`corte 2 controle: salvo ${mantido} continua respeitado`, async ({ page }) => {
    await page.addInitScript((estilo) => {
      if (sessionStorage.getItem("seed-v99")) return;
      sessionStorage.setItem("seed-v99", "1");
      localStorage.setItem("galeria-gate-v96", "1");
      localStorage.setItem("galeria-gate-estilo", estilo);
    }, mantido);
    const erros = await abrir(page);
    await expect(page.locator("#authGate")).toHaveAttribute("data-gate-style", mantido);
    expect(erros).toEqual([]);
  });
}

test("corte 3: landing sem capítulos/CTA final, altura medida", async ({ page }) => {
  const landing = ler("index.html");
  expect(landing).not.toContain('id="fotos"');
  expect(landing).not.toContain('href="#fotos"');
  expect(landing).not.toContain("chapters");
  expect(landing).not.toContain("<h3>Guardar</h3>");
  expect(landing.split("Entrar na galeria").length - 1).toBe(2);
  for (const id of ['id="modulos"', 'id="comecar"']) expect(landing).toContain(id);
  expect(ler("landing.css")).not.toContain("chapter");
  const erros = await abrir(page, "/");
  const altura = await page.evaluate(() => document.documentElement.scrollHeight);
  console.log(`landing v99 scrollHeight 390px: ${altura}px = ${(altura / 844).toFixed(2)} telas`);
  // Corte aprovado aplicado; meta <=5 telas exigiria cortar além do
  // aprovado (hero/demo/módulos/como começar mantidos) — número honesto.
  expect(altura).toBeLessThan(7743); // antes v97 medido: 7.743px
  expect(erros).toEqual([]);
});
