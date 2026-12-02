import { describe, expect, it } from "vitest";

import {
  buildTimeline,
  changedEntries,
  effectiveEnd,
  formatMinute,
  fromWorkMinute,
  minuteAtPointer,
  moveBoundary,
  timelineSignature,
  toTimelineEntries,
  toWorkMinute,
  WORK_DAY_LAST_MINUTE,
  type TimelineEntry,
} from "@/lib/timeline";

const WORK_DATE = "2026-10-09";
const m = (hhmm: string) => {
  const [hours, minutes] = hhmm.split(":").map(Number);
  return hours * 60 + minutes;
};
const task = (number: number, start: string, end: string | null): TimelineEntry => ({
  kind: "task",
  id: `task-${number}`,
  number,
  start: m(start),
  end: end === null ? null : m(end),
});
const rest = (number: number, start: string, end: string | null): TimelineEntry => ({
  ...task(number, start, end),
  kind: "break",
  id: `break-${number}`,
});
const NOW = m("18:00");

describe("分との変換", () => {
  it.each(["09:00", "24:00", "25:15", "29:59"])("%s を往復変換できる", (hhmm) => {
    const iso = fromWorkMinute(WORK_DATE, m(hhmm));
    expect(toWorkMinute(WORK_DATE, iso)).toBe(m(hhmm));
    expect(formatMinute(m(hhmm))).toBe(hhmm);
  });

  it("25:15 は翌日 01:15（JST）になる", () => {
    expect(fromWorkMinute(WORK_DATE, m("25:15"))).toBe("2026-10-09T16:15:00.000Z");
  });

  it("秒は切り捨てる", () => {
    expect(toWorkMinute(WORK_DATE, "2026-10-09T10:30:45+09:00")).toBe(m("10:30"));
  });

  it("前日の時刻は負の分になる", () => {
    expect(toWorkMinute(WORK_DATE, "2026-10-08T23:30:00+09:00")).toBe(-30);
  });

  it("業務明細の行の並びで番号を振る", () => {
    const entries = toTimelineEntries(WORK_DATE, [
      { kind: "task", entry: { id: "a", start_at: "2026-10-09T09:00:00+09:00", end_at: "2026-10-09T12:00:00+09:00" } },
      { kind: "break", entry: { id: "b", start_at: "2026-10-09T12:00:00+09:00", end_at: null } },
    ]);
    expect(entries).toEqual([
      { kind: "task", id: "a", number: 1, start: m("09:00"), end: m("12:00") },
      { kind: "break", id: "b", number: 2, start: m("12:00"), end: null },
    ]);
  });
});

describe("buildTimeline", () => {
  it("隙間のない 1 日は境目にツマミを置く", () => {
    const items = buildTimeline([task(1, "09:00", "12:00"), rest(2, "12:00", "13:00"), task(3, "13:00", "18:00")], NOW);
    expect(items.map((item) => item.type)).toEqual(["segment", "knob", "segment", "knob", "segment"]);
    const knobs = items.flatMap((item) => (item.type === "knob" ? [item.boundary] : []));
    expect(knobs.map((b) => [b.prev.number, b.next.number, b.minute, b.min, b.max])).toEqual([
      [1, 2, m("12:00"), m("09:01"), m("12:59")],
      [2, 3, m("13:00"), m("12:01"), m("17:59")],
    ]);
  });

  it("隙間は赤線にしてツマミを置かない", () => {
    const items = buildTimeline([task(1, "09:00", "10:20"), task(2, "10:40", "12:00")], NOW);
    expect(items.map((item) => item.type)).toEqual(["segment", "gap", "segment"]);
    expect(items[1]).toEqual({ type: "gap", start: m("10:20"), end: m("10:40") });
  });

  it("重なりは赤線にしてツマミを置かない", () => {
    const items = buildTimeline([task(1, "09:00", "10:40"), task(2, "10:20", "12:00")], NOW);
    expect(items.map((item) => item.type)).toEqual(["segment", "overlap", "segment"]);
    expect(items[1]).toEqual({ type: "overlap", start: m("10:20"), end: m("10:40") });
  });

  it("進行中の行の後ろに行があれば重なりにする", () => {
    const items = buildTimeline([task(1, "09:00", null), task(2, "10:00", "11:00")], NOW);
    expect(items.map((item) => item.type)).toEqual(["segment", "overlap", "segment"]);
  });

  it("進行中の行の終わりは現在時刻までの区間にし、終了側にツマミを置かない", () => {
    const items = buildTimeline([task(1, "09:00", "13:00"), task(2, "13:00", null)], m("15:30"));
    expect(items.map((item) => item.type)).toEqual(["segment", "knob", "segment"]);
    expect(items[2]).toMatchObject({ type: "segment", start: m("13:00"), end: m("15:30") });
    expect(items[1]).toMatchObject({ type: "knob", boundary: { max: m("15:29") } });
  });

  it("1 行だけならツマミも赤線もない", () => {
    expect(buildTimeline([task(1, "09:00", "18:00")], NOW).map((item) => item.type)).toEqual(["segment"]);
  });

  it("0 行なら何も並べない", () => {
    expect(buildTimeline([], NOW)).toEqual([]);
  });
});

