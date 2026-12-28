// v94 — tema Ano Novo (fogos animados + saudação + contagem).
// Contrato: localStorage["galeria-ano-novo"] on/off (ausente = ligado);
// canvas #anoNovoCanvas.ano-novo-canvas atrás do conteúdo (z-index 0,
// pointer-events none); interruptor #prefAnoNovo "Ano Novo 🎆" em
// #cfgAppearance com aria-pressed; .ano-novo-saudacao
// "Feliz Ano Novo, Lenara 🌻" + .ano-novo-contagem;
// window.GaleriaAnoNovo {ligado, definir, estado};
// prefers-reduced-motion sem animação.
// NOTA DE BUMP: o staging mantém v93 (?v=93 / cache v93) de propósito —
// o bump para v94 só acontece ao publicar. Este spec NÃO exige v94;
// ele aceita qualquer ?v=NN no precache/referências do ano-novo.
// Correção do Vitor 26/12 14:24: "Não quero nada com gráficos
// estáticos" — há prova de movimento: dois quadros do canvas em tempos
// diferentes TÊM que diferir (pixels mudam) com o tema ligado e sem
// reduced-motion; com reduced-motion, os quadros têm que ser iguais.
// Ordem do Vitor 26/12 14:25: "cada aba animada" — um teste por aba
// (login, inicial, busca, perfil, chat, configurações, notificações,
// publicar) conferindo estado().tela e quadros diferindo NAQUELA aba,
// navegando por cliques reais na fixture sintética (onAuth .invalid +
// botões da navegação/painéis; sem login real, sem dado do casal).
// Som do Ano Novo (Frente 2/3): interruptor #prefSomAnoNovo
// "Som do Ano Novo 🔊" em #cfgAppearance, aria-pressed, Ligado/
// Desligado, ligado por padrão; localStorage["galeria-ano-novo-som"]
// on/off; AudioContext só após 1º toque/clique/tecla; API
// GaleriaAnoNovo.somLigado()/definirSom(on) e estado().som
// {ligado, contexto: nenhum|running|suspended|closed, pausado,
// interacao}; pausa com aba oculta/modal; reduced-motion nasce com
// som desligado, salvo "on" explícito salvo.
// Fixtures sintéticas (.invalid), sem login real, sem dado do casal.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const EMAIL_OK = "autorizado@fixture.invalid";
const CHAVE = "galeria-ano-novo";
const CHAVE_SOM = "galeria-ano-novo-som";

async function abrir(page, { escuro = false, pref = null, prefSom = null, reducedMotion = false } = {}) {
  const erros = [];
  const pedidos = [];
  page.on("pageerror", (e) => erros.push(e.message));
  page.on("request", (r) => pedidos.push(r.url()));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    return route.abort();
  });
  if (reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
  if (escuro) await page.addInitScript(() => localStorage.setItem("galeria-prefs", JSON.stringify({ dark: true })));
  if (pref !== null) await page.addInitScript((v) => localStorage.setItem("galeria-ano-novo", v), pref);
  if (prefSom !== null) await page.addInitScript((v) => localStorage.setItem("galeria-ano-novo-som", v), prefSom);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await expect(page.locator("#authGate")).toBeVisible();
  await expect.poll(() => page.evaluate(() => typeof window.onAuth)).toBe("function");
  return { erros, pedidos };
}

async function destrancar(page) {
  await page.evaluate((e) => window.onAuth(e, true), EMAIL_OK);
  await expect(page.locator("#gateEnterBtn")).toBeVisible();
  await page.locator("#gateEnterBtn").click();
  await expect(page.locator("body")).not.toHaveClass(/locked/);
  await expect(page.locator("#authGate")).toBeHidden();
  await page.waitForTimeout(400);
}

