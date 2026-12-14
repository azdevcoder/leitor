/* Leitor — parser MOBI / AZW3 (KF8) em JavaScript puro.
 *
 * Porte da lógica de KindleUnpack (GPLv3) — ver pasta _ref/.
 * Este arquivo é distribuído sob a mesma licença (GPLv3).
 *
 * Uso:
 *   var book = L.mobi.parse(arrayBuffer);
 *   // book = { title, author, body, css, blobs: [url...], format }
 *   // chame L.mobi.revoke(book) ao fechar o livro.
 */
(function () {
  'use strict';
  var L = (window.L = window.L || {});

  /* ------------------------------------------------------------------ *
   * leitura binária
   * ------------------------------------------------------------------ */

  function u16(b, o) { return (b[o] << 8) | b[o + 1]; }
  function u32(b, o) {
    return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  }
  function u64(b, o) {
    return (BigInt(u32(b, o)) << 32n) | BigInt(u32(b, o + 4));
  }
  function str(b, s, e) {
    var out = '', n = Math.min(e == null ? b.length : e, b.length);
    for (var i = s; i < n; i++) out += String.fromCharCode(b[i]);
    return out;
  }
  function latin1(b) {
    var out = '', CH = 0x8000;
    for (var i = 0; i < b.length; i += CH) {
      out += String.fromCharCode.apply(null, b.subarray(i, i + CH));
    }
    return out;
  }
  function toBytes(s) {
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
    return out;
  }
  function concat(chunks) {
    var total = 0, i;
    for (i = 0; i < chunks.length; i++) total += chunks[i].length;
    var out = new Uint8Array(total), p = 0;
    for (i = 0; i < chunks.length; i++) { out.set(chunks[i], p); p += chunks[i].length; }
    return out;
  }
  function decode(bytes, codec) {
    try {
      return new TextDecoder(codec === 'utf-8' ? 'utf-8' : 'windows-1252').decode(bytes);
    } catch (e) {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }

  /* ------------------------------------------------------------------ *
   * PalmDB
   * ------------------------------------------------------------------ */

  function palmDB(d) {
    var num = u16(d, 76);
    var offs = [];
    for (var i = 0; i < num; i++) offs.push(u32(d, 78 + i * 8));
    offs.push(d.length);
    var recs = [];
    for (i = 0; i < num; i++) {
      var a = offs[i], z = offs[i + 1];
      if (z <= a || z > d.length) z = d.length;
      recs.push(d.subarray(a, z));
    }
    return {
      name: str(d, 0, 32).replace(/\0[\s\S]*$/, '').trim(),
      type: str(d, 60, 64),
      creator: str(d, 64, 68),
      records: recs
    };
  }

  /* ------------------------------------------------------------------ *
   * dados de cauda (trailing entries)
   * ------------------------------------------------------------------ */

  function sizeOfTrailingEntry(data) {
    var num = 0;
    for (var i = Math.max(0, data.length - 4); i < data.length; i++) {
      var v = data[i];
      if (v & 0x80) num = 0;
      num = num * 128 + (v & 0x7f);
    }
    return num;
  }

  function trimTrailing(data, flags) {
    if (!flags) return data;
    var multibyte = flags & 1;
    var trailers = 0;
    var f = flags;
    while (f > 1) { if (f & 2) trailers++; f >>= 1; }
    var d = data;
    for (var i = 0; i < trailers; i++) {
      var n = sizeOfTrailingEntry(d);
      if (n <= 0 || n >= d.length) break;
      d = d.subarray(0, d.length - n);
    }
    if (multibyte && d.length) {
      var m = (d[d.length - 1] & 3) + 1;
      if (m <= d.length) d = d.subarray(0, d.length - m);
    }
    return d;
  }

  /* ------------------------------------------------------------------ *
   * descompressores
   * ------------------------------------------------------------------ */

  function palmDoc(data) {
    var out = new Uint8Array(data.length * 4 + 64);
    var o = 0, p = 0, len = data.length;
    while (p < len) {
      var c = data[p++];
      if (c >= 1 && c <= 8) {
        for (var k = 0; k < c && p < len; k++) out[o++] = data[p++];
      } else if (c < 0x80) {
        out[o++] = c;
      } else if (c >= 0xc0) {
        out[o++] = 0x20;
        out[o++] = c ^ 0x80;
      } else {
        if (p >= len) break;
        c = (c << 8) | data[p++];
        var dist = (c >> 3) & 0x7ff;
        var count = (c & 7) + 3;
        if (dist === 0) break;
        for (var j = 0; j < count; j++) {
          out[o] = out[o - dist] || 0;
          o++;
        }
      }
      if (o + 32 > out.length) {
        var bigger = new Uint8Array(out.length * 2);
        bigger.set(out.subarray(0, o));
        out = bigger;
      }
    }
    return out.subarray(0, o);
  }

  function loadHuff(rec) {
    if (!rec || str(rec, 0, 4) !== 'HUFF') throw new Error('HUFF/CDIC corrompido.');
    var off1 = u32(rec, 8), off2 = u32(rec, 12);
    var dict1 = [], i;
    for (i = 0; i < 256; i++) {
      var v = u32(rec, off1 + i * 4);
      var codelen = v & 0x1f;
      var term = (v & 0x80) !== 0;
      var maxcode = v >>> 8;
      maxcode = (maxcode + 1) * Math.pow(2, 32 - codelen) - 1;
      dict1.push([codelen, term, maxcode]);
    }
    var mincode = [0], maxc = [0];
    for (var c = 1; c <= 32; c++) {
      var lo = u32(rec, off2 + (c - 1) * 8);
      var hi = u32(rec, off2 + (c - 1) * 8 + 4);
      mincode[c] = lo * Math.pow(2, 32 - c);
      maxc[c] = (hi + 1) * Math.pow(2, 32 - c) - 1;
    }
    return { dict1: dict1, mincode: mincode, maxcode: maxc, dictionary: [] };
  }

  function loadCdic(h, rec) {
    if (!rec || str(rec, 0, 4) !== 'CDIC') throw new Error('HUFF/CDIC corrompido.');
    var phrases = u32(rec, 8), bits = u32(rec, 12);
    var n = Math.min(Math.pow(2, bits), phrases - h.dictionary.length);
    for (var i = 0; i < n; i++) {
      var o = u16(rec, 16 + i * 2);
      var blen = u16(rec, 16 + o);
      var start = 18 + o;
      h.dictionary.push({
        data: rec.subarray(start, start + (blen & 0x7fff)),
        plain: (blen & 0x8000) !== 0
      });
    }
  }

  function huffUnpack(data, h) {
    var buf = new Uint8Array(data.length + 8);
    buf.set(data, 0);
    var bitsleft = data.length * 8;
    var pos = 0, n = 32;
    var x = u64(buf, pos);
    var chunks = [], guard = 0;

    for (;;) {
      if (guard++ > 40000000) throw new Error('HUFF: laço infinito.');
      if (n <= 0) { pos += 4; x = u64(buf, pos); n += 32; }
      var code = Number((x >> BigInt(n)) & 0xffffffffn);
      var e = h.dict1[code >>> 24];
      var codelen = e[0], term = e[1], maxcode = e[2];
      if (!term) {
        while (codelen <= 32 && code < h.mincode[codelen]) codelen++;
        maxcode = h.maxcode[codelen];
      }
      if (!codelen) throw new Error('HUFF: código inválido.');
      n -= codelen;
      bitsleft -= codelen;
      if (bitsleft < 0) break;
      var r = Math.floor((maxcode - code) / Math.pow(2, 32 - codelen));
      var entry = h.dictionary[r];
      if (!entry) throw new Error('HUFF: referência de dicionário inválida.');
      if (!entry.plain) {
        entry.data = huffUnpack(entry.data, h);
        entry.plain = true;
      }
      chunks.push(entry.data);
    }
    return concat(chunks);
  }

  function makeUnpacker(ctx) {
    if (ctx.compression === 1) return function (d) { return d; };
    if (ctx.compression === 2) return palmDoc;
    if (ctx.compression === 0x4448) {
      var h = loadHuff(ctx.records[ctx.start + ctx.huffOff]);
      for (var i = 1; i < ctx.huffNum; i++) {
        loadCdic(h, ctx.records[ctx.start + ctx.huffOff + i]);
      }
      return function (d) { return huffUnpack(d, h); };
    }
    throw new Error('Tipo de compressão MOBI não suportado (' + ctx.compression + ').');
  }

  /* ------------------------------------------------------------------ *
   * EXTH + header da parte
   * ------------------------------------------------------------------ */

  function readExth(r0, headerLength) {
    var out = {};
    var off = 16 + headerLength;
    if (str(r0, off, off + 4) !== 'EXTH') return out;
    var count = u32(r0, off + 8);
    var p = off + 12;
    for (var i = 0; i < count; i++) {
      if (p + 8 > r0.length) break;
      var type = u32(r0, p), len = u32(r0, p + 4);
      if (len < 8 || p + len > r0.length) break;
      (out[type] = out[type] || []).push(r0.subarray(p + 8, p + len));
      p += len;
    }
    return out;
  }

  function parsePart(records, start) {
    var r0 = records[start];
    if (!r0) throw new Error('Livro MOBI vazio ou corrompido.');

    var compression = u16(r0, 0x00);
    var textRecords = u16(r0, 0x08);
    var crypto = u16(r0, 0x0c);
    var magic = str(r0, 0x10, 0x14);
    var isMobi = magic === 'MOBI';

    var headerLength = isMobi ? u32(r0, 0x14) : 0;
    var codepage = isMobi ? u32(r0, 0x1c) : 1252;
    var version = isMobi ? u32(r0, 0x24) : 0;
    var titleOff = isMobi ? u32(r0, 0x54) : 0;
    var titleLen = isMobi ? u32(r0, 0x58) : 0;
    var firstResRaw = isMobi ? u32(r0, 0x6c) : 0xffffffff;
    var huffOff = isMobi ? u32(r0, 0x70) : 0;
    var huffNum = isMobi ? u32(r0, 0x74) : 0;
    var exthFlags = isMobi ? u32(r0, 0x80) : 0;

    var kf8 = isMobi && version >= 8;
    var fdstOff = kf8 ? u32(r0, 0xc0) : 0xffffffff;
    var fragIdx = kf8 ? u32(r0, 0xf8) : 0xffffffff;
    var skelIdx = kf8 ? u32(r0, 0xfc) : 0xffffffff;

    var trailerFlags = (isMobi && headerLength >= 0xe4 && version >= 5) ? u16(r0, 0xf2) : 0;
    var exth = (exthFlags & 0x40) ? readExth(r0, headerLength) : {};

    var title = '';
    if (titleLen && titleOff + titleLen <= r0.length) {
      title = decode(r0.subarray(titleOff, titleOff + titleLen), codepage === 65001 ? 'utf-8' : 'windows-1252');
    }

    return {
      start: start,
      records: records,
      compression: compression,
      textRecords: textRecords,
      crypto: crypto,
      version: version,
      codec: codepage === 65001 ? 'utf-8' : 'windows-1252',
      headerTitle: title,
      exth: exth,
      firstResource: firstResRaw === 0xffffffff ? start + textRecords + 1 : start + firstResRaw,
      huffOff: huffOff,
      huffNum: huffNum,
      trailerFlags: trailerFlags,
      fdstOff: fdstOff,
      fragIdx: fragIdx,
      skelIdx: skelIdx
    };
  }

  function rawML(ctx) {
    var unpack = makeUnpacker(ctx);
    var chunks = [];
    for (var i = 1; i <= ctx.textRecords; i++) {
      var rec = ctx.records[ctx.start + i];
      if (!rec) break;
      chunks.push(unpack(trimTrailing(rec, ctx.trailerFlags)));
    }
    return concat(chunks);
  }

  /* ------------------------------------------------------------------ *
   * imagens
   * ------------------------------------------------------------------ */

  function sniffImage(rec) {
    var max = Math.min(rec.length, 512);
    for (var i = 0; i < max; i++) {
      if (rec[i] === 0xff && rec[i + 1] === 0xd8 && rec[i + 2] === 0xff) return { mime: 'image/jpeg', off: i };
      if (rec[i] === 0x89 && rec[i + 1] === 0x50 && rec[i + 2] === 0x4e && rec[i + 3] === 0x47) return { mime: 'image/png', off: i };
      if (rec[i] === 0x47 && rec[i + 1] === 0x49 && rec[i + 2] === 0x46) return { mime: 'image/gif', off: i };
      if (rec[i] === 0x42 && rec[i + 1] === 0x4d) return { mime: 'image/bmp', off: i };
    }
    return null;
  }

  var BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

  /* Converte bytes em base64 sem depender de FileReader (síncrono). */
  function toBase64(bytes) {
    var out = '';
    var chunk = 0x8000;
    for (var s = 0; s < bytes.length; s += chunk) {
      var end = Math.min(s + chunk, bytes.length);
      var parts = [];
      var i = s;
      for (; i + 2 < end; i += 3) {
        var n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
        parts.push(B64[(n >> 18) & 63], B64[(n >> 12) & 63], B64[(n >> 6) & 63], B64[n & 63]);
      }
      var rest = end - i;
      if (rest === 1) {
        var a = bytes[i] << 16;
        parts.push(B64[(a >> 18) & 63], B64[(a >> 12) & 63], '==');
      } else if (rest === 2) {
        var b = (bytes[i] << 16) | (bytes[i + 1] << 8);
        parts.push(B64[(b >> 18) & 63], B64[(b >> 12) & 63], B64[(b >> 6) & 63], '=');
      }
      out += parts.join('');
    }
    return out;
  }

  /* As imagens viram data: URLs para que o HTML gerado seja autossuficiente
   * (é gravado no IndexedDB e reaberto depois sem perder as figuras). */
  function makeImageLoader(ctx, blobs) {
    var cache = {};
    return function (n) {
      if (!n || n < 1) return null;
      if (cache[n]) return cache[n];
      var rec = ctx.records[ctx.firstResource + (n - 1)];
      if (!rec) return null;
      rec = trimTrailing(rec, ctx.trailerFlags);
      var info = sniffImage(rec);
      if (!info) return null;
      var data = rec.subarray(info.off);
      var url = 'data:' + info.mime + ';base64,' + toBase64(data);
      cache[n] = url;
      return url;
    };
  }

  function exthU32(exth, tag) {
    var v = exth && exth[tag] && exth[tag][0];
    if (!v || v.length < 4) return -1;
    return u32(v, 0);
  }

  /* Capa pelo EXTH (201 = CoverOffset, 202 = ThumbOffset): são índices
   * (base 0) entre os registros de imagem a partir do primeiro recurso. */
  function coverFromExth(ctx) {
    var img = makeImageLoader(ctx, null);
    var tags = [201, 202];
    for (var t = 0; t < tags.length; t++) {
      var v = exthU32(ctx.exth, tags[t]);
      if (v < 0 || v === 0xffffffff) continue;
      var tries = [v + 1, v];
      for (var i = 0; i < tries.length; i++) {
        if (tries[i] < 1) continue;
        var url = img(tries[i]);
        if (url) return url;
      }
    }
    return null;
  }

  function firstImageRecordDataUrl(ctx) {
    var recs = ctx.records;
    var max = Math.min(recs.length, ctx.firstResource + 256);
    for (var i = ctx.firstResource; i < max; i++) {
      var rec = recs[i];
      if (!rec || rec.length < 16) continue;
      rec = trimTrailing(rec, ctx.trailerFlags);
      var info = sniffImage(rec);
      if (info) return 'data:' + info.mime + ';base64,' + toBase64(rec.subarray(info.off));
    }
    return null;
  }

  function extractCover(ctxMain, ctxAlt) {
    var url = coverFromExth(ctxMain);
    if (url) return url;
    if (ctxAlt && ctxAlt !== ctxMain) {
      url = coverFromExth(ctxAlt);
      if (url) return url;
    }
    url = firstImageRecordDataUrl(ctxMain);
    if (url) return url;
    if (ctxAlt && ctxAlt !== ctxMain) url = firstImageRecordDataUrl(ctxAlt);
    return url || '';
  }

  /* ------------------------------------------------------------------ *
   * índices INDX / TAGX
   * ------------------------------------------------------------------ */

  function parseIndxHeader(d) {
    if (str(d, 0, 4) !== 'INDX') return null;
    var names = ['len', 'nul1', 'type', 'gen', 'start', 'count', 'code', 'lng', 'total', 'ordt', 'ligt', 'nligt', 'nctoc'];
    var o = {};
    for (var i = 0; i < names.length; i++) o[names[i]] = u32(d, 4 + i * 4);
    return o;
  }

  function vwi(data, offset) {
    var value = 0, consumed = 0;
    for (;;) {
      var v = data[offset + consumed];
      if (v === undefined) { consumed++; break; }
      consumed++;
      value = value * 128 + (v & 0x7f);
      if (v & 0x80) break;
      if (consumed > 8) break;
    }
    return [consumed, value];
  }

  function readTagSection(data, start) {
    var res = { controlByteCount: 0, tags: [] };
    if (str(data, start, start + 4) !== 'TAGX') return res;
    var firstEntryOffset = u32(data, start + 4);
    res.controlByteCount = u32(data, start + 8);
    for (var i = 12; i < firstEntryOffset; i += 4) {
      res.tags.push([data[start + i], data[start + i + 1], data[start + i + 2], data[start + i + 3]]);
    }
    return res;
  }

  function countSetBits(v) {
    var c = 0;
    for (var i = 0; i < 8; i++) { if (v & 1) c++; v >>= 1; }
    return c;
  }

  function getTagMap(controlByteCount, tagTable, entryData, startPos, endPos) {
    var found = [], map = {}, controlByteIndex = 0;
    var dataStart = startPos + controlByteCount;

    for (var t = 0; t < tagTable.length; t++) {
      var tag = tagTable[t][0], per = tagTable[t][1], mask = tagTable[t][2], endFlag = tagTable[t][3];
      if (endFlag === 0x01) { controlByteIndex++; continue; }
      var cbyte = entryData[startPos + controlByteIndex];
      if (cbyte === undefined) break;
      var value = cbyte & mask;
      if (!value) continue;
      if (value === mask) {
        if (countSetBits(mask) > 1) {
          var r1 = vwi(entryData, dataStart);
          dataStart += r1[0];
          found.push([tag, null, r1[1], per]);
        } else {
          found.push([tag, 1, null, per]);
        }
      } else {
        while ((mask & 1) === 0) { mask >>= 1; value >>= 1; }
        found.push([tag, value, null, per]);
      }
    }

    for (var f = 0; f < found.length; f++) {
      var fTag = found[f][0], count = found[f][1], nbytes = found[f][2], per2 = found[f][3];
      var values = [];
      if (count !== null) {
        for (var a = 0; a < count; a++) {
          for (var b = 0; b < per2; b++) {
            var r2 = vwi(entryData, dataStart);
            dataStart += r2[0];
            values.push(r2[1]);
          }
        }
      } else {
        var consumedTotal = 0;
        while (consumedTotal < nbytes) {
          var r3 = vwi(entryData, dataStart);
          dataStart += r3[0];
          consumedTotal += r3[0];
          values.push(r3[1]);
        }
      }
      map[fTag] = values;
    }
    return map;
  }

  function getIndex(records, idxAbs) {
    var entries = [];
    if (idxAbs === 0xffffffff || !records[idxAbs]) return entries;
    var first = records[idxAbs];
    var h = parseIndxHeader(first);
    if (!h) return entries;
    var tagx = readTagSection(first, h.len);

    for (var i = idxAbs + 1; i <= idxAbs + h.count; i++) {
      var d = records[i];
      if (!d) break;
      var hd = parseIndxHeader(d);
      if (!hd) continue;
      var pos = [];
      for (var j = 0; j < hd.count; j++) pos.push(u16(d, hd.start + 4 + j * 2));
      pos.push(hd.start);
      for (j = 0; j < hd.count; j++) {
        var s = pos[j], e = pos[j + 1];
        var tl = d[s];
        var text = str(d, s + 1, s + 1 + tl);
        entries.push([text, getTagMap(tagx.controlByteCount, tagx.tags, d, s + 1 + tl, e)]);
      }
    }
    return entries;
  }

  /* ------------------------------------------------------------------ *
   * montagem KF8
   * ------------------------------------------------------------------ */

  function readFdst(records, absIdx, rawLen) {
    var r = records[absIdx];
    if (!r || str(r, 0, 4) !== 'FDST') return [0, rawLen];
    var num = u32(r, 8);
    var tbl = [];
    for (var i = 0; i < num; i++) tbl.push(u32(r, 12 + i * 8));
    tbl.push(rawLen);
    return tbl;
  }

  function assembleParts(raw, ctx) {
    var fdst = readFdst(ctx.records, ctx.start + ctx.fdstOff, raw.length);
    var flows = [];
    for (var j = 0; j < fdst.length - 1; j++) flows.push(raw.subarray(fdst[j], fdst[j + 1]));

    var text = flows[0] || new Uint8Array(0);
    var skel = getIndex(ctx.records, ctx.start + ctx.skelIdx);
    var frag = getIndex(ctx.records, ctx.start + ctx.fragIdx);

    var fragTbl = frag.map(function (e) {
      var tm = e[1];
      return {
        insertPos: parseInt(e[0], 10) || 0,
        fileNum: tm[3] ? tm[3][0] : 0,
        startPos: tm[6] ? tm[6][0] : 0,
        length: tm[6] ? tm[6][1] : 0
      };
    });

    var parts = [], fragPtr = 0;
    for (var s = 0; s < skel.length; s++) {
      var skelPos = skel[s][1][6][0];
      var skelLen = skel[s][1][6][1];
      var fragCnt = skel[s][1][1][0];
      var baseptr = skelPos + skelLen;
      var skeleton = text.subarray(skelPos, baseptr);

      for (var i = 0; i < fragCnt; i++) {
        var f = fragTbl[fragPtr];
        if (!f) break;
        var ins = f.insertPos - skelPos;
        if (ins < 0) ins = 0;
        if (ins > skeleton.length) ins = skeleton.length;
        var slice = text.subarray(baseptr, baseptr + f.length);
        skeleton = concat([skeleton.subarray(0, ins), slice, skeleton.subarray(ins)]);
        baseptr += f.length;
        fragPtr++;
      }
      parts.push(skeleton);
    }

    return { assembled: concat(parts), flows: flows };
  }

  /* ------------------------------------------------------------------ *
   * saneamento de HTML
   * ------------------------------------------------------------------ */

  function extractBody(html) {
    var css = '';
    var hm = html.match(/<head[^>]*>([\s\S]*?)<\/head>/i);
    if (hm) {
      var styles = hm[1].match(/<style[^>]*>[\s\S]*?<\/style>/gi);
      if (styles) css = styles.join('\n');
    }
    var m = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
    var body = m ? m[1] : html;

    body = body
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<\/?(?:html|head|body|title|meta|link)[^>]*>/gi, '')
      .replace(/<mbp:pagebreak[^>]*\/?>/gi, '<div class="pb"></div>')
      .replace(/<\/(?:mbp:[^>]+)>/gi, '')
      .replace(/<mbp:[^>]*\/?>/gi, '');

    return { body: body, css: css };
  }

  function commonCleanup(html) {
    return html
      .replace(/<mbp:pagebreak[^>]*\/?>/gi, '<div class="pb"></div>')
      .replace(/<mbp:[^>]*\/?>/gi, '')
      .replace(/<\/mbp:[^>]*>/gi, '');
  }

  /* ------------------------------------------------------------------ *
   * MOBI6
   * ------------------------------------------------------------------ */

  function renderMobi6(ctx, blobs) {
    var bytes = rawML(ctx);
    var img = makeImageLoader(ctx, blobs);
    var raw = latin1(bytes);

    // âncoras nos filepos (de trás para frente, para não deslocar offsets)
    var positions = {};
    var re = /filepos=["']?0*(\d+)["']?/gi, m;
    while ((m = re.exec(raw))) positions[parseInt(m[1], 10)] = true;
    var keys = Object.keys(positions).map(Number).sort(function (a, b) { return b - a; });
    for (var i = 0; i < keys.length; i++) {
      var p = keys[i];
      if (p >= raw.length || p < 0) continue;
      raw = raw.slice(0, p) + '<a id="fp' + p + '"></a>' + raw.slice(p);
    }

    var html = decode(toBytes(raw), ctx.codec);

    html = html.replace(/<a([^>]*?)filepos=["']?0*(\d+)["']?([^>]*?)>/gi, function (all, a, n, b) {
      return '<a' + a + 'href="#fp' + parseInt(n, 10) + '"' + b + '>';
    });

    html = html.replace(/(recindex=["']?)(\d+)(["']?)/gi, function (all, pre, num) {
      var url = img(parseInt(num, 10));
      return url ? 'src="' + url + '"' : 'src="' + BLANK + '"';
    });

    html = commonCleanup(html);
    var ex = extractBody(html);
    return { body: ex.body, css: ex.css };
  }

  /* ------------------------------------------------------------------ *
   * KF8 / AZW3
   * ------------------------------------------------------------------ */

  var B32 = '0123456789ABCDEFGHIJKLMNOPQRSTUV';
  function fromBase32(s) {
    var v = 0;
    for (var i = 0; i < s.length; i++) {
      var idx = B32.indexOf(s.charAt(i).toUpperCase());
      if (idx < 0) return -1;
      v = v * 32 + idx;
    }
    return v;
  }

  function renderKf8(ctx, blobs) {
    var raw = rawML(ctx);
    var img = makeImageLoader(ctx, blobs);
    var asm = assembleParts(raw, ctx);

    var html = decode(asm.assembled, ctx.codec);

    function embedRepl(txt) {
      return txt.replace(/kindle:embed:([0-9A-Va-v]+)(\?mime=[^"'\s)]*)?/g, function (all, b32) {
        var n = fromBase32(b32);
        return (n > 0 && img(n)) || BLANK;
      });
    }

    // flows restantes: CSS vai para <style>; SVG/fragmento HTML inline
    // é inserido onde o esqueleto referencia kindle:flow:XXXX
    var extraCss = [];
    var flowMap = {};
    for (var j = 1; j < asm.flows.length; j++) {
      var flow = asm.flows[j];
      if (!flow || !flow.length) continue;
      var txt = decode(flow, ctx.codec);
      if (!txt.trim()) continue;
      if (/<svg/i.test(txt)) {
        var at = txt.search(/<svg/i);
        if (at > 0) txt = txt.slice(at);
        flowMap[j] = embedRepl(txt);
      } else if (/<[a-z][^>]*>/i.test(txt)) {
        flowMap[j] = embedRepl(txt);
      } else {
        extraCss.push('<style type="text/css">\n' + embedRepl(txt) + '\n</style>');
      }
    }

    html = html
      .replace(/<link[^>]*kindle:flow:[^>]*>/gi, '')
      .replace(/\shref=["'][^"']*kindle:pos:[^"']*["']/gi, '')
      .replace(/<svg\b[^>]*>\s*<image\b[^>]*kindle:flow:([0-9A-Va-v]+)[^>]*?(?:\/>|>[\s\S]*?<\/image>)\s*<\/svg>/gi, function (all, b32) {
        var n = fromBase32(b32);
        return flowMap[n] || all;
      })
      .replace(/kindle:flow:([0-9A-Va-v]+)(\?mime=[^"'\s)]*)?/g, function (all, b32) {
        var n = fromBase32(b32);
        return flowMap[n] || '';
      })
      .replace(/aid=["']([^"']+)["']/g, 'id="aid-$1"');

    html = embedRepl(html);

    html = commonCleanup(html);
    var ex = extractBody(html);
    return { body: ex.body, css: extraCss.join('\n') + '\n' + ex.css };
  }

  /* ------------------------------------------------------------------ *
   * API
   * ------------------------------------------------------------------ */

  function exthText(exth, tag) {
    var v = exth[tag];
    if (!v || !v[0] || !v[0].length) return '';
    return decode(v[0], 'utf-8').replace(/\0/g, '').trim();
  }

  function parse(buffer) {
    var d = new Uint8Array(buffer);
    if (d.length < 100) throw new Error('Arquivo muito pequeno para ser um MOBI.');

    var db = palmDB(d);
    var blobs = [];
    var ctx = parsePart(db.records, 0);
    var mobi6Ctx = ctx;

    if (ctx.crypto !== 0) {
      throw new Error('Este arquivo tem DRM e não pode ser aberto.');
    }

    var kf8Start = 0;
    if (ctx.exth[121] && ctx.exth[121][0] && ctx.exth[121][0].length >= 4) {
      kf8Start = u32(ctx.exth[121][0], 0);
    }

    var result = null;

    if (kf8Start > 0 && kf8Start < db.records.length) {
      try {
        var kf8 = parsePart(db.records, kf8Start);
        if (kf8.version >= 8) {
          result = renderKf8(kf8, blobs);
          ctx = kf8;
        }
      } catch (e) {
        result = null;
      }
    }

    if (!result && ctx.version >= 8) {
      result = renderKf8(ctx, blobs);
    }

    if (!result) {
      result = renderMobi6(ctx, blobs);
    }

    var title = exthText(ctx.exth, 503) || exthText(ctx.exth, 504) || ctx.headerTitle || db.name || 'Sem título';
    var author = exthText(ctx.exth, 100) || exthText(ctx.exth, 517) || '';

    return {
      title: title,
      author: author,
      body: result.body,
      css: result.css,
      blobs: blobs,
      cover: extractCover(ctx, mobi6Ctx),
      format: ctx.version >= 8 ? 'azw3' : 'mobi'
    };
  }

  function revoke(book) {
    if (!book || !book.blobs) return;
    for (var i = 0; i < book.blobs.length; i++) {
      try { URL.revokeObjectURL(book.blobs[i]); } catch (e) { /* ignora */ }
    }
    book.blobs.length = 0;
  }

  L.mobi = { parse: parse, revoke: revoke };
})();
