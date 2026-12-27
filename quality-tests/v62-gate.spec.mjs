// v62 — frente gate/sessão (ataque controlado fase 2, F2-01/F2-02/F2-08):
// corrida de autenticação não reabre o gate após sair/trocar de conta,
// sessão revogada/expirada religa o gate sem listen/flush, logout que
// falha na rede trava localmente e falta de rede continua abrindo o
// acervo local (v61). Rodar isolado:
// npx playwright test -c playwright.quality.config.mjs quality-tests/v62-gate.spec.mjs
//
// Como funciona: a fixture (v62-gate-fixture.html) NÃO replica o app —
// ela só stubba Firebase Auth/Firestore com usuários e promessas de
// token controlados. Este spec injeta o firebase-sync.js REAL inteiro
// e dirige onAuthStateChanged/getIdTokenResult/getIdToken/listen/flush/
// logout de verdade. Sem rede, sem Firebase real, sem dado real.
//
// Limitações honestas:
// - Não prova login real (Google/link), regras publicadas, revogação
//   real no servidor nem aparelho real (PWA Android/iPhone).
// - O refresh forçado após abrir (getIdToken(true)) pode fechar o gate
//   logo depois de abrir se a sessão estiver revogada; o spec prova o
//   fechamento e a ausência de listen/flush, não ausência de um
//   instante de abertura (desenho v61 preservado de propósito).
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const syncSrc = fs.readFileSync(path.join(ROOT, "firebase-sync.js"), "utf8");

async function abrir(page) {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.goto("/quality-tests/v62-gate-fixture.html");
  await page.addScriptTag({ content: syncSrc });
  await page.evaluate(async () => {
    await window.GaleriaSync.init(window.__hooks);
    await window.__tick();
  });
  expect(erros, "erros de página ao carregar o firebase-sync.js real").toEqual([]);
}

async function estado(page) {
  return page.evaluate(() => ({
    eventos: window.__eventos,
    listeners: window.__listeners.map((l) => ({ col: l.col, ativo: l.ativo })),
    unsubs: window.__unsubs,
    sets: window.__sets,
  }));
}
const auths = (ev) => ev.filter((e) => e[0] === "auth").map((e) => [e[1], e[2]]);
const status = (ev) => ev.filter((e) => e[0] === "status").map((e) => e[1]);

test("guarda: marcadores v62 existem e a versão do SDK não foi bumpada", async () => {
  for (const marcador of ["novaGeracaoAuth", "geracaoAtual", "decisaoErroToken", "travarGate", "__galeriaSyncTest"]) {
    expect(syncSrc, "marcador sumiu: " + marcador).toContain(marcador);
  }
  // Vendor sempre com cache-busting de versão (bump a cada release).
  expect(syncSrc).toMatch(/"\.\.\/vendor\/" \+ file \+ "\?v=\d+"/);
});

test("classificação de erro de token: revogado trava até offline, rede abre local", async ({ page }) => {
  await abrir(page);
  const decisoes = await page.evaluate(() => {
    const d = window.__galeriaSyncTest.decisaoErroToken;
    const casos = [
      ["auth/user-token-expired", true], ["auth/user-token-expired", false],
      ["auth/user-disabled", false], ["auth/invalid-user-token", true],
      ["auth/user-not-found", true], ["permission-denied", true],
      ["unauthenticated", true],
      ["auth/network-request-failed", true], ["auth/network-request-failed", false],
      ["unavailable", true],
      ["auth/internal-error", true], // desconhecido online: não confirma, trava
      ["auth/internal-error", false], // desconhecido offline: preserva o acervo local (v61)
    ];
    return casos.map(([code, onLine]) => [code, onLine, d({ code }, onLine)]);
  });
  for (const [code, onLine, decisao] of decisoes) {
    const esperado = code === "auth/network-request-failed" || code === "unavailable"
      || (code === "auth/internal-error" && onLine === false) ? "local" : "travar";
    expect(decisao, code + " onLine=" + onLine).toBe(esperado);
  }
});