// ligado pode ser boolean ou função no contrato; estado() idem objeto.
const ligadoApi = (page) => page.evaluate(() => {
  const api = window.GaleriaAnoNovo;
  if (!api) return null;
  if (typeof api.ligado === "function") return !!api.ligado();
  if (typeof api.ligado === "boolean") return api.ligado;
  const e = typeof api.estado === "function" ? api.estado() : null;
  return e && typeof e.ligado === "boolean" ? e.ligado : null;
});
const estadoApi = (page) => page.evaluate(() =>
  window.GaleriaAnoNovo && typeof window.GaleriaAnoNovo.estado === "function"
    ? window.GaleriaAnoNovo.estado() : null);
const prefSalva = (page) => page.evaluate((k) => localStorage.getItem(k), CHAVE);
const prefSomSalva = (page) => page.evaluate((k) => localStorage.getItem(k), CHAVE_SOM);
const somLigadoApi = (page) => page.evaluate(() =>
  window.GaleriaAnoNovo && typeof window.GaleriaAnoNovo.somLigado === "function"
    ? !!window.GaleriaAnoNovo.somLigado() : null);
const estadoSom = async (page) => (await estadoApi(page))?.som ?? null;

// Visível de verdade (existe, display/visibility ok, caixa > 0).
const visiveis = (page, sel) => page.evaluate((s) =>
  [...document.querySelectorAll(s)].filter((e) => {
    const cs = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    return cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0;
  }).length, sel);

async function expectTemaLigado(page, { entrar = true } = {}) {
  // v97: saudação recolhida no gate; aparece dentro do app.
  if (entrar && await page.evaluate(() => document.body.classList.contains("locked")))
    await destrancar(page);
  await expect.poll(() => visiveis(page, "#anoNovoCanvas.ano-novo-canvas")).toBe(1);
  if (!entrar) { expect(await ligadoApi(page)).toBe(true); return; }
  // v97: saudação some sobre o showcase; rola p/ fora dele.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(400);
  await expect.poll(() => visiveis(page, ".ano-novo-saudacao")).toBeGreaterThanOrEqual(1);
  await expect(page.locator(".ano-novo-saudacao").first())
    .toContainText("Feliz Ano Novo, Lenara 🌻");
  await expect.poll(() => visiveis(page, ".ano-novo-contagem")).toBeGreaterThanOrEqual(1);
  expect(await ligadoApi(page)).toBe(true);
}

async function expectTemaDesligado(page) {
  await expect.poll(() => visiveis(page, "#anoNovoCanvas")).toBe(0);
  await expect.poll(() => visiveis(page, ".ano-novo-saudacao")).toBe(0);
  await expect.poll(() => visiveis(page, ".ano-novo-contagem")).toBe(0);
  expect(await ligadoApi(page)).toBe(false);
}

// Quadro atual do canvas como dataURL (canvas 2D same-origin).
const quadro = (page) => page.evaluate(() => {
  const c = document.getElementById("anoNovoCanvas");
  return c ? c.toDataURL() : null;
});

