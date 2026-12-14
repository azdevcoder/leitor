/* Leitor — detecção de formato e conversão para HTML */
(function () {
  'use strict';
  var L = (window.L = window.L || {});

  /* ------------------------------------------------------------------ *
   * utilidades
   * ------------------------------------------------------------------ */

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function decodeText(bytes) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (e) {
      try { return new TextDecoder('windows-1252').decode(bytes); }
      catch (e2) { return new TextDecoder('utf-8').decode(bytes); }
    }
  }

  function ext(name) {
    var m = /\.([a-z0-9]+)$/i.exec(name || '');
    return m ? m[1].toLowerCase() : '';
  }

  function detect(name, bytes) {
    var e = ext(name);
    if (e === 'epub') return 'epub';
    if (e === 'pdf') return 'pdf';
    if (e === 'azw3') return 'azw3';
    if (e === 'mobi' || e === 'prc' || e === 'azw') return 'mobi';
    if (e === 'fb2') return 'fb2';
    if (e === 'fbz') return 'fbz';
    if (e === 'txt' || e === 'text') return 'txt';
    if (e === 'md' || e === 'markdown') return 'md';
    if (e === 'html' || e === 'htm' || e === 'xhtml') return 'html';

    // tenta pelos bytes
    if (bytes && bytes.length > 8) {
      if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'pdf';
      if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return 'zip';
      var head = String.fromCharCode(bytes[60], bytes[61], bytes[62], bytes[63],
        bytes[64], bytes[65], bytes[66], bytes[67]);
      if (head === 'BOOKMOBI') return 'mobi';
    }
    return 'txt';
  }

  /* ------------------------------------------------------------------ *
   * saneamento de HTML
   * ------------------------------------------------------------------ */

  var BLOCKED = /^(SCRIPT|IFRAME|OBJECT|EMBED|FORM|INPUT|BUTTON|TEXTAREA|SELECT|LINK|META|BASE)$/;

  function sanitize(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, null);
    var kill = [];
    while (walker.nextNode()) {
      var el = walker.currentNode;
      if (BLOCKED.test(el.tagName)) { kill.push(el); continue; }
      var attrs = Array.prototype.slice.call(el.attributes);
      for (var i = 0; i < attrs.length; i++) {
        var n = attrs[i].name.toLowerCase();
        if (n.indexOf('on') === 0) el.removeAttribute(attrs[i].name);
        else if (n === 'href' && /^\s*javascript:/i.test(attrs[i].value)) el.removeAttribute('href');
        else if (n === 'src' && /^\s*javascript:/i.test(attrs[i].value)) el.removeAttribute('src');
      }
      if (el.tagName === 'A') el.setAttribute('target', '_self');
    }
    for (var k = 0; k < kill.length; k++) {
      if (kill[k].parentNode) kill[k].parentNode.removeChild(kill[k]);
    }
  }

  function docFrom(html, type) {
    return new DOMParser().parseFromString(html, type || 'text/html');
  }

  /* ------------------------------------------------------------------ *
   * HTML
   * ------------------------------------------------------------------ */

  function fromHtml(bytes) {
    var text = decodeText(bytes);
    var doc = docFrom(text, 'text/html');
    var css = '';
    var styles = doc.querySelectorAll('style');
    for (var i = 0; i < styles.length; i++) css += styles[i].textContent + '\n';
    var titleEl = doc.querySelector('title');
    var title = titleEl ? titleEl.textContent.trim() : '';

    var body = doc.body ? doc.body.innerHTML : text;
    var holder = docFrom('<div id="r">' + body + '</div>', 'text/html').getElementById('r');
    sanitize(holder);
    return { body: holder.innerHTML, css: css, title: title };
  }

  /* ------------------------------------------------------------------ *
   * TXT
   * ------------------------------------------------------------------ */

  var HEADING_RE = /^\s*(cap[íi]tulo|chapter|parte|part|livro|book|se[çc][ãa]o|section|pr[óo]logo|prologue|ep[íi]logo|epilogue)\b/i;

  function fromTxt(bytes) {
    var text = decodeText(bytes).replace(/\r\n?/g, '\n').replace(/\u0000/g, '');
    var lines = text.split('\n');
    var out = [];
    var buf = [];
    var hid = 0;

    function flush() {
      if (!buf.length) return;
      var p = buf.join(' ').trim();
      if (p) out.push('<p>' + esc(p) + '</p>');
      buf = [];
    }

    for (var i = 0; i < lines.length; i++) {
      var raw = lines[i];
      var line = raw.trim();

      if (!line) { flush(); continue; }

      var isHeading =
        /^#{1,6}\s+/.test(line) ||
        (line.length < 90 && HEADING_RE.test(line)) ||
        (line.length < 70 && /^[A-ZÁÉÍÓÚÂÊÔÃÕÇ0-9 .,:;!?'"()\-–—]+$/.test(line) && /[A-ZÁÉÍÓÚÂÊÔÃÕÇ]{4}/.test(line) && line.split(/\s+/).length <= 8);

      if (isHeading) {
        flush();
        var lvl = 2;
        var m = /^(#{1,6})\s+(.*)$/.exec(line);
        if (m) { lvl = Math.min(6, m[1].length + 1); line = m[2]; }
        hid++;
        out.push('<h' + lvl + ' id="h' + hid + '">' + esc(line) + '</h' + lvl + '>');
        continue;
      }

      if (/^[=_*\-]{3,}$/.test(line)) { flush(); out.push('<hr>'); continue; }

      buf.push(line);
    }
    flush();

    return { body: out.join('\n'), css: '', title: '' };
  }

  /* ------------------------------------------------------------------ *
   * Markdown (subconjunto)
   * ------------------------------------------------------------------ */

  function mdInline(s) {
    s = esc(s);
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^_])_([^_]+)_/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img alt="$1" src="$2">');
    s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
    return s;
  }

  function fromMarkdown(bytes) {
    var text = decodeText(bytes).replace(/\r\n?/g, '\n');
    var lines = text.split('\n');
    var out = [], hid = 0, i = 0;

    while (i < lines.length) {
      var line = lines[i];

      if (/^\s*```/.test(line)) {
        var code = [];
        i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) { code.push(lines[i]); i++; }
        i++;
        out.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>');
        continue;
      }

      var h = /^(#{1,6})\s+(.*)$/.exec(line);
      if (h) {
        var lvl = h[1].length;
        hid++;
        out.push('<h' + lvl + ' id="h' + hid + '">' + mdInline(h[2]) + '</h' + lvl + '>');
        i++;
        continue;
      }

      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { out.push('<hr>'); i++; continue; }

      if (/^\s*>/.test(line)) {
        var q = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) {
          q.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        out.push('<blockquote>' + mdInline(q.join(' ')) + '</blockquote>');
        continue;
      }

      if (/^\s*[-*+]\s+/.test(line)) {
        var items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push('<li>' + mdInline(lines[i].replace(/^\s*[-*+]\s+/, '')) + '</li>');
          i++;
        }
        out.push('<ul>' + items.join('') + '</ul>');
        continue;
      }

      if (/^\s*\d+[.)]\s+/.test(line)) {
        var oitems = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          oitems.push('<li>' + mdInline(lines[i].replace(/^\s*\d+[.)]\s+/, '')) + '</li>');
          i++;
        }
        out.push('<ol>' + oitems.join('') + '</ol>');
        continue;
      }

      if (!line.trim()) { i++; continue; }

      var para = [];
      while (i < lines.length && lines[i].trim() && !/^\s*(#{1,6}\s|>|[-*+]\s|\d+[.)]\s|```)/.test(lines[i])) {
        para.push(lines[i].trim());
        i++;
      }
      out.push('<p>' + mdInline(para.join(' ')) + '</p>');
    }

    return { body: out.join('\n'), css: '', title: '' };
  }

  /* ------------------------------------------------------------------ *
   * FB2
   * ------------------------------------------------------------------ */

  function fromFb2(bytes) {
    var text = decodeText(bytes);
    var doc = docFrom(text, 'application/xml');
    if (doc.querySelector('parsererror')) {
      doc = docFrom(text.replace(/<\?xml[^>]*\?>/, ''), 'text/html');
    }

    var images = {};
    var bins = doc.getElementsByTagName('binary');
    for (var i = 0; i < bins.length; i++) {
      var id = bins[i].getAttribute('id');
      var ct = bins[i].getAttribute('content-type') || 'image/jpeg';
      if (id) images[id] = 'data:' + ct + ';base64,' + bins[i].textContent.replace(/\s+/g, '');
    }

    var cover = '';
    var coverpages = doc.getElementsByTagName('coverpage');
    for (var cp = 0; cp < coverpages.length && !cover; cp++) {
      var cimgs = coverpages[cp].getElementsByTagName('image');
      for (var ci = 0; ci < cimgs.length && !cover; ci++) {
        var chref = cimgs[ci].getAttribute('l:href') || cimgs[ci].getAttribute('href') || '';
        var cid = chref.replace(/^#/, '');
        if (images[cid]) cover = images[cid];
      }
    }

    var titleEl = doc.getElementsByTagName('book-title')[0];
    var title = titleEl ? titleEl.textContent.trim() : '';

    var authors = [];
    var firsts = doc.getElementsByTagName('first-name');
    var lasts = doc.getElementsByTagName('last-name');
    var n = Math.min(firsts.length, lasts.length);
    for (var a = 0; a < n; a++) {
      authors.push((firsts[a].textContent + ' ' + lasts[a].textContent).trim());
    }

    var out = [], hid = 0;

    function href(v) {
      if (!v) return '';
      v = v.replace(/^#/, '');
      return images[v] || '';
    }

    function inline(el) {
      var s = '';
      for (var c = el.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) { s += esc(c.nodeValue); continue; }
        if (c.nodeType !== 1) continue;
        var tag = c.tagName;
        switch (tag) {
          case 'emphasis': s += '<em>' + inline(c) + '</em>'; break;
          case 'strong': s += '<strong>' + inline(c) + '</strong>'; break;
          case 'strikethrough': s += '<s>' + inline(c) + '</s>'; break;
          case 'code': s += '<code>' + inline(c) + '</code>'; break;
          case 'sup': s += '<sup>' + inline(c) + '</sup>'; break;
          case 'sub': s += '<sub>' + inline(c) + '</sub>'; break;
          case 'a': {
            var t = c.getAttribute('l:href') || c.getAttribute('href') || '';
            s += t ? '<a href="' + esc(t) + '">' + inline(c) + '</a>' : inline(c);
            break;
          }
          case 'image': {
            var src = href(c.getAttribute('l:href') || c.getAttribute('href'));
            if (src) s += '<img src="' + src + '">';
            break;
          }
          case 'style': s += inline(c); break;
          default: s += inline(c);
        }
      }
      return s;
    }

    function block(el, depth) {
      for (var c = el.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1) continue;
        var tag = c.tagName;
        if (tag === 'section') {
          block(c, depth + 1);
        } else if (tag === 'title') {
          var ps = c.getElementsByTagName('p');
          var lvl = Math.min(4, 2 + Math.floor(depth / 2));
          if (ps.length) {
            for (var p = 0; p < ps.length; p++) {
              hid++;
              out.push('<h' + (p === 0 ? lvl : Math.min(6, lvl + 1)) + (p === 0 ? ' id="h' + hid + '"' : '') + '>' + inline(ps[p]) + '</h' + (p === 0 ? lvl : Math.min(6, lvl + 1)) + '>');
            }
          } else {
            hid++;
            out.push('<h' + lvl + ' id="h' + hid + '">' + inline(c) + '</h' + lvl + '>');
          }
        } else if (tag === 'subtitle') {
          out.push('<h4>' + inline(c) + '</h4>');
        } else if (tag === 'p') {
          var html = inline(c).trim();
          if (html) out.push('<p>' + html + '</p>');
        } else if (tag === 'empty-line') {
          out.push('<p class="el">&nbsp;</p>');
        } else if (tag === 'epigraph') {
          out.push('<blockquote class="epigraph">' + blocksOf(c, depth) + '</blockquote>');
        } else if (tag === 'cite') {
          out.push('<blockquote class="cite">' + blocksOf(c, depth) + '</blockquote>');
        } else if (tag === 'poem') {
          out.push('<div class="poem">' + blocksOf(c, depth) + '</div>');
        } else if (tag === 'stanza') {
          out.push('<div class="stanza">' + blocksOf(c, depth) + '</div>');
        } else if (tag === 'v') {
          out.push('<p class="v">' + inline(c) + '</p>');
        } else if (tag === 'image') {
          var src2 = href(c.getAttribute('l:href') || c.getAttribute('href'));
          if (src2) out.push('<p class="img"><img src="' + src2 + '"></p>');
        } else if (tag === 'table') {
          out.push(tableHtml(c));
        } else if (tag === 'annotation') {
          out.push('<div class="annotation">' + blocksOf(c, depth) + '</div>');
        } else {
          block(c, depth);
        }
      }
    }

    function blocksOf(el, depth) {
      var save = out;
      out = [];
      block(el, depth);
      var res = out.join('');
      out = save;
      return res;
    }

    function tableHtml(t) {
      var rows = t.getElementsByTagName('tr');
      var html = '<table>';
      for (var r = 0; r < rows.length; r++) {
        html += '<tr>';
        for (var c2 = rows[r].firstChild; c2; c2 = c2.nextSibling) {
          if (c2.nodeType !== 1) continue;
          var cellTag = (c2.tagName === 'th') ? 'th' : 'td';
          html += '<' + cellTag + '>' + inline(c2) + '</' + cellTag + '>';
        }
        html += '</tr>';
      }
      return html + '</table>';
    }

    var bodies = doc.getElementsByTagName('body');
    for (var b = 0; b < bodies.length; b++) block(bodies[b], 1);

    return { body: out.join('\n'), css: '', title: title, author: authors.join(', '), cover: cover };
  }

  /* ------------------------------------------------------------------ *
   * API
   * ------------------------------------------------------------------ */

  L.formats = {
    detect: detect,
    decodeText: decodeText,
    esc: esc,
    fromHtml: fromHtml,
    fromTxt: fromTxt,
    fromMarkdown: fromMarkdown,
    fromFb2: fromFb2,
    sanitize: sanitize
  };
})();
