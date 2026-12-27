// v67 — Frente 1/5: coerência de versão (?v= × CACHE × ASSETS) + offline REAL.
// Rodar isolado:
//   npx playwright test -c playwright.quality.config.mjs \
//     quality-tests/v67-versao-offline.spec.mjs
//
// Por que existe: a suíte até a v66 não conferia se o "?v=NN" de cada
// arquivo publicado batia com o CACHE do sw.js, nem se cada URL versionada
// do HTML/manifest estava no precache (ASSETS). Foi assim que o vendor
// ficou em v63 com o resto em v66 e que o ícone da notificação (app.js)
// sobrou em "?v=63": offline, ele não estava no precache v66.
// O v62-sw.spec.mjs prova a LÓGICA do sw.js com mocks; aqui o segundo
// bloco prova o service worker DE VERDADE no Chromium do Playwright.
//
// Nada de versão fixa: V é lido do CACHE do sw.js, então o spec sobrevive
// ao bump v66→v67 (e aos próximos) sem edição.
// Limitações honestas: Chromium local não prova Safari/iOS (quota, eviction,
// PWA instalado) nem os dois celulares reais; prova o SW real no Chromium.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const swSrc = ler("sw.js");
const V = /const\s+CACHE\s*=\s*"galeria-lenara-v(\d+)"/.exec(swSrc)?.[1];
if (!V) throw new Error('sw.js: CACHE "galeria-lenara-vNN" não encontrado (marcador mudou?)');
const CACHE_NOME = "galeria-lenara-v" + V;

// Arquivos que vão para o site publicado e podem carregar "?v=".
const PUBLICADOS = [
  "index.html", "app/index.html", "manifest.webmanifest", "sw.js", "app.js",
  "firebase-sync.js", "firebase-config.js", "landing.js", "starlight.js",
  "camera.js", "camera-fx.js",
];

/* Troca comentários JS por espaços (mantém quebras de linha → número de
   linha certo na mensagem). Comentário histórico ("era ?v=63") não pune;
   "?v=" dentro de string de código conta. Varredura simples de estados
   (string, template, regex, comentário) — regex com aspas dentro, como
   /["']/, não pode ser confundida com começo de string. */
function semComentariosJs(src) {
  let out = "";
  let i = 0;
  const n = src.length;
  const branco = (s) => s.replace(/[^\n]/g, " ");
  let ultimoSignificativo = ""; // último caractere de código não-espaço
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === "/" && d === "*") {
      const fim = src.indexOf("*/", i + 2);
      const ate = fim === -1 ? n : fim + 2;
      out += branco(src.slice(i, ate));
      i = ate;
      continue;
    }
    if (c === "/" && d === "/") {
      let fim = src.indexOf("\n", i);
      if (fim === -1) fim = n;
      out += branco(src.slice(i, fim));
      i = fim;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < n && src[j] !== c) j += src[j] === "\\" ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
      ultimoSignificativo = c;
      continue;
    }
    if (c === "/") {
      // Regex literal quando o "/" vem depois de operador/abertura ou de
      // return/typeof; senão é divisão.
      const antes = out.slice(-12);
      const ehRegex = ultimoSignificativo === "" || "(,=:[!&|?{};+-*%<>~^".includes(ultimoSignificativo) ||
        /\b(?:return|typeof|case|in|of|void)\s*$/.test(antes);
      if (ehRegex) {
        let j = i + 1;
        let classe = false;
        while (j < n && src[j] !== "\n") {
          if (src[j] === "\\") { j += 2; continue; }
          if (src[j] === "[") classe = true;
          else if (src[j] === "]") classe = false;
          else if (src[j] === "/" && !classe) break;
          j++;
        }
        out += src.slice(i, j + 1);
        i = j + 1;
        ultimoSignificativo = "/";
        continue;
      }
    }
    out += c;
    if (!/\s/.test(c)) ultimoSignificativo = c;
    i++;
  }
  return out;
}
function semComentariosHtml(src) {
  return src.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));
}
function codigoDe(rel, src) {
  if (rel.endsWith(".html")) return semComentariosHtml(src);
  if (rel.endsWith(".js")) return semComentariosJs(src);
  return src; // manifest (JSON) não tem comentário
}

/* Todas as ocorrências "?v=NN" de um texto, com número de linha. */
function versoesEm(texto) {
  const achados = [];
  for (const m of texto.matchAll(/\?v=(\d+)/g)) {
    const linha = texto.slice(0, m.index).split("\n").length;
    achados.push({ versao: m[1], linha });
  }
  return achados;
}

/* ASSETS do sw.js como lista de strings (lê o array literal real). */
function assetsDoSw() {
  const m = /const\s+ASSETS\s*=\s*\[([\s\S]*?)\];/.exec(swSrc);
  if (!m) throw new Error("sw.js: const ASSETS = [...] não encontrado");
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
}

/* URL relativa a um arquivo → "./caminho?query" a partir da raiz do site
   (mesmo formato do ASSETS; "../" resolvido). */
function normalizar(relArquivo, url) {
  const base = new URL(relArquivo, "http://site.local/");
  const u = new URL(url, base);
  return "." + u.pathname + u.search;
}

