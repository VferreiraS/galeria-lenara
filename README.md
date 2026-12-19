# Vitor & Lenara — Galeria 🌻

- 🌐 **Landing:** <https://vferreiras.github.io/galeria-lenara/>
- 🌻 **Galeria (app):** <https://vferreiras.github.io/galeria-lenara/app/>
- 💻 **Repositório:** <https://github.com/VferreiraS/galeria-lenara>

## v56 — câmera retrô estilo Dazz 📸🌻

- **Câmera dentro do app** (`camera.js` + `camera-fx.js`, no precache
  offline do `sw.js`): prévia ao vivo em tela cheia, filtros retrô
  estilo Dazz listados na tela (`GaleriaCameraFx.FILTERS`) para
  escolher antes de capturar, e o efeito escolhido já vai aplicado
  na foto capturada (arquivo de imagem entregue ao fluxo normal de
  publicar foto/story — nada muda no sync nem nos limites do
  Firestore).
- **Permissão:** o acesso à câmera só é pedido ao abrir a câmera
  (`getUserMedia`, exige HTTPS ou `localhost`); nada é gravado nem
  enviado antes de capturar e publicar.
- **Fallback sem travar:** se a permissão for negada, não houver
  câmera ou o navegador não suportar, `GaleriaCamera.open` chama
  `onFallback` e o app volta ao seletor de arquivo/galeria de
  sempre — dá para publicar igual, só sem o filtro ao vivo.
- **Teste headless** (mock de `getUserMedia` com stream de canvas,
  sem câmera real): `quality-tests/camera.spec.mjs` prova overlay
  abrindo, filtros listados, captura gerando `File`/blob de imagem
  com efeito (bytes diferentes com e sem filtro) e fallback chamando
  `onFallback` quando a permissão é negada. Rodar com
  `npx playwright test -c playwright.quality.config.mjs quality-tests/camera.spec.mjs`
  (o servidor local sobe sozinho pela config do kit). O teste cobre
  permissão negada, troca de câmera repetida, rotação, prévia = foto
  nos presets, toggles, captura < 850 KB, nenhum track vazando e 20
  capturas seguidas; publicar/story/chat entram simulados na fixture.
- **Manual no iPhone (PWA iOS):** instalada na tela inicial, a câmera
  pode pedir permissão de novo a cada abertura (limitação do Safari
  standalone) — conferir abrir pelo ícone, permitir, capturar, fechar
  e reabrir, com o fallback para a galeria utilizável se negar. Também
  conferir logado nos dois aparelhos publicar/story/chat de verdade e
  o tamanho da foto com a câmera real.

## v55 — cores e contraste 🌻

- Contadores do perfil legíveis nos dois temas (superfície clara no
  tema claro, azul-noite no escuro, texto na paleta Van Gogh).
- Fim do azul padrão do iOS em botões/links do perfil e do app
  (música, Editar perfil, Foto, Compartilhar, destaques, aba do
  parceiro): cores da paleta, sem vermelho novo.
- Varredura de contraste claro/escuro: sheets, busca, inputs, chat,
  player ambiente e navegação inferior.

## v54 — grade do perfil/busca quadrada estilo Instagram 🌻

- Post de texto/poesia na grade do perfil e na busca vira miniatura
  quadrada (prévia truncada), sem esticar a linha; toque expande para
  a largura toda e toque de novo recolhe. Feed, aba Textos, chat,
  carrossel e lightbox intactos.

## v53 — revisão do CEO: lugar editável, GPS aproximado e Nossa música 🎧📍

- **Editar/remover lugar depois de publicar** (menu do post, só o dono;
  vazio remove nome e coordenadas) e **Remover lugar** na publicação
  agora limpa também o nome digitado.
- **GPS aproximado por padrão** (~110 m, 3 casas decimais); pin exato
  só colando link/coordenadas do Google Maps.
- **Spotify sem embed** (decisão do Claude/CEO): cartão **Nossa música**
  no perfil — cola o link `open.spotify.com`, dá um nome e abre no app;
  sincroniza entre os dois, sem iframe/login/custo. Som ambiente CC BY
  continua no botão 🎵 (corrigida a recuperação de erro do player).
- Pendente com o Vitor: confirmar no console que as regras do Firestore
  estão publicadas (o aviso na tela diz que falta; `firestore.rules`
  já está com os e-mails do casal) e testar com um terceiro e-mail.

