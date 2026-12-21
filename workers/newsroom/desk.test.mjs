import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const DESK_SOURCE = readFileSync(new URL('./public/desk.js', import.meta.url), 'utf8');

function decodeEntities(str) {
  return str
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'");
}

function parseAttrs(raw) {
  const attrs = {};
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m;
  while ((m = re.exec(raw))) {
    const k = m[1].toLowerCase();
    const v = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[k] = decodeEntities(v);
  }
  return attrs;
}

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link']);

function parseHTML(html, doc) {
  const root = new FakeElement('div', doc);
  const stack = [root];
  const tokenRe = /<(\/?)([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
  let m;
  while ((m = tokenRe.exec(html))) {
    const top = stack[stack.length - 1];
    if (m[4] !== undefined) {
      top.childNodes.push({ nodeType: 3, textContent: decodeEntities(m[4]), parentNode: top });
      continue;
    }
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    if (closing) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === tag) {
          if (tag === 'textarea') {
            stack[i]._value = stack[i].textContent;
          } else if (tag === 'select') {
            const opts = stack[i].querySelectorAll('option');
            const selected = opts.find(o => o.hasAttribute('selected')) || opts[0];
            stack[i]._value = selected ? (selected.getAttribute('value') ?? selected.textContent) : '';
          }
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const el = new FakeElement(tag, doc);
    const attrs = parseAttrs(m[3]);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    if (tag === 'input' && 'value' in attrs) el._value = attrs.value;
    top.appendChild(el);
    if (!VOID_TAGS.has(tag) && !m[3].trim().endsWith('/')) {
      stack.push(el);
    }
  }
  return root.childNodes;
}

function matchSingleSelector(el, sel) {
  if (!el || el.nodeType !== 1) return false;
  sel = sel.trim();
  const tagMatch = sel.match(/^[a-zA-Z0-9-]+/);
  if (tagMatch && el.tagName !== tagMatch[0].toLowerCase()) return false;
  for (const cm of sel.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
    const cls = (el.getAttribute('class') || '').split(/\s+/);
    if (!cls.includes(cm[1])) return false;
  }
  for (const im of sel.matchAll(/#([a-zA-Z0-9_-]+)/g)) {
    if (el.getAttribute('id') !== im[1]) return false;
  }
  for (const am of sel.matchAll(/\[([^=\]]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g)) {
    const attr = am[1].toLowerCase();
    const expected = am[2] ?? am[3] ?? am[4];
    if (!el.hasAttribute(attr)) return false;
    if (expected !== undefined && el.getAttribute(attr) !== expected) return false;
  }
  return true;
}

function matchesSelector(el, selector) {
  return selector.split(',').some(part => matchSingleSelector(el, part));
}

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.nodeType = 1;
    this.tagName = tagName.toLowerCase();
    this.ownerDocument = ownerDocument;
    this.attributes = new Map();
    this.childNodes = [];
    this.parentNode = null;
    this._value = '';
    this.disabled = false;
    this.readOnly = false;
    this.hidden = false;
    this.open = false;
    this.checked = false;
    this.selectionStart = 0;
    this.selectionEnd = 0;
    this.dataset = new Proxy({}, {
      get: (_, key) => this.getAttribute('data-' + String(key).replace(/[A-Z]/g, m => '-' + m.toLowerCase())) ?? undefined,
      set: (_, key, val) => {
        this.setAttribute('data-' + String(key).replace(/[A-Z]/g, m => '-' + m.toLowerCase()), String(val));
        return true;
      }
    });
  }
  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === this.ownerDocument.body) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  get id() { return this.getAttribute('id') || ''; }
  set id(v) { this.setAttribute('id', v); }
  get name() { return this.getAttribute('name') || ''; }
  get type() { return this.getAttribute('type') || (this.tagName === 'button' ? 'submit' : 'text'); }
  set type(v) { this.setAttribute('type', v); }
  get value() {
    if (this.tagName === 'button') return this.getAttribute('value') ?? '';
    return this._value;
  }
  set value(v) {
    this._value = String(v ?? '');
    if (this.tagName === 'textarea' || this.tagName === 'input') {
      this.selectionStart = this.selectionEnd = this._value.length;
    }
  }
  get textContent() {
    return this.childNodes.map(c => c.textContent).join('');
  }
  set textContent(v) {
    this.childNodes = v === '' ? [] : [{ nodeType: 3, textContent: String(v), parentNode: this }];
  }
  get innerHTML() {
    return this.childNodes.map(c => c.nodeType === 3 ? c.textContent : `<${c.tagName}>${c.innerHTML}</${c.tagName}>`).join('');
  }
  set innerHTML(html) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    if (html) {
      for (const node of [...parseHTML(String(html), this.ownerDocument)]) {
        this.appendChild(node);
      }
    }
  }
  appendChild(node) {
    if (node.parentNode) {
      const idx = node.parentNode.childNodes.indexOf(node);
      if (idx !== -1) node.parentNode.childNodes.splice(idx, 1);
    }
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  append(...nodes) {
    for (const n of nodes) this.appendChild(n);
  }
  setAttribute(k, v) {
    k = k.toLowerCase();
    this.attributes.set(k, String(v));
    if (k === 'disabled') this.disabled = true;
    if (k === 'readonly') this.readOnly = true;
    if (k === 'hidden') this.hidden = true;
    if (k === 'checked') this.checked = true;
  }
  removeAttribute(k) {
    k = k.toLowerCase();
    this.attributes.delete(k);
    if (k === 'disabled') this.disabled = false;
    if (k === 'readonly') this.readOnly = false;
    if (k === 'hidden') this.hidden = false;
    if (k === 'checked') this.checked = false;
  }
  getAttribute(k) {
    return this.attributes.get(k.toLowerCase()) ?? null;
  }
  hasAttribute(k) {
    return this.attributes.has(k.toLowerCase());
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = node => {
      for (const c of node.childNodes) {
        if (c.nodeType === 1) {
          if (matchesSelector(c, sel)) out.push(c);
          walk(c);
        }
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
  closest(sel) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (matchesSelector(cur, sel)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  setSelectionRange(start, end) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
  focus() {
    this.ownerDocument.activeElement = this;
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
  }
  click() {}
}

class FakeFormData {
  constructor(form) {
    this._entries = [];
    for (const el of form.querySelectorAll('input,textarea,select')) {
      if (!el.name || el.disabled) continue;
      if (el.tagName === 'input' && (el.type === 'checkbox' || el.type === 'radio') && !el.checked) continue;
      if (el.tagName === 'input' && el.type === 'file') continue;
      this._entries.push([el.name, el.value]);
    }
  }
  getAll(name) {
    return this._entries.filter(([k]) => k === name).map(([, v]) => v);
  }
  [Symbol.iterator]() {
    return this._entries[Symbol.iterator]();
  }
}

function flushMicrotasks() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function jsonRes(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return data; }
  };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function createHarness(apiHandler, opts = {}) {
  const doc = {
    body: null,
    activeElement: null,
    oninput: null,
    onchange: null,
    onclick: null,
    onsubmit: null,
    getElementById(id) { return this.body.querySelector('#' + id); },
    querySelector(sel) { return this.body.querySelector(sel); },
    querySelectorAll(sel) { return this.body.querySelectorAll(sel); },
    createElement(tag) { return new FakeElement(tag, this); }
  };
  doc.body = new FakeElement('body', doc);
  for (const [tag, id] of [['span', 'user'], ['nav', 'nav'], ['main', 'app'], ['dialog', 'modal'], ['div', 'feedback']]) {
    const el = new FakeElement(tag, doc);
    el.id = id;
    if (id === 'feedback') el.hidden = true;
    doc.body.appendChild(el);
  }

  const confirms = [];
  const confirmResults = [...(opts.confirmResults || [])];
  const storageCalls = [];
  const consoleLogs = [];
  const unrefTimeout = (fn, ms) => {
    const t = setTimeout(fn, ms);
    t.unref?.();
    return t;
  };

  const storageStub = name => ({
    getItem: k => { storageCalls.push([name, 'getItem', k]); return null; },
    setItem: (k, v) => { storageCalls.push([name, 'setItem', k, v]); },
    removeItem: k => { storageCalls.push([name, 'removeItem', k]); }
  });

  const win = {
    onbeforeunload: null,
    scrollTo() {},
    addEventListener() {}
  };

  const context = {
    document: doc,
    window: win,
    location: { hash: opts.hash || '', pathname: '/' },
    history: { replaceState(_s, _t, url) { context.location.hash = url.includes('#') ? url.slice(url.indexOf('#')) : ''; } },
    FormData: FakeFormData,
    URLSearchParams,
    URL,
    Blob,
    Error,
    TextEncoder,
    crypto: globalThis.crypto,
    navigator: { clipboard: { async writeText() {} } },
    localStorage: storageStub('localStorage'),
    sessionStorage: storageStub('sessionStorage'),
    console: {
      log: (...a) => consoleLogs.push(a),
      warn: (...a) => consoleLogs.push(a),
      error: (...a) => consoleLogs.push(a)
    },
    confirm(msg) {
      confirms.push(msg);
      return confirmResults.length ? confirmResults.shift() : true;
    },
    setTimeout: unrefTimeout,
    clearTimeout,
    fetch: async (url, init) => {
      assert.equal(url, '/api');
      return apiHandler(JSON.parse(init.body));
    }
  };
  context.globalThis = context;
  vm.runInNewContext(DESK_SOURCE, context, { filename: 'desk.js' });

  return {
    doc,
    diffLines: context.diffLines,
    win,
    confirms,
    confirmResults,
    storageCalls,
    consoleLogs,
    app: () => doc.getElementById('app'),
    modal: () => doc.getElementById('modal'),
    feedback: () => doc.getElementById('feedback'),
    async click(button) {
      await doc.onclick({ target: button });
      await flushMicrotasks();
    },
    type(field, newValue, caret = newValue.length) {
      assert.equal(field.disabled, false, 'Field must not be disabled while typing');
      field.value = newValue;
      field.setSelectionRange(caret, caret);
      doc.oninput?.({ target: field });
    },
    async submit(form, submitter) {
      await doc.onsubmit({
        preventDefault() {},
        target: form,
        submitter: submitter || form.querySelector('button[type="submit"]')
      });
      await flushMicrotasks();
    },
    async cancelModal() {
      await doc.getElementById('modal').oncancel({ preventDefault() {} });
    },
    beforeUnloadDirty() {
      const e = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, returnValue: undefined };
      win.onbeforeunload?.(e);
      return e.defaultPrevented;
    }
  };
}

function makeFixture() {
  const me = { id: 1, name: 'Writer Editor', email: 'we@example.com', role: 'Managing Editor', desk: 'news', manager: null };
  const team = [
    me,
    { id: 2, name: 'Second Editor', email: 'se@example.com', role: 'Editor-in-Chief', desk: 'news', manager: null, active: 1, joined: 1 }
  ];
  const stories = new Map([
    [10, {
      id: 10, title: 'Campus Budget Story', desk: 'news', term: 'Fall 2026',
      writer: 1, editor: 2, due: '2026-12-20', stage: 'Assigned',
      summary: 'Initial summary', body: 'Initial body', version: 1, modified: 1700000000, link: ''
    }],
    [11, {
      id: 11, title: 'Second Story', desk: 'news', term: 'Fall 2026',
      writer: 1, editor: 2, due: '2026-12-22', stage: 'In progress',
      summary: 'Second summary', body: 'Second body', version: 4, modified: 1700000100, link: ''
    }]
  ]);
  const history = new Map([[10, []], [11, []]]);
  return { me, team, stories, history };
}

function defaultApi(fx, overrides = {}) {
  const roles = ['Administrator', 'Advisor', 'Editor-in-Chief', 'Managing Editor', 'Section Editor', 'Writer', 'Photographer', 'Contributor'];
  return async body => {
    if (overrides[body.action]) return overrides[body.action](body);
    if (body.action === 'dashboard') {
      return jsonRes({ me: fx.me, team: fx.team, stories: [...fx.stories.values()], notices: [], announcements: [], roles, desks: ['news', 'sports'], mail: false });
    }
    if (body.action === 'open') {
      return jsonRes({ story: { ...fx.stories.get(body.id) }, photo: null, history: [...(fx.history.get(body.id) || [])] });
    }
    if (body.action === 'save' || body.action === 'submit') {
      const s = fx.stories.get(body.id);
      if (body.version !== s.version) {
        return jsonRes({ error: 'This story changed. Copy your text and reopen before saving.' }, 409);
      }
      s.summary = body.summary;
      s.body = body.body;
      s.stage = body.action === 'submit' ? 'Submitted' : 'In progress';
      s.version += 1;
      fx.history.get(s.id).unshift({ actor: fx.me.id, action: s.stage, note: '', created: 1700000200, snapshot: JSON.stringify({ summary: s.summary, body: s.body, stage: s.stage }) });
      return jsonRes({ id: s.id, version: s.version });
    }
    if (body.action === 'assign') {
      const s = fx.stories.get(body.id);
      if (body.version !== s.version) return jsonRes({ error: 'Conflict' }, 409);
      s.title = body.title;
      s.due = body.due;
      s.version += 1;
      return jsonRes({ id: s.id, version: s.version });
    }
    throw new Error('Unexpected action ' + body.action);
  };
}

test('forgot password requests a link and confirms the request', async () => {
  const email = 'staff@example.com';
  const requests = [];
  const h = createHarness(async body => {
    requests.push(body);
    if (body.action === 'dashboard') return jsonRes({}, 401);
    return jsonRes({ requested: true });
  });
  await flushMicrotasks();
  h.type(h.app().querySelector('[name=email]'), email);
  await h.click(h.app().querySelector('[data-cmd=forgot]'));
  const form = h.app().querySelector('form[data-action=forgot]');
  assert.equal(form.querySelector('[name=email]').value, email);
  await h.submit(form);
  assert.deepEqual(requests, [{ action: 'dashboard' }, { email, action: 'forgot' }]);
  assert.match(h.app().textContent, /Check your email/);
});

test('opening a password email link directly allows the user to save a new password', async () => {
  const token = 'a'.repeat(64);
  const email = 'staff@example.com';
  const requests = [];
  const h = createHarness(async body => {
    requests.push(body);
    if (body.action === 'link') return jsonRes({ email, salt: 'b'.repeat(64) });
    return jsonRes({ saved: true });
  }, { hash: '#password=' + token });
  await flushMicrotasks();
  assert.deepEqual(requests, [{ action: 'link', token }]);
  assert.match(h.app().textContent, /Choose your password/);
  const form = h.app().querySelector('form[data-action=setPassword]');
  assert.equal(form.querySelector('[name=email]').value, email);
  h.type(form.querySelector('[name=password]'), 'a long example password');
  h.type(form.querySelector('[name=repeat]'), 'a long example password');
  await h.submit(form);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].action, 'setPassword');
  assert.equal(requests[1].token, token);
  assert.match(requests[1].proof, /^[a-f0-9]{64}$/);
  assert.match(h.app().textContent, /Password saved/);
});

test('opening an expired password link returns to sign in with the error', async () => {
  const message = 'This link is invalid, expired or already used. Request a new link.';
  const h = createHarness(async () => jsonRes({ error: message }, 400), { hash: '#password=' + 'a'.repeat(64) });
  await flushMicrotasks();
  assert.match(h.app().textContent, /Sign in to your desk/);
  assert.ok(h.app().textContent.includes(message));
  assert.ok(h.app().querySelector('[data-cmd=forgot]'));
});

test('ordinary save clears dirty, increments version, keeps editor connected without storage', async () => {
  const fx = makeFixture();
  const h = createHarness(defaultApi(fx));
  await flushMicrotasks();

  await h.click(h.app().querySelector('button[data-cmd="open"][data-id="10"]'));
  const form = h.app().querySelector('form[data-action="draft"]');
  const summaryEl = form.querySelector('textarea[name="summary"]');
  const bodyEl = form.querySelector('textarea[name="body"]');
  const saveBtn = [...form.querySelectorAll('button')].find(b => b.value === 'save');

  h.type(summaryEl, 'Updated summary');
  h.type(bodyEl, 'Updated body', 7);
  assert.equal(h.beforeUnloadDirty(), true);

  await h.submit(form, saveBtn);

  assert.equal(bodyEl.isConnected, true);
  assert.equal(summaryEl.value, 'Updated summary');
  assert.equal(bodyEl.value, 'Updated body');
  assert.equal(bodyEl.selectionStart, 7);
  assert.equal(h.beforeUnloadDirty(), false);
  assert.equal(h.feedback().textContent, 'Saved');
  assert.match(h.app().querySelector('#story-stage').textContent, /In progress/);
  assert.equal(h.storageCalls.length, 0);
  assert.equal(h.consoleLogs.length, 0);
});

test('rapid edits during save preserve later edits, caret, dirty state, and use returned version on next save', async () => {
  const fx = makeFixture();
  const pendingSave = deferred();
  const saveBodies = [];
  const baseApi = defaultApi(fx);
  let saveCalls = 0;

  const h = createHarness(async body => {
    if (body.action === 'save') {
      saveBodies.push({ ...body });
      saveCalls++;
      if (saveCalls === 1) return pendingSave.promise;
    }
    return baseApi(body);
  });
  await flushMicrotasks();

  await h.click(h.app().querySelector('button[data-cmd="open"][data-id="10"]'));
  const form = h.app().querySelector('form[data-action="draft"]');
  const summaryEl = form.querySelector('textarea[name="summary"]');
  const bodyEl = form.querySelector('textarea[name="body"]');
  const saveBtn = [...form.querySelectorAll('button')].find(b => b.value === 'save');

  h.type(summaryEl, 'Summary v1');
  h.type(bodyEl, 'Draft part 1');
  const firstSave = h.submit(form, saveBtn);
  await flushMicrotasks();

  // Editing remains responsive while save is in flight
  assert.equal(bodyEl.disabled, false);
  assert.equal(summaryEl.disabled, false);
  assert.equal(saveBtn.disabled, true);
  h.type(bodyEl, 'Draft part 1 + part 2', 14);

  // Server commits first save as version 2
  const s = fx.stories.get(10);
  s.summary = 'Summary v1';
  s.body = 'Draft part 1';
  s.stage = 'In progress';
  s.version = 2;
  pendingSave.resolve(jsonRes({ id: 10, version: 2 }));
  await firstSave;

  // Later edits, caret, and dirty state are preserved; only saved content is acknowledged
  assert.equal(bodyEl.isConnected, true);
  assert.equal(bodyEl.value, 'Draft part 1 + part 2');
  assert.equal(bodyEl.selectionStart, 14);
  assert.equal(bodyEl.selectionEnd, 14);
  assert.equal(h.beforeUnloadDirty(), true);
  assert.match(h.feedback().textContent, /newer edits are still unsaved/i);
  assert.equal(saveBtn.disabled, false);

  // Next save uses returned version 2 and commits full newer text
  await h.submit(form, saveBtn);
  assert.equal(saveBodies.length, 2);
  assert.equal(saveBodies[0].version, 1);
  assert.equal(saveBodies[1].version, 2);
  assert.equal(saveBodies[1].body, 'Draft part 1 + part 2');
  assert.equal(h.beforeUnloadDirty(), false);
  assert.equal(fx.stories.get(10).version, 3);
  assert.equal(h.storageCalls.length, 0);
});

test('delayed refresh with concurrent edit is not silently adopted, and stale story responses do not overwrite newer story', async () => {
  const fx = makeFixture();
  const baseApi = defaultApi(fx);
  let open10Count = 0;
  const delayedRefresh = deferred();
  const delayedStory10 = deferred();

  const h = createHarness(async body => {
    if (body.action === 'open' && body.id === 10) {
      open10Count++;
      if (open10Count === 2) return delayedRefresh.promise;
      if (open10Count === 3) return delayedStory10.promise;
    }
    return baseApi(body);
  });
  await flushMicrotasks();

  await h.click(h.app().querySelector('button[data-cmd="open"][data-id="10"]'));
  const form = h.app().querySelector('form[data-action="draft"]');
  const bodyEl = form.querySelector('textarea[name="body"]');
  const saveBtn = [...form.querySelectorAll('button')].find(b => b.value === 'save');

  h.type(bodyEl, 'Local draft');
  await h.submit(form, saveBtn);

  // Simulate another user editing story 10 on the server to version 5 before refresh returns
  fx.stories.get(10).version = 5;
  fx.stories.get(10).body = 'Concurrent server text';
  delayedRefresh.resolve(jsonRes({ story: { ...fx.stories.get(10) }, photo: null, history: [] }));
  await flushMicrotasks();

  // Editor retains local text and version 2 (does NOT adopt version 5)
  assert.equal(bodyEl.value, 'Local draft');
  h.type(bodyEl, 'Local draft edited');
  await h.submit(form, saveBtn);
  assert.match(h.feedback().textContent, /changed|reopen/i);
  assert.equal(fx.stories.get(10).body, 'Concurrent server text');

  // Now leave story 10 (confirming discard), trigger slow open of 10 then fast open of 11
  h.confirmResults.push(true);
  await h.click(h.app().querySelector('button[data-cmd="back"]'));
  const open10Promise = h.click(h.app().querySelector('button[data-cmd="open"][data-id="10"]'));
  const open11Promise = h.click(h.app().querySelector('button[data-cmd="open"][data-id="11"]'));
  await open11Promise;
  delayedStory10.resolve(jsonRes({ story: { ...fx.stories.get(10) }, photo: null, history: [] }));
  await open10Promise;

  assert.match(h.app().querySelector('h1').textContent, /Second Story/);
  assert.equal(h.app().querySelector('textarea[name="body"]').value, 'Second body');
});

test('assign or update guards unsaved edits, and modal/navigation cancellation preserves text and warnings', async () => {
  const fx = makeFixture();
  let assignCalls = 0;
  const baseApi = defaultApi(fx);
  const h = createHarness(async body => {
    if (body.action === 'assign') assignCalls++;
    return baseApi(body);
  });
  await flushMicrotasks();

  await h.click(h.app().querySelector('button[data-cmd="open"][data-id="10"]'));
  const form = h.app().querySelector('form[data-action="draft"]');
  const bodyEl = form.querySelector('textarea[name="body"]');
  h.type(bodyEl, 'Unsaved writer edits');

  // Clicking Assign or update while dirty refuses to discard or open modal
  await h.click(h.app().querySelector('button[data-cmd="assign"]'));
  assert.equal(h.modal().open, false);
  assert.equal(assignCalls, 0);
  assert.equal(bodyEl.value, 'Unsaved writer edits');
  assert.equal(h.beforeUnloadDirty(), true);
  assert.match(h.feedback().textContent, /Save your draft first/i);

  // Attempting to navigate back and canceling confirm leaves text and dirty state intact
  h.confirmResults.push(false);
  await h.click(h.app().querySelector('button[data-cmd="back"]'));
  assert.equal(h.confirms.length, 1);
  assert.equal(bodyEl.isConnected, true);
  assert.equal(bodyEl.value, 'Unsaved writer edits');
  assert.equal(h.beforeUnloadDirty(), true);

  // After saving, Assign or update opens modal; canceling modal preserves draft and warnings
  const saveBtn = [...form.querySelectorAll('button')].find(b => b.value === 'save');
  await h.submit(form, saveBtn);
  assert.equal(h.beforeUnloadDirty(), false);

  await h.click(h.app().querySelector('button[data-cmd="assign"]'));
  assert.equal(h.modal().open, true);
  await h.cancelModal();
  assert.equal(h.modal().open, false);
  assert.equal(h.app().querySelector('textarea[name="body"]').value, 'Unsaved writer edits');

  // Reopen Assign or update when clean and save assignment change
  await h.click(h.app().querySelector('button[data-cmd="assign"]'));
  const assignForm = h.modal().querySelector('form[data-action="assign"]');
  assignForm.querySelector('input[name="title"]').value = 'Renamed Campus Story';
  await h.submit(assignForm);
  assert.equal(assignCalls, 1);
  assert.match(h.app().querySelector('h1').textContent, /Renamed Campus Story/);
  assert.equal(h.app().querySelector('textarea[name="body"]').value, 'Unsaved writer edits');
});

test('submit disables editing during transition, restores on failure, and transitions on success', async () => {
  const fx = makeFixture();
  const pendingSubmit = deferred();
  let submitAttempt = 0;
  const baseApi = defaultApi(fx);

  const h = createHarness(async body => {
    if (body.action === 'submit') {
      submitAttempt++;
      if (submitAttempt === 1) return pendingSubmit.promise;
    }
    return baseApi(body);
  });
  await flushMicrotasks();

  await h.click(h.app().querySelector('button[data-cmd="open"][data-id="10"]'));
  const form = h.app().querySelector('form[data-action="draft"]');
  const summaryEl = form.querySelector('textarea[name="summary"]');
  const bodyEl = form.querySelector('textarea[name="body"]');
  const submitBtn = [...form.querySelectorAll('button')].find(b => b.value === 'submit');

  h.type(summaryEl, 'Final summary');
  h.type(bodyEl, 'Final body');
  const submitting = h.submit(form, submitBtn);
  await flushMicrotasks();

  assert.equal(summaryEl.disabled, true);
  assert.equal(bodyEl.disabled, true);
  assert.equal(submitBtn.disabled, true);

  // Fail first submission
  pendingSubmit.resolve(jsonRes({ error: 'Temporary failure' }, 500));
  await submitting;

  assert.equal(summaryEl.disabled, false);
  assert.equal(bodyEl.disabled, false);
  assert.equal(submitBtn.disabled, false);
  assert.equal(summaryEl.value, 'Final summary');
  assert.equal(bodyEl.value, 'Final body');
  assert.equal(h.beforeUnloadDirty(), true);
  assert.match(h.feedback().textContent, /Temporary failure/);

  // Retry succeeds and switches to Submitted view
  await h.submit(form, submitBtn);
  assert.equal(h.beforeUnloadDirty(), false);
  assert.match(h.app().querySelector('#story-stage').textContent, /Submitted/);
  assert.equal(h.app().querySelector('form[data-action="draft"]'), null);
});

test('expired session (401), version conflict (409), and network failure keep both fields recoverable without retries', async () => {
  const fx = makeFixture();
  let mode = '401';
  let saveAttempts = 0;
  const baseApi = defaultApi(fx);

  const h = createHarness(async body => {
    if (body.action === 'save' || body.action === 'submit') {
      saveAttempts++;
      if (mode === '401') return jsonRes({ error: 'Sign in to continue.' }, 401);
      if (mode === '409') return jsonRes({ error: 'This story changed. Copy your text and reopen before saving.' }, 409);
      if (mode === 'network') throw new TypeError('Failed to fetch');
    }
    return baseApi(body);
  });
  await flushMicrotasks();

  await h.click(h.app().querySelector('button[data-cmd="open"][data-id="10"]'));
  const form = h.app().querySelector('form[data-action="draft"]');
  const summaryEl = form.querySelector('textarea[name="summary"]');
  const bodyEl = form.querySelector('textarea[name="body"]');
  const saveBtn = [...form.querySelectorAll('button')].find(b => b.value === 'save');
  const submitBtn = [...form.querySelectorAll('button')].find(b => b.value === 'submit');

  h.type(summaryEl, 'Keep summary safe');
  h.type(bodyEl, 'Keep body safe');

  // 401 expired session keeps both fields on screen and does not redirect to login
  await h.submit(form, saveBtn);
  assert.equal(saveAttempts, 1);
  assert.equal(summaryEl.isConnected, true);
  assert.equal(bodyEl.isConnected, true);
  assert.equal(summaryEl.value, 'Keep summary safe');
  assert.equal(bodyEl.value, 'Keep body safe');
  assert.equal(h.beforeUnloadDirty(), true);
  assert.match(h.feedback().textContent, /Session expired.*Copy/i);

  // 409 conflict keeps both fields recoverable without auto-retry
  mode = '409';
  await h.submit(form, saveBtn);
  assert.equal(saveAttempts, 2);
  assert.equal(summaryEl.value, 'Keep summary safe');
  assert.equal(bodyEl.value, 'Keep body safe');
  assert.equal(h.beforeUnloadDirty(), true);
  assert.match(h.feedback().textContent, /changed.*Copy/i);

  // Network failure during submit restores editing and keeps both fields recoverable
  mode = 'network';
  await h.submit(form, submitBtn);
  assert.equal(saveAttempts, 3);
  assert.equal(summaryEl.disabled, false);
  assert.equal(bodyEl.disabled, false);
  assert.equal(summaryEl.value, 'Keep summary safe');
  assert.equal(bodyEl.value, 'Keep body safe');
  assert.equal(h.beforeUnloadDirty(), true);
  assert.match(h.feedback().textContent, /Network error.*copy/i);
  assert.equal(h.storageCalls.length, 0);
});

test('revision comparison preserves unchanged lines, marks edits and keeps entered markup as text', async () => {
  const h=createHarness(defaultApi(makeFixture()));
  await flushMicrotasks();
  const diff=h.diffLines('start\nfirst\nend','start\n<em>next</em>\nend');
  assert.deepEqual(Array.from(diff, op=>[op.type,op.text]), [
    ['same','start'],['del','first'],['add','<em>next</em>'],['same','end']
  ]);
  assert.equal(h.diffLines('line','line')[0].type,'same');
  const long=h.diffLines('a\n'.repeat(450),'b\n'.repeat(450));
  assert.equal(long.filter(op=>op.type==='add').length,450);
});
