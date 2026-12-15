/* Leitor — motores de leitura (HTML paginado, EPUB, PDF) + interface do leitor */
(function () {
  'use strict';
  var L = (window.L = window.L || {});

  var THEMES = {
    dark:  { bg: '#14161a', fg: '#d8dbe0', dim: '#8b919b', line: '#2a2e36', link: '#7aa7ff' },
    black: { bg: '#000000', fg: '#c6c9ce', dim: '#787e87', line: '#1d2025', link: '#7aa7ff' },
    light: { bg: '#fbfaf7', fg: '#2a2a2a', dim: '#6b6b6b', line: '#e2ded6', link: '#1a5fd0' },
    sepia: { bg: '#f4ecd8', fg: '#5b4636', dim: '#8a7358', line: '#e0d3b8', link: '#8a5a2b' }
  };

  var FONTS = {
    serif: 'Georgia, "Iowan Old Style", "Times New Roman", serif',
    sans: '-apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    mono: 'ui-monospace, Consolas, "SF Mono", Menlo, monospace'
  };

  var DEFAULTS = {
    fontSize: 19,
    lineHeight: 1.72,
    marginX: 64,
    marginY: 56,
    gap: 64,
    font: 'serif',
    measure: 720,
    mode: 'paginated',
    pdfInvert: true
  };

  function $(id) { return document.getElementById(id); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  var R = {
    book: null,
    engine: null,
    settings: null,
    theme: 'dark',
    onProgress: null,
    panel: null,
    ratio: 0,
    tool: null,
    color: '#ffd94d',
    pendingSel: null,
    openAnn: null,
    drawCvs: null,
    annLayer: null,
    drawW: 0,
    drawH: 0,
    drawDpr: 1,
    _annWired: false
  };

  /* ================================================================== *
   * Motor HTML (txt, md, html, fb2, mobi, azw3)
   * ================================================================== */

  function HtmlEngine(stage, html, css) {
    this.stage = stage;
    // livros antigos podem ter "?mime=..." grudado no fim das data URLs
    this.html = (html || '').replace(/(data:image\/[^"'\s?)]+)\?mime=[^"'\s)]*/gi, '$1');
    this.css = css || '';
    this.frame = null;
    this.page = 0;
    this.pages = 1;
    this.pw = 0;
    this.gap = 64;
    this.ratio = 0;
  }

  HtmlEngine.prototype.mount = function (settings, theme) {
    var self = this;
    this.settings = settings;
    this.theme = theme;

    this.frame = document.createElement('iframe');
    this.frame.className = 'rd-frame';
    this.frame.setAttribute('sandbox', 'allow-same-origin');
    this.frame.setAttribute('referrerpolicy', 'no-referrer');
    this.stage.appendChild(this.frame);

    this.frame.srcdoc = this.docHtml(settings, theme);

    return new Promise(function (resolve) {
      var done = false;
      function ready() {
        if (done) return;
        done = true;
        self.bindFrame();
        self.relayout();
        self.restoreHighlights();
        refreshAnnUI();
        resolve();
      }
      self.frame.addEventListener('load', ready);
      setTimeout(ready, 1200);
    });
  };

  HtmlEngine.prototype.docHtml = function (s, themeName) {
    var t = THEMES[themeName] || THEMES.dark;
    var fam = FONTS[s.font] || FONTS.serif;
    var gap = s.gap;
    var base = [
      ':root{--pw:600px;}',
      'html,body{margin:0;padding:0;height:100%;background:transparent;color:' + t.fg + ';}',
      'body{font-family:' + fam + ';font-size:' + s.fontSize + 'px;line-height:' + s.lineHeight +
        ';-webkit-text-size-adjust:100%;text-rendering:optimizeLegibility;}',
      '#wrap{position:absolute;inset:0;box-sizing:border-box;padding:' + s.marginY + 'px ' + s.marginX + 'px;}',
      '#clip{position:relative;width:100%;height:100%;overflow:hidden;}',
      '#book{box-sizing:border-box;width:100%;height:100%;column-width:var(--pw);column-gap:' + gap +
        'px;column-fill:auto;transform:translateX(0);will-change:transform;}',
      '#book > *:first-child{margin-top:0;}',
      'img,svg{max-width:100%;height:auto;}',
      'a{color:' + t.link + ';text-decoration:none;}',
      'a:hover{text-decoration:underline;}',
      'h1,h2,h3,h4,h5,h6{line-height:1.25;margin:1.3em 0 .6em;break-after:avoid;font-weight:650;}',
      'h1{font-size:1.5em;}h2{font-size:1.3em;}h3{font-size:1.12em;}h4{font-size:1.02em;}',
      'p{margin:0 0 .85em;orphans:2;widows:2;}',
      'blockquote{margin:0 0 1em;padding-left:1em;border-left:3px solid ' + t.line + ';color:' + t.dim + ';}',
      'blockquote p:last-child{margin-bottom:0;}',
      'pre{white-space:pre-wrap;word-wrap:break-word;background:rgba(128,128,128,.12);padding:.7em .9em;border-radius:8px;}',
      'code{font-family:' + FONTS.mono + ';font-size:.9em;}',
      'table{width:100%;border-collapse:collapse;margin:0 0 1em;font-size:.95em;}',
      'td,th{border:1px solid ' + t.line + ';padding:.35em .5em;text-align:left;}',
      '.pb{break-after:column;height:0;margin:0;}',
      '.el{margin:0;height:1em;}',
      'hr{border:0;border-top:1px solid ' + t.line + ';margin:1.6em 0;}',
      '::selection{background:rgba(122,167,255,.3);}'
    ].join('\n');

    var modeCss = (s.mode === 'scroll')
      ? '#clip{overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;}' +
        '#book{height:auto;column-width:auto;column-count:1;max-width:' + s.measure + 'px;margin:0 auto;transform:none;}'
      : '';

    return '<!DOCTYPE html><html style="color-scheme:' +
      (themeName === 'light' || themeName === 'sepia' ? 'light' : 'dark') + '"><head><meta charset="utf-8">' +
      '<style>' + base + '</style>' +
      '<style>' + modeCss + '</style>' +
      (this.css ? '<style>' + this.css + '</style>' : '') +
      '</head><body><div id="wrap"><div id="clip"><div id="book">' + this.html + '</div></div></div></body></html>';
  };

  HtmlEngine.prototype.doc = function () {
    try { return this.frame && this.frame.contentDocument; } catch (e) { return null; }
  };

  /* Gestos dentro do iframe do livro (arrastar para baixo a partir do topo
   * e mouse no topo) são avisados ao app via evento 'leitor-peek' na janela
   * pai — eventos sobre o iframe não chegam aos listeners do pai. */
  function watchPeekDoc(doc) {
    if (!doc || doc._leitorPeekWired) return;
    doc._leitorPeekWired = true;
    var tsY = null;
    doc.addEventListener('touchstart', function (e) {
      var t = e.changedTouches && e.changedTouches[0];
      tsY = t ? t.clientY : null;
    }, { passive: true });
    doc.addEventListener('touchmove', function (e) {
      if (tsY === null) return;
      var t = e.changedTouches && e.changedTouches[0];
      if (!t) return;
      if (tsY < 120 && t.clientY - tsY > 30) {
        tsY = null;
        try { window.dispatchEvent(new CustomEvent('leitor-peek')); } catch (err) { }
      }
    }, { passive: true });
    doc.addEventListener('touchend', function () { tsY = null; }, { passive: true });
    doc.addEventListener('touchcancel', function () { tsY = null; }, { passive: true });
    doc.addEventListener('mousemove', function (e) {
      if (e.clientY < 72) {
        try { window.dispatchEvent(new CustomEvent('leitor-peek')); } catch (err) { }
      }
    });
  }

  HtmlEngine.prototype.bindFrame = function () {
    var self = this;
    var doc = this.doc();
    if (!doc) return;
    watchPeekDoc(doc);
    doc.addEventListener('click', function (e) {
      var mk = e.target && e.target.closest ? e.target.closest('mark[data-ann]') : null;
      if (mk) {
        e.preventDefault();
        e.stopPropagation();
        var id = mk.getAttribute('data-ann');
        var list = anns().highlights;
        for (var i = 0; i < list.length; i++) {
          if (list[i].id === id) {
            var r = mk.getBoundingClientRect();
            var fr = self.frame.getBoundingClientRect();
            openAnnPopup(list[i], { x: fr.left + r.right, y: fr.top + r.top });
            break;
          }
        }
        return;
      }
      var a = e.target && e.target.closest ? e.target.closest('a') : null;
      if (!a) {
        try { window.dispatchEvent(new CustomEvent('leitor-tap')); } catch (err) { }
        return;
      }
      var href = a.getAttribute('href') || '';
      e.preventDefault();
      if (href.charAt(0) === '#') self.gotoId(decodeURIComponent(href.slice(1)));
    }, true);
    var selTimer = null;
    function onSel() {
      try { handleHtmlSelection(self); } catch (e) { }
    }
    doc.addEventListener('mouseup', function () {
      clearTimeout(selTimer);
      selTimer = setTimeout(onSel, 60);
    });
    doc.addEventListener('selectionchange', function () {
      clearTimeout(selTimer);
      selTimer = setTimeout(onSel, 140);
    });
  };

  HtmlEngine.prototype.relayout = function () {
    var doc = this.doc();
    if (!doc) return;
    var clip = doc.getElementById('clip');
    var book = doc.getElementById('book');
    if (!clip || !book) return;

    var s = this.settings;
    this.gap = s.gap;

    if (s.mode === 'scroll') {
      this.pages = 1;
      this.page = 0;
      this.ratio = 0;
      return;
    }

    var pw = Math.max(200, clip.clientWidth);
    doc.documentElement.style.setProperty('--pw', pw + 'px');
    void book.offsetWidth;

    var total = book.scrollWidth || 0;
    var last = book.lastElementChild;
    if (last) {
      var br = book.getBoundingClientRect();
      var lr = last.getBoundingClientRect();
      if (lr.width || lr.height) total = Math.max(total, Math.ceil(lr.right - br.left));
    }
    this.pw = pw;
    this.pages = Math.max(1, Math.round((total + this.gap) / (pw + this.gap)));
    this.gotoPage(this.page, true);
  };

  HtmlEngine.prototype.gotoPage = function (n, silent) {
    var doc = this.doc();
    if (!doc) return;
    var book = doc.getElementById('book');
    var clip = doc.getElementById('clip');
    if (!book) return;

    if (this.settings.mode === 'scroll') {
      if (clip) {
        var max = clip.scrollHeight - clip.clientHeight;
        clip.scrollTop = clamp(this.ratio, 0, 1) * Math.max(0, max);
      }
      if (!silent) this.emit();
      refreshAnnUI();
      return;
    }

    this.page = clamp(Math.round(n), 0, this.pages - 1);
    book.style.transform = 'translateX(' + (-this.page * (this.pw + this.gap)) + 'px)';
    this.ratio = this.pages > 1 ? this.page / (this.pages - 1) : 0;
    if (!silent) this.emit();
    refreshAnnUI();
  };

  HtmlEngine.prototype.emit = function () {
    if (R.onProgress) R.onProgress(this.ratio, this.label());
  };

  HtmlEngine.prototype.next = function () {
    if (this.settings.mode === 'scroll') {
      var doc = this.doc(), clip = doc && doc.getElementById('clip');
      if (clip) { clip.scrollTop += clip.clientHeight * 0.9; this.onScroll(); }
      return;
    }
    this.gotoPage(this.page + 1);
  };

  HtmlEngine.prototype.prev = function () {
    if (this.settings.mode === 'scroll') {
      var doc = this.doc(), clip = doc && doc.getElementById('clip');
      if (clip) { clip.scrollTop -= clip.clientHeight * 0.9; this.onScroll(); }
      return;
    }
    this.gotoPage(this.page - 1);
  };

  HtmlEngine.prototype.onScroll = function () {
    var doc = this.doc(), clip = doc && doc.getElementById('clip');
    if (!clip) return;
    var max = clip.scrollHeight - clip.clientHeight;
    this.ratio = max > 0 ? clamp(clip.scrollTop / max, 0, 1) : 0;
    this.emit();
    refreshAnnUI();
  };

  HtmlEngine.prototype.bindScroll = function () {
    var self = this;
    var doc = this.doc(), clip = doc && doc.getElementById('clip');
    if (!clip) return;
    clip.addEventListener('scroll', function () {
      if (self.settings.mode === 'scroll') self.onScroll();
    }, { passive: true });
  };

  function textOffsetOf(doc, bookEl, node, offset) {
    try {
      var r = doc.createRange();
      r.setStart(bookEl, 0);
      r.setEnd(node, offset);
      return r.toString().length;
    } catch (e) { return 0; }
  }

  function handleHtmlSelection(eng) {
    var doc = eng.doc();
    if (!doc || !R.book) return;
    var win = doc.defaultView;
    if (!win) return;
    var sel = win.getSelection ? win.getSelection() : null;
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) { hideSelbar(); R.pendingSel = null; return; }
    if (R.openAnn) return;
    var range = sel.getRangeAt(0);
    var book = doc.getElementById('book');
    if (!book || !book.contains(range.commonAncestorContainer)) { hideSelbar(); R.pendingSel = null; return; }
    var text = String(range.toString() || '').replace(/\s+/g, ' ').trim();
    if (!text) { hideSelbar(); R.pendingSel = null; return; }
    var start = textOffsetOf(doc, book, range.startContainer, range.startOffset);
    var end = textOffsetOf(doc, book, range.endContainer, range.endOffset);
    if (end < start) { var t = start; start = end; end = t; }
    R.pendingSel = { type: 'html', start: start, end: end, text: text };
    var rect = range.getBoundingClientRect();
    var fr = eng.frame.getBoundingClientRect();
    showSelbarForRect(fr.left + rect.left + rect.width / 2, fr.top + rect.top);
  }

  HtmlEngine.prototype.wrapHighlight = function (ann) {
    if (!ann || !ann.anchor || ann.anchor.type !== 'html') return;
    var doc = this.doc();
    if (!doc) return;
    var book = doc.getElementById('book');
    if (!book) return;
    var start = ann.anchor.start, end = ann.anchor.end;
    if (!(end > start)) return;
    var walker = doc.createTreeWalker(book, 4, null, false);
    var segs = [];
    var pos = 0, node;
    while ((node = walker.nextNode())) {
      var len = node.nodeValue.length;
      var nStart = pos, nEnd = pos + len;
      if (nEnd > start && nStart < end) {
        segs.push({ node: node, from: Math.max(0, start - nStart), to: Math.min(len, end - nStart) });
      }
      pos = nEnd;
      if (pos >= end) break;
    }
    for (var i = 0; i < segs.length; i++) {
      var seg = segs[i];
      if (seg.from >= seg.to) continue;
      var mark = doc.createElement('mark');
      mark.className = 'ann-hl';
      mark.setAttribute('data-ann', ann.id);
      mark.style.background = ann.color;
      var range = doc.createRange();
      range.setStart(seg.node, seg.from);
      range.setEnd(seg.node, seg.to);
      try {
        mark.appendChild(range.extractContents());
        seg.node.parentNode.insertBefore(mark, seg.node);
      } catch (e) { }
    }
  };

  HtmlEngine.prototype.unwrapHighlight = function (id) {
    var doc = this.doc();
    if (!doc) return;
    var marks = doc.querySelectorAll('mark[data-ann="' + id + '"]');
    for (var i = marks.length - 1; i >= 0; i--) {
      var m = marks[i];
      var parent = m.parentNode;
      if (!parent) continue;
      while (m.firstChild) parent.insertBefore(m.firstChild, m);
      parent.removeChild(m);
    }
    var book = doc.getElementById('book');
    if (book) book.normalize();
  };

  HtmlEngine.prototype.restoreHighlights = function () {
    var list = anns().highlights;
    for (var i = 0; i < list.length; i++) {
      if (list[i].anchor && list[i].anchor.type === 'html') this.wrapHighlight(list[i]);
    }
  };

  HtmlEngine.prototype.annRect = function (ann) {
    var doc = this.doc();
    if (!doc || !ann || !ann.anchor) return null;
    var mark = doc.querySelector('mark[data-ann="' + ann.id + '"]');
    if (!mark || !this.frame) return null;
    var r = mark.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    if (r.right < 0 || r.left > this.frame.clientWidth || r.bottom < 0 || r.top > this.frame.clientHeight) return null;
    return { x: r.right, y: r.top };
  };

  HtmlEngine.prototype.viewKey = function () {
    return this.settings && this.settings.mode === 'scroll' ? 'htmls' : 'html' + this.page;
  };

  HtmlEngine.prototype.toViewPoint = function (cx, cy) {
    if (!this.frame) return null;
    var fr = this.frame.getBoundingClientRect();
    var x = cx - fr.left, y = cy - fr.top;
    if (this.settings && this.settings.mode === 'scroll') {
      var doc = this.doc();
      var clip = doc && doc.getElementById('clip');
      if (!clip) return null;
      return [fr.width ? x / fr.width : 0, clip.scrollHeight ? (clip.scrollTop + y) / clip.scrollHeight : 0];
    }
    return [fr.width ? x / fr.width : 0, fr.height ? y / fr.height : 0];
  };

  HtmlEngine.prototype.fromViewPoint = function (fx, fy) {
    if (!this.frame) return null;
    var fr = this.frame.getBoundingClientRect();
    if (this.settings && this.settings.mode === 'scroll') {
      var doc = this.doc();
      var clip = doc && doc.getElementById('clip');
      if (!clip) return null;
      return { x: fx * fr.width, y: fy * clip.scrollHeight - clip.scrollTop };
    }
    return { x: fx * fr.width, y: fy * fr.height };
  };

  HtmlEngine.prototype.gotoRatio = function (r) {
    this.ratio = clamp(r, 0, 1);
    if (this.settings.mode === 'scroll') {
      this.gotoPage(0, true);
      this.emit();
      return;
    }
    this.gotoPage(Math.round(this.ratio * (this.pages - 1)));
  };

  HtmlEngine.prototype.label = function () {
    if (this.settings.mode === 'scroll') return Math.round(this.ratio * 100) + '%';
    return (this.page + 1) + ' / ' + this.pages;
  };

  HtmlEngine.prototype.toc = function () {
    var doc = this.doc();
    if (!doc) return [];
    var hs = doc.querySelectorAll('#book h1,#book h2,#book h3,#book h4');
    var out = [];
    for (var i = 0; i < hs.length; i++) {
      var el = hs[i];
      if (!el.id) el.id = 'hx' + i;
      var label = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!label) continue;
      out.push({ id: el.id, label: label.slice(0, 140), level: parseInt(el.tagName.charAt(1), 10) || 2 });
    }
    return out;
  };

  HtmlEngine.prototype.gotoId = function (id) {
    var doc = this.doc();
    if (!doc || !id) return;
    var el = doc.getElementById(id);
    if (!el) return;

    if (this.settings.mode === 'scroll') {
      try { el.scrollIntoView({ block: 'start' }); } catch (e) { el.scrollIntoView(); }
      this.onScroll();
      return;
    }

    var book = doc.getElementById('book');
    var prev = book.style.transform;
    book.style.transform = 'translateX(0)';
    var bx = book.getBoundingClientRect().left;
    var rects = el.getClientRects();
    var ex = rects.length ? rects[0].left : el.getBoundingClientRect().left;
    book.style.transform = prev;
    this.gotoPage(Math.round((ex - bx) / (this.pw + this.gap)));
  };

  HtmlEngine.prototype.setSettings = function (s) {
    var ratio = this.ratio;
    this.destroy();
    var self = this;
    this.settings = s;
    this.mount(s, this.theme).then(function () {
      self.bindScroll();
      self.gotoRatio(ratio);
    });
  };

  HtmlEngine.prototype.setTheme = function (t) {
    var ratio = this.ratio;
    var self = this;
    this.theme = t;
    this.destroy();
    this.mount(this.settings, t).then(function () {
      self.bindScroll();
      self.gotoRatio(ratio);
    });
  };

  HtmlEngine.prototype.destroy = function () {
    if (this.frame && this.frame.parentNode) this.frame.parentNode.removeChild(this.frame);
    this.frame = null;
  };

  /* ================================================================== *
   * Motor EPUB
   * ================================================================== */

  function EpubEngine(stage, buffer) {
    this.stage = stage;
    this.buffer = buffer;
    this.book = null;
    this.rendition = null;
    this.ratio = 0;
    this.locReady = false;
    this.cfi = null;
    this._toc = null;
    this.spineIndex = 0;
  }

  EpubEngine.prototype.mount = function (settings, theme) {
    var self = this;
    this.settings = settings;
    this.theme = theme;

    var holder = document.createElement('div');
    holder.className = 'rd-epub';
    this.stage.appendChild(holder);
    this.holder = holder;

    // epub.js espera ArrayBuffer/URL; Blob (do IndexedDB) é convertido antes
    var bufP = (this.buffer && typeof this.buffer.arrayBuffer === 'function')
      ? this.buffer.arrayBuffer()
      : Promise.resolve(this.buffer);

    return bufP.then(function (ab) {
      self.buffer = ab;
      self.book = ePub(ab);

      self.rendition = self.book.renderTo(holder, {
        width: '100%',
        height: '100%',
        flow: 'paginated',
        spread: 'none',
        allowScriptedContent: false
      });

      self.applyTheme(theme, settings);

      if (self.rendition.hooks && self.rendition.hooks.content) {
        self.rendition.hooks.content.register(function (contents) {
          try {
            watchPeekDoc(contents.document);
            contents.document.addEventListener('click', function () {
              try { window.dispatchEvent(new CustomEvent('leitor-tap')); } catch (e) { }
            });
          } catch (e) { }
        });
      }

      var p = self.rendition.display(self.cfi || undefined);

      self.rendition.on('relocated', function (loc) {
        if (!loc || !loc.start) return;
        self.cfi = loc.start.cfi;
        self.spineIndex = loc.start.index || 0;
        self.updateRatio(loc);
        R.pendingSel = null;
        hideSelbar();
        refreshAnnUI();
      });

      self.rendition.on('selected', function (cfiRange, contents) {
        try {
          if (!cfiRange || R.openAnn) return;
          var range = self.rendition.getRange(cfiRange);
          if (!range) return;
          var text = String(range.toString() || '').replace(/\s+/g, ' ').trim();
          if (!text) return;
          R.pendingSel = { type: 'epub', cfiRange: cfiRange, text: text };
          var rect = range.getBoundingClientRect();
          var fe = null;
          try { fe = range.commonAncestorContainer.ownerDocument.defaultView.frameElement; } catch (e) { }
          var ox = 0, oy = 0;
          if (fe) { var fr = fe.getBoundingClientRect(); ox = fr.left; oy = fr.top; }
          showSelbarForRect(ox + rect.left + rect.width / 2, oy + rect.top);
          void contents;
        } catch (e) { }
      });

      if (self.book.loaded && self.book.loaded.navigation) {
        self.book.loaded.navigation.then(function (nav) {
          self._toc = nav.toc || [];
        }).catch(function () { });
      }

      // gera localizações em segundo plano para progresso preciso
      self.book.ready.then(function () {
        return self.book.locations.generate(1200);
      }).then(function () {
        self.locReady = true;
      }).catch(function () { });

      return p;
    }).then(function () { }).catch(function (e) {
      console.error(e);
      throw e;
    });
  };

  EpubEngine.prototype.viewKey = function () {
    return 'epub' + (this.spineIndex || 0);
  };

  EpubEngine.prototype.toViewPoint = function (cx, cy) {
    var sr = stageRect();
    if (!sr || !sr.width || !sr.height) return null;
    return [(cx - sr.left) / sr.width, (cy - sr.top) / sr.height];
  };

  EpubEngine.prototype.fromViewPoint = function (fx, fy) {
    var sr = stageRect();
    if (!sr) return null;
    return { x: fx * sr.width, y: fy * sr.height };
  };

  EpubEngine.prototype.epubAddAnn = function (ann) {
    if (!this.rendition || !ann.anchor || !ann.anchor.cfiRange) return;
    var self = this;
    try {
      this.rendition.annotations.add('highlight', ann.anchor.cfiRange, { annId: ann.id }, function (e, cfiRange) {
        void e; void cfiRange;
        var list = anns().highlights;
        for (var i = 0; i < list.length; i++) {
          if (list[i].id === ann.id) {
            var r = self.annRect(list[i]);
            var sr = stageRect();
            openAnnPopup(list[i], r && sr ? { x: sr.left + r.x, y: sr.top + r.y } : null);
            break;
          }
        }
      }, '', { 'fill': ann.color, 'fill-opacity': '.45' });
    } catch (e) { }
  };

  EpubEngine.prototype.epubRemoveAnn = function (ann) {
    if (!this.rendition || !ann.anchor || !ann.anchor.cfiRange) return;
    try { this.rendition.annotations.remove('highlight', ann.anchor.cfiRange); } catch (e) { }
  };

  EpubEngine.prototype.restoreHighlights = function () {
    var list = anns().highlights;
    for (var i = 0; i < list.length; i++) {
      if (list[i].anchor && list[i].anchor.type === 'epub') this.epubAddAnn(list[i]);
    }
  };

  EpubEngine.prototype.annRect = function (ann) {
    if (!this.rendition || !ann.anchor || !ann.anchor.cfiRange) return null;
    try {
      var range = this.rendition.getRange(ann.anchor.cfiRange);
      if (!range) return null;
      var rects = range.getClientRects();
      var r = rects && rects.length ? rects[0] : range.getBoundingClientRect();
      if (!r || (!r.width && !r.height)) return null;
      var fe = null;
      try { fe = range.commonAncestorContainer.ownerDocument.defaultView.frameElement; } catch (e) { }
      var ox = 0, oy = 0;
      if (fe) { var fr = fe.getBoundingClientRect(); ox = fr.left; oy = fr.top; }
      var sr = stageRect();
      if (!sr) return null;
      var x = ox + r.right - sr.left;
      var y = oy + r.top - sr.top;
      if (x < -40 || y < -40 || x > sr.width + 40 || y > sr.height + 40) return null;
      return { x: x, y: y };
    } catch (e) { return null; }
  };

  EpubEngine.prototype.updateRatio = function (loc) {
    var r = 0;
    if (this.locReady && this.book.locations && this.cfi) {
      try { r = this.book.locations.percentageFromCfi(this.cfi) || 0; } catch (e) { r = 0; }
    }
    if (!r && loc && loc.start) {
      var total = (this.book.spine && this.book.spine.length) || 1;
      var idx = loc.start.index || 0;
      var inner = 0;
      if (loc.start.displayed && loc.start.displayed.total > 1) {
        inner = loc.start.displayed.page / loc.start.displayed.total;
      }
      r = clamp((idx + inner) / total, 0, 1);
    }
    this.ratio = clamp(r, 0, 1);
    this.emit();
  };

  EpubEngine.prototype.emit = function () {
    if (R.onProgress) R.onProgress(this.ratio, this.label());
  };

  EpubEngine.prototype.label = function () {
    return Math.round(this.ratio * 100) + '%';
  };

  EpubEngine.prototype.applyTheme = function (themeName, s) {
    var t = THEMES[themeName] || THEMES.dark;
    var th = this.rendition.themes;
    var key = 'leitor-' + themeName;
    th.register(key, {
      'html': { 'background': t.bg + ' !important' },
      'body': {
        'background': t.bg + ' !important',
        'color': t.fg + ' !important',
        'font-family': (FONTS[s.font] || FONTS.serif) + ' !important',
        'line-height': String(s.lineHeight) + ' !important',
        'padding': '0 !important'
      },
      'p, div, span, li, td, th': { 'color': t.fg + ' !important' },
      'a': { 'color': t.link + ' !important' },
      'img': { 'max-width': '100% !important', 'height': 'auto !important' }
    });
    th.select(key);
    th.fontSize(s.fontSize + 'px');
    try { th.override('color-scheme', themeName === 'light' || themeName === 'sepia' ? 'light' : 'dark'); } catch (e) { }
  };

  EpubEngine.prototype.next = function () {
    if (this.rendition) this.rendition.next();
  };

  EpubEngine.prototype.prev = function () {
    if (this.rendition) this.rendition.prev();
  };

  EpubEngine.prototype.gotoRatio = function (r) {
    if (!this.book) return;
    r = clamp(r, 0, 1);
    if (this.locReady) {
      try {
        var cfi = this.book.locations.cfiFromPercentage(r);
        if (cfi) { this.rendition.display(cfi); return; }
      } catch (e) { /* ignora */ }
    }
    var spine = this.book.spine;
    if (spine && spine.length) {
      var idx = clamp(Math.round(r * (spine.length - 1)), 0, spine.length - 1);
      var item = spine.get(idx);
      if (item) this.rendition.display(item.href);
    }
  };

  EpubEngine.prototype.toc = function () {
    var out = [];
    (function walk(items, level) {
      (items || []).forEach(function (it) {
        var label = (it.label || '').replace(/\s+/g, ' ').trim();
        if (label) out.push({ id: it.href, label: label.slice(0, 140), level: level });
        if (it.subitems && it.subitems.length) walk(it.subitems, level + 1);
      });
    })(this._toc, 1);
    return out;
  };

  EpubEngine.prototype.gotoId = function (href) {
    if (this.rendition && href) this.rendition.display(href);
  };

  EpubEngine.prototype.setSettings = function (s) {
    this.settings = s;
    this.applyTheme(this.theme, s);
  };

  EpubEngine.prototype.setTheme = function (t) {
    this.theme = t;
    this.applyTheme(t, this.settings);
  };

  EpubEngine.prototype.destroy = function () {
    try { if (this.rendition) this.rendition.destroy(); } catch (e) { }
    try { if (this.book) this.book.destroy(); } catch (e) { }
    if (this.holder && this.holder.parentNode) this.holder.parentNode.removeChild(this.holder);
  };

  /* ================================================================== *
   * Motor PDF
   * ================================================================== */

  function PdfEngine(stage, buffer) {
    this.stage = stage;
    this.buffer = buffer;
    this.pdf = null;
    this.page = 1;
    this.zoom = 1;
    this.ratio = 0;
    this.busy = false;
    this.pending = null;
  }

  PdfEngine.prototype.mount = function (settings, theme) {
    var self = this;
    this.settings = settings;
    this.theme = theme;

    this.wrap = document.createElement('div');
    this.wrap.className = 'rd-pdf';
    this.canvas = document.createElement('canvas');
    this.wrap.appendChild(this.canvas);
    this.stage.appendChild(this.wrap);

    if (typeof pdfjsLib === 'undefined') {
      return Promise.reject(new Error('pdf.js não carregou.'));
    }
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

    // Blob (do IndexedDB) precisa virar ArrayBuffer antes do pdf.js
    var bufP = (this.buffer && typeof this.buffer.arrayBuffer === 'function')
      ? this.buffer.arrayBuffer()
      : Promise.resolve(this.buffer);
    return bufP.then(function (ab) {
      var data = ab instanceof Uint8Array ? ab : new Uint8Array(ab);
      return pdfjsLib.getDocument({ data: data, isEvalSupported: false }).promise;
    }).then(function (pdf) {
      self.pdf = pdf;
      self.page = 1;
      return self.render();
    });
  };

  PdfEngine.prototype.applyFilter = function () {
    var dark = this.theme === 'dark' || this.theme === 'black';
    var invert = this.settings.pdfInvert && dark;
    this.canvas.style.filter = invert ? 'invert(1) hue-rotate(180deg) brightness(0.92) contrast(0.95)' : 'none';
  };

  PdfEngine.prototype.render = function () {
    var self = this;
    if (!this.pdf) return Promise.resolve();
    if (this.busy) { this.pending = this.page; return Promise.resolve(); }
    this.busy = true;

    var n = clamp(this.page, 1, this.pdf.numPages);
    this.page = n;

    return this.pdf.getPage(n).then(function (page) {
      var base = page.getViewport({ scale: 1 });
      var availW = Math.max(120, self.wrap.clientWidth - 24);
      var availH = Math.max(120, self.wrap.clientHeight - 24);
      var fit = Math.min(availW / base.width, availH / base.height);
      var scale = fit * self.zoom;
      var vp = page.getViewport({ scale: scale });

      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      self.canvas.width = Math.floor(vp.width * dpr);
      self.canvas.height = Math.floor(vp.height * dpr);
      self.canvas.style.width = Math.floor(vp.width) + 'px';
      self.canvas.style.height = Math.floor(vp.height) + 'px';

      var ctx = self.canvas.getContext('2d');
      ctx.save();
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, self.canvas.width, self.canvas.height);
      ctx.restore();

      return page.render({
        canvasContext: ctx,
        viewport: vp,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null
      }).promise;
    }).then(function () {
      self.busy = false;
      self.applyFilter();
      self.ratio = self.pdf.numPages > 1 ? (self.page - 1) / (self.pdf.numPages - 1) : 0;
      self.emit();
      refreshAnnUI();
      if (self.pending !== null && self.pending !== self.page) {
        self.page = self.pending;
        self.pending = null;
        self.render();
      }
    }).catch(function (e) {
      self.busy = false;
      console.error(e);
    });
  };

  PdfEngine.prototype.viewKey = function () {
    return 'pdf' + this.page;
  };

  PdfEngine.prototype.toViewPoint = function (cx, cy) {
    if (!this.canvas) return null;
    var r = this.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return [clamp((cx - r.left) / r.width, -0.2, 1.2), clamp((cy - r.top) / r.height, -0.2, 1.2)];
  };

  PdfEngine.prototype.fromViewPoint = function (fx, fy) {
    if (!this.canvas) return null;
    var r = this.canvas.getBoundingClientRect();
    var sr = stageRect();
    if (!sr) return null;
    return { x: r.left - sr.left + fx * r.width, y: r.top - sr.top + fy * r.height };
  };

  PdfEngine.prototype.annRect = function () { return null; };

  PdfEngine.prototype.emit = function () {
    if (R.onProgress) R.onProgress(this.ratio, this.label());
  };

  PdfEngine.prototype.label = function () {
    return this.page + ' / ' + (this.pdf ? this.pdf.numPages : '?');
  };

  PdfEngine.prototype.next = function () {
    if (!this.pdf || this.page >= this.pdf.numPages) return;
    this.page++;
    this.render();
  };

  PdfEngine.prototype.prev = function () {
    if (!this.pdf || this.page <= 1) return;
    this.page--;
    this.render();
  };

  PdfEngine.prototype.gotoRatio = function (r) {
    if (!this.pdf) return;
    r = clamp(r, 0, 1);
    this.page = clamp(Math.round(r * (this.pdf.numPages - 1)) + 1, 1, this.pdf.numPages);
    this.render();
  };

  PdfEngine.prototype.toc = function () { return []; };
  PdfEngine.prototype.gotoId = function () { };

  PdfEngine.prototype.setSettings = function (s) {
    this.settings = s;
    this.applyFilter();
    this.render();
  };

  PdfEngine.prototype.setTheme = function (t) {
    this.theme = t;
    this.applyFilter();
  };

  PdfEngine.prototype.destroy = function () {
    try { if (this.pdf) this.pdf.destroy(); } catch (e) { }
    if (this.wrap && this.wrap.parentNode) this.wrap.parentNode.removeChild(this.wrap);
  };

  /* ================================================================== *
   * Interface do leitor
   * ================================================================== */

  function showPanel(kind) {
    var panel = $('rd-panel');
    if (!panel) return;
    if (R.panel === kind) { closePanel(); return; }
    R.panel = kind;
    panel.hidden = false;
    panel.innerHTML = '';
    panel.dataset.kind = kind;

    var head = document.createElement('div');
    head.className = 'panel-head';
    var h = document.createElement('h2');
    h.textContent = kind === 'toc' ? 'Sumário' : kind === 'marks' ? 'Marcadores' : kind === 'comments' ? 'Comentários' : 'Aparência';
    var x = document.createElement('button');
    x.className = 'icon-btn';
    x.textContent = '✕';
    x.title = 'Fechar';
    x.onclick = closePanel;
    head.appendChild(h);
    head.appendChild(x);
    panel.appendChild(head);

    var body = document.createElement('div');
    body.className = 'panel-body';
    panel.appendChild(body);

    if (kind === 'toc') renderToc(body);
    else if (kind === 'marks') renderMarks(body);
    else if (kind === 'comments') renderComments(body);
    else renderAppearance(body);
  }

  function closePanel() {
    R.panel = null;
    var panel = $('rd-panel');
    if (panel) { panel.hidden = true; panel.innerHTML = ''; }
  }

  function renderToc(body) {
    var items = R.engine ? R.engine.toc() : [];
    if (!items.length) {
      body.innerHTML = '<p class="muted">Este livro não tem sumário detectado.</p>';
      return;
    }
    var list = document.createElement('div');
    list.className = 'toc-list';
    items.forEach(function (it) {
      var b = document.createElement('button');
      b.className = 'toc-item lvl' + Math.min(4, it.level || 1);
      b.textContent = it.label;
      b.onclick = function () {
        if (R.engine) R.engine.gotoId(it.id);
        closePanel();
      };
      list.appendChild(b);
    });
    body.appendChild(list);
  }

  function renderMarks(body) {
    var marks = (R.book && R.book.bookmarks) || [];
    if (!marks.length) {
      body.innerHTML = '<p class="muted">Nenhum marcador ainda. Use o botão de marcador na barra superior.</p>';
      return;
    }
    var list = document.createElement('div');
    list.className = 'toc-list';
    marks.slice().reverse().forEach(function (m) {
      var row = document.createElement('div');
      row.className = 'mark-row';

      var b = document.createElement('button');
      b.className = 'toc-item';
      b.innerHTML = '<span class="mark-label"></span><span class="mark-sub"></span>';
      b.querySelector('.mark-label').textContent = m.label || 'Marcador';
      b.querySelector('.mark-sub').textContent = m.sub || '';
      b.onclick = function () {
        if (R.engine) {
          if (m.id && R.engine.gotoId) R.engine.gotoId(m.id);
          else R.engine.gotoRatio(m.ratio || 0);
        }
        closePanel();
      };

      var del = document.createElement('button');
      del.className = 'icon-btn del';
      del.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#i-trash"/></svg>';
      del.title = 'Excluir marcador';
      del.setAttribute('aria-label', 'Excluir marcador');
      del.onclick = function () {
        R.book.bookmarks = (R.book.bookmarks || []).filter(function (x) { return x.key !== m.key; });
        L.db.put(R.book);
        renderMarks(body);
      };

      row.appendChild(b);
      row.appendChild(del);
      list.appendChild(row);
    });
    body.appendChild(list);
  }

  function renderAppearance(body) {
    var s = R.settings;

    function group(title) {
      var g = document.createElement('div');
      g.className = 'set-group';
      var t = document.createElement('div');
      t.className = 'set-title';
      t.textContent = title;
      g.appendChild(t);
      body.appendChild(g);
      return g;
    }

    function slider(g, label, key, min, max, step, fmt) {
      var row = document.createElement('label');
      row.className = 'set-row';
      var name = document.createElement('span');
      name.textContent = label;
      var val = document.createElement('span');
      val.className = 'set-val';
      var input = document.createElement('input');
      input.type = 'range';
      input.min = min; input.max = max; input.step = step;
      input.value = s[key];
      val.textContent = fmt ? fmt(s[key]) : s[key];
      input.oninput = function () {
        s[key] = parseFloat(input.value);
        val.textContent = fmt ? fmt(s[key]) : s[key];
        applyLive(key);
      };
      var top = document.createElement('div');
      top.className = 'set-top';
      top.appendChild(name);
      top.appendChild(val);
      row.appendChild(top);
      row.appendChild(input);
      g.appendChild(row);
    }

    var themesG = group('Tema');
    var themes = document.createElement('div');
    themes.className = 'swatches';
    ['dark', 'black', 'light', 'sepia'].forEach(function (name) {
      var b = document.createElement('button');
      b.className = 'swatch sw-' + name + (R.theme === name ? ' on' : '');
      b.title = { dark: 'Escuro', black: 'Preto', light: 'Claro', sepia: 'Sépia' }[name];
      b.onclick = function () {
        R.theme = name;
        Array.prototype.forEach.call(themes.children, function (c) { c.classList.remove('on'); });
        b.classList.add('on');
        if (R.engine) R.engine.setTheme(name);
        document.documentElement.dataset.theme = name;
        persist();
      };
      themes.appendChild(b);
    });
    themesG.appendChild(themes);

    var textG = group('Texto');
    slider(textG, 'Tamanho', 'fontSize', 13, 32, 1, function (v) { return v + ' px'; });
    slider(textG, 'Entrelinha', 'lineHeight', 1.2, 2.4, 0.02, function (v) { return v.toFixed(2); });

    var famRow = document.createElement('div');
    famRow.className = 'seg-row';
    [['serif', 'Serifada'], ['sans', 'Sem serifa'], ['mono', 'Mono']].forEach(function (f) {
      var b = document.createElement('button');
      b.className = 'seg' + (s.font === f[0] ? ' on' : '');
      b.textContent = f[1];
      b.onclick = function () {
        s.font = f[0];
        Array.prototype.forEach.call(famRow.children, function (c) { c.classList.remove('on'); });
        b.classList.add('on');
        applyLive('font');
      };
      famRow.appendChild(b);
    });
    textG.appendChild(famRow);

    var pageG = group('Página');
    slider(pageG, 'Margem lateral', 'marginX', 16, 140, 2, function (v) { return v + ' px'; });
    slider(pageG, 'Margem vertical', 'marginY', 12, 140, 2, function (v) { return v + ' px'; });
    slider(pageG, 'Largura do texto', 'measure', 420, 1100, 10, function (v) { return v + ' px'; });

    var modeRow = document.createElement('div');
    modeRow.className = 'seg-row';
    [['paginated', 'Páginas'], ['scroll', 'Rolagem']].forEach(function (m) {
      var b = document.createElement('button');
      b.className = 'seg' + (s.mode === m[0] ? ' on' : '');
      b.textContent = m[1];
      b.onclick = function () {
        s.mode = m[0];
        Array.prototype.forEach.call(modeRow.children, function (c) { c.classList.remove('on'); });
        b.classList.add('on');
        applyLive('mode');
      };
      modeRow.appendChild(b);
    });
    pageG.appendChild(modeRow);

    if (R.book && (R.book.format === 'pdf')) {
      var pdfG = group('PDF');
      var inv = document.createElement('label');
      inv.className = 'set-row check';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !!s.pdfInvert;
      cb.onchange = function () { s.pdfInvert = cb.checked; applyLive('pdf'); };
      var span = document.createElement('span');
      span.textContent = 'Inverter cores no tema escuro';
      inv.appendChild(cb);
      inv.appendChild(span);
      pdfG.appendChild(inv);
    }
  }

  var liveTimer = null;
  function applyLive() {
    clearTimeout(liveTimer);
    liveTimer = setTimeout(function () {
      if (R.engine) R.engine.setSettings(R.settings);
      persist();
    }, 220);
  }

  function persist() {
    if (!R.settings) return;
    L.db.setSetting('reader', R.settings);
    L.db.setSetting('theme', R.theme);
  }

  /* ------------------------------------------------------------------ */

  function setTitle(book) {
    var t = $('rd-title');
    if (!t) return;
    t.textContent = book.title || 'Sem título';
    t.title = (book.title || '') + (book.author ? ' — ' + book.author : '');
  }

  function showBar() {
    document.body.classList.remove('reading');
  }
  function hideBar() {
    document.body.classList.add('reading');
  }

  function progressCb(ratio, label) {
    R.ratio = ratio;
    var pos = $('rd-pos');
    if (pos) pos.textContent = label || '';
    var sl = $('rd-slider');
    if (sl && document.activeElement !== sl) sl.value = String(Math.round(ratio * 1000));
    if (R.notify) R.notify(ratio, label);
  }

  function saveProgress(ratio) {
    if (!R.book) return;
    R.book.progress = ratio;
    R.book.lastOpened = Date.now();
    R.book.updatedAt = Date.now();
    R.book.lastLocation = R.engine && R.engine.cfi ? R.engine.cfi : (R.engine && R.engine.page) || null;
    L.db.put(R.book);
  }

  var saveTimer = null;
  function scheduleSave(ratio) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { saveProgress(ratio); }, 900);
  }

  function open(book, settings, theme, onProgress) {
    R.book = book;
    R.settings = Object.assign({}, DEFAULTS, settings || {});
    R.theme = theme || 'dark';
    R.notify = onProgress || null;
    R.onProgress = null;
    R.ratio = book.progress || 0;
    R.panel = null;
    if (!book.annotations) book.annotations = { highlights: [], strokes: [] };
    if (!book.annotations.highlights) book.annotations.highlights = [];
    if (!book.annotations.strokes) book.annotations.strokes = [];
    R.tool = null;
    R.pendingSel = null;
    R.openAnn = null;

    var panel = $('rd-panel');
    if (panel) { panel.hidden = true; panel.innerHTML = ''; }

    var stage = $('rd-stage');
    stage.innerHTML = '';
    setupAnnLayer(stage);
    setTitle(book);
    showBar();

    document.documentElement.dataset.theme = R.theme;

    var sl = $('rd-slider');
    if (sl) sl.value = String(Math.round(R.ratio * 1000));

    var startRatio = R.ratio;
    var engine;

    R.onProgress = function (ratio, label) {
      progressCb(ratio, label);
      scheduleSave(ratio);
    };

    var format = book.format;

    if (format === 'epub') {
      engine = new EpubEngine(stage, book.fileBlob);
      engine.cfi = book.lastLocation && /^epubcfi/.test(book.lastLocation) ? book.lastLocation : null;
      R.engine = engine;
      return engine.mount(R.settings, R.theme).then(function () {
        bindReaderEvents();
        engine.restoreHighlights();
        refreshAnnUI();
      }).catch(function (e) {
        console.error(e);
        fail('Não foi possível abrir este EPUB: ' + (e && e.message ? e.message : e));
      });
    }

    if (format === 'pdf') {
      engine = new PdfEngine(stage, book.fileBlob);
      R.engine = engine;
      return engine.mount(R.settings, R.theme).then(function () {
        bindReaderEvents();
        if (book.lastLocation) {
          var p = parseInt(book.lastLocation, 10);
          if (p > 0) { engine.page = p; engine.render(); }
        } else if (startRatio > 0) {
          engine.gotoRatio(startRatio);
        }
      }).catch(function (e) {
        console.error(e);
        fail('Não foi possível abrir este PDF: ' + (e && e.message ? e.message : e));
      });
    }

    engine = new HtmlEngine(stage, book.html, book.css);
    R.engine = engine;
    return engine.mount(R.settings, R.theme).then(function () {
      engine.bindScroll();
      bindReaderEvents();
      if (startRatio > 0) engine.gotoRatio(startRatio);
      engine.emit();
    }).catch(function (e) {
      console.error(e);
      fail('Não foi possível abrir este livro: ' + (e && e.message ? e.message : e));
    });
  }

  function fail(msg) {
    var stage = $('rd-stage');
    stage.innerHTML = '';
    var box = document.createElement('div');
    box.className = 'rd-error';
    box.textContent = msg;
    stage.appendChild(box);
  }

  function bindReaderEvents() {
    // re-render do PDF ao redimensionar
    window.addEventListener('resize', onResize);
  }

  var resizeTimer = null;
  function onResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      sizeDrawCanvas();
      if (!R.engine) return;
      if (R.engine instanceof HtmlEngine) R.engine.relayout();
      else if (R.engine instanceof PdfEngine) R.engine.render();
      refreshAnnUI();
    }, 200);
  }

  function close() {
    flushAnns();
    hideSelbar();
    closeAnnPopup(true);
    setTool(null);
    if (R.engine) {
      if (R.book) saveProgress(R.ratio);
      try { R.engine.destroy(); } catch (e) { }
    }
    R.engine = null;
    R.book = null;
    var stage = $('rd-stage');
    if (stage) stage.innerHTML = '';
    closePanel();
    document.body.classList.remove('reading');
  }

  function next() { if (R.engine) R.engine.next(); }
  function prev() { if (R.engine) R.engine.prev(); }

  function gotoRatio(r) {
    if (!R.engine) return;
    R.engine.gotoRatio(r);
  }

  function addBookmark() {
    if (!R.book || !R.engine) return;
    var marks = R.book.bookmarks || (R.book.bookmarks = []);
    var key = 'm' + Date.now();
    var label = 'Marcador ' + (marks.length + 1);
    var toc = [];
    try { toc = R.engine.toc(); } catch (e) { }
    var ratio = R.ratio;

    // tenta nomear pelo capítulo atual
    if (toc.length) {
      var best = null;
      for (var i = 0; i < toc.length; i++) {
        var it = toc[i];
        if (it.ratio !== undefined) {
          if (it.ratio <= ratio + 0.0001) best = it;
        }
      }
      if (best && best.label) label = best.label;
    }

    marks.push({
      key: key,
      label: label,
      sub: R.engine.label ? R.engine.label() : '',
      ratio: ratio,
      id: R.engine.cfi || null,
      at: Date.now()
    });
    R.book.updatedAt = Date.now();
    L.db.put(R.book);
    toast('Marcador adicionado');
    if (R.panel === 'marks') showPanel('marks');
  }

  function setTheme(name) {
    if (!THEMES[name]) name = 'dark';
    R.theme = name;
    if (R.engine) R.engine.setTheme(name);
    document.documentElement.dataset.theme = name;
    if (R.settings) persist();
  }

  function toast(msg) {
    var t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(t._t);
    t._t = setTimeout(function () { t.classList.remove('on'); }, 1800);
  }

  /* ================================================================== *
   * Anotações: marca-texto, caneta/marcador, comentários (balãozinho)
   * ================================================================== */

  var COLORS = [
    { name: 'Amarelo', hex: '#ffd94d' },
    { name: 'Azul', hex: '#5aa2ff' },
    { name: 'Verde', hex: '#58d68d' },
    { name: 'Vermelho', hex: '#ff6b6b' },
    { name: 'Rosa', hex: '#ff8fc7' },
    { name: 'Laranja', hex: '#ffa94d' }
  ];

  function anns() {
    if (!R.book) return { highlights: [], strokes: [] };
    if (!R.book.annotations) R.book.annotations = { highlights: [], strokes: [] };
    if (!R.book.annotations.highlights) R.book.annotations.highlights = [];
    if (!R.book.annotations.strokes) R.book.annotations.strokes = [];
    return R.book.annotations;
  }

  var annSaveTimer = null;
  function saveAnns() {
    clearTimeout(annSaveTimer);
    annSaveTimer = setTimeout(flushAnns, 300);
  }
  function flushAnns() {
    clearTimeout(annSaveTimer);
    if (R.book) {
      R.book.updatedAt = Date.now();
      L.db.put(R.book);
    }
  }

  function newAnnId() {
    return 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function stageRect() {
    var st = $('rd-stage');
    return st ? st.getBoundingClientRect() : null;
  }

  function engineViewKey() {
    var e = R.engine;
    if (!e || typeof e.viewKey !== 'function') return '';
    try { return e.viewKey(); } catch (err) { return ''; }
  }

  function setupAnnLayer(stage) {
    if (!stage) return;
    R.drawCvs = document.createElement('canvas');
    R.drawCvs.id = 'rd-draw';
    R.drawCvs.style.pointerEvents = 'none';
    R.drawCvs.style.touchAction = 'none';
    stage.appendChild(R.drawCvs);
    R.annLayer = document.createElement('div');
    R.annLayer.id = 'rd-ann-layer';
    stage.appendChild(R.annLayer);
    wireDrawPointer();
    sizeDrawCanvas();
    buildDots($('rd-sel-colors'), R.color, function (hex) {
      createHighlightFromSelection(hex, false);
    });
    wireAnnUIOnce();
    updateToolButtons();
  }

  function sizeDrawCanvas() {
    var cvs = R.drawCvs;
    if (!cvs) return;
    var st = $('rd-stage');
    if (!st) return;
    var w = st.clientWidth, h = st.clientHeight;
    if (!w || !h) return;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    if (cvs.width !== Math.round(w * dpr) || cvs.height !== Math.round(h * dpr)) {
      cvs.width = Math.round(w * dpr);
      cvs.height = Math.round(h * dpr);
    }
    R.drawW = w; R.drawH = h; R.drawDpr = dpr;
    var ctx = cvs.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  var annRaf = null;
  function refreshAnnUI() {
    if (annRaf !== null) return;
    annRaf = (window.requestAnimationFrame || function (cb) { return setTimeout(cb, 16); })(function () {
      annRaf = null;
      if (!R.engine || !R.book) return;
      sizeDrawCanvas();
      drawStrokes();
      refreshBalloons();
    });
  }

  function strokeLineWidth(kind) {
    var w = R.drawW || 300;
    if (kind === 'marker') return Math.max(6, w * 0.05);
    return Math.max(2, w * 0.0035);
  }

  function drawStrokePath(ctx, s, eng) {
    if (!s.points || s.points.length < 2 || !eng.fromViewPoint) return;
    ctx.save();
    ctx.globalAlpha = s.kind === 'marker' ? 0.35 : 0.95;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = strokeLineWidth(s.kind);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (var i = 0; i < s.points.length; i++) {
      var p = eng.fromViewPoint(s.points[i][0], s.points[i][1]);
      if (!p) continue;
      if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawStrokes(extra) {
    var cvs = R.drawCvs;
    if (!cvs || !R.engine) return;
    var ctx = cvs.getContext('2d');
    ctx.clearRect(0, 0, R.drawW || 0, R.drawH || 0);
    var vk = engineViewKey();
    var list = anns().strokes;
    for (var i = 0; i < list.length; i++) {
      if (list[i].view !== vk) continue;
      drawStrokePath(ctx, list[i], R.engine);
    }
    if (extra) drawStrokePath(ctx, extra, R.engine);
  }

  function addBalloon(layer, ann, x, y) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'ann-balloon';
    b.style.left = x + 'px';
    b.style.top = y + 'px';
    b.style.background = ann.color;
    b.title = (ann.comment && ann.comment.slice(0, 60)) || (ann.text ? ann.text.slice(0, 60) : 'Comentário');
    b.setAttribute('aria-label', 'Abrir comentário');
    b.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#i-comment"/></svg>';
    b.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var rc = b.getBoundingClientRect();
      openAnnPopup(ann, { x: rc.left, y: rc.top });
    });
    layer.appendChild(b);
  }

  function refreshBalloons() {
    var layer = R.annLayer;
    if (!layer || !R.engine) return;
    layer.innerHTML = '';
    var data = anns();
    var i, ann, r, p;
    for (i = 0; i < data.highlights.length; i++) {
      ann = data.highlights[i];
      if (!R.engine.annRect) continue;
      try { r = R.engine.annRect(ann); } catch (e) { r = null; }
      if (r) addBalloon(layer, ann, r.x, r.y);
    }
    var vk = engineViewKey();
    for (i = 0; i < data.strokes.length; i++) {
      ann = data.strokes[i];
      if (ann.view !== vk || !ann.points || !ann.points.length) continue;
      p = R.engine.fromViewPoint ? R.engine.fromViewPoint(ann.points[0][0], ann.points[0][1]) : null;
      if (p) addBalloon(layer, ann, p.x - 6, p.y - 22);
    }
  }

  function toolDrawsHere() {
    if (!R.tool || !R.engine) return false;
    if (R.tool === 'pen') return true;
    if (R.tool === 'highlight') return R.engine instanceof PdfEngine;
    return false;
  }

  function updateToolButtons() {
    var hl = $('rd-hl'), pen = $('rd-pen');
    if (hl) hl.classList.toggle('on', R.tool === 'highlight');
    if (pen) pen.classList.toggle('on', R.tool === 'pen');
  }

  function setTool(t) {
    R.tool = t || null;
    closeAnnPopup(true);
    hideSelbar();
    updateToolButtons();
    if (R.drawCvs) R.drawCvs.style.pointerEvents = toolDrawsHere() ? 'auto' : 'none';
  }

  function toggleTool(t) {
    setTool(R.tool === t ? null : t);
  }

  var curStroke = null;

  function findStrokeNear(cx, cy) {
    var eng = R.engine;
    if (!eng || !eng.fromViewPoint) return null;
    var sr = stageRect();
    if (!sr) return null;
    var relX = cx - sr.left, relY = cy - sr.top;
    var vk = engineViewKey();
    var list = anns().strokes;
    var best = null, bestD = 16;
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      if (s.view !== vk) continue;
      for (var j = 0; j < s.points.length; j++) {
        var p = eng.fromViewPoint(s.points[j][0], s.points[j][1]);
        if (!p) continue;
        var d = Math.hypot(p.x - relX, p.y - relY);
        if (d < bestD) { bestD = d; best = s; }
      }
    }
    return best;
  }

  function wireDrawPointer() {
    var cvs = R.drawCvs;
    if (!cvs || cvs._wired) return;
    cvs._wired = true;
    cvs.style.touchAction = 'none';
    var ultimoPointer = 0;

    function startStroke(cx, cy) {
      if (!toolDrawsHere()) return false;
      var pt = R.engine.toViewPoint ? R.engine.toViewPoint(cx, cy) : null;
      if (!pt) return false;
      curStroke = {
        kind: R.tool === 'highlight' ? 'marker' : 'pen',
        color: R.color,
        view: engineViewKey(),
        points: [pt],
        sx: cx, sy: cy, moved: false
      };
      drawStrokes(curStroke);
      return true;
    }
    function moveStroke(cx, cy) {
      if (!curStroke) return;
      if (!curStroke.moved && Math.hypot(cx - curStroke.sx, cy - curStroke.sy) > 5) curStroke.moved = true;
      if (!curStroke.moved) return;
      var pt = R.engine.toViewPoint ? R.engine.toViewPoint(cx, cy) : null;
      if (!pt) return;
      var pts = curStroke.points;
      var last = pts[pts.length - 1];
      if (Math.abs(pt[0] - last[0]) < 0.001 && Math.abs(pt[1] - last[1]) < 0.001) return;
      pts.push(pt);
      drawStrokes(curStroke);
    }
    function upStroke(cx, cy) {
      if (!curStroke) return;
      var done = curStroke;
      curStroke = null;
      if (!done.moved) {
        var hit = findStrokeNear(cx, cy);
        drawStrokes();
        if (hit) openAnnPopup(hit, { x: cx, y: cy });
        return;
      }
      var ann = {
        id: newAnnId(),
        color: done.color,
        kind: done.kind,
        comment: '',
        createdAt: Date.now(),
        view: done.view,
        points: done.points
      };
      anns().strokes.push(ann);
      saveAnns();
      drawStrokes();
      refreshBalloons();
      openAnnPopup(ann, { x: cx, y: cy });
    }

    cvs.addEventListener('pointerdown', function (ev) {
      ultimoPointer = Date.now();
      if (!toolDrawsHere()) return;
      try { cvs.setPointerCapture(ev.pointerId); } catch (e) { }
      startStroke(ev.clientX, ev.clientY);
    });
    cvs.addEventListener('pointermove', function (ev) {
      ultimoPointer = Date.now();
      moveStroke(ev.clientX, ev.clientY);
    });
    cvs.addEventListener('pointerup', function (ev) {
      ultimoPointer = Date.now();
      upStroke(ev.clientX, ev.clientY);
    });
    cvs.addEventListener('pointercancel', function () { curStroke = null; drawStrokes(); });

    // Fallback por eventos de toque (navegadores móveis onde pointer
    // events falham ou são interrompidos): mesmas funções de desenho.
    cvs.addEventListener('touchstart', function (ev) {
      if (Date.now() - ultimoPointer < 700) return;
      if (!toolDrawsHere()) return;
      ev.preventDefault();
      var t = ev.changedTouches && ev.changedTouches[0];
      if (t) startStroke(t.clientX, t.clientY);
    }, { passive: false });
    cvs.addEventListener('touchmove', function (ev) {
      if (Date.now() - ultimoPointer < 700) return;
      if (!curStroke) return;
      ev.preventDefault();
      var t = ev.changedTouches && ev.changedTouches[0];
      if (t) moveStroke(t.clientX, t.clientY);
    }, { passive: false });
    cvs.addEventListener('touchend', function (ev) {
      if (Date.now() - ultimoPointer < 700) return;
      if (!curStroke) return;
      ev.preventDefault();
      var t = ev.changedTouches && ev.changedTouches[0];
      if (t) upStroke(t.clientX, t.clientY);
    }, { passive: false });
    cvs.addEventListener('touchcancel', function () { curStroke = null; drawStrokes(); });
  }

  function buildDots(container, current, cb) {
    if (!container) return;
    container.innerHTML = '';
    COLORS.forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'cdot' + (c.hex === current ? ' on' : '');
      b.style.background = c.hex;
      b.dataset.hex = c.hex;
      b.title = c.name;
      b.setAttribute('aria-label', c.name);
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        cb(c.hex);
      });
      container.appendChild(b);
    });
  }

  function showSelbarForRect(clientX, clientY) {
    var bar = $('rd-selbar');
    if (!bar || !R.book) return;
    buildDots($('rd-sel-colors'), R.color, function (hex) {
      createHighlightFromSelection(hex, false);
    });
    bar.hidden = false;
    var w = bar.offsetWidth || 260;
    var x = Math.min(Math.max(8, clientX - w / 2), Math.max(8, window.innerWidth - w - 8));
    var y = clientY - 52;
    if (y < 8) y = clientY + 24;
    bar.style.left = x + 'px';
    bar.style.top = y + 'px';
  }

  function hideSelbar() {
    var bar = $('rd-selbar');
    if (bar) bar.hidden = true;
  }

  function createHighlightFromSelection(color, openEditor) {
    var eng = R.engine;
    if (!eng || !R.pendingSel) return;
    R.color = color;
    var ann = null;
    if (eng instanceof HtmlEngine && R.pendingSel.type === 'html') {
      ann = {
        id: newAnnId(), color: color, comment: '',
        text: String(R.pendingSel.text || '').slice(0, 200), createdAt: Date.now(),
        anchor: { type: 'html', start: R.pendingSel.start, end: R.pendingSel.end }
      };
      anns().highlights.push(ann);
      eng.wrapHighlight(ann);
    } else if (eng instanceof EpubEngine && R.pendingSel.type === 'epub') {
      ann = {
        id: newAnnId(), color: color, comment: '',
        text: String(R.pendingSel.text || '').slice(0, 200), createdAt: Date.now(),
        anchor: { type: 'epub', cfiRange: R.pendingSel.cfiRange }
      };
      anns().highlights.push(ann);
      eng.epubAddAnn(ann);
    }
    R.pendingSel = null;
    hideSelbar();
    if (!ann) return;
    saveAnns();
    refreshAnnUI();
    if (openEditor) {
      var r = null;
      try { r = eng.annRect ? eng.annRect(ann) : null; } catch (e) { }
      var sr = stageRect();
      openAnnPopup(ann, r && sr ? { x: sr.left + r.x, y: sr.top + r.y } : null);
    } else {
      toast('Texto marcado');
    }
  }

  function applyAnnColor(ann, hex) {
    ann.color = hex;
    var eng = R.engine;
    if (eng && ann.anchor) {
      if (eng instanceof HtmlEngine) {
        var doc = eng.doc();
        if (doc) {
          var marks = doc.querySelectorAll('mark[data-ann="' + ann.id + '"]');
          for (var i = 0; i < marks.length; i++) marks[i].style.background = hex;
        }
      } else if (eng instanceof EpubEngine) {
        eng.epubRemoveAnn(ann);
        eng.epubAddAnn(ann);
      }
    }
    drawStrokes();
    refreshBalloons();
  }

  function deleteAnn(ann) {
    var data = anns();
    var eng = R.engine;
    var i;
    for (i = 0; i < data.highlights.length; i++) {
      if (data.highlights[i].id === ann.id) {
        if (eng instanceof HtmlEngine) eng.unwrapHighlight(ann.id);
        else if (eng instanceof EpubEngine) eng.epubRemoveAnn(ann);
        data.highlights.splice(i, 1);
        break;
      }
    }
    for (i = 0; i < data.strokes.length; i++) {
      if (data.strokes[i].id === ann.id) { data.strokes.splice(i, 1); break; }
    }
    saveAnns();
    refreshAnnUI();
  }

  function openAnnPopup(ann, rect) {
    if (!ann) return;
    closeAnnPopup(true);
    var pop = $('rd-annpop');
    if (!pop) return;
    R.openAnn = { ann: ann, origColor: ann.color };
    $('rd-ann-kind').textContent = ann.anchor ? 'Marca-texto' : (ann.kind === 'marker' ? 'Marcador' : 'Desenho');
    var q = $('rd-ann-quote');
    q.textContent = ann.text || '';
    q.style.display = ann.text ? '' : 'none';
    var when = $('rd-ann-when');
    if (!when) {
      when = document.createElement('div');
      when.id = 'rd-ann-when';
      when.className = 'ann-when';
      q.parentNode.insertBefore(when, q.nextSibling);
    }
    when.textContent = ann.comment ? 'Comentado em ' + fmtWhen(ann.commentAt || ann.createdAt) : '';
    when.style.display = ann.comment ? '' : 'none';
    $('rd-ann-txt').value = ann.comment || '';
    buildDots($('rd-ann-colors'), ann.color, function (hex) {
      if (!R.openAnn) return;
      applyAnnColor(R.openAnn.ann, hex);
      var row = $('rd-ann-colors');
      if (row) {
        for (var i = 0; i < row.children.length; i++) {
          row.children[i].classList.toggle('on', row.children[i].dataset.hex === hex);
        }
      }
    });
    pop.hidden = false;
    var pw = pop.offsetWidth || 330, ph = pop.offsetHeight || 240;
    var x = rect ? rect.x + 14 : window.innerWidth - pw - 16;
    var y = rect ? rect.y : 80;
    if (rect && x + pw > window.innerWidth - 8) x = rect.x - pw - 10;
    x = Math.min(Math.max(8, x), Math.max(8, window.innerWidth - pw - 8));
    if (rect && y + ph > window.innerHeight - 8) y = rect.y - ph - 10;
    y = Math.min(Math.max(8, y), Math.max(8, window.innerHeight - ph - 8));
    pop.style.left = x + 'px';
    pop.style.top = y + 'px';
    var ta = $('rd-ann-txt');
    if (ta) { try { ta.focus(); } catch (e) { } }
  }

  function closeAnnPopup(revert) {
    var pop = $('rd-annpop');
    if (pop) pop.hidden = true;
    if (R.openAnn) {
      if (revert && R.openAnn.ann.color !== R.openAnn.origColor) {
        applyAnnColor(R.openAnn.ann, R.openAnn.origColor);
      }
      R.openAnn = null;
    }
    refreshAnnUI();
  }

  function fmtWhen(ts) {
    if (!ts) return '';
    try {
      return new Date(ts).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch (e) { return ''; }
  }

  function renderComments(body) {
    var data = anns();
    var list = [];
    data.highlights.forEach(function (a) { if (a.comment) list.push(a); });
    data.strokes.forEach(function (a) { if (a.comment) list.push(a); });
    if (!list.length) {
      body.innerHTML = '<p class="muted">Nenhum comentário ainda. Toque no balãozinho de um grifo ou desenho para comentar.</p>';
      return;
    }
    list.sort(function (x, y) { return (y.commentAt || y.createdAt || 0) - (x.commentAt || x.createdAt || 0); });
    var wrap = document.createElement('div');
    wrap.className = 'toc-list';
    list.forEach(function (ann) {
      var row = document.createElement('div');
      row.className = 'mark-row';
      var chip = document.createElement('span');
      chip.className = 'ann-chip';
      chip.style.background = ann.color;
      var b = document.createElement('button');
      b.className = 'toc-item';
      b.innerHTML = '<span class="mark-label"></span><span class="mark-sub ann-txt"></span><span class="ann-when"></span>';
      var label = ann.text ? ('“' + ann.text + '”') : (ann.kind === 'marker' ? 'Marcador' : 'Desenho');
      b.querySelector('.mark-label').textContent = label;
      b.querySelector('.ann-txt').textContent = ann.comment;
      b.querySelector('.ann-when').textContent = fmtWhen(ann.commentAt || ann.createdAt);
      b.onclick = function () {
        closePanel();
        gotoAnn(ann);
      };
      var del = document.createElement('button');
      del.className = 'icon-btn del';
      del.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#i-trash"/></svg>';
      del.title = 'Excluir';
      del.setAttribute('aria-label', 'Excluir comentário');
      del.onclick = function () {
        deleteAnn(ann);
        renderComments(body);
      };
      row.appendChild(chip);
      row.appendChild(b);
      row.appendChild(del);
      wrap.appendChild(row);
    });
    body.appendChild(wrap);
  }

  function gotoAnn(ann) {
    var eng = R.engine;
    if (!eng || !ann) return;
    var done = function () {
      setTimeout(function () {
        var r = null;
        try { r = eng.annRect ? eng.annRect(ann) : null; } catch (e) { }
        var sr = stageRect();
        if (!r && ann.points && ann.points.length && eng.fromViewPoint) {
          try { r = eng.fromViewPoint(ann.points[0][0], ann.points[0][1]); } catch (e) { }
        }
        openAnnPopup(ann, r && sr ? { x: sr.left + r.x, y: sr.top + r.y } : null);
      }, 350);
    };
    try {
      if (ann.anchor && ann.anchor.type === 'html' && eng instanceof HtmlEngine) {
        var doc = eng.doc();
        var mk = doc && doc.querySelector('mark[data-ann="' + ann.id + '"]');
        if (mk) {
          if (eng.settings.mode === 'scroll') {
            try { mk.scrollIntoView({ block: 'center' }); } catch (e) { mk.scrollIntoView(); }
          } else {
            var book = doc.getElementById('book');
            if (book) {
              var prevT = book.style.transform;
              book.style.transform = 'translateX(0)';
              var bx = book.getBoundingClientRect().left;
              var rx = mk.getBoundingClientRect().left;
              book.style.transform = prevT;
              eng.gotoPage(Math.round((rx - bx) / (eng.pw + eng.gap)));
            }
          }
        }
        done();
      } else if (ann.anchor && ann.anchor.type === 'epub' && eng instanceof EpubEngine) {
        var p = eng.rendition.display(ann.anchor.cfiRange);
        if (p && p.then) p.then(done, done); else done();
      } else if (!ann.anchor && ann.points) {
        var m = /(\d+)$/.exec(ann.view || '');
        var num = m ? parseInt(m[1], 10) : 0;
        if (eng instanceof PdfEngine) {
          eng.page = Math.max(1, num || 1);
          eng.render();
          setTimeout(done, 700);
        } else if (eng instanceof HtmlEngine) {
          if (eng.settings.mode === 'scroll') eng.gotoRatio(ann.points[0] ? ann.points[0][1] : 0);
          else eng.gotoPage(num);
          done();
        } else if (eng instanceof EpubEngine) {
          var p2 = eng.rendition.display(num);
          if (p2 && p2.then) p2.then(done, done); else done();
        } else done();
      } else done();
    } catch (e) { done(); }
  }

  function wireAnnUIOnce() {
    if (R._annWired) return;
    R._annWired = true;
    var hl = $('rd-hl'), pen = $('rd-pen');
    if (hl) hl.addEventListener('click', function () { toggleTool('highlight'); });
    if (pen) pen.addEventListener('click', function () { toggleTool('pen'); });
    var sc = $('rd-sel-comment');
    if (sc) sc.addEventListener('click', function () { createHighlightFromSelection(R.color, true); });
    var save = $('rd-ann-save');
    if (save) save.addEventListener('click', function () {
      if (!R.openAnn) return;
      R.openAnn.ann.comment = ($('rd-ann-txt').value || '').trim();
      if (R.openAnn.ann.comment) R.openAnn.ann.commentAt = Date.now();
      else delete R.openAnn.ann.commentAt;
      saveAnns();
      R.openAnn = null;
      closeAnnPopup(false);
      toast('Comentário salvo');
    });
    var del = $('rd-ann-del');
    if (del) del.addEventListener('click', function () {
      if (!R.openAnn) return;
      var a = R.openAnn.ann;
      R.openAnn = null;
      var pop = $('rd-annpop');
      if (pop) pop.hidden = true;
      deleteAnn(a);
      toast('Anotação removida');
    });
    var cls = $('rd-ann-close');
    if (cls) cls.addEventListener('click', function () { closeAnnPopup(true); });
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape') return;
      var pop = $('rd-annpop');
      if (pop && !pop.hidden) {
        ev.preventDefault();
        ev.stopPropagation();
        closeAnnPopup(true);
      } else if (R.tool) {
        ev.preventDefault();
        ev.stopPropagation();
        setTool(null);
      }
    }, true);
  }

  /* ------------------------------------------------------------------ *
   * API pública
   * ------------------------------------------------------------------ */

  L.reader = {
    open: open,
    close: close,
    next: next,
    prev: prev,
    gotoRatio: gotoRatio,
    addBookmark: addBookmark,
    showPanel: showPanel,
    closePanel: closePanel,
    setTheme: setTheme,
    toast: toast,
    THEMES: THEMES,
    DEFAULTS: DEFAULTS,
    setTool: setTool,
    toggleTool: toggleTool,
    isToolActive: function () { return !!R.tool; },
    hasSelection: function () { return !!R.pendingSel; },
    get settings() { return R.settings; },
    get theme() { return R.theme; },
    set theme(v) { setTheme(v); },
    get book() { return R.book; }
  };
})();
