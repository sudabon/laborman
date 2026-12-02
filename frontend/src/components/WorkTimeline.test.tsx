import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { WorkTimeline, type TimelineRow } from "@/components/WorkTimeline";

const WORK_DATE = "2026-10-09";
const NOW = `${WORK_DATE}T18:30:00+09:00`;
const iso = (hhmm: string) => new Date(`${WORK_DATE}T${hhmm}:00+09:00`).toISOString();

let seq = 0;
function task(start: string, end: string | null, job = "JOB-A"): TimelineRow {
  return {
    kind: "task",
    entry: {
      id: `task-${++seq}`,
      work_report_id: "r",
      job_code: job,
      description: "",
      work_kind: null,
      sales_item_id: null,
      start_at: iso(start),
      end_at: end === null ? null : iso(end),
      created_at: null,
      updated_at: null,
    },
  };
}
function rest(start: string, end: string | null): TimelineRow {
  return {
    kind: "break",
    entry: {
      id: `break-${++seq}`,
      work_report_id: "r",
      start_at: iso(start),
      end_at: end === null ? null : iso(end),
      source: "manual",
      created_at: null,
      updated_at: null,
    },
  };
}

function renderTimeline(rows: TimelineRow[], onSave = vi.fn(async () => true), busy = false) {
  const view = render(<WorkTimeline workDate={WORK_DATE} rows={rows} now={NOW} busy={busy} onSave={onSave} />);
  const rerender = (next: TimelineRow[]) =>
    view.rerender(<WorkTimeline workDate={WORK_DATE} rows={next} now={NOW} busy={busy} onSave={onSave} />);
  return { ...view, onSave, rerender };
}

/** 区間を「番号 開始–終了」で左から返す */
function segments(): string[] {
  return screen
    .getAllByTestId("timeline-segment")
    .map((item) => `${item.dataset.number} ${within(item).getByTestId("timeline-times").textContent}`);
}

const knob = (name: string) => screen.getByRole("slider", { name });
const timeline = () => screen.getByRole("region", { name: "タイムラインで時刻を調整" });
const button = (name: string) => within(timeline()).getByRole("button", { name });

describe("WorkTimeline の表示", () => {
  it("隙間のない 1 日は区間を番号付きで並べ、境目にツマミを置く", () => {
    renderTimeline([task("09:00", "12:00"), rest("12:00", "13:00"), task("13:00", "18:00", "JOB-B")]);

    expect(segments()).toEqual(["1 09:00–12:00", "2 12:00–13:00", "3 13:00–18:00"]);
    expect(screen.getAllByRole("slider").map((s) => [s.getAttribute("aria-label"), s.getAttribute("aria-valuetext")])).toEqual([
      ["1 と 2 の境目", "12:00"],
      ["2 と 3 の境目", "13:00"],
    ]);
    expect(within(screen.getAllByTestId("timeline-segment")[1]).getByText("休憩")).toBeInTheDocument();
    expect(screen.queryByTestId("timeline-gap")).not.toBeInTheDocument();
  });

  it("隙間は番号のない赤線にし、ツマミを置かない", () => {
    renderTimeline([task("09:00", "10:20"), task("10:40", "12:00", "JOB-B")]);

    const gap = screen.getByTestId("timeline-gap");
    expect(gap).toHaveTextContent("隙間 10:20–10:40");
    expect(gap.dataset.number).toBeUndefined();
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    expect(timeline()).toHaveTextContent("1 と 2 の間に隙間（10:20–10:40）があります。");
    expect(timeline()).toHaveTextContent("業務明細の行の編集で時刻を直してください");
  });

  it("重なりは番号のない赤線にし、ツマミを置かない", () => {
    renderTimeline([task("09:00", "10:40"), task("10:20", "12:00", "JOB-B")]);

    expect(screen.getByTestId("timeline-overlap")).toHaveTextContent("重なり 10:20–10:40");
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    expect(timeline()).toHaveTextContent("1 と 2 が重なっています（10:20–10:40）。");
  });

  it("進行中の区間は「進行中」と表示し、終了側にツマミを置かない", () => {
    renderTimeline([task("09:00", "13:00"), task("13:00", null, "JOB-B")]);

    expect(segments()).toEqual(["1 09:00–13:00", "2 13:00–進行中"]);
    expect(screen.getAllByRole("slider")).toHaveLength(1);
    expect(knob("1 と 2 の境目")).toHaveAttribute("aria-valuemax", String(18 * 60 + 29));
  });

  it("行がなければ表示しない", () => {
    renderTimeline([]);
    expect(screen.queryByRole("region", { name: "タイムラインで時刻を調整" })).not.toBeInTheDocument();
  });
});

