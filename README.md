# Vitor & Lenara — Galeria 🌻

- 🌐 **Landing:** <https://vferreiras.github.io/galeria-lenara/>
- 🌻 **Galeria (app):** <https://vferreiras.github.io/galeria-lenara/app/>
- 💻 **Repositório:** <https://github.com/VferreiraS/galeria-lenara>

Galeria do casal, inspirada em **Van Gogh e girassóis** (pinturas reais em
domínio público na capa, no fundo e no rodapé), feita para o Android da Lenara:
interface estilo Material, navegação inferior, botão central de publicar, folha
inferior com câmera/galeria, fotos agrupadas por mês, deslizar entre fotos e
favoritas. Dá para publicar **fotos, textos e stories** (foto/vídeo curto, some
em 24h, tela cheia com progresso) e conversar no **chat do casal**.

## Sincronização entre aparelhos (Firebase) — código pronto, falta ligar

O código de sincronização já está no site: **Auth com Google, Firestore,
Storage, chat do casal, fila offline** (publica sem internet e envia ao
voltar a conexão) e atualização em tempo real (`onSnapshot`) de fotos,
textos, stories e chat. **Ainda não está ativo**: falta a configuração
abaixo, feita uma única vez no console do Firebase. Até lá, o app funciona
100% local neste aparelho e avisa “⏳ Sincronização aguarda configuração” —
sem prometer sincronização antes da hora.

> O Claude não tem acesso ao seu console do Firebase; estes passos são
> seus, no navegador, com a sua conta Google. Use um **projeto separado**
> para a galeria — não o projeto do StoK (as regras são um arquivo só por
> projeto; misturar pode derrubar o StoK). Plano gratuito Spark, sem gasto.

### Os 7 passos no console

1. **Criar o projeto:** em <https://console.firebase.google.com>, “Adicionar
   projeto” → nome `galeria-lenara` → pode desativar o Google Analytics.
2. **Registrar o app Web:** no projeto, ícone `</>` (Web) → apelido
   `galeria-lenara` → copie o objeto `firebaseConfig` mostrado.
3. **Colar a configuração:** cole os valores em `firebase-config.js`
   (substituindo os `COLE_AQUI`) e troque `coupleEmails` pelos e-mails
   Google reais do Vitor e da Lenara.
4. **Ligar o login Google:** Authentication → “Começar” → método
   **Google** → ativar. Em Authentication → Configurações → Domínios
   autorizados, adicione `vferreiras.github.io`.
5. **Criar o Firestore:** Firestore Database → “Criar banco de dados” →
   modo de produção → região `southamerica-east1` (São Paulo).
6. **Publicar as regras:** troque os e-mails de exemplo em
   `firestore.rules` e `storage.rules` pelos mesmos e-mails do passo 3 e
   cole cada arquivo na aba **Regras** do Firestore e do Storage
   (Storage → “Começar”, se pedir). Só esses dois e-mails leem/escrevem.
7. **Testar nos dois celulares:** abra o app, **Quem sou eu → Entrar com
   Google para sincronizar** (cada um com seu e-mail), publique uma foto
   num aparelho e veja aparecer no outro; teste também o **Chat**.

Se o Storage pedir plano Blaze no projeto novo, pare e não ative nada pago:
fotos e textos sincronizam pelo Firestore do mesmo jeito em tamanho
reduzido, e a decisão de gastar é só do Vitor.

### Enquanto não configura: troca por arquivo

1. No celular de quem publicou: **Quem sou eu → 📤 Exportar cópia**.
2. Manda o arquivo para o outro celular (WhatsApp, Bluetooth, e-mail…).
3. No outro celular: **Quem sou eu → 📥 Importar cópia**.

Importar **junta sem apagar nada e sem duplicar**. Stories não vão na cópia.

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
| `firebase-config.js` | Configuração do Firebase (colar a real; placeholder = modo local) |
| `firebase-sync.js` | Auth Google, Firestore, Storage, chat e fila offline |
| `firestore.rules` + `storage.rules` | Regras: só os e-mails do casal |
| `art.js` | Pinturas do Van Gogh embutidas (domínio público, via Wikimedia Commons) |
| `sw.js` | Service worker (app abre sem internet) |
| `manifest.webmanifest` + `icons/` | Instalável como app no Android |
