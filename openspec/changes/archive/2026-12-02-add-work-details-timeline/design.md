# Design

## Context

- 業務明細は `frontend/src/components/WorkDetailsPanel.tsx` 1 ファイルで、タスク・休憩を開始時刻の昇順に混ぜた `rows` を表に描き、行ごとの編集・削除と「休憩を追加」を同じパネル内のフォーム（`rowForm`）で行っている。保存は `run()` で包み、成功したら `onChanged()`（親の再取得）を呼び、失敗は `PanelError` としてパネル上部に出す。
- 時刻は API では ISO 8601（UTC）、画面では勤務日基準の `HH:MM`（24:00〜29:59 は翌日）。変換は `lib/date.ts` の `parseWorkTime` / `formatWorkTime`。分単位の差は `workMinutesBetween`。
- `App.tsx` はタブに戻ったとき（`visibilitychange`）と zac 連携後に業務明細を再取得する。再取得のたびに `details` は中身が同じでも新しいオブジェクトになる。
- backend の単体更新（`repositories.update_task` / `update_break`）は `validate_entry_times`（勤務日の範囲・終了は開始より後）を通し、重なりは拒否しない。進行中は勤務日ごとに 1 件で、DB の部分一意制約と `commit_entry` の `IntegrityError` → `409` で守っている。
- 振る舞いは specs/work-task-logging/spec.md、動機は proposal.md を参照。

## Goals / Non-Goals

**Goals:**

- 区間の組み立て・隙間/重なりの判定・境目の移動・変更差分を DOM から切り離した純粋関数にし、単体テストで固める
- 複数行の時刻変更を 1 トランザクションで保存し、途中失敗で境目がずれた状態（＝赤線の状態）を作らない
- 再取得で中身が変わらない限り、タイムラインの未保存の調整を消さない

**Non-Goals:**

- タイムライン上での行の追加・削除・並べ替え、ジョブ・内容の変更（従来どおり表とフォームで行う）
- 隙間・重なりをタイムラインで解消する操作（赤線は表示のみ。直すのは行の編集フォーム）
- 最初の開始・最後の終了をタイムラインで動かすこと
- 出退勤実績（`attendance_*`）との突き合わせ表示

## Decisions

### D1. 部品の分け方

- `lib/timeline.ts`：純粋関数のみ。勤務日 00:00 からの分（0〜1799）で扱う。
  - `toWorkMinute(workDate, iso)` / `fromWorkMinute(workDate, minute)`：`formatWorkTime` / `parseWorkTime` を経由して変換する（タイムゾーンと 24 時以降の扱いを既存関数に任せる）
  - `buildTimeline(entries, runningEndMinute)`：行（種類・ID・番号・開始分・終了分 or 進行中）から、`segment`（行の区間）・`gap`（隙間）・`overlap`（重なり）の並びと、ツマミを置く境目の一覧を返す
  - `moveBoundary(draft, boundary, minute)`：前の区間の終了と後の区間の開始を同じ分に変え、範囲外は丸める
  - `changedEntries(base, draft)`：分が変わった行だけを返す
- `components/WorkTimeline.tsx`：下書き（draft）の保持、矢印・区間・赤線・ツマミの描画、ドラッグ・キーボード操作、「保存」「キャンセル」。保存は親から受け取る `onSave(changes) => Promise<boolean>` に任せる。
- `WorkDetailsPanel.tsx`：既存の `rows` に番号を振って表の左端に出し、同じ `rows` を `WorkTimeline` に渡す（番号の一致を 1 か所の並びで保証する）。`onSave` は既存の `run()` で包み、エラー表示・`onChanged()`・`busy` を共有する。

代替案：パネルに直接書き足す → 既に 480 行あり、ドラッグ処理とテストが混ざるため分ける。

### D2. 分単位で比べ、変えた行だけ送る

区間の連続・隙間・重なりの判定と差分は「分」で行う。秒を持つ古いデータがあっても、表示（`HH:MM`）と判定が食い違わない。保存では分が変わった行だけを送るので、触っていない行の秒は保たれる。

### D3. ツマミを置く境目

開始時刻の昇順（＝表の並び）で隣り合う 2 区間 A・B について：

| 条件 | 表示 |
|---|---|
| A が終了済みで `A.end == B.start` | ツマミ |
| A が終了済みで `A.end < B.start` | 隙間の赤線（`A.end`–`B.start`） |
| `A.end > B.start`、または A が進行中で後ろに B がある | 重なりの赤線（`B.start`–`min(A.end, B.end)`） |

最初の開始・最後の終了・進行中の終了にはツマミを置かない。ツマミの可動範囲は `A.start + 1` 〜 `B.end − 1`（分）。B が進行中なら B の終わりは「現在時刻（パネルの `now`）と 29:59 の小さいほう、ただし `B.start + 1` 以上」とみなす。

### D4. 表示と位置合わせ