## v46 — Showcase tela cheia estilo Apple/TikTok ✨🌻

- **Cena em tela cheia dentro do app** (sem landing nova): girassol
  gigante no centro como "produto", girando/deslizando/zoom conforme
  rola (scrub suave tipo GSAP, sem biblioteca e sem custo), texto
  gigante **LENARA** atrás e **VITOR &** na frente, fundo Girassóis
  com zoom/parallax e 4 atos de storytelling (boas-vindas, fotos,
  poesia diária, só vocês dois) + botão Pular e barra de progresso.
- **Feed**: parallax interno forte nas fotos/carrossel, entrada em
  scrub dos posts e do cartão de poesia. Só `transform/opacity`;
  `prefers-reduced-motion` vira cena estática de uma tela.
- Login, sync, chat, carrossel, mapa e modo escuro intactos.

## v45 — Girassol 3D + efeitos premium dentro do app ✨🌻

- **Parallax** na capa, no céu e na tela de login; **scroll reveal**
  nos posts, títulos de mês e cartão de poesia; **tilt 3D + spotlight**
  (desktop) e **cursor glow**; brilho varrendo botões principais,
  anel de story girando e tipografia maior (V&L, meses, poesia).
- Só `transform/opacity`, sem biblioteca e sem custo;
  `prefers-reduced-motion` desliga tudo. Login, sync, chat e feed
  intactos — efeitos isolados no fim de `styles.css`/`app.js`.

## v43 — Google Maps como provedor 🗺️

- **Google Maps gratuito, sem chave/custo**: busca e mapa embutido
  (`maps.google.com/maps?q=...&output=embed`) para escolher o lugar e
  abrir o lugar de um post, com botões Google/Apple Maps.
- **Pin exato**: GPS do aparelho ou colar link/coordenadas do Google
  Maps (o embed sem chave não devolve o toque no mapa para o app);
  busca pelo nome salva o lugar e reabre a busca no Google Maps.
- Leaflet/OpenStreetMap removidos do app e do cache offline.

## v42 — carrossel resiliente + mapa de verdade 🗺️

- **Carrossel**: uma decodificação por foto (`createImageBitmap` com
  orientação), redução em escada até caber no documento do Firestore,
  publicação foto a foto — se uma falhar (HEIC/iCloud/memória/armazenamento
  cheio), as outras publicam, a folha fica aberta só com as que faltaram
  para tentar de novo no mesmo carrossel, e a mensagem diz o motivo com
  código (nada de erro genérico).
- **Sync**: sem falso "Sincronizado", sem loop de retry — fila com espera
  crescente, pausa em permissão/sessão, status com contagem na fila.
- **Mapa real (na v42 era OpenStreetMap; desde a v43 é Google Maps)**: "🗺️ Escolher no mapa" na publicação
  (foto e texto) — buscar lugar, tocar/arrastar o pin, GPS, descobrir o
  nome do ponto e confirmar; o lugar salvo sincroniza entre os aparelhos.
  Tocar no 📍 de um post (feed ou foto ampliada) abre o mapa com o pin e
  botões Google/Apple Maps; post antigo só com nome ganha mapa aproximado.
  Na época, Leaflet/OpenStreetMap; substituído pelo Google Maps na v43.

Galeria do casal, inspirada em **Van Gogh e girassóis** (pinturas reais em
domínio público na capa, no fundo e no rodapé), feita para o Android da Lenara:
interface estilo Material, navegação inferior, botão central de publicar, folha
inferior com câmera/galeria, fotos agrupadas por mês, deslizar entre fotos e
favoritas. Dá para publicar **fotos, textos e stories** (foto, some
em 24h, tela cheia com progresso) e conversar no **chat do casal**.

## v41 — Chat completo 🌻💬

- Avatar do chat redondo (era oval), fundo Girassóis de Van Gogh, responder citando (↩), áudio gravado (máx. 60s, prévia antes de enviar), foto da galeria/câmera e arquivo (máx. 650 KB) — tudo sincronizado entre os dois aparelhos dentro dos limites do Firestore, sem Storage/Blaze.
- Barra de música removida da tela: só o botão 🎵 do topo toca/pausa; créditos em Configurações → Som ambiente.

