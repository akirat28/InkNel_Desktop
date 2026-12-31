import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { createConnection } from 'node:net';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { app, BrowserWindow, dialog, session } from 'electron';

const profile = process.argv[2];
assert.ok(profile, 'Use npm run test:e2e to allocate an isolated profile');
for (const name of ['home', 'appData', 'userData', 'sessionData']) {
  const directory = join(profile, name);
  mkdirSync(directory, { recursive: true });
  app.setPath(name, directory);
}

// 実サービスへの通信を遮断し、保存ダイアログにはテスト専用パスを返す。
app.once('ready', () => {
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*'] },
    (_details, callback) => callback({ cancel: true }),
  );
});

const evaluate = (win, fn, ...args) =>
  win.webContents.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`, true);

async function until(description, probe) {
  const deadline = Date.now() + 10_000;
  do {
    const value = await probe();
    if (value) return value;
    await delay(50);
  } while (Date.now() < deadline);
  assert.fail(`Timed out: ${description}`);
}

async function step(description, run) {
  await run();
  console.log(`  PASS ${description}`);
}

async function click(win, selector) {
  await until(selector, () => evaluate(win, (selector) => {
    const button = document.querySelector(selector);
    if (!button || button.disabled) return false;
    button.click();
    return true;
  }, selector));
}

async function visible(win, selector) {
  await until(selector, () => evaluate(win, (selector) => {
    const element = document.querySelector(selector);
    return !!element && element.getBoundingClientRect().width > 0;
  }, selector));
}

const mainWindow = () => BrowserWindow.getAllWindows().find((win) =>
  win.webContents.getURL().endsWith('/index.html') && !win.webContents.isLoading(),
);

async function run() {
  const main = await until('main window', mainWindow);
  const api = (fn, ...args) => evaluate(main, fn, ...args);
  let noteId;
  let attachment;

  await step('メイン画面・ノート作成・CodeMirror 入力・Markdown の自動保存', async () => {
    await visible(main, '.activity');
    assert.deepEqual(await api(() => window.api.notes.list()), []);
    await api(() => window.api.settings.set('update.autoCheck', 'false'));
    await click(main, 'button[aria-label="New note"], button[aria-label="新規ノート"]');
    await click(main, '.view-toggle button[title="Source"], .view-toggle button[title="ソース"]');
    await visible(main, '.cm-content[contenteditable="true"]');
    noteId = (await api(() => window.api.notes.list()))[0].id;
    await api(() => document.querySelector('.cm-content').focus());
    await main.webContents.insertText('# Smoke title\n\n- [ ] smoke-task\n\nSmoke unique content');
    await until('Markdown autosave', () => api(async (id) =>
      (await window.api.notes.readBody(id)).includes('Smoke unique content'), noteId));
    assert.match(readFileSync(join(app.getPath('userData'), 'notes', `${noteId}.md`), 'utf8'),
      /- \[ \] smoke-task/);
    await click(main, '.view-toggle button[title="View"], .view-toggle button[title="ビュー"]');
    await visible(main, '.markdown-view__heading-1');
    await click(main, '.markdown-view__task');
    await until('checked Markdown task', () => api(async (id) =>
      (await window.api.notes.readBody(id)).includes('- [x] smoke-task'), noteId));
  });

  await step('検索・タグ・保存先の画面切替', async () => {
    await api((id) => window.api.notes.updateMeta(id, { tags: ['smoke-tag'] }), noteId);
    const panels = [
      ['Search', '検索', '.search-panel'],
      ['Tags', 'タグ', '.tags-panel'],
      ['Storage & Sync', '保存先と同期', '.storage-sync'],
    ];
    for (const [en, ja, selector] of panels) {
      await click(main, `.activity button[aria-label="${en}"], .activity button[aria-label="${ja}"]`);
      await visible(main, selector);
      if (selector === '.search-panel') {
        await api(() => document.querySelector('.search-panel__input').focus());
        await main.webContents.insertText('Smoke unique content');
        await click(main, '.search-panel__btn');
        await visible(main, '.search-panel__item');
      }
    }
  });

  await step('ノート検索・フォルダ移動・タグ・リンク・保護・シークレット・ゴミ箱・復元', async () => {
    const results = await api(async (id) => {
      const { notes, folders } = window.api;
      const linked = await notes.create({ title: 'Linked smoke note' });
      await folders.create('Smoke/Before');
      await notes.updateMeta(id, { folder: 'Smoke/Before', tags: ['smoke-tag'] });
      await folders.rename('Smoke/Before', 'Smoke/After');
      const found = await notes.search('Smoke unique content');
      const tags = await notes.listTags();
      const withLink = await notes.addLink(id, linked.id);
      const protectedNote = await notes.setProtected(id, true);
      const secretNote = await notes.setSecret(id, true);
      await notes.setSecret(id, false);
      await notes.setProtected(id, false);
      await notes.delete(id);
      const inTrash = (await notes.listTrashed()).some((note) => note.id === id);
      const restored = await notes.restore(id);
      return {
        folder: found.find((note) => note.id === id)?.folder,
        tagged: tags.find(({ tag }) => tag === 'smoke-tag')?.notes.some((note) => note.id === id),
        linked: withLink.linkedNoteIds.includes(linked.id),
        protected: protectedNote.protected,
        secret: secretNote.secret,
        inTrash,
        restored: restored?.id,
      };
    }, noteId);
    assert.deepEqual(results, {
      folder: 'Smoke/After', tagged: true, linked: true, protected: true, secret: true,
      inTrash: true, restored: noteId,
    });
  });

  await step('画像・添付の保存と読み込み・テンプレート・保存先同期', async () => {
    const result = await api(async () => {
      const { attachments, images, notes, storage, template } = window.api;
      const bytes = new TextEncoder().encode('InkNel smoke attachment');
      const attachment = await attachments.save(bytes.buffer, 'txt');
      const png = Uint8Array.from(atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7xkAAAAASUVORK5CYII=',
      ), (character) => character.charCodeAt(0));
      const image = await images.save(png.buffer, 'png');
      const rendered = new Image();
      rendered.src = `inknel-image://${image}`;
      await rendered.decode();
      const fixture = await notes.create({ title: 'Smoke template', folder: 'template', body: 'Template body' });
      const templates = await template.list();
      await storage.sync();
      return {
        attachment,
        content: new TextDecoder().decode(await attachments.read(attachment)),
        imageExists: await images.exists(image),
        imageWidth: rendered.naturalWidth,
        template: templates.some(({ noteId }) => noteId === fixture.id),
        templateBody: (await template.read(fixture.id)).body,
        diskFileCount: (await storage.scan()).diskFileCount,
      };
    });
    attachment = result.attachment;
    assert.equal(result.content, 'InkNel smoke attachment');
    assert.equal(result.imageExists, true);
    assert.equal(result.imageWidth, 1);
    assert.equal(result.template, true);
    assert.equal(result.templateBody, 'Template body');
    assert.ok(result.diskFileCount >= 3);
  });

  await step('Markdown の書き出し・読み込みと PDF の生成', async () => {
    const markdown = join(profile, 'export.md');
    const pdf = join(profile, 'export.pdf');
    const save = dialog.showSaveDialog;
    const open = dialog.showOpenDialog;
    dialog.showSaveDialog = async (_window, options) => ({
      canceled: false,
      filePath: options.defaultPath.endsWith('.pdf') ? pdf : markdown,
    });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [markdown] });
    try {
      const result = await api(async (id) => {
        const { files, notes } = window.api;
        const body = await notes.readBody(id);
        const exported = await files.exportMarkdown('export', body);
        const [imported] = await notes.importMd();
        return {
          exported,
          identical: imported?.body === body,
          pdf: await files.exportPdf('export'),
        };
      }, noteId);
      assert.deepEqual(result, { exported: true, identical: true, pdf: true });
      const pdfBytes = readFileSync(pdf);
      assert.equal(pdfBytes.subarray(0, 5).toString(), '%PDF-');
      await api(async (bytes) => {
        const filename = await window.api.attachments.save(Uint8Array.from(bytes).buffer, 'pdf');
        await window.api.openPdfWindow(filename, 'Test PDF');
      }, [...pdfBytes]);
      const viewer = await until('PDF window', () => BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().includes('#/pdf?') && !win.webContents.isLoading()));
      await visible(viewer, '.pdf-viewer__page canvas');
      viewer.close();
    } finally {
      dialog.showSaveDialog = save;
      dialog.showOpenDialog = open;
    }
  });

  await step('ZIP バックアップから復元して SQLite を再構築', async () => {
    const zip = join(profile, 'backup.zip');
    const save = dialog.showSaveDialog;
    const open = dialog.showOpenDialog;
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: zip });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [zip] });
    try {
      const result = await api(async (id, filename) => {
        const { attachments, backup, notes, storage } = window.api;
        const saved = await backup.create();
        await notes.updateBody(id, 'Changed after backup');
        const restored = await backup.restore();
        await storage.rebuildFromMd();
        return {
          savedCount: saved?.fileCount,
          restoredCount: restored?.fileCount,
          body: await notes.readBody(id),
          attachment: await attachments.exists(filename),
        };
      }, noteId, attachment);
      assert.ok(result.savedCount >= 5);
      assert.equal(result.restoredCount, result.savedCount);
      assert.match(result.body, /Smoke unique content/);
      assert.equal(result.attachment, true);
    } finally {
      dialog.showSaveDialog = save;
      dialog.showOpenDialog = open;
    }
  });

  await step('設定ウィンドウ・狭い幅でのライト／ダーク設定と両画面への反映', async () => {
    main.setSize(760, 650);
    await click(main, '.activity button[aria-label="Settings"], .activity button[aria-label="設定"]');
    const prefs = await until('preferences window', () => BrowserWindow.getAllWindows().find((win) =>
      win.webContents.getURL().endsWith('#preferences') && !win.webContents.isLoading()));
    prefs.setSize(640, 600);
    for (const theme of ['light', 'dark']) {
      await click(prefs, `input[name="theme"][value="${theme}"]`);
      for (const win of [prefs, main]) {
        await until(`${theme} theme`, () => evaluate(win,
          (theme) => document.documentElement.dataset.theme === theme, theme));
      }
      assert.equal((await api(() => window.api.settings.getAll()))['appearance.theme'], theme);
    }
    await visible(prefs, '.prefs__panel');
    await visible(main, '.activity');
    prefs.close();
  });

  await step('ローカル応答による AI 整形とストリーミングチャット', async () => {
    const requests = [];
    const server = createServer(async (request, response) => {
      let body = '';
      for await (const chunk of request) body += chunk;
      const input = JSON.parse(body);
      requests.push(input);
      if (input.stream) {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' });
        response.end('data: {"choices":[{"delta":{"content":"Smoke reply"}}]}\n\ndata: [DONE]\n\n');
      } else {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ choices: [{ message: { content: 'Smoke summary' } }] }));
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const result = await api(async (endpoint) => {
        const { ai } = window.api;
        const options = { provider: 'general', endpoint, token: 'smoke-token', model: 'smoke-model' };
        const summary = await ai.transform({ ...options, action: 'summarizeWhole', content: 'Smoke source' });
        const chunks = [];
        const unsubscribe = ai.onChatChunk(({ requestId, delta }) => {
          if (requestId === 'smoke-chat') chunks.push(delta);
        });
        try {
          const reply = await ai.chat({ ...options, messages: [{ role: 'user', content: 'Smoke question' }] }, 'smoke-chat');
          return { summary, reply, chunks };
        } finally {
          unsubscribe();
        }
      }, `http://127.0.0.1:${server.address().port}/v1/chat/completions`);
      assert.deepEqual(result, { summary: 'Smoke summary', reply: 'Smoke reply', chunks: ['Smoke reply'] });
      assert.equal(requests.length, 2);
      assert.ok(requests.every(({ model }) => model === 'smoke-model'));
    } finally {
      server.close();
      server.closeAllConnections();
      await once(server, 'close');
    }
  });

  await step('開発カタログからプラグインをインストールし、読み込んで削除', async () => {
    const result = await api(async () => {
      const { plugins } = window.api;
      const catalog = await plugins.fetchDevCatalog();
      const row = catalog?.rows.find(({ id }) => id === 'kanban');
      if (!row?.manifest) throw new Error('Kanban fixture is missing');
      const installed = await plugins.install({ filename: row.filename, content: row.manifest, baseUrl: catalog.baseUrl });
      const entry = row.manifest.entry;
      const plugin = await import(`inknel-plugin://${entry}`);
      const removed = await plugins.uninstall(row.filename);
      return {
        missing: installed?.missingFiles,
        id: plugin.manifest.id,
        failed: removed?.failed,
        remaining: await plugins.listLocalFiles(),
      };
    });
    assert.deepEqual(result.missing, []);
    assert.equal(result.id, 'kanban');
    assert.deepEqual(result.failed, []);
    assert.deepEqual(result.remaining, []);
  });

  await step('外部連携の初期状態と共有 API', async () => {
    const status = await api(async () => {
      const { chatgpt, dropbox, mcp, plugins, share } = window.api;
      return {
        chatgpt: (await chatgpt.status()).active,
        dropbox: (await dropbox.status()).account,
        mcp: (await mcp.status()).enabled,
        installedPlugins: await plugins.listLocal(),
        defaultStorage: (await share.listMethods()).some(({ id }) => id === 'none'),
        providers: (await share.detectProviders()).map(({ id }) => id).sort(),
        legacyAvailable: (await share.getStatus('none')).available,
      };
    });
    assert.deepEqual(status, {
      chatgpt: null, dropbox: null, mcp: false, installedPlugins: [], defaultStorage: true,
      providers: ['dropbox', 'gdrive', 'icloud'], legacyAvailable: false,
    });
  });

  await step('MCP ブリッジの無効時の拒否・検索・会話保存・関連ノート紐付け', async () => {
    const userData = app.getPath('userData');
    const socketPath = process.platform === 'win32'
      ? '\\\\.\\pipe\\inknel-mcp-' + createHash('sha256').update(userData).digest('hex').slice(0, 16)
      : join(userData, 'mcp.sock');
    async function request(tool, args) {
      const connection = createConnection(socketPath);
      connection.setEncoding('utf8');
      connection.setTimeout(5_000, () => connection.destroy(new Error('MCP bridge timed out')));
      connection.on('connect', () => connection.write(JSON.stringify({ tool, args, client: 'smoke' }) + '\n'));
      let response = '';
      for await (const chunk of connection) response += chunk;
      return JSON.parse(response);
    }

    const query = { query: 'Smoke unique content' };
    assert.equal((await request('find_knowledge', query)).ok, false);
    await api(() => window.api.mcp.setEnabled(true));
    try {
      const found = await request('find_knowledge', query);
      assert.equal(found.ok, true);
      assert.ok(found.text.includes(noteId));
      const saved = await request('save_conversation', {
        question: 'Smoke question',
        answer: 'Smoke answer',
        title: 'Smoke MCP conversation',
        used_note_ids: [noteId],
      });
      assert.equal(saved.ok, true, saved.error);
      const conversation = await api(async () => (await window.api.notes.list())
        .find((note) => note.title === 'Smoke MCP conversation'));
      assert.ok(conversation?.linkedNoteIds.includes(noteId));
      const read = await request('read_note', { id: conversation.id });
      assert.equal(read.ok, true);
      assert.match(read.text, /Smoke answer/);
    } finally {
      await api(() => window.api.mcp.setEnabled(false));
    }
  });

  await step('ローカル保存先へ移行し、現行の同期パネルから同期', async () => {
    const target = join(profile, 'shared-storage');
    mkdirSync(target);
    const result = await api((path) => window.api.storage.migrateTo(path), target);
    assert.equal(result.newRoot, target);
    await visible(main, '.storage-sync__stats');
    await until('migrated storage path shown', () => api((path) =>
      document.querySelector('.storage-sync__hero-path')?.title === path, target));
    await click(main, '.storage-sync__sync-btn');
    await visible(main, '.storage-sync__message--ok');
    assert.match(readFileSync(join(target, 'notes', `${noteId}.md`), 'utf8'), /Smoke unique content/);
  });
}

// プロトコルを ready 前に登録し、ウィンドウ待ちはモジュール評価の外で行う。
await import('../../out/main/index.js');
void run().then(() => app.quit(), (error) => {
  console.error(error);
  app.exit(1);
});
