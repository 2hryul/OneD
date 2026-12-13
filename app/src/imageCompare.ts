export interface ImageComparison { changed: number; total: number; maxDifference: number; diff: Uint8ClampedArray }

/** 같은 크기의 RGBA 화면을 비교한다. 한 채널이라도 허용 오차를 넘은 픽셀은 빨간색으로 표시한다. */
export function compareRgba(reference: Uint8ClampedArray, actual: Uint8ClampedArray, tolerance: number): ImageComparison {
  if (reference.length !== actual.length || reference.length % 4 !== 0 || !Number.isFinite(tolerance) || tolerance < 0 || tolerance > 255) throw new Error('이미지 크기 또는 허용 오차가 올바르지 않습니다.');
  const diff = new Uint8ClampedArray(reference.length);
  let changed = 0;
  let maxDifference = 0;
  for (let i = 0; i < reference.length; i += 4) {
    const delta = Math.max(Math.abs(reference[i]! - actual[i]!), Math.abs(reference[i + 1]! - actual[i + 1]!), Math.abs(reference[i + 2]! - actual[i + 2]!), Math.abs(reference[i + 3]! - actual[i + 3]!));
    maxDifference = Math.max(maxDifference, delta);
    if (delta > tolerance) { changed++; diff[i] = 255; diff[i + 1] = 40; diff[i + 2] = 40; }
    else { const gray = Math.round((reference[i]! + reference[i + 1]! + reference[i + 2]!) / 3); diff[i] = gray; diff[i + 1] = gray; diff[i + 2] = gray; }
    diff[i + 3] = 255;
  }
  return { changed, total: reference.length / 4, maxDifference, diff };
}
