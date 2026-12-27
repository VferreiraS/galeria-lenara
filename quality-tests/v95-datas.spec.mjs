// v95 Frente 2 — datas: feriados BrasilAPI (sem chave) + virada.
// Contrato: window.GaleriaDatas {estado, proximoFeriado, destruir,
// atualizar, feriadosLocais, pascoa}; cartão #datasCard.datas-card logo
// após #poesiaCard (no fluxo, sem cobrir nada), chip .datas-chip >=44px
// com ponto pulsante (.datas-ponto, pausa em reduced-motion), contador
// .datas-numero com contagem animada, lista .datas-lista ao tocar.
// Fonte: GET https://brasilapi.com.br/api/feriados/v1/<ano> ano atual +
// próximo, cache localStorage "galeria-datas-feriados-v1" por 30 dias;
// offline/API fora -> fallback local (fixos + móveis por computus).
// Sem data do casal cadastrada no app -> estado().casal === null.
// NOTA DE INTEGRAÇÃO: datas.js/css ainda não estão ligados no
// app/index.html (quem integra é o Coronel, junto do CSP connect-src
// https://brasilapi.com.br); este spec injeta os dois arquivos como a
// integração fará (<link>/<script src> same-origin, CSP intacta).
// Fixtures sintéticas (.invalid), sem login real, sem dado do casal.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const EMAIL_OK = "autorizado@fixture.invalid";
// SW bloqueado: page.route não intercepta pedidos vindos do service
// worker, e o mock da BrasilAPI precisa valer (fixture, sem dado real).
test.use({ serviceWorkers: "block" });
// Máquina compartilhada pelas 20 frentes: folga p/ o gate destravar.
test.setTimeout(90000);

function feriadosMock(ano) {
  return [
    ["01-01", "Confraternização Universal"], ["04-21", "Tiradentes"],
    ["05-01", "Dia do Trabalho"], ["09-07", "Independência do Brasil"],
    ["10-12", "Nossa Senhora Aparecida"], ["11-02", "Finados"],
    ["11-15", "Proclamação da República"], ["11-20", "Dia da Consciência Negra"],
    ["12-25", "Natal"], ["03-26", "Sexta-feira Santa"]
  ].map(([md, name]) => ({ date: `${ano}-${md}`, name, type: "national", weekday: "sexta-feira" }));
}

async function abrir(page, { brasilApi = "mock", escuro = false, reducedMotion = false } = {}) {
  const erros = [];
  const pedidosApi = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    // Simula a integração: CSP com connect-src p/ a BrasilAPI (sem isso
    // o navegador bloqueia o fetch antes da rede e o mock nem é visto).
    if (/\/app\/(index\.html)?$/.test(new URL(url).pathname) && route.request().resourceType() === "document") {
      const resposta = await route.fetch();
      const html = (await resposta.text()).replace(
        "connect-src 'self'", "connect-src 'self' https://brasilapi.com.br");
      return route.fulfill({ response: resposta, body: html });
    }
    if (url.startsWith("https://brasilapi.com.br/api/feriados/v1/")) {
      pedidosApi.push(url);
      if (brasilApi === "mock") {
        const ano = Number(url.split("/").pop());
        return route.fulfill({
          status: 200, contentType: "application/json",
          body: JSON.stringify(feriadosMock(ano))
        });
      }
      return route.abort();
    }
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:")) {
      return route.continue();
    }
    return route.abort();
  });
  if (reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
  if (escuro) await page.addInitScript(() => localStorage.setItem("galeria-prefs", JSON.stringify({ dark: true })));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await expect.poll(() => page.evaluate(() => typeof window.onAuth)).toBe("function");
  await expect.poll(async () => {
    await page.evaluate((e) => window.onAuth(e, true), EMAIL_OK);
    return page.locator("#gateEnterBtn").isVisible();
  }, { timeout: 20000 }).toBe(true);
  await page.locator("#gateEnterBtn").click({ force: true });
  await expect(page.locator("body")).not.toHaveClass(/locked/);
  // Injeta como a integração fará: link + script same-origin (CSP ok).
  await page.evaluate(() => new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "../datas.css";
    document.head.appendChild(link);
    const script = document.createElement("script");
    script.src = "../datas.js";
    script.onload = resolve;
    script.onerror = reject;
    document.head.appendChild(script);
  }));
  await expect.poll(() => page.evaluate(() => typeof window.GaleriaDatas)).toBe("object");
  await expect.poll(() => page.evaluate(() => window.GaleriaDatas.estado().carregado)).toBe(true);
  return { erros, pedidosApi };
}

const estado = (page) => page.evaluate(() => window.GaleriaDatas.estado());

