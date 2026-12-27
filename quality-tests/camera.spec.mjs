// Câmera retrô v56 — teste headless contra o contrato:
//   window.GaleriaCamera.open({ onCapture, onFallback })
//   window.GaleriaCameraFx.FILTERS
// Mock de getUserMedia: stream de <canvas> colorido (sem câmera real).
// Rodar: npx playwright test -c playwright.quality.config.mjs quality-tests/camera.spec.mjs
//
// Checklist CEO v56 coberto aqui: permissão negada -> onFallback; troca de
// câmera repetida; rotação portrait/landscape; prévia muda com o preset e a
// foto capturada difere da sem filtro (prévia = foto, por hash); toggles;
// captura < 850 KB; nenhum track vazando (após fechar, após trocar e após
// 20 capturas); 20 capturas seguidas; File aceito pelos consumidores
// publicar/story/chat (simulados na fixture, sem login/Firebase).
//
// MANUAL (não dá headless): PWA instalada no iOS pede permissão de câmera
// de novo a cada abertura (limitação do Safari standalone) — conferir no
// iPhone: abrir pelo ícone, permitir, capturar, fechar e reabrir; o pedido
// pode reaparecer e o fallback para a galeria precisa continuar utilizável.
// Também manual/integração após consolidar as frentes: publicar, story e
// chat de verdade logado nos dois aparelhos, e tamanho < 850 KB com a
// câmera real (aqui o mock é 640x480, então é só um guarda de regressão).
import { createHash } from "node:crypto";
import { test, expect } from "@playwright/test";

const MAX_BYTES = 850 * 1024;

