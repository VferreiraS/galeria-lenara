// v60 — responder e reagir a comentários.
// Rodar isolado: npx playwright test -c playwright.quality.config.mjs quality-tests/comments.spec.mjs
//
// Como funciona: a fixture (comments-fixture.html) NÃO replica o app. Este
// spec lê app.js e injeta os trechos reais (thread, reações, resposta, linha
// do comentário, patch de ações e listeners). Só login, Firebase, IndexedDB
// e notificações são stubs. Se um marcador do app.js mudar de lugar, o spec
// falha de propósito (guarda anti-deriva).
// Não cobre: sync entre dois aparelhos, e-mail, regras do Firestore em
// produção, PWA instalada, VoiceOver/TalkBack e a animação real no iPhone.
// Dados: todos fictícios.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appSrc = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const cssSrc = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");

// Trechos do app.js injetados na fixture, na ordem em que aparecem no arquivo.
const TRECHOS = [
  ["/* v61 (P0): mime gravado", "/* ---------------- Datas / filtros ---------------- */"],
  ["const likesFor", "/* v60: reações a comentários."],
  ["/* v60: reações a comentários.", "const myLike"],
  ["const myLike", "async function toggleLike"],
  ["/* v60: comentário (topo) ou resposta", "/* Reação: uma por pessoa"],
  ["/* Reação: uma por pessoa", "function profilePhoto("],
  ["function keepCommentDraft(", "function patchCard("],
  ["function postActions(p, opts) {", "/* ---------------- Poesias 365"],
  ["/* v60: fileira de reações fecha ao tocar fora.", "/* v18/v57: versão nova do service worker"],
];

function trecho(de, ate) {
  const a = appSrc.indexOf(de);
  const b = a < 0 ? -1 : appSrc.indexOf(ate, a + de.length);
  if (a < 0 || b < 0) throw new Error("marcador do app.js mudou: '" + de + "' ... '" + ate + "'");
  return appSrc.slice(a, b);
}

async function abrir(page, largura = 390, altura = 844, tema = "") {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.setViewportSize({ width: largura, height: altura });
  await page.goto("/quality-tests/comments-fixture.html");
  await page.addScriptTag({ content: TRECHOS.map(([de, ate]) => trecho(de, ate)).join("\n") });
  await page.evaluate((t) => {
    if (t) document.documentElement.setAttribute("data-theme", t);
    renderNow();
  }, tema);
  return erros;
}

const topo = (page, id) => page.locator('ul.comment-list > li.comment[data-id="' + id + '"]');
const meta = (page, id) => page.locator('li.comment[data-id="' + id + '"] > .comment-meta');
const reagir = (page, id) => meta(page, id).locator(".react-btn");
const responder = (page, id) => meta(page, id).locator(".comment-reply-btn");
const campo = (page) => page.locator('[data-post="post1"] .comment-form input');

test("guarda: marcadores do app.js e classes do CSS existem", async () => {
  for (const [de, ate] of TRECHOS) expect(() => trecho(de, ate)).not.toThrow();
  for (const classe of [".comment-replies", ".comment-reply-chip", ".reaction-chip", ".reaction-picker", ".comment-mention", ".comment-act"]) {
    expect(cssSrc.includes(classe), classe).toBe(true);
  }
});

test("thread: respostas sob o topo em ordem, resposta de resposta achatada, órfã como topo", async ({ page }) => {
  await abrir(page);
  const ids = await topo(page, "c1").locator(":scope > ul.comment-replies > li").evaluateAll((els) => els.map((e) => e.dataset.id));
  expect(ids).toEqual(["c2", "c3", "c4"]);
  await expect(topo(page, "c5")).toHaveCount(1);
  await expect(topo(page, "legado")).toHaveCount(1);
  const xTopo = (await topo(page, "c1").locator(":scope > .comment-text").boundingBox()).x;
  const xResp = (await page.locator('li.comment[data-id="c2"] > .comment-text').boundingBox()).x;
  expect(xResp - xTopo).toBeGreaterThanOrEqual(20);
});