## Sincronização entre aparelhos (Firebase) — ligado (v18)

Projeto Firebase **separado** `galeria-lenara` criado no plano **Spark
(grátis, US$ 0)** — não é o projeto do StoK. Já feito no console:

- ✅ **Authentication com Google** ativo e domínio `vferreiras.github.io`
  autorizado.
- ✅ **Firestore** criado em `southamerica-east1` (São Paulo), modo produção.
- ✅ Configuração web real colada em `firebase-config.js`.
- ⛔ **Storage NÃO provisionado** (exigiria plano Blaze — não ativar).
  Por isso as fotos sincronizam **comprimidas (até ~900 KB) dentro do
  documento do Firestore** e **stories são só de foto** (vídeo fica local).

**Entrada obrigatória:** o app só abre com login Google de um dos dois
e-mails autorizados (`vitorhugoferreirasilva820@gmail.com` ou
`santoslenara71@gmail.com`); e-mail fora da lista é deslogado e bloqueado
com aviso, sem mostrar conteúdo. A landing apresenta o projeto, mas o
botão de entrar cai nessa tela. No app: atualização em tempo real (`onSnapshot`) de fotos,
textos, stories e chat do casal, e **fila offline** (publica sem internet
e envia ao voltar a conexão).

### O que ainda falta (uma vez)

1. ✅ **E-mails reais do casal** já preenchidos em `firebase-config.js`
   e `firestore.rules`: `vitorhugoferreirasilva820@gmail.com` (Vitor) e
   `santoslenara71@gmail.com` (Lenara).
2. **Publicar as regras:** no console → Firestore Database → aba
   **Regras** → cole o conteúdo de `firestore.rules` → **Publicar**.
   Sem isso, o Firestore em modo produção nega leitura/escrita e nada
   sincroniza (o app avisa “⚠️ Falta publicar as regras”).
3. **Ativar o plano B por link de e-mail (v18, uma vez):** no console →
   Authentication → método de login → **E-mail/senha** → ativar também
   **Link de e-mail (login sem senha)**. Sem isso, o botão “Entrar pelo
   e-mail” mostra erro de método não ativado. As regras publicadas
   precisam aceitar e-mail verificado do casal (sem exigir provedor
   Google), como em `firestore.rules`.
4. **Entrar nos dois aparelhos:** abra o app → **Entrar com Google**
   (cada um com seu e-mail) ou **Entrar pelo e-mail** e toque no link
   recebido; publique uma foto num aparelho e veja aparecer no outro;
   teste também o **Chat**.

**Tela antiga presa?** Na tela de entrada (mostra **versão atual**), toque
em **Atualizar app (corrige tela antiga)**: limpa o cache e a sessão
velha sem apagar fotos/textos locais. O service worker atual busca
HTML/JS/CSS na rede primeiro (cache só offline) e recarrega a página
uma vez quando uma versão nova assume.

Só os dois e-mails das regras leem/escrevem; qualquer outro e-mail fica
de fora. Exportar/Importar cópia continua como caminho alternativo.

## Rede social do casal (v22)

- **Perfil visitável:** tocar no nome/avatar (feed, comentários, chat,
  stories) abre o perfil da outra pessoa — grade, textos, favoritas e
  botão **Mensagem**. No seu perfil, **📷 Foto de perfil** troca a foto
  (arrastar + zoom, recorte redondo 320px, sincroniza pelo Firestore,
  sem Storage).
- **Notificações no app:** sino 🔔 no topo com contador; lista foto,
  texto, story, chat, curtida 🌻 e comentário da outra pessoa, em tempo
  real pelo que já sincroniza. Tocar leva ao conteúdo; abrir marca lido.
- **E-mails escondidos:** só aparecem em ⚙️ Configurações da conta.

### Aviso por e-mail (opcional, grátis — Apps Script)

Quando um publica/manda mensagem/curte/comenta, o outro pode receber
um e-mail de aviso (sem conteúdo da galeria, no máximo 1 a cada
30 minutos). Para ligar, uma vez, na conta Google do Vitor:

1. Abra <https://script.google.com> → **Novo projeto** → apague o
   conteúdo e cole o arquivo [`apps-script/Code.gs`](apps-script/Code.gs).