describe("WorkTimeline のツマミ（キーボード）", () => {
  it("右矢印キー 2 回で前の終了と後の開始が 1 分ずつ進む", () => {
    renderTimeline([task("09:00", "10:30"), task("10:30", "12:00", "JOB-B")]);

    fireEvent.keyDown(knob("1 と 2 の境目"), { key: "ArrowRight" });
    fireEvent.keyDown(knob("1 と 2 の境目"), { key: "ArrowRight" });

    expect(segments()).toEqual(["1 09:00–10:32", "2 10:32–12:00"]);
    expect(knob("1 と 2 の境目")).toHaveAttribute("aria-valuetext", "10:32");

    fireEvent.keyDown(knob("1 と 2 の境目"), { key: "ArrowLeft" });
    expect(segments()).toEqual(["1 09:00–10:31", "2 10:31–12:00"]);
  });

  it("区間を 0 分にできない（Home・End は可動範囲の端）", () => {
    renderTimeline([task("10:00", "10:30"), task("10:30", "12:00", "JOB-B")]);

    fireEvent.keyDown(knob("1 と 2 の境目"), { key: "Home" });
    expect(segments()).toEqual(["1 10:00–10:01", "2 10:01–12:00"]);
    fireEvent.keyDown(knob("1 と 2 の境目"), { key: "ArrowLeft" });
    expect(segments()).toEqual(["1 10:00–10:01", "2 10:01–12:00"]);

    fireEvent.keyDown(knob("1 と 2 の境目"), { key: "End" });
    expect(segments()).toEqual(["1 10:00–11:59", "2 11:59–12:00"]);
  });

  it("休憩との境目も動かせる", () => {
    renderTimeline([task("09:00", "12:00"), rest("12:00", "13:00")]);

    fireEvent.keyDown(knob("1 と 2 の境目"), { key: "PageUp" });
    fireEvent.keyDown(knob("1 と 2 の境目"), { key: "PageUp" });
    fireEvent.keyDown(knob("1 と 2 の境目"), { key: "PageUp" });

    expect(segments()).toEqual(["1 09:00–12:15", "2 12:15–13:00"]);
  });

  it("保存中はツマミを動かせない", () => {
    renderTimeline([task("09:00", "10:30"), task("10:30", "12:00", "JOB-B")], undefined, true);

    fireEvent.keyDown(knob("1 と 2 の境目"), { key: "ArrowRight" });
    expect(segments()).toEqual(["1 09:00–10:30", "2 10:30–12:00"]);
    expect(knob("1 と 2 の境目")).toHaveAttribute("aria-disabled", "true");
  });
});