test("@Autor discreto: aparece na resposta, some na auto-resposta e no topo", async ({ page }) => {
  await abrir(page);
  await expect(page.locator('li.comment[data-id="c2"] .comment-mention')).toHaveText("@Vitor");
  await expect(topo(page, "c1").locator(":scope > .comment-text .comment-mention")).toHaveCount(0);
  await expect(topo(page, "c5").locator(":scope > .comment-text .comment-mention")).toHaveText("@Lenara");
});

test("chips: agrupados por emoji, quem reagiu em pt-BR, aria-pressed, deletada não conta", async ({ page }) => {
  await abrir(page);
  const c1 = meta(page, "c1").locator(".reaction-chip");
  await expect(c1).toHaveCount(1);
  await expect(c1).toHaveText("\u{1F33B} Você e Lenara");
  await expect(c1).toHaveAttribute("aria-pressed", "true");
  await expect(c1).toHaveAttribute("aria-label", "Você e Lenara reagiram com girassol. Tocar para remover a sua reação.");
  const c2 = meta(page, "c2").locator(".reaction-chip");
  await expect(c2).toHaveCount(2);
  await expect(meta(page, "c2").locator(".reaction-chip.mine")).toHaveText("\u2764\uFE0F Você");
  await expect(meta(page, "c2").locator(".reaction-chip").filter({ hasText: "\u{1F602}" })).toHaveAttribute("aria-pressed", "false");
  await expect(meta(page, "c5").locator(".reaction-chip")).toHaveCount(0);
});

test("reação: mesmo emoji remove, de novo volta no mesmo item; outro emoji troca (uma por pessoa)", async ({ page }) => {
  await abrir(page);
  await meta(page, "c2").locator(".reaction-chip.mine").click();
  await expect(meta(page, "c2").locator(".reaction-chip.mine")).toHaveCount(0);
  await reagir(page, "c2").click();
  await page.locator('.reaction-picker button[aria-label="Reagir com coração"]').click();
  await expect(meta(page, "c2").locator(".reaction-chip.mine")).toHaveText("\u2764\uFE0F Você");
  await reagir(page, "c2").click();
  await page.locator('.reaction-picker button[aria-label="Reagir com palmas"]').click();
  await expect(meta(page, "c2").locator(".reaction-chip.mine")).toHaveText("\u{1F44F} Você");
  await expect(meta(page, "c2").locator(".reaction-chip").filter({ hasText: "\u2764\uFE0F" })).toHaveCount(0);
});

