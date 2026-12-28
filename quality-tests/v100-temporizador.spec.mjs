// v100 — temporizador (28/12/2026, print do Vitor: comentário
// "há 1h" errado). Erros corrigidos:
// 1) timeAgo arredondava (Math.round em cascata): 31 min já virava
//    "há 1h" e 1h30 virava "há 2h". Agora é tempo completado (floor).
// 2) story tinha fórmula própria: recém-postado mostrava "há 0 min".
// 3) rótulo congelava com o app aberto: tick de 30s re-renderiza e a
//    assinatura do comentário inclui o rótulo.
// 4) ts não-numérico virava "há NaNd"; agora cai na data/"agora".
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

function trecho(inicio, fim) {
  const js = ler("app.js");
  const a = js.indexOf(inicio);
  const b = js.indexOf(fim, a);
  expect(a, inicio).toBeGreaterThanOrEqual(0);
  expect(b, fim).toBeGreaterThan(a);
  return js.slice(a, b);
}

test("sem bump: versão continua v99 (ordem do Vitor 28/12)", () => {
  for (const f of ["index.html", "app/index.html", "sw.js", "manifest.webmanifest", "firebase-sync.js", "app.js"])
    expect(ler(f), f).not.toContain("?v=100");
  expect(ler("sw.js")).toContain('const CACHE = "galeria-lenara-v99"');
  expect(ler("app/index.html").split("versão v99").length - 1).toBe(2);
  expect(ler("app/index.html")).not.toMatch(/versão v(?!99)\d+/);
});

test("timeAgo: tempo completado, sem arredondar pra cima", async ({ page }) => {
  await page.goto("about:blank");
  await page.addScriptTag({ content: trecho("const MONTHS", "const isStory") });
  await page.addScriptTag({ content: trecho("function timeAgo", "/* v76: curtida") });
  const casos = await page.evaluate(() => {
    const agora = Date.now();
    const ha = (seg) => timeAgo(agora - seg * 1000, "");
    return {
      s0: ha(0), s20: ha(20), s59: ha(59), s60: ha(60), s119: ha(119),
      m30: ha(30 * 60), m31: ha(31 * 60), m59: ha(59 * 60 + 59),
      h1: ha(3600), h1m29: ha(89 * 60), h1m30: ha(90 * 60),
      h2: ha(2 * 3600), h23: ha(23 * 3600 + 59 * 60),
      futuro: timeAgo(agora + 5 * 60 * 1000, ""),
      futuro1h: timeAgo(agora + 3600 * 1000, ""),
      nan: timeAgo("lixo", ""),
      nulo: timeAgo(null, ""),
      semTsComData: timeAgo(0, "2020-01-02"),
      velhoSemData: ha(3 * 24 * 3600),
      velhoComData: timeAgo(agora - 3 * 24 * 3600 * 1000, "2026-12-25"),
    };
  });
  expect(casos.s0).toBe("agora");
  expect(casos.s20).toBe("agora");
  expect(casos.s59).toBe("agora");
  expect(casos.s60).toBe("há 1 min");
  expect(casos.s119).toBe("há 1 min");
  expect(casos.m30).toBe("há 30 min");
  expect(casos.m31).toBe("há 31 min"); // antes: "há 1h"
  expect(casos.m59).toBe("há 59 min");
  expect(casos.h1).toBe("há 1h");
  expect(casos.h1m29).toBe("há 1h");
  expect(casos.h1m30).toBe("há 1h"); // antes: "há 2h"
  expect(casos.h2).toBe("há 2h");
  expect(casos.h23).toBe("há 23h"); // antes: "há 24h"
  expect(casos.futuro).toBe("agora");
  expect(casos.futuro1h).toBe("agora");
  expect(casos.nan).toBe("agora"); // antes: "há NaNd"
  expect(casos.nulo).toBe("agora");
  expect(casos.semTsComData).toBe("02/01/2020");
  expect(casos.velhoSemData).toBe("há 3d");
  expect(casos.velhoComData).toBe("25/12/2026");
});

test("story usa o mesmo timeAgo (sem 'há 0 min') e tick de 30s existe", () => {
  const js = ler("app.js");
  expect(js).toContain('$("storyTime").textContent = timeAgo(s.createdAt, s.date);');
  expect(js).not.toContain('"há " + mins + " min" : "há " + Math.round(mins / 60)');
  expect(js).toContain("if (!document.hidden && gateEntered) render(); }, 30000);");
  // assinatura do comentário inclui o rótulo: tick atualiza "há X"
  expect(js).toContain('timeAgo(i.createdAt, i.date) + (syncBlocked(i) ? ":!" : "")');
});
