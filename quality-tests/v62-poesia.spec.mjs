// v62 — poesias fora do site público (correção do ataque controlado):
// o cliente não carrega mais a fonte com as poesias futuras; o cartão
// "Poesia do dia" lê só os itens sincronizados poesia-YYYY-MM-DD já
// autenticados (hoje, ou a mais recente anterior com a data dela) e o
// arquivo lista as anteriores sincronizadas, sem contagem visível.
// Rodar isolado: npx playwright test -c playwright.quality.config.mjs quality-tests/v62-poesia.spec.mjs
//
// Como funciona: a fixture (v62-poesia-fixture.html) NÃO replica o app.
// Este spec lê app.js e injeta os trechos reais (datas + seção de
// poesias). Só login e sincronização são stubs (items/view/authorized).
// Se um marcador do app.js mudar de lugar, o spec falha de propósito
// (guarda anti-deriva, mesmo padrão de comments.spec.mjs).
// Não cobre: rotina diária que publica a poesia, sync entre dois
// aparelhos, e-mail diário e PWA instalada. Dados: todos fictícios.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appSrc = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");

function trecho(de, ate) {
  const a = appSrc.indexOf(de);
  const b = a < 0 ? -1 : appSrc.indexOf(ate, a + de.length);
  if (a < 0 || b < 0) throw new Error("marcador do app.js mudou: '" + de + "' ... '" + ate + "'");
  return appSrc.slice(a, b);
}

const secaoPoesia = () => trecho("/* ---------------- Poesias 365", "function feedIndex()");

function codigoReal() {
  return [
    trecho("function todayLocal()", "let snackTimer"),
    trecho("const MONTHS", "const isStory"),
    trecho("function timeAgo(", "/* v76: curtida"),
    trecho("const likesFor", "/* ---------------- Poesias 365"),
    secaoPoesia(),
    trecho("function feedIndex()", "/* Agendador:"),
  ].join("\n");
}

function deslocar(iso, dias) {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
const fmt = (iso) => iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4);

async function abrir(page, largura = 390, altura = 844) {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.setViewportSize({ width: largura, height: altura });
  await page.goto("/quality-tests/v62-poesia-fixture.html");
  await page.addScriptTag({ content: codigoReal() });
  const hoje = await page.evaluate(() => dataCuiaba());
  const datas = {
    hoje,
    ontem: deslocar(hoje, -1),
    anteontem: deslocar(hoje, -2),
    apagada: deslocar(hoje, -3),
    amanha: deslocar(hoje, 1),
  };
  // Itens fictícios embaralhados: futura e apagada nunca aparecem;
  // item comum, de outra autora e foto com id de poesia também não.
  await page.evaluate((d) => {
    items = [
      __poesia(d.anteontem, "Anteontem fictício", "Verso antigo de anteontem."),
      __poesia(d.amanha, "Futura secreta", "Esta poesia ainda não pode aparecer."),
      __poesia(d.hoje, "Girassol de hoje", "Verso de hoje <img src=x onerror=\"window.__xss=1\"> para Lenara.", {
        acrostico: __acrostico, credito: "Obra fictícia, de Vincent van Gogh",
      }),
      __poesia(d.apagada, "Apagada fictícia", "Não aparece.", { item: { deleted: true } }),
      __poesia(d.ontem, "Ontem fictício", "Verso de ontem, guardado com carinho."),
      { id: "texto1", type: "text", author: "Vitor", text: "texto comum fictício", deleted: false },
      __poesia(d.apagada, "Não é do Vitor", "Não aparece.", { item: { author: "Lenara" } }),
    ];
    renderPoesia();
  }, datas);
  return { erros, datas };
}

const card = (page) => page.locator("#poesiaCard");

test("guarda: app.js sem fonte pública de poesias e sem innerHTML na seção", async () => {
  expect(() => codigoReal()).not.toThrow();
  for (const proibido of ["POESIAS_365", "poesias.js", "loadPoesias", "publicarPoesiaDoDia"]) {
    expect(appSrc.includes(proibido), "app.js ainda referencia " + proibido).toBe(false);
  }
  expect(secaoPoesia().includes("innerHTML"), "texto da poesia só via textContent").toBe(false);
});

test("cartão mostra a poesia de hoje sincronizada, com acróstico e crédito em texto", async ({ page }) => {
  const { erros, datas } = await abrir(page);
  await expect(card(page)).toBeVisible();
  await expect(card(page).locator("h2")).toHaveText("Girassol de hoje");
  await expect(card(page).locator(":scope > .poesia-meta")).toHaveText(fmt(datas.hoje));
  await expect(card(page).locator(":scope > .poesia-texto")).toContainText("Verso de hoje");
  await expect(card(page).locator(".poesia-acrostico-linha")).toHaveCount(6);
  await expect(card(page).locator(":scope > .poesia-assinatura")).toHaveText("Para Lenara.");
  await expect(card(page).locator(":scope > .poesia-credito")).toHaveText("🎨 Obra fictícia, de Vincent van Gogh");
  // Item sem URL de arte: nenhuma figura/imagem inventada.
  await expect(card(page).locator("figure, img")).toHaveCount(0);
  // Futura, apagada e itens que não são poesia do Vitor ficam fora.
  await expect(card(page)).not.toContainText("Futura secreta");
  await expect(card(page)).not.toContainText("Apagada fictícia");
  await expect(card(page)).not.toContainText("Não é do Vitor");
  expect(erros).toEqual([]);
});

