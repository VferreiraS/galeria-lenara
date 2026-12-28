// 28/12/2026 (sem bump, ordem do Vitor): notificações, leitor de
// poesia e zoom um pouquinho menor. Sintético, sem dado do casal.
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

test("leitor de poesia: ouvir/pausar/continuar com voz pt-BR sintética", async ({ page }) => {
  await page.goto("about:blank");
  await page.evaluate(() => {
    window.__falas = [];
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
      speaking: false, paused: false,
      getVoices: () => [{ lang: "en-US", name: "EN" }, { lang: "pt-BR", name: "PT" }],
      speak: (u) => { window.__falas.push({ texto: u.text, lang: u.lang, voz: u.voice && u.voice.name }); },
      pause: () => { window.__pausou = true; },
      resume: () => { window.__retomou = true; },
      cancel: () => { window.__cancelou = (window.__cancelou || 0) + 1; },
    } });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { configurable: true, value: class { constructor(texto) { this.text = texto; } } });
  });
  const js = ler("app.js");
  const a = js.indexOf("let poesiaVoz =");
  const b = js.indexOf("let poesiaRenderKey", a);
  await page.addScriptTag({ content: js.slice(a, b) });
  const r = await page.evaluate(() => {
    const btn = poesiaVozBotao("poesia-sintetica", "Titulo 🌻", "Primeira frase. Segunda frase!", "");
    document.body.appendChild(btn);
    btn.click();
    const falando = btn.textContent;
    btn.click();
    const pausado = btn.textContent;
    btn.click();
    return { falando, pausado, retomando: btn.textContent,
      falas: window.__falas, pausou: !!window.__pausou, retomou: !!window.__retomou,
      altura: btn.getBoundingClientRect().height };
  });
  expect(r.falando).toContain("Pausar");
  expect(r.pausado).toContain("Continuar");
  expect(r.retomando).toContain("Pausar");
  expect(r.pausou).toBe(true);
  expect(r.retomou).toBe(true);
  expect(r.falas.length).toBeGreaterThanOrEqual(2);
  expect(r.falas[0].lang).toBe("pt-BR");
  expect(r.falas[0].voz).toBe("PT");
  expect(r.falas.map((f) => f.texto).join(" ")).not.toContain("🌻");
});

test("zoom leve no celular mantendo alvo de 44px do leitor", () => {
  const css = ler("styles.css");
  expect(css).toContain(".poesia-ouvir{min-height:44px");
  expect(css).toContain(".poesia-texto{font-size:16.5px");
  expect(css).toContain(".brand h1{font-size:20px}");
});
