// v71 — migração pra Vercel (GitHub Pages fica de reserva).
// Estática, sem rede (padrão da v69): prova o conteúdo de vercel.json,
// .vercelignore e dos dois ajustes de código que dependiam do domínio.
// Desenho: frentes-vercel/frente1-config-headers.md (+ frente5).
// Limitação honesta: não prova o comportamento real da CDN da Vercel —
// isso é a matriz de curl pós-deploy da frente 1.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const cfg = JSON.parse(ler("vercel.json"));

function diretiva(csp, nome) {
  const parte = csp.split(";").map((s) => s.trim()).find((s) => s.startsWith(nome + " "));
  return parte || "";
}

function metaCsp(arquivo) {
  const m = ler(arquivo).match(/Content-Security-Policy" content="([^"]+)"/);
  expect(m, `CSP ausente em ${arquivo}`).not.toBeNull();
  return m[1];
}

/* source da Vercel (path-to-regexp) tratado como regex ancorada — basta
   para as formas usadas aqui: exatas, "/(.*)" e "/(.*)\.(ext|ext)". */
function casa(regra, rota, comV) {
  if (!new RegExp("^" + regra.source + "$").test(rota)) return false;
  const temV = (lista) => (lista || []).some((c) => c.type === "query" && c.key === "v");
  if (regra.has && temV(regra.has) && !comV) return false;
  if (regra.missing && temV(regra.missing) && comV) return false;
  return true;
}
function headers(rota, comV = false) {
  return (cfg.headers || []).filter((r) => casa(r, rota, comV)).flatMap((r) => r.headers);
}
function valores(rota, nome, comV = false) {
  return headers(rota, comV).filter((h) => h.key.toLowerCase() === nome.toLowerCase()).map((h) => h.value);
}

const LANDING = ["/", "/index.html"];
const APP = ["/app/", "/app/index.html"];

test("vercel.json válido: só chaves conhecidas, estático sem build", () => {
  // v72: "functions" (maxDuration de api/push.js) entra na lista de chaves conhecidas
  const conhecidas = ["$schema", "framework", "installCommand", "buildCommand", "cleanUrls", "functions", "redirects", "headers", "rewrites"];
  for (const k of Object.keys(cfg)) expect(conhecidas, `chave desconhecida no topo: ${k}`).toContain(k);
  expect(cfg.framework).toBeNull();
  expect(cfg.installCommand).toBe("");
  expect(cfg.buildCommand).toBeNull();
  expect(cfg).not.toHaveProperty("outputDirectory");
  for (const r of cfg.headers) {
    expect(typeof r.source).toBe("string");
    expect(r.headers.length).toBeGreaterThan(0);
    const nomes = r.headers.map((h) => h.key.toLowerCase());
    expect(new Set(nomes).size, `header duplicado em ${r.source}`).toBe(nomes.length);
    for (const h of r.headers) {
      expect(typeof h.key).toBe("string");
      expect(typeof h.value).toBe("string");
    }
  }
});

test("CSP do header == meta da página + frame-ancestors 'none' (landing e app)", () => {
  const pares = [["index.html", LANDING], ["app/index.html", APP]];
  for (const [arquivo, rotas] of pares) {
    const esperado = metaCsp(arquivo) + "; frame-ancestors 'none'";
    for (const rota of rotas) {
      const csps = valores(rota, "Content-Security-Policy");
      expect(csps.length, `${rota}: precisa de exatamente 1 CSP`).toBe(1);
      expect(csps[0], `${rota}: CSP do header diverge da meta de ${arquivo}`).toBe(esperado);
    }
  }
  // CSP nunca global: não vale para sw.js nem assets
  expect(valores("/sw.js", "Content-Security-Policy")).toEqual([]);
  expect(valores("/app.js", "Content-Security-Policy", true)).toEqual([]);
});

test("CSP do app no header libera o login Google (regressão v69)", () => {
  for (const rota of APP) {
    const csp = valores(rota, "Content-Security-Policy")[0];
    for (const d of ["script-src", "frame-src", "connect-src"]) {
      expect(diretiva(csp, d), `${rota}: ${d} sem apis.google.com`).toContain("https://apis.google.com");
    }
    expect(diretiva(csp, "script-src")).toContain("https://www.gstatic.com");
    expect(diretiva(csp, "img-src")).toContain("https://lh3.googleusercontent.com");
    expect(diretiva(csp, "frame-src")).toContain("https://maps.google.com");
    expect(diretiva(csp, "frame-src")).toContain("https://*.firebaseapp.com");
    expect(diretiva(csp, "frame-src")).toContain("https://accounts.google.com");
  }
  // landing continua restrita
  expect(valores("/", "Content-Security-Policy")[0]).not.toContain("apis.google.com");
});

test("cleanUrls não é true, trailingSlash ausente, sem rewrite catch-all", () => {
  expect(cfg.cleanUrls).not.toBe(true);
  expect(cfg).not.toHaveProperty("trailingSlash");
  for (const r of cfg.rewrites || []) expect(r.source).not.toBe("/(.*)");
});

test("redirect /app -> /app/ temporário (307)", () => {
  const r = (cfg.redirects || []).find((x) => x.source === "/app");
  expect(r, "redirect /app ausente").toBeTruthy();
  expect(r.destination).toBe("/app/");
  expect(r.permanent).toBe(false);
  expect(fs.existsSync(path.join(ROOT, "app", "index.html"))).toBe(true);
});

test("cache: immutable só com has query v; HTML, sw.js e art.js revalidam", () => {
  for (const r of cfg.headers) {
    const imut = r.headers.some((h) => h.key.toLowerCase() === "cache-control" && h.value.includes("immutable"));
    if (!imut) continue;
    const temV = (r.has || []).some((c) => c.type === "query" && c.key === "v");
    expect(temV, `immutable sem has query v em ${r.source}`).toBe(true);
    expect(r.source).not.toBe("/(.*)");
  }
  for (const rota of [...LANDING, ...APP, "/sw.js", "/art.js", "/manifest.webmanifest"]) {
    const cc = valores(rota, "Cache-Control");
    expect(cc.length, `${rota} sem Cache-Control`).toBeGreaterThan(0);
    for (const v of cc) {
      expect(v, `${rota} com immutable`).not.toContain("immutable");
      expect(v.includes("no-cache") || (v.includes("max-age=0") && v.includes("must-revalidate")), `${rota} não revalida: ${v}`).toBe(true);
    }
  }
  // HTML com ?v= (link compartilhado) também não congela
  expect(valores("/", "Cache-Control", true).join()).not.toContain("immutable");
  // asset versionado pode ser eterno
  expect(valores("/app.js", "Cache-Control", true).join()).toContain("immutable");
  // art.js é carregado SEM ?v= (landing.js/app.js) — prova que continua assim
  expect(ler("sw.js")).not.toMatch(/art\.js\?v=/);
});

test("headers globais: COOP allow-popups, sem COEP, anti-frame, noindex", () => {
  for (const rota of [...LANDING, ...APP, "/sw.js"]) {
    expect(valores(rota, "Cross-Origin-Opener-Policy")).toEqual(["same-origin-allow-popups"]);
    expect(valores(rota, "Cross-Origin-Embedder-Policy")).toEqual([]);
    expect(valores(rota, "X-Frame-Options")).toEqual(["DENY"]);
    expect(valores(rota, "X-Content-Type-Options")).toEqual(["nosniff"]);
    expect(valores(rota, "X-Robots-Tag").join()).toContain("noindex");
  }
});

test("Permissions-Policy: app libera câmera/mic/GPS para self; landing nega", () => {
  for (const rota of APP) {
    const pp = valores(rota, "Permissions-Policy");
    expect(pp.length).toBe(1);
    expect(pp[0]).toContain("camera=(self)");
    expect(pp[0]).toContain("microphone=(self)");
    expect(pp[0]).toContain("geolocation=(self)");
    expect(pp[0]).not.toContain("camera=()");
  }
  for (const rota of LANDING) expect(valores(rota, "Permissions-Policy")[0]).toContain("camera=()");
});

test(".vercelignore cobre poesias, regras e backups", () => {
  const linhas = ler(".vercelignore").split("\n").map((s) => s.trim()).filter((s) => s && !s.startsWith("#"));
  for (const item of ["poesias.json", "poesias.js", "firestore.rules", "storage.rules", "firebase.json", "apps-script/", "hidden-backups/", "frentes-*/", "quality-tests/", "ataque-controlado/"]) {
    expect(linhas, `.vercelignore sem ${item}`).toContain(item);
  }
  // nada do site pode estar ignorado
  for (const publico of ["index.html", "app/", "sw.js", "app.js", "manifest.webmanifest", "vendor/", "icons/", "art.js"]) {
    expect(linhas).not.toContain(publico);
  }
});

test("app.js: escopo do SW no Atualizar app é dinâmico (Pages ou Vercel)", () => {
  const app = ler("app.js");
  expect(app).not.toContain('r.scope === location.origin + "/galeria-lenara/"');
  expect(app).toContain('location.pathname.startsWith("/galeria-lenara/")');
});

test("firebase-sync: unauthorized-domain sem domínio fixo", () => {
  const sync = ler("firebase-sync.js");
  const linha = sync.split("\n").find((l) => l.includes('"auth/unauthorized-domain"'));
  expect(linha, "mensagem auth/unauthorized-domain ausente").toBeTruthy();
  expect(linha).not.toContain("github.io");
  expect(linha).not.toContain("vercel.app");
  expect(linha).toContain("location.hostname");
});
