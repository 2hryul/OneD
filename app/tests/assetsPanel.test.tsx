import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AssetsPanel } from '../src/assetsPanel';
import { sampleDocument } from '../src/model';

describe('missing assets', () => {
  it('shows the affected page and layer so an image can be reconnected', () => {
    const doc = sampleDocument();
    doc.pages[0]!.objects['rect-1']!.fills = [{ type: 'image', assetId: 'missing', fit: 'fill' }];
    const markup = renderToStaticMarkup(<AssetsPanel doc={doc} missingAssets={new Set(['missing'])} onChangeMode={() => {}} onSelectMissing={() => {}} onInsert={() => {}} onAddToken={() => {}} onChangeToken={() => {}} onDeleteToken={() => {}} />);
    expect(markup).toContain('누락된 이미지 (1개 요소)');
    expect(markup).toContain('Page 1 / Hero panel');
  });
});
