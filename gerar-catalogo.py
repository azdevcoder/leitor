# -*- coding: utf-8 -*-
"""
Gera arquivos/catalogo.json a partir dos livros que estão na pasta arquivos/.
Uso:  python gerar-catalogo.py
Depois: git add arquivos && git commit && git push  (Render/Pages atualizam sozinhos)
"""
import os, json

RAIZ = os.path.dirname(os.path.abspath(__file__))
PASTA = os.path.join(RAIZ, "arquivos")
EXTS = {".epub", ".pdf", ".mobi", ".azw3", ".fb2", ".fbz", ".txt", ".md", ".markdown", ".html", ".htm", ".zip"}


def main():
    os.makedirs(PASTA, exist_ok=True)
    itens = []
    for nome in sorted(os.listdir(PASTA)):
        if nome.startswith(".") or nome.lower() == "catalogo.json":
            continue
        caminho = os.path.join(PASTA, nome)
        if not os.path.isfile(caminho):
            continue
        if os.path.splitext(nome)[1].lower() in EXTS:
            itens.append({"arquivo": nome})
    with open(os.path.join(PASTA, "catalogo.json"), "w", encoding="utf-8") as f:
        json.dump({"livros": itens}, f, ensure_ascii=False, indent=2)
    print("OK:", len(itens), "livro(s) no catalogo")


if __name__ == "__main__":
    main()