describe("effectiveEnd", () => {
  it("過去日の進行中は 29:59 まで、未来日は開始の 1 分後", () => {
    expect(effectiveEnd(task(1, "13:00", null), 100_000)).toBe(WORK_DAY_LAST_MINUTE);
    expect(effectiveEnd(task(1, "13:00", null), -500)).toBe(m("13:01"));
  });
});

describe("moveBoundary", () => {
  const day = [task(1, "09:00", "10:30"), task(2, "10:30", "12:00")];

  it("前の終了と後の開始を同じ分で動かす", () => {
    const moved = moveBoundary(day, 0, m("10:45"), NOW);
    expect(moved.map((e) => [formatMinute(e.start), e.end === null ? null : formatMinute(e.end)])).toEqual([
      ["09:00", "10:45"],
      ["10:45", "12:00"],
    ]);
    expect(day[0].end).toBe(m("10:30"));
  });

  it("区間を 0 分にできない", () => {
    const short = [task(1, "10:00", "10:30"), task(2, "10:30", "12:00")];
    expect(moveBoundary(short, 0, m("09:50"), NOW)[0].end).toBe(m("10:01"));
    expect(moveBoundary(short, 0, m("12:30"), NOW)[1].start).toBe(m("11:59"));
  });

  it("後ろが進行中なら現在時刻の 1 分前で止まる", () => {
    const running = [task(1, "09:00", "13:00"), task(2, "13:00", null)];
    expect(moveBoundary(running, 0, m("16:00"), m("15:30"))[1]).toMatchObject({ start: m("15:29"), end: null });
  });

  it("休憩との境目も動かせる", () => {
    const moved = moveBoundary([task(1, "09:00", "12:00"), rest(2, "12:00", "13:00")], 0, m("12:15"), NOW);
    expect(moved[1]).toMatchObject({ kind: "break", start: m("12:15"), end: m("13:00") });
  });

  it("隙間のある境目は動かさない", () => {
    const gap = [task(1, "09:00", "10:20"), task(2, "10:40", "12:00")];
    expect(moveBoundary(gap, 0, m("10:30"), NOW)).toBe(gap);
  });

  it("ほかの行は変えない", () => {
    const three = [task(1, "09:00", "10:00"), task(2, "10:00", "11:00"), task(3, "11:00", "12:00")];
    const moved = moveBoundary(three, 1, m("10:30"), NOW);
    expect(moved[0]).toBe(three[0]);
    expect(moved[1]).toMatchObject({ start: m("10:00"), end: m("10:30") });
    expect(moved[2]).toMatchObject({ start: m("10:30"), end: m("12:00") });
  });
});

describe("minuteAtPointer", () => {
  it("2 区間の幅の上の位置を分にして 5 分刻みに丸める", () => {
    // 100px〜400px が 09:00〜12:00（180 分）
    expect(minuteAtPointer(250, 100, 400, m("09:00"), m("12:00"))).toBe(m("10:30"));
    expect(minuteAtPointer(252, 100, 400, m("09:00"), m("12:00"))).toBe(m("10:30"));
    expect(minuteAtPointer(256, 100, 400, m("09:00"), m("12:00"))).toBe(m("10:35"));
  });

  it("幅の外は端に寄せる", () => {
    expect(minuteAtPointer(0, 100, 400, m("09:00"), m("12:00"))).toBe(m("09:00"));
    expect(minuteAtPointer(999, 100, 400, m("09:00"), m("12:00"))).toBe(m("12:00"));
  });

  it("幅が 0 なら左端", () => {
    expect(minuteAtPointer(50, 100, 100, m("09:00"), m("12:00"))).toBe(m("09:00"));
  });
});

describe("changedEntries と timelineSignature", () => {
  it("時刻が変わった行だけを返す", () => {
    const base = [task(1, "09:00", "10:00"), task(2, "10:00", "11:00"), task(3, "11:00", "12:00")];
    const draft = moveBoundary(base, 1, m("10:30"), NOW);
    expect(changedEntries(base, draft).map((e) => e.id)).toEqual(["task-2", "task-3"]);
    expect(changedEntries(base, base)).toEqual([]);
  });

  it("中身が同じなら署名も同じ", () => {
    const a = [task(1, "09:00", "10:00"), rest(2, "10:00", null)];
    const b = [task(1, "09:00", "10:00"), rest(2, "10:00", null)];
    expect(timelineSignature(a)).toBe(timelineSignature(b));
    expect(timelineSignature(moveBoundary(a, 0, m("09:30"), NOW))).not.toBe(timelineSignature(a));
  });
});
