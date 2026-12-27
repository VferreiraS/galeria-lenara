// v90 — correções visuais (print iPhone 25/12): contraste de cartões
// de texto/poesia claro+escuro, partículas atrás do conteúdo, topo sem
// sobreposição, toast discreto que some no toque.
import { test, expect } from "@playwright/test";

async function abrir(page, escuro) {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    return route.abort();
  });
  if (escuro) await page.addInitScript(() => localStorage.setItem("galeria-prefs", JSON.stringify({ dark: true })));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await expect.poll(() => page.evaluate(() => typeof window.onAuth)).toBe("function");
  await page.evaluate(() => window.onAuth("autorizado@fixture.invalid", true));
  await expect(page.locator("#gateEnterBtn")).toBeVisible();
  await page.locator("#gateEnterBtn").click();
  await expect(page.locator("body")).not.toHaveClass(/locked/);
  await page.waitForTimeout(400);
  return erros;
}

function contraste(rgbA, rgbB) {
  const lum = (c) => {
    const v = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  };
  const [l1, l2] = [lum(rgbA), lum(rgbB)].sort((a, b) => b - a);
  return (l1 + 0.05) / (l2 + 0.05);
}
const parse = (s) => s.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);

for (const escuro of [false, true]) {
  test(`v90 contraste post-text/text-card/poesia ${escuro ? "escuro AMOLED" : "claro"}`, async ({ page }) => {
    const erros = await abrir(page, escuro);
    const cores = await page.evaluate(() => {
      const main = document.getElementById("main");
      const mk = (cls, txt) => { const d = document.createElement("div"); d.className = cls; d.textContent = txt; main.appendChild(d); return d; };
      const out = {};
      for (const [nome, el] of [["postText", mk("post-text", "poesia")], ["textCard", mk("text-card", "texto")], ["poesia", mk("poesia-card", "poesia do dia")]]) {
        const cs = getComputedStyle(el);
        out[nome] = { cor: cs.color, fundo: cs.backgroundColor, imagem: cs.backgroundImage };
      }
      return out;
    });
    for (const [nome, c] of Object.entries(cores)) {
      // fundo em gradiente: usa a cor mais clara do gradiente (pior caso p/ texto claro / melhor p/ escuro é invertido; checa os dois extremos)
      const fundos = c.imagem && c.imagem !== "none"
        ? [...c.imagem.matchAll(/rgba?\(([^)]+)\)/g)].map((m) => parse(m[0]))
        : [parse(c.fundo)];
      const pior = Math.min(...fundos.map((f) => contraste(parse(c.cor), f)));
      expect(pior, `${nome} ${escuro ? "escuro" : "claro"} cor=${c.cor} fundos=${JSON.stringify(fundos)}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(erros).toEqual([]);
  });
}

test("v90 partículas atrás do conteúdo e sem Natal (v93)", async ({ page }) => {
  await abrir(page, true);
  const z = await page.evaluate(() => ({
    buque: getComputedStyle(document.getElementById("buqueCanvas")).zIndex,
    natal: document.querySelector(".natal-root") ? getComputedStyle(document.querySelector(".natal-root")).zIndex : null,
    guirlanda: document.querySelector(".natal-guirlanda-topo") ? getComputedStyle(document.querySelector(".natal-guirlanda-topo")).display : null,
    main: getComputedStyle(document.getElementById("main")).zIndex,
  }));
  expect(Number(z.buque)).toBeLessThan(Number(z.main));
  expect(z.natal).toBeNull();
  expect(z.guirlanda).toBeNull();
});

test("v90 toast discreto: some no toque e não cobre a navegação", async ({ page }) => {
  await abrir(page, true);
  await page.evaluate(() => window.snackbar("Backup por e-mail solicitado (reduzido por tamanho) 🌻", 6000));
  await expect.poll(async () => page.evaluate(() => document.getElementById("snackbar").getBoundingClientRect().bottom), { timeout: 5000 }).toBeLessThanOrEqual(795);
  const box = await page.evaluate(() => {
    const el = document.getElementById("snackbar");
    const r = el.getBoundingClientRect();
    const nav = document.querySelector(".bottom-nav").getBoundingClientRect();
    return { altura: r.height, fundo: r.bottom, navTopo: nav.top, largura: r.width };
  });
  expect(box.altura).toBeLessThan(90);
  expect(box.fundo).toBeLessThanOrEqual(box.navTopo + 1);
  await page.locator("#snackbar").click();
  await expect(page.locator("#snackbar")).toBeHidden();
});
