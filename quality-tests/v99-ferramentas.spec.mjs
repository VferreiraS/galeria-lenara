// v99 — ferramentas novas na Galeria (28/12/2026, Demanda nº 4):
// ECC revisando, REA auditando, Playwright+Biome provando qualidade.
// Correções reais desta versão:
// 1) chamada sem login: o ciclo verificarSessao (2s) trocava a orientação
//    "Entre com o e-mail do casal" (estado erro) por "Você saiu da conta"
//    — falha determinística achada pela suíte (v95-chamada:238). Só
//    chamada ATIVA encerra ao perder a sessão.
// 2) timeout no cliente: Cupido /api/ia 20s e BrasilAPI (datas) 8s,
//    caindo nos fallbacks locais que já existiam.
// 3) internos de qualidade/documentação fora do deploy (.vercelignore).
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

test("bump v99 consistente", () => {
  for (const f of ["index.html", "app/index.html", "sw.js", "manifest.webmanifest"])
    expect(ler(f), f).not.toContain("?v=98");
  expect(ler("sw.js")).toContain('const CACHE = "galeria-lenara-v99"');
  expect(ler("app/index.html").split("versão v99").length - 1).toBe(2);
  expect(ler("app/index.html")).not.toMatch(/versão v(?!99)\d+/);
});

test("chamada: verificarSessao só encerra chamada ativa, não o estado erro", () => {
  const js = ler("chamada.js");
  expect(js).toContain(
    'const chamadaAtiva = ["chamando", "recebendo", "conectando", "em-chamada"].includes(estadoAtual);'
  );
  expect(js).toContain(
    'if (chamadaAtiva && !identidadeTeste) encerrarLocal("encerrada", "Você saiu da conta — chamada encerrada.");'
  );
  expect(js).not.toContain('estadoAtual !== "idle" && !identidadeTeste');
});

test("timeout no cliente: Cupido 20s e feriados 8s com AbortController", () => {
  const ia = ler("ia.js");
  expect(ia).toContain("new AbortController()");
  expect(ia).toContain("controle.abort(); }, 20000)");
  expect(ia).toContain("opcoes.signal = controle.signal");
  const datas = ler("datas.js");
  expect(datas).toContain("new AbortController()");
  expect(datas).toContain("controle.abort(), 8000)");
  expect(datas).toContain("opcoes.signal = controle.signal");
});

test("internos fora do deploy: .vercelignore cobre qualidade e docs", () => {
  const ignore = ler(".vercelignore");
  for (const nome of [
    "README.md",
    "QUALIDADE.md",
    "package.json",
    "package-lock.json",
    "biome.json",
    "eslint.config.mjs",
    "playwright.quality.config.mjs",
  ])
    expect(ignore.split(/\r?\n/), nome).toContain(nome);
  // api/ continua subindo: é a Function do push/IA
  expect(ignore).not.toMatch(/^api\/?$/m);
});
