// Run: node --test open-at-line.test.js
'use strict';

const Module = require('module');
const test = require('node:test');
const assert = require('node:assert/strict');

const notices = [];
class FileView {}
class PluginStub {
  registerObsidianProtocolHandler(action, handler) { this.handlers.push([action, handler]); }
}
class Notice {
  constructor(message) { notices.push(message); }
}
const realLoad = Module._load;
let Plugin;
try {
  Module._load = function (request, ...args) {
    if (request === 'obsidian') return { Plugin: PluginStub, FileView, Notice };
    return realLoad.call(this, request, ...args);
  };
  Plugin = require('../main.js');
} finally {
  Module._load = realLoad;
}
const { core } = Plugin;

test('parse reads a file and a line, and names what is wrong', () => {
  assert.deepEqual(core.parse({ file: '/notes/a.md', line: '42' }), { file: 'notes/a.md', line: 42, badLine: false });
  assert.deepEqual(core.parse({ file: 'notes/a.md' }), { file: 'notes/a.md', line: null, badLine: false });
  assert.deepEqual(core.parse({ file: ' a.md ', line: '007' }), { file: 'a.md', line: 7, badLine: false });
  for (const line of ['0', '-1', 'abc', '1.5', '2e3', '9999999999999', ' ']) {
    const r = core.parse({ file: 'a.md', line });
    assert.equal(r.line, null, line);
    assert.equal(r.badLine, line.trim() !== '', line);
  }
  assert.deepEqual(core.parse({}), { error: 'no-file' });
  assert.deepEqual(core.parse({ file: '  ' }), { error: 'no-file' });
  assert.deepEqual(core.parse({ file: '../../outside.md', line: '1' }), { error: 'outside' });
  assert.deepEqual(core.parse(null), { error: 'no-file' });
});

test('url writes a link that parse reads back, for a vault or for a path', () => {
  const v = core.url({ vault: 'My Vault', file: 'a b/ñ & c.md', line: 12 });
  assert.match(v, /^obsidian:\/\/open-at-line\?vault=My%20Vault&file=a%20b%2F%C3%B1%20%26%20c\.md&line=12$/);
  const q = new URL(v);
  assert.deepEqual(core.parse(Object.fromEntries(q.searchParams)), { file: 'a b/ñ & c.md', line: 12, badLine: false });
  assert.equal(core.url({ path: '/x/y z.md', line: 3 }), 'obsidian://open-at-line?path=%2Fx%2Fy%20z.md&line=3');
  assert.equal(core.url({ vault: 'V', file: 'a.md' }), 'obsidian://open-at-line?vault=V&file=a.md');
  for (const bad of [{}, { vault: 'V' }, { file: 'a.md' }]) assert.throws(() => core.url(bad), /path, or a vault and a file/);
});

// In-memory vault and workspace. A deferred leaf has only serialized state until loaded.
function setup({ files = {}, open = [], text = 'x\n'.repeat(49) + 'x', failOpen = false, notText = false, onReveal } = {}) {
  notices.length = 0;
  const log = [];
  const vaultFiles = Object.keys(files).map((path) => {
    const name = path.split('/').pop();
    const dot = name.lastIndexOf('.');
    return { path, name, basename: dot > 0 ? name.slice(0, dot) : name, extension: dot > 0 ? name.slice(dot + 1) : '' };
  });
  const fileAt = (path) => vaultFiles.find((file) => file.path === path) || null;
  const leafFor = (entry = {}) => {
    const state = { file: entry.path || null };
    const loadedView = () => {
      const view = new FileView();
      view.file = fileAt(state.file);
      view.navigation = !['outline', 'backlink', 'file-properties', 'localgraph'].includes(entry.type);
      if (!notText) view.getViewData = () => entry.text ?? text;
      return view;
    };
    const leaf = {
      view: entry.deferred ? {} : loadedView(),
      isDeferred: Boolean(entry.deferred),
      getViewState: () => ({ type: entry.type || 'markdown', state }),
      loadIfDeferred: async () => {
        if (leaf.isDeferred) {
          leaf.view = loadedView();
          leaf.isDeferred = false;
          log.push(['loaded', state.file]);
        }
      },
      openFile: async (file, options) => {
        if (failOpen) throw new Error('locked');
        state.file = file.path;
        leaf.view = loadedView();
        log.push(['open', file.path, options.active]);
      },
      setEphemeralState: (position) => log.push(['line', position.line]),
    };
    return leaf;
  };
  const leaves = open.map((entry) => leafFor(typeof entry === 'string' ? { path: entry } : entry));
  const p = new Plugin();
  p.handlers = [];
  p.app = {
    vault: { getName: () => 'Notes', getFileByPath: fileAt, getFiles: () => vaultFiles },
    metadataCache: {},
    workspace: {
      getMostRecentLeaf: () => leaves[open.findIndex((entry) => entry.active)] || null,
      iterateAllLeaves: (callback) => leaves.forEach(callback),
      getLeaf: (type) => { log.push(['newLeaf', type]); return leafFor(); },
      revealLeaf: async (leaf) => {
        log.push(['reveal']);
        if (onReveal) await onReveal();
        await leaf.loadIfDeferred();
      },
      setActiveLeaf: (leaf, options) => log.push(['activate', leaf.getViewState().state.file, options.focus]),
    },
  };
  return { p, log };
}

