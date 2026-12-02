import { Coffee, GripVertical, Save, X } from "lucide-react";
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  buildTimeline,
  changedEntries,
  DRAG_STEP_MINUTES,
  effectiveEnd,
  formatMinute,
  fromWorkMinute,
  minuteAtPointer,
  moveBoundary,
  timelineSignature,
  toTimelineEntries,
  toWorkMinute,
  type Boundary,
  type TimelineEntry,
} from "@/lib/timeline";
import { cn } from "@/lib/utils";
import type { EntryTimeUpdate, WorkBreak, WorkTask } from "@/types";

export type TimelineRow = { kind: "task"; entry: WorkTask } | { kind: "break"; entry: WorkBreak };

type WorkTimelineProps = {
  workDate: string;
  /** 業務明細一覧と同じ並びの行（番号はこの並びで振る） */
  rows: TimelineRow[];
  /** 進行中の行の終わりとみなす現在時刻（ISO 8601） */
  now: string;
  busy: boolean;
  /** 変えた行の時刻を保存する。成功したら true */
  onSave: (entries: EntryTimeUpdate[]) => Promise<boolean>;
};

type Drag = { pointerId: number; index: number; left: number; right: number; startMin: number; endMin: number };

// 区間は行番号と時刻が読める幅、赤線は見落とさない幅を下限にする
const SEGMENT_MIN_REM = 6;
const MARK_MIN_REM = 1.75;
const KEY_STEPS: Record<string, number> = {
  ArrowLeft: -1,
  ArrowDown: -1,
  ArrowRight: 1,
  ArrowUp: 1,
  PageDown: -DRAG_STEP_MINUTES,
  PageUp: DRAG_STEP_MINUTES,
};

const entryKey = (entry: Pick<TimelineEntry, "kind" | "id">) => `${entry.kind}-${entry.id}`;
const range = (start: number, end: number) => `${formatMinute(start)}–${formatMinute(end)}`;

