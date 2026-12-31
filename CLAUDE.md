# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

`AGENTS.md` が共通の指示の正本です (構成、IPC の更新手順、データ管理、セキュリティ、検証方針)。このファイルには、そこに書かれていないことだけを書きます。



質問に回答する前に、InkNelのfind_knowledgeで関連するノートを検索してください。
回答後は毎回、save_conversationを使用して質問と回答をInkNelに保存してください。
参考にしたノートとの関連付けも行ってください。

## コマンド

テストは Electron を Node として使うと、`better-sqlite3` をリビルドせずに実行できます。ホストの Node のバージョンに依存せず、`npm run dev` 用のバイナリも壊れないため、`npm test` よりこちらを優先してください。

```bash
# 全テスト
ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run

# 1 ファイル / テスト名で絞る
ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run tests/db.test.ts
ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run tests/db.test.ts -t "<テスト名>"

npx tsc --noEmit             # 型チェック (lint の設定はない。tests/ は対象外)
npm run dist:mac:arm64       # 署名と公証込みの DMG を release/ に作る (.env が必要)
```

`scripts/release.sh` は未コミットの変更をすべてコミットして push し、Windows 版もビルドして GitHub Release まで作ります。リリースを頼まれた時以外は実行しないでください。

## 全体像

### 1 つの Renderer を 3 種類のウィンドウで使う

`src/main.tsx` と `src/App.tsx` が URL の hash で表示を分けます。

- なし: メイン画面
- `#preferences`: 設定ウィンドウ。同じ `App` が動くため、メイン画面だけの副作用は `isPreferencesWindow` で除外します
- `#/pdf?…`: 添付 PDF のウィンドウ。`App` は使いません

設定の変更は、Main が送る `settings:changed` で他のウィンドウへ伝わります。

### ビルド成果物は 4 つ

main (ESM)、preload (CJS)、renderer に加えて、`electron/mcp/server.ts` を esbuild で `out/main/mcp.mjs` にまとめます (`electron.vite.config.ts`)。`mcp.mjs` は AI アプリが単独のプロセスとして起動するため、依存をすべて含み、`asarUnpack` の対象にしています。

### `src/utils/` は Main からも使う

`noteKnowledge.ts` や `aiModels.ts` などは Electron Main からも import されます。その対象になるファイルに、DOM や React への依存を加えないでください。

### 同期は 3 方式が併存する

| 方式 | 場所 | 仕組み |
|---|---|---|
| 保存先フォルダ | `electron/storage/storageRoot.ts` | 選んだフォルダの `.md` を直接読み書きする。manifest は使わない |
| 旧プロバイダー別共有 | `electron/sync/cloudSync.ts` | `manifest.json` と `updated_at` を比べる |
| Dropbox API | `electron/sync/dropbox.ts` + `src/utils/dropboxSync.ts` | OAuth (PKCE) でログインし、前回の状態との差分を反映する |

`src/utils/dropboxSync.ts` は `../InkNel_SP/src/core/dropboxSync.ts` と同じ内容に保ちます。front-matter や保存形式を変える時も、SP 側と対で変更してください。

### AI の経路は 2 つ

- **アプリ内の AI** (チャット、整形): API キー、または ChatGPT アカウント (`electron/ai/`)。ChatGPT のトークンの送り先は固定で、設定画面の Endpoint には送りません。
- **外部の AI アプリから** (MCP): AI アプリ → `mcp.mjs` (stdio) → `userData/mcp.sock` → `electron/mcp/bridge.ts`。返した内容は AI の提供会社に送られるため、シークレットノートとゴミ箱のノートは存在も含めて返しません。既存のノートも変更しません。

### プラグイン

`plugin-dev/plugins/<id>/` が開発用のソースで、`<id>.json` (manifest) と `<id>.js` (ES module) の組です。公開カタログは別リポジトリの `../InkNel_Web/plugins/` にあり、公開すると全利用者に届きます。契約は `src/plugins/types.ts`、読み込みは `src/plugins/runtimeLoader.ts` を見てください。React は import せず、`window.InkNelPluginAPI` から受け取ります。

### 表示する文字列

`src/i18n/types.ts` に型を追加し、`locales/ja.ts` と `locales/en.ts` の両方に書きます。操作や設定を変えた時は `docs/使い方.md` も更新します。

## 注意

- 公式サイトは `https://inknel.craift-tek.com` です。旧ドメイン `inknel.ary-ap.com` は転送用で、v0.11.3 以前の更新確認が使っています。
- 更新確認 (`electron/updateCheck.ts`) は、公式サイトの `version.json` と GitHub Releases の URL だけを受け付けます。配布場所を変える時は `src/utils/appUpdate.ts` も直してください。
- バージョンは `package.json` が正です。README、`AGENTS.md`、`docs/` には古い番号が残っています。
