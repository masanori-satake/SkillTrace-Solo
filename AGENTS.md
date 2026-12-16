# AGENTS.md

このファイルは、本リポジトリで作業を行うAIエージェント向けの開発・運用ガイドラインです。

## 📌 バージョン更新およびリリースルール（必須）

本プロジェクトでは、コードやドキュメント（VSIXに含まれる全ファイル）に修正・機能拡張・不具合修正を行う際、**必ず適切なバージョン昇格（インクリメント）を行うこと**が義務付けられています。
pre-commit フックおよび CI にてバージョン更新チェックが実行されます。

### 1. バージョン選択基準 (SemVer)
修正内容に応じて、以下の規則でバージョンを更新してください：

- **マイナーバージョン (`X.Y.Z` -> `X.(Y+1).0`)**:
  - 新機能の追加、既存機能の拡張、仕様変更などの場合
- **パッチバージョン (`X.Y.Z` -> `X.Y.(Z+1)`)**:
  - 不具合修正（バグフィックス）、軽微なUI調整、`README.md` などのパッケージ包含ドキュメントの更新の場合

※例外：`.vscode/`, `.github/`, `scripts/`, `.gitignore`, `tsconfig.json` 等のVSIXパッケージ外の開発用設定・ドキュメントのみの更新の場合はバージョン昇格不要です。
※`docs/learning/` は VSIX に同梱される学習ドキュメントのため、例外ではなくバージョン昇格の対象です。

### 2. バージョン更新手順
コードまたはドキュメントを修正したら、提出前（コミット前）に以下の関連ファイルのバージョンを一括して更新してください（`npm run update-version <X.Y.Z>` で自動化されています）：
- `package.json` (`"version"`)
- `package-lock.json` (`"version"` および `"packages[''].version"`)
- `README.md` (バッジおよび本文のバージョン表記)
- `CHANGELOG.md` (`## [X.Y.Z]` 形式のヘッダー追加)

### 3. CHANGELOG.md の記述
バージョン更新後、`CHANGELOG.md` に新しいリリース項目（`## [X.Y.Z]`）を追加し、行った変更内容の概要を記述・更新してください。CHANGELOG の新規エントリはシリーズ標準形（題名 `# Changelog`、各版の項目は `### English` → `### 日本語` の順）で書いてください。過去エントリは書き換えません。

## 🔒 設計原則（変更不可）

- **100%ローカル処理**： ネットワーク通信を行わない。解析はすべてユーザーのマシン内で完結する。
- **トラッキングなし**： テレメトリ・解析送信を一切行わない。
- **読み取り専用**： Copilot のセッション記録とワークスペースのファイルを読み取るだけで、変更しない。
- **依存ゼロ志向**： 実行時依存パッケージを持たない（devDependencies のみ）。標準ライブラリと VS Code API で実装する。
- **推定と実測の区別**： ファイル単体のトークン数は推定（≈）、セッションの使用量はセッション記録からの実測。表示で混同させない。
- **記録なしは未読を意味しない**： 記録に残っていないファイルについて「読まれていない」と断定する表示をしない。
- **標準用語**： 表示文言は Agent Skills 界隈の標準用語（起動、コンテキストへの読み込み、コンテキストウィンドウ占有量／占有率、到達の確度）に揃える。ツール独自の造語を作らない。

## 🏗️ プロジェクト構成

- `src/extension.ts` — 拡張機能のエントリポイント（コマンド、Webview、クリップボード連携）
- `src/treeProvider.ts` — セッション履歴ツリー（セッション → 起動スキル → 参照ツリー）
- `src/core/` — 純粋モジュール群（`vscode` 非依存）
  - `graph.ts` — スキルの静的参照グラフ構築
  - `events.ts` — Copilot CLI の events.jsonl パーサ
  - `trace.ts` — グラフと記録の突き合わせ（到達・到達の確度・到達順）
  - `report.ts` — サマリ HTML 生成（セッション／スキルの二層）
  - `document.ts` — 文書コピー用ビルダー（Markdown / HTML）
  - `sessions.ts` / `autodetect.ts` — セッション列挙とスキル起動の検出
  - `copy.ts` — ツリーのテキストコピー
  - `common.ts` — 共通整形と用語集データ
- `src/test/` — 純粋モジュールの単体テスト（node:test）
- `docs/learning/` — VSIX 同梱の学習ドキュメント
- `test-fixtures/` — 実データ形状のフィクスチャと正解値テスト用ワークスペース

## ⚙️ 開発コマンド

```bash
npm install
npm test            # compile-tests + node --test（実データ正解値を固定した回帰テスト含む）
npm run compile     # check-version + check-types + lint（README アンカー検査）+ esbuild
npm run package     # 本番ビルド
npm run update-version <X.Y.Z>  # 4点一括のバージョン更新
```

## 📝 コーディング規約

- 言語は TypeScript（strict）。ビルドは esbuild、出力は `dist/extension.js`。
- `src/core/` の純粋モジュールは `vscode` に依存させない（単体テスト可能に保つ）。
- core の挙動を変える場合は、Phase 1 CLI の実測（フィクスチャ正解値）と一致するか回帰テストで確認する。
- README / CHANGELOG の体裁は Solo シリーズ共通の型に従う（英語→日本語、CHANGELOG は題名 `# Changelog` で新規エントリは `### English` → `### 日本語`）。README を編集したら `npm run check-readme-anchors` が通ることを確認する。
