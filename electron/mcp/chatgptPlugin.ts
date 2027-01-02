/**
 * InkNel を、ChatGPT のプラグインとしても登録する (macOS)。
 *
 * ChatGPT の「Work」の会話には config.toml の [mcp_servers] が渡らず、プラグインだけが渡るため。
 * ChatGPT が読むのは導入時に作られる写しなので、設定を直接書かず、ChatGPT に付属するコマンドに任せる。
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ServerEntry } from './clients';

const MARKETPLACE = 'inknel-local';
const PLUGIN = `inknel@${MARKETPLACE}`;
const CLI = 'ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex';
const LIMIT_MS = 20_000;

export type RunCli = (cli: string, args: string[]) => Promise<void>;

/** ChatGPT アプリに付属するコマンド。見つからなければ null */
export function findCli(home: string, platform = process.platform): string | null {
  if (platform !== 'darwin') return null;
  return ['/Applications', join(home, 'Applications')].map((dir) => join(dir, CLI)).find((path) => existsSync(path)) ?? null;
}

const runCli: RunCli = (cli, args) =>
  new Promise((resolve, reject) => {
    const child = execFile(cli, args, { timeout: LIMIT_MS }, (err) => (err ? reject(err) : resolve()));
    // 入力を待って止まらないようにする
    child.stdin?.end();
  });

const pluginRoot = (home: string) => join(home, '.codex', 'local-marketplaces', MARKETPLACE);

function writePlugin(root: string, entry: ServerEntry): void {
  const write = (parts: string[], value: unknown) => {
    const path = join(root, ...parts);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
  };
  write(['.agents', 'plugins', 'marketplace.json'], {
    name: MARKETPLACE,
    interface: { displayName: 'InkNel' },
    plugins: [
      {
        name: 'inknel',
        source: { source: 'local', path: './plugins/inknel' },
        policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
        category: 'Productivity',
      },
    ],
  });
  write(['plugins', 'inknel', '.codex-plugin', 'plugin.json'], {
    name: 'inknel',
    version: '1.0.0',
    description: 'InkNel のノートを検索して読み、会話を記録します。',
    author: { name: 'InkNel' },
    mcpServers: './.mcp.json',
  });
  write(['plugins', 'inknel', '.mcp.json'], {
    mcpServers: { inknel: { ...entry, startup_timeout_sec: 30, tool_timeout_sec: 90 } },
  });
}

/** 登録する。もう一度呼ぶと、今の起動方法に入れ替わる */
export async function addPlugin(home: string, entry: ServerEntry, cli: string, run: RunCli = runCli): Promise<void> {
  const root = pluginRoot(home);
  writePlugin(root, entry);
  await run(cli, ['plugin', 'marketplace', 'add', root]);
  await run(cli, ['plugin', 'add', PLUGIN]);
}

/** 解除する。登録していなければ何もしない */
export async function removePlugin(home: string, cli: string | null, run: RunCli = runCli): Promise<void> {
  const root = pluginRoot(home);
  if (!existsSync(root)) return;
  if (!cli) throw new Error('ChatGPT が見つかりません');
  // 手動で外されていると次の解除が失敗するので、登録済みの状態にそろえる (登録済みなら何も変わらない)
  await run(cli, ['plugin', 'marketplace', 'add', root]);
  await run(cli, ['plugin', 'remove', PLUGIN]);
  await run(cli, ['plugin', 'marketplace', 'remove', MARKETPLACE]);
  rmSync(root, { recursive: true, force: true });
}
