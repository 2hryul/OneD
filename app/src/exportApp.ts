import { exportTsx, type ExportFile, type ExportOptions } from './export.ts';
import { screensOf } from './prototype.ts';
import type { DesignDocument } from './model.ts';

/** 앱으로 묶은 화면 하나. props는 그 화면 코드가 연 연결 처리 prop이다(없는 prop을 넘기면 DOM 속성으로 새어 나간다). */
export interface AppScreen { id: string; frame: string; component: string; dir: string; props: { navigate: boolean; overlay: boolean; back: boolean }; assets: string[]; assetFiles: Record<string, string> }
export interface AppExport { name: string; files: ExportFile[]; screens: AppScreen[]; start: string; duplicates: string[] }

const APP_CSS = `/* Canvas Studio 앱 내보내기: 화면 위에 띄우는 오버레이 */
.app-overlay { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; padding: 24px; background: rgb(15 23 42 / 0.5); z-index: 1000; }
.app-overlay__dialog { max-width: 100%; max-height: 100%; overflow: auto; }
`;

/**
 * 페이지의 최상위 화면들을 화면별 React 코드와 그 화면들을 잇는 App.tsx로 낸다.
 * 연결은 화면 코드가 프레임 이름으로 부르는 onNavigate·onOpenChange·onBack을 App이 받아 화면을 바꾼다.
 * 시작 화면은 startId(편집기에서 고른 화면)이고, 없으면 읽는 순서(위→아래, 왼쪽→오른쪽)의 첫 화면이다.
 */
export function exportApp(doc: DesignDocument, pageId: string, options: ExportOptions = {}, startId?: string): AppExport {
  const page = doc.pages.find((item) => item.id === pageId);
  if (!page) throw new Error(`[exportApp] 페이지를 찾지 못함 - ${pageId}`);
  const frames = screensOf(page);
  if (!frames.length) throw new Error('[exportApp] 앱으로 낼 화면(최상위 프레임)이 없습니다.');
  const taken = new Set<string>();
  const files: ExportFile[] = [];
  const screens: AppScreen[] = frames.map((frame) => {
    const result = exportTsx(doc, pageId, frame.id, options);
    let dir = result.name;
    for (let index = 2; taken.has(dir); index++) dir = `${result.name}${index}`;
    taken.add(dir);
    for (const file of result.files) files.push({ path: `screens/${dir}/${file.path}`, data: file.data });
    const code = result.files.find((file) => file.path === `${result.name}.tsx`)?.data ?? result.code;
    const props = { navigate: code.includes('onNavigate?: '), overlay: code.includes('onOpenChange?: '), back: code.includes('onBack?: ') };
    return { id: frame.id, frame: frame.name, component: result.name, dir, props, assets: result.assets, assetFiles: result.assetFiles };
  });
  const names = screens.map((screen) => screen.frame);
  const duplicates = [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];
  const start = (screens.find((screen) => screen.id === startId) ?? screens[0]!).frame;
  files.push({ path: 'App.tsx', data: appCode(screens, start) }, { path: 'app.css', data: APP_CSS }, { path: 'main.tsx', data: MAIN }, { path: 'index.html', data: INDEX(doc.name) });
  return { name: `${screens[0]!.component}App`, files, screens, start, duplicates };
}

const MAIN = `// Canvas Studio가 만든 파일입니다.
import { createRoot } from 'react-dom/client';
import { App } from './App';

createRoot(document.getElementById('root')!).render(<App />);
`;

const INDEX = (title: string): string => `<!doctype html>
<html lang="ko">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title.replace(/[<&"]/g, '')}</title></head>
<body style="margin:0"><div id="root"></div><script type="module" src="./main.tsx"></script></body>
</html>
`;

function appCode(screens: AppScreen[], start: string): string {
  const element = (screen: AppScreen, overlay: boolean): string => {
    const attrs = [
      ...(screen.props.navigate ? ['onNavigate={navigate}'] : []),
      ...(screen.props.overlay ? [`open={${overlay ? 'true' : 'overlay !== null'}}`, 'onOpenChange={openChange}'] : []),
      ...(screen.props.back ? ['onBack={back}'] : [])
    ];
    return `<${screen.component}${attrs.length ? ` ${attrs.join(' ')}` : ''} />`;
  };
  // 같은 이름의 프레임이 여럿이면 연결은 처음 것으로 간다(연결은 프레임 이름으로 부른다).
  const unique = screens.filter((screen, index) => screens.findIndex((item) => item.frame === screen.frame) === index);
  const cases = (overlay: boolean): string[] => unique.map((screen) => `    case ${JSON.stringify(screen.frame)}: return ${element(screen, overlay)};`);
  return [
    '// Canvas Studio가 만든 파일입니다. 화면 이동·오버레이·뒤로 연결을 받아 화면을 바꿉니다.',
    "import { useEffect, useState, type ReactElement } from 'react';",
    ...screens.map((screen) => `import { ${screen.component} } from './screens/${screen.dir}/${screen.component}';`),
    "import './app.css';",
    '',
    `const SCREENS = ${JSON.stringify(unique.map((screen) => screen.frame))};`,
    '',
    'export function App() {',
    `  const [history, setHistory] = useState<string[]>([${JSON.stringify(start)}]);`,
    '  const [overlay, setOverlay] = useState<string | null>(null);',
    '  const current = history[history.length - 1]!;',
    '  const navigate = (screen: string): void => {',
    '    if (!SCREENS.includes(screen)) return;',
    '    setOverlay(null);',
    '    setHistory((previous) => [...previous, screen]);',
    '    window.scrollTo(0, 0);',
    '  };',
    '  const back = (): void => { setOverlay(null); setHistory((previous) => (previous.length > 1 ? previous.slice(0, -1) : previous)); };',
    '  const openChange = (open: boolean, screen: string): void => setOverlay(open && SCREENS.includes(screen) ? screen : null);',
    '  useEffect(() => {',
    "    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') setOverlay(null); };",
    "    window.addEventListener('keydown', onKey);",
    "    return () => window.removeEventListener('keydown', onKey);",
    '  }, []);',
    '  // 화면마다 그 화면이 연 prop만 넘긴다.',
    '  const render = (screen: string, asOverlay: boolean): ReactElement | null => {',
    '    if (asOverlay) {',
    '      switch (screen) {',
    ...cases(true).map((line) => `  ${line}`),
    '        default: return null;',
    '      }',
    '    }',
    '    switch (screen) {',
    ...cases(false),
    '      default: return null;',
    '    }',
    '  };',
    '  return (',
    '    <>',
    '      {render(current, false)}',
    '      {overlay ? (',
    '        <div className="app-overlay" onClick={(event) => { if (event.target === event.currentTarget) setOverlay(null); }}>',
    '          <div className="app-overlay__dialog" role="dialog" aria-modal="true" aria-label={overlay}>{render(overlay, true)}</div>',
    '        </div>',
    '      ) : null}',
    '    </>',
    '  );',
    '}',
    ''
  ].join('\n');
}
