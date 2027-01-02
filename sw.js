/* Service worker v117 (chamada: mensagem honesta + retry + candidato limpo; regra enxuta simplificada; v116 os 20 itens; v115 (imagem da poesia hospedada no domínio; v113 (Liquid Glass bonito: nav ativa cápsula dourada, ações nuas, FAB dourado vivo; v112 (Liquid Glass só em botões/ícones; v111 tempo exato das ações em America/Cuiaba + temporizador: retomada pageshow/visibility, superfícies abertas no tick, datas em Cuiaba sem contagem animada; só exibição, sync/regra intactos; v110 (destrava fila presa v105-v107 com reparo silencioso 703, visual v99 intacto; v108 rollbackrollback pré-v100/v99 por ordem do Vitor 30/12; sem bump por ordem do Vitor 28/12: 29/12 faz-o-melhor — landing enxuta 4,56 telas + TURN preparado com fallback STUN + cliente casado com a regra endurecida; 29/12 cartão da poesia Liquid Glass + curtir/comentar no cartão + assinatura Para Lenara. + publicação aberta da grade do perfil; sem leitor de poesia + poesias liberadas na grade do perfil pela data; prévia da poesia do dia 29/12 + foto de perfil na ligação + mensagem simples pra Lenara + interface estilo Aurora + temporizador + sem APIs de clima/feriados) (v99: ferramentas novas — chamada sem login mantém orientação (não vira logout), timeout Cupido 20s/feriados 8s, internos fora do deploy; v98: 3 cortes aprovados — Compartilhar perfil fora, login 6->3 visuais, landing sem capítulos/CTA final; v97 montagem: poluição visual do app todo + AMOLED único sem tema claro; correção de erros gráficos — login pequeno/paisagem, perfil claro, composer do chat, placeholders, chamada, animações; Demanda nº 1, 27/12; v96: entrada do vídeo @buzzep.ia — arte tela cheia, Google primeiro, Continuar com e-mail, rodapé privacidade/termos, etiqueta Último uso; sem Apple (não é método ativo); v95: APIs+chamada de voz+IA grátis, ordem do Vitor 26/12; v94: Ano Novo com som — fogos/contagem/saudação animados em cada aba + som ambiente Web Audio com interruptor, ordem do Vitor 26/12; v93: sem enfeites de Natal — fora pisca-pisca, árvore, guirlanda, trenó, neve, saudação/cartão e interruptor Natal (ordem do Vitor 26/12); v92: animações mais reais + toque rico, libs GitHub vendorizadas simplex-noise MIT + canvas-confetti ISC; v91: aba só de animações na tela cheia do buquê — 7 efeitos recriados; v90: correções visuais — buquê/neve atrás do conteúdo, post de texto legível claro/escuro, topo sem sobreposição, toast discreto; v89 (v89: canvas ambiente do buquê em tela cheia de verdade — width/height 100%; v88 (v88: buquê de girassóis de pontinhos no app todo + tela cheia Para Lenara; v87: AMOLED — tema escuro e landing em preto puro #000, theme-color #000000 no escuro; v86: versão Natal — pisca-pisca, árvore interativa, guirlanda, trenó, neve leve, cartão Natal brasileiro, interruptor Natal; v85: importação endurecida — papel da sessão, transação, datas exatas, hash; v84: importação por arquivo; v83: poesia futura fora de atividade/configurações; v82: poesias pré-publicadas com listener próprio por id — cartão atualiza sozinho todo dia; v81: logo dourada premium escolhida pelo Vitor — ícones/favicon regenerados; v80: 5 estilos de entrada + efeito líquido; v79: missão 1 dos 20 agentes — Neste dia, skeleton, rolagem nativa, selo/persistência; v78: botão Entrar no gate — app não abre automaticamente; v77: girassóis com parallax do celular no lugar das estrelas; v76: correções missão 20 agentes+navegação real; v75: dois toques curte igual Instagram; v74: login limpo; v73: push real, handlers push/pushsubscriptionchange abaixo; v72: App Check vendor no precache, desligado sem site key; backup cifrado no aparelho; v71 Vercel: vercel.json + escopo dinâmico do "Atualizar app"; v70: vídeo em pedaços pela nuvem; o vídeo em si nunca entra no cache) — landing em / e app em /app/.
   - Navegação (HTML): NETWORK-FIRST com limite de 3 s; sem rede usa a cópia
     guardada; sem cópia mostra uma página offline simples (nunca tela branca).
   - JS/CSS/manifest/ícones com "?v=NN": CACHE-FIRST pela URL EXATA (cada
     versão é imutável). Assim o HTML novo nunca recebe um JS antigo de outra
     versão; "?v" diferente = arquivo novo buscado na rede.
   - Arquivos sem "?v" (imagens): cache-first, renovados a cada versão.
   - v61: SDK Firebase local em vendor/ entra no precache (?v=NN, cache-first);
     art.js (~788 KB) SAI do precache e da carga inicial — sob demanda continua
     cache-first no fetch abaixo, guardado na primeira visita com rede.
   - REGRA DO PRECACHE (v62, ataque controlado P1): o cache novo NUNCA é
     preenchido com cópia de cache antigo — nem asset "?v=NN" de outra versão
     (ignoreSearch), nem HTML sem "?v" do mesmo caminho. Se o fetch do
     precache falhar, o arquivo fica AUSENTE no cache novo: online, o fetch
     abaixo busca na rede e guarda; offline, a navegação mostra a página
     offline e o asset responde erro honesto. Copiar a versão antiga sob a
     chave nova envenenaria o cache-first: uma correção de segurança ficaria
     fora do aparelho até o próximo bump, sem nenhum sinal visível.
   Suba a versão (CACHE e todos os "?v=") a cada publicação. */
