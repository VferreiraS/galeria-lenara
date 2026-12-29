// 28/12/2026 (sem bump, ordem do Vitor): notificações e zoom
// um pouquinho menor; 29/12: leitor de poesia removido.
// Sintético, sem dado do casal.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

test("push: renotify, opt-out explícito e auto-cura sem opt-in", () => {
  expect(ler("sw.js")).toContain("renotify: true");
  const js = ler("app.js");
  expect(js).toContain('pushLs(PUSH_OPTIN + papel, "0")');
  expect(js).toContain('pushLs(PUSH_OPTIN + papel) === "0"');
  expect(js).toContain('pushLs(PUSH_OPTIN + profile.role) !== "0"');
});

test("sem APIs públicas de clima/feriados; NASA fica", () => {
  for (const f of ["ceu.js", "datas.js", "app/index.html", "vercel.json"]) {
    expect(ler(f), f).not.toContain("open-meteo");
    expect(ler(f), f).not.toContain("brasilapi");
  }
  expect(ler("datas.js")).not.toContain("fetch(");
  expect(ler("ceu.js")).toContain("images-api.nasa.gov");
});

test("sem leitor de poesia: função removida do app e dos sentidos (29/12)", () => {
  for (const f of ["app.js", "sentidos.js", "sentidos.css", "styles.css"]) {
    const conteudo = ler(f);
    expect(conteudo, f).not.toContain("Ouvir a poesia");
    expect(conteudo, f).not.toContain("speechSynthesis");
    expect(conteudo, f).not.toContain("poesia-ouvir");
    expect(conteudo, f).not.toContain("sentidos-voz");
  }
});

test("zoom leve no celular", () => {
  const css = ler("styles.css");
  expect(css).toContain(".poesia-texto{font-size:16.5px");
  expect(css).toContain(".brand h1{font-size:20px}");
});
