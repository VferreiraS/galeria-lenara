// v95 — céu real de Cuiabá/Várzea Grande (Frente 1: ceu.js/ceu.css).
// Contrato: Open-Meteo sem chave influencia a animação de fundo
// (canvas #ceuCanvas.ceu-canvas atrás do conteúdo, z-index 0,
// pointer-events none; chuva/nublado/limpo/pôr do sol/noite);
// fase da lua local (chip #ceuLuaChip com nome + % iluminada);
// NASA images-api sem chave = fundo do #authGate com crossfade
// entre 2 imagens + crédito visível, cache 1 dia, fallback arte
// Van Gogh; clima cache 30 min + fallback offline (último clima ou
// hora local); interruptor #prefCeu "Céu real 🌦️" em #cfgAppearance,
// ligado por padrão, localStorage["galeria-ceu"] on/off;
// window.GaleriaCeu {ligado, definir, estado, destruir, luaEm,
// alternarNasa}; estado() {clima, codigo, dia, modo, temperatura,
// fonte, lua:{fase, iluminada}, nasa:{ativo, credito, alternando}}.
// NOTA DE MONTAGEM: enquanto index.html/sw.js não referenciarem
// ceu.css/ceu.js, este spec simula a integração reescrevendo só a
// resposta HTML da fixture (referências ../ceu.css|js + domínios
// CSP do céu) — nenhum arquivo do app é tocado. Depois da
// integração, a reescrita vira no-op e vale o HTML real.
// Fixtures sintéticas (.invalid), sem login real, sem dado do casal,
// sem rede real: Open-Meteo/NASA são sempre mockados ou abortados.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

test.use({ timezoneId: "America/Cuiaba" });

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const CHAVE = "galeria-ceu";
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

// Horário de Cuiabá agora + minutos, no formato "AAAA-MM-DDTHH:MM"
// que a Open-Meteo devolve (hora local sem fuso).
function horaCuiabaMais(minutos) {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Cuiaba",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date());
  const v = Object.fromEntries(partes.map((p) => [p.type, Number(p.value)]));
  const base = Date.UTC(v.year, v.month - 1, v.day, v.hour % 24, v.minute) + minutos * 60000;
  const d = new Date(base);
  const dois = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${dois(d.getUTCMonth() + 1)}-${dois(d.getUTCDate())}` +
    `T${dois(d.getUTCHours())}:${dois(d.getUTCMinutes())}`;
}

const payloadClima = ({ codigo = 0, dia = 1, temp = 31, porDoSolEmMin = 240 } = {}) => ({
  current: { temperature_2m: temp, weather_code: codigo, is_day: dia },
  daily: { sunrise: [horaCuiabaMais(-600)], sunset: [horaCuiabaMais(porDoSolEmMin)] },
});

const itemNasa = (nome, centro) => ({
  links: [{ href: `https://images-assets.nasa.gov/image/${nome}/${nome}~orig.jpg` }],
  data: [{ title: `Nebulosa ${nome}`, center: centro, media_type: "image" }],
});
const payloadNasa = () => ({
  collection: { items: [itemNasa("alfa", "JPL"), itemNasa("beta", "GSFC"), itemNasa("gama", "JPL")] },
});

async function injetarSePreciso(page) {
  const jaTem = await page.evaluate(() => typeof window.GaleriaCeu !== "undefined");
  if (jaTem) return;
  const origem = new URL(page.url()).origin;
  await page.addStyleTag({ url: origem + "/ceu.css" });
  await page.addScriptTag({ url: origem + "/ceu.js" });
}

// Simula a montagem na resposta HTML (só no teste): referencia
// ceu.css/ceu.js e libera os domínios do céu na CSP meta, se o
// index real ainda não fizer isso.
function simularMontagem(html) {
  let saida = html;
  if (!saida.includes("api.open-meteo.com")) {
    saida = saida.replace("connect-src 'self'", "connect-src 'self' https://api.open-meteo.com https://images-api.nasa.gov");
    saida = saida.replace("img-src 'self'", "img-src 'self' https://images-assets.nasa.gov");
  }
  if (!saida.includes("ceu.css")) saida = saida.replace("</head>", '<link rel="stylesheet" href="../ceu.css"></head>');
  if (!saida.includes("ceu.js")) saida = saida.replace("</body>", '<script src="../ceu.js" defer></script></body>');
  return saida;
}