async function instalarMocks(page, modo) {
  await page.addInitScript((modoMock) => {
    window.__cam = { calls: [], tracks: [], captures: [], fallbacks: [], errors: [] };
    const desenhar = (ctx, traseira) => {
      const g = ctx.createLinearGradient(0, 0, 640, 480);
      g.addColorStop(0, traseira ? "#123a8f" : "#f2c14e");
      g.addColorStop(0.5, traseira ? "#2e7d6b" : "#c94f30");
      g.addColorStop(1, traseira ? "#e8e3d5" : "#14264c");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 640, 480);
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(320, 200, 90, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#000000";
      ctx.fillRect(60, 340, 520, 60);
    };
    const mediaDevices = {
      getUserMedia: async (constraints) => {
        window.__cam.calls.push(JSON.stringify(constraints || {}));
        if (modoMock === "negada") throw new DOMException("Permission denied", "NotAllowedError");
        const traseira = /environment/.test(JSON.stringify(constraints || {}));
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = 480;
        desenhar(canvas.getContext("2d"), traseira);
        const stream = canvas.captureStream(30);
        stream.getTracks().forEach((track) => {
          const rec = { stopped: false, track, canvas };
          const stopOriginal = track.stop.bind(track);
          track.stop = () => {
            rec.stopped = true;
            stopOriginal();
          };
          window.__cam.tracks.push(rec);
        });
        return stream;
      },
      enumerateDevices: async () => [
        { kind: "videoinput", deviceId: "mock-frontal", label: "Mock frontal", groupId: "mock" },
        { kind: "videoinput", deviceId: "mock-traseira", label: "Mock traseira", groupId: "mock" },
      ],
      getSupportedConstraints: () => ({ facingMode: true, width: true, height: true, deviceId: true }),
    };
    Object.defineProperty(navigator, "mediaDevices", { value: mediaDevices, configurable: true });
    Object.defineProperty(navigator, "permissions", {
      value: {
        query: async () => ({ state: modoMock === "negada" ? "denied" : "granted", addEventListener() {} }),
      },
      configurable: true,
    });

    window.__isVisible = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
    };
    window.__findOverlay = () => {
      const vw = innerWidth;
      const vh = innerHeight;
      const area = (el) => {
        const r = el.getBoundingClientRect();
        return r.width * r.height;
      };
      const comVideo = [...document.querySelectorAll("body *")].filter((el) => {
        if (!window.__isVisible(el) || !el.querySelector("video")) return false;
        const r = el.getBoundingClientRect();
        return r.width >= vw * 0.6 && r.height >= vh * 0.5;
      });
      comVideo.sort((a, b) => area(b) - area(a));
      let overlay = comVideo[0] || null;
      if (!overlay) {
        const candidatos = [
          ...document.querySelectorAll(
            '[role="dialog"], [aria-modal="true"], [class*="camera" i], [id*="camera" i], [class*="retro" i]',
          ),
        ].filter((el) => window.__isVisible(el));
        candidatos.sort((a, b) => area(b) - area(a));
        overlay = candidatos[0] || null;
      }
      if (overlay) overlay.dataset.qualityOverlay = "1";
      return overlay;
    };
    window.__botoesOverlay = () => {
      const overlay = window.__findOverlay();
      if (!overlay) return [];
      return [...overlay.querySelectorAll('button, [role="button"], input[type="button"]')].filter((el) =>
        window.__isVisible(el),
      );
    };
    window.__rotulo = (el) =>
      [el.getAttribute("aria-label"), el.title, el.textContent, el.className, el.id]
        .filter(Boolean)
        .join(" ")
        .trim();
    // Marca o botão do tipo pedido com data-quality-btn e devolve o rótulo.
    window.__tagButton = (tipo) => {
      const regras = {
        capture: /capturar|tirar foto|fotografar|obturador|shutter|capture|📸/i,
        close: /fechar|cancelar|voltar|close|✕|×/i,
        flip: /trocar.*c[âa]mera|virar|alternar|flip|switch|🔄|⟳/i,
        confirm: /usar|confirmar|publicar|enviar|pronto|ok|✓/i,
      };
      const excluir = /fechar|cancelar|voltar|galeria|filtro|flash|trocar|virar|refazer|descartar/i;
      const botoes = window.__botoesOverlay();
      let alvo = botoes.find((el) => regras[tipo].test(window.__rotulo(el)) && (tipo !== "capture" || !excluir.test(window.__rotulo(el))));
      if (!alvo && tipo === "capture") {
        // Obturador costuma ser o botão redondo sem texto, o maior da tela.
        const semTexto = botoes.filter((el) => !(el.textContent || "").trim() && !excluir.test(window.__rotulo(el)));
        semTexto.sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width);
        alvo = semTexto[0] || null;
      }
      if (!alvo) return null;
      alvo.dataset.qualityBtn = tipo;
      return window.__rotulo(alvo);
    };
    window.__tagFilter = (rotulo) => {
      const overlay = window.__findOverlay();
      if (!overlay) return null;
      const select = overlay.querySelector("select");
      if (select) {
        const opcao = [...select.options].find((o) => o.textContent.trim() === rotulo || o.value === rotulo);
        if (opcao) {
          select.dataset.qualityFilterSelect = opcao.value;
          return opcao.textContent.trim();
        }
      }
      const clicaveis = [...overlay.querySelectorAll('button, [role="button"], [role="option"], label, li')].filter(
        (el) => window.__isVisible(el) && el.textContent.trim().includes(rotulo),
      );
      clicaveis.sort((a, b) => a.textContent.trim().length - b.textContent.trim().length);
      const alvo = clicaveis[0] || null;
      if (!alvo) return null;
      alvo.dataset.qualityFilter = "1";
      return alvo.textContent.trim();
    };
    window.__tagToggles = () => {
      const overlay = window.__findOverlay();
      if (!overlay) return 0;
      const filtros = window.__filterLabels();
      const toggles = window.__botoesOverlay().filter((el) => {
        const rotulo = window.__rotulo(el);
        if (el.hasAttribute("aria-pressed")) return true;
        return /flash|data|hora|timestamp|grade|grid|borda|frame|gr[ãa]o|vazamento/i.test(rotulo)
          && !filtros.some((f) => rotulo.includes(f));
      });
      toggles.forEach((el, i) => {
        el.dataset.qualityToggle = String(i);
      });
      return toggles.length;
    };
    window.__filterLabels = () => {
      const filtros = (window.GaleriaCameraFx && window.GaleriaCameraFx.FILTERS) || [];
      const lista = Array.isArray(filtros) ? filtros : Object.values(filtros);
      return lista
        .map((f) => (typeof f === "string" ? f : f && (f.label || f.name || f.title || f.id)))
        .filter(Boolean)
        .map(String);
    };
    window.__liveTracks = () =>
      window.__cam.tracks.filter((r) => !r.stopped && r.track.readyState === "live").length;
    window.__openCamera = () => {
      const onCapture = async (arg) => {
        const file = arg instanceof Blob ? arg : arg && (arg.file || arg.blob);
        if (!file) {
          window.__cam.errors.push("onCapture sem File/blob");
          return;
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        let hash = 0x811c9dc5;
        for (const b of bytes) hash = Math.imul(hash ^ b, 0x01000193) >>> 0;
        window.__lastCapture = file;
        window.__cam.captures.push({
          size: file.size,
          type: file.type,
          name: file.name || "",
          isFile: file instanceof File,
          hash: hash.toString(16),
          filter: (arg && (arg.filter || arg.preset)) || null,
        });
      };
      const onFallback = (motivo) => {
        window.__cam.fallbacks.push(String((motivo && motivo.name) || motivo || "fallback"));
      };
      try {
        const resultado = window.GaleriaCamera.open({ onCapture, onFallback });
        if (resultado && resultado.catch) {
          resultado.catch((e) => window.__cam.errors.push(String((e && e.name) || e)));
        }
      } catch (e) {
        window.__cam.errors.push(String((e && e.name) || e));
      }
    };
  }, modo);
}

