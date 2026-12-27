// v62 — Frente 4/5: service worker / precache (ataque controlado P1).
// Rodar isolado (sem subir servidor, este spec não abre página):
//   QUALITY_BASE_URL=http://127.0.0.1:8877 npx playwright test \
//     -c playwright.quality.config.mjs quality-tests/v62-sw.spec.mjs
//
// O bug: o fallback do precache copiava asset da versão antiga sob a chave
// da versão nova (caches.match com ignoreSearch) e o cache-first servia
// essa cópia — correção de segurança podia ficar fora do aparelho até o
// próximo bump, sem sinal visível. O mesmo envenenamento existia na
// leitura: cacheFirst offline caía para ignoreSearch em asset versionado.
//
// Como funciona: lê o sw.js REAL e executa em node:vm com self/caches/
// fetch mockados (nenhuma rede, nenhum dado real). Dispara os handlers de
// install/activate/fetch capturados e confere o conteúdo dos caches.
// Limitações honestas: mock de Cache Storage não prova o comportamento do
// navegador de verdade (quota, eviction, timing de update/activate,
// Safari) nem o teste nos dois celulares; prova a lógica do sw.js.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const swSrc = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
const ORIGEM = "https://galeria.exemplo";

/* Resposta mínima no formato que cacheable()/clean() aceitam (type basic,
   200, sem redirect). bodyText identifica de qual versão ela veio. */
function resposta(bodyText) {
  const res = {
    ok: true, status: 200, type: "basic", redirected: false, bodyText,
    clone: () => resposta(bodyText),
    blob: async () => new Blob([bodyText]),
  };
  return res;
}

/* Normaliza chave (string relativa ou Request-like) para caminho+query,
   como o Cache Storage faz ao resolver contra o escopo. */
function normalizar(chave) {
  const bruto = typeof chave === "string" ? chave : chave.url;
  const url = new URL(bruto, ORIGEM + "/");
  return url.pathname + url.search;
}
function semQuery(chaveNormalizada) {
  return chaveNormalizada.split("?")[0];
}

/* Executa o sw.js real com mocks. seed: { nomeDoCache: { chave: resposta } }.
   fetchImpl recebe a URL pedida e devolve Promise de resposta (ou rejeita). */
function carregarSw({ seed = {}, fetchImpl }) {
  const stores = new Map();
  for (const [nome, entradas] of Object.entries(seed)) {
    const store = new Map();
    for (const [chave, res] of Object.entries(entradas)) store.set(normalizar(chave), res);
    stores.set(nome, store);
  }
  const caches = {
    open: async (nome) => {
      if (!stores.has(nome)) stores.set(nome, new Map());
      const store = stores.get(nome);
      return {
        put: async (chave, res) => { store.set(normalizar(chave), res); },
        match: async (chave, opts = {}) => buscar(store, chave, opts),
      };
    },
    match: async (chave, opts = {}) => {
      for (const store of stores.values()) {
        const hit = buscar(store, chave, opts);
        if (hit) return hit;
      }
      return undefined;
    },
    keys: async () => [...stores.keys()],
    delete: async (nome) => stores.delete(nome),
  };
  function buscar(store, chave, opts) {
    const alvo = normalizar(chave);
    if (store.has(alvo)) return store.get(alvo);
    if (opts.ignoreSearch) {
      for (const [chaveGuardada, res] of store) {
        if (semQuery(chaveGuardada) === semQuery(alvo)) return res;
      }
    }
    return undefined;
  }
  const handlers = {};
  const estado = { skipWaiting: 0, claim: 0 };
  const self = {
    addEventListener: (nome, fn) => { handlers[nome] = fn; },
    skipWaiting: async () => { estado.skipWaiting++; },
    clients: { claim: async () => { estado.claim++; } },
    registration: { scope: ORIGEM + "/" },
  };
  const sandbox = {
    self, caches, console, URL, Response, Blob, setTimeout, clearTimeout,
    location: { origin: ORIGEM },
    clients: { matchAll: async () => [], openWindow: async () => null },
    fetch: (url) => fetchImpl(typeof url === "string" ? url : url.url),
  };
  vm.createContext(sandbox);
  vm.runInContext(swSrc, sandbox, { filename: "sw.js" });
  return { handlers, stores, estado };
}

/* Dispara um handler de ciclo de vida e espera o waitUntil. */
async function dispararCiclo(handler) {
  let espera;
  handler({ waitUntil: (p) => { espera = p; } });
  await espera;
}

/* Dispara o handler de fetch; devolve a Promise do respondWith (ou null
   se o SW não interceptou — POST/origem externa passam direto). */
function dispararFetch(handler, request) {
  let respostaPromise = null;
  handler({
    request,
    respondWith: (p) => { respostaPromise = p; },
    waitUntil: () => {},
  });
  return respostaPromise;
}
function pedido(url, extras = {}) {
  return {
    url, method: "GET", mode: "cors",
    headers: { has: () => false },
    ...extras,
  };
}

const CACHE_NOVO = /galeria-lenara-v\d+/;
/* Versão atual lida do próprio sw.js: o spec sobrevive ao bump v61->v62
   (e aos próximos) sem precisar ser editado junto. */
const V = /app\.js\?v=(\d+)/.exec(swSrc)?.[1];
if (!V) throw new Error("app.js?v=NN não encontrado no sw.js (marcador mudou?)");