async function abrir(page, {
  clima = payloadClima(), nasa = payloadNasa(), pref = null,
  escuro = false, reducedMotion = false, semear = null,
} = {}) {
  const erros = [];
  const pedidos = [];
  page.on("pageerror", (e) => erros.push(e.message));
  page.on("request", (r) => pedidos.push(r.url()));
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url)) {
      const caminho = new URL(url).pathname;
      if (route.request().resourceType() === "document" && (caminho === "/app/" || caminho === "/app/index.html")) {
        const resposta = await route.fetch();
        const html = simularMontagem(await resposta.text());
        return route.fulfill({ response: resposta, body: html, contentType: "text/html; charset=utf-8" });
      }
      return route.continue();
    }
    if (url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    if (url.startsWith("https://api.open-meteo.com/")) {
      return clima === "abort"
        ? route.abort()
        : route.fulfill({ contentType: "application/json", body: JSON.stringify(clima) });
    }
    if (url.startsWith("https://images-api.nasa.gov/")) {
      return nasa === "abort"
        ? route.abort()
        : route.fulfill({ contentType: "application/json", body: JSON.stringify(nasa) });
    }
    if (url.startsWith("https://images-assets.nasa.gov/")) {
      return route.fulfill({ contentType: "image/png", body: PNG_1PX });
    }
    return route.abort();
  });
  if (reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
  if (escuro) await page.addInitScript(() => localStorage.setItem("galeria-prefs", JSON.stringify({ dark: true })));
  if (pref !== null) await page.addInitScript((v) => localStorage.setItem("galeria-ceu", v), pref);
  if (semear) await page.addInitScript(semear);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(700);
  await expect(page.locator("#authGate")).toBeVisible();
  await injetarSePreciso(page);
  await expect.poll(() => page.evaluate(() => typeof window.GaleriaCeu)).toBe("object");
  return { erros, pedidos };
}

const estado = (page) => page.evaluate(() => window.GaleriaCeu.estado());
async function destrancarCeu(page) { // v97 chip da lua só dentro do app
  if (!(await page.evaluate(() => document.body.classList.contains("locked")))) return;
  await page.evaluate(() => window.onAuth("autorizado@fixture.invalid", true));
  await page.locator("#gateEnterBtn").click();
  await page.waitForTimeout(300);
}
const quadro = (page) => page.evaluate(() => {
  const c = document.getElementById("ceuCanvas");
  return c ? c.toDataURL() : null;
});
const visiveis = (page, sel) => page.evaluate((s) =>
  [...document.querySelectorAll(s)].filter((e) => {
    const cs = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    return cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0;
  }).length, sel);

test("arquivos ceu.js/css existem e respeitam o contrato (sem HTML externo, sem estilo inline)", () => {
  for (const f of ["ceu.js", "ceu.css"]) {
    expect(fs.existsSync(path.join(ROOT, f)), f).toBe(true);
    expect(ler(f).length, f).toBeGreaterThan(500);
  }
  const js = ler("ceu.js");
  const css = ler("ceu.css");
  expect(js).toContain(CHAVE);
  expect(js).toContain("GaleriaCeu");
  expect(js).toContain("api.open-meteo.com");
  expect(js).toContain("latitude=-15.6014");
  expect(js).toContain("images-api.nasa.gov");
  expect(js).toContain("images-assets.nasa.gov");
  expect(js).not.toMatch(/\.innerHTML\s*=/);
  expect(js).not.toMatch(/\.style\./);
  expect(js).toContain("prefers-reduced-motion");
  expect(css).toContain(".ceu-canvas");
  expect(css).toContain("pointer-events: none");
  expect(css).toContain("prefers-reduced-motion");
  expect(css).toContain('html[data-theme="dark"]');
});