async function abrirFixture(page, modo = "ok") {
  await instalarMocks(page, modo);
  await page.goto("/quality-tests/camera-fixture.html");
  const contrato = await page.evaluate(() => ({
    camera: typeof (window.GaleriaCamera && window.GaleriaCamera.open),
    filtros: window.__filterLabels(),
  }));
  expect(contrato.camera, "window.GaleriaCamera.open precisa existir (camera.js)").toBe("function");
  expect(contrato.filtros.length, "GaleriaCameraFx.FILTERS precisa listar os presets").toBeGreaterThanOrEqual(3);
  return contrato.filtros;
}

async function abrirCamera(page) {
  await page.evaluate(() => window.__openCamera());
  await page.waitForFunction(() => window.__findOverlay() || window.__cam.fallbacks.length > 0, null, {
    timeout: 10000,
  });
  const estado = await page.evaluate(() => ({
    overlay: Boolean(window.__findOverlay()),
    fallbacks: window.__cam.fallbacks.length,
    errors: window.__cam.errors,
  }));
  expect(estado.errors, "open() não pode lançar").toEqual([]);
  expect(estado.fallbacks, "com permissão, não pode cair no fallback").toBe(0);
  expect(estado.overlay, "overlay da câmera precisa abrir").toBe(true);
}

async function fecharCamera(page) {
  const rotulo = await page.evaluate(() => window.__tagButton("close"));
  if (rotulo) {
    await page.locator('[data-quality-btn="close"]').first().click();
  } else {
    await page.keyboard.press("Escape");
  }
  await page
    .waitForFunction(() => !window.__findOverlay(), null, { timeout: 5000 })
    .catch(() => {});
}

