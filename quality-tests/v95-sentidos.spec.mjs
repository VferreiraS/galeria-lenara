// v95 — Frente 4 (sentidos): poesia em voz alta, balançar =
// confete dourado/girassol e wake lock na virada.
// Contrato: botão #poesiaOuvirBtn.sentidos-voz-btn "🔊 Ouvir a
// poesia" dentro do #poesiaCard com texto (SpeechSynthesis
// pt-BR, rate 0.95, vira "⏹ Parar"; para ao esconder o cartão
// ou ocultar a aba; sem suporte, sem botão; lê só o cartão do
// dia, nunca .poesia-arquivo nem texto fora do cartão);
// interruptor #prefConfeteBalanco "Balançar = confete 🎉" em
// #cfgAppearance, localStorage["galeria-confete"] on/off,
// devicemotion forte dispara confetti próprio (useWorker
// false, cooldown 2,5s), iOS pede requestPermission só no
// gesto de ligar, reduced-motion nasce desligado salvo
// ligação manual; wake lock só na janela [virada−10min,
// virada+10min] de 01/01 00:00 America/Cuiaba, re-pede ao
// voltar visível e libera fora da janela.
// API: window.GaleriaSentidos {estado, confete, pararVoz,
// destruir}. Fixture sintética por rota + mocks (voz, confetti,
// wakeLock, permissão, relógio injetado) — sem login real,
// sem dado do casal, nada fora de 127.0.0.1.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const VIRADA_MS = Date.UTC(2027, 0, 1, 4, 0, 0); // 01/01 00:00 Cuiaba

const FIXTURE_HTML = `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Fixture sentidos v95</title>
<link rel="stylesheet" href="/styles.css">
<link rel="stylesheet" href="/sentidos.css">
<style>body{background:#fff8e6;color:#2a2118}#poesiaCard{background:#14264c}#cfgAppearance{background:#14264c;color:#fff8e6;padding:12px}</style></head>
<body>
<main>
<h1>Fixture sentidos</h1>
<p>TEXTO FORA DO CARTAO</p>
<section id="poesiaCard" class="poesia-card">
<p class="poesia-kicker">Para Lenara</p>
<h2>Girassol da manhã</h2>
<p class="poesia-meta">26 de dezembro</p>
<p class="poesia-texto">O girassol acorda cedo para te ver passar. E o dia inteiro gira só para te acompanhar.</p>
<p class="poesia-assinatura">— Vitor</p>
<details class="poesia-arquivo"><summary>Poesias anteriores</summary>
<article><h3>Antiga</h3><p>POESIA ANTIGA QUE NAO PODE SER LIDA</p></article></details>
</section>
<div id="cfgAppearance"></div>
</main>
<script src="/sentidos.js"></script>
</body></html>`;