test("F2-01 corrida: getIdTokenResult atrasado não reabre depois de sair", async ({ page }) => {
  await abrir(page);
  await page.evaluate(async () => {
    const d = window.__deferred();
    const a = window.__mkUser({ tokenResultImpl: () => d.promise });
    window.__emitAuth(a);
    await window.__tick();
    window.__emitAuth(null); // saiu enquanto o token vinha
    await window.__tick();
    d.resolve({ claims: { firebase: { sign_in_provider: "google.com" } } });
    await window.__tick(5);
  });
  const s = await estado(page);
  expect(auths(s.eventos)).toEqual([["", false]]);
  expect(s.listeners).toEqual([]); // listen nunca foi chamado pela sessão velha
});

test("F2-01 corrida: trocar para conta de fora não é desfeito pelo callback antigo", async ({ page }) => {
  await abrir(page);
  const extra = await page.evaluate(async () => {
    const d = window.__deferred();
    const a = window.__mkUser({ tokenResultImpl: () => d.promise });
    window.__emitAuth(a);
    await window.__tick();
    window.__emitAuth(window.__mkUser({ uid: "uid-fora", email: "fora@fixture.invalid" }));
    await window.__tick();
    d.resolve({ claims: { firebase: { sign_in_provider: "google.com" } } });
    await window.__tick(5);
    let token = "ok";
    try { await window.GaleriaSync.getIdToken(); } catch (e) { token = "erro"; }
    return { userEmail: window.GaleriaSync.userEmail(), token };
  });
  const s = await estado(page);
  expect(auths(s.eventos)).toEqual([["fora@fixture.invalid", false]]);
  expect(s.listeners).toEqual([]);
  // Conta de fora em sessão não vaza e-mail nem token (backup).
  expect(extra.userEmail).toBe("");
  expect(extra.token).toBe("erro");
});

test("F2-02 token revogado no refresh religa o gate sem listen/flush", async ({ page }) => {
  await abrir(page);
  await page.evaluate(async () => {
    const a = window.__mkUser({
      tokenImpl: () => Promise.reject(window.__erro("auth/user-token-expired")),
    });
    window.__emitAuth(a);
    await window.__tick(5);
  });
  const s = await estado(page);
  expect(auths(s.eventos)).toEqual([["vitor@fixture.invalid", true], ["", false]]);
  expect(s.listeners).toEqual([]); // nem listen, e flush sem itens não diz sincronizado
  expect(status(s.eventos).join("\n")).toContain("sessão expirou");
  expect(status(s.eventos).join("\n")).not.toContain("Sincronizado entre");
});

test("F2-02/F2-08 token revogado no getIdTokenResult trava mesmo offline", async ({ page }) => {
  await abrir(page);
  await page.evaluate(async () => {
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    const a = window.__mkUser({
      tokenResultImpl: () => Promise.reject(window.__erro("auth/user-disabled")),
    });
    window.__emitAuth(a);
    await window.__tick(5);
  });
  const s = await estado(page);
  expect(auths(s.eventos)).toEqual([["", false]]);
  expect(s.listeners).toEqual([]);
});

test("v61 preservado: falta de rede abre o acervo local com aviso", async ({ page }) => {
  await abrir(page);
  await page.evaluate(async () => {
    const a = window.__mkUser({
      tokenResultImpl: () => Promise.reject(window.__erro("auth/network-request-failed")),
    });
    window.__emitAuth(a);
    await window.__tick(5);
  });
  let s = await estado(page);
  expect(auths(s.eventos)).toEqual([["vitor@fixture.invalid", true]]);
  expect(s.listeners.map((l) => l.col).sort()).toEqual(["chat", "photos"]);
  expect(status(s.eventos).join("\n")).toContain("acervo guardado neste aparelho");

  // Erro desconhecido com o aparelho offline também mantém o local (v61).
  await page.evaluate(async () => {
    window.__emitAuth(null);
    await window.__tick();
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    const b = window.__mkUser({
      uid: "uid-lenara", email: "lenara@fixture.invalid",
      tokenResultImpl: () => Promise.reject(window.__erro("auth/internal-error")),
    });
    window.__emitAuth(b);
    await window.__tick(5);
  });
  s = await estado(page);
  expect(auths(s.eventos)).toEqual([
    ["vitor@fixture.invalid", true], ["", false], ["lenara@fixture.invalid", true],
  ]);
});

