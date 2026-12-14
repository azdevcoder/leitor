'use strict';
/*
 * Leitor sync — proxy do GitHub.
 *
 * O token do GitHub fica somente na variável de ambiente GH_TOKEN deste
 * serviço (nunca no navegador). Endpoints restritos à pasta arquivos/:
 *   PUT    /api/retrato/:id          grava arquivos/livros/<id>.json
 *   PUT    /api/arquivo/:nome        grava arquivos/<nome> (binário)
 *   DELETE /api/retrato/:id          apaga o retrato (+ arquivo opcional)
 *   GET    /health                   { ok: true }
 */
const http = require('http');

const PORT = process.env.PORT || 8080;
const GH_TOKEN = process.env.GH_TOKEN || '';
const GH_REPO = process.env.GH_REPO || 'azdevcoder/leitor';
const GH_BRANCH = process.env.GH_BRANCH || 'main';
const API = 'https://api.github.com/repos/' + GH_REPO + '/contents/';

const MAX_RETRATO = 32 * 1024 * 1024;
const MAX_ARQUIVO = 110 * 1024 * 1024;

const ALLOWED = [
  'https://leitor-310d.onrender.com',
  'https://azdevcoder.github.io'
];

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const ARQ_RE = /^[^/\\]+\.(epub|pdf|mobi|azw3|fb2|fbz|txt|md|html|htm|zip)$/i;

function corsOrigin(origin) {
  if (!origin) return ALLOWED[0];
  if (ALLOWED.indexOf(origin) >= 0) return origin;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  if (origin === 'null') return 'null';
  return ALLOWED[0];
}

function sendJson(res, status, obj, origin) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin'
  });
  res.end(body);
}

