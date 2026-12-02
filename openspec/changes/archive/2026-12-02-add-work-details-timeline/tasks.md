# Tasks

## 1. 時刻の一括更新 API（backend）

- [x] 1.1 `schemas.py` に `EntryTimeUpdate`（`kind`・`id`・`start_at`・`end_at`）・`EntryTimesUpdate`（`entries` 1〜200 件、同じ `(kind, id)` の重複は検証エラー）・`EntryTimesRead`（`tasks`・`breaks`）を追加する。`cd backend && uv run mypy .` が通ることで確認する
- [x] 1.2 `repositories.update_entry_times(db, work_date, entries)` を実装する（勤務日の行でなければ `NotFoundError`、全行に `validate_entry_times` と「進行中かどうかを変えない」検証を通してから代入するので失敗時に DB は変わらない、コミットは 1 回、ジョブ・内容・作業内容・売上項目は変えない）。`backend/tests/test_tasks.py` に spec の 5 シナリオ（2 行の一括更新・1 行でも不正なら `422` で何も変わらない・別勤務日の ID で `404`・進行中の開始をずらす・進行中かどうかを変えようとして `422`）と、ジョブ・内容が変わらないことのテストを追加し、`uv run pytest` で通す
- [x] 1.3 `routes.py` に `PUT /api/work-reports/{date}/entry-times` を追加する。1.2 のテストを API 経由（`TestClient`）で書き、`uv run pytest` と `uv run ruff check .` が通ることを確認する

## 2. フロントの API・型

- [x] 2.1 `types.ts` に `EntryTimeUpdate`・`EntryTimesResult` を、`lib/api.ts` に `updateEntryTimes(workDate, entries)` を追加する。`cd frontend && pnpm run build` の型チェックが通ることで確認する
- [x] 2.2 `test/fakeApi.ts` に `updateEntryTimes` を追加する（全行を検証してからまとめて反映、存在しない ID は `ApiError(404)`、終了が開始以前は `ApiError(422)`）。2.1 と合わせて `pnpm test` の既存テストが通ることを確認する

## 3. タイムラインの計算（`lib/timeline.ts`）

- [x] 3.1 `toWorkMinute` / `fromWorkMinute` を実装する。`lib/timeline.test.ts` で `09:00`・`24:00`・`25:15`・`29:59` の往復変換を検証する
- [x] 3.2 `buildTimeline(entries, runningEndMinute)` を実装する（区間・隙間・重なりの並びと、ツマミを置く境目。最初の開始・最後の終了・進行中の終了には置かない）。Vitest で spec の表示シナリオ（隙間なし・隙間・重なり・進行中・1 行だけ）を検証する
- [x] 3.3 `moveBoundary`・`minuteAtPointer`（5 分刻みの丸め）・`changedEntries` を実装する。Vitest で前後の区間が同じ分で動くこと、可動範囲（`A.start + 1`〜`B.end − 1`、進行中の B は現在時刻と 29:59 の小さいほう）で止まること、ポインタ位置の換算と 5 分刻み、変えた行だけが差分に出ることを検証する

## 4. 業務明細の行番号

- [x] 4.1 `WorkDetailsPanel.tsx` の表の左端に行番号の列（見出し `#`、支援技術向けに「行番号」、空の行の `colSpan` は 7）を追加する。`WorkDetailsPanel.test.tsx` の `bodyRows()` を 1 列ずらし、spec の 2 シナリオ（タスクと休憩の通し番号・追加で振り直し）のテストを追加して `pnpm test` で通す

## 5. タイムラインの画面（`components/WorkTimeline.tsx`）

- [x] 5.1 矢印（左→右、右端に矢じり）・区間（行番号・`開始–終了`・進行中・休憩の見分け）・隙間/重なりの番号なしの赤線を描画する。`WorkTimeline.test.tsx` で spec の表示シナリオ（区間の番号と時刻、赤線があり境目のツマミがないこと、進行中の表示）を検証する
- [x] 5.2 ツマミ（`role="slider"`・`aria-valuetext`・「1 と 2 の境目」のラベル）とキーボード操作（←↓ −1 分、→↑ +1 分、Home/End）を実装する。テストで右矢印 2 回で前後の区間が 10:32 になること、可動範囲の端で止まることを検証する
- [x] 5.3 Pointer Events によるドラッグ（`setPointerCapture`、押した時点の 2 区間の位置で換算、`touch-action: none`）を実装する。テストで `getBoundingClientRect` を差し替えてドラッグ後の時刻を検証する
- [x] 5.4 下書きの保持と「保存」「キャンセル」を実装する（差分 0 件では押せない、署名が変わったら下書きを捨てる、差分があるときは「未保存の調整があります」を表示、`busy` 中は操作不可）。テストでキャンセルで元に戻ること、同じ中身の再取得では下書きが残り、中身が変わる再取得では捨てられることを検証する

## 6. 業務明細への組み込み

- [x] 6.1 `WorkDetailsPanel.tsx` で「休憩を追加」ボタン（フォームを開いているときはフォーム）の下、合計の上に `WorkTimeline` を置き、`rows`・`workDate`・`now` を渡す。`onSave` は既存の `run()` で `api.updateEntryTimes` を呼ぶ（エラー表示・再取得を共有）。`WorkDetailsPanel.test.tsx` で spec の保存・失敗（`404` で業務明細が変わらず理由を表示、調整は残る）シナリオと、保存後に表の時刻が変わり「保存」「キャンセル」が押せなくなることを検証し、`pnpm test` と `pnpm run build` を通す
- [x] 6.2 行を表のフォームで編集・削除したとき、未保存の調整が捨てられ新しい業務明細がタイムラインに出ることを `WorkDetailsPanel.test.tsx` で検証する

## 7. 結合確認

- [x] 7.1 `task build && task start` で再ビルドし、実画面で次を確認する：行番号が表とタイムラインで一致する、ドラッグで 5 分刻み・キーボードで 1 分ずつ動く、休憩との境目も動く、隙間・重なりが赤線になりツマミが出ない、保存で表に反映される、キャンセルで戻る、スマホ幅でタイムラインだけが横スクロールする、ライト/ダーク両方で読める
  - 2026-12-02：実データを触らないよう、一時 SQLite の backend（8899）と vite（5174）で Chrome から確認した。ツマミが隣の区間の番号に重なっていたため、区間の左右の余白を広げた。アプリにダークテーマはないため、ライトのみ確認した。ページ全体の 11px の横はみ出しはタイムラインを隠しても変わらず、既存のもの。確認後に `task build && task start` でローカルのアプリを再ビルド・再起動した
- [x] 7.2 `openspec validate add-work-details-timeline --strict` が通ることを確認する