export function WorkTimeline({ workDate, rows, now, busy, onSave }: WorkTimelineProps) {
  const nowMinute = toWorkMinute(workDate, now);
  const base = useMemo(() => toTimelineEntries(workDate, rows), [workDate, rows]);
  const signature = timelineSignature(base);
  const [draft, setDraft] = useState(base);
  const [draftSignature, setDraftSignature] = useState(signature);
  // 業務明細の中身が変わったら未保存の調整を捨てる。同じ中身の再取得（タブ復帰など）では残す
  if (draftSignature !== signature) {
    setDraftSignature(signature);
    setDraft(base);
  }
  const segmentRefs = useRef(new Map<string, HTMLLIElement>());
  const dragRef = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);

  if (rows.length === 0) return null;

  const items = buildTimeline(draft, nowMinute);
  const changes = changedEntries(base, draft);
  const dirty = changes.length > 0;
  const rowsByKey = new Map(rows.map((row) => [entryKey({ kind: row.kind, id: row.entry.id }), row]));
  const segmentCount = items.filter((item) => item.type === "segment").length;
  const markCount = items.filter((item) => item.type === "gap" || item.type === "overlap").length;
  const minWidth = `${segmentCount * SEGMENT_MIN_REM + markCount * MARK_MIN_REM + 1}rem`;

  const issues = items.flatMap((item, index) => {
    if (item.type !== "gap" && item.type !== "overlap") return [];
    const prev = items[index - 1];
    const next = items[index + 1];
    if (prev?.type !== "segment" || next?.type !== "segment") return [];
    const pair = `${prev.entry.number} と ${next.entry.number}`;
    return item.type === "gap"
      ? [`${pair} の間に隙間（${range(item.start, item.end)}）があります。`]
      : [`${pair} が重なっています（${range(item.start, item.end)}）。`];
  });

  const startDrag = (event: PointerEvent<HTMLDivElement>, boundary: Boundary) => {
    if (busy || event.button !== 0) return;
    const prevEl = segmentRefs.current.get(entryKey(boundary.prev));
    const nextEl = segmentRefs.current.get(entryKey(boundary.next));
    if (!prevEl || !nextEl) return;
    // テキスト選択を始めない。既定動作を止めるとフォーカスが移らないので、キー操作を続けられるよう明示的に移す
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    // 押した時点の両隣 2 区間の位置で換算する（区間の最小幅で比例が崩れても、動かす範囲の中では線形）
    dragRef.current = {
      pointerId: event.pointerId,
      index: boundary.index,
      left: prevEl.getBoundingClientRect().left,
      right: nextEl.getBoundingClientRect().right,
      startMin: boundary.prev.start,
      endMin: effectiveEnd(boundary.next, nowMinute),
    };
    setDragging(boundary.index);
  };

  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const minute = minuteAtPointer(event.clientX, drag.left, drag.right, drag.startMin, drag.endMin);
    setDraft((current) => moveBoundary(current, drag.index, minute, nowMinute));
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(null);
  };

  const onKnobKeyDown = (event: KeyboardEvent<HTMLDivElement>, boundary: Boundary) => {
    const step = KEY_STEPS[event.key];
    if (busy || (step === undefined && event.key !== "Home" && event.key !== "End")) return;
    event.preventDefault();
    setDraft((current) => {
      const at = current[boundary.index]?.end ?? boundary.minute;
      const target = step !== undefined ? at + step : event.key === "Home" ? boundary.min : boundary.max;
      return moveBoundary(current, boundary.index, target, nowMinute);
    });
  };

  const save = async () => {
    await onSave(
      changes.map((entry) => ({
        kind: entry.kind,
        id: entry.id,
        start_at: fromWorkMinute(workDate, entry.start),
        end_at: entry.end === null ? null : fromWorkMinute(workDate, entry.end),
      })),
    );
  };

  return (
    <section aria-labelledby="work-timeline-title" className="grid gap-3 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="work-timeline-title" className="text-sm font-semibold">
          タイムラインで時刻を調整
        </h3>
        {dirty ? (
          <span className="text-xs font-medium text-primary">
            未保存の調整があります
          </span>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        境目のツマミを動かすと、前の行の終了と次の行の開始が同じ時刻で変わります。ドラッグは {DRAG_STEP_MINUTES}{" "}
        分刻み、矢印キーは 1 分ずつです。番号は業務明細の行番号です。
      </p>

      <div className="overflow-x-auto">
        <div className="relative py-1 pr-4" style={{ minWidth }}>
          {/* 時刻の進む向き（左→右）の矢印。区間はこの上に並ぶ */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-[19px] flex items-center">
            <div className="h-0.5 flex-1 bg-muted-foreground/70" />
            <svg width="10" height="12" viewBox="0 0 10 12" className="-ml-px fill-muted-foreground/70">
              <path d="M0 0 L10 6 L0 12 Z" />
            </svg>
          </div>
          <ol aria-label="業務明細のタイムライン" className="relative flex items-start">
            {items.map((item) => {
              if (item.type === "segment") {
                const { entry } = item;
                const key = entryKey(entry);
                const isBreak = entry.kind === "break";
                const row = rowsByKey.get(key);
                const jobCode = row?.kind === "task" ? row.entry.job_code : "";
                const title = row?.kind === "task" ? [jobCode, row.entry.description].filter(Boolean).join(" ") : "休憩";
                return (
                  <li
                    key={key}
                    ref={(element) => {
                      if (element) segmentRefs.current.set(key, element);
                      else segmentRefs.current.delete(key);
                    }}
                    data-testid="timeline-segment"
                    data-number={entry.number}
                    className="grid grid-rows-[2rem_auto] gap-1"
                    style={{ flexGrow: Math.max(1, item.end - item.start), flexBasis: 0, minWidth: `${SEGMENT_MIN_REM}rem` }}
                  >
                    <div
                      title={`${entry.number} ${title}`}
                      className={cn(
                        // 境目のツマミ（幅 24px を境目に中央寄せ）が番号にかからないよう、左右の余白をツマミの半分より広く取る
                        "flex items-center gap-1 overflow-hidden rounded-md border px-4 text-xs",
                        isBreak
                          ? "border-border bg-muted text-muted-foreground"
                          : "border-primary/40 bg-[color-mix(in_oklab,var(--primary)_12%,var(--card))] text-primary",
                      )}
                    >
                      <span className="font-semibold tabular-nums">{entry.number}</span>
                      {isBreak ? (
                        <>
                          <Coffee aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                          <span className="sr-only">休憩</span>
                        </>
                      ) : (
                        <span className="truncate">{jobCode}</span>
                      )}
                    </div>
                    <span data-testid="timeline-times" className="whitespace-nowrap text-center text-xs tabular-nums">
                      {formatMinute(entry.start)}–{entry.end === null ? "進行中" : formatMinute(entry.end)}
                    </span>
                  </li>
                );
              }
              if (item.type === "knob") {
                const boundary = item.boundary;
                return (
                  <li key={`knob-${entryKey(boundary.prev)}-${entryKey(boundary.next)}`} className="relative w-0 shrink-0">
                    <div
                      role="slider"
                      tabIndex={busy ? -1 : 0}
                      aria-label={`${boundary.prev.number} と ${boundary.next.number} の境目`}
                      aria-valuemin={boundary.min}
                      aria-valuemax={boundary.max}
                      aria-valuenow={boundary.minute}
                      aria-valuetext={formatMinute(boundary.minute)}
                      aria-disabled={busy || undefined}
                      onPointerDown={(event) => startDrag(event, boundary)}
                      onPointerMove={moveDrag}
                      onPointerUp={endDrag}
                      onPointerCancel={endDrag}
                      onLostPointerCapture={endDrag}
                      onKeyDown={(event) => onKnobKeyDown(event, boundary)}
                      className={cn(
                        "absolute left-0 top-[-4px] z-10 flex h-10 w-6 -translate-x-1/2 touch-none select-none items-center justify-center rounded-md border-2 border-primary bg-card text-primary shadow-sm [-webkit-user-select:none]",
                        busy ? "cursor-not-allowed opacity-50" : dragging === boundary.index ? "cursor-grabbing" : "cursor-grab",
                      )}
                    >
                      <GripVertical aria-hidden="true" className="h-4 w-4" />
                    </div>
                  </li>
                );
              }
              // 隙間・重なり：番号を持たない赤線。直すのは業務明細の行の編集
              const label = item.type === "gap" ? "隙間" : "重なり";
              return (
                <li
                  key={`${item.type}-${item.start}-${item.end}`}
                  data-testid={`timeline-${item.type}`}
                  className="grid grid-rows-[2rem_auto] gap-1"
                  style={{ flexGrow: Math.max(1, item.end - item.start), flexBasis: 0, minWidth: `${MARK_MIN_REM}rem` }}
                  title={`${label} ${range(item.start, item.end)}`}
                >
                  <div className="relative">
                    <div
                      className={cn(
                        "absolute inset-x-0 top-[14px] h-1 rounded-full",
                        item.type === "gap"
                          ? "bg-destructive"
                          : "bg-[repeating-linear-gradient(90deg,var(--destructive)_0_4px,transparent_4px_7px)]",
                      )}
                    />
                  </div>
                  <span className="whitespace-nowrap text-center text-xs font-medium text-destructive">
                    {label}
                    <span className="sr-only"> {range(item.start, item.end)}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
      </div>

      {issues.length > 0 ? (
        <div className="grid gap-1 text-xs text-destructive">
          <ul className="grid gap-0.5">
            {issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
          <p>赤線の箇所は、業務明細の行の編集で時刻を直してください。</p>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void save()} disabled={busy || !dirty}>
          <Save aria-hidden="true" className="h-4 w-4" />
          保存
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setDraft(base)} disabled={busy || !dirty}>
          <X aria-hidden="true" className="h-4 w-4" />
          キャンセル
        </Button>
      </div>
    </section>
  );
}
