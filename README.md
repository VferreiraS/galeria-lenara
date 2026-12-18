# Vitor & Lenara — Galeria 🌻

- 🌐 **Site no ar:** <https://vferreiras.github.io/galeria-lenara/>
- 💻 **Repositório:** <https://github.com/VferreiraS/galeria-lenara>

Galeria compartilhada do casal, inspirada em **Van Gogh e girassóis**, feita para o
Android da Lenara (interface estilo Material: navegação inferior, botão central de
publicar, folha inferior com câmera/galeria, fotos agrupadas por mês, deslizar entre
fotos, favoritas). Dá para publicar **fotos, textos e stories** (foto/vídeo curto,
some em 24h, tela cheia com progresso) e **criar conta** no próprio site. Funciona **offline tipo o StoK**: as fotos ficam no aparelho
(IndexedDB + service worker) e sincronizam sozinhas quando a internet volta.

Hospedagem pensada para o **Firebase Hosting do Google (plano grátis Spark)**,
com contas (e-mail+senha ou Google) só para os dois, mídia no Storage e dados no
Firestore, com atualização em tempo real entre os aparelhos.
Sem Firebase configurado, o site roda em **modo local** (só neste aparelho).

> ⚠️ Nenhuma credencial real está neste repositório. O `firebase-config.js` vem
> com placeholders (`COLE_AQUI...`) para você preencher.

## Como publicar (passo a passo curto)

### 1. Criar o projeto no Firebase (grátis)
1. Acesse <https://console.firebase.google.com> e clique em **Adicionar projeto**
   (ex.: `galeria-lenara`). Pode desativar o Google Analytics.
2. No projeto, clique no ícone **`</>`** (Web), dê um nome (ex.: `galeria`) e
   registre o app. Copie o objeto `firebaseConfig` que aparece.
3. Ative os serviços no menu lateral:
   - **Authentication → Começar → E-mail/senha → Ativar** e também **Google → Ativar**.
   - Em **Authentication → Settings → Authorized domains**, adicione
     `vferreiras.github.io` (senão o login Google é recusado).
   - **Firestore Database → Criar banco** (modo produção, região `southamerica-east1` se aparecer).
   - **Storage → Começar** (modo produção).

### 2. Colar a configuração
1. Abra `firebase-config.js` e cole os valores do seu `firebaseConfig`
   no lugar dos `COLE_AQUI...`.
2. No mesmo arquivo, em `GALERIA_ALLOWED_EMAILS`, coloque o e-mail do
   **Vitor** e o da **Lenara** (só vocês dois entram e publicam).
3. Troque os mesmos dois e-mails em `firestore.rules` e `storage.rules`.

> A config do Firebase Web **não é senha** — ela identifica o projeto e pode
> ficar no código. Quem protege as fotos são as regras (só os dois e-mails).
> Mesmo assim, nunca cole senhas, chaves privadas ou contas de serviço aqui.

### 3. Publicar (deploy)
Instale a CLI uma vez e faça login com a sua conta Google:

```bash
npm install -g firebase-tools
firebase login
cd galeria-lenara
firebase use --add        # escolha o projeto que você criou
firebase deploy           # Hosting + regras do Firestore e do Storage
```

No fim, a CLI mostra a URL do site, algo como
`https://galeria-lenara.web.app`. Mande esse link para a Lenara: ela abre no
Android, toca em **Entrar → Criar conta** (nome, quem ela é, e-mail e senha —
ou Google) e já pode publicar fotos, textos e stories também.
Dica: no Chrome do Android, menu **⋮ → Adicionar à tela inicial** instala a
galeria como app.

## Testar localmente (sem publicar nada)

```bash
cd galeria-lenara
python3 -m http.server 8000
# abra http://localhost:8000
```

Sem preencher o `firebase-config.js`, tudo funciona em modo local/offline
neste aparelho. Com a config preenchida, o botão **Entrar** aparece e a
sincronização entre os dois aparelhos passa a valer.

## Arquivos

| Arquivo | O que é |
|---|---|
| `index.html` | Página da galeria |
| `styles.css` | Visual Van Gogh/girassóis + interface Material |
| `app.js` | Contas, publicar foto/texto/story, favoritas, busca, offline, tempo real e sincronização |
| `sw.js` | Service worker (app abre sem internet) |
| `manifest.webmanifest` + `icons/` | Instalável como app no Android |
| `firebase-config.js` | **Você preenche** com a config do seu projeto |
| `firebase.json` | Configuração do Hosting/regras para o deploy |
| `firestore.rules` / `storage.rules` | Só Vitor e Lenara leem e publicam |

## Custos

Plano **Spark (grátis)** do Firebase: Hosting, Auth, Firestore e Storage têm
cota gratuita que aguenta a galeria de vocês com folga. Não precisa do plano
pago nem do Google One/AI Plus para hospedar. Se um dia passar da cota, o
Firebase avisa antes — nada é cobrado sem você ativar o plano pago.
