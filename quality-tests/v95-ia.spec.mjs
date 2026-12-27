// v95 Frente 6 — Cupido IA. Spec SEM rede e SEM chave real:
//  - api/ia.js com criarHandler({fetch, now, env}) injetado (padrão push):
//    JWKS falso + JWT RS256 assinado aqui + Gemini simulado;
//  - cliente ia.js numa página-fixture servida por route (chatForm +
//    #chatInput + linha de configurações), fetch /api/ia mockado por route.
// Não prova: Gemini de verdade, cota do plano gratuito nem aparelhos.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const require = createRequire(import.meta.url);
const ia = require(path.join(ROOT, "api", "ia.js"));

const b64u = (b) => Buffer.from(b).toString("base64url");
const AGORA = 1_800_000_000_000;
const EMAIL_A = "vitor@exemplo.com";
const EMAIL_B = "lenara@exemplo.com";

/* Par RSA + JWT no formato do Firebase Auth (securetoken). */
const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwkPublica = { ...publicKey.export({ format: "jwk" }), kid: "teste-ia", alg: "RS256", use: "sig" };

function token(email, extra = {}) {
  const s = Math.floor(AGORA / 1000);
  const header = b64u(JSON.stringify({ alg: "RS256", kid: "teste-ia", typ: "JWT" }));
  const claims = b64u(
    JSON.stringify({
      aud: "galeria-lenara",
      iss: "https://securetoken.google.com/galeria-lenara",
      exp: s + 3600,
      iat: s - 10,
      auth_time: s - 10,
      sub: "uid-" + email,
      email,
      email_verified: true,
      firebase: { sign_in_provider: "google.com" },
      ...extra,
    }),
  );
  const sig = crypto.sign("RSA-SHA256", Buffer.from(header + "." + claims), privateKey);
  return header + "." + claims + "." + b64u(sig);
}

function chamar(handler, { method = "POST", auth, body } = {}) {
  return new Promise((resolve) => {
    const req = {
      method,
      headers: auth ? { authorization: "Bearer " + auth } : {},
      body,
    };
    const res = {
      statusCode: 0,
      headers: {},
      setHeader(k, v) {
        this.headers[k.toLowerCase()] = v;
      },
      end(texto) {
        resolve({ status: this.statusCode, headers: this.headers, json: JSON.parse(texto), bruto: texto });
      },
    };
    handler(req, res);
  });
}

function handlerCom(envExtra, gemini) {
  const chamadas = [];
  const fetchFalso = async (url, opts = {}) => {
    chamadas.push({ url, opts });
    if (String(url).includes("securetoken@system")) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => "max-age=3600" },
        json: async () => ({ keys: [jwkPublica] }),
      };
    }
    if (String(url).includes("generativelanguage.googleapis.com")) {
      return gemini(opts);
    }
    throw new Error("fetch inesperado: " + url);
  };
  const handler = ia.criarHandler({
    fetch: fetchFalso,
    now: () => AGORA,
    env: () => ({ VERCEL_ENV: "production", IA_COUPLE_EMAILS: EMAIL_A + "," + EMAIL_B, ...envExtra }),
  });
  return { handler, chamadas };
}

const geminiOk = (texto) => async () => ({
  ok: true,
  status: 200,
  headers: { get: () => "" },
  json: async () => ({ candidates: [{ content: { parts: [{ text: texto }] } }] }),
});
const pedido = { tarefa: "legenda", texto: "pôr do sol com girassóis" };

test("api: sem GEMINI_API_KEY responde 200 fallback (e não chama provedor)", async () => {
  const { handler, chamadas } = handlerCom({}, geminiOk("não devia"));
  const r = await chamar(handler, { auth: token(EMAIL_A), body: pedido });
  expect(r.status).toBe(200);
  expect(r.json).toEqual({ fallback: true });
  expect(chamadas.some((c) => c.url.includes("generativelanguage"))).toBe(false);
});

