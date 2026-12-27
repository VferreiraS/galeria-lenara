// v63 — boas-vindas com fotos postadas pelos DOIS (Vitor e Lenara),
// só depois do login; deslogado nenhuma foto; sem foto, arte atual.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appSrc = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
function trecho(de, ate) {
  const a = appSrc.indexOf(de), b = a < 0 ? -1 : appSrc.indexOf(ate, a + de.length);
  if (a < 0 || b < 0) throw new Error("marcador mudou: " + de);
  return appSrc.slice(a, b);
}
const codigo = () => [
  trecho("function mediaSrc(item)", "/* v61: legenda"),
  trecho("/* v63: boas-vindas", "function render() {"),
].join("\n");
async function abrir(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/quality-tests/v63-boas-vindas-fixture.html");
  await page.addScriptTag({ content: codigo() });
}
test("rotação intercala fotos do Vitor e da Lenara, crédito troca", async ({ page }) => {
  await abrir(page);
  const r = await page.evaluate(() => {
    items = [__foto("v1", "Vitor", 300, "#b07d10"), __foto("l1", "Lenara", 200, "#2e5aa8"),
             __foto("v2", "Vitor", 100, "#7a4a00")];
    renderShowcaseFotos();
    const primeira = document.getElementById("showcaseCredit").textContent;
    showcaseFotoIdx++; aplicarFotoBoasVindas();
    const segunda = document.getElementById("showcaseCredit").textContent;
    return { primeira, segunda,
      ordem: fotosBoasVindas().map((i) => i.author),
      bg: document.getElementById("showcaseBgA").getAttribute("src") || "",
      cheia: items[0].dataUrl, mini: items[0].thumb,
      duplicada: !!document.querySelector(".showcase-photo") };
  });
  expect(r.ordem).toEqual(["Vitor", "Lenara", "Vitor"]);
  expect(r.primeira).toContain("Foto de Vitor");
  expect(r.segunda).toContain("Foto de Lenara");
  // v64: fundo é a foto CHEIA (não a miniatura) e ela aparece uma vez
  // só — sem círculo duplicando a mesma foto.
  expect(r.bg).toBe(r.cheia);
  expect(r.bg).not.toBe(r.mini);
  expect(r.duplicada).toBe(false);
});
test("deslogado: nenhuma foto; limpar volta ao crédito da arte", async ({ page }) => {
  await abrir(page);
  const r = await page.evaluate(() => {
    items = [__foto("v1", "Vitor", 300, "#b07d10")];
    renderShowcaseFotos();
    authorized = false;
    const semLogin = fotosBoasVindas().length;
    limparShowcaseFotos();
    return { semLogin,
      bg: document.getElementById("showcaseBgA").getAttribute("src"),
      credito: document.getElementById("showcaseCredit").textContent };
  });
  expect(r.semLogin).toBe(0);
  expect(r.bg).toBeNull();
  expect(r.credito).toContain("van Gogh");
});
test("sem foto postada: não quebra e mantém a arte", async ({ page }) => {
  await abrir(page);
  const credito = await page.evaluate(() => {
    items = [];
    renderShowcaseFotos();
    return document.getElementById("showcaseCredit").textContent;
  });
  expect(credito).toContain("van Gogh");
});
