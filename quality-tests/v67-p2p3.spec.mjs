// v67 — frente 5/5 (P2/P3): e-mails do casal por hash SHA-256 (sem texto
// puro no config público), papel Vitor/Lenara pelo índice do hash, img.src
// do chat só por safeImgUrl e anti-frame por JS (app e landing).
// Rodar: npx playwright test -c playwright.quality.config.mjs quality-tests/v67-p2p3.spec.mjs
//
// Sem login real, sem dado do casal, sem rede externa: e-mails são de
// fixture (.invalid) e os hashes deles são calculados aqui com node:crypto.
// Limitações honestas: não prova login real, regras publicadas nem
// aparelho real; anti-frame é por JS (CSP via <meta> não aceita
// frame-ancestors e o GitHub Pages não deixa mandar cabeçalho).
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const syncSrc = ler("firebase-sync.js");
const appSrc = ler("app.js");
const sha = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");

const FIX_VITOR = "vitor@fixture.invalid";
const FIX_LENARA = "lenara@fixture.invalid";

/* Página mínima servida pelo próprio teste: só a config fixture. O
   firebase-sync.js REAL é injetado depois; init() não é chamado. */
async function carregarSync(page, cfg) {
  const url = "/__v67-sync-fixture.html";
  await page.route("**" + url, (route) => route.fulfill({
    contentType: "text/html; charset=utf-8",
    body: "<!DOCTYPE html><html><head><meta charset=\"UTF-8\"><title>v67 sync</title></head><body>" +
      "<script>window.GALERIA_FIREBASE = " + JSON.stringify(cfg) + ";</script></body></html>",
  }));
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.goto(url);
  await page.addScriptTag({ content: syncSrc });
  expect(erros, "erros ao carregar firebase-sync.js real").toEqual([]);
}

const BASE_CFG = { apiKey: "fixture-key", projectId: "fixture-projeto", authDomain: "fixture.invalid" };

test("sha256Hex síncrono bate com vetores conhecidos e com node:crypto", async ({ page }) => {
  await carregarSync(page, { ...BASE_CFG, coupleEmailHashes: [sha(FIX_VITOR), sha(FIX_LENARA)] });
  const r = await page.evaluate(() => {
    const T = window.__galeriaSyncTest;
    return {
      vazio: T.sha256Hex(""),
      abc: T.sha256Hex("abc"),
      utf8: T.sha256Hex("ação 🌻 girassol"),
      longo: T.sha256Hex("x".repeat(200)),
      sincrono: typeof T.sha256Hex("abc") === "string",
    };
  });
  expect(r.vazio).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  expect(r.abc).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  expect(r.utf8).toBe(sha("ação 🌻 girassol"));
  expect(r.longo).toBe(sha("x".repeat(200)));
  expect(r.sincrono).toBe(true);
});

test("coupleOk/coupleRole por hash: casal passa (maiúsculas/espaços), fora falha", async ({ page }) => {
  await carregarSync(page, { ...BASE_CFG, coupleEmailHashes: [sha(FIX_VITOR), sha(FIX_LENARA), "nao-e-hash"] });
  const r = await page.evaluate(([v, l]) => {
    const T = window.__galeriaSyncTest;
    return {
      okV: T.coupleOk(v), okL: T.coupleOk(l),
      okMaiusc: T.coupleOk("  " + v.toUpperCase() + "  "),
      fora: T.coupleOk("outra@fixture.invalid"),
      vazio: T.coupleOk(""), nulo: T.coupleOk(null), indef: T.coupleOk(undefined),
      lixo: T.coupleOk("nao-e-hash"),
      papelV: T.coupleRole(v), papelL: T.coupleRole(" " + l.toUpperCase()),
      papelFora: T.coupleRole("outra@fixture.invalid"), papelNulo: T.coupleRole(null),
      publico: typeof window.GaleriaSync.coupleRole === "function" && window.GaleriaSync.coupleRole(l),
    };
  }, [FIX_VITOR, FIX_LENARA]);
  expect(r).toEqual({
    okV: true, okL: true, okMaiusc: true,
    fora: false, vazio: false, nulo: false, indef: false, lixo: false,
    papelV: "Vitor", papelL: "Lenara", papelFora: "", papelNulo: "",
    publico: "Lenara",
  });
});

test("fallback legado coupleEmails (sem hashes) continua funcionando", async ({ page }) => {
  await carregarSync(page, { ...BASE_CFG, coupleEmails: [FIX_VITOR, FIX_LENARA] });
  const r = await page.evaluate(([v, l]) => {
    const T = window.__galeriaSyncTest;
    return [T.coupleOk(v), T.coupleOk(" " + l.toUpperCase()), T.coupleOk("outra@fixture.invalid"),
      T.coupleOk(""), T.coupleRole(v), T.coupleRole(l), T.coupleRole("outra@fixture.invalid")];
  }, [FIX_VITOR, FIX_LENARA]);
  expect(r).toEqual([true, true, false, false, "Vitor", "Lenara", ""]);
});