// Prova de animação NA aba: estado().tela é a esperada, motor rodando
// (sem reduced-motion, sem pausa), canvas visível no pai certo
// (dentro do painel opaco em chat/config/notificações; no body nas
// demais) e dois quadros em tempos distintos diferem (pixels mudam).
async function expectAbaAnimada(page, telaEsperada, paiEsperado) {
  await expect.poll(async () => (await estadoApi(page))?.tela,
    { message: `estado().tela deveria ser "${telaEsperada}"` }).toBe(telaEsperada);
  const estado = await estadoApi(page);
  expect(estado.ligado, `${telaEsperada}: tema ligado`).toBe(true);
  expect(estado.reduzido, `${telaEsperada}: sem reduced-motion`).toBe(false);
  expect(estado.rodando, `${telaEsperada}: motor rodando`).toBe(true);
  expect(estado.pausado, `${telaEsperada}: sem pausa de modal`).toBe(false);
  expect(estado.canvasPresente, `${telaEsperada}: canvas no DOM`).toBe(true);
  await expect.poll(() => visiveis(page, "#anoNovoCanvas.ano-novo-canvas"),
    { message: `${telaEsperada}: um canvas visível` }).toBe(1);
  const pai = await page.evaluate(() => {
    const c = document.getElementById("anoNovoCanvas");
    if (!c || !c.parentElement) return null;
    return {
      id: c.parentElement.id || c.parentElement.tagName.toLowerCase(),
      primeiroFilho: c.parentElement.firstElementChild === c,
      toque: getComputedStyle(c).pointerEvents,
    };
  });
  expect(pai?.id, `${telaEsperada}: pai do canvas`).toBe(paiEsperado);
  if (paiEsperado !== "body")
    expect(pai.primeiroFilho, `${telaEsperada}: canvas atrás (1º filho do painel)`).toBe(true);
  expect(pai.toque, `${telaEsperada}: canvas não bloqueia toque`).toBe("none");

  await page.waitForTimeout(450); // quadro da aba já pintado após navegar
  let ultimo = await quadro(page);
  expect(ultimo, `${telaEsperada}: canvas pintado (dataURL)`).toBeTruthy();
  expect(ultimo.length, `${telaEsperada}: quadro não é branco`).toBeGreaterThan(1000);
  let mudou = false;
  for (let i = 0; i < 8 && !mudou; i++) {
    await page.waitForTimeout(400);
    // a aba continua a mesma enquanto os quadros são comparados
    expect((await estadoApi(page))?.tela, `${telaEsperada}: tela estável`).toBe(telaEsperada);
    const atual = await quadro(page);
    if (atual && atual !== ultimo) mudou = true;
    ultimo = atual;
  }
  expect(mudou, `${telaEsperada}: pixels mudam entre quadros (aba animada)`).toBe(true);
}

