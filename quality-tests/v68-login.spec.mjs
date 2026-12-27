// v68 — correção urgente do login pós-v67 (aparelho do Vitor).
// Rodar: npx playwright test -c playwright.quality.config.mjs quality-tests/v68-login.spec.mjs
//
// Prova, sem rede/login real e com e-mails de fixture (.invalid):
//  - onAuthStateChanged registrado mesmo com enablePersistence travado
//    (IndexedDB lento no iPhone) — o gate não espera 6 s para reagir;
//  - LOGIN_STALE 90 s e toque durante tentativa não fica mudo;
//  - handlers do gate com "else" honesto quando GaleriaSync falta;
//  - auto-cura do cache misto: uma vez só, só com internet, sem tocar
//    IndexedDB; não age quando coupleRole existe.
// Limitações honestas: não prova o aparelho real, o popup real do Google
// nem o cache HTTP do GitHub Pages.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const syncSrc = ler("firebase-sync.js");
const appSrc = ler("app.js");

test("onAuthStateChanged é registrado mesmo com enablePersistence que nunca responde", async ({ page }) => {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.goto("/quality-tests/v62-gate-fixture.html");
  await page.evaluate(() => {
    window.__db.enablePersistence = () => new Promise(() => {}); // trava para sempre
    window.__auth.setPersistence = () => new Promise(() => {});
  });
  await page.addScriptTag({ content: syncSrc });
  const r = await page.evaluate(async () => {
    window.GaleriaSync.init(window.__hooks); // NÃO espera (doInit fica 6 s no race)
    await new Promise((res) => setTimeout(res, 300));
    return { registrado: typeof window.__auth._cb === "function" };
  });
  expect(r.registrado, "listener de sessão precisa existir antes do fim da espera de persistência").toBe(true);
  // sessão do casal chega e o gate reage já (sem esperar os 6 s)
  const auth = await page.evaluate(async () => {
    window.__emitAuth(window.__mkUser({}));
    await new Promise((res) => setTimeout(res, 300));
    return window.__eventos.filter((e) => e[0] === "auth").map((e) => [e[1], e[2]]);
  });
  expect(auth).toContainEqual(["vitor@fixture.invalid", true]);
  expect(erros).toEqual([]);
});

test("ordem no doInit: enablePersistence disparado ANTES do listener; espera só depois", () => {
  const a = syncSrc.indexOf("async function doInit()");
  const b = syncSrc.indexOf("function clearWrongAccountState()", a);
  const corpo = syncSrc.slice(a, b);
  const iPers = corpo.indexOf("db.enablePersistence(");
  const iCb = corpo.indexOf("auth.onAuthStateChanged(");
  const iRace = corpo.indexOf("Promise.all([persAuth, pers])");
  expect(iPers).toBeGreaterThan(-1);
  expect(iCb).toBeGreaterThan(iPers);
  expect(iRace).toBeGreaterThan(iCb);
  expect(corpo).not.toMatch(/await auth\.setPersistence/);
});

test("LOGIN_STALE_MS = 90000 e toque durante tentativa mostra aviso (não fica mudo)", async ({ page }) => {
  expect(syncSrc).toMatch(/LOGIN_STALE_MS = 90000;/);
  await page.goto("/quality-tests/v62-gate-fixture.html");
  await page.evaluate(() => {
    window.__auth.signInWithPopup = () => new Promise(() => {}); // popup nunca responde
  });
  await page.addScriptTag({ content: syncSrc });
  const st = await page.evaluate(async () => {
    await window.GaleriaSync.init(window.__hooks);
    window.__eventos.length = 0;
    window.GaleriaSync.login();
    window.GaleriaSync.login(); // segundo toque, tentativa ainda aberta
    return window.__eventos.filter((e) => e[0] === "status").map((e) => e[1]);
  });
  expect(st.length).toBe(2);
  expect(st[1]).toContain("janela do Google já está aberta");
});

test("handlers do gate: todo GaleriaSync.* do app passa por comSync (else honesto)", () => {
  expect(appSrc).not.toMatch(/if \(window\.GaleriaSync\) GaleriaSync\.(login|logout|switchAccount|emailLink)\(/);
  for (const fn of ["login", "switchAccount", "emailLink"])
    expect(appSrc).toContain(`if (comSync("${fn}")) GaleriaSync.${fn}(`);
  // v72: logout passa por comSync e depois por sairDaConta() (pega o token
  // do push antes da trava v62 e só então chama GaleriaSync.logout()).
  expect(appSrc).toContain('if (comSync("logout")) sairDaConta(');
  expect(appSrc).not.toMatch(/[^.\w]GaleriaSync\.logout\(\);?\s*\n\s*\}\);/);
  const sair = appSrc.slice(appSrc.indexOf("async function sairDaConta()"));
  expect(sair.slice(0, sair.indexOf("\n}\n"))).toContain("GaleriaSync.logout();");
  expect(appSrc).toContain("function semSyncAviso()");
});