describe("WorkTimeline のツマミ（ドラッグ）", () => {
  beforeAll(() => {
    // jsdom には PointerEvent がないため、MouseEvent に pointerId を足したもので代用する
    if (!("PointerEvent" in window)) {
      class FakePointerEvent extends MouseEvent {
        readonly pointerId: number;
        constructor(type: string, init: PointerEventInit = {}) {
          super(type, init);
          this.pointerId = init.pointerId ?? 1;
        }
      }
      Object.defineProperty(window, "PointerEvent", { value: FakePointerEvent, configurable: true });
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // 区間 1 の左端を 100px、区間 2 の右端を 400px にする（09:00〜12:00 の 180 分が 300px）
  function placeSegments() {
    const [first, second] = screen.getAllByTestId("timeline-segment");
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue({ left: 100, right: 250 } as DOMRect);
    vi.spyOn(second, "getBoundingClientRect").mockReturnValue({ left: 250, right: 400 } as DOMRect);
  }

  it("ドラッグで 5 分刻みに動かす", () => {
    renderTimeline([task("09:00", "10:30"), task("10:30", "12:00", "JOB-B")]);
    placeSegments();
    const slider = knob("1 と 2 の境目");

    fireEvent.pointerDown(slider, { pointerId: 7, button: 0, clientX: 250 });
    fireEvent.pointerMove(slider, { pointerId: 7, clientX: 276 });
    expect(segments()).toEqual(["1 09:00–10:45", "2 10:45–12:00"]);
    expect(slider).toHaveFocus();

    fireEvent.pointerUp(slider, { pointerId: 7, clientX: 276 });
    fireEvent.pointerMove(slider, { pointerId: 7, clientX: 350 });
    expect(segments()).toEqual(["1 09:00–10:45", "2 10:45–12:00"]);
  });

  it("可動範囲の外へドラッグしても区間を 0 分にしない", () => {
    renderTimeline([task("09:00", "10:30"), task("10:30", "12:00", "JOB-B")]);
    placeSegments();
    const slider = knob("1 と 2 の境目");

    fireEvent.pointerDown(slider, { pointerId: 1, button: 0, clientX: 250 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 0 });

    expect(segments()).toEqual(["1 09:00–09:01", "2 09:01–12:00"]);
  });

  it("主ボタン以外では動かさない", () => {
    renderTimeline([task("09:00", "10:30"), task("10:30", "12:00", "JOB-B")]);
    placeSegments();
    const slider = knob("1 と 2 の境目");

    fireEvent.pointerDown(slider, { pointerId: 1, button: 2, clientX: 250 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 300 });

    expect(segments()).toEqual(["1 09:00–10:30", "2 10:30–12:00"]);
  });
});

describe("WorkTimeline の保存とキャンセル", () => {
  it("変更がないあいだは保存もキャンセルも押せない", () => {
    renderTimeline([task("09:00", "10:30"), task("10:30", "12:00", "JOB-B")]);

    expect(button("保存")).toBeDisabled();
    expect(button("キャンセル")).toBeDisabled();
    expect(timeline()).not.toHaveTextContent("未保存の調整があります");
  });

  it("キャンセルで業務明細の時刻に戻す", () => {
    const { onSave } = renderTimeline([task("09:00", "10:30"), task("10:30", "12:00", "JOB-B")]);

    fireEvent.keyDown(knob("1 と 2 の境目"), { key: "End" });
    expect(timeline()).toHaveTextContent("未保存の調整があります");
    expect(button("保存")).toBeEnabled();

    fireEvent.click(button("キャンセル"));

    expect(segments()).toEqual(["1 09:00–10:30", "2 10:30–12:00"]);
    expect(button("保存")).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("保存では時刻が変わった行だけを ISO 8601 で渡す", async () => {
    const rows = [task("09:00", "10:00"), rest("10:00", "11:00"), task("11:00", null, "JOB-B")];
    const { onSave } = renderTimeline(rows);

    for (let i = 0; i < 6; i++) fireEvent.keyDown(knob("2 と 3 の境目"), { key: "PageUp" });
    fireEvent.click(button("保存"));

    expect(onSave).toHaveBeenCalledWith([
      { kind: "break", id: rows[1].entry.id, start_at: iso("10:00"), end_at: iso("11:30") },
      { kind: "task", id: rows[2].entry.id, start_at: iso("11:30"), end_at: null },
    ]);
  });

  it("同じ中身の再取得では調整を残し、中身が変われば捨てる", () => {
    const rows = [task("09:00", "10:30"), task("10:30", "12:00", "JOB-B")];
    const { rerender } = renderTimeline(rows);
    fireEvent.keyDown(knob("1 と 2 の境目"), { key: "ArrowRight" });

    // タブ復帰の再取得：別のオブジェクトだが中身は同じ
    rerender(rows.map((row) => ({ ...row, entry: { ...row.entry } }) as TimelineRow));
    expect(segments()).toEqual(["1 09:00–10:31", "2 10:31–12:00"]);
    expect(button("保存")).toBeEnabled();

    // 行の編集などで中身が変わった
    rerender([rows[0], { ...rows[1], entry: { ...rows[1].entry, end_at: iso("12:30") } } as TimelineRow]);
    expect(segments()).toEqual(["1 09:00–10:30", "2 10:30–12:30"]);
    expect(button("保存")).toBeDisabled();
  });
});
