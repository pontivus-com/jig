import { describe, expect, it } from "vitest";
import {
  pullPreviewDistance,
  reachesPullToSyncThreshold,
} from "../../ui/src/presentation/narrow/pull-to-sync";

describe("Android narrow Planner pull-to-sync threshold", () => {
  const start = { x: 100, y: 100 };

  it("accepts a deliberate downward pull past the first day", () => {
    expect(reachesPullToSyncThreshold(start, { x: 100, y: 172 }))
      .toBe(true);
  });

  it("leaves normal scrolling and horizontal movement alone", () => {
    expect(reachesPullToSyncThreshold(start, { x: 100, y: 171 }))
      .toBe(false);
    expect(reachesPullToSyncThreshold(start, { x: 100, y: 20 }))
      .toBe(false);
    expect(reachesPullToSyncThreshold(start, { x: 180, y: 172 }))
      .toBe(false);
  });

  it("stretches with resistance and caps the visual preview", () => {
    expect(pullPreviewDistance(start, { x: 100, y: 150 })).toBe(35);
    expect(pullPreviewDistance(start, { x: 100, y: 300 })).toBe(96);
    expect(pullPreviewDistance(start, { x: 180, y: 172 })).toBe(0);
    expect(pullPreviewDistance(start, { x: 100, y: 20 })).toBe(0);
  });
});
