import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
const srv = spawn("python3",["-m","http.server","8899","--bind","127.0.0.1"],{cwd:process.cwd(),stdio:"ignore"});
await new Promise(r=>setTimeout(r,1200));
const exe = process.env.CHROME_PATH || undefined;
let browser;
try { browser = await chromium.launch(exe?{executablePath:exe}:{}); }
catch { const { chromium: c2 } = await import("@playwright/test"); browser = await c2.launch(); }
for (const [nome,escuro] of [["claro",false],["escuro",true]]) {
  const page = await browser.newPage({viewport:{width:390,height:844}});
  await page.route("**/*",r=>{const u=r.request().url(); return /^https?:\/\/(127\.0\.0\.1|localhost)/.test(u)||u.startsWith("data:")||u.startsWith("blob:")?r.continue():r.abort();});
  if (escuro) await page.addInitScript(()=>localStorage.setItem("galeria-prefs",JSON.stringify({dark:true})));
  await page.goto("http://127.0.0.1:8899/app/",{waitUntil:"domcontentloaded"});
  await page.waitForTimeout(1600);
  await page.screenshot({path:`/home/hatch/workspace/your_files/galeria-v97-gate-${nome}.png`});
  await page.evaluate(()=>window.onAuth("autorizado@fixture.invalid",true));
  await page.waitForTimeout(600);
  await page.locator("#gateEnterBtn").click();
  await page.waitForTimeout(1800);
  await page.screenshot({path:`/home/hatch/workspace/your_files/galeria-v97-feed-${nome}.png`});
  await page.close();
}
await browser.close(); srv.kill(); console.log("prints ok");
