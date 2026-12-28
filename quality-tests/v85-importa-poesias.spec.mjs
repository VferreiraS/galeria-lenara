// v85 — importação das poesias por arquivo, só Vitor logado.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

test("rota escondida nas configurações, só Vitor, payload fora do deploy", () => {
  const html = ler("app/index.html");
  const app = ler("app.js");
  expect(html).toContain('id="cfgImportPoesiasRow"');
  expect(html).toContain('id="cfgPoesiasFile" type="file"');
  expect(html).toContain('id="cfgPoesiasStatus" aria-live="polite"');
  expect(app).toContain('impDetails.hidden = profile.role !== "Vitor"');
  expect(app).toContain('papelSessao !== "Vitor"');
  expect(app).not.toContain("poesias-payload.json\"");
  expect(ler(".vercelignore")).toContain("frentes-*/");
  expect(ler("sw.js")).toContain('const CACHE = "galeria-lenara-v99"');
  expect(html).toContain("versão v99");
});

test("importador real: create-only idempotente e resultado na tela", async ({ page }) => {
  const app = ler("app.js");
  const a = app.indexOf("async function importarPoesiasArquivo()");
  const b = app.indexOf("function cfgAction(action)", a);
  expect(a).toBeGreaterThan(-1);
  expect(b).toBeGreaterThan(a);
  const fn = app.slice(a, b);
  await page.setContent(`<input id="cfgPoesiasFile" type="file">
    <button id="cfgPoesiasImportBtn"></button><p id="cfgPoesiasStatus"></p>`);
  const resultado = await page.evaluate(async (codigo) => {
    const profile = { role: "Vitor" };
    const existentes = new Set(["poesia-2026-12-19", "poesia-2026-12-20", "poesia-2026-12-21"]);
    const escritos = [];
    window.firebase = {
      auth: () => ({ currentUser: { email: "vitor@example.com", emailVerified: true } }),
      firestore: () => ({
        collection: () => ({ doc: (id) => ({ id,
          get: async () => ({ exists: existentes.has(id),
            data: () => ({ type: "text", author: "Vitor", text: "x" }) }) }) }),
        runTransaction: async (fn) => {
          const lote = [];
          const n = await fn({
            get: async (ref) => ({ exists: existentes.has(ref.id) }),
            set: (ref) => lote.push(ref.id),
          });
          lote.forEach((id) => { existentes.add(id); escritos.push(id); });
          return n;
        },
      }),
    };
    window.GaleriaSync = { coupleRole: () => profile.role };
    window.confirm = () => true;
    const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Cuiaba",
      year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const base = new Date("2026-12-19T12:00:00Z");
    const payload = Array.from({ length: 365 }, (_, i) => {
      const d = new Date(base.getTime() + i * 86400000).toISOString().slice(0, 10);
      return { id: "poesia-" + d, type: "text", author: "Vitor", caption: "x",
        date: d, text: "poesia " + i, createdAt: 1, updatedAt: 1, campoExtra: "fora" };
    });
    const arquivo = new File([JSON.stringify(payload)], "poesias-payload.json", { type: "application/json" });
    Object.defineProperty(document.getElementById("cfgPoesiasFile"), "files", { value: [arquivo] });
    // eslint-disable-next-line no-new-func -- fixture: executa a função extraída do app.js
    const importarPoesiasArquivo = new Function("$", "profile", codigo + "; return importarPoesiasArquivo;")((id) => document.getElementById(id), profile);
    const primeira = await importarPoesiasArquivo();
    const status1 = document.getElementById("cfgPoesiasStatus").textContent;
    const segunda = await importarPoesiasArquivo();
    profile.role = "Lenara";
    const barrada = await importarPoesiasArquivo();
    return { primeira, segunda, barrada, status1, escritos: escritos.length,
      statusFinal: document.getElementById("cfgPoesiasStatus").textContent };
  }, fn);
  expect(resultado.primeira.criadas + resultado.primeira.puladas).toBe(365);
  expect(resultado.primeira.poesiaDeHojeExiste).toBe(true);
  expect(resultado.segunda.criadas).toBe(0);
  expect(resultado.segunda.puladas).toBe(365);
  expect(resultado.status1).toContain("Poesia de hoje existe: sim");
  expect(resultado.barrada).toBeUndefined();
  expect(resultado.statusFinal).toContain("Só o Vitor");
});