const CACHE = "galeria-lenara-v117";
const ASSETS = [
  "./", "./index.html", "./landing.css?v=117", "./landing.js?v=117",
  "./app/", "./app/index.html",
  "./styles.css?v=117", "./app.js?v=117", 
  "./datas.css?v=117", "./gifs.css?v=117", "./sentidos.css?v=117", "./chamada.css?v=117", "./ia.css?v=117", "./liquid-glass.css?v=117", "./datas.js?v=117", "./gifs.js?v=117", "./sentidos.js?v=117", "./chamada.js?v=117", "./ia.js?v=117", "./liquid-glass.js?v=117",
  
  "./vendor/firebase-app-compat.js?v=117",
  "./vendor/firebase-app-check-compat.js?v=117",
  "./vendor/firebase-auth-compat.js?v=117",
  "./vendor/firebase-firestore-compat.js?v=117",
  "./camera.js?v=117", "./camera-fx.js?v=117",
  "./firebase-config.js?v=117", "./firebase-sync.js?v=117",
  "./manifest.webmanifest?v=117", "./404.html", "./404.css?v=117",
  "./icons/icon-192.png?v=117", "./icons/icon-512.png?v=117",
  "./icons/icon-maskable-512.png?v=117", "./icons/apple-touch-icon.png?v=117",
  "./icons/favicon-32.png?v=117", "./icons/favicon.ico?v=117",
];
const NAV_TIMEOUT = 3000;

/* Só guarda resposta própria, completa e sem redirecionamento (Safari recusa
   servir navegação a partir de resposta "redirected"). */
function cacheable(res) {
  return !!res && res.ok && res.status === 200 && res.type === "basic";
}
function clean(res) {
  if (!res.redirected) return Promise.resolve(res);
  return res.blob().then((b) => new Response(b, {
    status: res.status, statusText: res.statusText, headers: res.headers }));
}
function keep(event, p) {
  try { event.waitUntil(p); } catch (e) { /* evento já encerrado: segue sem esperar */ }
}
function put(key, res) {
  if (!cacheable(res)) return Promise.resolve();
  return clean(res.clone())
    .then((r) => caches.open(CACHE).then((c) => c.put(key, r)))
    .catch(() => {});
}