test("v61 preservado: rede caída no refresh mantém aberto e tenta sincronizar", async ({ page }) => {
  await abrir(page);
  await page.evaluate(async () => {
    const a = window.__mkUser({
      tokenImpl: () => Promise.reject(window.__erro("auth/network-request-failed")),
    });
    window.__emitAuth(a);
    await window.__tick(5);
  });
  const s = await estado(page);
  expect(auths(s.eventos)).toEqual([["vitor@fixture.invalid", true]]);
  expect(s.listeners.map((l) => l.col).sort()).toEqual(["chat", "photos"]);
  expect(status(s.eventos).join("\n")).toContain("acervo guardado neste aparelho");
});

test("F2-02 logout que falha na rede trava localmente mesmo assim", async ({ page }) => {
  await abrir(page);
  await page.evaluate(async () => {
    window.__a = window.__mkUser({});
    window.__emitAuth(window.__a);
    await window.__tick(5);
    window.__signOutImpl = () => Promise.reject(window.__erro("auth/network-request-failed"));
    await window.GaleriaSync.logout();
    await window.__tick();
  });
  const s = await estado(page);
  expect(auths(s.eventos).at(-1)).toEqual(["", false]);
  expect(s.listeners.length).toBe(2);
  expect(s.listeners.every((l) => !l.ativo)).toBe(true); // listeners parados
  expect(status(s.eventos).join("\n")).toContain("galeria travou");
});

test("estado forjado não abre: fora do casal, não verificado e provedor errado", async ({ page }) => {
  await abrir(page);
  await page.evaluate(async () => {
    window.__emitAuth(window.__mkUser({ uid: "u1", email: "fora@fixture.invalid" }));
    await window.__tick(5);
    window.__emitAuth(window.__mkUser({ uid: "u2", emailVerified: false }));
    await window.__tick(5);
    window.__emitAuth(window.__mkUser({ uid: "u3", provider: "facebook.com" }));
    await window.__tick(5);
  });
  const s = await estado(page);
  expect(auths(s.eventos).every(([, ok]) => ok === false)).toBe(true);
  expect(s.listeners).toEqual([]);
});

test("flush da sessão velha para ao sair: não envia o próximo nem diz sincronizado", async ({ page }) => {
  await abrir(page);
  const resultado = await page.evaluate(async () => {
    window.__a = window.__mkUser({});
    window.__emitAuth(window.__a);
    await window.__tick(5);
    const now = Date.now();
    const mk = (id) => ({
      id, type: "photo", author: "Vitor", caption: "", text: "", place: "",
      dataUrl: "", thumb: "", mediaType: "image", deleted: false,
      pendingSync: true, createdAt: now, updatedAt: now,
    });
    window.__items = [mk("item1"), mk("item2")];
    const d = window.__deferred();
    window.__setImpl = (id) => (id === "item1" ? d.promise : Promise.resolve());
    const p = window.GaleriaSync.flush();
    await window.__tick();
    window.__emitAuth(null); // saiu com o envio em andamento
    d.resolve();
    await p;
    await window.__tick();
    return {
      sets: window.__sets,
      pendentes: window.__items.map((i) => !!i.pendingSync),
      eventos: window.__eventos,
    };
  });
  expect(resultado.sets).toEqual(["item1"]); // item2 nunca foi tentado pela sessão velha
  expect(resultado.pendentes).toEqual([true, true]); // nada marcado como enviado após sair
  expect(status(resultado.eventos).join("\n")).not.toContain("☁️ Sincronizado entre");
  expect(auths(resultado.eventos).at(-1)).toEqual(["", false]);
});

