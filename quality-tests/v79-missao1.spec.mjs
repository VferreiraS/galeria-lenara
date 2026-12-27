// v79 — Missão 1 dos 20 agentes fixos (23/12/2026): Neste dia,
// empty states, skeleton, rolagem nativa, selo/persistência,
// Trusted Types Report-Only, bump consistente.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const appSrc = ler("app.js");
const html = ler("app/index.html");
const css = ler("styles.css");
const vercel = ler("vercel.json");

test("bump v97 consistente em todos os arquivos públicos", () => {
  for (const f of ["app/index.html", "index.html", "sw.js", "manifest.webmanifest", "app.js", "firebase-sync.js"]) {
    expect(ler(f), f).not.toContain("?v=79");
    expect(ler(f), f).toMatch(/v97|v=97/);
  }
  expect(ler("sw.js")).toContain("galeria-lenara-v97");
  expect(html).toContain("versão v97");
});

test("Neste dia: memória do mesmo dia vence; sem foto antiga, nada", async ({ page }) => {
  await page.goto("/quality-tests/v75-dois-toques-fixture.html");
  const trecho = appSrc.slice(appSrc.indexOf("function memoriaDoDia"),
    appSrc.indexOf("function renderNesteDia"));
  await page.evaluate(() => {
    const hoje = new Date();
    const md = String(hoje.getMonth() + 1).padStart(2, "0") + "-" + String(hoje.getDate()).padStart(2, "0");
    window.__md = md; window.__ano = hoje.getFullYear();
    window.todayLocal = () => hoje.getFullYear() + "-" + md;
    window.isStory = (i) => i.type === "story";
    window.poesiaFutura = () => false;
    items = [
      { id: "recente", date: hoje.getFullYear() + "-" + md, dataUrl: "data:," },
      { id: "mesmo-dia", date: (hoje.getFullYear() - 1) + "-" + md, dataUrl: "data:," },
      { id: "outra", date: "2020-01-15", dataUrl: "data:," },
    ];
  });
  await page.addScriptTag({ content: trecho });
  const r = await page.evaluate(() => {
    const a = memoriaDoDia();
    items = [{ id: "hoje", date: window.__ano + "-" + window.__md, dataUrl: "data:," }];
    const b = memoriaDoDia();
    return { a: a?.post.id, titulo: a?.titulo, b };
  });
  expect(r.a).toBe("mesmo-dia");
  expect(r.titulo).toContain("Neste dia");
  expect(r.b).toBeNull();
  expect(html).toContain('id="nesteDia"');
  expect(appSrc).toContain("renderNesteDia(); pedirPersistencia();");
});

test("empty states acolhedores + skeleton + rolagem nativa", () => {
  expect(appSrc).toContain("O jardim está esperando a primeira memória");
  expect(appSrc).toContain("Limpar busca para ver tudo de novo");
  expect(css).toContain("vl-skeleton");
  expect(css).toContain("@supports (animation-timeline:view())");
  expect(css).toContain("prefers-reduced-motion:reduce");
});

test("selo do ícone, persistência e Trusted Types Report-Only", () => {
  expect(appSrc).toContain("navigator.setAppBadge");
  expect(appSrc).toContain("navigator.storage.persist");
  expect(vercel).toContain("Content-Security-Policy-Report-Only");
  expect(vercel).toContain("require-trusted-types-for 'script'");
  // CSP principal intacta (sem trusted-types bloqueante)
  expect(vercel).not.toContain("trusted-types default");
});

test("gate segue com Entrar e girassóis (v77/v78 preservados)", async ({ page }) => {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:"))
      return route.continue();
    return route.abort();
  });
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(700);
  await expect(page.locator("#nesteDia")).toBeHidden();
  await expect(page.locator("body")).toContainText("versão v97");
});
