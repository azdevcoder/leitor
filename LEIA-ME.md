# Leitor

Biblioteca e leitor de livros que funciona **100% offline**, sem instalação, sem servidor de banco de dados e sem enviar nada para a internet. Tudo fica no seu computador — os livros são guardados no próprio navegador (IndexedDB).

![formatos](https://img.shields.io/badge/formatos-EPUB%20%C2%B7%20PDF%20%C2%B7%20AZW3%20%C2%B7%20MOBI%20%C2%B7%20FB2%20%C2%B7%20TXT%20%C2%B7%20MD%20%C2%B7%20HTML-2f6f4f)

---

## Como abrir

### Opção 1 — servidor local (recomendado)

Dê um duplo clique em **`servir.bat`**.

Ele sobe um servidor em `http://localhost:8765` e abre o navegador. Fechar a janela preta encerra o servidor.

> Precisa de Python instalado. Se não tiver, use a opção 2.

### Opção 2 — abrir direto

Dê duplo clique em **`index.html`**.

Funciona no Chrome, Edge, Firefox e Brave. Nesse modo o app **não** pode ser "instalado" como aplicativo (PWA), mas todos os recursos de leitura funcionam normalmente.

### Opção 3 — instalar como aplicativo

Abra pela opção 1 e, no Chrome/Edge, clique no ícone de instalação na barra de endereço. O Leitor passa a abrir em janela própria, como um programa.

---

## Formatos suportados

| Formato | Extensões | Como é lido |
|---|---|---|
| EPUB | `.epub` | Renderização nativa com epub.js (paginação, sumário real, capítulos) |
| PDF | `.pdf` | Renderização com pdf.js (zoom, rolagem, inversão para tema escuro) |
| Kindle | `.azw3`, `.azw`, `.mobi`, `.prc` | Parser próprio, escrito em JavaScript — **não precisa do Calibre** |
| FictionBook | `.fb2`, `.fbz` | Conversão para HTML, imagens preservadas |
| Texto | `.txt`, `.text` | Detecção automática de capítulos |
| Markdown | `.md`, `.markdown` | Títulos, listas, código, citações, links |
| HTML | `.html`, `.htm`, `.xhtml` | Sanitizado e renderizado |
| ZIP | `.zip` | Procura um `.fb2` ou um `.epub` dentro |

> Livros com **DRM** (comprados na Amazon, por exemplo) não abrem. O app avisa quando detecta proteção.

---

## Usando

### Adicionar livros

- Botão **Adicionar**, ou
- **Arraste** os arquivos para a janela.

Os livros ficam guardados no navegador. Você pode fechar e abrir o app quantas vezes quiser — a biblioteca continua lá.

> ⚠️ Os dados vivem no armazenamento do navegador. Limpar "dados de sites" apaga a biblioteca. Faça backup dos arquivos originais.

### Biblioteca

- **Busca** por título, autor ou nome do arquivo.
- **Ordenação**: lidos recentemente, adicionados, título, autor.
- **Progresso** aparece como barra sob cada capa; ao passar de 99% o livro é marcado como concluído.
- **Remover**: passe o mouse sobre a capa e clique na lixeira.

### Leitura

Ao abrir um livro, a interface entra no **modo leitura**: as barras somem e sobra só o texto.

| Ação | Atalho |
|---|---|
| Página seguinte | `→` · `PageDown` · `Espaço` |
| Página anterior | `←` · `PageUp` |
| Início / fim | `Home` / `End` |
| Sair do modo leitura | `F` (ou `Esc`, ou clique no texto) |
| Alternar tema | `T` |
| Marcar página | `B` |
| Marcadores | `M` |
| Sumário | `C` |
| Aparência | `A` |
| Voltar à biblioteca | `Esc` (duas vezes) |

Mova o mouse para o topo da tela para a barra reaparecer temporariamente.

### Temas

Quatro temas, trocados pelo botão de tema:

- **Escuro** — fundo `#14161a`, texto suave
- **Preto** — OLED puro, fundo `#000000`
- **Claro** — papel branco
- **Sépia** — papel envelhecido

O tema também é aplicado ao PDF (invertendo as cores) e ao EPUB.

### Aparência do texto

No painel **Aa**:

- Tamanho da fonte, altura da linha
- Margens laterais e verticais
- Largura da coluna de texto
- Família: serifada, sem serifa, monoespaçada
- Modo: **paginado** (virar página) ou **rolagem** (scroll contínuo)

---

## Estrutura do projeto

```
leitor/
├── index.html              página única do app
├── css/app.css             todo o estilo
├── js/
│   ├── db.js               IndexedDB (biblioteca, ajustes)
│   ├── formats.js          detecção de formato e conversores
│   ├── mobi.js             parser AZW3 / MOBI / KF8 (PalmDOC, HUFF/CDIC)
│   ├── reader.js           motores de leitura (HTML, EPUB, PDF) + painéis
│   └── app.js              biblioteca, importação, atalhos
├── vendor/                 bibliotecas vendorizadas (funciona offline)
│   ├── jszip.min.js
│   ├── epub.min.js
│   ├── pdf.min.js
│   └── pdf.worker.min.js
├── icons/icon.svg
├── manifest.webmanifest
├── sw.js                   service worker (cache offline)
├── servir.bat              atalho para subir servidor local
└── _ref/                   documentação de apoio sobre o formato MOBI
```

`_ref/` contém apenas as referências em Python (KindleUnpack) usadas para escrever o parser `mobi.js`. **Não é necessário** para o app funcionar — pode apagar.

---

## Notas técnicas

- Sem dependências de build. Tudo é HTML, CSS e JavaScript clássico — abre com duplo clique.
- As bibliotecas de terceiros (`jszip`, `epub.js`, `pdf.js`) estão dentro de `vendor/` justamente para não depender de CDN.
- O parser MOBI implementa:
  - PalmDB, PalmDOC LZ77 e HUFF/CDIC (com `BigInt` para as janelas de 64 bits)
  - cabeçalhos MOBI 6 e KF8, EXTH (título/autor), *trailing entries*
  - índices INDX/TAGX para reconstruir KF8 a partir de FDST + SKEL + FRAG
  - imagens embutidas como `data:` URLs
  - reescrita de `recindex`, `filepos` e `kindle:embed:` (base32)
- EPUB e PDF são lidos a partir do arquivo original guardado no IndexedDB; MOBI/FB2/TXT/MD/HTML são convertidos para HTML uma única vez, na importação.

---

## Problemas comuns

**O livro não abre.** Verifique se tem DRM. Livros `.azw3`/`.mobi` comprados na Amazon são protegidos e não podem ser lidos.

**A biblioteca sumiu.** O navegador limpou os dados do site. Importe os arquivos novamente.

**O PDF fica lento.** PDFs grandes (mais de 100 MB ou com muitas imagens) podem demorar. O app carrega página por página.

**Tema escuro no PDF deixa as imagens estranhas.** Desligue a opção "Inverter cores do PDF" no painel **Aa**.
