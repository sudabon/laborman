// 業務明細のタイムライン（境目のツマミで前後の行の時刻を同時に動かす）の計算。
// 時刻は勤務日 00:00 からの分（24:00〜29:59 は 1440〜1799）で扱う。
import { formatWorkTime, parseWorkTime } from "@/lib/date";

export type EntryKind = "task" | "break";

/** 勤務日の最後の分（29:59） */
export const WORK_DAY_LAST_MINUTE = 30 * 60 - 1;
/** ドラッグで動かす刻み（分） */
export const DRAG_STEP_MINUTES = 5;

export type TimelineEntry = {
  kind: EntryKind;
  id: string;
  /** 業務明細一覧の行番号（1 始まり） */
  number: number;
  start: number;
  /** null は進行中 */
  end: number | null;
};

export type Boundary = {
  /** 前の行の entries 上の位置（後の行は index + 1） */
  index: number;
  prev: TimelineEntry;
  next: TimelineEntry;
  minute: number;
  min: number;
  max: number;
};

export type TimelineItem =
  | { type: "segment"; entry: TimelineEntry; start: number; end: number }
  | { type: "knob"; boundary: Boundary }
  | { type: "gap"; start: number; end: number }
  | { type: "overlap"; start: number; end: number };

const WORK_TIME = /^(-?\d+):(\d{2})$/;

/** ISO 8601 を勤務日 00:00 からの分にする（表示の HH:MM と同じく秒は切り捨て）。 */
export function toWorkMinute(workDate: string, iso: string): number {
  const match = WORK_TIME.exec(formatWorkTime(workDate, iso));
  if (!match) throw new Error(`時刻を読み取れません: ${iso}`);
  // 前日以前は時が負になる（例：前日 23:30 は "-1:30"）。分は常に 0〜59 で、時と足し合わせる
  return Number(match[1]) * 60 + Number(match[2]);
}

/** 分を勤務日基準の "HH:MM" にする。 */
export function formatMinute(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

/** 勤務日 00:00 からの分を ISO 8601（UTC）にする。 */
export function fromWorkMinute(workDate: string, minute: number): string {
  return parseWorkTime(workDate, formatMinute(minute));
}

type EntryRowLike = { kind: EntryKind; entry: { id: string; start_at: string; end_at: string | null } };

/** 業務明細の行（一覧の並び）をタイムラインの行にする。番号は並びの順に 1 から振る。 */
export function toTimelineEntries(workDate: string, rows: EntryRowLike[]): TimelineEntry[] {
  return rows.map((row, index) => ({
    kind: row.kind,
    id: row.entry.id,
    number: index + 1,
    start: toWorkMinute(workDate, row.entry.start_at),
    end: row.entry.end_at ? toWorkMinute(workDate, row.entry.end_at) : null,
  }));
}

/** 進行中の行の終わりとみなす分。現在時刻（29:59 まで）、ただし開始の 1 分後以上。 */
export function effectiveEnd(entry: TimelineEntry, nowMinute: number): number {
  if (entry.end !== null) return entry.end;
  return Math.max(entry.start + 1, Math.min(nowMinute, WORK_DAY_LAST_MINUTE));
}

function boundaryAt(entries: TimelineEntry[], index: number, nowMinute: number): Boundary | null {
  const prev = entries[index];
  const next = entries[index + 1];
  if (!prev || !next || prev.end === null || prev.end !== next.start) return null;
  return {
    index,
    prev,
    next,
    minute: prev.end,
    min: prev.start + 1,
    max: effectiveEnd(next, nowMinute) - 1,
  };
}

/**
 * 区間・ツマミ・隙間・重なりを左から順に並べる。
 * ツマミは前の終了と後の開始が一致する境目だけに置く（最初の開始・最後の終了・進行中の終了には置かない）。
 */
export function buildTimeline(entries: TimelineEntry[], nowMinute: number): TimelineItem[] {
  const items: TimelineItem[] = [];
  entries.forEach((entry, index) => {
    const end = effectiveEnd(entry, nowMinute);
    items.push({ type: "segment", entry, start: entry.start, end });
    const next = entries[index + 1];
    if (!next) return;
    const boundary = boundaryAt(entries, index, nowMinute);
    if (boundary) {
      items.push({ type: "knob", boundary });
    } else if (entry.end !== null && entry.end < next.start) {
      items.push({ type: "gap", start: entry.end, end: next.start });
    } else {
      const overlapEnd = Math.min(end, effectiveEnd(next, nowMinute));
      items.push({ type: "overlap", start: next.start, end: Math.max(next.start, overlapEnd) });
    }
  });
  return items;
}

/** 境目を動かす。前の行の終了と後の行の開始を同じ分にし、区間が 0 分以下にならない範囲に収める。 */
export function moveBoundary(
  entries: TimelineEntry[],
  index: number,
  minute: number,
  nowMinute: number,
): TimelineEntry[] {
  const boundary = boundaryAt(entries, index, nowMinute);
  if (!boundary) return entries;
  const clamped = Math.min(boundary.max, Math.max(boundary.min, Math.round(minute)));
  if (clamped === boundary.minute) return entries;
  return entries.map((entry, position) => {
    if (position === index) return { ...entry, end: clamped };
    if (position === index + 1) return { ...entry, start: clamped };
    return entry;
  });
}

/** ポインタの x 座標を、ツマミの両隣の 2 区間（left〜right px が startMin〜endMin 分）の上の分にする。 */
export function minuteAtPointer(
  x: number,
  leftPx: number,
  rightPx: number,
  startMin: number,
  endMin: number,
  step = DRAG_STEP_MINUTES,
): number {
  const width = rightPx - leftPx;
  const ratio = width > 0 ? Math.min(1, Math.max(0, (x - leftPx) / width)) : 0;
  const raw = startMin + ratio * (endMin - startMin);
  return Math.round(raw / step) * step;
}

/** 開始・終了の分が変わった行だけを返す。 */
export function changedEntries(base: TimelineEntry[], draft: TimelineEntry[]): TimelineEntry[] {
  return draft.filter((entry) => {
    const original = base.find((item) => item.kind === entry.kind && item.id === entry.id);
    return !original || original.start !== entry.start || original.end !== entry.end;
  });
}

/** 行の種類・ID・時刻をつないだ署名。中身が同じなら同じ値になる。 */
export function timelineSignature(entries: TimelineEntry[]): string {
  return entries.map((entry) => `${entry.kind}:${entry.id}:${entry.start}:${entry.end ?? "-"}`).join("|");
}
