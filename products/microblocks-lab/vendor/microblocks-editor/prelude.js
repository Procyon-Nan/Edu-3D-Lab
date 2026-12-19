// Offline prelude for the vendored MicroBlocks editor.
// Runs before every upstream script: keeps storage in memory, serves every
// built-in asset from the embedded map and blocks external network access.

(function () {
  'use strict';

  var CHANNEL = 'edu-microblocks';

  window.__MB_POST__ = function (type, payload) {
    var message = { channel: CHANNEL, type: type };
    if (payload) {
      Object.keys(payload).forEach(function (key) {
        message[key] = payload[key];
      });
    }
    try {
      parent.postMessage(message, '*');
    } catch (error) {
      // The host went away; nothing else to report to.
    }
  };

  // In-memory localStorage: keeps user preferences and session state inside
  // this iframe without touching the host page origin's real storage.
  var store = Object.create(null);
  store['user-prefs'] = JSON.stringify({
    locale: 'zh-chs',
    blockSizePercent: 75,
    darkMode: false,
  });

  var storageApi = {
    getItem: function (key) {
      key = String(key);
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
    },
    setItem: function (key, value) {
      store[String(key)] = String(value);
    },
    removeItem: function (key) {
      delete store[String(key)];
    },
    clear: function () {
      Object.keys(store).forEach(function (key) {
        delete store[key];
      });
    },
    key: function (index) {
      var keys = Object.keys(store);
      return index >= 0 && index < keys.length ? keys[index] : null;
    },
  };
  Object.defineProperty(storageApi, 'length', {
    enumerable: true,
    get: function () {
      return Object.keys(store).length;
    },
  });

  var storageProxy = new Proxy(storageApi, {
    get: function (target, property) {
      if (property in target) {
        var value = target[property];
        return typeof value === 'function' ? value.bind(target) : value;
      }
      if (typeof property === 'string' && Object.prototype.hasOwnProperty.call(store, property)) {
        return store[property];
      }
      return undefined;
    },
    set: function (target, property, value) {
      if (typeof property === 'string' && !(property in target)) {
        store[property] = String(value);
        return true;
      }
      target[property] = value;
      return true;
    },
    deleteProperty: function (target, property) {
      if (typeof property === 'string') {
        delete store[property];
      }
      return true;
    },
    has: function (target, property) {
      return (property in target) ||
        (typeof property === 'string' && Object.prototype.hasOwnProperty.call(store, property));
    },
    ownKeys: function () {
      return Object.keys(store);
    },
    getOwnPropertyDescriptor: function (target, property) {
      if (typeof property === 'string' && Object.prototype.hasOwnProperty.call(store, property)) {
        return { enumerable: true, configurable: true, writable: true, value: store[property] };
      }
      return undefined;
    },
  });

  try {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get: function () {
        return storageProxy;
      },
    });
  } catch (error) {
    window.localStorage = storageProxy;
  }

  // Embedded built-in assets: translations, Examples, Libraries, versions and images.
  var assets = window.__MB_OFFLINE_ASSETS__ || Object.create(null);
  var images = window.__MB_OFFLINE_IMAGES__ || Object.create(null);

  function contentTypeFor(key) {
    if (key.endsWith('.po') || key.endsWith('.txt') || key.endsWith('.ubp') || key.endsWith('.ubl') || key === 'versions') {
      return 'text/plain; charset=utf-8';
    }
    if (key.endsWith('.json')) {
      return 'application/json; charset=utf-8';
    }
    if (key.endsWith('.svg')) {
      return 'image/svg+xml; charset=utf-8';
    }
    return 'application/octet-stream';
  }

  function normalizeAssetKey(input) {
    var raw = '';
    if (typeof input === 'string') {
      raw = input;
    } else if (input && typeof input.url === 'string') {
      raw = input.url;
    }
    if (!raw) return null;

    var candidates = [raw, raw.replace(/^\.\//, ''), raw.split(/[?#]/)[0]];
    for (var i = 0; i < candidates.length; i++) {
      if (Object.prototype.hasOwnProperty.call(assets, candidates[i])) return candidates[i];
    }

    try {
      var resolved = new URL(raw, document.baseURI);
      var path = decodeURIComponent(resolved.pathname);
      var absoluteCandidates = ['', '/'];
      var marker = '/vendor/microblocks-editor/';
      var index = path.indexOf(marker);
      if (index >= 0) {
        absoluteCandidates.push(path.slice(index + marker.length));
      }
      var parts = path.split('/');
      if (parts.length > 0) {
        absoluteCandidates.push(parts[parts.length - 1]);
      }
      for (var j = 0; j < absoluteCandidates.length; j++) {
        var key = absoluteCandidates[j];
        if (key && Object.prototype.hasOwnProperty.call(assets, key)) return key;
      }
    } catch (error) {
      // Not a URL; fall through to the blocked-resource rejection.
    }
    return null;
  }

  window.fetch = function (input) {
    var key = normalizeAssetKey(input);
    if (key !== null) {
      return Promise.resolve(new Response(assets[key], {
        status: 200,
        headers: { 'Content-Type': contentTypeFor(key) },
      }));
    }
    var url = typeof input === 'string' ? input : ((input && input.url) || String(input));
    return Promise.reject(new TypeError('离线 MicroBlocks 编辑器不访问外部资源：' + url));
  };

  function resolveImageUrl(value) {
    var raw = String(value);
    var key = raw.replace(/^\.\//, '');
    if (Object.prototype.hasOwnProperty.call(images, key)) return images[key];
    return raw;
  }
  window.__MB_RESOLVE_IMAGE__ = resolveImageUrl;

  var srcDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  if (srcDescriptor && srcDescriptor.set) {
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      configurable: true,
      enumerable: srcDescriptor.enumerable,
      get: srcDescriptor.get,
      set: function (value) {
        srcDescriptor.set.call(this, resolveImageUrl(value));
      },
    });
  }

  // Markup assigned through innerHTML parses <img src="img/..."> outside the
  // src property setter, so rewrite relative asset URLs before parsing.
  var innerHtmlDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  if (innerHtmlDescriptor && innerHtmlDescriptor.set) {
    Object.defineProperty(Element.prototype, 'innerHTML', {
      configurable: true,
      enumerable: innerHtmlDescriptor.enumerable,
      get: innerHtmlDescriptor.get,
      set: function (value) {
        var html = String(value);
        if (html.indexOf('src=') !== -1) {
          html = html.replace(
            /(src\s*=\s*)(["'])([^"']+)\2/gi,
            function (match, prefix, quote, url) {
              return prefix + quote + resolveImageUrl(url) + quote;
            }
          );
        }
        innerHtmlDescriptor.set.call(this, html);
      },
    });
  }

  window.open = function (url) {
    window.__MB_POST__('notice', {
      tone: 'info',
      message: '离线编辑器不打开外部页面：' + String(url || ''),
    });
    return null;
  };

  window.addEventListener('error', function (event) {
    var message = event && event.message ? event.message : String(event && event.error || '编辑器脚本错误');
    window.__MB_POST__('script-error', { message: message });
  });
})();