test("chuva (mock Open-Meteo): estado, canvas atrás, chip da lua e movimento", async ({ page }) => {
  const { erros, pedidos } = await abrir(page, {
    clima: payloadClima({ codigo: 61, dia: 1, temp: 24 }),
  });
  await expect.poll(async () => (await estado(page)).fonte).toBe("rede");
  const e = await estado(page);
  expect(e.ligado).toBe(true);
  expect(e.clima).toBe("chuva");
  expect(e.modo).toBe("chuva");
  expect(e.codigo).toBe(61);
  expect(e.dia).toBe(true);
  expect(e.temperatura).toBe(24);
  expect(e.lua.fase).toMatch(/^(nova|crescente|cheia|minguante)$/);
  expect(e.lua.iluminada).toBeGreaterThanOrEqual(0);
  expect(e.lua.iluminada).toBeLessThanOrEqual(100);
  expect(pedidos.some((u) => u.startsWith("https://api.open-meteo.com/"))).toBe(true);
  expect(await page.evaluate((k) => localStorage.getItem(k), CHAVE)).toBeNull(); // ausente = ligado

  await expect.poll(() => visiveis(page, "#ceuCanvas.ceu-canvas")).toBe(1);
  const camada = await page.locator("#ceuCanvas").evaluate((el) => {
    const cs = getComputedStyle(el);
    return { z: cs.zIndex, toque: cs.pointerEvents, posicao: cs.position, aria: el.getAttribute("aria-hidden") };
  });
  expect(camada).toEqual({ z: "0", toque: "none", posicao: "fixed", aria: "true" });

  await destrancarCeu(page);
  await expect.poll(() => visiveis(page, "#ceuLuaChip")).toBe(1);
  await expect(page.locator("#ceuLuaChip .ceu-lua-fase")).toContainText(/Lua (nova|crescente|cheia|minguante) · \d+%/);
  await expect(page.locator("#ceuLuaChip .ceu-lua-clima")).toContainText("chuva · 24° em Cuiabá");
  const chipToque = await page.locator("#ceuLuaChip").evaluate((el) => getComputedStyle(el).pointerEvents);
  expect(chipToque).toBe("none");

  const btn = page.locator("#cfgAppearance #prefCeu");
  await expect(btn).toHaveCount(1);
  await expect(btn).toContainText("Céu real 🌦️");
  await expect(btn).toContainText("Ligado");
  await expect(btn).toHaveAttribute("aria-pressed", "true");

  // nada estático: quadros do canvas diferem com o tempo
  await page.waitForTimeout(500);
  let ultimo = await quadro(page);
  expect(ultimo.length).toBeGreaterThan(1000);
  let mudou = false;
  for (let i = 0; i < 6 && !mudou; i++) {
    await page.waitForTimeout(450);
    const atual = await quadro(page);
    if (atual !== ultimo) mudou = true;
    ultimo = atual;
  }
  expect(mudou, "pixels mudam entre quadros (chuva animada)").toBe(true);
  expect((await estado(page)).rodando).toBe(true);
  expect(erros).toEqual([]);
});

const MODOS = [
  { nome: "limpo de dia = raios dourados", clima: { codigo: 0, dia: 1 }, climaEsperado: "limpo", modo: "limpo", dia: true },
  { nome: "nublado = nuvens derivando", clima: { codigo: 3, dia: 1 }, climaEsperado: "nublado", modo: "nublado", dia: true },
  { nome: "noite limpa = estrelas cadentes", clima: { codigo: 0, dia: 0 }, climaEsperado: "limpo", modo: "noite", dia: false },
  { nome: "pôr do sol próximo = gradiente laranja", clima: { codigo: 1, dia: 1, porDoSolEmMin: 10 }, climaEsperado: "nublado", modo: "por-do-sol", dia: true },
  { nome: "tempestade = chuva forte", clima: { codigo: 95, dia: 1 }, climaEsperado: "tempestade", modo: "chuva", dia: true },
];
for (const caso of MODOS) {
  test(`modo do céu: ${caso.nome}`, async ({ page }) => {
    const { erros } = await abrir(page, { clima: payloadClima(caso.clima) });
    await expect.poll(async () => (await estado(page)).modo).toBe(caso.modo);
    const e = await estado(page);
    expect(e.clima).toBe(caso.climaEsperado);
    expect(e.dia).toBe(caso.dia);
    expect(e.fonte).toBe("rede");
    await expect.poll(() => visiveis(page, "#ceuCanvas")).toBe(1);
    expect(erros).toEqual([]);
  });
}

test("fallback sem rede: céu pela hora local, arte Van Gogh fica, sem NASA", async ({ page }) => {
  const { erros } = await abrir(page, { clima: "abort", nasa: "abort" });
  await expect.poll(async () => (await estado(page)).fonte).toBe("hora-local");
  const e = await estado(page);
  expect(e.codigo).toBeNull();
  expect(e.modo).toMatch(/^(limpo|por-do-sol|noite)$/);
  expect(e.nasa.ativo).toBe(false);
  await expect(page.locator("#authGate .ceu-nasa")).toHaveCount(0);
  await expect(page.locator("#authGate .auth-gate-art")).toHaveCount(1);
  await expect.poll(() => visiveis(page, "#ceuCanvas")).toBe(1);
  await expect(page.locator("#gateLoginBtn")).toBeVisible();
  expect(erros).toEqual([]);
});

