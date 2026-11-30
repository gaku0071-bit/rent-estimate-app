# Windows取得停止・件数照合不一致（2026-12-01）

## 対象
物件候補リスト作成システム Windows版 `2026.11.22.1`（stable）。このメモは公開配布ブランチ向けに集計値のみ記載し、物件名・号室ID・ログイン情報・検索条件を含めない。調査時に再開、リセット、データ削除、EXE変更は行っていない。

## 現在の表示と保存状態
- `GET /api/capture-progress` は `status=incomplete`、`phase=list`、`label=取得途中`。実行開始 2026-12-01 08:06:26 JST、最終更新 08:06:34 JST。
- 進行表示: 指定範囲196～199ページのうち最終チャンク、4,305戸保存。`eSeikatsuRows=0`、`currentDetails=0`、`judged=0`、`candidates=0`。一覧照合が通らず次段階に進んでいない。
- `data/chrome_capture.json` と `data/realpro_chunk_cache.json` は2026-12-01 08:06:34 JSTに更新され、一覧1～199ページの記録がある。199ページ目に `stopReason=last-page-reached`。
- `data/eseikatsu_full_cache.json` は同日07:51:06 JST更新、3,047/3,047件取得、`isFull=true`。今回の停止はいい生活取得ではない。

## 件数照合（`realpro.chunkMeta`）
```json
{
  "expectedPages": 199,
  "accumulatedPages": 199,
  "endReached": true,
  "detectedLastPage": 199,
  "complete": true,
  "countReconciliation": {
    "listedRooms": 4340,
    "pageRows": 4363,
    "uniqueRooms": 4305,
    "duplicateRoomIds_count": 58,
    "rowMismatchPages_count": 0,
    "sortConsistent": true,
    "toleranceRooms": 1,
    "matches": false
  }
}
```
`pageRows - uniqueRooms = 58`、`listedRooms - uniqueRooms = 35`。ページ別に記録された表示総数も4,302～4,340戸で変動している。重複IDは主に後半の隣接ページ間にある。個別IDは公開しない。

## 判定と原因
- 直接の停止条件は、`automation/server.mjs` の `countReconciliation.matches=false` により `status=incomplete` にする処理。ページは最後まで到達しているが、**件数・重複の安全確認が失敗したため完了扱いにしない**挙動。
- 取得中にリアプロの表示総数が変動しており、ページ境界で同じIDが複数回現れている。検索結果の更新・並び順の揺れなどが推定されるが、どちらが原因かは未確定。欠けた35戸を特定できたわけではない。
- これより前の07:45～07:49 JSTに専用Chromeブリッジで `Runtime.evaluate` 応答タイムアウトが連続記録された（`chrome-bridge-windows-error.log.previous`）。07:50にブリッジが再起動し、最終チャンクは08:06に保存されたため、これらのタイムアウトを今回の最終`incomplete`判定の直接原因とは断定しない。調査時の `/health` はリアプロ・いい生活の両ホスト `ok=true`。

## 修正時の確認ポイント
1. 件数が変動する検索結果に対して、連続ページ取得中の重複・抜けを検出し、対象ページを再取得するか検索セッションを安全に再構築する。単に許容差を広げて候補抽出へ進めない。
2. 重複IDが生じたページ境界と、各ページ取得時の表示総数を機微情報なしでログ化する。
3. 1～199ページを保護している既存データを消さず、再取得が必要なページだけ検証できる手順を用意する。候補数が減る修正は避ける。
4. 最終ページ到達、件数照合、詳細確認、いい生活照合、CSV出力までWindows実機で通し、未確認を成功に数えない。

関連実装: `automation/server.mjs` の `runRealproChunkCapture`（概ね2890行）と `mergeRealproChunk` の `countReconciliation`（概ね3106～3127行）。行番号はインストール済み2026.11.22.1での値。