test.describe("guarda de versão (arquivos reais, sem navegador)", () => {
  test(`todo "?v=" de código nos arquivos publicados é v${V} (CACHE do sw.js)`, () => {
    const erros = [];
    for (const rel of PUBLICADOS) {
      const codigo = codigoDe(rel, ler(rel));
      for (const { versao, linha } of versoesEm(codigo)) {
        if (versao !== V) erros.push(`${rel}:${linha} tem "?v=${versao}" (esperado ?v=${V})`);
      }
    }
    expect(erros, "versão divergente do CACHE " + CACHE_NOME + ":\n" + erros.join("\n")).toEqual([]);
  });

  test("cabeçalho do sw.js e textos 'versão vNN' do app batem com o CACHE", () => {
    const cab = /Service worker v(\d+)/.exec(swSrc);
    expect(cab, "sw.js: cabeçalho 'Service worker vNN' sumiu").toBeTruthy();
    expect(cab[1], `sw.js: cabeçalho diz v${cab[1]}, CACHE diz v${V}`).toBe(V);
    const appHtml = ler("app/index.html");
    const textos = [...appHtml.matchAll(/versão v(\d+)/g)].map((m) => m[1]);
    expect(textos.length, "app/index.html: nenhum texto 'versão vNN' encontrado").toBeGreaterThan(0);
    const errados = textos.filter((t) => t !== V);
    expect(errados, `app/index.html: 'versão v${errados.join(", v")}' diverge do CACHE v${V}`).toEqual([]);
  });

  test("ASSETS do sw.js: versão certa, arquivos existem, entradas de navegação presentes", () => {
    const assets = assetsDoSw();
    const erros = [];
    for (const a of assets) {
      const v = /\?v=(\d+)/.exec(a)?.[1];
      if (v && v !== V) erros.push(`sw.js ASSETS: "${a}" tem ?v=${v} (esperado ?v=${V})`);
      const caminho = path.join(ROOT, a.split("?")[0]);
      if (!fs.existsSync(caminho)) erros.push(`sw.js ASSETS: "${a}" não existe no disco (${caminho})`);
    }
    for (const obrig of ["./", "./index.html", "./app/", "./app/index.html"]) {
      if (!assets.includes(obrig)) erros.push(`sw.js ASSETS: falta "${obrig}" (navegação offline)`);
    }
    expect(erros, erros.join("\n")).toEqual([]);
  });

  test("toda URL versionada de index.html, app/index.html e manifest está no ASSETS", () => {
    // Caso real que motivou a v66: vendor referenciado pelo HTML numa
    // versão e precacheado em outra — offline o app abria sem Firebase.
    const assets = new Set(assetsDoSw());
    const erros = [];
    for (const rel of ["index.html", "app/index.html", "manifest.webmanifest"]) {
      const codigo = codigoDe(rel, ler(rel));
      const re = rel.endsWith(".html")
        ? /(?:src|href)\s*=\s*["']([^"']*\?v=\d+[^"']*)["']/g
        : /"([^"]*\?v=\d+[^"]*)"/g;
      for (const m of codigo.matchAll(re)) {
        const alvo = normalizar(rel, m[1]);
        if (!assets.has(alvo)) erros.push(`${rel}: "${m[1]}" (→ "${alvo}") não está no ASSETS do sw.js`);
      }
    }
    expect(erros, erros.join("\n")).toEqual([]);
  });
});

test.describe("offline real: service worker no Chromium", () => {
  test(`app abre offline do precache ${CACHE_NOME} e não serve outra versão`, async ({ page, context, baseURL }) => {
    test.setTimeout(90000);
    const origem = new URL(baseURL).origin;
    // Nada sai para fora (Firebase/gstatic): sem login, sem dado do casal.
    // Se o Firebase tentar rede, recebe erro — o gate tem que aparecer igual.
    await context.route((url) => url.origin !== origem, (route) => route.abort());

    try {
      await page.goto("/app/");
      // SW instalado, ativo e controlando a página (clients.claim no activate).
      await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), {
        message: "service worker não passou a controlar /app/", timeout: 45000,
      }).toBe(true);

      // Precache completo: polling no Cache Storage real, sem sleep fixo.
      const essenciais = [
        "/app/index.html", `/app.js?v=${V}`, `/styles.css?v=${V}`,
        `/vendor/firebase-app-compat.js?v=${V}`,
        `/vendor/firebase-auth-compat.js?v=${V}`,
        `/vendor/firebase-firestore-compat.js?v=${V}`,
      ];
      await expect.poll(async () => {
        const chaves = await page.evaluate(async (nome) => {
          if (!(await caches.has(nome))) return [];
          const c = await caches.open(nome);
          return (await c.keys()).map((r) => { const u = new URL(r.url); return u.pathname + u.search; });
        }, CACHE_NOME);
        return essenciais.filter((e) => !chaves.includes(e));
      }, { message: `faltando no cache ${CACHE_NOME}`, timeout: 45000 }).toEqual([]);

      // Sem rede: recarrega e o app tem que abrir inteiro do cache.
      await context.setOffline(true);
      await page.reload({ waitUntil: "load" });
      await expect(page.locator("#authGate")).toBeVisible({ timeout: 15000 });
      await expect(page.locator("body")).toContainText(`versão v${V}`);

      // Asset versionado da versão atual: 200 servido pelo SW.
      const alvo = `${origem}/app.js?v=${V}`;
      const [resp] = await Promise.all([
        page.waitForResponse((r) => r.url() === alvo),
        page.evaluate((u) => fetch(u).then((r) => r.status), alvo),
      ]);
      expect(resp.status(), "app.js da versão atual não veio 200 offline").toBe(200);
      expect(resp.fromServiceWorker(), "app.js offline não veio do service worker").toBe(true);

      // Honesto (regra anti-envenenamento v62): outra versão NÃO é servida
      // com a cópia da atual — offline tem que falhar.
      const outra = await page.evaluate(async (u) => {
        try { const r = await fetch(u); return "respondeu " + r.status; } catch { return "rejeitou"; }
      }, `${origem}/app.js?v=1`);
      expect(outra, "offline serviu app.js?v=1 a partir de outra versão").toBe("rejeitou");
    } finally {
      await context.setOffline(false);
    }
  });
});
