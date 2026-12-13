import { describe, expect, it } from 'vitest';
import { applyChanges, moveShapes } from '../src/changes';
import { makeLargeDocument, NODES_PER_CARD } from '../src/largeDoc';
import { parseDocument } from '../src/model';
import { snapTargets } from '../src/selection';

describe('large document baseline', () => {
  it.skipIf(!process.env.MEASURE_LARGE_DOC)('measures load, selection targets, move and serialization', () => {
    const measure = <T>(fn: () => T): [T, number] => { const start = performance.now(); const value = fn(); return [value, performance.now() - start]; };
    const source = makeLargeDocument(1700);
    const raw = JSON.stringify(source);
    const [doc, load] = measure(() => parseDocument(raw));
    const [targets, select] = measure(() => snapTargets(doc.pages[0]!, new Set(['c0-frame'])));
    const [moved, move] = measure(() => applyChanges(doc, moveShapes(doc, 'page-1', 'c0-frame', 10, 10).redo));
    const [, save] = measure(() => JSON.stringify(moved));
    console.info(`[large-doc] nodes=${1700 * NODES_PER_CARD} bytes=${raw.length} load=${load.toFixed(1)}ms targets=${select.toFixed(1)}ms move=${move.toFixed(1)}ms serialize=${save.toFixed(1)}ms`);
    expect(targets.length).toBeGreaterThan(0);
    expect(moved.pages[0]!.objects['c0-frame']!.x).toBe(10);
  }, 120_000);
});