test("texto malicioso da poesia aparece como texto e não cria elementos", async ({ page }) => {
  await abrir(page);
  await expect(card(page).locator(":scope > .poesia-texto")).toContainText("<img src=x onerror");
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  await expect(card(page).locator("img")).toHaveCount(0);
});

test("arquivo lista as anteriores sincronizadas, mais recentes primeiro", async ({ page }) => {
  const { datas } = await abrir(page);
  const arquivo = card(page).locator(".poesia-arquivo");
  await expect(arquivo.locator("summary")).toHaveText("💌 Poesias anteriores ▾");
  await arquivo.locator("summary").click();
  const artigos = arquivo.locator("article");
  await expect(artigos).toHaveCount(2);
  await expect(artigos.nth(0).locator("h3")).toHaveText("Ontem fictício");
  await expect(artigos.nth(0).locator(".poesia-meta")).toHaveText(fmt(datas.ontem));
  await expect(artigos.nth(1).locator("h3")).toHaveText("Anteontem fictício");
  await expect(artigos.nth(1).locator(".poesia-meta")).toHaveText(fmt(datas.anteontem));
  await expect(arquivo).not.toContainText("Girassol de hoje");
  await expect(arquivo).not.toContainText("Futura secreta");
});

test("sem contagem/número/total visível para a Lenara", async ({ page }) => {
  await abrir(page);
  await card(page).locator(".poesia-arquivo summary").click();
  const visivel = await card(page).evaluate((el) => el.innerText.replace(/\d{2}\/\d{2}\/\d{4}/g, ""));
  expect(visivel).not.toMatch(/365/);
  expect(visivel).not.toMatch(/\b\d+\s*(de|\/)\s*\d+\b/);
  expect(visivel).not.toMatch(/\b\d+\s+poesias?\b/i);
  expect(visivel).not.toMatch(/poesia\s+(n[ºo.]?\s*)?\d+/i);
  await expect(card(page).locator(".poesia-progress")).toHaveCount(0);
});

test("hoje ainda não sincronizou: mostra a anterior com a data dela; ao chegar, re-renderiza", async ({ page }) => {
  const { datas } = await abrir(page);
  await page.evaluate((hoje) => {
    items = items.filter((i) => i.id !== "poesia-" + hoje);
    renderPoesia();
  }, datas.hoje);
  await expect(card(page).locator("h2")).toHaveText("Ontem fictício");
  await expect(card(page).locator(":scope > .poesia-meta")).toHaveText(fmt(datas.ontem));
  await card(page).locator(".poesia-arquivo summary").click();
  await expect(card(page).locator(".poesia-arquivo article")).toHaveCount(1);
  // A poesia de hoje chega pela sincronização: mesmo cartão, sem recarregar.
  await page.evaluate((hoje) => {
    items.push(__poesia(hoje, "Chegou agora", "Verso que acabou de sincronizar.", { updatedAt: 2 }));
    renderPoesia();
  }, datas.hoje);
  await expect(card(page).locator("h2")).toHaveText("Chegou agora");
  await expect(card(page).locator(":scope > .poesia-meta")).toHaveText(fmt(datas.hoje));
});

test("nenhuma poesia sincronizada: cartão de espera; fora da home ou sem login, escondido", async ({ page }) => {
  await abrir(page);
  await page.evaluate(() => { items = []; renderPoesia(); });
  await expect(card(page)).toBeVisible();
  await expect(card(page).locator("h2")).toHaveText("Uma poesia para você");
  await expect(card(page).locator(".poesia-arquivo")).toHaveCount(0);
  await page.evaluate(() => { view = "search"; renderPoesia(); });
  await expect(card(page)).toBeHidden();
  await page.evaluate(() => { view = "home"; authorized = false; renderPoesia(); });
  await expect(card(page)).toBeHidden();
  await page.evaluate(() => { authorized = true; renderPoesia(); });
  await expect(card(page)).toBeVisible();
});

test("axe sem violação crítica e sem overflow horizontal no celular", async ({ page }) => {
  await abrir(page);
  const results = await new AxeBuilder({ page }).analyze();
  const criticas = results.violations.filter((v) => v.impact === "critical");
  expect(criticas, JSON.stringify(criticas.map((v) => v.id))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
