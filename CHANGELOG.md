# CHANGELOG — Galeria Lenara
## v99 (sem bump, ordem do Vitor) — Temporizador + sem APIs de clima/feriados + notificações + leitor de poesia + zoom leve (28/12/2026)
Print do Vitor: comentário com "há 1h" errado. Causa: timeAgo
arredondava (Math.round em cascata) — 31 min já virava "há 1h" e
1h30 virava "há 2h". Agora tempo completado (floor): 31 min =
"há 31 min", 1h30 = "há 1h", 23h59 = "há 23h". Story usa o mesmo
timeAgo (antes "há 0 min" recém-postado). Rótulo não congela mais:
tick de 30s re-renderiza (visível + gate) e assinatura do comentário
inclui o rótulo. ts inválido não vira mais "há NaNd". Spec nova
v100-temporizador. Clima: Open-Meteo removida, céu só pela hora
local + lua local; NASA fica. Feriados: BrasilAPI removida, tabela
local + computus da Páscoa, zero rede. CSP encolheu nos 2 domínios.
Notificações: servidor /api/push ao vivo responde 200 com chave
VAPID pública (existência conferida, valor não exposto); causas
corrigidas no cliente/SW: renotify false substituía aviso do mesmo
tipo em silêncio (agora true) e auto-cura exigia opt-in salvo —
permissão concedida com storage limpo nunca re-inscrevia (agora
re-inscreve; desligar de propósito grava "0" e é respeitado).
Leitor de poesia: não existia TTS; botão Ouvir/Pausar/Continuar no
cartão, voz pt-BR do aparelho, frases em pedaços, sem emoji,
cancela ao trocar de poesia. Zoom um pouquinho menor no celular
(topbar/poesia/grid), alvos de 44px mantidos. Sem bump: aparelho
pode segurar arquivo antigo do cache até o SW atualizar/recarregar.
AMOLED/CSP/só casal intactos.
## v99 — Ferramentas novas auditando (28/12/2026, Demanda nº 4)
Ordem Vitor: "Usar todas as novas ferramentas na Galeria" — ECC
revisando, REA auditando, Playwright+Biome provando qualidade;
demais com veredito honesto (frentes-ferramentas/). ECC: WARNING,
0 crítico/1 HIGH (peso 1ª carga, rodada própria futura). REA 7.2.0:
18 fontes parseadas, sem achado alto. Quality 0 erros; suíte achou
falha determinística real: chamada sem login mostrava "Você saiu da
conta" em vez da orientação (ciclo de sessão encerrava estado erro)
— corrigido: só chamada ativa encerra ao perder sessão. Timeouts
no cliente: Cupido /api/ia 20s e feriados BrasilAPI 8s (fallbacks
locais já existiam). Internos de qualidade/docs fora do deploy
(.vercelignore). IA local (Ollama/OmniRoute/MiniMind) reprovada com
evidência, Invidious só fora do app, clonados/estrelados mapeados
sem instalar. Claude Code plano encerrado; equipe executou,
registrado p/ revisão. AMOLED/CSP/só casal intactos.
## v98 — 3 cortes aprovados (28/12/2026)
Ordem Vitor 00:50: "Faz os 3 cortes recomendados" (decisões que a
v97 registrou sem executar). 1) Botão Compartilhar do perfil fora
(#igShareBtn + handler; compartilhar foto/post/backup mantidos).
2) Login 6 visuais -> 3: ficam Tela cheia (padrão), Tela limpa e
Vidro; Dois lados/Rápida/Ateliê fora (botões, CSS, nomes); estilo
salvo removido migra para Tela cheia e regrava no aparelho.
3) Landing sem a seção de capítulos Guardar/Escrever/Relembrar
(+ link Fotos da nav e CSS órfão) e sem o CTA final repetido
"Entrar na galeria" antes do rodapé (rodapé já não tinha CTA desde
a v97; ficam nav + hero). Altura landing 390px medida antes/depois
no PAINEL frentes-v98. AMOLED único, Google primeiro, Último uso,
só 2 e-mails e CSP intactos. Claude Code plano encerrado; 20
agentes em 5 frentes + montagem, registrado p/ revisão.
## v97 — Poluição visual do app todo + AMOLED único (27/12/2026, Demanda nº 1)
Ordens Vitor 01:38 "Resolva as poluições visuais do app todo!!" e
01:58 "Remova a opção clara do app! Deixe apenas a amoled."
Auditoria 5 frentes (122 achados, prints antes). Removidos duplicados:
#profileBtn invisível, Editar foto/Mensagem do perfil, parceiro no
sub, Entrar/Trocar/Sair da Central, Salvos/Arquivados/Poesia/Ver
notificações das Configurações, Cupido duplicado, "Outra versão",
barra Cancelar do Publicar, código decorativo das animações, CTA do
rodapé da landing. Composer chat 1 linha [＋][campo][🎤/➤] com
GIF/Cupido no menu do ＋; poesia só no cartão/arquivo (fora do
feed/busca); datas só na home; fila de overlays 1 por vez (toast >
chip; saudação some no showcase/gate/perfil, bug IO threshold
corrigido; lua/mover recolhidos); colunas desktop chat 760/feed
700/config 680; #prefBuque legível e interruptor único; aba
"Arquivo" sem corte; perfil enxuto (música 1 linha, destaques
vazios fora); gate partículas atrás dos botões, Usar outra conta/
Sair só com sessão, ajuda enxuta; landing passo 3 Google, mock nav
real, toque 44px; animações seletor com fade, Cupido sem abas
órfãs, Publicar pílula sem cobrir texto, aviso chamada enxuto,
contraste Atender/🎵/📞, toque 44px, overflow 0. AMOLED único:
sem seletor de tema, claro salvo migra (prefs preservadas), login/
landing/manifest pretos, CSP hash do inline atualizado.
Decisões do Vitor registradas e NÃO executadas: remover
Compartilhar, reduzir 6 visuais do login, cortar seções da landing.
Quality 0 erros, suíte completa verde (ver PAINEL). Claude Code
plano encerrado; equipe de montagem fez e registrou p/ revisão.
## v96 — Entrada do vídeo @buzzep.ia: 7 funções (27/12/2026)
Ordem do Vitor: aplicar as 7 funções do vídeo na Galeria. Sem abas
Entrar/Cadastrar (nunca houve cadastro: só os 2 e-mails); Google
primeiro; e-mail vira botão "Continuar com e-mail" (formulário do
link sem senha só abre no toque); menos texto e sem cartão branco
(marca sobre a arte, seletor de visual recolhido na ajuda); arte
full-bleed tela inteira com botões embaixo (visual novo "Tela
cheia" vira o padrão uma vez, os 5 antigos continuam); rodapé
pequeno "Política de privacidade · Termos de uso · versão v96" com
texto honesto no próprio gate; etiqueta "Último uso" no método da
última entrada, gravada só neste aparelho e só após autenticação
validada (google/email). Apple NÃO entrou: não é método ativo no
Firebase Auth do casal e botão falso nunca — ativar exige console
Firebase + conta Apple Developer (decisão/custo do Vitor). Mantidos
céu real/lua/NASA, Ano Novo animado+som, claro/AMOLED, botão
Entrar v78 e a trava dos 2 e-mails. Quality 0 erros, suíte 439
verdes no código final (8 retries por timeout sob carga da VM),
commit 554bd72, deploy dpl_7bBypVJ69GcbmEiFmg7pAYSnMP7D, ao vivo
verificado (internos 404, CSP/noindex intactos). Claude Code
tentado: plano encerrado; Frente 1 + montagem, registrado p/ revisão.
## v95 — Todas as APIs + chamada de voz + IA grátis (26/12/2026)
Ordem do Vitor: "Todos+chamada de voz" e "Adicione IA grátis na v95
também". Céu real Open-Meteo + fase da lua + NASA no login (ceu.js);
feriados BrasilAPI com fallback local (datas.js); GIFs Wikimedia sem
chave + figurinhas locais animadas no chat, GIF animado sem achatar
(gifs.js + patch sendChatPhotos); poesia em voz alta, balançar =
confete, wake lock na virada (sentidos.js); chamada de voz WebRTC
áudio, sinalização Firestore `chamadas`, STUN grátis sem TURN
(chamada.js; regras novas no firestore.rules do repo — publicar no
console é passo manual dele); Cupido IA via api/ia.js serverless
(GEMINI_API_KEY só em variável de ambiente, só os dois e-mails,
fallback local original sem chave). CSP só domínios necessários.
Claude Code tentado: plano encerrado; 20 agentes 6 frentes + montagem.
## v94 — Ano Novo com som (26/12/2026)
Ordem do Vitor: preparar a versão de Ano Novo com HyperFrames e NÃO
publicar; ao vivo segue a v93 sem Natal. Preparação isolada no staging
(~/workspace/galeria-ano-novo-staging, cópia da v93, pasta viva
intocada, ?v=93 mantido — bump v94 só no ato de publicar): ano-novo.js/css
novos (fogos em canvas, contagem regressiva, saudação e interruptor nas
Configurações), integração em app/index.html + precache no sw.js,
hyperframes/ com composição + MP4 de prévia (prévia p/ ele ver, nunca
sobe no deploy), spec quality-tests/v94-ano-novo + prints sintéticos,
PUBLICAR-DEPOIS.md com o passo a passo exato da publicação (allowlist,
bump completo, quality 0 + suíte verde, clone limpo, GitHub, deploy
Vercel fixando o SHA, verificação ao vivo/aparelhos e como desfazer) e
revisao-claude-ano-novo.md. Conferido ao vivo em 26/12: /app/ segue v93
(22× ?v=93, "versão v93" ×2, ano-novo.js/css 404, noindex/CSP intactos).
Publicar é decisão dele (sugestão: 30–31/12). Claude Code tentado: plano
encerrado; 20 agentes 5 frentes + equipe de montagem, registrado p/
revisão.
## v93 — Sem enfeites de Natal (26/12/2026)
Ordem do Vitor: "Volte para a versão sem enfeites de natal".
Removidos por completo os enfeites da v86: natal.js/natal.css
apagados (pisca-pisca, árvore interativa, guirlanda, trenó/renas,
neve, saudação do gate, cartão do feed com presépio/meias/
panetone e interruptor "Natal 🎄" das configurações), link/script
e precache fora, regra morta no styles.css fora. Mantido todo o
resto da v92: AMOLED, buquê de pontinhos, aba de 7 animações
interativas ao toque, correções v90, poesias, login/Entrar/5
estilos. Post de Natal do casal no feed preservado (dado, não
enfeite). Bump v93 consistente. Spec v86 aposentado, novo
v93-sem-natal prova a ausência; quality 0 erros, suíte 339/339.
Claude Code tentado: plano encerrado; 20 agentes 5 frentes +
equipe de montagem, registrado p/ revisão.
## v92 — Animações mais reais + interativas ao toque (25/12/2026)
Ordem do Vitor: usar ferramentas do GitHub p/ deixar as 7 animações
mais reais/iguais aos vídeos + interativas ao toque. Pesquisa GitHub
(frente1): adotadas simplex-noise 4.0.3 (MIT) e canvas-confetti
1.9.4 (ISC), vendorizadas em vendor/ com LICENSES.md+SHA-256, sem
CDN, precache offline; tsParticles/Three/Pixi/regl/p5 rejeitadas
(peso/CSP/licença). Realismo: feixe volumétrico ASCII c/ ruído,
fogos em casca Fibonacci+glow+fumaça+crackle+cabos, pétalas Bézier
com gradiente, lavanda com overshoot, onda com ruído/reflexo/
ondulação, jardim com grama/nuvens/vaga-lumes do dedo, vinheta+grão
de filme. Toque rico nas 7: tap interage (fogo onde tocar, pétalas
confetti), arrastar devagar mexe na cena (vento/sequência de fogos/
ondulação), segurar carrega/reúne/acelera, deslize rápido troca,
gesto nos chips não troca. 20 agentes 5 frentes + montagem até o
fim; Claude plano encerrado, registrado p/ revisão.
## v91 — Aba só de animações (25/12/2026)
Ordem do Vitor: as animações enviadas no Instagram na mesma aba do
buquê, idênticas aos vídeos. 7 reels inspecionados pelo conector e
cada efeito recriado com código próprio (animacoes.js/css novos,
sem vídeo/áudio/arte/código de terceiros; música/título/letreiro
com copyright viraram "Para Lenara"/"V & L"): buquê de girassóis
(existente), quarto ASCII marrom com janela em arco e frame NNN/283,
fogos dourados sobre ponte refletida na água, buquês que florescem
(rosas/peônias/girassóis/lavanda/tulipas/misto) com pétalas e frase
grande, buquê de lavanda de partículas com papel lilás e laço, onda
branca de partículas que vira montanhas/lua/lago/barquinho e estrada
entre pinheiros, jardim do pôr-do-sol à noite com vaga-lumes
formando corações e "para você". Seletor em chips no rodapé da tela
cheia, deslizar/setas trocam, toque interage, ↻ repete, Esc fecha,
reduced-motion = quadro final estático, pausa com aba oculta,
DPR adaptativo. Fora da aba nada muda (lição v90). Feito pelos 20 +
equipe de montagem (Claude plano encerrado), registrado p/ revisão.
## v90 — Correções visuais, todos os erros do app (25/12/2026)
Print iPhone do Vitor + varredura dos 20 agentes em todas as telas,
claro e escuro/AMOLED: post de texto/poesia legível nos dois temas
(era creme sobre creme no escuro), buquê e neve atrás do conteúdo
(nunca sobre texto/foto), topo sem guirlanda/pisca duplicados nem
sino sobre o pisca, toast de backup curto/discreto que some no toque,
nav não cobre chat/composer/config, gate ajuda legível, story sem
sobreposição, alvos 44px, foco/placeholder legíveis. Testes de
contraste v90 na suíte.

## v89 — Canvas do buquê em tela cheia (25/12/2026)
Fechamento/verificação da v88 achou o canvas ambiente preso em
300×150 no canto (sem width/height no CSS, clientWidth intrínseco):
a animação não cobria o app todo. buque.css ganha width/height
100% no #buqueCanvas + teste de caixa em tela cheia. Quality 0
erros, suíte completa verde antes de republicar.

## v88 — Buquê de pontinhos no app todo (24/12/2026)
Ordem do Vitor: "Quero que o app todo tenha EXATAMENTE ESSA
ANIMAÇÃO" (buquê de girassóis só de pontinhos brilhantes do vídeo de
referência). Camada ambiente de partículas em todas as telas
(entrada, feed, perfil, chat, poesias), girassóis florescendo um a
um, caules/folhas/laço de pontinhos, pétalas caindo, loop 16s,
pointer-events none, temas claro/escuro, interruptor "Buquê de
pontinhos 🌻" em Configurações > Tema (ligado por padrão).
Botão 🌻 na topbar abre a tela cheia especial: fundo preto, etiqueta
"Para Lenara", frases em sequência, código rolando, toque solta
pétalas, ↻ repete, Esc fecha. Reduced-motion = quadro estático,
pausa com aba oculta, ~30fps, DPR/partículas adaptativos.
buque.css/js novos no precache. Feito pelos 20 (Claude plano
encerrado), registrado p/ revisão.

