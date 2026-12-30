/** AI アプリの設定ファイルに、InkNel の MCP サーバーを登録・解除する。ほかの設定には触れない。 */
import { copyFileSync, existsSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export interface ServerEntry {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export type ClientId = 'chatgpt' | 'claude';
export type ClientState = 'none' | 'registered' | 'outdated';

const NAME = 'inknel';

// ============================================================
// ChatGPT / Codex (~/.codex/config.toml)
// ============================================================

const HEADER = /^\s*\[/;
const OUR_HEADER = /^\s*\[\s*mcp_servers\s*\.\s*(["']?)inknel\1\s*(\.[^\]]*)?\]\s*(#.*)?$/;

/** 登録済みの部分と、それを除いた残りに分ける */
function splitToml(text: string): { ours: string; rest: string } {
  const ours: string[] = [];
  const rest: string[] = [];
  let inside = false;
  for (const line of text.split('\n')) {
    if (HEADER.test(line)) inside = OUR_HEADER.test(line);
    (inside ? ours : rest).push(line);
  }
  return { ours: ours.join('\n').trim(), rest: rest.join('\n') };
}

// TOML の "..." は JSON の文字列と同じ書き方で表せる
const tomlString = (value: string) => JSON.stringify(value);

function tomlBlock(entry: ServerEntry): string {
  return [
    `[mcp_servers.${NAME}]`,
    `command = ${tomlString(entry.command)}`,
    `args = [${entry.args.map(tomlString).join(', ')}]`,
    // InkNel が起動していない時は、起動を待つ
    'tool_timeout_sec = 90',
    '',
    `[mcp_servers.${NAME}.env]`,
    ...Object.entries(entry.env).map(([key, value]) => `${key} = ${tomlString(value)}`),
  ].join('\n');
}

export function editToml(text: string, entry: ServerEntry | null): string {
  const { rest } = splitToml(text);
  if (!entry) return rest.trim() ? `${rest.trimEnd()}\n` : '';
  if (/^\s*mcp_servers\s*(=|\.\s*["']?inknel\b)/m.test(rest)) {
    throw new Error('config.toml の書き方が特殊なため、自動では登録できません');
  }
  return `${rest.trim() ? `${rest.trimEnd()}\n\n` : ''}${tomlBlock(entry)}\n`;
}

function tomlState(text: string, entry: ServerEntry): ClientState {
  const { ours } = splitToml(text);
  if (!ours) return 'none';
  // 利用者が足した設定 (承認方法など) は残して構わないので、起動に関わる行だけを比べる
  const lines = new Set(ours.split('\n').map((line) => line.trim()));
  return tomlBlock(entry)
    .split('\n')
    .filter((line) => /^(command|args|ELECTRON_)/.test(line))
    .every((line) => lines.has(line))
    ? 'registered'
    : 'outdated';
}

// ============================================================
// Claude (claude_desktop_config.json)
// ============================================================

function parseClaude(text: string): Record<string, unknown> & { mcpServers?: Record<string, unknown> } {
  const config: unknown = text.trim() ? JSON.parse(text) : {};
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('設定ファイルの形式が正しくありません');
  return config as Record<string, unknown>;
}

export function editClaude(text: string, entry: ServerEntry | null): string {
  const config = parseClaude(text);
  const servers = { ...config.mcpServers };
  delete servers[NAME];
  if (entry) servers[NAME] = entry;
  return `${JSON.stringify({ ...config, mcpServers: servers }, null, 2)}\n`;
}

function claudeState(text: string, entry: ServerEntry): ClientState {
  const ours = parseClaude(text).mcpServers?.[NAME] as Partial<ServerEntry> | undefined;
  if (!ours) return 'none';
  const same = (['command', 'args', 'env'] as const).every((key) => JSON.stringify(ours[key]) === JSON.stringify(entry[key]));
  return same ? 'registered' : 'outdated';
}

// ============================================================
// ファイル
// ============================================================

const CLIENTS = {
  chatgpt: { edit: editToml, state: tomlState },
  claude: { edit: editClaude, state: claudeState },
};

export interface ClientPaths {
  home: string;
  /** Electron の appData */
  appData: string;
}

export function configPath(id: ClientId, paths: ClientPaths): string {
  return id === 'chatgpt'
    ? join(paths.home, '.codex', 'config.toml')
    : join(paths.appData, 'Claude', 'claude_desktop_config.json');
}

const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '');

/** AI アプリの設定フォルダが無ければ null */
export function clientState(id: ClientId, paths: ClientPaths, entry: ServerEntry): ClientState | null {
  const path = configPath(id, paths);
  if (!existsSync(dirname(path))) return null;
  try {
    return CLIENTS[id].state(read(path), entry);
  } catch {
    return 'none';
  }
}

/** entry が null なら解除する。書き換える前の内容は「.inknel-backup」に残す */
export function setClient(id: ClientId, paths: ClientPaths, entry: ServerEntry | null): void {
  const link = configPath(id, paths);
  // 設定ファイルが別の場所へのリンクなら、リンクを壊さず中身を書き換える
  const path = existsSync(link) ? realpathSync(link) : link;
  const before = read(path);
  let after: string;
  try {
    after = CLIENTS[id].edit(before, entry);
  } catch (err) {
    throw new Error(`設定ファイルを変更できませんでした (${path}): ${err instanceof Error ? err.message : String(err)}`);
  }
  if (after === before) return;
  const mode = existsSync(path) ? statSync(path).mode & 0o777 : 0o600;
  if (existsSync(path)) copyFileSync(path, `${path}.inknel-backup`);
  const temp = `${path}.inknel-tmp`;
  writeFileSync(temp, after, { mode });
  renameSync(temp, path);
}