test("cache fresco vence a rede caída: último clima + NASA do cache", async ({ page }) => {
  const semear = () => {
    localStorage.setItem("galeria-ceu-clima", JSON.stringify({
      ts: Date.now(), codigo: 61, dia: true, temperatura: 23, sunset: null,
    }));
    localStorage.setItem("galeria-ceu-nasa", JSON.stringify({
      ts: Date.now(),
      imagens: [{
        url: "https://images-assets.nasa.gov/image/cache1/cache1~orig.jpg",
        credito: "NASA · JPL", titulo: "Nebulosa do cache",
      }],
    }));
  };
  const { erros } = await abrir(page, { clima: "abort", nasa: "abort", semear });
  await expect.poll(async () => (await estado(page)).fonte).toBe("cache");
  const e = await estado(page);
  expect(e.clima).toBe("chuva");
  expect(e.codigo).toBe(61);
  expect(e.temperatura).toBe(23);
  await expect.poll(async () => (await estado(page)).nasa.ativo).toBe(true);
  expect((await estado(page)).nasa.credito).toContain("NASA");
  await expect(page.locator("#authGate .ceu-nasa-credito")).toContainText("Nebulosa do cache");
  expect(erros).toEqual([]);
});

test("lua em datas fixas: nova, crescente, cheia e minguante", async ({ page }) => {
  const { erros } = await abrir(page);
  const fases = await page.evaluate(() => {
    const ref = Date.UTC(2000, 0, 6, 18, 14, 0); // lua nova de referência
    const dia = 86400000;
    return [
      window.GaleriaCeu.luaEm(ref),
      window.GaleriaCeu.luaEm(ref + 7.382647 * dia),
      window.GaleriaCeu.luaEm(ref + 14.765294 * dia),
      window.GaleriaCeu.luaEm(ref + 22.147942 * dia),
    ];
  });
  expect(fases[0]).toMatchObject({ fase: "nova", iluminada: 0 });
  expect(fases[1].fase).toBe("crescente");
  expect(fases[1].iluminada).toBeGreaterThanOrEqual(48);
  expect(fases[1].iluminada).toBeLessThanOrEqual(52);
  expect(fases[2]).toMatchObject({ fase: "cheia", iluminada: 100 });
  expect(fases[3].fase).toBe("minguante");
  expect(fases[3].iluminada).toBeGreaterThanOrEqual(48);
  expect(fases[3].iluminada).toBeLessThanOrEqual(52);
  expect(erros).toEqual([]);
});

test("NASA (mock): fundo do login, 2 imagens, crossfade e crédito visível", async ({ page }) => {
  const { erros, pedidos } = await abrir(page);
  await expect.poll(async () => (await estado(page)).nasa.ativo).toBe(true);
  expect(pedidos.some((u) => u.startsWith("https://images-api.nasa.gov/"))).toBe(true);
  const imgs = page.locator("#authGate .ceu-nasa .ceu-nasa-img");
  await expect(imgs).toHaveCount(2);
  const fontes = await imgs.evaluateAll((els) => els.map((el) => el.src));
  for (const src of fontes) expect(src.startsWith("https://images-assets.nasa.gov/")).toBe(true);
  await expect(page.locator("#authGate .ceu-nasa-img.ativa")).toHaveCount(1);
  const transicao = await imgs.first().evaluate((el) => getComputedStyle(el).transitionDuration);
  expect(transicao).toContain("2.6s");
  const credito1 = await page.locator("#authGate .ceu-nasa-credito").textContent();
  expect(credito1).toContain("Foto: NASA");
  expect((await estado(page)).nasa.alternando).toBe(true);
  // cache de 1 dia gravado (URL + crédito)
  const cache = await page.evaluate(() => JSON.parse(localStorage.getItem("galeria-ceu-nasa")));
  expect(cache.imagens.length).toBeGreaterThanOrEqual(2);
  expect(cache.imagens[0].url.startsWith("https://images-assets.nasa.gov/")).toBe(true);
  expect(cache.imagens[0].credito).toContain("NASA");
  // crossfade troca a imagem ativa e o crédito acompanha
  const ativaAntes = await page.evaluate(() =>
    [...document.querySelectorAll(".ceu-nasa-img")].findIndex((el) => el.classList.contains("ativa")));
  await page.evaluate(() => window.GaleriaCeu.alternarNasa());
  const ativaDepois = await page.evaluate(() =>
    [...document.querySelectorAll(".ceu-nasa-img")].findIndex((el) => el.classList.contains("ativa")));
  expect(ativaDepois).not.toBe(ativaAntes);
  await expect(page.locator("#authGate .ceu-nasa-credito")).not.toHaveText(credito1);
  await expect(page.locator("#gateLoginBtn")).toBeVisible();
  expect(erros).toEqual([]);
});