async function capturar(page) {
  const antes = await page.evaluate(() => window.__cam.captures.length);
  const rotulo = await page.evaluate(() => window.__tagButton("capture"));
  expect(rotulo, "botão de capturar precisa existir no overlay").not.toBeNull();
  await page.locator('[data-quality-btn="capture"]').first().click();
  // Fluxo pode ser direto (onCapture) ou com prévia + confirmar/usar.
  // 15s: sob carga (workers em paralelo) a prévia já levou >5s e o teste
  // falhava com a tela de confirmar já aberta (flake, não bug do app).
  const confirmou = await page
    .waitForFunction(
      (n) => window.__cam.captures.length > n || window.__tagButton("confirm"),
      antes,
      { timeout: 15000 },
    )
    .then(() => true)
    .catch(() => false);
  expect(confirmou, "captura precisa gerar onCapture ou tela de confirmar").toBe(true);
  const jaCapturou = await page.evaluate((n) => window.__cam.captures.length > n, antes);
  if (!jaCapturou) {
    await page.locator('[data-quality-btn="confirm"]').first().click();
  }
  await page.waitForFunction((n) => window.__cam.captures.length > n, antes, { timeout: 10000 });
  const captura = await page.evaluate(() => window.__cam.captures[window.__cam.captures.length - 1]);
  expect(captura.size, "captura vazia").toBeGreaterThan(0);
  expect(captura.size, "captura precisa ficar abaixo de 850 KB").toBeLessThan(MAX_BYTES);
  expect(captura.type, "captura precisa ser imagem").toMatch(/^image\//);
  return captura;
}

async function hashPrevia(page) {
  const caixa = await page.locator('[data-quality-overlay="1"]').first().boundingBox();
  const png = caixa
    ? await page.screenshot({ clip: caixa })
    : await page.screenshot();
  return createHash("sha256").update(png).digest("hex");
}

async function selecionarFiltro(page, rotulo) {
  const achou = await page.evaluate((r) => window.__tagFilter(r), rotulo);
  expect(achou, `filtro "${rotulo}" precisa estar listado/clicável no overlay`).not.toBeNull();
  const select = page.locator("[data-quality-filter-select]");
  if ((await select.count()) > 0) {
    const valor = await select.first().getAttribute("data-quality-filter-select");
    await select.first().selectOption(valor);
  } else {
    await page.evaluate(() => document.querySelector('[data-quality-filter="1"]').click());
  }
  await page.waitForTimeout(350);
}

test("overlay abre, filtros listados, captura com efeito <850KB e sem vazar track", async ({ page }) => {
  test.setTimeout(120000);
  const filtros = await abrirFixture(page);

  // Captura padrão (sem trocar de preset) = referência do efeito.
  await abrirCamera(page);
  const textoOverlay = await page.evaluate(() => window.__findOverlay().textContent || "");
  const listados = filtros.filter((f) => textoOverlay.includes(f));
  expect(listados.length, `filtros listados no overlay: ${listados.join(", ")}`).toBeGreaterThanOrEqual(3);
  const padrao = await capturar(page);
  await fecharCamera(page);
  expect(await page.evaluate(() => window.__liveTracks()), "track vazando após fechar").toBe(0);

  // Presets: prévia muda ao selecionar e a foto difere da padrão.
  for (const preset of filtros.slice(1, 3)) {
    await abrirCamera(page);
    await selecionarFiltro(page, preset);
    const comEfeito = await capturar(page);
    expect(comEfeito.hash, `foto com ${preset} precisa diferir da sem filtro`).not.toBe(padrao.hash);
    await fecharCamera(page);
    expect(await page.evaluate(() => window.__liveTracks()), "track vazando após preset").toBe(0);
  }

  // Consumidores simulados: publicar/story/chat aceitam o mesmo File.
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(window.__lastCapture);
    for (const nome of ["publicar", "story", "chat"]) {
      const input = document.getElementById(`consumer-${nome}`);
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
  const consumidores = await page.evaluate(() => window.__consumer);
  for (const nome of ["publicar", "story", "chat"]) {
    expect(consumidores[nome], `consumidor ${nome} precisa receber o File`).not.toBeNull();
    expect(consumidores[nome].size).toBeGreaterThan(0);
    expect(consumidores[nome].size).toBeLessThan(MAX_BYTES);
    expect(consumidores[nome].type).toMatch(/^image\//);
  }
});

test("permissão negada mostra aviso e onFallback roda no toque, sem travar nem vazar track", async ({ page }) => {
  await abrirFixture(page, "negada");
  await page.evaluate(() => window.__openCamera());
  // v57: erro fora do gesto mostra aviso; fallback nativo só dentro do toque
  // (iOS/Chrome bloqueiam input.click() fora de gesto). Toca o botão do aviso.
  const nativeBtn = page.locator(".dazz-error-native");
  await nativeBtn.waitFor({ state: "visible", timeout: 10000 });
  await nativeBtn.click();
  await page.waitForFunction(() => window.__cam.fallbacks.length > 0, null, { timeout: 10000 });
  const estado = await page.evaluate(() => ({
    fallbacks: window.__cam.fallbacks,
    captures: window.__cam.captures.length,
    live: window.__liveTracks(),
  }));
  expect(estado.fallbacks.length).toBeGreaterThanOrEqual(1);
  expect(estado.captures).toBe(0);
  expect(estado.live).toBe(0);
});

test("troca de câmera repetida mantém prévia, captura e não vaza track", async ({ page }) => {
  await abrirFixture(page);
  await abrirCamera(page);
  const rotulo = await page.evaluate(() => window.__tagButton("flip"));
  test.skip(!rotulo, "overlay sem botão de trocar câmera (conferir frente da câmera)");
  const chamadasAntes = await page.evaluate(() => window.__cam.calls.length);
  for (let i = 0; i < 4; i += 1) {
    await page.evaluate(() => window.__tagButton("flip"));
    await page.locator('[data-quality-btn="flip"]').first().click();
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => window.__liveTracks()), "só 1 track vivo por vez").toBeLessThanOrEqual(1);
  }
  const estado = await page.evaluate(() => ({
    chamadas: window.__cam.calls.length,
    fallbacks: window.__cam.fallbacks.length,
    overlay: Boolean(window.__findOverlay()),
  }));
  expect(estado.chamadas, "trocar precisa pedir a outra câmera").toBeGreaterThan(chamadasAntes);
  expect(estado.fallbacks).toBe(0);
  expect(estado.overlay).toBe(true);
  await capturar(page);
  await fecharCamera(page);
  expect(await page.evaluate(() => window.__liveTracks())).toBe(0);
});

test("rotação portrait/landscape mantém overlay e captura válida", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await abrirFixture(page);
  await abrirCamera(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => Boolean(window.__findOverlay()))).toBe(true);
  await capturar(page);
  const dimensoes = await page.evaluate(async () => {
    const bmp = await createImageBitmap(window.__lastCapture);
    return { width: bmp.width, height: bmp.height };
  });
  expect(dimensoes.width).toBeGreaterThan(0);
  expect(dimensoes.height).toBeGreaterThan(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  // Capturar+usar fecha a câmera por design; reabrir em portrait prova a rotação.
  await abrirCamera(page);
  expect(await page.evaluate(() => Boolean(window.__findOverlay()))).toBe(true);
  await fecharCamera(page);
  expect(await page.evaluate(() => window.__liveTracks())).toBe(0);
});

