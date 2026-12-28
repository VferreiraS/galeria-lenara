// v81 — logo dourada premium escolhida pelo Vitor (23/12/2026).
// Ícones/favicon regenerados da arte nova; logo no gate, no header
// do app e na landing. Sem login real, sem dado do casal.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

// Dimensões PNG direto do IHDR (bytes 16-24), sem biblioteca.
function dimensoesPng(f) {
  const b = fs.readFileSync(path.join(ROOT, f));
  expect(b.subarray(1, 4).toString("ascii"), f).toBe("PNG");
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

test("bump v99 consistente (?v=, CACHE, versão visível, sem ?v=87)", () => {
  for (const f of ["app/index.html", "index.html", "sw.js", "manifest.webmanifest", "app.js", "firebase-sync.js"]) {
    expect(ler(f), f).not.toContain("?v=87");
    expect(ler(f), f).toMatch(/v99|v=99/);
  }
  expect(ler("sw.js")).toContain('const CACHE = "galeria-lenara-v99"');
  expect(ler("app/index.html")).toContain("versão v99");
});

test("ícones regenerados com dimensões certas", () => {
  expect(dimensoesPng("icons/icon-192.png")).toEqual([192, 192]);
  expect(dimensoesPng("icons/icon-512.png")).toEqual([512, 512]);
  expect(dimensoesPng("icons/icon-maskable-512.png")).toEqual([512, 512]);
  expect(dimensoesPng("icons/apple-touch-icon.png")).toEqual([180, 180]);
  expect(dimensoesPng("icons/favicon-32.png")).toEqual([32, 32]);
  const ico = fs.readFileSync(path.join(ROOT, "icons/favicon.ico"));
  expect(ico.readUInt16LE(0)).toBe(0);
  expect(ico.readUInt16LE(2)).toBe(1); // tipo ícone
  expect(ico.readUInt16LE(4)).toBe(3); // 16/32/48
});

test("favicon e apple-touch apontam para a logo nova nos dois HTMLs", () => {
  for (const f of ["index.html", "app/index.html"]) {
    const html = ler(f);
    expect(html, f).toContain("icons/favicon-32.png?v=99");
    expect(html, f).toContain("icons/favicon.ico?v=99");
    expect(html, f).toContain("icons/apple-touch-icon.png?v=99");
    expect(html, f).not.toContain("icon.svg");
  }
  const manifest = JSON.parse(ler("manifest.webmanifest"));
  expect(manifest.background_color).toBe("#000000"); // v97 AMOLED
  expect(manifest.theme_color).toBe("#000000"); // v97 AMOLED
  for (const icone of manifest.icons) expect(icone.src).toContain("?v=99");
  expect(ler("sw.js")).toContain("./icons/favicon-32.png?v=99");
  expect(ler("sw.js")).not.toContain("icon.svg");
});

test("logo nova na interface: gate, header e landing", () => {
  const app = ler("app/index.html");
  expect(app).toMatch(/gate-medal[^>]*><img src="\.\.\/icons\/icon-192\.png\?v=99" alt=""/);
  expect(app).toMatch(/brand-logo[^>]*><img src="\.\.\/icons\/icon-192\.png\?v=99" alt="Vitor e Lenara"/);
  const landing = ler("index.html");
  expect(landing.match(/icons\/icon-192\.png\?v=99/g)).toHaveLength(2);
  expect(ler("styles.css")).toContain(".gate-medal img");
  expect(ler("styles.css")).toContain(".brand-logo img");
});

async function abrir(page, rota, tema) {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:"))
      return route.continue();
    return route.abort();
  });
  if (tema === "escuro")
    await page.addInitScript(() => localStorage.setItem("galeria-prefs", JSON.stringify({ dark: true })));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(rota, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(800);
}

for (const tema of ["claro", "escuro"]) {
  test(`gate mostra a logo dourada carregada (${tema}) + axe`, async ({ page }) => {
    await abrir(page, "/app/", tema);
    const medal = page.locator(".gate-medal img");
    await expect(medal).toBeVisible();
    const natural = await medal.evaluate((img) => img.naturalWidth);
    expect(natural).toBe(192);
    const header = page.locator(".brand-logo img");
    expect(await header.evaluate((img) => img.naturalWidth)).toBe(192);
    const resultados = await new AxeBuilder({ page }).include("#authGate").analyze();
    const graves = resultados.violations.filter((v) => ["critical", "serious"].includes(v.impact));
    expect(graves).toEqual([]);
  });
}

test("landing mostra a logo dourada carregada", async ({ page }) => {
  await abrir(page, "/", "claro");
  const logos = page.locator('img[src*="icons/icon-192.png"]');
  await expect(logos).toHaveCount(2);
  for (const img of await logos.all())
    expect(await img.evaluate((el) => el.naturalWidth)).toBe(192);
});