test("mock BrasilAPI: cartão após poesia, contagem de dias e virada", async ({ page }) => {
  const { erros, pedidosApi } = await abrir(page);
  const ano = new Date().getFullYear();
  expect(pedidosApi.sort()).toEqual([
    `https://brasilapi.com.br/api/feriados/v1/${ano}`,
    `https://brasilapi.com.br/api/feriados/v1/${ano + 1}`
  ]);
  // 26/12 do ano corrente -> próximo feriado e virada em 01/01 (6 dias).
  await page.evaluate((a) => window.GaleriaDatas.atualizar(`${a}-12-26T12:00:00`), ano);
  const e = await estado(page);
  expect(e.fonte).toBe("api");
  expect(e.casal).toBeNull();
  expect(e.proximo).toEqual({ nome: "Confraternização Universal", data: `${ano + 1}-01-01`, dias: 6 });
  expect(e.virada).toEqual({ data: `${ano + 1}-01-01`, dias: 6, ano: ano + 1 });
  expect(await page.evaluate(() => !!localStorage.getItem("galeria-datas-feriados-v1"))).toBe(true);

  const cartao = page.locator("#datasCard.datas-card");
  await expect(cartao).toBeVisible();
  await expect(cartao).toContainText("Próximo feriado: Confraternização Universal");
  await expect(cartao).toContainText(`Virada para ${ano + 1}`); // v97 sem duplicar contagem
  // Logo após #poesiaCard no fluxo e feed intacto.
  expect(await page.evaluate(() => {
    const poesia = document.getElementById("poesiaCard");
    return poesia?.nextElementSibling?.id;
  })).toBe("datasCard");
  await expect(page.locator("#searchInput")).toBeAttached();
  await expect(page.locator("#gallery")).toBeAttached();
  // Contagem animada chega ao valor; chip tem alvo >= 44px e pulsa.
  await expect.poll(() => page.locator(".datas-numero").textContent()).toBe("6");
  const chip = await page.locator(".datas-chip").boundingBox();
  expect(chip.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() =>
    getComputedStyle(document.querySelector(".datas-ponto")).animationName)).toBe("datas-pulso");
  // Tocar expande a lista dos próximos feriados.
  await page.locator(".datas-chip").click();
  await expect(page.locator(".datas-lista li")).toHaveCount(4);
  await expect(page.locator(".datas-chip")).toHaveAttribute("aria-expanded", "true");
  expect(erros).toEqual([]);
});

test("offline: fallback local com computus (Páscoa 2027 = 28/03)", async ({ page }) => {
  const { erros } = await abrir(page, { brasilApi: "abort" });
  const e = await estado(page);
  expect(e.fonte).toBe("local");
  const locais = await page.evaluate(() => ({
    pascoa: window.GaleriaDatas.pascoa(2027),
    lista: window.GaleriaDatas.feriadosLocais(2027)
  }));
  expect(locais.pascoa).toBe("2027-03-28");
  const porNome = Object.fromEntries(locais.lista.map((f) => [f.nome + f.data, f.data]));
  expect(locais.lista).toContainEqual({ data: "2027-03-26", nome: "Sexta-feira Santa" });
  expect(locais.lista).toContainEqual({ data: "2027-05-27", nome: "Corpus Christi" });
  expect(locais.lista).toContainEqual({ data: "2027-02-09", nome: "Carnaval" });
  expect(locais.lista).toContainEqual({ data: "2027-12-25", nome: "Natal" });
  expect(Object.keys(porNome).length).toBe(locais.lista.length);
  // Contagem a partir de 20/03/2027: Sexta-feira Santa em 6 dias.
  expect(await page.evaluate(() =>
    window.GaleriaDatas.proximoFeriado("2027-03-20T12:00:00")))
    .toEqual({ nome: "Sexta-feira Santa", data: "2027-03-26", dias: 6 });
  await expect(page.locator("#datasCard")).toBeVisible();
  expect(erros).toEqual([]);
});

test("cache fresco de 30 dias evita nova chamada à API", async ({ page }) => {
  const ano = new Date().getFullYear();
  await page.addInitScript((anos) => {
    localStorage.setItem("galeria-datas-feriados-v1",
      JSON.stringify({ salvoEm: Date.now(), anos }));
  }, {
    [ano]: feriadosMock(ano).map((f) => ({ data: f.date, nome: f.name })),
    [ano + 1]: feriadosMock(ano + 1).map((f) => ({ data: f.date, nome: f.name }))
  });
  const { pedidosApi } = await abrir(page, { brasilApi: "abort" });
  expect(pedidosApi).toEqual([]);
  expect((await estado(page)).fonte).toBe("cache");
  await expect(page.locator("#datasCard")).toBeVisible();
});

test("reduced-motion + tema escuro: sem pulso, número direto, destruir limpa", async ({ page }) => {
  await abrir(page, { escuro: true, reducedMotion: true });
  const ano = new Date().getFullYear();
  await page.evaluate((a) => window.GaleriaDatas.atualizar(`${a}-12-26T12:00:00`), ano);
  await expect(page.locator("#datasCard")).toBeVisible();
  expect(await page.locator(".datas-numero").textContent()).toBe("6");
  expect(await page.evaluate(() =>
    getComputedStyle(document.querySelector(".datas-ponto")).animationName)).toBe("none");
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
  await page.evaluate(() => window.GaleriaDatas.destruir());
  await expect(page.locator("#datasCard")).toHaveCount(0);
  expect((await estado(page)).destruido).toBe(true);
});

test("estático: sem innerHTML/inline, API e CSP documentados", () => {
  const js = ler("datas.js");
  const css = ler("datas.css");
  expect(js).not.toMatch(/\.innerHTML/);
  expect(js).not.toMatch(/\.style\s*[.=]/);
  expect(js).toContain("https://brasilapi.com.br/api/feriados/v1/");
  expect(js).toContain("connect-src");
  expect(css).toContain("prefers-reduced-motion");
  expect(css).toContain('html[data-theme="dark"]');
});