test("api: sem token → 401; método errado → 405", async () => {
  const { handler } = handlerCom({ GEMINI_API_KEY: "chave-falsa" }, geminiOk("x"));
  expect((await chamar(handler, { body: pedido })).status).toBe(401);
  expect((await chamar(handler, { method: "GET", auth: token(EMAIL_A) })).status).toBe(405);
});

test("api: e-mail fora do casal → 403; token adulterado → 401", async () => {
  const { handler } = handlerCom({ GEMINI_API_KEY: "chave-falsa" }, geminiOk("x"));
  expect((await chamar(handler, { auth: token("intruso@exemplo.com"), body: pedido })).status).toBe(403);
  const adulterado = token(EMAIL_A).slice(0, -4) + "AAAA";
  expect((await chamar(handler, { auth: adulterado, body: pedido })).status).toBe(401);
});

test("api: tarefa inválida, campo extra e texto >2000 → 400", async () => {
  const { handler } = handlerCom({ GEMINI_API_KEY: "chave-falsa" }, geminiOk("x"));
  const auth = token(EMAIL_A);
  expect((await chamar(handler, { auth, body: { tarefa: "resumo", texto: "oi" } })).status).toBe(400);
  expect((await chamar(handler, { auth, body: { ...pedido, foto: "data:..." } })).status).toBe(400);
  expect((await chamar(handler, { auth, body: { tarefa: "cupido", texto: "a".repeat(2001) } })).status).toBe(400);
  expect((await chamar(handler, { auth, body: { tarefa: "cupido", texto: "  " } })).status).toBe(400);
});

test("api: com chave chama Gemini flash só com o texto; chave vai no header e não vaza", async () => {
  const { handler, chamadas } = handlerCom({ GEMINI_API_KEY: "chave-falsa-teste" }, geminiOk("Legenda linda 🌻"));
  const r = await chamar(handler, { auth: token(EMAIL_B), body: pedido });
  expect(r.status).toBe(200);
  expect(r.json.texto).toBe("Legenda linda 🌻");
  expect(r.json.modelo).toBe(ia.__interno.MODELO_PADRAO);
  expect(r.bruto).not.toContain("chave-falsa-teste");
  const chamada = chamadas.find((c) => c.url.includes("generativelanguage"));
  expect(chamada.url).toContain("generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent");
  expect(chamada.url).not.toContain("chave-falsa-teste");
  expect(chamada.opts.headers["x-goog-api-key"]).toBe("chave-falsa-teste");
  const corpo = JSON.parse(chamada.opts.body);
  expect(JSON.stringify(corpo)).toContain("pôr do sol com girassóis");
  expect(corpo.generationConfig.maxOutputTokens).toBeLessThanOrEqual(420);
  expect(r.headers["cache-control"]).toBe("no-store");
});

test("api: erro do provedor → 502 sem detalhe/chave; 429 do provedor → 429", async () => {
  const erro = async () => ({
    ok: false,
    status: 400,
    headers: { get: () => "" },
    json: async () => ({ error: { message: "detalhe interno com chave-falsa-teste" } }),
  });
  const a = handlerCom({ GEMINI_API_KEY: "chave-falsa-teste" }, erro);
  const r = await chamar(a.handler, { auth: token(EMAIL_A), body: pedido });
  expect(r.status).toBe(502);
  expect(r.bruto).not.toContain("chave-falsa-teste");
  expect(r.bruto).not.toContain("detalhe interno");

  const limite = async () => ({ ok: false, status: 429, headers: { get: () => "" }, json: async () => ({}) });
  const b = handlerCom({ GEMINI_API_KEY: "chave-falsa" }, limite);
  expect((await chamar(b.handler, { auth: token(EMAIL_A), body: pedido })).status).toBe(429);
});