test('a link opens the file in a new tab, at the line', async () => {
  const { p, log } = setup({ files: { 'a.md': true } });
  await p.openAt({ file: 'a.md', line: '12' });
  assert.deepEqual(log, [['newLeaf', 'tab'], ['open', 'a.md', true], ['line', 11]]);
  assert.deepEqual(notices, []);
});

test('a file already open is shown where it is, even in a tab that has not loaded, never opened twice', async () => {
  const a = setup({ files: { 'a.md': true }, open: ['a.md'] });
  await a.p.openAt({ file: 'a.md', line: '3' });
  assert.deepEqual(a.log, [['reveal'], ['activate', 'a.md', true], ['line', 2]], 'the existing tab receives the line');
  const b = setup({ files: { 'a.md': true }, open: [{ path: 'a.md', deferred: true }] });
  await b.p.openAt({ file: 'a.md', line: '3' });
  assert.deepEqual(b.log, [['reveal'], ['loaded', 'a.md'], ['activate', 'a.md', true], ['line', 2]]);
});

test('a reading view whose file changed on disk is measured by what it shows, not the old editor', async () => {
  const s = setup({ files: { 'a.md': true }, open: [{ path: 'a.md', text: 'x\n'.repeat(29) + 'x' }], text: 'x' });
  await s.p.openAt({ file: 'a.md', line: '25' });
  assert.deepEqual(s.log.slice(-1), [['line', 24]]);
  assert.deepEqual(notices, []);
});

test('a bare name opens a file only when exactly one has it, and says so when it does', async () => {
  const one = setup({ files: { 'x/note.md': true } });
  await one.p.openAt({ file: 'note', line: '2' });
  assert.deepEqual(one.log[1], ['open', 'x/note.md', true]);
  assert.match(notices[0], /x\/note\.md, the only file with that name/);
  const two = setup({ files: { 'a/transcript.md': true, 'b/transcript.md': true } });
  await two.p.openAt({ file: 'transcript.md', line: '2' });
  assert.equal(two.log.length, 0, 'nothing opened');
  assert.match(notices[0], /2 files are named "transcript\.md"/);
  const none = setup({});
  await none.p.openAt({ file: 'x.md' });
  assert.match(notices[0], /no file named "x\.md"/);
});

test('a path written in NFD finds its NFC file', async () => {
  const nfc = 'café.md';
  const { p, log } = setup({ files: { [nfc]: true } });
  await p.openAt({ file: 'café.md', line: '1' });
  assert.deepEqual(log[1], ['open', nfc, true]);
  assert.deepEqual(notices, []);
});