test("guarda de fonte: install não lê cache antigo (sem caches.match/ignoreSearch)", () => {
  const inicio = swSrc.indexOf('addEventListener("install"');
  const fim = swSrc.indexOf('addEventListener("activate"');
  expect(inicio, "handler install sumiu do sw.js").toBeGreaterThanOrEqual(0);
  expect(fim, "handler activate sumiu do sw.js").toBeGreaterThan(inicio);
  // Sem comentários: a explicação da regra cita ignoreSearch de propósito.
  const install = swSrc.slice(inicio, fim).replace(/\/\*[\s\S]*?\*\//g, "");
  expect(install).not.toContain("caches.match");
  expect(install).not.toContain("ignoreSearch");
});

test("precache: asset que falha fica ausente — nunca cópia da versão antiga sob chave nova", async () => {
  const { handlers, stores, estado } = carregarSw({
    seed: {
      // Cache da versão anterior ainda presente durante o install (o
      // activate é quem apaga). Tem o JS antigo e o HTML antigo.
      "galeria-lenara-v60": {
        "./app.js?v=60": resposta("JS-ANTIGO"),
        "./index.html": resposta("HTML-ANTIGO"),
        "./styles.css?v=60": resposta("CSS-ANTIGO"),
      },
    },
    // Rede instável no install: app.js e o HTML da landing falham;
    // o resto baixa a versão nova normalmente.
    fetchImpl: async (url) => {
      if (url.includes("app.js") || url === "./index.html") throw new Error("rede caiu (fixture)");
      return resposta("NOVO " + url);
    },
  });
  // v76: app.js é essencial — install falha e a versão antiga continua.
  await expect(dispararCiclo(handlers.install)).rejects.toThrow();
  expect(estado.skipWaiting).toBe(0);

  const nomeNovo = [...stores.keys()].find((k) => CACHE_NOVO.test(k) && k !== "galeria-lenara-v60");
  expect(nomeNovo, "cache novo não foi criado").toBeTruthy();
  const novo = stores.get(nomeNovo);
  // O coração do P1: nada antigo sob chave nova — nem versionado, nem HTML.
  expect(novo.has("/app.js?v=" + V), "app.js falhou no precache e mesmo assim entrou no cache novo").toBe(false);
  expect(novo.has("/index.html"), "HTML antigo foi copiado para o cache novo").toBe(false);
  for (const res of novo.values()) {
    expect(res.bodyText, "cópia da versão antiga no cache novo").not.toContain("ANTIGO");
  }
  // O que baixou, entrou — e o install conclui com skipWaiting (o arquivo
  // ausente é buscado na rede pelo fetch handler quando houver rede).
  expect(novo.get("/styles.css?v=" + V)?.bodyText).toContain("NOVO");
  expect(novo.has("/app/index.html")).toBe(true);
});

test("fetch offline: asset versionado sem cópia exata responde erro, nunca outra versão", async () => {
  const { handlers } = carregarSw({
    // Sobra de cache antigo (ex.: activate ainda não limpou): só existe a
    // versão anterior do mesmo arquivo.
    seed: { "galeria-lenara-v60": { "./app.js?v=60": resposta("JS-ANTIGO") } },
    fetchImpl: async () => { throw new Error("offline (fixture)"); },
  });
  const res = await dispararFetch(handlers.fetch, pedido(ORIGEM + "/app.js?v=" + V));
  expect(res, "fetch versionado não foi interceptado").toBeTruthy();
  expect(res.bodyText, "serviu JS da versão antiga como se fosse o novo").not.toBe("JS-ANTIGO");
  expect(res.type).toBe("error");
});

test("fetch offline: arquivo sem versão continua caindo para a cópia do mesmo caminho", async () => {
  const { handlers } = carregarSw({
    seed: { "galeria-lenara-v60": { "./icons/icon.svg": resposta("ICONE-GUARDADO") } },
    fetchImpl: async () => { throw new Error("offline (fixture)"); },
  });
  const res = await dispararFetch(handlers.fetch, pedido(ORIGEM + "/icons/icon.svg"));
  expect(res?.bodyText).toBe("ICONE-GUARDADO");
});

test("preservado: activate apaga só caches galeria-lenara-* antigos e faz claim", async () => {
  const { handlers, stores, estado } = carregarSw({
    seed: {
      "galeria-lenara-v60": { "./app.js?v=60": resposta("JS-ANTIGO") },
      "outro-app-v1": { "./x.js": resposta("DE-OUTRO-APP") },
    },
    fetchImpl: async () => resposta("NOVO"),
  });
  await dispararCiclo(handlers.install);
  await dispararCiclo(handlers.activate);
  expect(stores.has("galeria-lenara-v60")).toBe(false);
  expect(stores.has("outro-app-v1"), "activate apagou cache de outro app").toBe(true);
  expect([...stores.keys()].some((k) => CACHE_NOVO.test(k) && k !== "galeria-lenara-v60")).toBe(true);
  expect(estado.claim).toBe(1);
});

test("preservado: POST e origem externa (Firebase) não são interceptados nem cacheados", async () => {
  const { handlers } = carregarSw({ fetchImpl: async () => resposta("NOVO") });
  expect(dispararFetch(handlers.fetch, pedido(ORIGEM + "/app.js?v=" + V, { method: "POST" }))).toBeNull();
  expect(dispararFetch(handlers.fetch, pedido("https://firestore.googleapis.com/v1/x"))).toBeNull();
});