test("api: limite diário por usuário em memória → 429 (outro usuário segue)", async () => {
  const { handler } = handlerCom({ GEMINI_API_KEY: "chave-falsa", IA_LIMITE_DIA: "1" }, geminiOk("oi 🌻"));
  expect((await chamar(handler, { auth: token(EMAIL_A), body: pedido })).status).toBe(200);
  expect((await chamar(handler, { auth: token(EMAIL_A), body: pedido })).status).toBe(429);
  expect((await chamar(handler, { auth: token(EMAIL_B), body: pedido })).status).toBe(200);
});

test("api: fora de produção nunca chama o provedor (fallback)", async () => {
  const { handler, chamadas } = handlerCom(
    { GEMINI_API_KEY: "chave-falsa", VERCEL_ENV: "preview" },
    geminiOk("não devia"),
  );
  const r = await chamar(handler, { auth: token(EMAIL_A), body: pedido });
  expect(r.json).toEqual({ fallback: true });
  expect(chamadas.some((c) => c.url.includes("generativelanguage"))).toBe(false);
});

test("estático: ia.js sem innerHTML, api sem chave embutida, CSP connect-src 'self' cobre /api/ia", () => {
  expect(ler("ia.js")).not.toMatch(/\.innerHTML\s*=/);
  expect(ler("ia.js")).toContain('fetch("/api/ia"');
  expect(ler("api/ia.js")).toContain("process.env");
  expect(ler("api/ia.js")).not.toMatch(/AIza[0-9A-Za-z_-]{10,}/);
  expect(ler("ia.js")).not.toMatch(/AIza[0-9A-Za-z_-]{10,}/);
  expect(ler("vercel.json")).toContain("connect-src 'self'");
});

/* ---------------- cliente (fixture por route, /api/ia mockado) ---------------- */
const FIXTURE =
  '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">' +
  '<link rel="stylesheet" href="/ia.css"></head><body>' +
  '<section id="chatPanel"><div id="chatAttachMenu"></div><form id="chatForm">' +
  '<input id="chatInput" type="text" maxlength="1000">' +
  '<button type="button" id="chatMicBtn">🎤</button>' +
  '<button type="submit" id="chatSendBtn">➤</button></form></section>' +
  '<section id="cfgPanel"><button class="cfg-row" type="button" data-cfg="poesia">' +
  '<span class="cfg-label">Poesia do dia</span></button></section>' +
  '<script src="/ia.js"></' +
  "script></body></html>";

async function abrirFixture(page, respostaApi) {
  const pedidos = [];
  await page.addInitScript(() => {
    window.GaleriaSync = {
      getIdToken: () => Promise.resolve("token-falso"),
      userEmail: () => "vitor@exemplo.com",
    };
  });
  await page.route("**/fixture-ia-v95", (route) =>
    route.fulfill({ contentType: "text/html; charset=utf-8", body: FIXTURE }),
  );
  await page.route("**/api/ia", async (route) => {
    pedidos.push({
      headers: route.request().headers(),
      corpo: JSON.parse(route.request().postData() || "{}"),
    });
    await route.fulfill({
      status: respostaApi.status,
      contentType: "application/json",
      body: JSON.stringify(respostaApi.json),
    });
  });
  await page.goto("/fixture-ia-v95");
  return pedidos;
}

test("cliente: botão no menu do ＋ (sem duplicar config), aviso visível, painel abre e fecha", async ({ page }) => {
  await abrirFixture(page, { status: 200, json: { fallback: true } });
  await expect(page.locator("#iaChatBtn")).toBeVisible();
  await expect(page.locator("#iaCfgBtn")).toHaveCount(0);
  const caixa = await page.locator("#iaChatBtn").boundingBox();
  expect(caixa.height).toBeGreaterThanOrEqual(44);
  expect(caixa.width).toBeGreaterThanOrEqual(44);
  await page.locator("#iaChatBtn").click();
  await expect(page.locator(".ia-painel")).toBeVisible();
  await expect(page.locator(".ia-aviso")).toContainText(
    "Só o texto que você digitar aqui vai para a IA. No plano gratuito, o Google pode usar o conteúdo para melhorar os produtos.",
  );
  expect(await page.evaluate(() => window.GaleriaIA.estado())).toMatchObject({ aberto: true, tarefa: "legenda" });
  await page.keyboard.press("Escape");
  await expect(page.locator(".ia-painel")).toBeHidden();
});

