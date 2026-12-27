// v69 — login Google: CSP precisa liberar apis.google.com.
// Causa provada no iPhone do Vitor (gate v68, 21/12/2026):
// "O Google não concluiu o login... (código: auth/internal-error)".
// O signInWithPopup do Firebase Auth carrega
// https://apis.google.com/js/api.js (gapi.iframes) para o relay;
// sem ele no script-src, todo login Google novo falha.
// Limitação honesta: não prova popup real nem aparelho real.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

function diretiva(csp, nome) {
  const parte = csp.split(";").map((s) => s.trim()).find((s) => s.startsWith(nome + " "));
  return parte || "";
}

test("CSP da app libera apis.google.com em script/frame/connect e gstatic em script", () => {
  const html = ler("app/index.html");
  const m = html.match(/Content-Security-Policy" content="([^"]+)"/);
  expect(m, "CSP ausente em app/index.html").not.toBeNull();
  const csp = m[1];
  expect(diretiva(csp, "script-src")).toContain("https://apis.google.com");
  expect(diretiva(csp, "script-src")).toContain("https://www.gstatic.com");
  expect(diretiva(csp, "frame-src")).toContain("https://apis.google.com");
  expect(diretiva(csp, "frame-src")).toContain("https://*.firebaseapp.com");
  expect(diretiva(csp, "frame-src")).toContain("https://accounts.google.com");
  expect(diretiva(csp, "connect-src")).toContain("https://apis.google.com");
  expect(diretiva(csp, "connect-src")).toContain("https://identitytoolkit.googleapis.com");
  expect(diretiva(csp, "connect-src")).toContain("https://securetoken.googleapis.com");
});

test("SDK vendor realmente carrega apis.google.com/js/api.js (motivo da liberação)", () => {
  const sdk = ler("vendor/firebase-auth-compat.js");
  expect(sdk).toContain("apis.google.com/js/api.js");
});

/* v72: generalizado — a versão V vem do CACHE do sw.js (fonte da verdade,
   como no v67), sem número fixo: o bump não exige mais editar este spec. */
test("versão coerente: HTML, CACHE, precache e vendor (V lido do CACHE)", () => {
  const app = ler("app/index.html");
  const sw = ler("sw.js");
  const sync = ler("firebase-sync.js");
  const V = Number(/const\s+CACHE\s*=\s*"galeria-lenara-v(\d+)"/.exec(sw)?.[1]);
  expect(Number.isInteger(V) && V >= 72, 'sw.js: CACHE "galeria-lenara-vNN" não encontrado').toBe(true);
  const anterior = "?v=" + (V - 1);
  expect(app).toContain("versão v" + V);
  expect(app).not.toContain(anterior);
  expect(sw).not.toContain(anterior);
  expect(sync).toContain('?v=' + V + '"');
  expect(sync).not.toContain(anterior);
});

test("SW não recarrega a página com o gate/login aberto", () => {
  const app = ler("app.js");
  const i = app.indexOf("function swUserBusy()");
  const corpo = app.slice(i, i + 900);
  expect(corpo).toContain('document.body.classList.contains("locked")');
});

test("login segue popup síncrono com select_account; redirect fora do Safari", () => {
  const sync = ler("firebase-sync.js");
  expect(sync).toContain("signInWithPopup");
  expect(sync).toContain("select_account");
  expect(sync).toContain("canRedirectFallback");
});
