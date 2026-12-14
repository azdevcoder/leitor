# -*- coding: utf-8 -*-
"""
Regenera arquivos/catalogo.json (v2) a partir de:
  - arquivos/livros/<id>.json : retrato completo de cada livro (metadados,
    progresso, marcadores, anotacoes/comentarios, capa e, nos livros de
    motor HTML, o html/css ja convertidos). Livros EPUB/PDF guardam neste
    retrato o campo _arquivo com o nome do binario na pasta arquivos/.
  - arquivos/<livro> solto    : livro sem retrato — o app importa o arquivo
    na primeira abertura (sem anotacoes restauradas).
Uso:  python gerar-catalogo.py
Depois: git add arquivos && git commit && git push
"""
import os, json

RAIZ = os.path.dirname(os.path.abspath(__file__))
PASTA = os.path.join(RAIZ, "arquivos")
LIVROS = os.path.join(PASTA, "livros")
EXTS = {".epub", ".pdf", ".mobi", ".azw3", ".fb2", ".fbz", ".txt", ".md", ".markdown", ".html", ".htm", ".zip"}


def main():
    os.makedirs(LIVROS, exist_ok=True)
    entradas = []
    referenciados = set()
    if os.path.isdir(LIVROS):
        for nome in sorted(os.listdir(LIVROS)):
            if not nome.lower().endswith(".json"):
                continue
            try:
                with open(os.path.join(LIVROS, nome), encoding="utf-8") as f:
                    rec = json.load(f)
            except Exception:
                continue
            e = {
                "id": rec.get("id") or nome[:-5],
                "titulo": rec.get("title") or "",
                "formato": rec.get("format") or "",
                "registro": "livros/" + nome,
                "atualizadoEm": rec.get("updatedAt") or rec.get("lastOpened") or 0,
                "progresso": rec.get("progress") or 0,
            }
            if rec.get("_arquivo"):
                e["arquivo"] = rec["_arquivo"]
                referenciados.add(rec["_arquivo"])
            entradas.append(e)
    for nome in sorted(os.listdir(PASTA)):
        caminho = os.path.join(PASTA, nome)
        if not os.path.isfile(caminho) or nome.lower() == "catalogo.json" or nome in referenciados:
            continue
        if os.path.splitext(nome)[1].lower() in EXTS:
            entradas.append({"arquivo": nome})
    removidos = []
    cat_path = os.path.join(PASTA, "catalogo.json")
    if os.path.exists(cat_path):
        try:
            with open(cat_path, encoding="utf-8") as f:
                removidos = json.load(f).get("removidos") or []
        except Exception:
            removidos = []
    with open(cat_path, "w", encoding="utf-8") as f:
        json.dump({"versao": 2, "livros": entradas, "removidos": removidos}, f, ensure_ascii=False, indent=2)
    print("OK:", len(entradas), "livro(s) no catalogo")


if __name__ == "__main__":
    main()
