import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { clientState, configPath, editClaude, editToml, setClient, type ServerEntry } from '../electron/mcp/clients';

const entry: ServerEntry = { command: '/Applications/Ink "N".app/x', args: ['/a b/mcp.mjs', '/s.sock'], env: { ELECTRON_RUN_AS_NODE: '1' } };
let root: string;
const paths = () => ({ home: root, appData: join(root, 'data') });
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'inknel-mcp-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('ChatGPT / Codex', () => {
  const others = 'model = "x"\n\n[mcp_servers.other]\ncommand = "o"\n\n[tui]\ntheme = "dark"\n';

  test('ほかの設定を変えずに登録し、解除すると元に戻る', () => {
    const added = editToml(others, entry);
    expect(added.startsWith(others)).toBe(true);
    expect(added).toContain('command = "/Applications/Ink \\"N\\".app/x"');
    expect(editToml(added, entry)).toBe(added);
    expect(editToml(added, null)).toBe(others);
    expect(editToml('', null)).toBe('');
  });

  test('途中にある古い登録だけを入れ替える', () => {
    const old = '[mcp_servers.inknel]\ncommand = "old"\n[mcp_servers.inknel.env]\nA = "1"\n[mcp_servers.inknel2]\ncommand = "keep"\n';
    const next = editToml(old, entry);
    expect(next).not.toContain('"old"');
    expect(next).toContain('[mcp_servers.inknel2]\ncommand = "keep"');
    expect(next.match(/\[mcp_servers\.inknel\]/g)).toHaveLength(1);
  });

  test('追記すると壊れる書き方なら、触らない', () => {
    expect(() => editToml('mcp_servers = { a = { command = "x" } }\n', entry)).toThrow('自動では登録できません');
  });
});

describe('設定ファイル', () => {
  test('Claude のほかの設定とサーバーを残す', () => {
    const before = JSON.stringify({ theme: 'x', mcpServers: { other: { command: 'o' } } });
    const added = JSON.parse(editClaude(before, entry));
    expect(added).toEqual({ theme: 'x', mcpServers: { other: { command: 'o' }, inknel: entry } });
    expect(JSON.parse(editClaude(JSON.stringify(added), null))).toEqual(JSON.parse(before));
  });

  test('登録・変更の検出・解除をし、権限と控えを残す', () => {
    for (const id of ['chatgpt', 'claude'] as const) {
      expect(clientState(id, paths(), entry)).toBeNull();
      const path = configPath(id, paths());
      mkdirSync(join(path, '..'), { recursive: true });
      expect(clientState(id, paths(), entry)).toBe('none');
      setClient(id, paths(), entry);
      expect(clientState(id, paths(), entry)).toBe('registered');
      expect(statSync(path).mode & 0o777).toBe(0o600);
      expect(clientState(id, paths(), { ...entry, command: '/other' })).toBe('outdated');
      const registered = readFileSync(path, 'utf8');
      setClient(id, paths(), null);
      expect(clientState(id, paths(), entry)).toBe('none');
      expect(readFileSync(`${path}.inknel-backup`, 'utf8')).toBe(registered);
    }
  });

  test('壊れた設定は書き換えず、リンクはリンクのまま残す', () => {
    const path = configPath('claude', paths());
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, '{ broken');
    expect(() => setClient('claude', paths(), entry)).toThrow('変更できませんでした');
    expect(readFileSync(path, 'utf8')).toBe('{ broken');

    const toml = configPath('chatgpt', paths());
    mkdirSync(join(toml, '..'), { recursive: true });
    const real = join(root, 'real.toml');
    writeFileSync(real, 'a = 1\n');
    symlinkSync(real, toml);
    setClient('chatgpt', paths(), entry);
    expect(lstatSync(toml).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, 'utf8')).toContain('a = 1\n');
    expect(readFileSync(real, 'utf8')).toContain('[mcp_servers.inknel]');
  });
});