test("arquivos ano-novo.js/css existem, referenciados e no precache do sw.js", () => {
  for (const f of ["ano-novo.js", "ano-novo.css"]) {
    expect(fs.existsSync(path.join(ROOT, f)), f).toBe(true);
    expect(ler(f).length, f).toBeGreaterThan(200);
  }
  // precache aceita ?v=93 (staging) ou ?v=99 (publicado) — sem exigir bump
  expect(ler("sw.js")).toMatch(/"\.\/ano-novo\.css(\?v=\d+)?"/);
  expect(ler("sw.js")).toMatch(/"\.\/ano-novo\.js(\?v=\d+)?"/);
  expect(ler("app/index.html")).toMatch(/\.\.\/ano-novo\.css(\?v=\d+)?/);
  expect(ler("app/index.html")).toMatch(/\.\.\/ano-novo\.js(\?v=\d+)?/);
  const js = ler("ano-novo.js");
  expect(js).toContain(CHAVE);
  expect(js).toContain("GaleriaAnoNovo");
  expect(js).not.toMatch(/https?:\/\//); // sem CDN/rede externa
  expect(js + ler("ano-novo.css")).toContain("prefers-reduced-motion");
  expect(ler("ano-novo.css")).toContain(".ano-novo-canvas");
});

test("ligado por padrão (sem preferência): canvas+saudação atrás do conteúdo", async ({ page }) => {
  const { erros, pedidos } = await abrir(page);
  expect(await prefSalva(page)).toBeNull(); // ausente = ligado
  await expectTemaLigado(page);
  const camada = await page.locator("#anoNovoCanvas").evaluate((e) => {
    const cs = getComputedStyle(e);
    const main = document.getElementById("main");
    return {
      z: cs.zIndex,
      toque: cs.pointerEvents,
      posicao: cs.position,
      mainZ: main ? getComputedStyle(main).zIndex : null,
      ariaOculto: e.getAttribute("aria-hidden"),
    };
  });
  expect(camada.z).toBe("0");
  expect(camada.toque).toBe("none");
  expect(camada.posicao).toBe("fixed");
  if (camada.mainZ !== null && camada.mainZ !== "auto")
    expect(Number(camada.z)).toBeLessThan(Number(camada.mainZ));
  expect(camada.ariaOculto).toBe("true"); // decorativo p/ leitor de tela
  // não bloqueia o login e os arquivos do tema foram pedidos localmente
  await expect(page.locator("#authGate")).toBeHidden(); // saudação só dentro do app (v97)
  expect(pedidos.some((u) => /ano-novo\.js/.test(u))).toBe(true);
  expect(pedidos.some((u) => /ano-novo\.css/.test(u))).toBe(true);
  expect(erros).toEqual([]);
});

test("movimento de verdade: dois quadros do canvas diferem (nada estático)", async ({ page }) => {
  const { erros } = await abrir(page);
  await expectTemaLigado(page);
  await page.waitForTimeout(600); // fogos já subindo
  let mudou = false;
  let ultimo = await quadro(page);
  expect(ultimo, "canvas pintado (dataURL)").toBeTruthy();
  expect(ultimo.length).toBeGreaterThan(1000); // não é quadro em branco
  for (let i = 0; i < 6 && !mudou; i++) {
    await page.waitForTimeout(500);
    const atual = await quadro(page);
    if (atual && atual !== ultimo) mudou = true;
    ultimo = atual;
  }
  expect(mudou, "pixels do canvas mudam entre quadros (animação rodando)").toBe(true);
  const estado = await estadoApi(page);
  if (estado && typeof estado.animando === "boolean") expect(estado.animando).toBe(true);
  if (estado && typeof estado.reduzido === "boolean") expect(estado.reduzido).toBe(false);
  expect(erros).toEqual([]);
});

// Cada aba animada (ordem 14:25): navegação por cliques reais nos
// botões da fixture sintética destrancada (v90/v92: onAuth .invalid +
// #gateEnterBtn); nenhum login real nem dado do casal. Um teste por
// aba para a falha nomear exatamente qual aba parou de animar.
const ABAS_ANIMADAS = [
  { nome: "login/gate", tela: "login", pai: "body", navegar: async () => {} },
  { nome: "inicial/feed", tela: "inicial", pai: "body", navegar: destrancar },
  {
    nome: "busca", tela: "busca", pai: "body",
    navegar: async (page) => { await destrancar(page); await page.locator("#tabSearch").click(); },
  },
  {
    nome: "perfil", tela: "perfil", pai: "body",
    navegar: async (page) => { await destrancar(page); await page.locator("#tabProfile").click(); },
  },
  {
    nome: "chat", tela: "chat", pai: "chatPanel",
    navegar: async (page) => { await destrancar(page); await page.locator("#tabChat").click(); },
  },
  {
    nome: "configurações", tela: "configuracoes", pai: "cfgPanel",
    navegar: async (page) => {
      await destrancar(page);
      await page.locator("#tabProfile").click();
      await page.locator("#settingsBtn").click();
    },
  },
  {
    nome: "notificações", tela: "notificacoes", pai: "notifPanel",
    navegar: async (page) => { await destrancar(page); await page.locator("#notifBtn").click(); },
  },
  {
    nome: "publicar", tela: "publicar", pai: "body",
    navegar: async (page) => { await destrancar(page); await page.locator("#publishFab").click(); },
  },
];

for (const aba of ABAS_ANIMADAS) {
  test(`aba animada: ${aba.nome} (estado().tela=${aba.tela}, quadros diferem)`, async ({ page }) => {
    const { erros } = await abrir(page); // sem reduced-motion
    await aba.navegar(page);
    await expectAbaAnimada(page, aba.tela, aba.pai);
    expect(erros).toEqual([]);
  });
}

test("interruptor #prefAnoNovo desliga (remove), persiste e religa", async ({ page }) => {
  const { erros } = await abrir(page);
  await destrancar(page);
  await expectTemaLigado(page);
  const btn = page.locator("#cfgAppearance #prefAnoNovo");
  await expect(btn).toHaveCount(1);
  await expect(btn).toContainText("Ano Novo 🎆");
  await expect(btn).toHaveAttribute("aria-pressed", "true");

  await page.evaluate(() => document.getElementById("prefAnoNovo").click());
  await expectTemaDesligado(page);
  await expect(btn).toHaveAttribute("aria-pressed", "false");
  expect(await prefSalva(page)).toBe("off");

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await expectTemaDesligado(page); // preferência lembrada no aparelho
  await expect(page.locator("#cfgAppearance #prefAnoNovo"))
    .toHaveAttribute("aria-pressed", "false");

  await page.evaluate(() => document.getElementById("prefAnoNovo").click());
  await expectTemaLigado(page);
  await expect(page.locator("#cfgAppearance #prefAnoNovo"))
    .toHaveAttribute("aria-pressed", "true");
  expect(await prefSalva(page)).toBe("on");
  expect(erros).toEqual([]);
});

test("preferência off semeada nasce desligado (sem canvas nem saudação)", async ({ page }) => {
  const { erros } = await abrir(page, { pref: "off" });
  await expectTemaDesligado(page);
  await destrancar(page);
  await expectTemaDesligado(page);
  await expect(page.locator("#cfgAppearance #prefAnoNovo"))
    .toHaveAttribute("aria-pressed", "false");
  // o resto do app segue de pé (ausência não é tela quebrada)
  await expect(page.locator("#cfgAppearance #prefDark")).toHaveCount(0); // v97 AMOLED único
  expect(erros).toEqual([]);
});

test("preferência on semeada nasce ligado, claro e escuro", async ({ page }) => {
  for (const escuro of [false, true]) {
    const { erros } = await abrir(page, { pref: "on", escuro });
    await expectTemaLigado(page);
    expect(erros).toEqual([]);
    await page.evaluate(() => localStorage.clear());
  }
});

test("reduced-motion: sem animação (quadros iguais), saudação legível", async ({ page }) => {
  const { erros } = await abrir(page, { reducedMotion: true });
  await destrancar(page); // v97 saudação só dentro do app
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(400);
  // tema pode nascer ligado com quadro estático ou sem canvas animado;
  // o que não pode é mover. Saudação/contagem continuam legíveis.
  await expect.poll(() => visiveis(page, ".ano-novo-saudacao")).toBeGreaterThanOrEqual(1);
  const estado = await estadoApi(page);
  if (estado && typeof estado.reduzido === "boolean") expect(estado.reduzido).toBe(true);
  if (estado && typeof estado.animando === "boolean") expect(estado.animando).toBe(false);
  if ((await visiveis(page, "#anoNovoCanvas")) > 0) {
    await page.waitForTimeout(500);
    const q1 = await quadro(page);
    await page.waitForTimeout(900);
    const q2 = await quadro(page);
    expect(q2, "canvas parado com reduced-motion").toBe(q1);
  }
  expect(erros).toEqual([]);
});

test("API GaleriaAnoNovo.definir liga/desliga e grava a preferência", async ({ page }) => {
  const { erros } = await abrir(page);
  await expectTemaLigado(page);
  const temApi = await page.evaluate(() =>
    !!window.GaleriaAnoNovo && typeof window.GaleriaAnoNovo.definir === "function"
    && typeof window.GaleriaAnoNovo.estado === "function");
  expect(temApi).toBe(true);
  await page.evaluate(() => window.GaleriaAnoNovo.definir(false));
  await expectTemaDesligado(page);
  expect(await prefSalva(page)).toBe("off");
  await page.evaluate(() => window.GaleriaAnoNovo.definir(true));
  await expectTemaLigado(page);
  expect(await prefSalva(page)).toBe("on");
  expect(erros).toEqual([]);
});

for (const escuro of [false, true]) {
  test(`axe gate com Ano Novo ${escuro ? "escuro AMOLED" : "claro"} sem crítico/sério`, async ({ page }) => {
    await abrir(page, { escuro });
    await expectTemaLigado(page, { entrar: false });
    const res = await new AxeBuilder({ page }).include("#authGate").analyze();
    const graves = res.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(graves, JSON.stringify(graves.map((v) => [v.id, v.nodes.map((n) => n.target)]))).toEqual([]);
  });
}

// ---- Som do Ano Novo (contrato Frente 2) ----

test("som: sem AudioContext antes da 1ª interação; clique cria o contexto", async ({ page }) => {
  const { erros } = await abrir(page); // abrir não clica/tecla: sem interação
  await expectTemaLigado(page, { entrar: false });
  const temApi = await page.evaluate(() =>
    !!window.GaleriaAnoNovo
    && typeof window.GaleriaAnoNovo.somLigado === "function"
    && typeof window.GaleriaAnoNovo.definirSom === "function");
  expect(temApi, "API somLigado()/definirSom() existe").toBe(true);
  expect(await somLigadoApi(page), "som ligado por padrão").toBe(true);
  expect(await prefSomSalva(page)).toBeNull(); // ausente = ligado, sem gravar

  const antes = await estadoSom(page);
  expect(antes, "estado().som existe").toBeTruthy();
  expect(antes.ligado).toBe(true);
  expect(antes.contexto, "nenhum AudioContext antes de interagir").toBe("nenhum");
  expect(antes.interacao, "sem interação ainda").toBe(false);
  // pausado antes da interação pode ser true (nada tocando sem
  // contexto); o contrato só fixa pausado p/ aba oculta/modal.
  expect(typeof antes.pausado).toBe("boolean");

  // 1º clique na página (canto do gate, longe de botões) destrava o som.
  await page.mouse.click(20, 20);
  await expect.poll(async () => (await estadoSom(page))?.interacao,
    { message: "interação registrada após o clique" }).toBe(true);
  // Headless/autoplay policy pode segurar o resume(): aceita running
  // OU suspended — o que não pode é continuar "nenhum" (não criou)
  // nem "closed" (criou e fechou). Criar só após o gesto é a prova.
  await expect.poll(async () => (await estadoSom(page))?.contexto,
    { message: "AudioContext criado após o clique (running|suspended)" })
    .toMatch(/^(running|suspended)$/);
  expect((await estadoSom(page)).ligado).toBe(true);
  expect(erros).toEqual([]);
});

test("som: interruptor #prefSomAnoNovo desliga, persiste após reload e religa", async ({ page }) => {
  const { erros } = await abrir(page);
  // Caminho real: perfil → configurações → expandir "Tema da galeria".
  const abrirTema = async () => {
    await page.locator("#tabProfile").click();
    await page.locator("#settingsBtn").click();
    await page.locator('[data-cfg="appearance"]').click();
  };
  await destrancar(page);
  await abrirTema();
  const btn = page.locator("#cfgAppearance #prefSomAnoNovo");
  await expect(btn).toHaveCount(1);
  await expect(btn).toBeVisible();
  await expect(btn).toContainText("Som do Ano Novo 🔊");
  await expect(btn).toContainText("Ligado");
  await expect(btn).toHaveAttribute("aria-pressed", "true");
  expect(await somLigadoApi(page)).toBe(true);

  await btn.click();
  await expect.poll(() => somLigadoApi(page),
    { message: "somLigado() false após desligar" }).toBe(false);
  expect((await estadoSom(page))?.ligado).toBe(false);
  await expect(btn).toHaveAttribute("aria-pressed", "false");
  await expect(btn).toContainText("Desligado");
  expect(await prefSomSalva(page)).toBe("off");

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await expect.poll(() => somLigadoApi(page),
    { message: "preferência off lembrada após reload" }).toBe(false);
  expect(await prefSomSalva(page)).toBe("off");
  await expect(page.locator("#cfgAppearance #prefSomAnoNovo"))
    .toHaveAttribute("aria-pressed", "false");

  await destrancar(page);
  await abrirTema();
  const btn2 = page.locator("#cfgAppearance #prefSomAnoNovo");
  await expect(btn2).toBeVisible();
  await btn2.click();
  await expect.poll(() => somLigadoApi(page),
    { message: "somLigado() true após religar" }).toBe(true);
  await expect(btn2).toHaveAttribute("aria-pressed", "true");
  await expect(btn2).toContainText("Ligado");
  expect(await prefSomSalva(page)).toBe("on");

  // API definirSom(on) anda junto com interruptor e preferência.
  await page.evaluate(() => window.GaleriaAnoNovo.definirSom(false));
  await expect.poll(() => somLigadoApi(page)).toBe(false);
  await expect(btn2).toHaveAttribute("aria-pressed", "false");
  expect(await prefSomSalva(page)).toBe("off");
  await page.evaluate(() => window.GaleriaAnoNovo.definirSom(true));
  await expect.poll(() => somLigadoApi(page)).toBe(true);
  await expect(btn2).toHaveAttribute("aria-pressed", "true");
  expect(await prefSomSalva(page)).toBe("on");
  expect(erros).toEqual([]);
});

test("som: aba oculta pausa (contexto suspended), voltar visível retoma", async ({ page }) => {
  const { erros } = await abrir(page);
  await page.mouse.click(20, 20); // cria o AudioContext p/ poder suspender
  await expect.poll(async () => (await estadoSom(page))?.contexto,
    { message: "contexto criado após interação" }).toMatch(/^(running|suspended)$/);
  await expect.poll(async () => (await estadoSom(page))?.pausado,
    { message: "sem pausa com a aba visível" }).toBe(false);

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(async () => (await estadoSom(page))?.pausado,
    { message: "pausado com a aba oculta" }).toBe(true);
  // Contexto existia (criado no clique): tem que suspender, não seguir tocando.
  await expect.poll(async () => (await estadoSom(page))?.contexto,
    { message: "contexto suspended com a aba oculta" }).toBe("suspended");

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(async () => (await estadoSom(page))?.pausado,
    { message: "retoma ao voltar visível" }).toBe(false);
  // Resume pode ser segurado pela autoplay policy do headless:
  // running|suspended vale, "nenhum"/"closed" não.
  await expect.poll(async () => (await estadoSom(page))?.contexto,
    { message: "contexto vivo ao voltar visível" }).toMatch(/^(running|suspended)$/);
  expect(erros).toEqual([]);
});

test("som: reduced-motion sem preferência salva nasce desligado", async ({ page }) => {
  const { erros } = await abrir(page, { reducedMotion: true });
  await expect.poll(() => somLigadoApi(page),
    { message: "reduced-motion: som desligado por padrão" }).toBe(false);
  const som = await estadoSom(page);
  expect(som, "estado().som existe").toBeTruthy();
  expect(som.ligado).toBe(false);
  expect(som.contexto, "sem AudioContext sem interação").toBe("nenhum");
  expect(som.interacao).toBe(false);
  expect(await prefSomSalva(page)).toBeNull(); // padrão não grava preferência
  await expect(page.locator("#cfgAppearance #prefSomAnoNovo"))
    .toHaveAttribute("aria-pressed", "false");
  expect(erros).toEqual([]);
});

test("som: reduced-motion com \"on\" explícito salvo nasce ligado", async ({ page }) => {
  const { erros } = await abrir(page, { reducedMotion: true, prefSom: "on" });
  await expect.poll(() => somLigadoApi(page),
    { message: "\"on\" explícito vence o reduced-motion" }).toBe(true);
  expect((await estadoSom(page))?.ligado).toBe(true);
  expect(await prefSomSalva(page)).toBe("on");
  await expect(page.locator("#cfgAppearance #prefSomAnoNovo"))
    .toHaveAttribute("aria-pressed", "true");
  expect(erros).toEqual([]);
});
