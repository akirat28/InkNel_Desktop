import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { createConnection } from 'node:net';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { app, BrowserWindow, dialog, ipcMain, session } from 'electron';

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
    // ツールバーの文字はドラッグで選択できない
    assert.equal(await api(() => [...document.querySelectorAll('.md-toolbar, .md-toolbar *')]
      .every((element) => getComputedStyle(element).userSelect === 'none')), true);
    noteId = (await api(() => window.api.notes.list()))[0].id;
    await api(() => document.querySelector('.cm-content').focus());
    await main.webContents.insertText('# Smoke title\n\n- [ ] smoke-task\n\nSmoke unique content');
    await until('Markdown autosave', () => api(async (id) =>
      (await window.api.notes.readBody(id)).includes('Smoke unique content'), noteId));
    assert.match(readFileSync(join(app.getPath('userData'), 'notes', `${noteId}.md`), 'utf8'),
      /- \[ \] smoke-task/);
    const source = () => api(() => document.querySelector('.cm-content').textContent);
    const original = await source();
    for (const [label, mark] of [['太字', '**太字**'], ['斜体', '*斜体*'], ['取り消し線', '~~取り消し線~~'], ['インラインコード', '`code`']]) {
      const button = `.md-toolbar button[title^="${label}"]`;
      await click(main, button);
      await until(`${label} added`, async () => (await source()).endsWith(mark));
      await click(main, button);
      await until(`${label} removed`, async () => !(await source()).endsWith(mark));
      await api(() => document.execCommand('delete'));
      await until('placeholder deleted', async () => (await source()) === original);
    }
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

  await step('AI チャット画面の送信・編集・再生成・停止・添付・モード切替', async () => {
    const requests = [];
    const server = createServer(async (request, response) => {
      let body = '';
      for await (const chunk of request) body += chunk;
      const input = JSON.parse(body);
      requests.push(input);
      const question = JSON.stringify(input.messages.at(-1).content);
      const send = (content) =>
        response.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (question.includes('slow question')) {
        send('Partial reply'); // 停止されるまで閉じない
        return;
      }
      send(question.includes('append please')
        ? 'Added.\n[[INKNEL_ACTION]]\ntype: append_to_current_note\n[[BODY]]\nAppended by chat\n[[/BODY]]\n[[/INKNEL_ACTION]]'
        : `Reply ${requests.length}\n\n\`\`\`js\nconst a = '<b>';\n\`\`\`\n${'\nlong line\n'.repeat(40)}`);
      response.end('data: [DONE]\n\n');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const type = async (selector, text) => {
      await api((selector) => {
        const input = document.querySelector(selector);
        input.focus();
        input.select();
      }, selector);
      await main.webContents.insertText(text);
    };
    const press = (keyCode) => {
      main.webContents.sendInputEvent({ type: 'keyDown', keyCode });
      if (keyCode === 'Enter') main.webContents.sendInputEvent({ type: 'char', keyCode: '\r' });
      main.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    };
    const texts = (selector) => api((selector) =>
      [...document.querySelectorAll(selector)].map((element) => element.textContent.trim()), selector);
    const user = '.ai-chat__message--user';
    const reply = '.ai-chat__message--assistant';
    const action = (en, ja) => `.ai-chat__message-block button[aria-label="${en}"], .ai-chat__message-block button[aria-label="${ja}"]`;
    const idle = () => until('chat idle', () => api(() => !document.querySelector('.ai-chat__send--stop')));
    try {
      await api(async (endpoint) => {
        await window.api.settings.set('ai.providerSettings', JSON.stringify({
          general: { endpoint, token: 'smoke-token', model: 'smoke-model', basePrompt: '' },
          chatgpt: { endpoint, token: 'chatgpt-token', model: '', basePrompt: '' },
        }));
        await window.api.settings.set('ai.provider', 'general');
      }, `http://127.0.0.1:${server.address().port}/v1/chat/completions`);
      {
        // 「ノートを整形」メニュー: 大きめの文字で画面内に収まり、キーとボタンで閉じられる
        const menu = '.ctx-menu--large';
        const button = 'button[aria-label="要約"]';
        const closed = () => until('transform menu closed', () => api((menu) => !document.querySelector(menu), menu));
        await click(main, button);
        await visible(main, menu);
        const state = await api((menu) => {
          const element = document.querySelector(menu);
          const rect = element.getBoundingClientRect();
          return {
            items: element.querySelectorAll('button:not(:disabled)').length,
            size: getComputedStyle(element.querySelector('button')).fontSize,
            fits: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
          };
        }, menu);
        assert.deepEqual(state, { items: 10, size: '14px', fits: true });
        for (const keyCode of ['Down', 'Down']) main.webContents.sendInputEvent({ type: 'keyDown', keyCode });
        await until('second item focused', () => api((menu) =>
          document.activeElement === document.querySelectorAll(`${menu} button:not(:disabled)`)[1], menu));
        main.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
        await closed();
        const pressButton = () => api((button) => {
          const element = document.querySelector(button);
          element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
          element.click();
        }, button);
        await pressButton();
        await visible(main, menu);
        await pressButton();
        await closed();
      }
      await click(main, 'button[aria-label="AIチャット"]');
      await visible(main, '.ai-chat__empty-title');
      await until('model name', async () => (await texts('.ai-chat__model'))[0] === 'smoke-model');
      const modes = await texts('.ai-chat__mode-btn');
      assert.ok([['チャット', 'ノート編集'], ['Chat', 'Edit note']].some((expected) =>
        expected.every((label, index) => label === modes[index])), modes.join());

      // 幅を広げて保存したチャットも、狭いウィンドウでは縮んで収まり、広げると元の幅に戻る
      {
        const original = main.getSize();
        await api(() => window.api.settings.set('ui.aiChatWidth', '720'));
        const layout = () => api(() => {
          const box = (selector) => document.querySelector(selector).getBoundingClientRect();
          return {
            inner: innerWidth,
            chat: Math.round(box('.ai-chat').width),
            right: Math.max(box('.ai-chat').right, box('.ai-chat__inner').right, box('.ai-chat__send').right),
            note: box('.app__note-pane').width,
          };
        });
        const settled = (width, check) => until(`chat layout at ${width}`, async () => {
          const state = await layout();
          return state.inner === width && state.right <= width && check(state);
        });
        main.setSize(1600, 700);
        await settled(1600, ({ chat }) => chat === 720);
        main.setSize(1100, 700);
        await settled(1100, ({ chat, note }) => chat < 720 && note >= 359);
        main.setSize(640, 700);
        await settled(640, () => true);
        main.setSize(1600, 700);
        await settled(1600, ({ chat }) => chat === 720);
        await api(() => window.api.settings.set('ui.aiChatWidth', '360'));
        main.setSize(...original);
        await settled(original[0], ({ chat }) => chat <= 360);
      }

      // 入力欄は書いた分だけ伸びる
      const height = () => api(() => document.querySelector('.ai-chat__input').offsetHeight);
      const oneLine = await height();
      await type('.ai-chat__input', 'first\nsecond\nthird');
      assert.ok(await height() > oneLine);

      // マイクは 1 回目で開始、2 回目で停止。実際の音声入力は始めない
      if (process.platform === 'darwin') {
        let started = 0;
        ipcMain.removeHandler('shell:start-dictation');
        ipcMain.handle('shell:start-dictation', () => { started += 1; });
        const listening = (expected) => until(`dictation ${expected}`, () => api((expected) =>
          document.querySelector('.ai-chat__mic').getAttribute('aria-pressed') === String(expected), expected));
        await click(main, '.ai-chat__mic');
        await listening(true);
        await delay(700); // 押し続けなくても続く
        await listening(true);
        await click(main, '.ai-chat__mic');
        await listening(false);
        await until('input blurred to stop dictation', () => api(() => document.activeElement === document.body));
        await until('input focused again', () => api(() => document.activeElement?.className === 'ai-chat__input'));
        assert.equal(started, 1);
        // 入力欄を離れると、停止の表示に戻る
        await click(main, '.ai-chat__mic');
        await listening(true);
        // ウィンドウが前面にないと blur() ではイベントが起きないため、直接送る
        await api(() => { document.activeElement.dispatchEvent(new FocusEvent('blur')); });
        await listening(false);
        assert.equal(started, 2);
      }

      await type('.ai-chat__input', 'first question');
      press('Enter');
      await until('first reply', async () => (await texts(reply))[0]?.startsWith('Reply 1'));
      await idle();
      assert.deepEqual(await texts(user), ['first question']);
      assert.equal(await api(() => document.querySelector('.ai-chat__input').value), '');
      assert.equal((await texts('.ai-chat__code code'))[0], "const a = '<b>';");

      // 読み返している間だけ「最新へ」を出す
      await api(() => { document.querySelector('.ai-chat__messages').scrollTop = 0; });
      await click(main, '.ai-chat__scroll-down');
      await until('scrolled to latest', () => api(() => {
        const list = document.querySelector('.ai-chat__messages');
        return !document.querySelector('.ai-chat__scroll-down')
          && list.scrollHeight - list.scrollTop - list.clientHeight < 2;
      }));

      // 再生成と編集は、最後のやり取りを置き換える
      await click(main, action('Regenerate response', '応答を再生成'));
      await until('regenerated reply', async () => (await texts(reply))[0]?.startsWith('Reply 2'));
      await idle();
      await click(main, action('Edit message', 'メッセージを編集'));
      await type('.ai-chat__edit-input', 'edited question');
      press('Enter');
      await until('reply to edit', async () => (await texts(reply))[0]?.startsWith('Reply 3'));
      await idle();
      assert.deepEqual(await texts(user), ['edited question']);
      assert.equal((await texts(reply)).length, 1);
      const sent = requests.at(-1).messages.filter(({ role }) => role !== 'system');
      assert.deepEqual(sent.map(({ role }) => role), ['user']);
      assert.ok(JSON.stringify(sent).includes('edited question'));

      // 停止しても、途中までの応答は残る
      await type('.ai-chat__input', 'slow question');
      await click(main, '.ai-chat__send');
      await until('partial reply', async () => (await texts(reply))[1] === 'Partial reply');
      await click(main, '.ai-chat__send--stop');
      await idle();
      assert.equal((await texts(reply))[1], 'Partial reply');

      // 貼り付けたファイルを添付する
      await api(() => {
        const data = new DataTransfer();
        data.items.add(new File(['pasted text'], 'pasted.txt', { type: 'text/plain' }));
        document.querySelector('.ai-chat__input').dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      });
      await until('attachment', async () => (await texts('.ai-chat__attachment-name'))[0] === 'pasted.txt');
      await until('the latest reply stays visible when the composer grows', () => api(() => {
        const list = document.querySelector('.ai-chat__messages');
        return list.scrollHeight - list.scrollTop - list.clientHeight < 2;
      }));
      await click(main, '.ai-chat__attachment-remove');

      // 添付は送ると入力欄から消え、続きの質問と再生成でも AI に渡る
      await api(() => {
        const data = new DataTransfer();
        data.items.add(new File(['attached fact'], 'fact.txt', { type: 'text/plain' }));
        document.querySelector('.ai-chat__input').dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      });
      await visible(main, '.ai-chat__attachment');
      const hasFact = () => JSON.stringify(requests.at(-1).messages).includes('attached fact');
      const nextRequest = async (send) => {
        const count = requests.length;
        await send();
        await until('next request', () => requests.length === count + 1);
        await idle();
      };
      await nextRequest(() => click(main, '.ai-chat__send')); // 添付だけでも送れる
      assert.deepEqual(await texts('.ai-chat__attachment'), []);
      assert.equal(await api(() => document.querySelector('.ai-chat__send').disabled), true);
      assert.ok(hasFact());
      await nextRequest(() => click(main, action('Regenerate response', '応答を再生成')));
      assert.ok(hasFact());
      await type('.ai-chat__input', 'follow-up');
      await nextRequest(() => press('Enter'));
      assert.ok(hasFact());

      // モデル名を押すと、設定済みの AI とそのモデルを選べる
      await click(main, '.ai-chat__model');
      await visible(main, '.ai-model-menu');
      const menuFits = () => api(() => {
        const menu = document.querySelector('.ai-model-menu').getBoundingClientRect();
        const panel = document.querySelector('.ai-chat').getBoundingClientRect();
        return menu.top >= panel.top && menu.left >= panel.left && menu.right <= panel.right;
      });
      assert.equal(await menuFits(), true);
      assert.equal((await texts('.ai-model-menu__provider')).length, 2); // 未設定の AI は出さない
      assert.equal((await texts('.ai-model-menu__model')).length, 1);
      press('Escape');
      await until('menu closed', () => api(() => !document.querySelector('.ai-model-menu')));
      await click(main, '.ai-chat__model');
      await click(main, '.ai-model-menu__provider:last-child');
      await until('ChatGPT models', async () => (await texts('.ai-model-menu__model')).length > 5);
      const [choice] = await texts('.ai-model-menu__model:nth-child(3)');
      await click(main, '.ai-model-menu__model:nth-child(3)');
      const picked = await until('picked model', async () => {
        // AI の切り替え直後は、設定の再読み込みで選ぶ前のモデル名が一瞬表示される
        const [name] = await texts('.ai-chat__model');
        return choice.startsWith(name) && !(await texts('.ai-model-menu')).length && name;
      });
      assert.equal(await api(() => document.activeElement?.className), 'ai-chat__input');

      // 下書きが長く添付もある低いウィンドウでも、メニューが切れない
      const [width, height0] = main.getSize();
      main.setSize(760, 500);
      await until('window resized', () => api(() => innerHeight <= 500));
      await type('.ai-chat__input', 'draft\n'.repeat(20));
      await api(() => {
        const data = new DataTransfer();
        data.items.add(new File(['x'], 'tall.txt', { type: 'text/plain' }));
        document.querySelector('.ai-chat__input').dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      });
      await visible(main, '.ai-chat__attachment');
      await click(main, '.ai-chat__model');
      await visible(main, '.ai-model-menu');
      assert.equal(await menuFits(), true);
      await click(main, '.ai-model-menu__model[aria-checked="true"]');
      await click(main, '.ai-chat__attachment-remove');
      main.setSize(width, height0);

      await type('.ai-chat__input', 'with another model');
      await nextRequest(() => press('Enter'));
      assert.equal(requests.at(-1).model, picked);
      const stored = await api(async () => window.api.settings.getAll());
      const providers = JSON.parse(stored['ai.providerSettings']);
      assert.equal(stored['ai.provider'], 'chatgpt');
      assert.equal(providers.chatgpt.model, picked);
      assert.equal(providers.chatgpt.token, 'chatgpt-token');
      assert.equal(providers.general.token, 'smoke-token');
      await click(main, '.ai-chat__model');
      await click(main, '.ai-model-menu__provider:first-child');
      await until('back to general', async () => (await texts('.ai-chat__model'))[0] === 'smoke-model');
      await click(main, '.ai-model-menu__model');

      // ノートを操作した応答は再生成も編集もできず、「戻す」で取り消せる
      await click(main, '.ai-chat__mode-btn:last-child');
      await type('.ai-chat__input', 'append please');
      press('Enter');
      await visible(main, '.ai-chat__undo-btn');
      await idle();
      assert.equal(await api((selector) => !!document.querySelector(selector),
        action('Regenerate response', '応答を再生成')), false);
      assert.equal(await api((selector) => !!document.querySelector(selector),
        action('Edit message', 'メッセージを編集')), false);
      await click(main, '.ai-chat__undo-btn');
      await visible(main, '.ai-chat__undo-note');
      await click(main, '.ai-chat__close');
    } finally {
      server.closeAllConnections();
      server.close();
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

  await step('MCP ブリッジの無効時の拒否・InkClip の画像保存・検索・会話保存・関連ノート紐付け', async () => {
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

    // InkClip からの画像は、AI の許可がオフでも受け付ける
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const shot = join(profile, 'shot.png');
    writeFileSync(shot, png);
    await api(() => { window.api.mcp.onNoteSaved(() => { window.__captureSaved = true; }); });
    const captured = await request('save_capture', { path: shot, title: 'Smoke [capture]', folder: '/Smoke/../撮影/' });
    assert.equal(captured.ok, true, captured.error);
    const image = `images/${createHash('sha256').update(png).digest('hex')}.png`;
    assert.deepEqual(readFileSync(join(userData, image)), png);
    const note = await api(async () => (await window.api.notes.list()).find((n) => n.title === 'Smoke [capture]'));
    assert.equal(note.folder, 'Smoke/撮影');
    assert.equal(await api((id) => window.api.notes.readBody(id), note.id), `![Smoke capture](${image})\n`);
    await until('renderer notified', () => api(() => window.__captureSaved === true));
    const text = join(profile, 'shot.txt');
    writeFileSync(text, 'not a png');
    const count = async () => (await api(() => window.api.notes.list())).length;
    const before = await count();
    for (const path of [text, join(profile, 'missing.png'), profile, 'shot.png']) {
      assert.equal((await request('save_capture', { path, title: 'x', folder: 'x' })).ok, false, path);
    }
    assert.equal(await count(), before);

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