- 区間の幅は所要分に比例（`flex-grow` に分を入れる）させ、行番号と時刻が読める最小幅を持たせる。赤線も分に比例し、細すぎないよう最小幅を持たせる。全体は表と同じく横スクロール可能な最小幅を持ち、スマホ幅ではタイムラインだけが横にスクロールする。
- 矢印は区間の帯の下（または帯そのもの）に左から右へ引き、右端に矢じりを付ける。区間には行番号、区間の下に `開始–終了` を出す。休憩の区間は配色（`muted` 系）とコーヒーのアイコンで見分ける。
- 最小幅で比例が崩れても操作が破綻しないよう、ドラッグはツマミの両隣の 2 区間だけで位置を換算する（D5）。

代替案：全体を 1 本の時間軸に絶対配置 → 短い区間の文字が重なって読めない。区間ごとの等幅 → ドラッグの手応えと時間が一致しない。

### D5. ツマミの操作

- 素の Pointer Events。`pointerdown` で `setPointerCapture` し、そのときの前区間の左端・後区間の右端の位置（px）と、その 2 区間の分の範囲（`A.start`〜`B.end`）を控える。`pointermove` では `x` を線形に分へ換算し、5 分刻みに丸め、可動範囲に収める。換算は `minuteAtPointer(x, leftPx, rightPx, startMin, endMin)` として `lib/timeline.ts` に置き、単体テストする。
- ツマミは `role="slider"`、`aria-valuemin`/`aria-valuemax`/`aria-valuenow`（分）、`aria-valuetext`（`HH:MM`）、`aria-label`（例：「1 と 2 の境目」）を持つ。←/↓ で −1 分、→/↑ で +1 分、Home/End で可動範囲の端。タッチでも動かせるよう `touch-action: none` と 24px 以上の当たり判定を取る。
- 依存を増やさない（Radix Slider 等の多ツマミスライダーは、隙間・重なりで境目が共有されないモデルに合わない）。

### D6. 下書きの保持と破棄

`WorkTimeline` は基準（業務明細の行から作った分の一覧）と下書きを持つ。基準から「種類:ID:開始分:終了分」を連ねた署名を作り、署名が変わったときだけ下書きを基準で置き換える。`details` が新しいオブジェクトでも中身が同じ（タブ復帰の再取得など）なら下書きは残る。行の追加・編集・削除・勤務日の切り替えで署名が変われば下書きは捨てる。保存に成功すると再取得で署名が下書きと同じ値に変わり、差分が 0 件になって「保存」「キャンセル」が押せなくなる。

### D7. 一括更新 API

`PUT /api/work-reports/{date}/entry-times`

```jsonc
// request
{ "entries": [ { "kind": "task", "id": "…", "start_at": "…", "end_at": "…" },
               { "kind": "break", "id": "…", "start_at": "…", "end_at": null } ] }
// response 200
{ "tasks": [TaskRead…], "breaks": [BreakRead…] }   // 更新した行だけ
```

- `schemas.py`：`EntryTimeUpdate`（`kind: Literal["task","break"]`・`id`・`start_at`・`end_at: datetime | None`）、`EntryTimesUpdate`（`entries` は 1〜200 件）、`EntryTimesRead`。同じ `(kind, id)` の重複は `422`。
- `repositories.update_entry_times(db, work_date, entries)`：勤務日の `work_reports` を引き（なければ `404`）、各行を ID で取り、その勤務日の行でなければ `NotFoundError`（`404`）。`validate_entry_times` と「進行中かどうかを変えない」検証を全行に通してから代入し、`commit_entry` で 1 回だけコミットする。検証で例外が出たら代入前なので DB は変わらない（コミット時の `IntegrityError` は `commit_entry` が rollback する）。ジョブ・内容・作業内容・売上項目には触れない。進行中の状態を変えないため `ensure_single_running` は呼ばない。
- 代替案：フロントから行ごとに `PATCH` を順に送る → 途中で失敗すると片方だけ動いた境目（隙間・重なり）が残り、往復も行数分になる。

### D8. 行番号の列

表の先頭に列を足す。見出しは `#`（支援技術向けに「行番号」）、本文は `rows` の添字 + 1。空のときの `colSpan` を 6 → 7 にする。既存テストの `bodyRows()` は列の位置を前提にしているので 1 列ずらす。

## Risks / Trade-offs

- [タイムラインを調整中に、表のフォームで別の行を保存・削除すると、署名が変わって未保存の調整が消える] → 下書きに差分があるときはタイムラインに「未保存の調整があります」と出して気付けるようにする。消える挙動は spec に明記済み。
- [区間が多い日（10 行超）は横幅が足りない] → 最小幅 × 区間数を下限とした横スクロールで読める状態を保つ。
- [jsdom では要素の位置が 0 になり、ドラッグの結合テストが書きにくい] → 位置換算は `minuteAtPointer` の単体テスト、画面のテストはキーボード操作で行い、ドラッグは実画面で確認する。
- [進行中の区間の終わり（現在時刻）が 30 秒ごとに伸びる] → 可動範囲の計算にだけ使い、下書きの値は変えないので、操作中に値が飛ばない。

## Migration Plan

DB の変更はない。backend・frontend を同時にデプロイする（`task build && task start`）。戻すときは両方を元のコミットに戻せばよく、データの移行は要らない。
