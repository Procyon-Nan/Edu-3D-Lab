/* Headless browser-worker shim for the official MicroBlocks engine sources.
 * Generated into boardie-compiler.js together with the upstream engine files. */

class __BoardieCtx2D {
  drawImage() {}
  getImageData(x, y, w, h) {
    return { data: new Uint8ClampedArray(Math.max(1, w * h * 4)) };
  }
  measureText(text) {
    return { width: String(text).length * 7 };
  }
}
Object.defineProperty(__BoardieCtx2D.prototype, 'shadowOffsetX', {
  configurable: true,
  get() { return 0; },
  set() {},
});
Object.defineProperty(__BoardieCtx2D.prototype, 'shadowOffsetY', {
  configurable: true,
  get() { return 0; },
  set() {},
});
Object.defineProperty(__BoardieCtx2D.prototype, 'shadowBlur', {
  configurable: true,
  get() { return 0; },
  set() {},
});

const __boardieCtx2d = new Proxy(new __BoardieCtx2D(), {
  get(target, prop) {
    if (prop in target) return target[prop];
    if (prop === 'canvas') return null;
    if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
      return () => ({ addColorStop() {} });
    }
    return () => {};
  },
  set(target, prop, value) {
    target[prop] = value;
    return true;
  },
});

class __BoardieCanvas {
  constructor(tag = 'canvas') {
    this.tagName = String(tag).toUpperCase();
    this._width = 0;
    this._height = 0;
    this.style = {};
    this.dataset = {};
  }
  get width() { return this._width; }
  set width(value) { this._width = value; }
  get height() { return this._height; }
  set height(value) { this._height = value; }
  getContext() { return __boardieCtx2d; }
  addEventListener() {}
  removeEventListener() {}
  getBoundingClientRect() {
    return { left: 0, top: 0, width: this._width, height: this._height };
  }
  focus() {}
}

const HTMLCanvasElement = __BoardieCanvas;
const CanvasRenderingContext2D = __BoardieCtx2D;

const document = {
  hidden: false,
  body: { appendChild() {}, removeChild() {}, style: {} },
  documentElement: {
    style: {},
    scrollLeft: 0,
    scrollTop: 0,
    clientHeight: 800,
    clientWidth: 1200,
  },
  createElement(tag) {
    if (tag === 'textarea') return { style: {}, value: '', focus() {}, select() {} };
    return new __BoardieCanvas(tag);
  },
  createTextNode(text) { return { textContent: text }; },
  querySelector() { return new __BoardieCanvas(); },
  querySelectorAll() { return []; },
  getElementById() { return new __BoardieCanvas(); },
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {},
};

const window = {
  document,
  innerWidth: 1200,
  innerHeight: 800,
  devicePixelRatio: 1,
  pageXOffset: 0,
  pageYOffset: 0,
  addEventListener() {},
  removeEventListener() {},
  getComputedStyle() { return {}; },
  open() { return null; },
  localStorage: {},
  sessionStorage: {},
};
const navigator = { userAgent: 'boardie-worker', platform: 'worker' };
const localStorage = window.localStorage;
const sessionStorage = window.sessionStorage;
const requestAnimationFrame = () => 0;
const cancelAnimationFrame = () => {};
const fetch = async () => ({ ok: false, text: async () => '' });

const GetText = {
  locales: [],
  currentLocale: 'en',
  localize: (s) => s,
  localizeWithPlural: (s) => s,
};

var MB_Specs;

let MB_editor = {
  project: null,
  codeManager: null,
  spinnerShowing: false,
  inform() {},
  showError() {},
};
