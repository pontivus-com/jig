export interface PullPoint {
  readonly x: number;
  readonly y: number;
}

const PULL_DISTANCE_PX = 72;
const MAX_PREVIEW_DISTANCE_PX = 96;

export function pullPreviewDistance(
  start: PullPoint,
  current: PullPoint,
): number {
  const vertical = current.y - start.y;
  const horizontal = Math.abs(current.x - start.x);
  if (vertical <= 0 || vertical <= horizontal * 1.5) return 0;
  return Math.min(MAX_PREVIEW_DISTANCE_PX, vertical * 0.7);
}

export function isAtScrollStart(element: HTMLElement): boolean {
  let ancestor: HTMLElement | null = element;
  while (ancestor !== null) {
    const overflow = window.getComputedStyle(ancestor).overflowY;
    if (
      (overflow === "auto" || overflow === "scroll") &&
      ancestor.scrollHeight > ancestor.clientHeight + 1
    ) {
      return ancestor.scrollTop <= 1;
    }
    ancestor = ancestor.parentElement;
  }
  return document.scrollingElement?.scrollTop === 0;
}

export function reachesPullToSyncThreshold(
  start: PullPoint,
  current: PullPoint,
): boolean {
  const vertical = current.y - start.y;
  const horizontal = Math.abs(current.x - start.x);
  return vertical >= PULL_DISTANCE_PX && vertical > horizontal * 1.5;
}