## v87 — AMOLED (24/12/2026)
Ordem do Vitor: "Deixe o site AMOLED". Tema escuro em preto puro
#000 (fundo/gate/feed/topbar/nav/painéis), elevação por degraus
#0a0a0a/#111/#1a1a1a + borda creme translúcida, landing também
preta (halo Van Gogh discreto no topo), theme-color #000000 no
escuro e na landing (hash CSP do script inline atualizado nos 3
lugares), Natal suavizado sobre o preto (neve/luz-min), girassóis
mais discretos. Claro inalterado; manifest mantém splash #232325
(casa com o ícone). Feito pelos 20 + equipe de montagem (Claude no
plano encerrado), registrado p/ revisão.

## v86 — Versão Natal (24/12/2026)
Pisca-pisca pelo app (topo/gate/topbar/nav), árvore de Natal
interativa (toque acende/apaga + estrelinhas), guirlanda, trenó do
Papai Noel com renas, neve leve, saudação no gate e cartão no feed
com presépio, meias, presentes, sino e panetone — Natal brasileiro
com girassóis Van Gogh. Interruptor "Natal 🎄" em Configurações >
Tema da galeria (ligado por padrão, salvo no aparelho, reversível).
Reduced-motion parado, pausa com modal/aba oculta. natal.css/js
novos no precache. Feito pelos 20 + equipe de montagem (Claude no
plano encerrado), registrado p/ revisão.