test("backup: getIdToken da sessão velha rejeita ao trocar; revogado religa o gate", async ({ page }) => {
  await abrir(page);
  const resultado = await page.evaluate(async () => {
    window.__a = window.__mkUser({});
    window.__emitAuth(window.__a);
    await window.__tick(5);
    const d = window.__deferred();
    window.__a._tokenImpl = () => d.promise;
    const p = window.GaleriaSync.getIdToken().then(
      (t) => ["ok", t], (e) => ["erro", e.message]);
    window.__emitAuth(null); // saiu com o token do backup a caminho
    d.resolve("token-fixture");
    const troca = await p;
    // Entra de novo; agora o token denuncia sessão revogada.
    window.__a._tokenImpl = () => Promise.resolve("token-fixture");
    window.__emitAuth(window.__a);
    await window.__tick(5);
    window.__a._tokenImpl = () => Promise.reject(window.__erro("auth/invalid-user-token"));
    let revogado = "ok";
    try { await window.GaleriaSync.getIdToken(); } catch (e) { revogado = "erro"; }
    await window.__tick();
    return { troca, revogado, eventos: window.__eventos };
  });
  expect(resultado.troca[0]).toBe("erro"); // token da sessão velha não é entregue
  expect(resultado.revogado).toBe("erro");
  expect(auths(resultado.eventos).at(-1)).toEqual(["", false]);
});

test("revalidação ao voltar ao app: rede mantém, revogado religa", async ({ page }) => {
  await abrir(page);
  await page.evaluate(async () => {
    window.__a = window.__mkUser({});
    window.__emitAuth(window.__a);
    await window.__tick(5);
    window.__a._tokenImpl = () => Promise.reject(window.__erro("auth/network-request-failed"));
    document.dispatchEvent(new Event("visibilitychange"));
    await window.__tick(5);
  });
  let s = await estado(page);
  expect(auths(s.eventos)).toEqual([["vitor@fixture.invalid", true]]); // rede não trava

  await page.evaluate(async () => {
    window.__a._tokenImpl = () => Promise.reject(window.__erro("auth/user-disabled"));
    document.dispatchEvent(new Event("visibilitychange"));
    await window.__tick(5);
  });
  s = await estado(page);
  expect(auths(s.eventos).at(-1)).toEqual(["", false]);
  expect(s.listeners.every((l) => !l.ativo)).toBe(true);
});

test("erro de listener: token válido não trava; token revogado religa o gate", async ({ page }) => {
  await abrir(page);
  await page.evaluate(async () => {
    window.__a = window.__mkUser({});
    window.__emitAuth(window.__a);
    await window.__tick(5);
    // permission-denied com token renovando = regra do servidor, não
    // sessão morta: reabre listener e o gate continua aberto.
    const photos = window.__listeners.find((l) => l.col === "photos" && l.ativo);
    photos.err({ code: "permission-denied" });
    await window.__tick(5);
  });
  let s = await estado(page);
  expect(auths(s.eventos)).toEqual([["vitor@fixture.invalid", true]]);

  await page.evaluate(async () => {
    window.__a._tokenImpl = () => Promise.reject(window.__erro("auth/user-token-expired"));
    const chat = [...window.__listeners].reverse().find((l) => l.col === "chat" && l.ativo);
    chat.err({ code: "permission-denied" });
    await window.__tick(5);
  });
  s = await estado(page);
  expect(auths(s.eventos).at(-1)).toEqual(["", false]);
  expect(s.listeners.every((l) => !l.ativo)).toBe(true);
});