function readBody(req, limit) {
  return new Promise(function (resolve, reject) {
    const chunks = [];
    let total = 0;
    req.on('data', function (c) {
      total += c.length;
      if (total > limit) {
        const e = new Error('arquivo grande demais');
        e.status = 413;
        reject(e);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', function () { resolve(Buffer.concat(chunks)); });
    req.on('error', reject);
  });
}

async function ghFetch(path, opts) {
  const url = API + path.split('/').map(encodeURIComponent).join('/');
  const headers = {
    'Authorization': 'Bearer ' + GH_TOKEN,
    'Accept': 'application/vnd.github+json',
    'User-Agent': 'leitor-sync'
  };
  if (opts && opts.json) headers['Content-Type'] = 'application/json';
  const r = await fetch(url, { method: (opts && opts.method) || 'GET', headers: headers, body: opts && opts.body });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('GitHub ' + r.status);
  return r.json();
}

async function ghSha(path) {
  const j = await ghFetch(path, null);
  return j && j.sha ? j.sha : null;
}

async function ghPut(path, base64, message) {
  const sha = await ghSha(path);
  const body = { message: message, branch: GH_BRANCH, content: base64 };
  if (sha) body.sha = sha;
  const j = await ghFetch(path, { method: 'PUT', json: true, body: JSON.stringify(body) });
  return !!(j && j.content);
}

async function ghDelete(path, message) {
  const sha = await ghSha(path);
  if (!sha) return false;
  await ghFetch(path, {
    method: 'DELETE', json: true,
    body: JSON.stringify({ message: message, branch: GH_BRANCH, sha: sha })
  });
  return true;
}

async function ghGetText(path) {
  const j = await ghFetch(path, null);
  if (!j || !j.content) return null;
  return Buffer.from(j.content.replace(/\n/g, ''), 'base64').toString('utf8');
}

async function lerCatalogo() {
  try {
    const txt = await ghGetText('arquivos/catalogo.json');
    if (!txt) return { versao: 2, livros: [], removidos: [] };
    const c = JSON.parse(txt);
    if (!Array.isArray(c.livros)) c.livros = [];
    if (!Array.isArray(c.removidos)) c.removidos = [];
    return c;
  } catch (e) {
    return { versao: 2, livros: [], removidos: [] };
  }
}

async function salvarCatalogo(cat) {
  cat.versao = 2;
  cat.removidos = (cat.removidos || []).slice(-200);
  const b64 = Buffer.from(JSON.stringify(cat, null, 2), 'utf8').toString('base64');
  return ghPut('arquivos/catalogo.json', b64, 'Leitor sync: catalogo');
}

async function catalogoAposPutRetrato(id, retrato) {
  const cat = await lerCatalogo();
  cat.livros = cat.livros.filter(function (e) { return e.id !== id; });
  const ent = {
    id: id,
    titulo: retrato.title || '',
    formato: retrato.format || '',
    registro: 'livros/' + id + '.json',
    atualizadoEm: retrato.updatedAt || retrato.lastOpened || 0,
    progresso: retrato.progress || 0
  };
  if (retrato._arquivo) ent.arquivo = retrato._arquivo;
  cat.livros.push(ent);
  cat.removidos = (cat.removidos || []).filter(function (r) { return r.id !== id; });
  await salvarCatalogo(cat);
}

async function catalogoAposDelete(id) {
  const cat = await lerCatalogo();
  cat.livros = cat.livros.filter(function (e) { return e.id !== id; });
  cat.removidos = (cat.removidos || []).filter(function (r) { return r.id !== id; });
  cat.removidos.push({ id: id, ts: Date.now() });
  await salvarCatalogo(cat);
}

function validArquivo(nome) {
  return ARQ_RE.test(nome) && nome[0] !== '.' && nome.indexOf('..') < 0;
}

const server = http.createServer(async function (req, res) {
  const origin = corsOrigin(req.headers.origin || '');
  try {
    const u = new URL(req.url, 'http://localhost');
    const path = u.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
        'Vary': 'Origin'
      });
      res.end();
      return;
    }

    if (req.method === 'GET' && path === '/health') {
      sendJson(res, 200, { ok: true, servico: 'leitor-sync' }, origin);
      return;
    }

    if (!GH_TOKEN) {
      sendJson(res, 500, { erro: 'servidor sem GH_TOKEN configurado' }, origin);
      return;
    }

    const mRetrato = path.match(/^\/api\/retrato\/([^/]+)$/);
    const mArquivo = path.match(/^\/api\/arquivo\/([^/]+)$/);

    if (req.method === 'PUT' && mRetrato) {
      const id = decodeURIComponent(mRetrato[1]);
      if (!ID_RE.test(id)) { sendJson(res, 400, { erro: 'id invalido' }, origin); return; }
      const buf = await readBody(req, MAX_RETRATO);
      let retrato;
      try { retrato = JSON.parse(buf.toString('utf8')); } catch (e) {
        sendJson(res, 400, { erro: 'JSON invalido' }, origin); return;
      }
      await ghPut('arquivos/livros/' + id + '.json', buf.toString('base64'), 'Leitor sync: retrato ' + id);
      await catalogoAposPutRetrato(id, retrato);
      sendJson(res, 200, { ok: true }, origin);
      return;
    }

    if (req.method === 'PUT' && mArquivo) {
      const nome = decodeURIComponent(mArquivo[1]);
      if (!validArquivo(nome)) { sendJson(res, 400, { erro: 'nome de arquivo invalido' }, origin); return; }
      const buf = await readBody(req, MAX_ARQUIVO);
      await ghPut('arquivos/' + nome, buf.toString('base64'), 'Leitor sync: arquivo ' + nome);
      sendJson(res, 200, { ok: true }, origin);
      return;
    }

    if (req.method === 'DELETE' && mRetrato) {
      const id = decodeURIComponent(mRetrato[1]);
      if (!ID_RE.test(id)) { sendJson(res, 400, { erro: 'id invalido' }, origin); return; }
      await ghDelete('arquivos/livros/' + id + '.json', 'Leitor sync: remover retrato ' + id);
      const arq = u.searchParams.get('arquivo') || '';
      if (arq && validArquivo(arq)) {
        await ghDelete('arquivos/' + arq, 'Leitor sync: remover arquivo ' + arq);
      }
      await catalogoAposDelete(id);
      sendJson(res, 200, { ok: true }, origin);
      return;
    }

    sendJson(res, 404, { erro: 'rota nao encontrada' }, origin);
  } catch (e) {
    const status = e.status || 502;
    sendJson(res, status, { erro: String(e && e.message ? e.message : e) }, origin);
  }
});

server.listen(PORT, function () {
  console.log('leitor-sync ouvindo na porta ' + PORT + ' (repo ' + GH_REPO + ', token ' + (GH_TOKEN ? 'ok' : 'AUSENTE') + ')');
});
