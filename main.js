'use strict';

/*
 * Open at Line: a link that opens a file in a vault, at a line.
 *
 *   obsidian://open-at-line?vault=<vault name or id>&file=<path in the vault>&line=<n>
 *   obsidian://open-at-line?path=<absolute path>&line=<n>
 *
 * The handler receives a file in the current vault. On desktop Obsidian also routes an
 * absolute path to its containing vault. Line numbers start at 1.
 */

const obsidian = require('obsidian');

const ACTION = 'open-at-line';

/* ── The pure part ────────────────────────────────────────────────────── */

// What a link asks for: { file, line, badLine } or { error }. Obsidian has already decoded it, and
// hands the handler a vault-relative file. A routed desktop path may start with a separator.
function parse(params) {
  const p = params || {};
  const raw = typeof p.file === 'string' ? p.file.trim().normalize('NFC') : '';
  const windowsPath = typeof p.path === 'string' && /^(?:[a-z]:[\\/]|\\\\)/i.test(p.path);
  const file = (windowsPath ? raw.replace(/\\/g, '/') : raw).replace(/^\/+/, '');
  if (!file) return { error: 'no-file' };
  if (file.split('/').includes('..')) return { error: 'outside' };
  const text = p.line === undefined || p.line === null ? '' : String(p.line).trim();
  const n = /^\d{1,9}$/.test(text) ? Number(text) : 0;
  return { file, line: n >= 1 ? n : null, badLine: text !== '' && n < 1 };
}

// A link to a file: its vault and path in it, or its absolute path.
function url(target) {
  const t = target || {};
  const line = t.line ? `&line=${t.line}` : '';
  if (t.path) return `obsidian://${ACTION}?path=${encodeURIComponent(t.path)}${line}`;
  if (t.vault && t.file) return `obsidian://${ACTION}?vault=${encodeURIComponent(t.vault)}&file=${encodeURIComponent(t.file)}${line}`;
  throw new Error('a link needs a path, or a vault and a file');
}

/* ── The plugin ───────────────────────────────────────────────────────── */

class OpenAtLine extends obsidian.Plugin {
  onload() {
    this.registerObsidianProtocolHandler(ACTION, (params) => this.openAt(params));
  }

  async openAt(params) {
    const asked = parse(params);
    if (asked.error === 'no-file') return this.say('the link names no file.');
    if (asked.error === 'outside') return this.say(`"${params.file}" is not a file in this vault.`);
    const rooted = Boolean(params.path) || params.file.trimStart().startsWith('/');
    const hit = this.find(asked.file, rooted);
    if (hit.error) return this.say(hit.error);
    if (asked.badLine) this.say(`"${params.line}" is not a line number, so it opens at the top.`);
    try {
      await this.show(hit.file, asked.line);
      if (hit.only) this.say(`opened ${hit.file.path}, the only file with that name.`);
    } catch (e) {
      this.say(`couldn't open ${hit.file.name}: ${e && e.message ? e.message : e}`);
    }
    return undefined;
  }

  find(path, rooted) {
    const { vault } = this.app;
    if (rooted || path.includes('/')) {
      const literal = path.replace(/^(?:\.\/)+/, '');
      if (!literal) return { error: 'the link names no file.' };
      // A file: URI names an external resource in desktop versions that support external files.
      if (literal.startsWith('file:')) return { error: `"${path}" is not a file in this vault.` };
      const exact = vault.getFileByPath(literal) || vault.getFileByPath(literal + '.md');
      if (exact) return { file: exact };
    } else {
      // Bare names must be unique across the whole vault, including its root.
      const key = path.toLowerCase();
      const hits = vault.getFiles().filter((file) =>
        file.name.toLowerCase() === key || (file.extension.toLowerCase() === 'md' && file.basename.toLowerCase() === key));
      if (hits.length === 1) return { file: hits[0], only: hits[0].path !== path };
      if (hits.length > 1) return { error: `${hits.length} files are named "${path}" in this vault; use a vault-relative path (./ for the root).` };
    }
    return { error: `no file named "${path}" in this vault (${vault.getName()}).` };
  }

  async findOpenLeaf(file) {
    const { workspace } = this.app;
    // Backlinks and other file-following panels also hold a file, but disable navigation.
    const showsFile = ({ view }) => view instanceof obsidian.FileView && view.navigation && view.file?.path === file.path;
    const recent = workspace.getMostRecentLeaf();
    if (recent && showsFile(recent)) return recent;
    const leaves = [];
    workspace.iterateAllLeaves((leaf) => { leaves.push(leaf); });
    const loaded = leaves.find(showsFile);
    if (loaded) return loaded;
    for (const leaf of leaves) {
      if (!leaf.isDeferred) continue;
      const { type, state } = leaf.getViewState();
      if (state?.file !== file.path) continue;
      if (type === 'markdown' && file.extension === 'md') return leaf;
      // Inspect matching deferred views without activating a panel or assuming a viewer type ID.
      await leaf.loadIfDeferred();
      if (showsFile(leaf)) return leaf;
    }
    return null;
  }

  async show(file, line) {
    const { workspace } = this.app;
    let leaf = await this.findOpenLeaf(file);
    if (leaf) {
      await workspace.revealLeaf(leaf);
      workspace.setActiveLeaf(leaf, { focus: true });
    } else {
      leaf = workspace.getLeaf('tab');
      await leaf.openFile(file, { active: true });
    }
    if (line === null) return;
    // The lines of the text the view holds: getViewData is the current mode's text, so a reading view
    // counts what it shows, not the hidden editor's copy, which can be stale.
    const view = leaf.view;
    const total = view && typeof view.getViewData === 'function' ? String(view.getViewData()).split('\n').length
      : view && view.editor && typeof view.editor.lineCount === 'function' ? view.editor.lineCount() : 0;
    if (!total) return this.say(`${file.name} has no lines to open at.`);
    if (line > total) this.say(`${file.name} has ${total} ${total === 1 ? 'line' : 'lines'}, so it opens at the last.`);
    leaf.setEphemeralState({ line: Math.min(line, total) - 1 });
  }

  say(text) {
    new obsidian.Notice(`Open at Line: ${text}`, 8000);
  }
}

OpenAtLine.core = { parse, url, ACTION };
module.exports = OpenAtLine;