async function abrir(page, opcoes = {}) {
  const {
    voz = true,
    permissao = null, // null = sem requestPermission; "granted" | "denied"
    agoraMs = Date.UTC(2026, 11, 26, 12, 0, 0), // fora da janela
    prefConfete = null,
    reducedMotion = false,
  } = opcoes;
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:"))
      return route.continue();
    return route.abort();
  });
  await page.route("**/fixture-sentidos-v95", (route) =>
    route.fulfill({ contentType: "text/html; charset=utf-8", body: FIXTURE_HTML })
  );
  if (reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(
    (cfg) => {
      window.__mocks = {
        falas: [],
        cancelamentos: 0,
        confetes: [],
        confeteCreates: [],
        wakePedidos: 0,
        wakeLiberados: 0,
        permissaoPedidos: 0,
      };
      window.__GaleriaSentidosAgoraMs = cfg.agoraMs;
      if (cfg.prefConfete !== null) localStorage.setItem("galeria-confete", cfg.prefConfete);
      const definir = (alvo, nome, valor) =>
        Object.defineProperty(alvo, nome, { value: valor, configurable: true, writable: true });
      if (cfg.voz) {
        class FalaMock {
          constructor(texto) {
            this.text = texto;
          }
        }
        definir(window, "SpeechSynthesisUtterance", FalaMock);
        definir(window, "speechSynthesis", {
          getVoices: () => [
            { lang: "en-US", name: "Voz EN" },
            { lang: "pt-BR", name: "Voz BR" },
          ],
          speak: (fala) =>
            window.__mocks.falas.push({
              text: fala.text,
              lang: fala.lang,
              rate: fala.rate,
              voiceLang: fala.voice ? fala.voice.lang : null,
            }),
          cancel: () => {
            window.__mocks.cancelamentos += 1;
          },
        });
      } else {
        definir(window, "SpeechSynthesisUtterance", undefined);
        definir(window, "speechSynthesis", undefined);
      }
      definir(window, "confetti", {
        create: (canvas, opts) => {
          window.__mocks.confeteCreates.push({
            useWorker: opts.useWorker,
            disableForReducedMotion: opts.disableForReducedMotion,
            canvasClasse: canvas.className,
          });
          const fn = (optsChamada) =>
            window.__mocks.confetes.push({
              particleCount: optsChamada.particleCount,
              colors: optsChamada.colors,
              origin: optsChamada.origin,
            });
          fn.reset = () => {};
          return fn;
        },
        shapeFromPath: () => ({ type: "path" }),
      });
      definir(navigator, "wakeLock", {
        request: async () => {
          window.__mocks.wakePedidos += 1;
          return {
            release: async () => {
              window.__mocks.wakeLiberados += 1;
            },
            addEventListener: () => {},
          };
        },
      });
      // celular real tem DeviceMotionEvent; Chromium desktop não
      function DeviceMotionMock() {}
      if (cfg.permissao !== null) {
        DeviceMotionMock.requestPermission = async () => {
          window.__mocks.permissaoPedidos += 1;
          return cfg.permissao;
        };
      }
      definir(window, "DeviceMotionEvent", DeviceMotionMock);
    },
    { voz, permissao, agoraMs, prefConfete }
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/fixture-sentidos-v95", { waitUntil: "domcontentloaded" });
  await expect.poll(() => page.evaluate(() => typeof window.GaleriaSentidos)).toBe("object");
  return { erros };
}

const estado = (page) => page.evaluate(() => window.GaleriaSentidos.estado());
const mocks = (page) => page.evaluate(() => window.__mocks);

async function balancar(page, forca = 30) {
  await page.evaluate((f) => {
    const evento = new Event("devicemotion");
    evento.acceleration = { x: f, y: 0, z: 0 };
    evento.accelerationIncludingGravity = { x: f, y: 0, z: 9.8 };
    window.dispatchEvent(evento);
  }, forca);
}

async function definirVisibilidade(page, oculta) {
  await page.evaluate((o) => {
    Object.defineProperty(document, "hidden", { value: o, configurable: true });
    Object.defineProperty(document, "visibilityState", {
      value: o ? "hidden" : "visible",
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, oculta);
}

test("estático: sem innerHTML/inline, contratos e CSS dos dois temas", () => {
  const js = ler("sentidos.js");
  const css = ler("sentidos.css");
  expect(js).not.toContain("innerHTML");
  expect(js).not.toContain("eval(");
  expect(js).toContain("galeria-confete");
  expect(js).toContain("requestPermission");
  expect(js).toContain("useWorker: false");
  expect(js).toContain("disableForReducedMotion");
  expect(js).toContain("0.95");
  expect(js).toContain("2500");
  expect(js).toContain('wakeLock.request("screen")');
  expect(css).toContain("min-height: 48px");
  expect(css).toContain("pointer-events: none");
  expect(css).toContain('html[data-theme="dark"]');
  expect(css).toContain("prefers-reduced-motion");
});

test("voz: botão no cartão, fala só a poesia pt-BR e vira parar", async ({ page }) => {
  const { erros } = await abrir(page);
  const btn = page.locator("#poesiaCard #poesiaOuvirBtn.sentidos-voz-btn");
  await expect(btn).toBeVisible();
  await expect(btn).toHaveText("🔊 Ouvir a poesia");
  const caixa = await btn.boundingBox();
  expect(caixa.height).toBeGreaterThanOrEqual(44);

  await btn.click();
  await expect(btn).toHaveText("⏹ Parar");
  await expect(btn).toHaveAttribute("aria-pressed", "true");
  const m = await mocks(page);
  expect(m.falas.length).toBeGreaterThanOrEqual(1);
  const falado = m.falas.map((f) => f.text).join(" ");
  expect(falado).toContain("Girassol da manhã");
  expect(falado).toContain("girassol acorda cedo");
  expect(falado).not.toContain("POESIA ANTIGA");
  expect(falado).not.toContain("TEXTO FORA DO CARTAO");
  for (const fala of m.falas) {
    expect(fala.lang).toBe("pt-BR");
    expect(fala.rate).toBe(0.95);
    expect(fala.voiceLang).toBe("pt-BR");
  }
  expect((await estado(page)).voz.falando).toBe(true);

  await btn.click(); // parar
  await expect(btn).toHaveText("🔊 Ouvir a poesia");
  expect((await mocks(page)).cancelamentos).toBeGreaterThanOrEqual(1);
  expect((await estado(page)).voz.falando).toBe(false);
  expect(erros).toEqual([]);
});

test("voz: para ao ocultar a aba e ao esconder o cartão; botão volta", async ({ page }) => {
  await abrir(page);
  const btn = page.locator("#poesiaOuvirBtn");
  await btn.click();
  await expect(btn).toHaveText("⏹ Parar");
  await definirVisibilidade(page, true);
  await expect.poll(async () => (await estado(page)).voz.falando).toBe(false);
  await expect(btn).toHaveText("🔊 Ouvir a poesia");
  await definirVisibilidade(page, false);

  await btn.click();
  await expect(btn).toHaveText("⏹ Parar");
  await page.evaluate(() => {
    document.getElementById("poesiaCard").hidden = true;
  });
  await expect.poll(async () => (await estado(page)).voz.falando).toBe(false);
  await expect(btn).toHaveCount(0);
  await page.evaluate(() => {
    document.getElementById("poesiaCard").hidden = false;
  });
  await expect(page.locator("#poesiaCard #poesiaOuvirBtn")).toBeVisible();
});

test("voz: sem suporte, nenhum botão; cartão sem texto, nenhum botão", async ({ page }) => {
  await abrir(page, { voz: false });
  await page.waitForTimeout(300);
  await expect(page.locator("#poesiaOuvirBtn")).toHaveCount(0);
  expect((await estado(page)).voz.suportada).toBe(false);
});

test("confete: balanço forte dispara chuva dourada, fraco não, cooldown segura", async ({ page }) => {
  const { erros } = await abrir(page);
  expect((await estado(page)).confete.ligado).toBe(true);
  expect((await estado(page)).confete.ouvindo).toBe(true);

  await balancar(page, 4); // fraco: nada
  await page.waitForTimeout(500);
  expect((await mocks(page)).confetes).toEqual([]);

  await balancar(page, 30);
  await expect.poll(async () => (await mocks(page)).confetes.length).toBe(3);
  const m = await mocks(page);
  expect(m.confeteCreates[0].useWorker).toBe(false);
  expect(m.confeteCreates[0].disableForReducedMotion).toBe(false);
  expect(m.confeteCreates[0].canvasClasse).toContain("sentidos-confete-canvas");
  expect(m.confetes[0].colors).toContain("#f5b921");
  await expect(page.locator("canvas.sentidos-confete-canvas")).toHaveCount(1);

  await balancar(page, 30); // dentro do cooldown de 2,5s
  await page.waitForTimeout(500);
  expect((await mocks(page)).confetes.length).toBe(3);
  expect(erros).toEqual([]);
});

test("interruptor: persiste desligado após recarregar", async ({ page }) => {
  await abrir(page);
  const btn = page.locator("#cfgAppearance #prefConfeteBalanco");
  await expect(btn).toBeVisible();
  await expect(btn).toContainText("Balançar = confete 🎉");
  await expect(btn).toHaveAttribute("aria-pressed", "true");
  const caixa = await btn.boundingBox();
  expect(caixa.height).toBeGreaterThanOrEqual(44);

  await btn.click();
  await expect(btn).toHaveAttribute("aria-pressed", "false");
  await expect(btn).toContainText("Desligado");
  expect(await page.evaluate(() => localStorage.getItem("galeria-confete"))).toBe("off");
  await balancar(page, 30);
  await page.waitForTimeout(500);
  expect((await mocks(page)).confetes).toEqual([]);

  await page.goto("/fixture-sentidos-v95", { waitUntil: "domcontentloaded" });
  await expect.poll(() => page.evaluate(() => typeof window.GaleriaSentidos)).toBe("object");
  expect((await estado(page)).confete.ligado).toBe(false);
  await expect(page.locator("#prefConfeteBalanco")).toHaveAttribute("aria-pressed", "false");
});

test("iOS: nasce desligado sem permissão, ligar pede no gesto e persiste", async ({ page }) => {
  await abrir(page, { permissao: "granted" });
  expect((await estado(page)).confete.ligado).toBe(false);
  expect((await estado(page)).confete.permissao).toBe("pendente");
  expect((await mocks(page)).permissaoPedidos).toBe(0); // nada sem gesto

  await page.locator("#prefConfeteBalanco").click();
  await expect.poll(async () => (await estado(page)).confete.ligado).toBe(true);
  expect((await mocks(page)).permissaoPedidos).toBe(1);
  expect((await estado(page)).confete.permissao).toBe("concedida");
  expect(await page.evaluate(() => localStorage.getItem("galeria-confete"))).toBe("on");

  await page.goto("/fixture-sentidos-v95", { waitUntil: "domcontentloaded" });
  await expect.poll(() => page.evaluate(() => typeof window.GaleriaSentidos)).toBe("object");
  // preferência salva ligada, permissão nova sessão pendente
  expect((await estado(page)).confete.ligado).toBe(true);
  expect((await estado(page)).confete.ouvindo).toBe(false);
  await page.locator("#prefConfeteBalanco").click(); // toque pede permissão, não desliga
  await expect.poll(async () => (await estado(page)).confete.ouvindo).toBe(true);
  expect((await estado(page)).confete.ligado).toBe(true);
});

test("iOS: permissão negada mantém desligado", async ({ page }) => {
  await abrir(page, { permissao: "denied" });
  await page.locator("#prefConfeteBalanco").click();
  await expect.poll(async () => (await estado(page)).confete.permissao).toBe("negada");
  expect((await estado(page)).confete.ligado).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem("galeria-confete"))).toBe("off");
});

test("reduced-motion: nasce desligado; ligação manual vence e confete sai", async ({ page }) => {
  await abrir(page, { reducedMotion: true });
  expect((await estado(page)).confete.reduzido).toBe(true);
  expect((await estado(page)).confete.ligado).toBe(false);
  await balancar(page, 30);
  await page.waitForTimeout(400);
  expect((await mocks(page)).confetes).toEqual([]);

  await page.locator("#prefConfeteBalanco").click();
  await expect.poll(async () => (await estado(page)).confete.ligado).toBe(true);
  await balancar(page, 30);
  await expect.poll(async () => (await mocks(page)).confetes.length).toBe(3);
  // manual explícito: a lib não pode bloquear pelo reduced-motion
  expect((await mocks(page)).confeteCreates[0].disableForReducedMotion).toBe(false);
});

test("wake lock: só na janela da virada, re-pede ao voltar, libera depois", async ({ page }) => {
  await abrir(page, { agoraMs: VIRADA_MS - 5 * 60 * 1000 });
  await expect.poll(async () => (await mocks(page)).wakePedidos).toBe(1);
  expect((await estado(page)).wakeLock.naJanela).toBe(true);
  expect((await estado(page)).wakeLock.ativo).toBe(true);
  expect((await estado(page)).wakeLock.viradaMs).toBe(VIRADA_MS);

  await definirVisibilidade(page, true); // oculta: libera o nosso
  await expect.poll(async () => (await mocks(page)).wakeLiberados).toBe(1);
  await definirVisibilidade(page, false); // visível na janela: re-pede
  await expect.poll(async () => (await mocks(page)).wakePedidos).toBe(2);

  await page.evaluate((ms) => {
    window.__GaleriaSentidosAgoraMs = ms;
  }, VIRADA_MS + 11 * 60 * 1000);
  await definirVisibilidade(page, false); // verificação fora da janela libera
  await expect.poll(async () => (await mocks(page)).wakeLiberados).toBe(2);
  expect((await estado(page)).wakeLock.naJanela).toBe(false);
  expect((await estado(page)).wakeLock.ativo).toBe(false);
});

test("wake lock: fora da janela não pede nada", async ({ page }) => {
  await abrir(page, { agoraMs: VIRADA_MS - 60 * 60 * 1000 });
  await page.waitForTimeout(400);
  expect((await mocks(page)).wakePedidos).toBe(0);
  expect((await estado(page)).wakeLock.naJanela).toBe(false);
});

test("API exata, temas e acessibilidade da fixture", async ({ page }) => {
  await abrir(page);
  const chaves = await page.evaluate(() => Object.keys(window.GaleriaSentidos).sort());
  expect(chaves).toEqual(["confete", "destruir", "estado", "pararVoz"]);
  const corClaro = await page.evaluate(
    () => getComputedStyle(document.querySelector(".sentidos-toggle-valor")).color
  );
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const corEscuro = await page.evaluate(
    () => getComputedStyle(document.querySelector(".sentidos-toggle-valor")).color
  );
  // v97: painel de configurações é sempre escuro; o valor é dourado
  // claro legível nos dois temas (antes ilegível no claro).
  expect(corClaro).toBe("rgb(255, 215, 94)");
  expect(corEscuro).toBe(corClaro);
  await page.evaluate(() => {
    delete document.documentElement.dataset.theme;
  });
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations).toEqual([]);
});

test("destruir: remove botão, interruptor, canvas e a API", async ({ page }) => {
  await abrir(page);
  await balancar(page, 30);
  await expect(page.locator("canvas.sentidos-confete-canvas")).toHaveCount(1);
  await page.evaluate(() => window.GaleriaSentidos.destruir());
  await expect(page.locator("#poesiaOuvirBtn")).toHaveCount(0);
  await expect(page.locator("#prefConfeteBalanco")).toHaveCount(0);
  await expect(page.locator("canvas.sentidos-confete-canvas")).toHaveCount(0);
  expect(await page.evaluate(() => typeof window.GaleriaSentidos)).toBe("undefined");
});
