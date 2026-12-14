/* ====================================================================== *
 *  Leitor — aplicação: biblioteca, importação, temas, atalhos
 * ====================================================================== */
(function () {
  'use strict';

  var L = (window.L = window.L || {});
  var $ = function (id) { return document.getElementById(id); };

  var THEMES = ['dark', 'black', 'light', 'sepia'];
  var THEME_COLOR = { dark: '#0f1115', black: '#000000', light: '#f6f5f2', sepia: '#efe6d2' };
  var FORMAT_LABEL = {
    epub: 'EPUB', pdf: 'PDF', azw3: 'AZW3', mobi: 'MOBI',
    fb2: 'FB2', fbz: 'FB2', txt: 'TXT', md: 'MD', html: 'HTML'
  };

  var state = {
    books: [],
    filter: '',
    sort: 'recent',
    theme: 'dark',
    settings: {},
    current: null,
    urls: [],
    dragDepth: 0,
    peekTimer: null
  };

  /* ------------------------------------------------------------------ *
   *  Utilidades
   * ------------------------------------------------------------------ */

  function readBuffer(file) {
    if (file.arrayBuffer) return file.arrayBuffer();
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(fr.error || new Error('Falha ao ler o arquivo')); };
      fr.readAsArrayBuffer(file);
    });
  }

  function baseTitle(name) {
    return String(name || '')
      .replace(/\.[^.]+$/, '')
      .replace(/[_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function formatBytes(n) {
    if (!n) return '0 KB';
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1).replace('.', ',') + ' MB';
    return (n / 1073741824).toFixed(2).replace('.', ',') + ' GB';
  }

  function revokeUrls() {
    state.urls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) { } });
    state.urls = [];
  }

  function toast(msg) {
    if (L.reader && L.reader.toast) L.reader.toast(msg);
  }

  function newId() {
    return 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  /* ------------------------------------------------------------------ *
   *  Tema
   * ------------------------------------------------------------------ */

  function applyTheme(t) {
    if (THEMES.indexOf(t) < 0) t = 'dark';
    state.theme = t;
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem('leitor-theme', t); } catch (e) { }
    var tc = document.querySelector('meta[name="theme-color"]');
    if (tc) tc.setAttribute('content', THEME_COLOR[t] || '#0f1115');
    if (L.db) L.db.setSetting('theme', t);
    var inReader = $('view-reader') && $('view-reader').classList.contains('active');
    if (inReader && L.reader && L.reader.setTheme) L.reader.setTheme(t);
  }

  function cycleTheme() {
    var i = THEMES.indexOf(state.theme);
    var next = THEMES[(i + 1) % THEMES.length];
    applyTheme(next);
    toast('Tema: ' + ({ dark: 'Escuro', black: 'Preto', light: 'Claro', sepia: 'Sépia' })[next]);
  }

  /* ------------------------------------------------------------------ *
   *  Extração de metadados: EPUB / PDF / ZIP
   * ------------------------------------------------------------------ */

  /* Metadados do EPUB lidos direto do ZIP (container.xml → OPF) com JSZip:
   * mais confiável que o book.coverUrl() do epub.js para este app. */
  function epubMeta(buf, fallbackTitle) {
    return new Promise(function (resolve) {
      var res = { title: fallbackTitle, author: '', coverBlob: null };
      var done = false;
      function finish() {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(res);
      }
      var timer = setTimeout(finish, 8000);
      if (!window.JSZip) { finish(); return; }

      function localText(doc, local) {
        var all = doc.getElementsByTagName('*');
        for (var i = 0; i < all.length; i++) {
          if (all[i].localName === local) {
            var t = (all[i].textContent || '').replace(/\s+/g, ' ').trim();
            if (t) return t;
          }
        }
        return '';
      }

      function resolveHref(dir, href) {
        try { href = decodeURIComponent(href); } catch (e) { }
        var parts = (dir + href).split('/');
        var out = [];
        for (var i = 0; i < parts.length; i++) {
          if (parts[i] === '..') out.pop();
          else if (parts[i] !== '.' && parts[i] !== '') out.push(parts[i]);
        }
        return out.join('/');
      }

      JSZip.loadAsync(buf).then(function (zip) {
        var cont = zip.file('META-INF/container.xml');
        if (!cont) return null;
        return cont.async('string').then(function (xml) {
          var doc = new DOMParser().parseFromString(xml, 'application/xml');
          var rf = doc.getElementsByTagName('rootfile')[0];
          var opfPath = rf ? (rf.getAttribute('full-path') || '') : '';
          if (!opfPath) return null;
          var opfFile = zip.file(opfPath);
          if (!opfFile) return null;
          var dir = opfPath.replace(/[^\/]*$/, '');
          return opfFile.async('string').then(function (opfXml) {
            var odoc = new DOMParser().parseFromString(opfXml, 'application/xml');
            res.title = localText(odoc, 'title') || fallbackTitle;
            res.author = localText(odoc, 'creator') || '';

            var items = odoc.getElementsByTagName('item');
            var byId = {};
            var coverItem = null;
            for (var i = 0; i < items.length; i++) {
              byId[items[i].getAttribute('id')] = items[i];
              var props = items[i].getAttribute('properties') || '';
              if (props.split(/\s+/).indexOf('cover-image') >= 0) coverItem = items[i];
            }
            if (!coverItem && byId['cover']) coverItem = byId['cover'];
            if (!coverItem) {
              var metas = odoc.getElementsByTagName('meta');
              for (var j = 0; j < metas.length; j++) {
                if ((metas[j].getAttribute('name') || '').toLowerCase() === 'cover') {
                  coverItem = byId[metas[j].getAttribute('content')] || null;
                  if (coverItem) break;
                }
              }
            }
            if (!coverItem) {
              for (var k = 0; k < items.length; k++) {
                var h = items[k].getAttribute('href') || '';
                var mt = items[k].getAttribute('media-type') || '';
                if (/cover/i.test(h) && /^image\//.test(mt)) { coverItem = items[k]; break; }
              }
            }
            if (!coverItem) return null;
            var path = resolveHref(dir, coverItem.getAttribute('href') || '');
            var f = zip.file(path);
            if (!f) {
              var base = path.split('/').pop().toLowerCase();
              zip.forEach(function (p, entry) {
                if (!f && p.toLowerCase().endsWith(base)) f = entry;
              });
            }
            if (!f) return null;
            return f.async('blob').then(function (blob) {
              if (blob && blob.size) res.coverBlob = blob;
            });
          });
        });
      }).catch(function () { }).then(finish);
    });
  }

  function pdfMeta(u8, fallbackTitle) {
    return new Promise(function (resolve) {
      var res = { title: fallbackTitle, author: '', coverBlob: null, pages: 0 };
      var done = false;
      function finish() {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(res);
      }
      var timer = setTimeout(finish, 8000);
      if (!window.pdfjsLib) { finish(); return; }
      try {
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
      } catch (e) { }
      var task;
      try {
        task = pdfjsLib.getDocument({ data: u8 });
      } catch (e) { finish(); return; }
      task.promise.then(function (doc) {
        res.pages = doc.numPages || 0;
        var metaP = doc.getMetadata().catch(function () { return null; });
        return metaP.then(function (md) {
          var info = md && md.info;
          if (info) {
            if (info.Title) res.title = String(info.Title).trim() || fallbackTitle;
            if (info.Author) res.author = String(info.Author).trim();
          }
          return doc.getPage(1);
        }).then(function (page) {
          var vp = page.getViewport({ scale: 1 });
          var scale = 320 / Math.max(1, vp.width);
          var v2 = page.getViewport({ scale: scale });
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(v2.width));
          c.height = Math.max(1, Math.round(v2.height));
          var ctx = c.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, c.width, c.height);
          return page.render({ canvasContext: ctx, viewport: v2 }).promise.then(function () {
            return new Promise(function (r) {
              try {
                c.toBlob(function (blob) {
                  if (blob) res.coverBlob = blob;
                  r();
                }, 'image/jpeg', 0.82);
              } catch (e) { r(); }
            });
          });
        }).catch(function () { }).then(function () {
          try { doc.destroy(); } catch (e) { }
        });
      }).catch(function () { }).then(finish);
    });
  }

  function unzipBook(u8) {
    return JSZip.loadAsync(u8).then(function (zip) {
      var fb2Name = null;
      zip.forEach(function (path, f) {
        if (!f.dir && /\.fb2$/i.test(path) && !fb2Name) fb2Name = path;
      });
      if (fb2Name) {
        return zip.file(fb2Name).async('uint8array').then(function (data) {
          return { kind: 'fb2', data: data };
        });
      }
      var mt = zip.file('mimetype');
      if (mt) {
        return mt.async('string').then(function (t) {
          if (t && t.indexOf('epub') >= 0) return { kind: 'epub' };
          return null;
        });
      }
      return null;
    });
  }

  /* ------------------------------------------------------------------ *
   *  Importação
   * ------------------------------------------------------------------ */

  function importFile(file) {
    var rec = {
      id: newId(),
      title: baseTitle(file.name),
      author: '',
      format: 'txt',
      fileName: file.name,
      size: file.size || 0,
      addedAt: Date.now(),
      lastOpened: 0,
      progress: 0,
      lastLocation: null,
      bookmarks: [],
      meta: {}
    };

    return readBuffer(file).then(function (buf) {
      var fmt = L.formats.detect(file.name, new Uint8Array(buf, 0, Math.min(buf.byteLength, 1024)));
      rec.format = fmt;

      if (fmt === 'epub') {
        rec.fileBlob = new Blob([buf], { type: 'application/epub+zip' });
        return epubMeta(buf.slice(0), rec.title).then(function (m) {
          rec.title = m.title || rec.title;
          rec.author = m.author || '';
          if (m.coverBlob) rec.coverBlob = m.coverBlob;
          return rec;
        });
      }

      if (fmt === 'pdf') {
        rec.fileBlob = new Blob([buf], { type: 'application/pdf' });
        return pdfMeta(new Uint8Array(buf.slice(0)), rec.title).then(function (m) {
          rec.title = m.title || rec.title;
          rec.author = m.author || '';
          if (m.coverBlob) rec.coverBlob = m.coverBlob;
          rec.meta.pages = m.pages || 0;
          return rec;
        });
      }

      if (fmt === 'mobi' || fmt === 'azw3') {
        var p;
        try {
          p = L.mobi.parse(buf);
        } catch (e) {
          throw new Error('não foi possível interpretar o arquivo (' + (e && e.message ? e.message : 'formato inválido') + ')');
        }
        rec.html = p.body || '';
        rec.css = p.css || '';
        if (!rec.html) throw new Error('nenhum texto encontrado no arquivo');
        if (p.title) rec.title = p.title;
        if (p.author) rec.author = p.author;
        if (p.cover) rec.cover = p.cover;
        return rec;
      }

      if (fmt === 'fb2') {
        var f = L.formats.fromFb2(new Uint8Array(buf));
        rec.html = f.body; rec.css = f.css || '';
        if (f.title) rec.title = f.title;
        if (f.author) rec.author = f.author;
        if (f.cover) rec.cover = f.cover;
        return rec;
      }

      if (fmt === 'fbz' || fmt === 'zip') {
        return unzipBook(new Uint8Array(buf)).then(function (out) {
          if (!out) throw new Error('arquivo ZIP sem EPUB ou FB2 reconhecível');
          if (out.kind === 'epub') {
            rec.format = 'epub';
            rec.fileBlob = new Blob([buf], { type: 'application/epub+zip' });
            return epubMeta(buf.slice(0), rec.title).then(function (m) {
              rec.title = m.title || rec.title;
              rec.author = m.author || '';
              if (m.coverBlob) rec.coverBlob = m.coverBlob;
              return rec;
            });
          }
          var fb = L.formats.fromFb2(out.data);
          rec.format = 'fbz';
          rec.html = fb.body; rec.css = fb.css || '';
          if (fb.title) rec.title = fb.title;
          if (fb.author) rec.author = fb.author;
          if (fb.cover) rec.cover = fb.cover;
          return rec;
        });
      }

      if (fmt === 'md') {
        var md = L.formats.fromMarkdown(new Uint8Array(buf));
        rec.html = md.body; rec.css = md.css || '';
        if (md.title) rec.title = md.title;
        return rec;
      }

      if (fmt === 'html') {
        var h = L.formats.fromHtml(new Uint8Array(buf));
        rec.html = h.body; rec.css = h.css || '';
        if (h.title) rec.title = h.title;
        var hc = firstDataImage(rec.html);
        if (hc) rec.cover = hc;
        return rec;
      }

      // txt (padrão)
      rec.format = 'txt';
      var t = L.formats.fromTxt(new Uint8Array(buf));
      rec.html = t.body; rec.css = t.css || '';
      if (t.title) rec.title = t.title;
      return rec;
    }).then(function (book) {
      if (!book.title) book.title = baseTitle(file.name) || 'Sem título';
      return L.db.put(book).then(function () { return book; });
    });
  }

  function importFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return Promise.resolve();
    var ok = 0;
    var errs = [];

    showBusy('Importando…');
    var chain = Promise.resolve();
    files.forEach(function (file, i) {
      chain = chain.then(function () {
        setBusyText('Importando ' + (i + 1) + ' de ' + files.length + ' — ' + file.name);
        return new Promise(function (r) { setTimeout(r, 0); }).then(function () {
          return importFile(file);
        }).then(function (book) {
          ok++;
          state.books.unshift(book);
          renderLibrary();
        }).catch(function (e) {
          errs.push(file.name + ': ' + (e && e.message ? e.message : 'erro ao importar'));
        });
      });
    });

    return chain.then(function () {
      hideBusy();
      return L.db.all();
    }).then(function (all) {
      state.books = all || [];
      renderLibrary();
      updateUsage();
      if (ok) toast(ok === 1 ? 'Livro adicionado à biblioteca' : ok + ' livros adicionados');
      if (errs.length) {
        console.warn('Falhas na importação:\n' + errs.join('\n'));
        toast(errs.length === 1 ? 'Falha: ' + errs[0] : errs.length + ' arquivos falharam (veja o console)');
      }
    });
  }

  /* ------------------------------------------------------------------ *
   *  Biblioteca — renderização
   * ------------------------------------------------------------------ */

  function sortBooks(list) {
    var s = state.sort;
    return list.slice().sort(function (a, b) {
      if (s === 'title') {
        return String(a.title || '').localeCompare(String(b.title || ''), 'pt-BR', { sensitivity: 'base' });
      }
      if (s === 'author') {
        return String(a.author || 'zzz').localeCompare(String(b.author || 'zzz'), 'pt-BR', { sensitivity: 'base' }) ||
          String(a.title || '').localeCompare(String(b.title || ''), 'pt-BR', { sensitivity: 'base' });
      }
      if (s === 'added') return (b.addedAt || 0) - (a.addedAt || 0);
      return (b.lastOpened || b.addedAt || 0) - (a.lastOpened || a.addedAt || 0);
    });
  }

  /* Primeira imagem embutida (data:) razoavelmente grande do HTML do livro —
   * usada como capa de livros importados antes da extração de capa. */
  function firstDataImage(html) {
    var re = /<img[^>]+src="(data:image\/[^"]+)"/gi;
    var m;
    var s = String(html || '');
    while ((m = re.exec(s))) {
      var url = m[1].split('?')[0];
      if (url.length >= 2000) return url;
    }
    return '';
  }

  function placeholder(b) {
    var d = document.createElement('div');
    d.className = 'ph-in';
    var t = document.createElement('span');
    t.className = 'ph-fmt';
    t.textContent = FORMAT_LABEL[b.format] || 'LIVRO';
    var n = document.createElement('span');
    n.className = 'ph-title';
    n.textContent = b.title || '';
    d.appendChild(t);
    d.appendChild(n);
    return d;
  }

  function bookCard(b) {
    var card = document.createElement('article');
    card.className = 'book';
    card.tabIndex = 0;
    card.dataset.id = b.id;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', (b.title || 'Livro') + (b.author ? ', ' + b.author : ''));

    var cover = document.createElement('div');
    cover.className = 'cover';

    function showPlaceholder() {
      cover.classList.add('ph', 'ph-' + (b.format || 'txt'));
      cover.appendChild(placeholder(b));
    }
    function showImg(src, isBlob) {
      var img = document.createElement('img');
      if (isBlob) {
        var u = URL.createObjectURL(src);
        state.urls.push(u);
        img.src = u;
      } else {
        img.src = src;
      }
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.addEventListener('error', function () {
        if (img.parentNode) img.parentNode.removeChild(img);
        showPlaceholder();
      });
      cover.appendChild(img);
    }

    if (b.coverBlob) showImg(b.coverBlob, true);
    else if (b.cover) showImg(b.cover, false);
    else {
      var legacy = firstDataImage(b.html);
      if (legacy) showImg(legacy, false);
      else showPlaceholder();
    }

    var badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = FORMAT_LABEL[b.format] || String(b.format || '').toUpperCase();
    cover.appendChild(badge);

    var del = document.createElement('button');
    del.type = 'button';
    del.className = 'del';
    del.title = 'Remover da biblioteca';
    del.setAttribute('aria-label', 'Remover ' + (b.title || 'livro'));
    del.innerHTML = '<svg class="ico"><use href="#i-trash"/></svg>';
    del.addEventListener('click', function (ev) {
      ev.stopPropagation();
      removeBook(b);
    });
    cover.appendChild(del);

    var meta = document.createElement('div');
    meta.className = 'meta';

    var h = document.createElement('h3');
    h.className = 'b-title';
    h.textContent = b.title || b.fileName || 'Sem título';
    h.title = h.textContent;

    var a = document.createElement('p');
    a.className = 'b-author';
    a.textContent = b.author || '—';

    meta.appendChild(h);
    meta.appendChild(a);

    var pct = Math.round((b.progress || 0) * 100);
    if (pct > 0) {
      var prog = document.createElement('div');
      prog.className = 'b-prog';
      var bar = document.createElement('i');
      bar.style.width = Math.max(2, Math.min(100, pct)) + '%';
      prog.appendChild(bar);
      meta.appendChild(prog);

      var lbl = document.createElement('span');
      lbl.className = 'b-pct';
      lbl.textContent = pct >= 99 ? 'Concluído' : pct + '%';
      meta.appendChild(lbl);
      if (pct >= 99) card.classList.add('done');
    }

    card.appendChild(cover);
    card.appendChild(meta);

    card.addEventListener('click', function () { openBook(b); });
    card.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        openBook(b);
      } else if (ev.key === 'Delete') {
        ev.preventDefault();
        removeBook(b);
      }
    });

    return card;
  }

  function renderLibrary() {
    var shelf = $('shelf');
    var empty = $('empty');
    var count = $('lib-count');
    if (!shelf) return;

    revokeUrls();
    shelf.innerHTML = '';

    var q = state.filter.trim().toLowerCase();
    var list = state.books.filter(function (b) {
      if (!q) return true;
      return ((b.title || '') + ' ' + (b.author || '') + ' ' + (b.fileName || '')).toLowerCase().indexOf(q) >= 0;
    });
    list = sortBooks(list);

    var frag = document.createDocumentFragment();
    list.forEach(function (b) { frag.appendChild(bookCard(b)); });
    shelf.appendChild(frag);

    if (count) {
      var n = state.books.length;
      count.textContent = n === 0 ? 'Sua biblioteca está vazia'
        : n === 1 ? '1 livro na biblioteca'
          : n + ' livros na biblioteca';
    }

    if (empty) {
      if (state.books.length === 0) {
        empty.hidden = false;
        empty.innerHTML =
          '<div class="empty-ico"><svg class="ico"><use href="#i-book"/></svg></div>' +
          '<h2>Sua biblioteca está vazia</h2>' +
          '<p>Adicione arquivos <b>EPUB</b>, <b>PDF</b>, <b>MOBI</b>, <b>AZW3</b>, <b>FB2</b>, <b>TXT</b>, <b>Markdown</b> ou <b>HTML</b>.<br>Eles ficam guardados só neste navegador — nada é enviado para a internet.</p>' +
          '<button class="btn primary" type="button" data-action="add">' +
          '<svg class="ico"><use href="#i-plus"/></svg> Adicionar livros</button>' +
          '<p class="hint">Você também pode arrastar e soltar os arquivos aqui.</p>';
        var b = empty.querySelector('[data-action="add"]');
        if (b) b.addEventListener('click', function () { $('file-input').click(); });
      } else if (list.length === 0) {
        empty.hidden = false;
        empty.innerHTML =
          '<div class="empty-ico"><svg class="ico"><use href="#i-search"/></svg></div>' +
          '<h2>Nenhum resultado</h2>' +
          '<p>Nenhum livro corresponde a “' + L.formats.esc(state.filter.trim()) + '”.</p>';
      } else {
        empty.hidden = true;
        empty.innerHTML = '';
      }
    }
  }

  function updateUsage() {
    var el = $('usage');
    if (!el) return;
    var total = 0;
    state.books.forEach(function (b) { total += b.size || 0; });
    var txt = state.books.length
      ? 'Biblioteca: ' + formatBytes(total) + ' em arquivos'
      : 'Armazenamento local do navegador';
    el.textContent = txt;
  }

  function removeBook(b) {
    if (!confirm('Remover “' + (b.title || b.fileName || 'livro') + '” da biblioteca?')) return;
    L.db.del(b.id).then(function () {
      addTombstone(b.id, b.fileBlob ? (b.fileName || '') : '');
      return L.db.all();
    }).then(function (all) {
      state.books = all || [];
      renderLibrary();
      updateUsage();
      toast('Livro removido');
      if (ghToken()) syncBiblioteca(false);
    });
  }

  /* ------------------------------------------------------------------ *
   *  Leitor — abrir / fechar / controles
   * ------------------------------------------------------------------ */

  function openBook(book) {
    var lib = $('view-library');
    var rd = $('view-reader');
    if (!lib || !rd) return;

    state.current = book;
    document.body.classList.remove('reading');
    document.body.classList.remove('peek');

    return L.db.settings().then(function (st) {
      state.settings = st || {};
      if (state.settings.theme) applyTheme(state.settings.theme);

      lib.classList.remove('active');
      rd.classList.add('active');
      window.scrollTo(0, 0);

      var settings = state.settings.reader || {};
      return L.reader.open(book, settings, state.theme, function () { });
    }).catch(function (e) {
      console.error(e);
      toast('Não foi possível abrir o livro');
      closeReader();
    });
  }

  function closeReader() {
    try { L.reader.close(); } catch (e) { }
    document.body.classList.remove('reading');
    document.body.classList.remove('peek');
    var lib = $('view-library');
    var rd = $('view-reader');
    if (rd) rd.classList.remove('active');
    if (lib) lib.classList.add('active');
    state.current = null;
    L.db.all().then(function (all) {
      state.books = all || [];
      renderLibrary();
      updateUsage();
    });
  }

  function toggleReading(force) {
    var on = typeof force === 'boolean' ? force : !document.body.classList.contains('reading');
    if (on) {
      L.reader.closePanel();
      document.body.classList.remove('peek');
      document.body.classList.add('reading');
    } else {
      document.body.classList.remove('peek');
      document.body.classList.remove('reading');
    }
  }

  function toggleFullscreen() {
    var el = $('view-reader');
    if (!el) return;
    var active = document.fullscreenElement || document.webkitFullscreenElement;
    try {
      if (!active) {
        var fn = el.requestFullscreen || el.webkitRequestFullscreen;
        if (fn) {
          var p = fn.call(el);
          if (p && p.catch) p.catch(function () { });
        }
      } else {
        var ex = document.exitFullscreen || document.webkitExitFullscreen;
        if (ex) {
          var p2 = ex.call(document);
          if (p2 && p2.catch) p2.catch(function () { });
        }
      }
    } catch (e) { }
  }

  function updateFullIcon() {
    var btn = $('rd-full');
    if (!btn) return;
    var active = !!(document.fullscreenElement || document.webkitFullscreenElement);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.title = active ? 'Sair da tela cheia (F11)' : 'Tela cheia';
  }

  /* ------------------------------------------------------------------ *
   *  Overlay de progresso
   * ------------------------------------------------------------------ */

  function showBusy(msg) {
    var b = $('busy');
    if (!b) return;
    b.hidden = false;
    setBusyText(msg || 'Carregando…');
  }
  function setBusyText(msg) {
    var t = $('busy-text');
    if (t) t.textContent = msg;
  }
  function hideBusy() {
    var b = $('busy');
    if (b) b.hidden = true;
  }

  /* ------------------------------------------------------------------ *
   *  Eventos
   * ------------------------------------------------------------------ */

  function wire() {
    var fileInput = $('file-input');
    var btnAdd = $('btn-add');
    var search = $('search');
    var sort = $('sort');

    if (btnAdd && fileInput) {
      btnAdd.addEventListener('click', function () { fileInput.click(); });
    }
    if (fileInput) {
      fileInput.addEventListener('change', function () {
        if (fileInput.files && fileInput.files.length) {
          importFiles(fileInput.files);
          fileInput.value = '';
        }
      });
    }
    if (search) {
      search.addEventListener('input', function () {
        state.filter = search.value || '';
        renderLibrary();
      });
    }
    if (sort) {
      sort.addEventListener('change', function () {
        state.sort = sort.value;
        renderLibrary();
      });
    }

    var btnTheme = $('btn-theme');
    if (btnTheme) btnTheme.addEventListener('click', cycleTheme);

    /* --- drag & drop em toda a janela --- */
    var drop = $('drop');
    function isFileDrag(ev) {
      var dt = ev.dataTransfer;
      if (!dt) return false;
      if (dt.types) {
        for (var i = 0; i < dt.types.length; i++) {
          if (dt.types[i] === 'Files') return true;
        }
      }
      return false;
    }
    window.addEventListener('dragenter', function (ev) {
      if (!isFileDrag(ev)) return;
      ev.preventDefault();
      state.dragDepth++;
      if (!$('view-library').classList.contains('active')) return;
      if (drop) drop.classList.add('on');
    });
    window.addEventListener('dragover', function (ev) {
      if (!isFileDrag(ev)) return;
      ev.preventDefault();
      try { ev.dataTransfer.dropEffect = 'copy'; } catch (e) { }
    });
    window.addEventListener('dragleave', function (ev) {
      if (!isFileDrag(ev)) return;
      state.dragDepth = Math.max(0, state.dragDepth - 1);
      if (state.dragDepth === 0 && drop) drop.classList.remove('on');
    });
    window.addEventListener('drop', function (ev) {
      if (!isFileDrag(ev)) return;
      ev.preventDefault();
      state.dragDepth = 0;
      if (drop) drop.classList.remove('on');
      if (!$('view-library').classList.contains('active')) return;
      if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length) {
        importFiles(ev.dataTransfer.files);
      }
    });

    /* --- controles do leitor --- */
    var back = $('rd-back');
    if (back) back.addEventListener('click', closeReader);

    var prev = $('rd-prev');
    if (prev) prev.addEventListener('click', function () { L.reader.prev(); });

    var next = $('rd-next');
    if (next) next.addEventListener('click', function () { L.reader.next(); });

    var slider = $('rd-slider');
    if (slider) {
      slider.addEventListener('input', function () {
        L.reader.gotoRatio(Number(slider.value) / 1000);
      });
    }

    var toc = $('rd-toc');
    if (toc) toc.addEventListener('click', function () { L.reader.showPanel('toc'); });

    var mark = $('rd-mark');
    if (mark) mark.addEventListener('click', function () { L.reader.addBookmark(); });

    var marks = $('rd-marks');
    if (marks) marks.addEventListener('click', function () { L.reader.showPanel('marks'); });

    var commentsBtn = $('rd-comments');
    if (commentsBtn) commentsBtn.addEventListener('click', function () { L.reader.showPanel('comments'); });

    var app = $('rd-appearance');
    if (app) app.addEventListener('click', function () { L.reader.showPanel('appearance'); });

    var theme = $('rd-theme');
    if (theme) theme.addEventListener('click', cycleTheme);

    var full = $('rd-full');
    if (full) full.addEventListener('click', toggleFullscreen);

    document.addEventListener('fullscreenchange', updateFullIcon);
    document.addEventListener('webkitfullscreenchange', updateFullIcon);

    /* --- "modo leitura": revelar barra ao passar o mouse no topo --- */
    var rdView = $('view-reader');
    if (rdView) {
      rdView.addEventListener('mousemove', function (ev) {
        if (!document.body.classList.contains('reading')) return;
        if (ev.clientY < 72) {
          document.body.classList.add('peek');
          clearTimeout(state.peekTimer);
          state.peekTimer = setTimeout(function () {
            document.body.classList.remove('peek');
          }, 3500);
        }
      });

      // clicar na área de leitura quando a barra está escondida mostra a barra
      rdView.addEventListener('click', function (ev) {
        if (!document.body.classList.contains('reading')) return;
        if (ev.target && ev.target.closest && ev.target.closest('#rd-bar, #rd-foot, #rd-panel')) return;
        if (L.reader.isToolActive && L.reader.isToolActive()) return;
        if (ev.target.closest && ev.target.closest('#rd-ann-layer')) return;
        var sel = '';
        try { sel = String(window.getSelection ? window.getSelection() : ''); } catch (e) { }
        if (sel) return;
        toggleReading(false);
      }, true);
    }

    /* --- atalhos de teclado --- */
    document.addEventListener('keydown', function (ev) {
      var t = ev.target;
      var tag = t && t.tagName ? t.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) {
        if (ev.key === 'Escape' && t.blur) t.blur();
        return;
      }
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;

      var inReader = $('view-reader') && $('view-reader').classList.contains('active');
      if (!inReader) return;

      var panel = $('rd-panel');
      var panelOpen = panel && !panel.hidden;

      switch (ev.key) {
        case 'ArrowRight':
        case 'PageDown':
          ev.preventDefault(); L.reader.next(); break;
        case ' ':
          ev.preventDefault(); L.reader.next(); break;
        case 'ArrowLeft':
        case 'PageUp':
          ev.preventDefault(); L.reader.prev(); break;
        case 'Escape':
          if (panelOpen) { ev.preventDefault(); L.reader.closePanel(); }
          else if (document.body.classList.contains('reading')) { ev.preventDefault(); toggleReading(false); }
          else { ev.preventDefault(); closeReader(); }
          break;
        case 'f': case 'F':
          ev.preventDefault(); toggleReading(); break;
        case 't': case 'T':
          ev.preventDefault(); cycleTheme(); break;
        case 'b': case 'B':
          ev.preventDefault(); L.reader.addBookmark(); break;
        case 'm': case 'M':
          ev.preventDefault(); L.reader.showPanel('marks'); break;
        case 'c': case 'C':
          ev.preventDefault(); L.reader.showPanel('toc'); break;
        case 'a': case 'A':
          ev.preventDefault(); L.reader.showPanel('appearance'); break;
        case 'h': case 'H':
          ev.preventDefault(); L.reader.toggleTool('highlight'); break;
        case 'p': case 'P':
          ev.preventDefault(); L.reader.toggleTool('pen'); break;
        case 'Home':
          ev.preventDefault(); L.reader.gotoRatio(0); break;
        case 'End':
          ev.preventDefault(); L.reader.gotoRatio(1); break;
        default:
          break;
      }
    });

    var btnExport = $('btn-export');
    if (btnExport) btnExport.addEventListener('click', function () { exportarBiblioteca(); });

    var btnSync = $('btn-sync');
    var syncBox = $('sync-box');
    if (btnSync) btnSync.addEventListener('click', function () {
      if (syncBox) syncBox.hidden = !syncBox.hidden;
      var inp = $('sync-token');
      if (inp && syncBox && !syncBox.hidden) inp.value = ghToken();
      var urlInp = $('sync-url');
      if (urlInp && syncBox && !syncBox.hidden) {
        try { urlInp.value = localStorage.getItem('leitor-sync-url') || ''; } catch (e) { }
      }
    });
    var syncSave = $('sync-save');
    if (syncSave) syncSave.addEventListener('click', function () {
      var v = (($('sync-token') || {}).value || '').trim();
      setGhToken(v);
      syncStatus(v ? 'Token salvo neste navegador.' : 'Token removido.');
      toast(v ? 'Token salvo' : 'Token removido');
    });
    var syncNow = $('sync-now');
    if (syncNow) syncNow.addEventListener('click', function () { syncBiblioteca(true); });
    var syncUrlInp = $('sync-url');
    if (syncUrlInp) syncUrlInp.addEventListener('change', function () {
      try {
        var v = (syncUrlInp.value || '').trim().replace(/\/+$/, '');
        if (v) localStorage.setItem('leitor-sync-url', v);
        else localStorage.removeItem('leitor-sync-url');
      } catch (e) { }
      syncStatus('URL do serviço de sync salva.');
    });

    /* --- PWA --- */
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js').catch(function () { });
      });
    }
  }

  /* ------------------------------------------------------------------ *
   *  Inicialização
   * ------------------------------------------------------------------ */

  function blobToDataUrl(b) {
    return new Promise(function (resolve) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result || '')); };
      fr.onerror = function () { resolve(''); };
      fr.readAsDataURL(b);
    });
  }

  function baixarArquivo(blob, nome) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      try { URL.revokeObjectURL(a.href); } catch (e) { }
      a.remove();
    }, 800);
  }

  /* Exporta a biblioteca inteira para a pasta Downloads: um arquivo
   * LEITOR-<nome> por livro EPUB/PDF e o LEITOR-snapshot.json com o retrato
   * completo (progresso, marcadores, anotações/comentários, capas e o
   * html/css já convertidos dos livros MOBI/FB2/TXT). */
  function exportarBiblioteca() {
    if (!state.books.length) { toast('Nenhum livro para exportar'); return; }
    showBusy('Exportando biblioteca…');
    var snap = {
      exportadoEm: new Date().toISOString(),
      origem: location.origin,
      settings: {},
      livros: []
    };
    L.db.settings().then(function (st) {
      snap.settings = st || {};
      var seq = Promise.resolve();
      state.books.forEach(function (b) {
        seq = seq.then(function () {
          setBusyText('Exportando: ' + (b.title || b.fileName || 'livro'));
          var e = {
            id: b.id, titulo: b.title || '', autor: b.author || '', formato: b.format || '',
            nomeArquivo: b.fileName || '', tamanho: b.size || 0,
            adicionadoEm: b.addedAt || 0, ultimoAbertura: b.lastOpened || 0,
            progresso: b.progress || 0,
            ultimoLocal: (b.lastLocation === undefined ? null : b.lastLocation),
            marcadores: b.bookmarks || [],
            anotacoes: b.annotations || { highlights: [], strokes: [] },
            meta: b.meta || {}
          };
          var p = Promise.resolve();
          if (b.fileBlob) {
            var nome = b.fileName || (b.id + '.' + (b.format || 'bin'));
            e.arquivo = nome;
            baixarArquivo(b.fileBlob, 'LEITOR-' + nome);
            if (b.coverBlob) {
              p = blobToDataUrl(b.coverBlob).then(function (u) { if (u) e.capa = u; });
            }
            p = p.then(function () {
              return new Promise(function (r) { setTimeout(r, 650); });
            });
          } else {
            e.registro = { html: b.html || '', css: b.css || '' };
            if (b.cover) e.registro.capa = b.cover;
            if (b.coverBlob) {
              p = blobToDataUrl(b.coverBlob).then(function (u) { if (u) e.registro.capa = u; });
            }
          }
          return p.then(function () { snap.livros.push(e); });
        });
      });
      return seq;
    }).then(function () {
      baixarArquivo(new Blob([JSON.stringify(snap)], { type: 'application/json' }), 'LEITOR-snapshot.json');
      hideBusy();
      toast('Biblioteca exportada para Downloads (LEITOR-*)');
    }).catch(function (e) {
      console.error(e);
      hideBusy();
      toast('Falha ao exportar a biblioteca');
    });
  }

  /* ================= Sincronização com o GitHub (pasta arquivos/) =================
   * Sem token: apenas baixa (repositório público). Com token (fine-grained,
   * Contents: leitura/escrita em azdevcoder/leitor): baixa e envia livros
   * novos e alterações (progresso, marcadores, marcações, comentários).
   * Conflito: vence a data da última alteração (updatedAt) de cada livro. */
  var GH_REPO = 'azdevcoder/leitor';
  var GH_BRANCH = 'main';
  var syncing = false;

  function ghToken() {
    try { return localStorage.getItem('leitor-gh-token') || ''; } catch (e) { return ''; }
  }
  function setGhToken(t) {
    try {
      if (t) localStorage.setItem('leitor-gh-token', t);
      else localStorage.removeItem('leitor-gh-token');
    } catch (e) { }
  }
  function ghTombstones() {
    try { return JSON.parse(localStorage.getItem('leitor-tombstones') || '[]'); } catch (e) { return []; }
  }
  function addTombstone(id, arquivo) {
    var list = ghTombstones().filter(function (x) { return x.id !== id; });
    list.push({ id: id, arquivo: arquivo || '', ts: Date.now() });
    try { localStorage.setItem('leitor-tombstones', JSON.stringify(list)); } catch (e) { }
  }
  function clearTombstone(id) {
    var list = ghTombstones().filter(function (x) { return x.id !== id; });
    try { localStorage.setItem('leitor-tombstones', JSON.stringify(list)); } catch (e) { }
  }
  function ghHeaders(json) {
    var h = { 'Accept': 'application/vnd.github+json' };
    var t = ghToken();
    if (t) h.Authorization = 'Bearer ' + t;
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }
  function ghContentPath(p) {
    return 'https://api.github.com/repos/' + GH_REPO + '/contents/' + p.split('/').map(encodeURIComponent).join('/');
  }
  function ghGetSha(path) {
    return fetch(ghContentPath(path), { headers: ghHeaders(false), cache: 'no-store' }).then(function (r) {
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('GitHub ' + r.status);
      return r.json();
    }).then(function (j) { return j && j.sha ? j.sha : null; });
  }
  function ghPutFile(path, base64, message) {
    return ghGetSha(path).then(function (sha) {
      var body = { message: message, branch: GH_BRANCH, content: base64 };
      if (sha) body.sha = sha;
      return fetch(ghContentPath(path), { method: 'PUT', headers: ghHeaders(true), body: JSON.stringify(body) });
    }).then(function (r) {
      if (!r.ok) throw new Error('GitHub ' + r.status);
      return r.json();
    });
  }
  function ghDeleteFile(path, message) {
    return ghGetSha(path).then(function (sha) {
      if (!sha) return null;
      return fetch(ghContentPath(path), {
        method: 'DELETE', headers: ghHeaders(true),
        body: JSON.stringify({ message: message, branch: GH_BRANCH, sha: sha })
      }).then(function (r) {
        if (!r.ok && r.status !== 404) throw new Error('GitHub ' + r.status);
        return null;
      });
    });
  }
  var SYNC_PROXY_PADRAO = 'https://leitor-sync.onrender.com';
  function syncProxyUrl() {
    try {
      var u = localStorage.getItem('leitor-sync-url');
      if (u) return u.replace(/\/+$/, '');
    } catch (e) { }
    return SYNC_PROXY_PADRAO;
  }
  function syncWritable() {
    return !!syncProxyUrl() || !!ghToken();
  }
  function proxyFetch(path, opts) {
    return fetch(syncProxyUrl() + path, opts).then(function (r) {
      if (!r.ok) throw new Error('sync ' + r.status);
      return r;
    });
  }
  function putRetratoRemote(id, jsonStr) {
    if (syncProxyUrl()) {
      return proxyFetch('/api/retrato/' + encodeURIComponent(id), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: jsonStr
      });
    }
    return blobToDataUrl(new Blob([jsonStr], { type: 'application/json' })).then(function (u) {
      return ghPutFile('arquivos/livros/' + id + '.json', u.split(',')[1] || '', 'Leitor: sincronizar "' + id + '"');
    });
  }
  function putArquivoRemote(nome, blob, jaExiste) {
    if (syncProxyUrl()) {
      if (jaExiste) return Promise.resolve(null);
      return blob.arrayBuffer().then(function (ab) {
        return proxyFetch('/api/arquivo/' + encodeURIComponent(nome), { method: 'PUT', body: ab });
      });
    }
    return ghGetSha('arquivos/' + nome).then(function (sha) {
      if (sha) return null;
      return blobToBase64(blob).then(function (b64) {
        return ghPutFile('arquivos/' + nome, b64, 'Leitor: arquivo "' + nome + '"');
      });
    });
  }
  function deleteRemote(id, arquivo) {
    if (syncProxyUrl()) {
      var q = arquivo ? ('?arquivo=' + encodeURIComponent(arquivo)) : '';
      return proxyFetch('/api/retrato/' + encodeURIComponent(id) + q, { method: 'DELETE' });
    }
    var jobs = [ghDeleteFile('arquivos/livros/' + id + '.json', 'Leitor: remover retrato ' + id)];
    if (arquivo) jobs.push(ghDeleteFile('arquivos/' + arquivo, 'Leitor: remover arquivo do livro'));
    return Promise.all(jobs);
  }
  function blobToBase64(b) {
    return blobToDataUrl(b).then(function (u) { return u.split(',')[1] || ''; });
  }
  function syncStatus(msg) {
    var el = $('sync-status');
    if (el) el.textContent = msg || '';
  }
  function buildRetrato(book) {
    var rec = {
      id: book.id, title: book.title || '', author: book.author || '', format: book.format || '',
      fileName: book.fileName || '', size: book.size || 0,
      addedAt: book.addedAt || 0, lastOpened: book.lastOpened || 0,
      progress: book.progress || 0,
      lastLocation: (book.lastLocation === undefined ? null : book.lastLocation),
      bookmarks: book.bookmarks || [],
      annotations: book.annotations || { highlights: [], strokes: [] },
      meta: book.meta || {},
      updatedAt: book.updatedAt || book.lastOpened || book.addedAt || Date.now()
    };
    if (!book.updatedAt) book.updatedAt = rec.updatedAt;
    var p = Promise.resolve();
    if (book.fileBlob) {
      rec._arquivo = book.fileName || (book.id + '.' + (book.format || 'bin'));
      if (book.coverBlob) p = blobToDataUrl(book.coverBlob).then(function (u) { if (u) rec.capa = u; });
      else if (book.cover) rec.capa = book.cover;
    } else {
      rec.html = book.html || '';
      rec.css = book.css || '';
      if (book.cover) rec.cover = book.cover;
      if (book.coverBlob) p = blobToDataUrl(book.coverBlob).then(function (u) { if (u) rec.cover = u; });
    }
    return p.then(function () { return rec; });
  }
  function aplicarEntrada(it, snap) {
    if (it.arquivo) {
      var url = 'arquivos/' + encodeURIComponent(it.arquivo).replace(/%2F/g, '/');
      return fetch(url).then(function (r) {
        if (!r.ok) throw new Error('falha ' + r.status);
        return r.blob();
      }).then(function (b) {
        var f = new File([b], it.arquivo.split('/').pop());
        return importFile(f).then(function (livro) {
          if (!snap) return livro;
          return L.db.del(livro.id).then(function () {
            var m = livro;
            m.id = snap.id;
            m.title = snap.title || m.title;
            m.author = snap.author || m.author;
            m.progress = snap.progress || 0;
            m.lastOpened = snap.lastOpened || 0;
            m.lastLocation = (snap.lastLocation === undefined ? null : snap.lastLocation);
            m.bookmarks = snap.bookmarks || [];
            m.annotations = snap.annotations || { highlights: [], strokes: [] };
            m.meta = snap.meta || {};
            m.addedAt = snap.addedAt || m.addedAt;
            m.updatedAt = snap.updatedAt || it.atualizadoEm || m.updatedAt || 0;
            if (snap.capa) { m.cover = snap.capa; delete m.coverBlob; }
            delete m._arquivo;
            return L.db.put(m).then(function () { return m; });
          });
        });
      });
    }
    if (snap) {
      delete snap._arquivo;
      if (!snap.updatedAt) snap.updatedAt = it.atualizadoEm || 0;
      return L.db.put(snap).then(function () { return snap; });
    }
    return Promise.resolve(null);
  }
  function aplicarRetratoEmExistente(local, snap, it) {
    var keys = ['title', 'author', 'progress', 'lastOpened', 'lastLocation', 'bookmarks', 'annotations', 'meta', 'addedAt'];
    keys.forEach(function (k) { if (snap[k] !== undefined) local[k] = snap[k]; });
    local.updatedAt = snap.updatedAt || it.atualizadoEm || local.updatedAt || 0;
    if (snap.html !== undefined) local.html = snap.html;
    if (snap.css !== undefined) local.css = snap.css;
    if (snap.cover) local.cover = snap.cover;
    if (snap.capa) { local.cover = snap.capa; delete local.coverBlob; }
    delete local._arquivo;
    return L.db.put(local).then(function () { return local; });
  }
  function syncBiblioteca(manual) {
    if (syncing) return Promise.resolve();
    syncing = true;
    var token = ghToken();
    syncStatus('Sincronizando…');
    if (manual) showBusy('Sincronizando biblioteca…');
    var pulled = 0, pushed = 0, removed = 0;
    var catalogOk = false;
    var chain = fetch('arquivos/catalogo.json', { cache: 'no-store' }).then(function (r) {
      return r.ok ? r.json() : null;
    }).catch(function () { return null; }).then(function (cat) {
      catalogOk = !!cat;
      var entries = (cat && cat.livros) || [];
      return L.db.all().then(function (all) {
        return { entries: entries, all: all || [] };
      });
    }).then(function (ctx) {
      var all = ctx.all, entries = ctx.entries;
      var byId = {};
      all.forEach(function (b) { byId[b.id] = b; });
      var tombs = ghTombstones();
      var tombById = {};
      tombs.forEach(function (t) { tombById[t.id] = t; });
      var seq = Promise.resolve();
      if (!all.length) {
        seq = seq.then(function () {
          return fetch('arquivos/settings.json', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }).then(function (st) {
            if (!st) return null;
            if (st.theme) applyTheme(st.theme);
            if (st.reader) { state.settings.reader = st.reader; return L.db.setSetting('reader', st.reader); }
            return null;
          });
        });
      }
      entries.forEach(function (it) {
        if (!it) return;
        seq = seq.then(function () {
          if (!it.id) {
            if (!it.arquivo) return null;
            var nomeArq = it.arquivo.split('/').pop();
            var ja = false;
            all.forEach(function (b) { if (b.fileName === nomeArq) ja = true; });
            if (ja) return null;
            pulled++;
            return aplicarEntrada(it, null);
          }
          var local = byId[it.id];
          var tomb = tombById[it.id];
          var remoteTs = it.atualizadoEm || 0;
          if (tomb && tomb.ts >= remoteTs && !local) return null;
          if (local && remoteTs <= (local.updatedAt || 0)) return null;
          return fetch('arquivos/' + it.registro, { cache: 'no-store' }).then(function (r) {
            return r.ok ? r.json() : null;
          }).catch(function () { return null; }).then(function (snap) {
            if (!snap) return null;
            pulled++;
            if (local) return aplicarRetratoEmExistente(local, snap, it);
            return aplicarEntrada(it, snap);
          });
        });
      });
      return seq.then(function () {
        return { entries: entries, all: all, byId: byId, tombs: tombs };
      });
    }).then(function (ctx) {
      var inCatalog = {};
      ctx.entries.forEach(function (it) { if (it && it.id) inCatalog[it.id] = it; });
      var seq = Promise.resolve();
      if (syncWritable()) {
        ctx.tombs.forEach(function (t) {
          seq = seq.then(function () {
            return deleteRemote(t.id, t.arquivo).then(function () { clearTombstone(t.id); });
          });
        });
      }
      return L.db.all().then(function (all2) {
        (all2 || []).forEach(function (b) {
          var remote = inCatalog[b.id];
          var localTs = b.updatedAt || b.lastOpened || b.addedAt || 0;
          if (syncWritable() && (!remote || localTs > (remote.atualizadoEm || 0))) {
            seq = seq.then(function () {
              return buildRetrato(b).then(function (rec) {
                var jobs = [];
                jobs.push(putRetratoRemote(b.id, JSON.stringify(rec)));
                if (rec._arquivo && b.fileBlob) {
                  jobs.push(putArquivoRemote(rec._arquivo, b.fileBlob, !!remote));
                }
                return Promise.all(jobs).then(function () {
                  pushed++;
                  if (!b.updatedAt) { b.updatedAt = rec.updatedAt; return L.db.put(b); }
                  return null;
                });
              });
            });
          } else if (!remote && catalogOk) {
            seq = seq.then(function () {
              return fetch('arquivos/livros/' + b.id + '.json', { cache: 'no-store' }).then(function (r) {
                if (r.status === 404) { removed++; return L.db.del(b.id); }
                return null;
              }).catch(function () { return null; });
            });
          }
        });
        return seq;
      });
    }).then(function () {
      return L.db.all();
    }).then(function (all) {
      state.books = all || [];
      renderLibrary();
      updateUsage();
      var msg = 'Sincronizado';
      if (pulled || pushed || removed) {
        msg += ': ' + pulled + ' atualizado(s)';
        if (pushed) msg += ', ' + pushed + ' enviado(s)';
        if (removed) msg += ', ' + removed + ' removido(s)';
      }
      if (!syncWritable() && (pulled || removed)) msg += ' — somente leitura (adicione o token para enviar)';
      syncStatus(msg + '.');
      if (manual) toast(msg);
    }).catch(function (e) {
      console.error(e);
      syncStatus('Falha na sincronização: ' + (e && e.message ? e.message : 'erro de rede'));
      if (manual) toast('Falha ao sincronizar — verifique o token e a conexão');
    }).then(function () {
      syncing = false;
      hideBusy();
    });
    return chain;
  }

  function boot() {
    // tema imediato (espelho em localStorage evita "flash")
    var quick = 'dark';
    try { quick = localStorage.getItem('leitor-theme') || 'dark'; } catch (e) { }
    if (THEMES.indexOf(quick) < 0) quick = 'dark';
    state.theme = quick;
    document.documentElement.dataset.theme = quick;

    wire();

    L.db.settings().then(function (st) {
      state.settings = st || {};
      var t = state.settings.theme || quick;
      if (THEMES.indexOf(t) < 0) t = 'dark';
      state.theme = t;
      document.documentElement.dataset.theme = t;
      var tc = document.querySelector('meta[name="theme-color"]');
      if (tc) tc.setAttribute('content', THEME_COLOR[t] || '#0f1115');
      return L.db.all();
    }).catch(function (e) {
      console.error(e);
      return [];
    }).then(function (all) {
      state.books = all || [];
      renderLibrary();
      updateUsage();
      syncBiblioteca(false);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
