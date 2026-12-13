import { describe, expect, it } from 'vitest';
import { compareRgba } from '../src/imageCompare';

describe('image comparison', () => {
  it('counts pixels beyond tolerance and creates a visible diff', () => {
    const reference = new Uint8ClampedArray([10, 20, 30, 255, 50, 60, 70, 255]);
    const actual = new Uint8ClampedArray([11, 20, 30, 255, 80, 60, 70, 255]);
    const result = compareRgba(reference, actual, 2);
    expect(result).toMatchObject({ changed: 1, total: 2, maxDifference: 30 });
    expect([...result.diff.slice(4)]).toEqual([255, 40, 40, 255]);
    expect(() => compareRgba(reference, new Uint8ClampedArray(4), 0)).toThrow();
  });
});