test('a file that will not open, and a line on a file with no lines, say so', async () => {
  const a = setup({ files: { 'a.md': true }, failOpen: true });
  await a.p.openAt({ file: 'a.md', line: '1' });
  assert.match(notices[0], /couldn't open a\.md: locked/);
  const b = setup({ files: { 'a.pdf': true }, notText: true });
  await b.p.openAt({ file: 'a.pdf', line: '4' });
  assert.deepEqual(b.log, [['newLeaf', 'tab'], ['open', 'a.pdf', true]]);
  assert.match(notices[0], /a\.pdf has no lines/);
  const c = setup({ files: { 'a.pdf': true }, notText: true });
  await c.p.openAt({ file: 'a.pdf' });
  assert.deepEqual(notices, []);
});

test('an unknown file, no file, a path outside and a bad line each say so; nothing is opened for the first three', async () => {
  for (const [params, want] of [[{ file: 'gone.md', line: '4' }, 'no file named "gone.md" in this vault'], [{}, 'names no file'], [{ file: '../x.md' }, 'not a file in this vault']]) {
    const s = setup({ files: { 'a.md': true } });
    await s.p.openAt(params);
    assert.equal(s.log.length, 0, JSON.stringify(params));
    assert.equal(notices.length, 1);
    assert.ok(notices[0].includes(want), `${notices[0]} ≠ ${want}`);
  }
  const bad = setup({ files: { 'a.md': true } });
  await bad.p.openAt({ file: 'a.md', line: 'abc' });
  assert.deepEqual(bad.log, [['newLeaf', 'tab'], ['open', 'a.md', true]], 'it still opens');
  assert.match(notices[0], /"abc" is not a line number/);
});

test('a line past the end goes to the last line and says how long the file is', async () => {
  const { p, log } = setup({ files: { 'a.md': true }, text: 'x\n'.repeat(19) + 'x' });
  await p.openAt({ file: 'a.md', line: '400' });
  assert.deepEqual(log, [['newLeaf', 'tab'], ['open', 'a.md', true], ['line', 19]]);
  assert.match(notices[0], /a\.md has 20 lines/);
});

test('a side panel that holds the file is never shown in its place, and a note in any window is', async () => {
  const panel = (type) => ({ path: 'a.md', type });
  for (const type of ['backlink', 'outline', 'file-properties']) {
    const s = setup({ files: { 'a.md': true }, open: [panel(type)] });
    await s.p.openAt({ file: 'a.md', line: '2' });
    assert.deepEqual(s.log, [['newLeaf', 'tab'], ['open', 'a.md', true], ['line', 1]], `${type}: opened beside it`);
  }
  const both = setup({ files: { 'a.md': true }, open: [panel('backlink'), 'a.md'] });
  await both.p.openAt({ file: 'a.md', line: '2' });
  assert.deepEqual(both.log, [['reveal'], ['activate', 'a.md', true], ['line', 1]]);
  // A file with another view of its own is found without an extension registry.
  const pdf = setup({ files: { 'b.pdf': true }, open: [{ path: 'b.pdf', type: 'pdf' }], notText: true });
  await pdf.p.openAt({ file: 'b.pdf' });
  assert.deepEqual(pdf.log, [['reveal'], ['activate', 'b.pdf', true]]);
});

test('it registers one protocol action, and nothing else at load', () => {
  const p = new Plugin();
  p.handlers = [];
  p.onload();
  assert.deepEqual(p.handlers.map((h) => h[0]), ['open-at-line']);
});

test('a unique nested basename resolves with the documented vault API', async () => {
  for (const file of ['note.md', 'note', 'NOTE']) {
    const { p, log } = setup({ files: { 'folder/note.md': true } });
    await p.openAt({ file });
    assert.deepEqual(log, [['newLeaf', 'tab'], ['open', 'folder/note.md', true]]);
    assert.match(notices[0], /only file with that name/);
  }
});

test('a root and nested duplicate make a bare name ambiguous in either order', async () => {
  for (const paths of [['note.md', 'folder/note.md'], ['folder/note.md', 'note.md']]) {
    for (const file of ['note.md', 'note']) {
      const { p, log } = setup({ files: Object.fromEntries(paths.map((path) => [path, true])) });
      await p.openAt({ file });
      assert.deepEqual(log, []);
      assert.match(notices[0], /2 files are named/);
    }
  }
});

test('explicit root and nested paths select exactly that file with or without .md', async () => {
  const files = { 'note.md': true, 'folder/note.md': true, 'folder/v1.2.md': true, 'only/other.md': true };
  for (const [file, target] of [['./note.md', 'note.md'], ['./note', 'note.md'], ['folder/note.md', 'folder/note.md'], ['folder/note', 'folder/note.md'], ['folder/v1.2', 'folder/v1.2.md']]) {
    const { p, log } = setup({ files });
    p.onload();
    const uri = new URL(core.url({ vault: 'Notes', file }));
    await p.handlers[0][1](Object.fromEntries(uri.searchParams));
    assert.deepEqual(log, [['newLeaf', 'tab'], ['open', target, true]], file);
    assert.deepEqual(notices, []);
  }
  for (const file of ['./other.md', 'missing/other', './sub/../note.md']) {
    const { p, log } = setup({ files });
    await p.openAt({ file });
    assert.deepEqual(log, [], file);
    assert.equal(notices.length, 1);
  }
});

test('a routed absolute path stays exact even when its root filename is duplicated', async () => {
  const files = { 'note.md': true, 'folder/note.md': true, 'folder/other.md': true };
  for (const [file, path, target] of [
    ['/note.md', '/Vault/note.md', 'note.md'], ['/note', undefined, 'note.md'],
    ['note.md', '/Vault/note.md', 'note.md'], ['/folder/note', '/Vault/folder/note', 'folder/note.md'],
    ['\\folder\\note.md', 'C:\\Vault\\folder\\note.md', 'folder/note.md'],
  ]) {
    const { p, log } = setup({ files });
    await p.openAt({ file, path });
    assert.deepEqual(log, [['newLeaf', 'tab'], ['open', target, true]], file);
  }
  for (const params of [{ file: '/other.md', path: '/Vault/other.md' }, { path: '/Vault/note.md' }]) {
    const { p, log } = setup({ files });
    await p.openAt(params);
    assert.deepEqual(log, []);
    assert.equal(notices.length, 1);
  }
});

for (const deferred of [false, true]) {
  test(`a ${deferred ? 'deferred' : 'loaded'} non-Markdown file tab is reused on the public API`, async () => {
    for (const [file, type] of [['drawing.pdf', 'pdf'], ['design.shape', 'shape-preview']]) {
      const files = { [file]: true, 'different.pdf': true };
      const open = [{ path: 'different.pdf', type: 'pdf', deferred: true }, { path: file, type: 'backlink' }, { path: file, type, deferred, active: !deferred }];
      const { p, log } = setup({ files, open, notText: true });
      await p.openAt({ file, line: '2' });
      assert.deepEqual(log.filter(([action]) => action !== 'loaded'), [['reveal'], ['activate', file, true]]);
      assert.deepEqual(log.filter(([action]) => action === 'loaded'), deferred ? [['loaded', file]] : []);
      assert.match(notices[0], /has no lines/);
    }
  });
}

test('a deferred panel following a non-Markdown file is never activated as its viewer', async () => {
  const { p, log } = setup({ files: { 'a.pdf': true }, open: [{ path: 'a.pdf', type: 'localgraph', deferred: true }], notText: true });
  await p.openAt({ file: 'a.pdf' });
  assert.deepEqual(log.filter(([action]) => action !== 'loaded'), [['newLeaf', 'tab'], ['open', 'a.pdf', true]]);
});

test('focus and line placement wait for reveal to finish', async () => {
  let release, entered;
  const gate = new Promise((resolve) => { release = resolve; });
  const revealing = new Promise((resolve) => { entered = resolve; });
  const { p, log } = setup({ files: { 'a.md': true }, open: ['a.md'], onReveal: () => { entered(); return gate; } });
  const pending = p.openAt({ file: 'a.md', line: '3' });
  await revealing;
  try { assert.deepEqual(log, [['reveal']]); } finally { release(); await pending; }
  assert.deepEqual(log, [['reveal'], ['activate', 'a.md', true], ['line', 2]]);
});

test('a non-Markdown file open in two tabs keeps its active tab', async () => {
  const file = 'drawing.pdf';
  const open = [{ path: file, type: 'pdf' }, { path: file, type: 'pdf', active: true }];
  const { p } = setup({ files: { [file]: true }, open, notText: true });
  const workspace = p.app.workspace;
  let activated;
  workspace.setActiveLeaf = (leaf) => { activated = leaf; };
  await p.openAt({ file });
  assert.equal(activated === workspace.getMostRecentLeaf(), true);
});