2. **Implantar → Nova implantação → App da Web**: executar como **Eu**,
   acesso **Qualquer pessoa** → autorize e copie a **URL do Web App**.
3. Cole a URL em `firebase-config.js`, no campo `notifyEmailUrl`, e
   publique. Vazio = desligado (o app funciona igual).

O script valida o token de login do Firebase, só aceita os dois e-mails
do casal e só envia para a outra pessoa do casal — ninguém de fora
recebe nem consegue disparar e-mail. Nenhuma senha fica no código.

## Instalar no Android

Abra o site no Chrome → menu **⋮ → Instalar app** (ou “Adicionar à tela
inicial”). Vira um app com ícone de girassol 🌻 e funciona offline.

## Testar localmente

```bash
cd galeria-lenara
python3 -m http.server 8000
# abra http://localhost:8000
```

## Arquivos

| Arquivo | O que é |
|---|---|
| `index.html` + `landing.css` + `landing.js` | Landing premium (Apple × Van Gogh) |
| `app/index.html` | Página da galeria (app instalável) |
| `styles.css` | Visual Van Gogh/girassóis + interface Material |
| `app.js` | Perfil local, publicar foto/texto/story, chat do casal, favoritas, busca, exportar/importar cópia |
| `camera.js` + `camera-fx.js` | Câmera retrô estilo Dazz (v56): prévia, filtros, captura com efeito e fallback para a galeria |
| `firebase-config.js` | Configuração real do projeto `galeria-lenara` + e-mails reais do casal |
| `firebase-sync.js` | Auth Google + link de e-mail, Firestore (sem Storage), chat e fila offline |
| `firestore.rules` | Regras do Firestore: só os e-mails do casal (publicar no console) |
| `art.js` | Pinturas do Van Gogh embutidas (domínio público, via Wikimedia Commons) |
| `sw.js` | Service worker v18: HTML/JS/CSS network-first, cache só offline |
| `manifest.webmanifest` + `icons/` | Instalável como app no Android |


## Se a Lenara não conseguir entrar no Android

1. Abrir o link direto no **Chrome atualizado** (não dentro de outro app): https://vferreiras.github.io/galeria-lenara/app/
2. Tocar em **Trocar de conta / Entrar com outro e-mail** e escolher `santoslenara71@gmail.com`.
3. Se aparecer erro, ler a mensagem na tela (ela mostra o código, ex.: `auth/popup-blocked`) e mandar print.
4. Conferir se a conta Google dela está com o e-mail verificado e se ela sabe a senha / aprova a confirmação no celular.
5. Depois de entrar uma vez no Chrome, instalar de novo na tela inicial pelo menu ⋮.

## v30 — sem Spotify 🌻
- Localização nas fotos continua opcional e só entre o casal.
- Spotify removido do app (mini-player, playlist, campos e embeds). O som ambiente gerado 🎵 continua.

## v31 — som ambiente com músicas completas de bibliotecas públicas 🎵

Player persistente acima da navegação (play/pausa, anterior/próxima, progresso, volume e créditos),
com 11 faixas completas em streaming — sem Spotify e sem prévias. Um toque no 🎵 inicia
(navegadores bloqueiam autoplay); depois toca em loop por todas as telas.

Licenças verificadas faixa a faixa, com crédito e links dentro do app (botão Créditos):

- Matthew C. Wright — "This Here House", "Apple Picking", "Ber Months" — CC BY 4.0, via Internet Archive.
- Purrple Cat — 7 faixas do álbum "Brain Fog" (lo-fi) — CC BY 4.0, via Internet Archive.
- Jason Shaw — "Solo Acoustic Guitar" — CC BY 3.0 US, via Free Music Archive/Wikimedia Commons.

As faixas comerciais da playlist original não estão em bibliotecas públicas, por isso não foram
baixadas nem embutidas; a seleção é acústica/lo-fi calma no mesmo clima. Streaming público estável
(Internet Archive/Free Music Archive): precisa de internet para tocar.

## v32 — Poesias 365 dias para Lenara 🌻💌

De **19/12/2026 a 18/12/2027**, todo dia **06:20 (America/Cuiaba)** uma poesia
original diferente (365 no total, sem repetir), dedicada pelo Vitor:

