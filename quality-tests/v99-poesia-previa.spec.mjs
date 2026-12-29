// 29/12/2026: prévia da poesia do dia. Às 00:13 de Cuiaba a poesia
// de hoje já é a do cartão (e-mail 06:20); se o item não chegou pelo
// listener, o app busca o documento de hoje direto. Sintético.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

test("listener de poesias não falha em silêncio", () => {
  const sync = ler("firebase-sync.js");
  expect(sync).toContain("A poesia do dia não sincronizou");
  expect(sync).not.toContain("deliverBatch(snap, aGen, aUid);\n      }, function () {}));");
});

test("prévia 00:13 e virada 06:20 em Cuiaba, busca só o documento de hoje", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-29T00:13:00-04:00") });
  await page.goto("about:blank");
  await page.evaluate(() => {
    window.__buscas = [];
    window.authorized = true; window.gateEntered = true;
    window.items = []; window.view = "home";
    window.profile = { role: "Vitor" };
    window.$ = () => null;
    window.render = () => {};
    window.applyRemoteCore = async (d) => { window.items.push(d); return true; };
    window.firebase = {
      auth: () => ({ currentUser: { email: "sintetico@exemplo.invalid" } }),
      firestore: () => ({ collection: () => ({ doc: (id) => ({
        get: async () => { window.__buscas.push(id); return { exists: true,
          data: () => ({ id, type: "text", author: "Vitor", text: "sintetica" }) }; },
      }) }) }),
    };
  });
  const js = ler("app.js");
  const a = js.indexOf("function dataCuiaba()");
  const b = js.indexOf("let poesiaRenderKey", a);
  await page.addScriptTag({ content: js.slice(a, b) });
  const madrugada = await page.evaluate(async () => {
    const r = { hoje: dataCuiaba(), minutos: horaCuiabaMin(),
      previa: profile.role === "Vitor" && horaCuiabaMin() < 380 };
    poesiaBuscarHoje(dataCuiaba());
    await new Promise((res) => setTimeout(res, 20));
    return r;
  });
  await page.clock.setFixedTime(new Date("2026-12-29T06:20:00-04:00"));
  const envio = await page.evaluate(async () => {
    const r = { hoje: dataCuiaba(), minutos: horaCuiabaMin(),
      previa: profile.role === "Vitor" && horaCuiabaMin() < 380 };
    poesiaBuscaHojeEm = 0;
    poesiaBuscarHoje(dataCuiaba());
    await new Promise((res) => setTimeout(res, 20));
    return { ...r, buscas: window.__buscas, itens: window.items.map((i) => i.id) };
  });
  expect(madrugada).toEqual({ hoje: "2026-12-29", minutos: 13, previa: true });
  expect(envio.hoje).toBe("2026-12-29");
  expect(envio.minutos).toBe(380);
  expect(envio.previa).toBe(false);
  expect(envio.buscas).toEqual(["poesia-2026-12-29", "poesia-2026-12-29"]);
  expect(envio.itens).toEqual(["poesia-2026-12-29", "poesia-2026-12-29"]);
});