const CORE = ["./app/", "./app/index.html"];
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(ASSETS.map((u) =>
        fetch(u, { cache: "reload" })
          .then((res) => {
            if (!cacheable(res)) throw new Error("bad");
            return clean(res).then((r) => c.put(u, r));
          })
          /* Falhou (sem rede, instável ou resposta ruim): o arquivo fica
             AUSENTE no cache novo — nunca preencher com cópia de cache
             antigo, nem pela URL exata nem com ignoreSearch (versão
             anterior sob chave nova envenena o cache-first e segura
             correção de segurança até o próximo bump; HTML antigo idem,
             apontaria para os "?v=" velhos). Online, o fetch handler
             busca na rede e guarda na hora; offline, navegação mostra
             offlinePage() e asset responde erro — honesto, sem fingir
             que a versão nova está completa no aparelho. */
          .catch(() => { if (CORE.includes(u) || /app\.js|styles\.css/.test(u)) throw new Error("core"); })
      )))
      /* v76: precache essencial incompleto NÃO ativa nem apaga o cache bom. */
      .then(() => self.skipWaiting())
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.indexOf("galeria-lenara-") === 0 && k !== CACHE)
          .map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function offlinePage() {
  return new Response(
    '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
    '<meta name="theme-color" content="#000000"><title>Sem internet 🌻</title></head>' +
    '<body style="margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;' +
    'background:#000;color:#fff8e6;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:24px;box-sizing:border-box">' +
    '<div><div style="font-size:56px">🌻</div><h1 style="font-size:20px">Sem internet</h1>' +
    '<p>Conecte-se uma vez para o app guardar a galeria neste aparelho.</p>' +
    '<button onclick="location.reload()" style="font:inherit;padding:12px 22px;border-radius:999px;border:0;' +
    'background:#f2c14e;color:#14264c;font-weight:700">Tentar de novo</button></div></body></html>',
    { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
  );
}

/* HTML: rede primeiro; se a rede demorar mais que NAV_TIMEOUT e houver cópia,
   mostra a cópia (a rede continua e atualiza o cache para a próxima vez).
   Sempre resolve com uma Response. */
function navigate(event, key) {
  const req = event.request;
  const net = fetch(req, { cache: "no-store" });
  /* Mantém o SW vivo até gravar a cópia nova, mesmo se a cópia antiga já
     tiver sido mostrada pelo limite de tempo. */
  event.waitUntil(net.then((res) => { if (!res.redirected) return put(key, res); }).catch(() => {}));
  const cached = () => caches.match(key).then((c) => c || caches.match(req, { ignoreSearch: true }));
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done && r) { done = true; resolve(r); } };
    const timer = setTimeout(() => { cached().then(finish).catch(() => {}); }, NAV_TIMEOUT);
    net.then((res) => { clearTimeout(timer); finish(res); })
      .catch(() => {
        clearTimeout(timer);
        cached().then((c) => finish(c || offlinePage()))
          .catch(() => finish(offlinePage()));
      });
  });
}

/* Cache-first pela URL exata; sem cópia, rede (e guarda). Sem rede:
   - asset versionado ("?v=NN"): erro honesto — NUNCA servir cópia de outra
     versão via ignoreSearch (mesmo envenenamento do precache, só que na
     leitura: JS/CSS antigo rodando como se fosse o da versão nova);
   - arquivo sem versão (imagem/art.js): cai para a cópia guardada do mesmo
     caminho, que não promete versão nenhuma. */
function cacheFirst(event, save) {
  const req = event.request;
  const versioned = /(?:^|[?&])v=/.test(new URL(req.url).search.slice(1));
  return caches.match(req).then((hit) => {
    if (hit) return hit;
    return fetch(req).then((res) => {
      if (save) keep(event, put(req, res));
      return res;
    }).catch(() => versioned
      ? Response.error()
      : caches.match(req, { ignoreSearch: true }).then((c) => c || Response.error()));
  });
}

/* Arquivo sem versão (HTML/JS/CSS avulso): rede primeiro, cópia offline. */
function networkFirst(event) {
  const req = event.request;
  return fetch(req, { cache: "no-store" }).then((res) => {
    keep(event, put(req, res));
    return res;
  }).catch(() => caches.match(req).then((c) => c || caches.match(req, { ignoreSearch: true }))
    .then((c) => c || Response.error()));
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const raw = (event.notification.data && event.notification.data.url) || "./app/";
  /* v59: notificação só navega dentro do escopo da galeria. */
  const scope = new URL(self.registration.scope);
  let parsed; try { parsed = new URL(raw, scope); } catch (e) { parsed = new URL("./app/", scope); }
  if (parsed.origin !== scope.origin || !parsed.pathname.startsWith(scope.pathname)) parsed = new URL("./app/", scope);
  const url = parsed.href;
  event.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((all) => {
    const list = all.filter((c) => c.url.startsWith(scope.href));
    const inApp = list.find((c) => c.url.indexOf("/app/") !== -1);
    if (inApp && "focus" in inApp) return inApp.focus();
    const any = list[0];
    if (any && "navigate" in any) {
      return any.navigate(url).then((c) => (c || any).focus()).catch(() => clients.openWindow(url));
    }
    return clients.openWindow(url);
  }));
});

