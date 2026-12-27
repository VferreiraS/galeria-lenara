// v72 — mapas depois da perda de Geocoding / Maps Static na Browser key.
// Veredito (22/12/2026): o mapa NÃO usa a chave do Firebase nem nenhuma API
// paga/chaveada do Google Maps. Usa o embed gratuito sem chave
// (maps.google.com/maps?q=...&output=embed), links externos (Google/Apple
// Maps) e navigator.geolocation (GPS do aparelho, sem rede). Este spec
// trava isso: se alguém trocar por Geocoding, Static Maps, Maps JS ou
// Embed API v1 (todas pedem chave), a suíte fica vermelha.
// O código testado é o REAL: trecho "Localização + Google Maps" de app.js
// e a folha #mapSheet de app/index.html, sem réplica da lógica.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

const PROIBIDO = /geocod|staticmap|maps\.googleapis\.com|\/maps\/embed\/v1|maps\/api\/js|[?&]key=/i;
const PUBLICOS = ["app.js", "app/index.html", "index.html", "styles.css", "vercel.json",
  "firebase-sync.js", "sw.js", "landing.js", "manifest.webmanifest"];

function trechoMapas() {
  const src = ler("app.js");
  const ini = src.indexOf("/* ---------- Localização + Google Maps");
  const fim = src.indexOf("/* ---------------- Eventos ---------------- */");
  expect(ini, "trecho de mapas sumiu de app.js").toBeGreaterThan(-1);
  expect(fim).toBeGreaterThan(ini);
  return src.slice(ini, fim);
}
function folhaMapa() {
  const html = ler("app/index.html");
  const m = html.match(/<div id="mapBackdrop"[\s\S]*?<\/section>/);
  expect(m, "folha #mapSheet sumiu de app/index.html").not.toBeNull();
  return m[0];
}
function diretiva(csp, nome) {
  return csp.split(";").map((s) => s.trim()).find((s) => s.startsWith(nome + " ")) || "";
}

test("nenhum arquivo publicado chama Geocoding, Static Maps ou API de mapa com chave", () => {
  for (const f of PUBLICOS) {
    const linhas = ler(f).split("\n");
    linhas.forEach((l, i) => {
      if (/data:[a-z]+\/[a-z0-9.+-]+;base64,/i.test(l)) return; // fontes/imagens embutidas
      expect(PROIBIDO.test(l), `${f}:${i + 1} → ${l.trim().slice(0, 120)}`).toBe(false);
    });
  }
  const mapas = trechoMapas();
  expect(mapas).toContain('"https://maps.google.com/maps?q="');
  expect(mapas).toContain('"&hl=pt-BR&output=embed"');
  expect(mapas).toContain("navigator.geolocation.getCurrentPosition");
});