/* v68: compat de transição — hash OU claro. Antes (v67) a lista em
   claro era ignorada quando havia hashes; isso quebrou o login no
   aparelho com cache misto. */
test("v68: com hashes E claro na config, aceita hash OU claro", async ({ page }) => {
  await carregarSync(page, { ...BASE_CFG, coupleEmailHashes: [sha(FIX_VITOR)], coupleEmails: [FIX_VITOR, FIX_LENARA] });
  const r = await page.evaluate(([v, l]) => {
    const T = window.__galeriaSyncTest;
    return [T.coupleOk(v), T.coupleOk(l), T.coupleRole(l), T.coupleOk("outra@fixture.invalid"), T.coupleRole("outra@fixture.invalid")];
  }, [FIX_VITOR, FIX_LENARA]);
  expect(r, "hash do Vitor + claro da Lenara valem; fora do casal não").toEqual([true, true, "Lenara", false, ""]);
});

test("coupleEmailHashes vazio usa o legado coupleEmails", async ({ page }) => {
  await carregarSync(page, { ...BASE_CFG, coupleEmailHashes: [], coupleEmails: [FIX_VITOR, FIX_LENARA] });
  const r = await page.evaluate(([v, l]) => {
    const T = window.__galeriaSyncTest;
    return [T.coupleOk(v), T.coupleRole(l), T.coupleOk("outra@fixture.invalid")];
  }, [FIX_VITOR, FIX_LENARA]);
  expect(r).toEqual([true, "Lenara", false]);
});

/* v68: a config real voltou a trazer coupleEmails em claro ALÉM dos
   hashes (compat com firebase-sync antigo em cache). A trava real é
   Auth + regras. O spec garante que claro e hash são o MESMO casal, na
   MESMA ordem (0 = Vitor, 1 = Lenara), sem e-mail extra. */
test("firebase-config.js real (v68): 2 e-mails em claro + 2 hashes, mesma ordem e mesmo casal", () => {
  const cfgSrc = ler("firebase-config.js");
  const bloco = cfgSrc.match(/coupleEmailHashes\s*:\s*\[([\s\S]*?)\]/);
  expect(bloco, "coupleEmailHashes ausente na config").not.toBeNull();
  const h = [...bloco[1].matchAll(/"([0-9a-f]{64})"/g)].map((m) => m[1]);
  expect(h).toHaveLength(2);
  expect(h[0]).not.toBe(h[1]);
  const blocoClaro = cfgSrc.match(/coupleEmails\s*:\s*\[([\s\S]*?)\]/);
  expect(blocoClaro, "coupleEmails (compat v68) ausente na config").not.toBeNull();
  const claros = [...blocoClaro[1].matchAll(/"([^"\s]+@[^"\s]+)"/g)].map((m) => m[1]);
  expect(claros).toHaveLength(2);
  expect(claros.map((e) => sha(e.trim().toLowerCase())), "claro e hash precisam ser o mesmo casal na mesma ordem").toEqual(h);
  const todos = [...cfgSrc.matchAll(/"([^"\s]+@[^"\s]+\.[a-z]{2,})"/gi)].map((m) => m[1]);
  expect(todos.sort(), "nenhum e-mail além do casal na config").toEqual([...claros].sort());
  // mesmos e-mails que as regras do Firestore (trava real) já têm
  const regras = ler("firestore.rules");
  for (const e of claros) expect(regras).toContain("'" + e + "'");
});