test("fileira: aria-expanded, Esc fecha e devolve o foco, toque fora fecha", async ({ page }) => {
  await abrir(page);
  await reagir(page, "c3").click();
  await expect(reagir(page, "c3")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator('li.comment[data-id="c3"] .reaction-picker[role="group"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".reaction-picker")).toHaveCount(0);
  await expect(reagir(page, "c3")).toBeFocused();
  await reagir(page, "c3").click();
  await page.locator(".topbar h1").click();
  await expect(page.locator(".reaction-picker")).toHaveCount(0);
});

test("foco dentro da fileira sobrevive a um patch do feed", async ({ page }) => {
  await abrir(page);
  await reagir(page, "c2").click();
  await expect(page.locator('.reaction-picker button[aria-pressed="true"]')).toBeFocused();
  await page.evaluate(() => renderNow());
  await expect(page.locator('.reaction-picker button[aria-pressed="true"]')).toBeFocused();
  await expect(page.locator(".reaction-picker")).toHaveCount(1);
});

test("responder: chip, placeholder, foco, rascunho sobrevive a patch e Enter envia indentado", async ({ page }) => {
  await abrir(page);
  await responder(page, "c1").click();
  await expect(page.locator(".comment-reply-chip .comment-reply-who")).toHaveText("↩ Respondendo a Vitor");
  await expect(campo(page)).toHaveAttribute("placeholder", "Responder a Vitor…");
  await expect(campo(page)).toBeFocused();
  await campo(page).fill("minha resposta");
  await page.evaluate(() => renderNow());
  await expect(campo(page)).toHaveValue("minha resposta");
  await expect(page.locator(".comment-reply-chip")).toHaveCount(1);
  await expect(campo(page)).toBeFocused();
  await page.keyboard.press("Enter");
  const novas = topo(page, "c1").locator(":scope > ul.comment-replies > li");
  await expect(novas).toHaveCount(4);
  await expect(novas.last()).toHaveText(/minha resposta/);
  await expect(novas.last().locator(".comment-mention")).toHaveCount(0);
  await expect(page.locator(".comment-reply-chip")).toHaveCount(0);
  await expect(campo(page)).toHaveValue("");
});

test("responder a uma resposta grava a raiz e mostra o autor respondido", async ({ page }) => {
  await abrir(page);
  await responder(page, "c4").click();
  await expect(page.locator(".comment-reply-chip .comment-reply-who")).toHaveText("↩ Respondendo a Vitor");
  await campo(page).fill("teste achatado");
  await page.keyboard.press("Enter");
  await expect(topo(page, "c1").locator(":scope > ul.comment-replies > li")).toHaveCount(4);
});

test("Escape cancela a resposta e mantém o rascunho", async ({ page }) => {
  await abrir(page);
  await responder(page, "c2").click();
  await campo(page).fill("rascunho");
  await page.keyboard.press("Escape");
  await expect(page.locator(".comment-reply-chip")).toHaveCount(0);
  await expect(campo(page)).toHaveValue("rascunho");
  await expect(campo(page)).toHaveAttribute("placeholder", "Comentar como Vitor…");
});

test("comentários desligados: sem lista, sem form, sem Responder nem Reagir", async ({ page }) => {
  await abrir(page);
  const card = page.locator('[data-post="post2"]');
  await expect(card).toContainText("Comentários desativados 🌻");
  await expect(card.locator(".comment-form")).toHaveCount(0);
  await expect(card.locator(".comment-reply-btn, .react-btn, li.comment")).toHaveCount(0);
});

test("texto malicioso aparece como texto e não cria elementos", async ({ page }) => {
  await abrir(page);
  const texto = topo(page, "c6").locator(":scope > .comment-text");
  await expect(texto).toContainText("<img src=x onerror");
  await expect(texto).toContainText("<b>oi</b>");
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  await expect(page.locator(".comment-list img, .comment-list b")).toHaveCount(0);
});

test("axe sem violação crítica na fixture de comentários", async ({ page }) => {
  await abrir(page);
  const results = await new AxeBuilder({ page }).analyze();
  const criticas = results.violations.filter((v) => v.impact === "critical");
  expect(criticas, JSON.stringify(criticas.map((v) => v.id))).toEqual([]);
});

for (const tema of ["", "dark"]) {
  for (const [nome, w, h] of [["celular", 390, 844], ["desktop", 1280, 900]]) {
    test("sem overflow horizontal e recuo medido: " + nome + " " + (tema || "claro"), async ({ page }) => {
      await abrir(page, w, h, tema);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      const xTopo = (await topo(page, "c1").locator(":scope > .comment-text").boundingBox()).x;
      const xResp = (await page.locator('li.comment[data-id="c2"] > .comment-text').boundingBox()).x;
      expect(xResp - xTopo).toBeGreaterThanOrEqual(20);
    });
  }
}

test("alvos de toque: botões e chips com pelo menos 40px de altura", async ({ page }) => {
  await abrir(page);
  await reagir(page, "c3").click();
  const alturas = await page.locator(".comment-act, .reaction-chip, .reaction-picker button").evaluateAll(
    (els) => els.map((e) => e.getBoundingClientRect().height),
  );
  expect(alturas.length).toBeGreaterThan(0);
  for (const a of alturas) expect(a).toBeGreaterThanOrEqual(40);
});
