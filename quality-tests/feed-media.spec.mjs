// v58 — fotos grandes no feed (spec Claude CEO): largura total do
// card/coluna, proporção real com clamp 4:5 a 1.91:1, carrossel
// uniforme e grade do perfil/busca quadrada intacta.
// Rodar: npx playwright test -c playwright.quality.config.mjs quality-tests/feed-media.spec.mjs
import { test, expect } from "@playwright/test";

const VIEWPORTS = [
  { nome: "celular", width: 390, height: 844 },
  { nome: "desktop", width: 1280, height: 900 },
];

async function medir(page) {
  await page.goto("/quality-tests/feed-fixture.html");
  // As imagens são lazy (igual ao app): rola até o fim para decodificar
  // todas antes de medir, senão as de baixo da dobra nunca carregam.
  await page.evaluate(async () => {
    for (let y = 0; y <= document.body.scrollHeight; y += innerHeight / 2) {
      scrollTo(0, y);
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    scrollTo(0, 0);
  });
  // Slides fora da dobra horizontal do carrossel podem seguir lazy;
  // basta decodificar as fotos únicas e o primeiro slide (proporção).
  await page.waitForFunction(() =>
    [...document.querySelectorAll("#cardRetrato img, #cardPaisagem img, .carousel-slide:first-child img")].every(
      (img) => img.complete && img.naturalWidth > 0,
    ),
  );
  return page.evaluate(() => {
    const caixa = (el) => ({
      w: el.offsetWidth,
      h: el.offsetHeight,
      left: el.getBoundingClientRect().left,
    });
    const img = (seletor) => {
      const el = document.querySelector(seletor);
      const estilo = getComputedStyle(el);
      return { ...caixa(el), objectFit: estilo.objectFit, naturalWidth: el.naturalWidth };
    };
    const track = document.querySelector(".carousel-track");
    return {
      viewport: { w: innerWidth, h: innerHeight },
      main: caixa(document.querySelector("main")),
      retratoCard: caixa(document.querySelector("#cardRetrato")),
      retrato: img("#cardRetrato .post-media img"),
      paisagem: img("#cardPaisagem .post-media img"),
      quadrada: img("#cardQuadrada .post-media img"),
      carrossel: caixa(document.querySelector(".carousel")),
      slides: [...document.querySelectorAll(".carousel-slide img")].map((el) => ({
        w: el.offsetWidth,
        h: el.offsetHeight,
      })),
      track: { clientWidth: track.clientWidth, scrollWidth: track.scrollWidth },
      grade: [...document.querySelectorAll(".search-thumb")].map((el) => ({
        w: el.offsetWidth,
        h: el.offsetHeight,
      })),
      topbarPaddingLeft: Number.parseFloat(getComputedStyle(document.querySelector(".topbar")).paddingLeft),
      overflowX: document.documentElement.scrollWidth - innerWidth,
    };
  });
}

test("feed v58: foto em largura total, altura generosa e carrossel uniforme", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const relatorio = {};

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const m = await medir(page);
    relatorio[viewport.nome] = m;

    // Largura total do card/coluna (desktop: coluna de 470, foto 468
    // por causa das bordas laterais de 1px do card).
    expect(m.retrato.w).toBeGreaterThanOrEqual(m.retratoCard.w - 2);
    expect(m.paisagem.w).toBeGreaterThanOrEqual(m.retratoCard.w - 2);
    expect(m.carrossel.w).toBeGreaterThanOrEqual(m.retratoCard.w - 2);
    if (viewport.nome === "celular") {
      expect(m.retrato.w).toBeGreaterThanOrEqual(viewport.width * 0.98);
      expect(m.topbarPaddingLeft).toBeLessThanOrEqual(16);
    } else {
      expect(m.main.w).toBe(470);
      expect(m.retrato.w).toBeGreaterThanOrEqual(468);
      // Topo alinhado à coluna central, não colado na borda da janela.
      expect(m.topbarPaddingLeft).toBeGreaterThan(300);
    }

    // Proporção real com clamp (medido pelo Claude): retrato no teto
    // 4:5, paisagem 4:3 sem corte, quadrada 1:1.
    expect(Math.abs(m.retrato.h - m.retrato.w * 1.25)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(m.paisagem.h - m.paisagem.w * 0.75)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(m.quadrada.h - m.quadrada.w)).toBeLessThanOrEqual(1.5);
    expect(m.retrato.objectFit).toBe("cover");
    expect(m.retrato.naturalWidth).toBeGreaterThan(0);

    // Carrossel: todos os slides com a mesma caixa da foto retrato e
    // nada da antiga altura fixa de 1350px do atributo height.
    for (const slide of m.slides) {
      expect(Math.abs(slide.w - m.retrato.w)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(slide.h - m.retrato.h)).toBeLessThanOrEqual(1.5);
      expect(slide.h).toBeLessThan(1000);
    }
    expect(Math.abs(m.track.scrollWidth - m.track.clientWidth * 3)).toBeLessThanOrEqual(2);

    // Grade do perfil/busca continua quadrada (v54 intacta).
    for (const celula of m.grade) {
      expect(Math.abs(celula.w - celula.h)).toBeLessThanOrEqual(1.5);
    }
    expect(m.overflowX).toBeLessThanOrEqual(0);
  }

  console.log("FEED_V58_MEDIDAS " + JSON.stringify(relatorio));
});
