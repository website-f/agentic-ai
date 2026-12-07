import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const read = (p) => fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8');
const compiled = ts.transpileModule(read('drawer-focus.ts'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const { activateDrawer } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
function fixture() {
  const handlers = new Set();
  const doc = {
    body: {},
    activeElement: null,
    addEventListener: (_n, f) => handlers.add(f),
    removeEventListener: (_n, f) => handlers.delete(f),
  };
  const el = (parent = null) => {
    const e = {
      isConnected: true,
      parent,
      focus() {
        doc.activeElement = e;
      },
      contains(other) {
        for (let p = other; p; p = p.parent) if (p === e) return true;
        return false;
      },
    };
    return e;
  };
  const key = (props = {}) => {
    const e = {
      key: 'Escape',
      defaultPrevented: false,
      isComposing: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {},
      ...props,
    };
    for (const f of handlers) f(e);
  };
  return { doc, el, key };
}
test('initial dialog focus, topmost Escape and opener restoration', () => {
  const f = fixture(),
    opener = f.el(),
    d = f.el();
  opener.focus();
  let closed = 0;
  const stop = activateDrawer(d, () => closed++, f.doc);
  assert.equal(f.doc.activeElement, d);
  f.key();
  assert.equal(closed, 1);
  stop();
  assert.equal(f.doc.activeElement, opener);
});
test('nested drawers close only topmost and restore the nested opener', () => {
  const f = fixture(),
    outside = f.el(),
    outer = f.el(),
    opener = f.el(outer),
    inner = f.el(outer);
  outside.focus();
  let a = 0,
    b = 0;
  const stopA = activateDrawer(outer, () => a++, f.doc);
  opener.focus();
  const stopB = activateDrawer(inner, () => b++, f.doc);
  f.key();
  assert.deepEqual([a, b], [0, 1]);
  stopB();
  assert.equal(f.doc.activeElement, opener);
  f.key();
  assert.equal(a, 1);
  stopA();
  assert.equal(f.doc.activeElement, outside);
});
test('child-first React effect order does not put parent above nested dialog', () => {
  const f = fixture(),
    outer = f.el(),
    inner = f.el(outer);
  let a = 0,
    b = 0;
  const stopB = activateDrawer(inner, () => b++, f.doc),
    stopA = activateDrawer(outer, () => a++, f.doc);
  assert.equal(f.doc.activeElement, inner);
  f.key();
  assert.deepEqual([a, b], [0, 1]);
  stopA();
  stopB();
});
test('consumed/composing Escape and deliberately moved focus are respected', () => {
  const f = fixture(),
    opener = f.el(),
    d = f.el(),
    other = f.el();
  opener.focus();
  let n = 0;
  const stop = activateDrawer(d, () => n++, f.doc);
  f.key({ defaultPrevented: true });
  f.key({ isComposing: true });
  assert.equal(n, 0);
  other.focus();
  stop();
  assert.equal(f.doc.activeElement, other);
});
test('disconnected opener does not receive focus; cleanup/remount remains usable', () => {
  const f = fixture(),
    opener = f.el(),
    d = f.el();
  opener.focus();
  const stop = activateDrawer(d, () => {}, f.doc);
  opener.isConnected = false;
  stop();
  const stop2 = activateDrawer(d, () => {}, f.doc);
  assert.equal(f.doc.activeElement, d);
  stop2();
});
test('actual Drawer SSR has a unique accessible title binding and focusable dialog', () => {
  const module = { exports: {} };
  const code = ts.transpileModule(read('ui.tsx'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;
  new Function('require', 'module', 'exports', 'React', code)(
    (n) =>
      n === 'react'
        ? React
        : n === './drawer-focus'
          ? { activateDrawer }
          : n === './back-close'
            ? { useBackClose: () => undefined }
            : n === './api'
              ? { ApiError: Error, api: {} }
              : n === './refusal'
                ? { plainRefusal: (m) => m }
                : (() => {
                    throw Error(n);
                  })(),
    module,
    module.exports,
    React,
  );
  const html = renderToStaticMarkup(
    React.createElement(module.exports.Drawer, { title: 'Synthetic job', onClose: () => {} }, React.createElement('input')),
  );
  const id = html.match(/aria-labelledby="([^"]+)"/)[1];
  assert.ok(html.includes(`<h2 id="${id}">Synthetic job</h2>`));
  assert.match(html, /tabindex="-1"/);
  assert.match(html, /aria-label="Close"/);
});

test('passive cleanup restores focus after React has detached the dialog node', () => {
  const f = fixture(),
    opener = f.el(),
    d = f.el();
  opener.focus();
  const stop = activateDrawer(d, () => {}, f.doc);
  d.isConnected = false;
  f.doc.activeElement = f.doc.body;
  stop();
  assert.equal(f.doc.activeElement, opener);
});
