# Issue #3 — 2026.12.01.2 開発引き継ぎ

正式配布ではありません。同梱のEXE/ZIPは既存の **Inno Setup版の比較資料（導入保留）** です。従来のNSIS方式と更新前保護の互換性をこのファイルで確認したとは扱わないでください。

## 会社PCの従来ソースへ反映

1. 会社PCの `work/release-2026.12.01.1` から隔離した作業コピーを作る。このブランチの `source-overlay/` は完全な開発ツリーではない。
2. `source-overlay/automation/server.mjs`、`source-overlay/src/app.js` と境界再確認・停止表示テストの差分を比較して移植する。会社PCにある従来のNSIS定義、`prepare_update.ps1`、既存ビルド／更新手順を保持する。比較資料のInno定義や `app-version.json` をそのまま上書きしない。
3. 再ビルドは別の検証版番号を付ける（例: `2026.12.01.3`）。ルートから `node automation/test_realpro_boundary_repair.mjs`、`node automation/test_stop_recovery_popup.mjs`、`node automation/test_update_preflight.mjs` を実行し、従来のNSISビルド手順でパッケージ化する。
4. 一時Windows環境で初回導入、従来版からの上書き、取得中の拒否、保護データのハッシュ、起動、ショートカットとアンインストール登録、失敗時の復元を確認する。フォルダの分離だけではレジストリとショートカットを隔離できないため、別VM等を使用する。

## 比較用成果物

- EXE（39,368,504 bytes）：`0d52eabb1a7179a89775443b24362595b02b532165a2682debd7da280980963e`
- ZIP（38,829,055 bytes）：`6873cb8c9917693d1621219e555488cef16e40bdf90c98031c533fa717fd4efd`

公開更新manifest、朝の実務データ、Chromeプロファイル、実ログ、依存ランタイムの作業コピーはこのソース共有には含めません。アプリの現行版へは何も導入していません。