test("CSP de mapas é só frame do embed — sem googleapis de mapas em img/connect", () => {
  const meta = ler("app/index.html").match(/Content-Security-Policy" content="([^"]+)"/)[1];
  const cfg = JSON.parse(ler("vercel.json"));
  const cspDe = (rotas) => cfg.headers.filter((r) => rotas.includes(r.source)).flatMap((r) => r.headers)
    .filter((h) => h.key === "Content-Security-Policy").map((h) => h.value);
  // landing não tem mapa: nenhum frame liberado
  for (const csp of cspDe(["/", "/index.html"])) expect(csp).not.toMatch(/maps\.google|googleapis\.com\/maps/);
  const csps = [meta, ...cspDe(["/app/", "/app/index.html"])];
  expect(csps.length).toBe(3);
  for (const csp of csps) {
    const frame = diretiva(csp, "frame-src");
    expect(frame).toContain("https://maps.google.com");
    expect(frame).toContain("https://www.google.com"); // destino do 301 do embed
    expect(diretiva(csp, "img-src")).not.toMatch(/maps\.|googleapis/);
    expect(diretiva(csp, "connect-src")).not.toMatch(/maps\.googleapis/);
    // login Google intacto
    expect(diretiva(csp, "script-src")).toContain("https://apis.google.com");
    expect(frame).toContain("https://apis.google.com");
    expect(frame).toContain("https://*.firebaseapp.com");
  }
});

test("abrir/buscar/GPS no mapa só carrega o embed sem chave (nenhuma chamada a API de mapas)", async ({ browser }) => {
  const ctx = await browser.newContext({
    permissions: ["geolocation"],
    geolocation: { latitude: -15.601411, longitude: -56.097892 }
  });
  const page = await ctx.newPage();
  const externos = [];
  await page.route("**/*", (route) => {
    const u = route.request().url();
    if (u.startsWith("http://127.0.0.1")) return route.continue();
    externos.push(u);
    return route.fulfill({ status: 200, contentType: "text/html", body: "<p>mapa fictício</p>" });
  });
  await page.goto("/quality-tests/v61-fixture.html");
  await page.evaluate(({ folha, codigo }) => {
    document.body.insertAdjacentHTML("beforeend", folha +
      '<input id="placeInput"><input id="textPlaceInput"><span id="locationStatus"></span>' +
      '<span id="textLocationStatus"></span><button id="clearLocationBtn" hidden></button>');
    const s = document.createElement("script");
    s.textContent = `
      var publishType = "photo", pendingLocation = null, overlayPopSkip = 0;
      function $(id) { return document.getElementById(id); }
      function fmtDate(d) { return d || ""; }
      function snackbar(m) { window.__snack = m; }
      function vibrate() {}
      ${codigo}
      window.__mapas = { openMapView, openMapPicker, searchMapPlace, useMyLocation,
        closeMapSheet, confirmMapPlace, get pending() { return pendingLocation; } };`;
    document.body.appendChild(s);
  }, { folha: folhaMapa(), codigo: trechoMapas() });

  // 1) post antigo com lat/lng → visualizar
  await page.evaluate(() => window.__mapas.openMapView(
    { place: "Parque Mãe Bonifácia", lat: -15.58, lng: -56.09, date: "2026-12-01", author: "Vitor" }));
  await expect(page.locator("#mapSheet")).toBeVisible();
  const srcView = await page.locator("#mapFrame").getAttribute("src");
  expect(srcView).toBe("https://maps.google.com/maps?q=-15.58%2C-56.09&z=16&hl=pt-BR&output=embed");
  expect(await page.locator("#mapGoogle").getAttribute("href")).toMatch(/^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);
  expect(await page.locator("#mapApple").getAttribute("href")).toMatch(/^https:\/\/maps\.apple\.com\//);
  await page.evaluate(() => window.__mapas.closeMapSheet(true));

  // 2) post antigo só com nome → visualizar por busca de nome
  await page.evaluate(() => window.__mapas.openMapView({ place: "Cuiabá", lat: null, lng: null }));
  expect(await page.locator("#mapFrame").getAttribute("src")).toContain("q=Cuiab%C3%A1&z=15");
  await page.evaluate(() => window.__mapas.closeMapSheet(true));

  // 3) escolher: busca pelo nome + GPS do aparelho
  await page.evaluate(() => window.__mapas.openMapPicker());
  await page.fill("#mapSearchInput", "Praça Popular, Cuiabá");
  await page.evaluate(() => window.__mapas.searchMapPlace());
  const gps = await page.evaluate(() => new Promise((ok) => window.__mapas.useMyLocation((lat, lng) => ok({ lat, lng }))));
  expect(gps).toEqual({ lat: -15.601, lng: -56.098 }); // v76: GPS só grava ao confirmar
  await page.waitForTimeout(300);

  expect(externos.length).toBeGreaterThan(0);
  for (const u of externos) {
    expect(u, "rede externa fora do embed sem chave").toMatch(/^https:\/\/maps\.google\.com\/maps\?q=[^&]+&z=\d+&hl=pt-BR&output=embed$/);
    expect(PROIBIDO.test(u)).toBe(false);
  }
  await ctx.close();
});