- **No site:** cartão "Poesia do dia para Lenara" no Início, com progresso
  (dia X de 365) e arquivo das anteriores. Quando o Vitor abre o app, a
  poesia do dia também vira texto sincronizado no Firestore
  (id fixo `poesia-AAAA-MM-DD`, sem duplicar), aparecendo no feed dela.
- **Por e-mail:** Apps Script agendado (`poesiaDiaria`) envia para
  `santoslenara71@gmail.com` marcado **urgente/alta prioridade**
  (X-Priority 1 / Importance high), com trava e registro da última
  data enviada para não duplicar.
- Fonte única: `poesias.json` (site usa `poesias.js`, gerado dele).

**Ativação do e-mail (uma vez, sem senha nova):** colar o
`apps-script/Code.gs` atualizado no projeto "Notificações Galeria
Lenara", implantar nova versão do Web App e rodar
`instalarAgendamentoPoesias` uma vez (autorizar). Teste opcional:
`enviarPoesiaTesteParaVitor`.

## v33 — Poesias sem contagem, com poetas e versículos 🌻

Para a Lenara vai **só a poesia**: sem número, sem progresso, sem
"dia X" no assunto, no corpo ou no site. A mistura é de poesias
originais do Vitor, trechos curtos de poetas conhecidos com crédito
(Camões, Fernando Pessoa, Florbela Espanca, Casimiro de Abreu,
Álvares de Azevedo, Castro Alves, Olavo Bilac, Gonçalves Dias e
outros) e versículos da Bíblia com referência. O e-mail é HTML
bonito (fundo azul-noite Van Gogh, Girassóis no topo, cartão creme,
fontes Georgia/cursiva), urgente, todo dia 06:20 America/Cuiaba.
Modelo: `email-poesia.html` ({{TITULO}}/{{TEXTO}}).

## v34 — Artes de Van Gogh alternando todo dia 🎨

A poesia de cada dia vem com uma obra diferente de Vincent van Gogh
em rotação (14 obras em domínio público via Wikimedia Commons:
Girassóis, A Noite Estrelada, Terraço do Café à Noite, Íris, Campo
de Trigo com Ciprestes, Amendoeira em Flor, Noite Estrelada sobre o
Ródano, A Casa Amarela, O Café Noturno, O Quarto, A Igreja de
Auvers, Campo de Trigo com Centáureas e vasos de girassóis), com
crédito no e-mail e no site, sem contagem para a Lenara. A lista
fica em `artes` dentro de `poesias.json`; a obra do dia é
`artes[indice % 14]`. Modelo do e-mail: `email-poesia.html`
({{SAUDACAO}}/{{TITULO}}/{{TEXTO}}/{{ARTE_URL}}/{{ARTE_TITULO}}/{{ARTE_CREDITO}}).

## v35 — Foto do e-mail corrigida 🖼️

As URLs das artes usam thumbnail Wikimedia de **500px** (tamanho
aceito; 800px retornava erro e a foto não carregava no Gmail).
Todas as 14 obras testadas com resposta de imagem.

## v36 — Acrósticos LENARA alternando 🌻

Em dias alternados, a poesia vem com acróstico **L·E·N·A·R·A**
(iniciais douradas no cartão do site e no e-mail), no estilo do
cartão dela. Campo `acrostico` em `poesias.json` (183 dias com,
182 sem); modelo do e-mail com {{ACROSTICO}}.

## v38 — Configurações estilo Instagram + carrossel 🌻

Perfil estilo Instagram adaptado ao casal (🔒 vitor.e.lenara, contadores
reais sem seguidores falsos, bio editável sincronizada, pill de música
ambiente, Editar/Compartilhar perfil, destaques circulares), tela
**Configurações e atividade** com busca (Central de Contas, Editar perfil,
Salvos, Itens arquivados, Sua atividade, Notificações com toggles de sino e
e-mail, Som ambiente, Poesia do dia, Privacidade "só vocês dois", Trocar de
conta, Atualizar app, Sair da conta), menu **•••** do post (Salvar,
Compartilhar, Arquivar, Ocultar curtidas, Desativar comentários, Editar
legenda, Fixar no topo até 3, Excluir) e **carrossel**: publicar várias
fotos de uma vez vira um post só, deslizando com pontinhos indicadores e
contador 1/N (cada foto sincroniza no seu documento, sem estourar o limite
do Firestore).
