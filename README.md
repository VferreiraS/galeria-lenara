# Vitor & Lenara — Galeria 🌻

- 🌐 **Landing:** <https://vferreiras.github.io/galeria-lenara/>
- 🌻 **Galeria (app):** <https://vferreiras.github.io/galeria-lenara/app/>
- 💻 **Repositório:** <https://github.com/VferreiraS/galeria-lenara>

Galeria do casal, inspirada em **Van Gogh e girassóis** (pinturas reais em
domínio público na capa, no fundo e no rodapé), feita para o Android da Lenara:
interface estilo Material, navegação inferior, botão central de publicar, folha
inferior com câmera/galeria, fotos agrupadas por mês, deslizar entre fotos e
favoritas. Dá para publicar **fotos, textos e stories** (foto/vídeo curto, some
em 24h, tela cheia com progresso).

## 100% local, sem servidor

Não há conta, senha nem servidor. Tudo fica **só neste aparelho**
(IndexedDB + service worker), e o app abre e funciona **offline**, tipo o StoK.
Na primeira abertura ele pergunta **“Quem está usando este aparelho?”**
(Vitor ou Lenara) — é só um perfil local, sem senha, para as publicações
saírem com o nome certo. Não é login e não protege o conteúdo.

### Como um vê o que o outro publicou

Como não há servidor, a troca é por arquivo:

1. No celular de quem publicou: **Quem sou eu → 📤 Exportar cópia**
   (gera um arquivo JSON com as fotos comprimidas e os textos, avisando o tamanho).
2. Manda o arquivo para o outro celular (WhatsApp, Bluetooth, e-mail…).
3. No outro celular: **Quem sou eu → 📥 Importar cópia** e escolhe o arquivo.

Importar **junta sem apagar nada e sem duplicar** o que já existe.
Stories não vão na cópia, porque duram só 24 horas.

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
| `app.js` | Perfil local, publicar foto/texto/story, favoritas, busca, exportar/importar cópia |
| `art.js` | Pinturas do Van Gogh embutidas (domínio público, via Wikimedia Commons) |
| `sw.js` | Service worker (app abre sem internet) |
| `manifest.webmanifest` + `icons/` | Instalável como app no Android |