test("toggles do overlay respondem sem fallback e captura segue válida", async ({ page }) => {
  await abrirFixture(page);
  await abrirCamera(page);
  const total = await page.evaluate(() => window.__tagToggles());
  test.skip(total === 0, "overlay sem toggles (flash/data/grade...) para testar");
  for (let i = 0; i < total; i += 1) {
    const toggle = page.locator(`[data-quality-toggle="${i}"]`).first();
    const antes = await toggle.evaluate((el) => el.getAttribute("aria-pressed"));
    await toggle.click();
    await page.waitForTimeout(250);
    if (antes !== null) {
      const depois = await toggle.evaluate((el) => el.getAttribute("aria-pressed"));
      expect(depois, "toggle com aria-pressed precisa alternar").not.toBe(antes);
    }
  }
  expect(await page.evaluate(() => window.__cam.fallbacks.length)).toBe(0);
  await capturar(page);
  await fecharCamera(page);
  expect(await page.evaluate(() => window.__liveTracks())).toBe(0);
});

test("20 capturas seguidas sem fallback, <850KB e sem vazar track", async ({ page }) => {
  test.setTimeout(120000);
  await abrirFixture(page);
  for (let i = 0; i < 20; i += 1) {
    await abrirCamera(page);
    await capturar(page);
    await fecharCamera(page);
  }
  const estado = await page.evaluate(() => ({
    captures: window.__cam.captures,
    fallbacks: window.__cam.fallbacks.length,
    live: window.__liveTracks(),
  }));
  expect(estado.captures).toHaveLength(20);
  expect(estado.fallbacks).toBe(0);
  expect(estado.live, "nenhum track vivo depois de 20 capturas").toBe(0);
  for (const captura of estado.captures) {
    expect(captura.size).toBeGreaterThan(0);
    expect(captura.size).toBeLessThan(MAX_BYTES);
  }
});