/* Extrai as funções reais do app.js e roda isoladas numa página vazia. */
function trechoApp(ini, fim) {
  const a = appSrc.indexOf(ini);
  const b = appSrc.indexOf(fim, a);
  expect(a).toBeGreaterThan(-1);
  expect(b).toBeGreaterThan(a);
  return appSrc.slice(a, b);
}
const AUTOCURA = trechoApp("const AUTOCURA_KEY", "/* v68: handlers do gate nunca ficam mudos.");
const SEMSYNC = trechoApp("function semSyncAviso()", "function syncStatus(text, seal) {");

async function paginaVazia(page) {
  await page.route("**/__v68.html", (r) => r.fulfill({
    contentType: "text/html; charset=utf-8",
    body: "<!DOCTYPE html><html><head><meta charset=\"UTF-8\"><title>v68</title></head><body><p id=\"gateMsg\"></p></body></html>",
  }));
  await page.goto("/__v68.html");
}

test("comSync sem GaleriaSync: mostra aviso de Atualizar app no gate", async ({ page }) => {
  await paginaVazia(page);
  await page.addScriptTag({ content: "var $ = (id) => document.getElementById(id); function syncStatus(){}\n" + SEMSYNC });
  const r = await page.evaluate(() => {
    delete window.GaleriaSync;
    const sem = comSync("login");
    window.GaleriaSync = { login() {} };
    document.getElementById("gateMsg").textContent = "";
    const com = comSync("login");
    return { sem, com, msg: document.getElementById("gateMsg").textContent };
  });
  expect(r.sem).toBe(false);
  expect(r.com).toBe(true);
  expect(r.msg).toBe("");
  await page.evaluate(() => { delete window.GaleriaSync; comSync("emailLink"); });
  await expect(page.locator("#gateMsg")).toContainText("Atualizar o app");
});

async function rodarAutocura(page, { cfg, sync, online = true, flag = null }) {
  await paginaVazia(page);
  return page.evaluate(async ({ src, cfg, sync, online, flag }) => {
    window.GALERIA_FIREBASE = cfg;
    if (sync === "novo") window.GaleriaSync = { coupleRole() { return ""; } };
    else if (sync === "antigo") window.GaleriaSync = { login() {} };
    localStorage.clear();
    if (flag) localStorage.setItem("galeria-autocura-v68", flag);
    Object.defineProperty(navigator, "onLine", { get: () => online, configurable: true });
    const apagados = [];
    window.__reloads = 0;
    const fakeCaches = {
      keys: async () => ["galeria-lenara-v67", "outro-cache"],
      delete: async (k) => { apagados.push(k); return true; },
    };
    Object.defineProperty(window, "caches", { value: fakeCaches, configurable: true });
    let idbTocado = false;
    const idbOpen = indexedDB.open.bind(indexedDB);
    indexedDB.open = (...a) => { idbTocado = true; return idbOpen(...a); };
    const $ = (id) => document.getElementById(id);
    // eslint-disable-next-line no-new-func -- fixture: executa a função extraída do app.js
    const f = new Function("$", "location", src + "\nreturn autoCuraCacheMisto;");
    const fn = f($, { reload: () => { window.__reloads++; } });
    const recarregou = await fn();
    return { recarregou, reloads: window.__reloads, apagados, idbTocado, flag: localStorage.getItem("galeria-autocura-v68") };
  }, { src: AUTOCURA, cfg, sync, online, flag });
}
const CFG_HASH = { coupleEmailHashes: ["a".repeat(64)] };

test("auto-cura: hashes + GaleriaSync antigo (sem coupleRole) → limpa caches do app e recarrega 1x", async ({ page }) => {
  const r = await rodarAutocura(page, { cfg: CFG_HASH, sync: "antigo" });
  expect(r.recarregou).toBe(true);
  expect(r.reloads).toBe(1);
  expect(r.apagados).toEqual(["galeria-lenara-v67"]); // só caches do app
  expect(r.idbTocado, "IndexedDB (fotos/textos) não pode ser tocado").toBe(false);
  expect(r.flag).toBeTruthy();
});

test("auto-cura: não repete (flag já gravada) — sem laço de reload", async ({ page }) => {
  const r = await rodarAutocura(page, { cfg: CFG_HASH, sync: "antigo", flag: "123" });
  expect(r).toMatchObject({ recarregou: false, reloads: 0, apagados: [] });
});

test("auto-cura: não age com coupleRole presente, sem hashes, ou offline", async ({ page }) => {
  expect(await rodarAutocura(page, { cfg: CFG_HASH, sync: "novo" })).toMatchObject({ recarregou: false, reloads: 0, apagados: [] });
  expect(await rodarAutocura(page, { cfg: { coupleEmails: ["x@fixture.invalid"] }, sync: "antigo" })).toMatchObject({ recarregou: false, reloads: 0 });
  expect(await rodarAutocura(page, { cfg: CFG_HASH, sync: "antigo", online: false })).toMatchObject({ recarregou: false, reloads: 0, apagados: [] });
});

test("auto-cura roda antes do GaleriaSync.init no boot", () => {
  const iCura = appSrc.indexOf("if (await autoCuraCacheMisto()) return;");
  const iInit = appSrc.indexOf("if (window.GaleriaSync && !window.__galeriaFramed) GaleriaSync.init(");
  expect(iCura).toBeGreaterThan(-1);
  expect(iInit).toBeGreaterThan(iCura);
});