test("app.js: papel por GaleriaSync.coupleRole e init travado em frame", () => {
  expect(appSrc).toContain("GaleriaSync.coupleRole(email)");
  expect(appSrc).toMatch(/if \(window\.GaleriaSync && !window\.__galeriaFramed\) GaleriaSync\.init\(/);
});

test("chat: openChatPhoto e bolha usam safeImgUrl; nenhum src cru de m.*", () => {
  const a = appSrc.indexOf("function openChatPhoto(m)");
  const b = appSrc.indexOf("function closeChatPhoto()", a);
  expect(a).toBeGreaterThan(-1);
  const viewer = appSrc.slice(a, b);
  expect(viewer).toContain("safeImgUrl(m.dataUrl) || safeImgUrl(m.thumb)");
  expect(viewer).toContain('removeAttribute("src")');
  expect(appSrc).toContain('m.mediaType === "image" && (safeImgUrl(m.thumb) || safeImgUrl(m.dataUrl))');
  expect(appSrc).toContain("const photoSrc = safeImgUrl(m.thumb) || safeImgUrl(m.dataUrl);");
  expect(appSrc).not.toMatch(/img\.src\s*=\s*m\./);
  expect(appSrc).not.toMatch(/chatPhotoImg"\)\.src\s*=\s*m\./);
});

test("CSP: hashes dos inline batem nos dois HTML, sem unsafe-inline", () => {
  for (const f of ["index.html", "app/index.html"]) {
    const html = ler(f);
    const csp = (html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || "";
    const scriptSrc = (csp.match(/script-src ([^;]+)/) || [])[1] || "";
    expect(scriptSrc, f).not.toContain("unsafe-inline");
    const inlines = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(inlines.some((s) => s.includes("__galeriaFramed = true")), f + ": inline anti-frame").toBe(true);
    for (const s of inlines) {
      const h = "'sha256-" + crypto.createHash("sha256").update(s, "utf8").digest("base64") + "'";
      expect(scriptSrc, f + ": hash de inline ausente na CSP").toContain(h);
    }
  }
  expect(ler("index.html")).toContain("if (!window.__galeriaFramed && (window.matchMedia");
});

/* Só 127.0.0.1/localhost; qualquer outra origem (Google, CDN) é abortada. */
async function soLocal(page) {
  /* inline bloqueado pela CSP (hash errado) vira erro de console aqui */
  page.__csp = [];
  page.on("console", (m) => {
    if (m.type() === "error" && /Content Security Policy/i.test(m.text()) && /inline script/i.test(m.text())) page.__csp.push(m.text());
  });
  await page.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === "127.0.0.1" || host === "localhost" ? route.continue() : route.abort();
  });
}
async function paginaComFrame(page, alvo) {
  await soLocal(page);
  const url = "/__v67-frame-fixture.html";
  await page.route("**" + url, (route) => route.fulfill({
    contentType: "text/html; charset=utf-8",
    body: "<!DOCTYPE html><html><head><meta charset=\"UTF-8\"><title>página alheia</title></head><body>" +
      "<iframe id=\"alvo\" src=\"" + alvo + "\" width=\"390\" height=\"700\"></iframe></body></html>",
  }));
  await page.goto(url);
  return page.frameLocator("#alvo");
}

const MSG = "Esta galeria é só do Vitor e da Lenara e não abre dentro de outra página.";

test("anti-frame: /app/ dentro de iframe mostra aviso, sem botão de login, sem Firebase", async ({ page }) => {
  const fr = await paginaComFrame(page, "/app/");
  const aviso = fr.locator("#antiFrameMsg");
  await expect(aviso).toBeVisible();
  await expect(aviso).toContainText(MSG);
  const link = aviso.locator("a", { hasText: "Abrir a galeria" });
  await expect(link).toHaveAttribute("target", "_top");
  await expect(link).toHaveAttribute("rel", "noopener");
  await expect(link).toHaveAttribute("href", /\/app\/$/);
  await expect(fr.locator("#gateLoginBtn")).toHaveCount(0);
  await expect(fr.locator("button:visible")).toHaveCount(0);
  const frame = page.frame({ url: /\/app\/$/ });
  expect(frame, "frame do app").toBeTruthy();
  const st = await frame.evaluate(() => ({
    framed: window.__galeriaFramed === true,
    apps: window.firebase && window.firebase.apps ? window.firebase.apps.length : 0,
  }));
  expect(st).toEqual({ framed: true, apps: 0 });
  // API não quebra e não abre nada dentro do frame
  const api = await frame.evaluate(async () => {
    const r = await window.GaleriaSync.init({});
    window.GaleriaSync.login(); window.GaleriaSync.switchAccount(); window.GaleriaSync.emailLink("x@fixture.invalid");
    return { r: r === undefined, apps: window.firebase && window.firebase.apps ? window.firebase.apps.length : 0 };
  });
  expect(api).toEqual({ r: true, apps: 0 });
  expect(page.__csp, "inline bloqueado pela CSP").toEqual([]);
});

test("anti-frame: acesso direto a /app/ mostra o botão de login e nenhum aviso", async ({ page }) => {
  await soLocal(page);
  await page.goto("/app/");
  await expect(page.locator("#gateLoginBtn")).toBeVisible();
  await expect(page.locator("#antiFrameMsg")).toHaveCount(0);
  expect(await page.evaluate(() => window.__galeriaFramed)).toBeUndefined();
  expect(page.__csp, "inline bloqueado pela CSP").toEqual([]);
});

test("anti-frame: landing dentro de iframe mostra aviso; direta não", async ({ page }) => {
  const fr = await paginaComFrame(page, "/");
  await expect(fr.locator("#antiFrameMsg")).toBeVisible();
  await expect(fr.locator("#antiFrameMsg")).toContainText(MSG);
  await expect(fr.locator("#antiFrameMsg a")).toHaveAttribute("target", "_top");
  const outra = await page.context().newPage();
  await soLocal(outra);
  await outra.goto("/");
  await expect(outra.locator("#antiFrameMsg")).toHaveCount(0);
  await expect(outra.locator("body")).not.toBeEmpty();
  expect(outra.__csp, "inline da landing bloqueado pela CSP").toEqual([]);
  expect(page.__csp, "inline da landing (em frame) bloqueado pela CSP").toEqual([]);
  await outra.close();
});