/* v72 — Push real (Web Push). O servidor (api/push.js) manda só
   {v:1,type,from} cifrado, SEM conteúdo; o texto sai desta tabela fixa.
   SEMPRE mostra uma notificação (payload vazio/malformado → genérica):
   iOS revoga a permissão de quem recebe push e não mostra nada. */
const PUSH_TEXTOS = {
  photo: "publicou uma foto", text: "publicou um texto", story: "postou um story",
  chat: "mandou uma mensagem", like: "curtiu uma publicação",
  comment: "comentou numa publicação", test: "— teste de notificação ✓",
  call: "está ligando para você 📞",
};
function pushConteudo(event) {
  let d = null;
  try { d = event.data ? event.data.json() : null; } catch (e) { d = null; }
  const ok = d && typeof d === "object" && d.v === 1;
  const type = ok && typeof d.type === "string" && Object.prototype.hasOwnProperty.call(PUSH_TEXTOS, d.type) ? d.type : "";
  const from = ok && (d.from === "Vitor" || d.from === "Lenara") ? d.from : "";
  const valido = !!(type && from);
  return {
    title: "Vitor & Lenara 🌻",
    body: valido ? from + " " + PUSH_TEXTOS[type] + " 🌻" : "Novidade na galeria 🌻",
    tag: "galeria-push-" + (valido ? type : "geral"),
  };
}
self.addEventListener("push", (event) => {
  const c = pushConteudo(event);
  const ehChamada = c.tag === "galeria-push-call";
  const mostrar = () => self.registration.showNotification(c.title, {
    body: c.body, tag: c.tag, renotify: true /* mesmo tipo de novo alerta, não substitui em silêncio */,
    icon: "./icons/icon-192.png?v=117",
    vibrate: ehChamada ? [420, 180, 420, 180, 420] : undefined,
    requireInteraction: ehChamada,
    data: { url: "./app/" }, // notificationclick revalida o escopo
  }).catch(() => {});
  if (!ehChamada) { event.waitUntil(mostrar()); return; }
  /* Chamada TOCA de verdade: realerta a cada 6s por até 42s, enquanto a
     notificação seguir na tela (dispensou/tocou = para na hora). Um aviso
     único de 1,7s passava despercebido no Android. */
  event.waitUntil((async () => {
    await mostrar();
    for (let i = 0; i < 7; i++) {
      await new Promise((r) => setTimeout(r, 6000));
      const abertas = await self.registration.getNotifications({ tag: c.tag }).catch(() => []);
      if (!abertas.length) return;
      await mostrar();
    }
  })());
});
/* Push service trocou/expirou a inscrição: re-assina com a MESMA chave
   pública (buscada em GET api/push — nunca duplicada aqui) e avisa as
   abas abertas; o app registra no servidor com o login (auto-cura ao
   abrir). Sem troca não-autenticada por oldEndpoint no servidor. */
function chaveDeB64u(s) {
  const b = atob(String(s).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    fetch(new URL("./api/push", self.registration.scope).href, { cache: "no-store", credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("sem config"))))
      .then((cfg) => self.registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: chaveDeB64u(cfg.vapidPublicKey) }))
      .then(() => clients.matchAll({ type: "window", includeUncontrolled: true }))
      .then((all) => all.forEach((c) => c.postMessage({ type: "galeria-push-renovada" })))
      .catch(() => {}) // sem rede/config: app re-inscreve ao abrir (auto-cura)
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  if (req.headers.has("range")) return; // áudio/vídeo parcial: rede direta
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // Firebase (API/auth): rede direta, sem cache
  if (req.mode === "navigate") {
    const isApp = url.pathname.includes("/app/");
    event.respondWith(navigate(event, isApp ? "./app/index.html" : "./index.html"));
    return;
  }
  const versioned = /(?:^|[?&])v=/.test(url.search.slice(1));
  if (versioned) { event.respondWith(cacheFirst(event, true)); return; }
  if (/\/art\.js$/i.test(url.pathname)) { event.respondWith(cacheFirst(event, true)); return; }
  if (/\.(?:html|js|css|webmanifest|json)$/i.test(url.pathname)) {
    event.respondWith(networkFirst(event));
    return;
  }
  /* Ícones/imagens/fontes do próprio site: cache-first. Outros GETs passam
     direto (o cache não cresce sem limite). */
  if (/\.(?:png|jpe?g|webp|gif|svg|ico|woff2?|ttf)$/i.test(url.pathname)) {
    event.respondWith(cacheFirst(event, true));
  }
});
