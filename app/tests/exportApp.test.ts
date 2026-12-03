import { describe, expect, it } from 'vitest';
import { transformSync } from 'esbuild';
import { solid, type DesignDocument, type NodeInput } from '../src/model';
import { addShape, applyChanges } from '../src/changes';
import { exportApp } from '../src/exportApp';

const PAGE = 'page-1';
const add = (doc: DesignDocument, shape: NodeInput): DesignDocument => applyChanges(doc, addShape(doc, PAGE, shape).redo);
const click = (action: NonNullable<NodeInput['interactions']>[number]['action']): NonNullable<NodeInput['interactions']> => [{ trigger: 'click', action }];

/** 홈(상세로 이동, 시트 오버레이) → 상세(뒤로), 시트(닫기). */
function flowDoc(): DesignDocument {
  let doc: DesignDocument = { version: 5, name: 'Flow', components: {}, tokens: {}, pages: [{ id: PAGE, name: 'Page 1', children: [], objects: {} }] };
  doc = add(doc, { id: 'home', type: 'frame', name: 'Home', parentId: null, x: 0, y: 0, width: 400, height: 300, fills: solid('#ffffff') });
  doc = add(doc, { id: 'detail', type: 'frame', name: 'Detail', parentId: null, x: 600, y: 0, width: 400, height: 300, fills: solid('#ffffff') });
  doc = add(doc, { id: 'sheet', type: 'frame', name: 'Sheet', parentId: null, x: 1200, y: 0, width: 300, height: 200, fills: solid('#eeeeee') });
  doc = add(doc, { id: 'go', type: 'text', name: 'Open detail', parentId: 'home', x: 20, y: 20, width: 120, height: 24, fills: solid('#111111'), text: 'Open detail', fontSize: 16, interactions: click({ type: 'navigate', destination: 'detail' }) });
  doc = add(doc, { id: 'more', type: 'text', name: 'More', parentId: 'home', x: 20, y: 60, width: 120, height: 24, fills: solid('#111111'), text: 'More', fontSize: 16, interactions: click({ type: 'open-overlay', destination: 'sheet', position: 'center', closeOnOutside: true, background: false }) });
  doc = add(doc, { id: 'back', type: 'text', name: 'Back', parentId: 'detail', x: 620, y: 20, width: 60, height: 24, fills: solid('#111111'), text: 'Back', fontSize: 16, interactions: click({ type: 'back' }) });
  doc = add(doc, { id: 'close', type: 'text', name: 'Close', parentId: 'sheet', x: 1220, y: 20, width: 60, height: 24, fills: solid('#111111'), text: 'Close', fontSize: 16, interactions: click({ type: 'close-overlay' }) });
  return doc;
}

describe('app export', () => {
  it('bundles every top-level screen with an App that follows navigate, overlay and back links', () => {
    const app = exportApp(flowDoc(), PAGE);
    expect(app.screens.map((screen) => [screen.frame, screen.dir, screen.props])).toEqual([
      ['Home', 'Home', { navigate: true, overlay: true, back: false }],
      ['Detail', 'Detail', { navigate: false, overlay: false, back: true }],
      ['Sheet', 'Sheet', { navigate: false, overlay: true, back: false }]
    ]);
    expect(app.start).toBe('Home');
    // 편집기에서 고른 화면이 있으면 그 화면에서 시작한다.
    expect(exportApp(flowDoc(), PAGE, {}, 'detail').start).toBe('Detail');
    const code = app.files.find((file) => file.path === 'App.tsx')!.data;
    expect(code).toContain("import { Home } from './screens/Home/Home';");
    expect(code).toContain('case "Home": return <Home onNavigate={navigate} open={overlay !== null} onOpenChange={openChange} />;');
    expect(code).toContain('case "Detail": return <Detail onBack={back} />;');
    expect(code).toContain('case "Sheet": return <Sheet open={true} onOpenChange={openChange} />;');
    expect(app.files.map((file) => file.path)).toEqual(expect.arrayContaining(['screens/Home/Home.tsx', 'screens/Detail/Detail.tsx', 'screens/Sheet/Sheet.tsx', 'main.tsx', 'index.html', 'app.css']));
    for (const file of app.files.filter((item) => item.path.endsWith('.tsx'))) expect(() => transformSync(file.data, { loader: 'tsx', jsx: 'automatic' }), file.path).not.toThrow();
  });

  it('reports duplicate frame names because links call screens by name', () => {
    let doc = flowDoc();
    doc = add(doc, { id: 'home2', type: 'frame', name: 'Home', parentId: null, x: 0, y: 600, width: 400, height: 300, fills: solid('#ffffff') });
    const app = exportApp(doc, PAGE);
    expect(app.duplicates).toEqual(['Home']);
    expect(app.screens.map((screen) => screen.dir)).toEqual(['Home', 'Detail', 'Sheet', 'Home2']);
  });
});