test("interruptor #prefCeu desliga (some tudo), persiste e religa", async ({ page }) => {
  const { erros } = await abrir(page, { clima: payloadClima({ codigo: 61, dia: 1 }) });
  await expect.poll(async () => (await estado(page)).nasa.ativo).toBe(true);
  await page.evaluate(() => document.getElementById("prefCeu").click());
  await expect.poll(() => visiveis(page, "#ceuCanvas")).toBe(0);
  await expect.poll(() => visiveis(page, "#ceuLuaChip")).toBe(0);
  await expect(page.locator("#authGate .ceu-nasa")).toHaveCount(0);
  await expect(page.locator("#cfgAppearance #prefCeu")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#cfgAppearance #prefCeu")).toContainText("Desligado");
  expect(await page.evaluate((k) => localStorage.getItem(k), CHAVE)).toBe("off");
  expect(await page.evaluate(() => window.GaleriaCeu.ligado())).toBe(false);

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(700);
  await injetarSePreciso(page);
  await expect.poll(() => visiveis(page, "#ceuCanvas")).toBe(0);
  await expect(page.locator("#cfgAppearance #prefCeu")).toHaveAttribute("aria-pressed", "false");

  await page.evaluate(() => document.getElementById("prefCeu").click());
  await expect.poll(() => visiveis(page, "#ceuCanvas")).toBe(1);
  await destrancarCeu(page);
  await expect.poll(() => visiveis(page, "#ceuLuaChip")).toBe(1);
  await expect(page.locator("#cfgAppearance #prefCeu")).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate((k) => localStorage.getItem(k), CHAVE)).toBe("on");
  expect(erros).toEqual([]);
});

test("preferência off semeada nasce desligado e não busca rede", async ({ page }) => {
  const { erros, pedidos } = await abrir(page, { pref: "off" });
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => window.GaleriaCeu.ligado())).toBe(false);
  await expect.poll(() => visiveis(page, "#ceuCanvas")).toBe(0);
  await expect.poll(() => visiveis(page, "#ceuLuaChip")).toBe(0);
  await expect(page.locator("#cfgAppearance #prefCeu")).toHaveAttribute("aria-pressed", "false");
  expect(pedidos.some((u) => u.includes("open-meteo.com"))).toBe(false);
  expect(pedidos.some((u) => u.includes("nasa.gov"))).toBe(false);
  await page.evaluate(() => window.GaleriaCeu.definir(true));
  await expect.poll(async () => (await estado(page)).fonte).toBe("rede");
  await expect.poll(() => visiveis(page, "#ceuCanvas")).toBe(1);
  expect(erros).toEqual([]);
});

test("reduced-motion: quadro parado, sem crossfade, chip legível", async ({ page }) => {
  const { erros } = await abrir(page, {
    clima: payloadClima({ codigo: 61, dia: 1 }),
    reducedMotion: true,
  });
  await expect.poll(async () => (await estado(page)).fonte).toBe("rede");
  const e = await estado(page);
  expect(e.reduzido).toBe(true);
  expect(e.rodando).toBe(false);
  expect(e.nasa.alternando).toBe(false);
  await destrancarCeu(page);
  await expect.poll(() => visiveis(page, "#ceuLuaChip")).toBe(1);
  await page.waitForTimeout(500);
  const q1 = await quadro(page);
  await page.waitForTimeout(900);
  const q2 = await quadro(page);
  expect(q1.length).toBeGreaterThan(1000);
  expect(q2, "canvas parado com reduced-motion").toBe(q1);
  expect(erros).toEqual([]);
});

test("aba oculta pausa o motor; voltar visível retoma", async ({ page }) => {
  const { erros } = await abrir(page, { clima: payloadClima({ codigo: 61, dia: 1 }) });
  await expect.poll(async () => (await estado(page)).rodando).toBe(true);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(async () => (await estado(page)).rodando).toBe(false);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(async () => (await estado(page)).rodando).toBe(true);
  expect(erros).toEqual([]);
});

for (const escuro of [false, true]) {
  test(`axe gate com céu/NASA ${escuro ? "escuro AMOLED" : "claro"} sem crítico/sério`, async ({ page }) => {
    await abrir(page, { escuro, clima: payloadClima({ codigo: 0, dia: 0 }) });
    await expect.poll(async () => (await estado(page)).nasa.ativo).toBe(true);
    const res = await new AxeBuilder({ page }).include("#authGate").analyze();
    const graves = res.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(graves, JSON.stringify(graves.map((v) => [v.id, v.nodes.map((n) => n.target)]))).toEqual([]);
  });
}