test("cliente: fallback do servidor usa modelos da casa e avisa", async ({ page }) => {
  const pedidos = await abrirFixture(page, { status: 200, json: { fallback: true } });
  await page.evaluate(() => window.GaleriaIA.abrir("poesia"));
  await page.locator("#iaTexto").fill("girassóis e saudade");
  await page.locator(".ia-gerar").click();
  await expect(page.locator(".ia-status")).toContainText("IA ainda não ativada — usando modelos da casa");
  await expect(page.locator(".ia-resultado")).toContainText("Lenara");
  await expect(page.locator(".ia-resultado")).toContainText("girassóis e saudade");
  expect(pedidos).toHaveLength(1);
  expect(pedidos[0].corpo).toEqual({ tarefa: "poesia", texto: "girassóis e saudade" });
  expect(pedidos[0].headers.authorization).toBe("Bearer token-falso");
  expect(await page.evaluate(() => window.GaleriaIA.estado().modo)).toBe("local");
});

test("cliente: resposta da IA entra como texto (sem HTML) e 'Usar no chat' preenche sem enviar", async ({ page }) => {
  const malicioso = "<img src=x onerror=alert(1)> Legenda <b>linda</b> 🌻";
  await abrirFixture(page, { status: 200, json: { texto: malicioso, modelo: "gemini-3.8-flash" } });
  await page.evaluate(() => window.GaleriaIA.abrir("legenda"));
  await page.locator("#iaTexto").fill("pôr do sol");
  await page.locator(".ia-gerar").click();
  await expect(page.locator(".ia-resultado")).toHaveText(malicioso);
  expect(await page.locator(".ia-resultado img").count()).toBe(0);
  expect(await page.locator(".ia-resultado b").count()).toBe(0);
  await page.locator(".ia-usar").click();
  await expect(page.locator("#chatInput")).toHaveValue(malicioso);
  await expect(page.locator(".ia-painel")).toBeHidden();
  expect(await page.evaluate(() => window.GaleriaIA.estado().modo)).toBe("ia");
});

test("cliente: 403 mostra recusa sem gerar texto", async ({ page }) => {
  await abrirFixture(page, { status: 403, json: { error: "fora-do-casal" } });
  await page.evaluate(() => window.GaleriaIA.abrir("cupido"));
  await page.locator("#iaTexto").fill("ideia de surpresa?");
  await page.locator(".ia-gerar").click();
  await expect(page.locator(".ia-status")).toContainText("não é do casal");
  await expect(page.locator(".ia-resultado")).toBeHidden();
  expect(await page.evaluate(() => window.GaleriaIA.estado().ultimoErro)).toBe("403");
});

test("cliente: tema escuro pinta o painel escuro; alvos ≥44px", async ({ page }) => {
  await abrirFixture(page, { status: 200, json: { fallback: true } });
  await page.evaluate(() => {
    document.documentElement.setAttribute("data-theme", "dark");
    window.GaleriaIA.abrir("cupido");
  });
  const fundo = await page.locator(".ia-painel").evaluate((n) => getComputedStyle(n).backgroundColor);
  expect(fundo).toBe("rgb(13, 28, 61)");
  for (const seletor of [".ia-aba", ".ia-gerar", ".ia-fechar"]) {
    const caixa = await page.locator(seletor).first().boundingBox();
    expect(caixa.height, seletor).toBeGreaterThanOrEqual(44);
  }
});
