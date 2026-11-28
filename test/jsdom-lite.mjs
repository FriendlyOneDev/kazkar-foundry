// Tiny DOM stub: enough for querySelector(".class") / append / addEventListener.
class El {
  constructor(tag) { this.tagName = tag; this.children = []; this.className = ""; this.listeners = {}; }
  append(...c) { this.children.push(...c); }
  addEventListener(t, fn) { this.listeners[t] = fn; }
  *walk() { for (const c of this.children) { yield c; if (c.walk) yield* c.walk(); } }
  querySelectorAll(sel) {
    const cls = sel.startsWith(".") ? sel.slice(1) : null;
    return [...this.walk()].filter((e) => cls && String(e.className).split(" ").includes(cls));
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}
export class JSDOM {
  constructor() { this.document = { createElement: (t) => new El(t) }; globalThis.document = this.document; globalThis.HTMLElement = El; }
}
