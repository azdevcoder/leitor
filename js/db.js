/* Leitor — persistência em IndexedDB */
(function () {
  'use strict';
  var L = (window.L = window.L || {});
  var NAME = 'leitor';
  var VER = 1;
  var _db = null;

  function open() {
    if (_db) return Promise.resolve(_db);
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(NAME, VER);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
      };
      req.onsuccess = function () { _db = req.result; resolve(_db); };
      req.onerror = function () { reject(req.error || new Error('Falha ao abrir o banco local.')); };
    });
  }

  function wrap(request) {
    return new Promise(function (resolve, reject) {
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error); };
    });
  }

  function store(name, mode) {
    return open().then(function (db) {
      return db.transaction(name, mode).objectStore(name);
    });
  }

  var db = {
    /* ---------- livros ---------- */
    all: function () {
      return store('books', 'readonly')
        .then(function (s) { return wrap(s.getAll()); })
        .then(function (list) {
          list = list || [];
          list.sort(function (a, b) { return (b.lastOpened || b.addedAt || 0) - (a.lastOpened || a.addedAt || 0); });
          return list;
        });
    },
    get: function (id) {
      return store('books', 'readonly').then(function (s) { return wrap(s.get(id)); });
    },
    put: function (book) {
      return store('books', 'readwrite').then(function (s) { return wrap(s.put(book)); });
    },
    del: function (id) {
      return store('books', 'readwrite').then(function (s) { return wrap(s.delete(id)); });
    },
    clear: function () {
      return store('books', 'readwrite').then(function (s) { return wrap(s.clear()); });
    },

    /* ---------- preferências ---------- */
    settings: function () {
      return store('settings', 'readonly')
        .then(function (s) { return wrap(s.getAll()); })
        .then(function (list) {
          var out = {};
          (list || []).forEach(function (r) { out[r.key] = r.value; });
          return out;
        });
    },
    setSetting: function (key, value) {
      return store('settings', 'readwrite').then(function (s) {
        return wrap(s.put({ key: key, value: value }));
      });
    },

    /* ---------- utilidades ---------- */
    usage: function () {
      if (navigator.storage && navigator.storage.estimate) {
        return navigator.storage.estimate().catch(function () { return null; });
      }
      return Promise.resolve(null);
    }
  };

  L.db = db;
})();