## v85 — Importação endurecida (24/12/2026)
Revisão cibersegurança: papel derivado da sessão Auth verificada,
busca não revela a linha, transação create-only, datas exatas e
contíguas, author/caption/timestamps forçados, hash+confirmação.

## v84 — Importar poesias por arquivo (24/12/2026)
Rota escondida nas Configurações, só visível para o Vitor logado:
upload do poesias-payload.json (fora do deploy), validação de 365,
escrita create-only idempotente e resultado na tela.

## v83 — poesia futura fora de atividade/configurações (24/12/2026)
Complemento da v82: renderActivity/openCfg também filtram poesia futura.

## v82 — Poesia do dia atualiza sozinha (24/12/2026)
Correção: cartão ficou na poesia de 21/12 porque publicar a do dia
dependia de sessão manual da rotina das 06:20 (22–23/12 só e-mail).
Agora listener próprio por id poesia-AAAA-MM-DD fora da janela de
300 e as 365 pré-publicadas uma única vez (createdAt fixo no
passado, sem notificação, futura nunca aparece na tela; só o casal
lê pelas regras). Cartão vira todo dia sem sessão manual.
## v81 — Logo dourada premium (23/12/2026)
Nova logo escolhida pelo Vitor: girassol em linha dourada dentro de
círculo sobre fundo quase preto. Ícones do app (192/512/maskable com
zona segura/apple-touch 180) e favicon regenerados da arte nova;
logo também no medalhão do gate, no header do app e na landing.
Splash do manifest no preto da logo (#232325) para fundir com o
ícone; tema azul-noite da interface inalterado. Nome do app, login
e conteúdo do casal sem mudança.

## v80 — 5 visuais da entrada + efeito líquido (23/12/2026)
Ordem do Vitor a partir de 2 vídeos: Split/Minimal/Glass/Social/Creative
+ liquid. Seletor "Visual da entrada" no gate (Dois lados, Tela limpa,
Vidro, Rápida, Ateliê), escolha salva no aparelho; troca de estilo e
Plano B com painel líquido de borda ondulando e fase aleatória;
reduced-motion sem animação. Acesso inalterado (Google real, Entrar
v78, outra conta, e-mail). Chip de movimento no topo do gate.

## v79 — Missão 1 dos 20 agentes (23/12/2026)
Pesquisa dos 20 em `frentes-20-agentes/missao1-*.md`. Implementado:
cartão "Neste dia", empty states acolhedores, skeleton do feed,
entrada nativa dos cards na rolagem (@supports), selo do ícone com
não-lidas, armazenamento persistente, Trusted Types em Report-Only,
AGENTS.md/CHANGELOG. Adiado com motivo no relatório da missão:
pergunta do dia (schema/sync), foto cheia sob demanda (migração),
WebP WASM (CSP/regras), instalação guiada (teste nos aparelhos).

## v78 — Botão Entrar (23/12/2026)
Com sessão salva o app não abre sozinho: gate com "Entrar 🌻".

## v77 — Girassóis (23/12/2026)
Estrelas fora: girassóis em parallax que se movimentam com o celular.

## v76 — Correções missão 20 agentes + navegação real (23/12/2026)
