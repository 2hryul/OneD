import type { Handle, Rect } from './geometry';

/** 화면에 그릴 정렬선. axis가 'x'면 x=at 세로선을 from~to(y 범위)로 그린다. */
export interface Guide { axis: 'x' | 'y'; at: number; from: number; to: number }

export interface SnapResult { dx: number; dy: number; guides: Guide[] }

interface AxisSnap { offset: number; at: number | null; target: Rect | null }

/**
 * 옮기는 영역의 가장자리·중심을 다른 도형의 가장자리·중심에 맞춘다. 가로·세로를 따로 맞춘다.
 *
 * Args:
 *   moving: 이동 전 영역
 *   others: 맞출 대상 영역
 *   dx, dy: 포인터가 움직인 양(페이지 좌표)
 *   threshold: 이 거리 안이면 맞춘다(페이지 좌표). 확대율에 따라 화면 4px이 되도록 호출하는 쪽이 정한다.
 */
export function snapMove(moving: Rect, others: readonly Rect[], dx: number, dy: number, threshold: number): SnapResult {
  const x = snapAxis(moving.x + dx, moving.width, others, 'x', threshold);
  const y = snapAxis(moving.y + dy, moving.height, others, 'y', threshold);
  const placed: Rect = { ...moving, x: moving.x + dx + x.offset, y: moving.y + dy + y.offset };
  const guides: Guide[] = [];
  if (x.at !== null && x.target) guides.push({ axis: 'x', at: x.at, from: Math.min(placed.y, x.target.y), to: Math.max(placed.y + placed.height, x.target.y + x.target.height) });
  if (y.at !== null && y.target) guides.push({ axis: 'y', at: y.at, from: Math.min(placed.x, y.target.x), to: Math.max(placed.x + placed.width, y.target.x + y.target.width) });
  return { dx: dx + x.offset, dy: dy + y.offset, guides };
}

/** 크기를 바꾸는 변만 다른 도형의 가장자리·중심에 맞춘다. 반대쪽 변은 유지한다. */
export function snapResize(box: Rect, handle: Handle, others: readonly Rect[], threshold: number): { box: Rect; guides: Guide[] } {
  const horizontal = handle.includes('e') ? 'e' : handle.includes('w') ? 'w' : null;
  const vertical = handle.includes('s') ? 's' : handle.includes('n') ? 'n' : null;
  const find = (position: number, axis: 'x' | 'y'): AxisSnap => {
    let best: AxisSnap = { offset: 0, at: null, target: null };
    let distance = threshold;
    for (const target of others) {
      const start = axis === 'x' ? target.x : target.y;
      const size = axis === 'x' ? target.width : target.height;
      for (const line of [start, start + size / 2, start + size]) {
        const next = Math.abs(line - position);
        if (next <= distance) { distance = next; best = { offset: line - position, at: line, target }; }
      }
    }
    return best;
  };
  const x = horizontal ? find(horizontal === 'e' ? box.x + box.width : box.x, 'x') : null;
  const y = vertical ? find(vertical === 's' ? box.y + box.height : box.y, 'y') : null;
  const next = { ...box };
  if (x && next.width + (horizontal === 'e' ? x.offset : -x.offset) >= 1) {
    if (horizontal === 'w') next.x += x.offset;
    next.width += horizontal === 'e' ? x.offset : -x.offset;
  } else if (x) x.at = null;
  if (y && next.height + (vertical === 's' ? y.offset : -y.offset) >= 1) {
    if (vertical === 'n') next.y += y.offset;
    next.height += vertical === 's' ? y.offset : -y.offset;
  } else if (y) y.at = null;
  const guides: Guide[] = [];
  if (x?.at !== null && x?.at !== undefined && x.target) guides.push({ axis: 'x', at: x.at, from: Math.min(next.y, x.target.y), to: Math.max(next.y + next.height, x.target.y + x.target.height) });
  if (y?.at !== null && y?.at !== undefined && y.target) guides.push({ axis: 'y', at: y.at, from: Math.min(next.x, y.target.x), to: Math.max(next.x + next.width, y.target.x + y.target.width) });
  return { box: next, guides };
}

function snapAxis(start: number, size: number, others: readonly Rect[], axis: 'x' | 'y', threshold: number): AxisSnap {
  const mine = [start, start + size / 2, start + size];
  let best: AxisSnap = { offset: 0, at: null, target: null };
  let bestDistance = threshold;
  for (const other of others) {
    const begin = axis === 'x' ? other.x : other.y;
    const length = axis === 'x' ? other.width : other.height;
    for (const line of [begin, begin + length / 2, begin + length]) {
      for (const edge of mine) {
        const distance = Math.abs(line - edge);
        if (distance <= bestDistance) { bestDistance = distance; best = { offset: line - edge, at: line, target: other }; }
      }
    }
  }
  return best;
}
