// v76 — correções da missão 23/12/2026 (20 agentes + navegação real).
// Guardas de fonte + comportamento dos trechos reais injetados.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appSrc = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const syncSrc = fs.readFileSync(path.join(ROOT, "firebase-sync.js"), "utf8");
const html = fs.readFileSync(path.join(ROOT, "app", "index.html"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
const rules = fs.readFileSync(path.join(ROOT, "firestore.rules"), "utf8");

test("dois toques sobrevivem a re-render (registro fora do DOM)", async ({ page }) => {
  await page.goto("/quality-tests/v75-dois-toques-fixture.html");
  const trecho = appSrc.slice(appSrc.indexOf("const tapRegistry"),
    appSrc.indexOf("function videoBox"));
  await page.addScriptTag({ content: trecho });
  const r = await page.evaluate(async () => {
    let single = 0, dbl = 0;
    const mk = () => { const b = document.createElement("button"); document.body.appendChild(b);
      bindDoubleTap(b, "foto1", () => single++, () => dbl++); return b; };
    let b = mk(); b.dispatchEvent(new MouseEvent("click", {detail:1,bubbles:true}));
    b.remove(); b = mk(); b.dispatchEvent(new MouseEvent("click", {detail:1,bubbles:true}));
    await new Promise((res) => setTimeout(res, 600));
    return { single, dbl };
  });
  expect(r).toEqual({ single: 0, dbl: 1 });
});

test("poesia futura fora de feed/busca/perfil e mojibake corrigido", async ({ page }) => {
  await page.goto("/quality-tests/v75-dois-toques-fixture.html");
  const trecho = appSrc.slice(appSrc.indexOf("function todayLocal"),
    appSrc.indexOf("let snackTimer"));
  await page.addScriptTag({ content: trecho });
  const r = await page.evaluate(() => ({
    futura: poesiaFutura({ id: "poesia-2999-01-01" }),
    hoje: poesiaFutura({ id: "poesia-2000-01-01" }),
    bio: fixMojibake("girassÃ³is"),
  }));
  expect(r.futura).toBe(true);
  expect(r.hoje).toBe(false);
  expect(r.bio).toContain("girassóis");
  expect(appSrc).toContain("!poesiaFutura(i)");
});

test("curtida determinística, comentários do carrossel e salvos pessoais", () => {
  expect(appSrc).toContain('"like-" + post.id + "-" + profile.role');
  expect(appSrc).toContain("function commentTargetIds");
  expect(appSrc).toContain("function isFav");
  expect(appSrc).toContain("favBy");
  expect(syncSrc).toContain('"favBy"');
  expect(rules).toContain("'favBy'");
});

test("publicar código 11: IndexedDB reabre e tenta de novo", () => {
  expect(appSrc).toContain("function idbRetry");
  expect(appSrc).toContain("onversionchange");
});

test("versão nova recarrega: swUserBusy olha body.locked", () => {
  expect(appSrc).toContain('document.body.classList.contains("locked")');
});

test("tela: apresentação 1x/dia, story sem story, busca vazia, chat vazio", () => {
  expect(appSrc).toContain("galeria-showcase-dia");
  expect(appSrc).toContain("no-story");
  expect(appSrc).toContain("Nada encontrado para essa busca");
  expect(html).toContain('id="searchClear"');
  expect(html).toContain('id="chatSendBtn"');
  expect(html).toContain('id="lbCounter"');
  expect(html).toContain('id="storyLike"');
  expect(html).toContain('data-cfg="logoutErase"');
  expect(html).toContain('id="prefBackupEmail"');
  expect(html).toContain('role="dialog"');
  expect(css).toContain("comments-more");
});

test("sync/auth: perfil fora da janela, tombstone vence, relogin reabre", () => {
  expect(syncSrc).toContain('"profile-Vitor", "profile-Lenara"');
  expect(syncSrc).toContain("notifyAuth(u.email, true)");
  expect(appSrc).toContain("remote.deleted && !local.deleted");
});

test("story expirado vira tombstone, GPS só ao confirmar, MIME sinônimo", () => {
  expect(appSrc).toContain("comSync && (!i.deleted || i.pendingSync)");
  expect(appSrc).toContain("GPS só vira lugar ao confirmar");
  expect(appSrc).toContain('"audio/mp3": "audio/mpeg"');
  expect(syncSrc).toContain('"audio/mp3": "audio/mpeg"');
});

test("sw: precache essencial incompleto não ativa", () => {
  expect(sw).toContain("precache essencial incompleto");
  expect(sw).toContain("CORE.includes(u)");
});
