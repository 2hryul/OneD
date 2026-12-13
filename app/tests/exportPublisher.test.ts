import { describe, expect, it } from 'vitest';
import { build, transformSync } from 'esbuild';
import ts from 'typescript';
import { resolve } from 'node:path';
import { sampleDocument, solid, type DesignDocument, type FlexLayout, type NodeInput } from '../src/model';
import { addShape, applyChanges, setToken, updateShape, type Transaction } from '../src/changes';
import { combineAsVariants, createComponent, createInstance } from '../src/components';
import { exportTsx, inspectCss, inspectSpacing } from '../src/export';
import { toRem } from '../src/exportCss';
import { crc32, createZip } from '../src/zip';

const PAGE = 'page-1';
const apply = (doc: DesignDocument, tx: Transaction): DesignDocument => applyChanges(doc, tx.redo);
const add = (doc: DesignDocument, shape: NodeInput): DesignDocument => apply(doc, addShape(doc, PAGE, shape));
const compiles = (code: string): void => { transformSync(code, { loader: 'tsx', jsx: 'automatic' }); };

/** 파일로 내보낸 모듈들의 import 관계까지 독립 프로젝트처럼 strict 타입 검사한다. */
function typecheckGenerated(files: Array<{ path: string; data: string }>): string[] {
  const root = resolve(process.cwd(), 'generated-check');
  const virtual = new Map(files.map((file) => [resolve(root, file.path), file.data]));
  const options: ts.CompilerOptions = { strict: true, noEmit: true, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, skipLibCheck: true };
  const host = ts.createCompilerHost(options);
  const originalRead = host.readFile.bind(host);
  const originalExists = host.fileExists.bind(host);
  const originalDirectoryExists = host.directoryExists?.bind(host);
  host.readFile = (path) => virtual.get(resolve(path)) ?? originalRead(path);
  host.fileExists = (path) => virtual.has(resolve(path)) || originalExists(path);
  host.directoryExists = (path) => [...virtual.keys()].some((file) => file.startsWith(resolve(path) + '\\') || file.startsWith(resolve(path) + '/')) || Boolean(originalDirectoryExists?.(path));
  const program = ts.createProgram([...virtual.keys()].filter((path) => path.endsWith('.tsx') || path.endsWith('.ts')), options, host);
  return ts.getPreEmitDiagnostics(program).map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
}
// 선언이 같은 규칙은 선택자 목록으로 합쳐지므로, 목록 안 어디에 있어도 찾는다.
const rule = (css: string, className: string): string => new RegExp(`(?:^|,\\n)\\.${className}(?:,\\n[^{]*)? \\{([^}]*)\\}`, 'm').exec(css)?.[1] ?? '';

/** 로그인 폼: 제목, 아이디 입력창(라벨 텍스트 + 입력 상자), 비밀번호 입력창, 로그인 버튼. */
function loginForm(): DesignDocument {
  let doc: DesignDocument = { version: 5, name: 'Login', components: {}, tokens: {}, pages: [{ id: PAGE, name: 'Page 1', children: [], objects: {} }] };
  doc = add(doc, { id: 'form', type: 'frame', name: 'Login form', parentId: null, x: 0, y: 0, width: 400, height: 320, fills: solid('#ffffff') });
  doc = add(doc, { id: 'title', type: 'text', name: 'Title', parentId: 'form', x: 20, y: 20, width: 200, height: 40, fills: solid('#111827'), text: 'Login', fontSize: 32, fontWeight: 700 });
  doc = add(doc, { id: 'id-label', type: 'text', name: 'Label', parentId: 'form', x: 20, y: 70, width: 200, height: 20, fills: solid('#374151'), text: 'Login ID', fontSize: 14 });
  doc = add(doc, { id: 'id-input', type: 'frame', name: 'Input', parentId: 'form', x: 20, y: 95, width: 360, height: 48, fills: solid('#f4f5f8') });
  doc = add(doc, { id: 'id-hint', type: 'text', name: 'Placeholder', parentId: 'id-input', x: 36, y: 108, width: 300, height: 22, fills: solid('#808892'), text: 'Enter email', fontSize: 16 });
  doc = add(doc, { id: 'pw-input', type: 'frame', name: 'Password Input', parentId: 'form', x: 20, y: 160, width: 360, height: 48, fills: solid('#f4f5f8') });
  doc = add(doc, { id: 'pw-hint', type: 'text', name: 'Placeholder', parentId: 'pw-input', x: 36, y: 173, width: 300, height: 22, fills: solid('#808892'), text: 'Enter password', fontSize: 16 });
  doc = add(doc, { id: 'submit', type: 'frame', name: 'Button/Primary', parentId: 'form', x: 20, y: 240, width: 360, height: 54, fills: solid('#1e6fff'), radius: 2 });
  doc = add(doc, { id: 'submit-text', type: 'text', name: 'Button label', parentId: 'submit', x: 160, y: 255, width: 80, height: 24, fills: solid('#ffffff'), text: 'Login', fontSize: 16 });
  return doc;
}

describe('CSS file output', () => {
  it('typechecks the complete generated file set with strict React types', () => {
    let doc = loginForm();
    doc = apply(doc, createComponent(doc, PAGE, 'submit', 'cta'));
    doc = apply(doc, createInstance(doc, PAGE, 'cta', { parentId: 'form', x: 20, y: 300 }, () => 'button-copy').tx);
    expect(typecheckGenerated(exportTsx(doc, PAGE, 'form').files)).toEqual([]);
  });

  it('bundles a generated screen and its component files', async () => {
    let doc = loginForm();
    doc = apply(doc, createComponent(doc, PAGE, 'submit', 'cta'));
    doc = apply(doc, createInstance(doc, PAGE, 'cta', { parentId: 'form', x: 20, y: 300 }, () => 'button-copy').tx);
    const result = exportTsx(doc, PAGE, 'form');
    const files = new Map(result.files.map((file) => [resolve('/generated', file.path), file.data]));
    const output = await build({
      entryPoints: ['generated-entry'], bundle: true, write: false, outdir: resolve(process.cwd(), 'generated-output'), platform: 'browser', jsx: 'automatic', external: ['react', 'react/*'],
      plugins: [{ name: 'generated-files', setup(builder) {
        builder.onResolve({ filter: /^generated-entry$/ }, () => ({ path: resolve('/generated', `${result.name}.tsx`), namespace: 'generated' }));
        builder.onResolve({ filter: /^\./, namespace: 'generated' }, (args) => {
          const base = resolve(args.resolveDir, args.path);
          const path = [base, `${base}.tsx`, `${base}.ts`].find((candidate) => files.has(candidate));
          return path ? { path, namespace: 'generated' } : { errors: [{ text: `Missing generated file: ${args.path}` }] };
        });
        builder.onLoad({ filter: /.*/, namespace: 'generated' }, (args) => {
          const contents = files.get(args.path);
          return contents === undefined ? { errors: [{ text: `Missing generated file: ${args.path}` }] } : { contents, loader: args.path.endsWith('.css') ? 'css' : args.path.endsWith('.tsx') ? 'tsx' : 'ts', resolveDir: resolve(args.path, '..') };
        });
      } }]
    });
    expect(output.outputFiles.some((file) => file.path.endsWith('.js'))).toBe(true);
    expect(output.outputFiles.some((file) => file.path.endsWith('.css'))).toBe(true);
  });
  it('moves every style into BEM classes in a CSS file the TSX imports', () => {
    const { code, css, cssFile } = exportTsx(sampleDocument(), PAGE, 'frame-1');
    expect(cssFile).toBe('LandingPage.css');
    expect(code).toContain("import './LandingPage.css';");
    expect(code).not.toMatch(/style=\{\{/);
    // 루트는 나머지 HTML 속성(onClick, aria-* 등)을 받고, 밖에서 준 className을 더한다.
    expect(code).toContain('{...rest} className={["landing-page", className].filter(Boolean).join(\' \')} style={style}');
    expect(code).toContain('export interface LandingPageProps extends Omit<HTMLAttributes<HTMLElement>, "children" | "dangerouslySetInnerHTML"');
    expect(code).toContain('className="landing-page__hero-panel"');
    expect(rule(css, 'landing-page__hero-panel')).toContain('left: 44px;');
    compiles(code);
  });

  it('writes a solid fill as background-color and gradients above it as background-image', () => {
    const base = sampleDocument();
    const layered = apply(base, updateShape(base, PAGE, 'rect-1', { fills: [...solid('#ffffff'), { type: 'linear', from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stops: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#ffffff' }] }] }));
    const { css } = exportTsx(layered, PAGE, 'frame-1');
    expect(rule(css, 'landing-page')).toContain('background-color: #ffffff;');
    expect(css).not.toContain('linear-gradient(#ffffff, #ffffff)');
    expect(rule(css, 'landing-page__hero-panel')).toMatch(/background-color: #ffffff;\n {2}background-image: linear-gradient\(\d+deg/);
  });

  it('keeps class names unique when layers share a name', () => {
    let doc = sampleDocument();
    doc = add(doc, { id: 'twin', type: 'rectangle', name: 'Hero panel', parentId: 'frame-1', x: 0, y: 0, width: 10, height: 10, fills: solid('#000000') });
    const { code } = exportTsx(doc, PAGE, 'frame-1');
    expect(code).toContain('className="landing-page__hero-panel"');
    expect(code).toContain('className="landing-page__hero-panel-2"');
  });
});

describe('semantic tags', () => {
  it('picks heading, paragraph, button, label and input elements from layer names', () => {
    const { code, css } = exportTsx(loginForm(), PAGE, 'form');
    expect(code).toContain('<h1 className="login-form__title">');
    expect(code).toContain('<label className="login-form__label">');
    // 화면 입력란은 값 prop과 바뀜 콜백을 받는다(값을 주지 않으면 브라우저가 값을 가진다).
    expect(code).toMatch(/<label className="login-form__input">\s*<input className="login-form__placeholder" type="text" value=\{enterEmailValue\} onChange=\{\(event\) => onEnterEmailChange\?\.\(event\.target\.value\)\} placeholder=\{placeholder \?\? "Enter email"\} \/>\s*<\/label>/);
    expect(code).toContain('  enterEmailValue?: string;\n  onEnterEmailChange?: (value: string) => void;');
    expect(code).toContain('type="password" value={enterPasswordValue} onChange={(event) => onEnterPasswordChange?.(event.target.value)} placeholder={placeholder');
    expect(code).toMatch(/<button className="login-form__button-primary" type="button">\s*<span className="login-form__button-label">/);
    expect(rule(css, 'login-form__title')).toContain('margin: 0;');
    expect(rule(css, 'login-form__button-primary')).toContain('border: 0;');
    expect(rule(css, 'login-form__button-primary')).toContain('background-color: #1e6fff;');
    // 두 입력창의 placeholder 규칙은 선언이 같아 선택자 목록으로 합쳐진다.
    expect(css).toMatch(/\.login-form__placeholder::placeholder,\n\.login-form__placeholder-2::placeholder \{\s*color: #808892;\s*opacity: 1;/);
    compiles(code);
  });

  it('keeps normal weight on headings and uses p for plain text', () => {
    const { code, css } = exportTsx(sampleDocument(), PAGE, 'frame-1');
    expect(code).toContain('<h1 className="landing-page__heading">');
    expect(code).toContain('<p className="landing-page__description">');
    // 글자 없는 버튼은 보조 기술이 읽을 이름이 필요하다.
    expect(code).toContain('<button className="landing-page__button" type="button" aria-label="Button" />');
    expect(code).toContain('<p className="landing-page__button-label">');
    expect(rule(css, 'landing-page__heading')).toContain('font-weight: 400;');
  });

  it('exports a component named Button as a button element', () => {
    const doc = loginForm();
    const withComponent = apply(doc, createComponent(doc, PAGE, 'submit', 'cta'));
    const { code } = exportTsx(withComponent, PAGE, 'submit');
    // 기본 속성(type) 뒤에 rest를 펼쳐, 쓰는 쪽이 type·aria-label·onClick 등을 줄 수 있다.
    expect(code).toMatch(/<button type="button" \{\.\.\.rest\} className=\{\["button-primary", className\]\.filter\(Boolean\)\.join\(' '\)\} style=\{style\}>/);
    compiles(code);
  });

  it('exports an image-only rectangle as img with alt text', () => {
    const doc = add(sampleDocument(), { id: 'photo', type: 'rectangle', name: 'Hero photo', parentId: 'frame-1', x: 0, y: 0, width: 100, height: 80, fills: [{ type: 'image', assetId: 'abc123', fit: 'fill' }] });
    const { code, css } = exportTsx(doc, PAGE, 'frame-1');
    // 그림 파일 이름은 레이어 이름과 그림 id(내용 해시) 앞 6자다.
    expect(code).toContain("import imageSrc1 from './assets/hero-photo-abc123';");
    expect(code).toContain('<img className="landing-page__hero-photo" src={imageSrc1} alt="Hero photo" />');
    expect(rule(css, 'landing-page__hero-photo')).toContain('object-fit: cover;');
    expect(rule(css, 'landing-page__hero-photo')).not.toContain('background');
  });

  it('leaves an empty placeholder instead of importing an image file that does not exist', () => {
    // 예전 형식 .fig처럼 그림 데이터가 없는 파일. 없는 파일을 import하면 받은 코드가 빌드되지 않는다.
    let doc = add(sampleDocument(), { id: 'photo', type: 'rectangle', name: 'Hero photo', parentId: 'frame-1', x: 0, y: 0, width: 100, height: 80, fills: [{ type: 'image', assetId: 'gone', fit: 'fill' }] });
    doc = add(doc, { id: 'banner', type: 'rectangle', name: 'Banner', parentId: 'frame-1', x: 0, y: 100, width: 100, height: 40, fills: [...solid('#ffffff'), { type: 'image', assetId: 'gone2', fit: 'tile' }] });
    doc = add(doc, { id: 'kept', type: 'rectangle', name: 'Logo', parentId: 'frame-1', x: 0, y: 150, width: 40, height: 40, fills: [{ type: 'image', assetId: 'here', fit: 'fill' }] });
    const result = exportTsx(doc, PAGE, 'frame-1', { hasAsset: (id) => id === 'here' });
    expect(result.missingAssets.sort()).toEqual(['gone', 'gone2']);
    expect(result.assets).toEqual(['here']);
    const files = result.files.map((file) => file.data).join('\n');
    expect(files).not.toMatch(/assets\/gone/);
    expect(files).toContain("from './assets/logo-here';");
    expect(result.assetFiles).toEqual({ here: 'logo-here' });
    // img 대신 그림 역할과 이름이 있는 빈 자리 상자, 배경은 편집기처럼 체크무늬다.
    expect(result.code).toContain('<div className="landing-page__hero-photo" role="img" aria-label="Hero photo" />');
    expect(rule(result.css, 'landing-page__hero-photo')).toContain('repeating-conic-gradient');
    compiles(result.code);
    // hasAsset을 주지 않으면 이전처럼 모두 있다고 본다.
    expect(exportTsx(doc, PAGE, 'frame-1').missingAssets).toEqual([]);
  });
});

describe('tokens as CSS variables', () => {
  it('declares every token in :root and uses var() for bound and matching values', () => {
    let doc = sampleDocument();
    doc = apply(doc, setToken(doc, { id: 't-brand', type: 'color', name: 'Brand/Primary', value: '#5369f8' }));
    doc = apply(doc, setToken(doc, { id: 't-radius', type: 'number', name: 'Radius MD', value: 12 }));
    doc = apply(doc, setToken(doc, { id: 't-unused', type: 'color', name: '100', value: '#000000' }));
    doc = apply(doc, updateShape(doc, PAGE, 'rect-2', { tokens: { fill: 't-brand', radius: 't-radius' } }));
    const { css } = exportTsx(doc, PAGE, 'frame-1');
    expect(css).toMatch(/^:root \{\n {2}--brand-primary: #5369f8;\n {2}--radius-md: 12px;\n {2}--token-100: #000000;\n\}/);
    expect(rule(css, 'landing-page__button')).toContain('background-color: var(--brand-primary);');
    expect(rule(css, 'landing-page__button')).toContain('border-radius: var(--radius-md);');
    // 연결되지 않은 숫자는 값이 같아도 바꾸지 않는다.
    expect(rule(css, 'landing-page__hero-panel')).toContain('border-radius: 24px;');
  });
});

/** Form 세트: variant Type으로 입력 종류를 나눈 디자인 시스템 필드(제목 + 입력 상자 + 도움말). */
function fieldSet(variants: ReadonlyArray<readonly [string, string, string, number]> = [['txt', 'Type=txt, State=default', 'txt', 0], ['sel', 'Type=select, State=disabled', 'select', 400], ['area', 'Type=area, State=error', 'area', 800]], setName = 'Form'): DesignDocument {
  let doc: DesignDocument = { version: 5, name: 'Fields', components: {}, tokens: {}, pages: [{ id: PAGE, name: 'Page 1', children: [], objects: {} }] };
  const column: FlexLayout = { type: 'flex', direction: 'column', wrap: false, gap: 8, crossGap: 0, padding: [0, 0, 0, 0], justify: 'start', align: 'stretch' };
  const row: FlexLayout = { ...column, direction: 'row', padding: [12, 16, 12, 16], align: 'center' };
  const field = (id: string, variant: string, box: string, x: number): void => {
    doc = add(doc, { id, type: 'frame', name: variant, parentId: null, x, y: 0, width: 280, height: 90, fills: [], layout: column });
    doc = add(doc, { id: `${id}-tit`, type: 'frame', name: 'tit', parentId: id, x, y: 0, width: 280, height: 18, fills: [], layout: { ...row, padding: [0, 0, 0, 0] } });
    doc = add(doc, { id: `${id}-title`, type: 'text', name: 'Title', parentId: `${id}-tit`, x, y: 0, width: 40, height: 18, fills: solid('#111827'), text: 'Email', fontSize: 13, item: { h: 'auto', v: 'auto' } });
    doc = add(doc, { id: `${id}-box`, type: 'frame', name: box, parentId: id, x, y: 26, width: 280, height: 42, fills: solid('#ffffff'), strokes: [{ color: '#d1d5db', width: 1, align: 'inside' }], layout: row });
    doc = add(doc, { id: `${id}-text`, type: 'text', name: 'text', parentId: `${id}-box`, x: x + 16, y: 38, width: 24, height: 18, fills: solid('#9ca3af'), text: 'Enter', fontSize: 14, item: { h: 'auto', v: 'auto' } });
    doc = add(doc, { id: `${id}-hint`, type: 'text', name: 'Help Text', parentId: id, x, y: 76, width: 60, height: 14, fills: solid('#6b7280'), text: 'Help', fontSize: 12 });
    doc = apply(doc, createComponent(doc, PAGE, id, `c-${id}`));
  };
  for (const [id, variant, box, x] of variants) field(id, variant, box, x);
  return apply(doc, combineAsVariants(doc, PAGE, variants.map(([id]) => id), 'form-set', setName));
}

describe('form fields and controls', () => {
  it('turns a Form variant set into label, input, textarea and select button tied by useId', () => {
    const { code, css } = exportTsx(fieldSet(), PAGE, 'form-set');
    expect(code.startsWith("import { useId, type HTMLAttributes } from 'react';")).toBe(true);
    expect(code.match(/const fieldId = useId\(\);/g)).toHaveLength(3);
    expect(code).toMatch(/<label className="form-type-txt-state-default__tit" htmlFor=\{fieldId\}>\s*<span className="form-type-txt-state-default__title">/);
    // 도움말 글자는 id를 받고, 입력은 aria-describedby로 그 글자를 가리킨다.
    expect(code).toMatch(/<input className="form-type-txt-state-default__input" id=\{fieldId\} type="text" aria-describedby=\{`\$\{fieldId\}-hint`\} placeholder=\{text \?\? "Enter"\} \/>/);
    expect(code).toMatch(/<button className="form-type-select-state-disabled__select" type="button" id=\{fieldId\} aria-haspopup="listbox" disabled aria-describedby=\{`\$\{fieldId\}-hint`\}>/);
    expect(code).toMatch(/<textarea className="form-type-area-state-error__input" id=\{fieldId\} aria-invalid="true" aria-describedby=/);
    expect(code).toContain('<p className="form-type-txt-state-default__help-text" id={`${fieldId}-hint`}>');
    // 입력창은 글자에 맞춘 24px 대신 상자의 남는 폭을 채운다.
    expect(rule(css, 'form-type-txt-state-default__input')).toContain('flex: 1 1 0;');
    expect(rule(css, 'form-type-txt-state-default__input')).toContain('min-width: 0;');
    // 고정 폭 상자는 좁은 화면에서 부모보다 넓어지지 않는다.
    expect(rule(css, 'form-type-txt-state-default__txt')).toMatch(/width: 280px;[\s\S]*max-width: 100%;/);
    compiles(code);
  });

  it('treats TextField and Select sets with only State variants as form fields by their set name', () => {
    const text = exportTsx(fieldSet([['def', 'State=Default', 'Control', 0], ['err', 'State=Error', 'Control', 400]], 'TextField'), PAGE, 'form-set').code;
    expect(text).toMatch(/<label className="[\w-]+" htmlFor=\{fieldId\}>/);
    expect(text).toMatch(/<input aria-invalid=\{\(\(state \?\? "Default"\) === "Error"\) \|\| undefined\}[^>]* id=\{fieldId\} type="text"[^>]* placeholder=\{text \?\? "Enter"\} \/>/);
    compiles(text);
    const select = exportTsx(fieldSet([['def', 'State=Default', 'Control', 0], ['off', 'State=Disabled', 'Control', 400]], 'Select'), PAGE, 'form-set').code;
    expect(select).toMatch(/<button [^>]*type="button" id=\{fieldId\} aria-haspopup="listbox"/);
    compiles(select);
    // 값의 종류만 뜻하는 세트 이름(검색 결과 카드 등)은 입력창으로 바꾸지 않는다.
    const search = exportTsx(fieldSet([['def', 'State=Default', 'Control', 0], ['off', 'State=Disabled', 'Control', 400]], 'Search'), PAGE, 'form-set').code;
    expect(search).not.toContain('<input');
  });

  it('wraps a radio with text in a label holding a visually hidden real input', () => {
    let doc: DesignDocument = { version: 5, name: 'Radios', components: {}, tokens: {}, pages: [{ id: PAGE, name: 'Page 1', children: [], objects: {} }] };
    for (const [id, state, x] of [['on', 'state=on', 0], ['off', 'state=off', 200]] as const) {
      doc = add(doc, { id, type: 'frame', name: state, parentId: null, x, y: 0, width: 80, height: 20, fills: [] });
      doc = add(doc, { id: `${id}-dot`, type: 'frame', name: 'Dot', parentId: id, x, y: 2, width: 16, height: 16, fills: [] });
      doc = add(doc, { id: `${id}-circle`, type: 'ellipse', name: 'Ellipse 1', parentId: `${id}-dot`, x, y: 2, width: 16, height: 16, fills: solid('#2563eb') });
      doc = add(doc, { id: `${id}-text`, type: 'text', name: 'text', parentId: id, x: x + 24, y: 0, width: 50, height: 20, fills: solid('#111827'), text: 'Yes', fontSize: 14 });
      doc = apply(doc, createComponent(doc, PAGE, id, `c-${id}`));
    }
    doc = apply(doc, combineAsVariants(doc, PAGE, ['on', 'off'], 'radio-set', 'Radio'));
    const { code, css } = exportTsx(doc, PAGE, 'radio-set');
    // on·off는 구조가 같아 함수 하나로 합쳐지고, 선택 상태는 variant 조건식이 된다.
    expect(code).toMatch(/<label data-state=\{state \?\? "on"\} \{\.\.\.rest\} className=\{\["radio"[^\n]*>\s*<input defaultChecked=\{\(state \?\? "on"\) === "on"\} className="radio__control" type="radio" \/>/);
    expect(code.match(/^(export )?function /gm)).toHaveLength(1);
    expect(code).toContain('<span className="radio__dot" aria-hidden="true">');
    expect(css).toMatch(/clip: rect\(0 0 0 0\);/);
    compiles(code);
  });

  it('marks icons inside buttons as hidden spans, names text-less buttons and leaves default-named images decorative', () => {
    let doc = sampleDocument();
    doc = add(doc, { id: 'close', type: 'frame', name: 'Close button', parentId: 'frame-1', x: 600, y: 20, width: 40, height: 40, fills: solid('#eeeeee') });
    doc = add(doc, { id: 'icon', type: 'frame', name: '24/close', parentId: 'close', x: 608, y: 28, width: 24, height: 24, fills: [] });
    doc = add(doc, { id: 'x', type: 'vector', name: 'Vector', parentId: 'icon', x: 612, y: 32, width: 16, height: 16, fills: [], vectorPaths: [{ d: 'M0 0L16 16', fill: 'none', stroke: '#000000', strokeWidth: 2 }] });
    doc = add(doc, { id: 'deco', type: 'rectangle', name: 'Rectangle 7', parentId: 'frame-1', x: 0, y: 0, width: 50, height: 50, fills: [{ type: 'image', assetId: 'bg1', fit: 'fill' }] });
    const { code } = exportTsx(doc, PAGE, 'frame-1');
    expect(code).toMatch(/<button className="landing-page__close-button" type="button" aria-label="Close button">\s*<span className="landing-page__close" aria-hidden="true">\s*<svg/);
    expect(code).toContain('alt=""');
    compiles(code);
  });
});

describe('responsive layout', () => {
  it('lets the exported screen shrink and turns constraints into CSS', () => {
    let doc = sampleDocument();
    const box = (id: string, constraints: NonNullable<NodeInput['constraints']>): void => {
      // 흐름 밖(절대 위치) 도형의 제약 변환을 본다. 레이아웃 없는 프레임의 나머지 자식은 흐름 배치(inferFlow)로 나간다.
      doc = add(doc, { id, type: 'rectangle', name: id, parentId: 'frame-1', x: 220, y: 135, width: 100, height: 40, fills: solid('#000000'), constraints, item: { absolute: true } });
    };
    box('pin-right', { h: 'right', v: 'bottom' });
    box('stretch', { h: 'left-right', v: 'top' });
    box('middle', { h: 'center', v: 'center' });
    box('ratio', { h: 'scale', v: 'scale' });
    const { css } = exportTsx(doc, PAGE, 'frame-1');
    expect(rule(css, 'landing-page')).toMatch(/width: 100%;\n {2}max-width: 720px;\n {2}min-height: 520px;/);
    expect(rule(css, 'landing-page__pin-right')).toMatch(/right: 520px;\n {2}bottom: 440px;\n {2}width: 100px;\n {2}height: 40px;/);
    expect(rule(css, 'landing-page__stretch')).toMatch(/left: 100px;\n {2}top: 40px;\n {2}right: 520px;\n {2}height: 40px;/);
    expect(rule(css, 'landing-page__stretch')).not.toContain('width');
    expect(rule(css, 'landing-page__middle')).toContain('left: calc(50% - 260px);');
    expect(rule(css, 'landing-page__middle')).toContain('top: calc(50% - 220px);');
    expect(rule(css, 'landing-page__ratio')).toMatch(/left: 13\.89%;\n {2}top: 7\.69%;\n {2}width: 13\.89%;\n {2}height: 7\.69%;/);
  });

  it('stacks wide row layouts on narrow screens with a media query at the end of the file', () => {
    let doc = sampleDocument();
    const layout = { type: 'flex', direction: 'row', wrap: false, gap: 24, crossGap: 0, padding: [0, 0, 0, 0], justify: 'start', align: 'start' } as FlexLayout;
    doc = add(doc, { id: 'cols', type: 'frame', name: 'Columns', parentId: 'frame-1', x: 120, y: 95, width: 680, height: 100, fills: [], layout });
    doc = add(doc, { id: 'chips', type: 'frame', name: 'Chips', parentId: 'frame-1', x: 120, y: 300, width: 200, height: 40, fills: [], layout });
    const { css } = exportTsx(doc, PAGE, 'frame-1');
    // 디자인 폭에서는 높이 고정, 좁은 화면에서만 높이를 풀고 세로로 쌓는다.
    expect(rule(css, 'landing-page__columns')).toContain('height: 100px;');
    expect(css).toMatch(/@media \(max-width: 767px\) \{\n {2}\.landing-page__columns \{\n {4}height: auto;\n {4}min-height: 100px;\n {4}flex-direction: column;\n {4}align-items: stretch;\n {4}column-gap: 0;\n {4}row-gap: 24px;\n {2}\}/);
    // 좁은 가로 묶음(칩·버튼 줄)은 쌓지 않고 높이만 푼다.
    expect(css).toMatch(/@media \(max-width: 767px\) \{[\s\S]*? {2}\.landing-page__chips \{\n {4}height: auto;\n {4}min-height: 40px;\n {2}\}/);
    // 글자 상자는 처음부터 최소 높이라 줄이 늘면 함께 늘어난다.
    expect(rule(css, 'landing-page__heading')).toContain('min-height: 72px;');
  });
});

describe('typography and CSS reuse', () => {
  it('bundles text styles into font variables, lists fonts and keeps rich text spans', () => {
    let doc = sampleDocument();
    doc = add(doc, { id: 'rich', type: 'text', name: 'Rich', parentId: 'frame-1', x: 130, y: 30, width: 300, height: 24, fills: solid('#111111'), text: 'Hello world', fontSize: 16, fontWeight: 700, fontFamily: 'Roboto', lineHeight: 24, spans: [{ start: 6, end: 11, color: '#ff0000', fontWeight: 400 }] });
    doc = add(doc, { id: 'twin', type: 'text', name: 'Twin', parentId: 'frame-1', x: 130, y: 60, width: 300, height: 24, fills: solid('#111111'), text: 'Again', fontSize: 16, fontWeight: 700, fontFamily: 'Roboto', lineHeight: 24 });
    const { code, css } = exportTsx(doc, PAGE, 'frame-1');
    // 한 파일로 낼 때는 글꼴 불러오기가 맨 앞이다(@import는 다른 규칙보다 앞이어야 한다). 구간 굵기 400도 함께 불러온다.
    expect(css.startsWith("/* 디자인 글꼴: Roboto 400·700 */\n@import url('https://fonts.googleapis.com/css2?family=Roboto:wght@400;700&display=swap');")).toBe(true);
    expect(css).toContain("--font-roboto-16-700: 700 16px/24px 'Roboto', 'DM Sans', Inter, 'Segoe UI', sans-serif;");
    expect(rule(css, 'landing-page__rich')).toContain('font: var(--font-roboto-16-700);');
    expect(rule(css, 'landing-page__twin')).toContain('font: var(--font-roboto-16-700);');
    expect(rule(css, 'landing-page__rich')).not.toContain('font-size');
    // 텍스트 요소는 세로 flex라서 조각을 한 span으로 감싸야 한 줄로 이어진다.
    expect(code).toMatch(/\{rich \?\? <span>\{"Hello "\}<span className="landing-page__rich-run">\{"world"\}<\/span><\/span>\}/);
    expect(rule(css, 'landing-page__rich-run')).toMatch(/font-weight: 400;\n {2}color: #ff0000;/);
    compiles(code);
  });

  it('keeps text color opacity, case, underline and lists the way Figma draws them', () => {
    let doc = sampleDocument();
    doc = add(doc, { id: 'note', type: 'text', name: 'Note', parentId: 'frame-1', x: 130, y: 30, width: 300, height: 72, fills: [{ type: 'solid', color: '#000000', opacity: 0.6 }],
      text: 'Plans:\nFree\nPro', fontSize: 16, lineHeight: 24, paragraphs: [{}, { list: 'bullet', indent: 1 }, { list: 'bullet', indent: 1 }] });
    doc = add(doc, { id: 'cta', type: 'text', name: 'Cta', parentId: 'frame-1', x: 130, y: 110, width: 200, height: 26, fills: solid('#1976d2'),
      text: 'Buy now', fontSize: 15, textCase: 'upper', spans: [{ start: 0, end: 7, textDecoration: 'underline' }] });
    const { code, css } = exportTsx(doc, PAGE, 'frame-1');
    expect(rule(css, 'landing-page__note')).toContain('color: #00000099;');
    expect(rule(css, 'landing-page__cta')).toContain('text-transform: uppercase;');
    expect(rule(css, 'landing-page__cta-run')).toContain('text-decoration: underline;');
    // 목록 문단은 블록으로 나뉘고, 기호는 단계 칸 가운데, 글은 24px 들여서 시작한다.
    expect(code).toContain('<span><span className="landing-page__note-para">{"Plans:"}</span><span className="landing-page__note-item"><span className="landing-page__note-marker" aria-hidden="true">{"•"}</span>{"Free"}</span>');
    expect(rule(css, 'landing-page__note-item')).toContain('padding-left: 24px;');
    expect(rule(css, 'landing-page__note-marker')).toMatch(/position: absolute;\n {2}left: 0;\n {2}width: 24px;/);
    compiles(code);
  });

  it('merges identical rules into one selector list but keeps component root and placement rules apart', () => {
    let doc = sampleDocument();
    for (const id of ['dot-a', 'dot-b']) doc = add(doc, { id, type: 'rectangle', name: 'Dot', parentId: 'frame-1', x: 130, y: 30, width: 10, height: 10, fills: solid('#000000') });
    const { css } = exportTsx(doc, PAGE, 'frame-1');
    expect(css).toContain('.landing-page__dot,\n.landing-page__dot-2 {');
  });
});

describe('handoff helpers', () => {
  it('shows one element CSS for the inspect panel in px or rem', () => {
    const css = inspectCss(sampleDocument(), PAGE, 'rect-1');
    expect(css).toMatch(/^\.hero-panel \{\n {2}position: absolute;\n {2}left: 44px;/);
    expect(toRem(css)).toContain('left: 2.75rem;');
    expect(toRem('margin: -8px 0.5px')).toBe('margin: -0.5rem 0.03rem');
    // 부모(720×520) 안의 632×336 패널: 왼쪽 44, 위 55.
    expect(inspectSpacing(sampleDocument(), PAGE, 'rect-1')).toEqual({ top: 55, left: 44, right: 44, bottom: 129 });
    expect(inspectSpacing(sampleDocument(), PAGE, 'frame-1')).toBeNull();
  });

  it('writes a stored zip with UTF-8 names and correct checksums, and refuses paths outside the folder', () => {
    expect(crc32(new TextEncoder().encode('hello'))).toBe(0x3610a686);
    const zip = createZip([{ path: 'Card.tsx', data: 'hello' }, { path: 'assets/a.png', data: new Uint8Array([1, 2, 3]) }]);
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(14, true)).toBe(0x3610a686);
    expect(new TextDecoder().decode(zip.slice(30, 38))).toBe('Card.tsx');
    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    expect(view.getUint32(view.getUint32(end + 16, true), true)).toBe(0x02014b50);
    expect(() => createZip([{ path: '../evil.txt', data: 'x' }])).toThrow(/폴더 밖/);
    expect(() => createZip([{ path: 'C:\\evil.txt', data: 'x' }])).toThrow(/폴더 밖/);
  });
});

/**
 * 카드 목록 화면. 루트·줄은 기본 이름(Frame …)이고, 제목 글자 레이어 이름은 글 내용 그대로다.
 * Card 세트는 Tone=Primary·Secondary 두 variant(채우기 색만 다름)이고 같은 이름(Meta)의 글자가 둘 있다. 줄에는 Card 인스턴스 셋이 있다.
 */
function cardScreen(): DesignDocument {
  let doc: DesignDocument = { version: 5, name: 'Cards', components: {}, tokens: {}, pages: [{ id: PAGE, name: 'Page 1', children: [], objects: {} }] };
  const row: FlexLayout = { type: 'flex', direction: 'row', wrap: false, gap: 16, crossGap: 0, padding: [0, 0, 0, 0], justify: 'start', align: 'start' };
  for (const [id, name, fill, x] of [['card-a', 'Tone=Primary', '#5369f8', 0], ['card-b', 'Tone=Secondary', '#ffffff', 300]] as const) {
    doc = add(doc, { id, type: 'frame', name, parentId: null, x, y: 600, width: 200, height: 120, fills: solid(fill) });
    doc = add(doc, { id: `${id}-title`, type: 'text', name: 'Title', parentId: id, x: x + 10, y: 610, width: 180, height: 24, fills: solid('#111827'), text: 'Card', fontSize: 16 });
    doc = add(doc, { id: `${id}-meta`, type: 'text', name: 'Meta', parentId: id, x: x + 10, y: 640, width: 180, height: 20, fills: solid('#6b7280'), text: 'Author', fontSize: 12 });
    doc = add(doc, { id: `${id}-meta2`, type: 'text', name: 'Meta', parentId: id, x: x + 10, y: 670, width: 180, height: 20, fills: solid('#6b7280'), text: 'Date', fontSize: 12 });
    doc = apply(doc, createComponent(doc, PAGE, id, `c-${id}`));
  }
  doc = apply(doc, combineAsVariants(doc, PAGE, ['card-a', 'card-b'], 'card-set', 'Card'));
  doc = add(doc, { id: 'screen', type: 'frame', name: 'Frame 1707482846', parentId: null, x: 0, y: 0, width: 1000, height: 400, fills: [] });
  doc = add(doc, { id: 'headline', type: 'text', name: 'Build faster with cards', parentId: 'screen', x: 20, y: 20, width: 600, height: 48, fills: solid('#111827'), text: 'Build faster with cards', fontSize: 40, fontWeight: 700 });
  doc = add(doc, { id: 'list', type: 'frame', name: 'Frame 12', parentId: 'screen', x: 20, y: 100, width: 960, height: 120, fills: [], layout: row });
  ['c-card-a', 'c-card-b', 'c-card-a'].forEach((componentId, index) => {
    doc = apply(doc, createInstance(doc, PAGE, componentId, { parentId: 'list', x: 20 + index * 216, y: 100 }, () => `item-${index}`).tx);
  });
  return doc;
}

describe('production-ready structure', () => {
  it('names elements by role when layer names are tool defaults or sentences', () => {
    const { name, code, css } = exportTsx(cardScreen(), PAGE, 'screen');
    expect(name).toBe('Screen');
    // 내용이 이름인 큰 굵은 글자는 이름에 title이 없어도 제목이다.
    expect(code).toContain('<h1 className="screen__title">');
    expect(code).toContain('className="screen__row"');
    expect(css).not.toMatch(/frame-\d|build-faster/);
  });

  it('marks a row of the same component as a list', () => {
    const { code } = exportTsx(cardScreen(), PAGE, 'screen');
    expect(code).toMatch(/<div className="screen__row" role="list">/);
    expect(code.match(/<Card [^\n]*role="listitem"/g)).toHaveLength(3);
  });

  it('merges variants with the same structure into one component styled by data attributes', () => {
    const { code, css } = exportTsx(cardScreen(), PAGE, 'card-set');
    expect(code.match(/^(export )?function /gm)).toHaveLength(1);
    expect(code).toContain('data-tone={tone ?? "Primary"}');
    expect(rule(css, 'card')).toContain('background-color: #5369f8;');
    // 다른 variant는 다른 선언만, 우선순위를 올리지 않는 :where 아래에 낸다(인스턴스 위치 클래스가 계속 이긴다).
    expect(css).toMatch(/\.card:where\(\[data-tone="Secondary"\]\) \{\n {2}background-color: #ffffff;\n\}/);
    // 같은 이름의 글자 둘은 prop이 겹치지 않는다(같은 이름 속성이 두 번 나오면 JSX 오류).
    expect(code).toMatch(/meta\?: string;\n {2}meta2\?: string;/);
    expect(code).toContain('{meta ?? "Author"}');
    expect(code).toContain('{meta2 ?? "Date"}');
    compiles(code);
  });

  it('turns state differences into conditions when variants share a structure', () => {
    const { code } = exportTsx(fieldSet([['txt', 'Type=txt, State=default', 'txt', 0], ['off', 'Type=txt, State=disabled', 'txt', 400]]), PAGE, 'form-set');
    expect(code.match(/^(export )?function /gm)).toHaveLength(1);
    // default·disabled 상태 variant는 disabled prop이 된다. 입력은 그 prop으로 막히고, 루트는 data-disabled로 CSS가 고른다.
    expect(code).toContain('disabled?: boolean;');
    expect(code).toContain('<input disabled={Boolean(disabled)} className=');
    expect(code).toMatch(/<div data-type=\{type \?\? "txt"\} data-disabled=\{disabled \|\| undefined\} \{\.\.\.rest\}/);
    compiles(code);
  });

  it('splits components into their own files with CSS imported after the components they use', () => {
    const { files } = exportTsx(cardScreen(), PAGE, 'screen');
    expect(files.map((file) => file.path).sort()).toEqual(['Screen.css', 'Screen.tsx', 'components/Card.css', 'components/Card.tsx', 'components/index.ts', 'export-manifest.json']);
    const screen = files.find((file) => file.path === 'Screen.tsx')!.data;
    expect(screen.indexOf("import { Card } from './components/Card';")).toBeLessThan(screen.indexOf("import './Screen.css';"));
    expect(screen).not.toContain('export function Card');
    expect(files.find((file) => file.path === 'components/Card.tsx')!.data).toContain("import './Card.css';");
    // 생성 파일은 머리말로 직접 고치지 말라고 알린다.
    expect(files.find((file) => file.path === 'components/index.ts')!.data).toBe("// Canvas Studio가 만든 파일입니다. 다시 내보내면 덮어쓰므로 직접 고치지 말고, 쓰는 쪽에서 className·props로 확장하세요.\nexport * from './Card';\n");
    for (const file of files.filter((item) => item.path.endsWith('.tsx'))) compiles(file.data);
  });

  it('puts tokens in one tokens.css every file imports and fixes asset paths in component folders', () => {
    let doc = cardScreen();
    doc = apply(doc, setToken(doc, { id: 't-brand', type: 'color', name: 'Brand', value: '#5369f8' }));
    doc = apply(doc, updateShape(doc, PAGE, 'card-a', { fills: [{ type: 'image', assetId: 'bg1', fit: 'tile' }] }));
    const { files } = exportTsx(doc, PAGE, 'screen');
    const file = (path: string): string => files.find((item) => item.path === path)?.data ?? '';
    expect(file('tokens.css')).toContain('--brand: #5369f8;');
    expect(file('Screen.tsx')).toContain("import './tokens.css';");
    expect(file('components/Card.tsx')).toContain("import '../tokens.css';");
    expect(file('components/Card.css')).toMatch(/url\("\.\.\/assets\/[a-z0-9-]+-bg1"\)/);
    expect(file('components/Card.css')).not.toContain(':root');
  });
});

describe('layer roles', () => {
  /** Urban Login처럼 입력란이 글자와 밑줄뿐이고 버튼이 글자인 화면. 이름으로는 역할을 알 수 없다. */
  function bareLogin(): DesignDocument {
    let doc: DesignDocument = { version: 5, name: 'Bare', components: {}, tokens: {}, pages: [{ id: PAGE, name: 'Page 1', children: [], objects: {} }] };
    doc = add(doc, { id: 'screen', type: 'frame', name: 'Login', parentId: null, x: 0, y: 0, width: 600, height: 500, fills: solid('#ffffff') });
    doc = add(doc, { id: 'title', type: 'text', name: 'Login', parentId: 'screen', x: 40, y: 20, width: 300, height: 40, fills: solid('#111111'), text: 'Login', fontSize: 24, fontWeight: 700 });
    doc = add(doc, { id: 'email', type: 'text', name: 'Username or Email', parentId: 'screen', x: 40, y: 100, width: 300, height: 24, fills: solid('#555555'), text: 'Username or Email', fontSize: 16 });
    doc = add(doc, { id: 'pw', type: 'text', name: 'Passowrd', parentId: 'screen', x: 40, y: 160, width: 300, height: 24, fills: solid('#555555'), text: 'Passowrd', fontSize: 16 });
    doc = add(doc, { id: 'go', type: 'text', name: 'Login', parentId: 'screen', x: 40, y: 240, width: 300, height: 24, fills: solid('#ffffff'), text: 'Login', fontSize: 16 });
    doc = add(doc, { id: 'menu', type: 'text', name: 'Destination', parentId: 'screen', x: 400, y: 20, width: 120, height: 24, fills: solid('#111111'), text: 'Destination', fontSize: 16 });
    return doc;
  }
  const withRoles = (doc: DesignDocument, roles: Record<string, NodeInput['role']>): DesignDocument =>
    Object.entries(roles).reduce((current, [id, role]) => apply(current, updateShape(current, PAGE, id, { role })), doc);
  /** 글자 text를 담은 요소의 태그와 속성(class 제외). 글 내용이 이름인 레이어는 class가 역할 이름(title, input)이라 글자로 찾는다. */
  const tagOf = (code: string, text: string): string[] =>
    [...code.replace(/ value=\{\w+\} onChange=\{\(event\) => \w+\?\.\(event\.target\.value\)\}/g, '').matchAll(/<(\w+) className="[^"]+"([^>]*?)(?:>\{\w+ \?\? "([^"]*)"\}|placeholder=\{\w+ \?\? "([^"]*)"\} \/>)/g)]
      .filter((match) => (match[3] ?? match[4]) === text).map((match) => `${match[1]}${match[2]!.replace(/\s+$/, '')}`);

  it('exports the roles a publisher picked even when layer names say nothing', () => {
    expect(exportTsx(bareLogin(), PAGE, 'screen').code).not.toMatch(/<input|<button|<a /);
    const { code } = exportTsx(withRoles(bareLogin(), { email: 'input', pw: 'password', go: 'button', menu: 'link' }), PAGE, 'screen');
    expect(tagOf(code, 'Username or Email')).toEqual(['input type="text"']);
    expect(tagOf(code, 'Passowrd')).toEqual(['input type="password"']);
    // 제목 Login(24px 굵게)은 그대로 제목이고, 버튼으로 정한 Login 글자는 버튼이다.
    expect(tagOf(code, 'Login')).toEqual(['h1', 'button type="button"']);
    expect(tagOf(code, 'Destination')).toEqual(['a href="#"']);
    compiles(code);
  });

  it('lets a picked role win over the layer name, and falls back to the name when cleared', () => {
    const doc = loginForm();
    // 이름이 Button/Primary여도 장식으로 정하면 버튼이 아니고 보조 기술에서 숨긴다.
    const decorated = exportTsx(withRoles(doc, { submit: 'decoration' }), PAGE, 'form').code;
    expect(decorated).not.toContain('<button');
    expect(decorated).toMatch(/<div className="login-form__button-primary" aria-hidden="true">/);
    // 역할을 지우면 이름으로 짐작하던 그대로다.
    const cleared = withRoles(withRoles(doc, { submit: 'decoration' }), { submit: undefined });
    expect(exportTsx(cleared, PAGE, 'form').code).toBe(exportTsx(doc, PAGE, 'form').code);
  });

  it('keeps one h1 per screen and ranks the other headings by size', () => {
    let doc = bareLogin();
    doc = add(doc, { id: 'hero', type: 'text', name: 'Hi I am Mary', parentId: 'screen', x: 40, y: 300, width: 500, height: 60, fills: solid('#111111'), text: 'Hi I am Mary', fontSize: 48, fontWeight: 700 });
    doc = add(doc, { id: 'about', type: 'text', name: 'About me', parentId: 'screen', x: 40, y: 380, width: 300, height: 40, fills: solid('#111111'), text: 'About me', fontSize: 36, fontWeight: 700 });
    doc = add(doc, { id: 'twin', type: 'text', name: 'Lets connect', parentId: 'screen', x: 40, y: 430, width: 300, height: 60, fills: solid('#111111'), text: 'Lets connect', fontSize: 48, fontWeight: 700 });
    const { code } = exportTsx(doc, PAGE, 'screen');
    expect(code.match(/<h1 /g)).toHaveLength(1);
    // 가장 큰 제목 중 문서에서 먼저 나온 것이 h1, 같은 48px의 두 번째 제목은 h2, 36px는 h3, 24px는 h4다.
    expect(tagOf(code, 'Hi I am Mary')).toEqual(['h1']);
    expect(tagOf(code, 'Lets connect')).toEqual(['h2']);
    expect(tagOf(code, 'About me')).toEqual(['h3']);
    expect(tagOf(code, 'Login')).toEqual(['h4', 'p']);
    // 제목 역할을 정하면 작은 글자도 제목이고, 다른 역할을 정한 큰 굵은 글자는 제목이 아니다.
    const picked = exportTsx(withRoles(doc, { menu: 'heading', hero: 'link' }), PAGE, 'screen').code;
    expect(tagOf(picked, 'Hi I am Mary')).toEqual(['a href="#"']);
    expect(tagOf(picked, 'Lets connect')).toEqual(['h1']);
    expect(tagOf(picked, 'Destination')).toEqual(['h4']);
  });

  it('turns a checkbox role into a label with a real checkbox, and an image role into one SVG file', () => {
    let doc = bareLogin();
    doc = add(doc, { id: 'remember', type: 'frame', name: 'Frame 9', parentId: 'screen', x: 40, y: 300, width: 200, height: 24, fills: [] });
    doc = add(doc, { id: 'box', type: 'rectangle', name: 'Rectangle 3', parentId: 'remember', x: 40, y: 300, width: 24, height: 24, fills: solid('#dddddd') });
    doc = add(doc, { id: 'remember-text', type: 'text', name: 'Remember me', parentId: 'remember', x: 72, y: 300, width: 120, height: 24, fills: solid('#111111'), text: 'Remember me', fontSize: 16 });
    doc = add(doc, { id: 'logo', type: 'group', name: 'Brand logo', parentId: 'screen', x: 400, y: 300, width: 40, height: 40, fills: [] });
    doc = add(doc, { id: 'logo-a', type: 'ellipse', name: 'Ellipse 1', parentId: 'logo', x: 400, y: 300, width: 40, height: 40, fills: solid('#ff6633') });
    const { code, css, files } = exportTsx(withRoles(doc, { remember: 'checkbox', logo: 'image' }), PAGE, 'screen');
    expect(code).toMatch(/<label className="login__field">\s*<input className="login__control" type="checkbox" \/>/);
    expect(css).toMatch(/\.login__control \{[^}]*clip: rect\(0 0 0 0\);/);
    expect(code).toMatch(/<img className="login__brand-logo" src=\{imageSrc1\} alt="Brand logo" \/>/);
    expect(files.some((file) => file.path === 'assets/brand-logo.svg')).toBe(true);
    compiles(code);
  });
});

describe('states and prototype links', () => {
  const ROW: FlexLayout = { type: 'flex', direction: 'row', wrap: false, gap: 8, crossGap: 0, padding: [12, 16, 12, 16], justify: 'start', align: 'center' };
  /** 상태 variant 다섯 개인 Button 세트와, 그 인스턴스 둘(보통·누를 수 없음)을 쓴 화면. */
  function buttonScreen(): DesignDocument {
    let doc: DesignDocument = { version: 5, name: 'States', components: {}, tokens: {}, pages: [{ id: PAGE, name: 'Page 1', children: [], objects: {} }] };
    const states = [['b0', 'State=Default', '#1e6fff'], ['b1', 'State=Hover', '#0050d0'], ['b2', 'State=Pressed', '#003da0'], ['b3', 'State=Focus', '#1e6fff'], ['b4', 'State=Disabled', '#9ca3af']] as const;
    states.forEach(([id, variant, color], index) => {
      doc = add(doc, { id, type: 'frame', name: variant, parentId: null, x: index * 200, y: 0, width: 120, height: 40, fills: solid(color), layout: ROW, ...(id === 'b3' ? { strokes: [{ color: '#111827', width: 2, align: 'outside' as const }] } : {}) });
      doc = add(doc, { id: `${id}-t`, type: 'text', name: 'Label', parentId: id, x: index * 200 + 16, y: 10, width: 60, height: 20, fills: solid('#ffffff'), text: 'Save', fontSize: 14, item: { h: 'auto', v: 'auto' } });
      doc = apply(doc, createComponent(doc, PAGE, id, `c-${id}`));
    });
    doc = apply(doc, combineAsVariants(doc, PAGE, states.map(([id]) => id), 'set', 'Button'));
    doc = add(doc, { id: 'screen', type: 'frame', name: 'Home', parentId: null, x: 0, y: 200, width: 600, height: 400, fills: solid('#ffffff') });
    doc = apply(doc, createInstance(doc, PAGE, 'c-b0', { parentId: 'screen', x: 20, y: 220 }, () => 'go').tx);
    doc = apply(doc, createInstance(doc, PAGE, 'c-b4', { parentId: 'screen', x: 20, y: 300 }, () => 'off').tx);
    doc = add(doc, { id: 'login', type: 'frame', name: 'Login', parentId: null, x: 700, y: 200, width: 600, height: 400, fills: solid('#ffffff') });
    return doc;
  }

  it('turns Hover, Pressed, Focus and Disabled variants into pseudo-class rules and a disabled prop', () => {
    const { code, css } = exportTsx(buttonScreen(), PAGE, 'set');
    expect(code.match(/^(export )?function /gm)).toHaveLength(1);
    // 상태는 prop이 아니다. Disabled만 disabled prop이고 button 루트의 disabled 속성이 된다.
    expect(code).not.toContain('state?:');
    expect(code).toContain('disabled?: boolean;');
    expect(code).toMatch(/<button type="button" disabled=\{disabled\} \{\.\.\.rest\}/);
    expect(css).toMatch(/\.button:hover:not\(:disabled\) \{\n {2}background-color: #0050d0;\n\}/);
    expect(css).toMatch(/\.button:active:not\(:disabled\) \{\n {2}background-color: #003da0;\n\}/);
    expect(css).toMatch(/\.button:focus-visible:not\(:disabled\) \{\n {2}outline: 2px solid #111827;/);
    expect(css).toMatch(/\.button:disabled \{\n {2}background-color: #9ca3af;\n\}/);
    // 누름이 hover보다 뒤에 와서, 누르는 동안(hover 중이기도 함) 누름 색이 이긴다.
    expect(css.indexOf('.button:active')).toBeGreaterThan(css.indexOf('.button:hover'));
    compiles(code);
  });

  it('passes only the Disabled state to instances', () => {
    const { files } = exportTsx(buttonScreen(), PAGE, 'screen');
    const screen = files.find((file) => file.path === 'Home.tsx')!.data;
    expect(screen).toMatch(/<Button className="home__button" \/>/);
    expect(screen).toMatch(/<Button className="home__button-2" disabled \/>/);
    // 흐름 배치로 바꾼 화면에서 인스턴스도 다른 요소처럼 들여쓰기(20px = 600px의 3.33%)를 지키고, 좁은 화면에서 지운다.
    const css = files.find((file) => file.path === 'Home.css')!.data;
    expect(css).toMatch(/\n\.home__button \{[^}]*margin-left: 3\.33%;/);
    expect(css).toMatch(/@media \(max-width: 767px\) \{[\s\S]*\.home__button \{\n {4}margin-left: 0;/);
    for (const file of files.filter((item) => item.path.endsWith('.tsx'))) compiles(file.data);
  });

  it('exports prototype links as onNavigate, onOpenChange, onBack and safe links', () => {
    let doc = buttonScreen();
    const click = (action: NonNullable<NodeInput['interactions']>[number]['action']): NonNullable<NodeInput['interactions']> => [{ trigger: 'click', action }];
    doc = add(doc, { id: 'next', type: 'text', name: 'Sign in', parentId: 'screen', x: 300, y: 220, width: 100, height: 24, fills: solid('#111111'), text: 'Sign in', fontSize: 32, fontWeight: 700, interactions: click({ type: 'navigate', destination: 'login' }) });
    doc = add(doc, { id: 'docs', type: 'text', name: 'Docs', parentId: 'screen', x: 300, y: 260, width: 100, height: 24, fills: solid('#111111'), text: 'Docs', fontSize: 16, interactions: click({ type: 'open-url', url: 'https://example.com/docs' }) });
    doc = add(doc, { id: 'evil', type: 'text', name: 'Evil', parentId: 'screen', x: 300, y: 300, width: 100, height: 24, fills: solid('#111111'), text: 'Evil', fontSize: 16, interactions: click({ type: 'open-url', url: 'javascript:alert(1)' }) });
    doc = add(doc, { id: 'menu', type: 'frame', name: 'Menu', parentId: 'screen', x: 300, y: 340, width: 40, height: 40, fills: solid('#eeeeee'), interactions: click({ type: 'toggle-overlay', destination: 'login', position: 'center', closeOnOutside: true, background: false }) });
    doc = add(doc, { id: 'back', type: 'text', name: 'Back', parentId: 'screen', x: 400, y: 340, width: 60, height: 24, fills: solid('#111111'), text: 'Back', fontSize: 16, interactions: click({ type: 'back' }) });
    doc = apply(doc, updateShape(doc, PAGE, 'go', { interactions: click({ type: 'navigate', destination: 'login' }) }));
    const { code, files } = exportTsx(doc, PAGE, 'screen');
    // 화면 이동 글자는 큰 굵은 글자여도 제목이 아니라 링크이고, 누르면 프레임 이름으로 onNavigate를 부른다.
    expect(code).toMatch(/<a className="home__sign-in" href="#" onClick=\{\(event\) => \{ event\.preventDefault\(\); onNavigate\?\.\("Login"\); \}\}>/);
    expect(code).not.toContain('<h1');
    expect(code).toMatch(/<a className="home__docs" href="https:\/\/example\.com\/docs" target="_blank" rel="noreferrer">/);
    expect(code).not.toContain('javascript:');
    expect(code).toMatch(/<button className="home__menu" type="button" aria-label="Menu" aria-haspopup="dialog" aria-expanded=\{open \?\? false\} onClick=\{\(\) => onOpenChange\?\.\(!open, "Login"\)\} \/>/);
    expect(code).toMatch(/<button className="home__back" type="button" onClick=\{\(\) => onBack\?\.\(\)\}>/);
    expect(code).toMatch(/onNavigate\?: \(screen: string\) => void;\n {2}open\?: boolean;\n {2}onOpenChange\?: \(open: boolean, overlay: string\) => void;\n {2}onBack\?: \(\) => void;/);
    // 인스턴스에 건 연결은 컴포넌트 루트로 넘어간다.
    const screen = files.find((file) => file.path === 'Home.tsx')!.data;
    expect(screen).toMatch(/<Button className="home__button" onClick=\{\(event\) => \{ event\.preventDefault\(\); onNavigate\?\.\("Login"\); \}\} \/>/);
    for (const file of files.filter((item) => item.path.endsWith('.tsx'))) compiles(file.data);
  });

  it('exports links inside components and forwards onNavigate through nested instances to the screen', () => {
    let doc: DesignDocument = { version: 5, name: 'Links', components: {}, tokens: {}, pages: [{ id: PAGE, name: 'Page 1', children: [], objects: {} }] };
    const click = (action: NonNullable<NodeInput['interactions']>[number]['action']): NonNullable<NodeInput['interactions']> => [{ trigger: 'click', action }];
    doc = add(doc, { id: 'login', type: 'frame', name: 'Login', parentId: null, x: 2000, y: 0, width: 400, height: 300, fills: solid('#ffffff') });
    // 메인 안 글자에 걸린 연결: Nav 컴포넌트(이동·URL), 그 Nav를 품은 Bar 컴포넌트.
    doc = add(doc, { id: 'nav', type: 'frame', name: 'Nav', parentId: null, x: 0, y: 600, width: 300, height: 40, fills: [] });
    doc = add(doc, { id: 'go', type: 'text', name: 'Go', parentId: 'nav', x: 0, y: 600, width: 60, height: 24, fills: solid('#111111'), text: 'Go', fontSize: 16, interactions: click({ type: 'navigate', destination: 'login' }) });
    doc = add(doc, { id: 'help', type: 'text', name: 'Help', parentId: 'nav', x: 100, y: 600, width: 60, height: 24, fills: solid('#111111'), text: 'Help', fontSize: 16, interactions: click({ type: 'open-url', url: 'https://example.com/help' }) });
    doc = apply(doc, createComponent(doc, PAGE, 'nav', 'c-nav'));
    doc = add(doc, { id: 'bar', type: 'frame', name: 'Bar', parentId: null, x: 0, y: 800, width: 400, height: 60, fills: [] });
    doc = apply(doc, createInstance(doc, PAGE, 'c-nav', { parentId: 'bar', x: 10, y: 810 }, (() => { let n = 0; return () => `bar-nav-${n++}`; })()).tx);
    doc = apply(doc, createComponent(doc, PAGE, 'bar', 'c-bar'));
    doc = add(doc, { id: 'home', type: 'frame', name: 'Home', parentId: null, x: 0, y: 0, width: 400, height: 300, fills: solid('#ffffff') });
    doc = apply(doc, createInstance(doc, PAGE, 'c-bar', { parentId: 'home', x: 0, y: 0 }, (() => { let n = 0; return () => `home-bar-${n++}`; })()).tx);
    const { files } = exportTsx(doc, PAGE, 'home');
    const file = (name: string): string => files.find((item) => item.path.endsWith(`${name}.tsx`))!.data as string;
    // Nav는 자기 안 연결을 그대로 내고 onNavigate prop을 연다. URL은 prop 없이 링크가 된다.
    expect(file('Nav')).toMatch(/onNavigate\?: \(screen: string\) => void;/);
    expect(file('Nav')).toContain('onNavigate?.("Login")');
    expect(file('Nav')).toContain('href="https://example.com/help"');
    // Bar는 안의 Nav에 자기 onNavigate를 넘기고, 화면은 Bar에 넘긴다.
    expect(file('Bar')).toMatch(/<Nav [^>]*onNavigate=\{onNavigate\}/);
    expect(file('Bar')).toMatch(/onNavigate\?: \(screen: string\) => void;/);
    expect(file('Home')).toMatch(/<Bar [^>]*onNavigate=\{onNavigate\}/);
    expect(file('Home')).toMatch(/onNavigate\?: \(screen: string\) => void;/);
    for (const item of files.filter((entry) => entry.path.endsWith('.tsx'))) compiles(item.data);
  });
});

describe('names and one-line text', () => {
  it('names Korean-only screens by their romanized words so two exports do not share classes', () => {
    const screen = (name: string): ReturnType<typeof exportTsx> => {
      let doc: DesignDocument = { version: 5, name: 'Ko', components: {}, tokens: {}, pages: [{ id: PAGE, name: 'Page 1', children: [], objects: {} }] };
      doc = add(doc, { id: 's', type: 'frame', name, parentId: null, x: 0, y: 0, width: 400, height: 300, fills: solid('#ffffff') });
      doc = add(doc, { id: 't', type: 'text', name: 'Title', parentId: 's', x: 20, y: 20, width: 200, height: 30, fills: solid('#111111'), text: '안내', fontSize: 20 });
      return exportTsx(doc, PAGE, 's');
    };
    const first = screen('시나리오1 / 단순 디자인 수정 / 원본 비교');
    const second = screen('시나리오2 / 신규 컴포넌트 및 이벤트 / 독립 원본 비교');
    expect(first.name).toBe('Sinario1DansunDijainSujeong');
    expect(second.name).toBe('Sinario2SingyuKeomponeonteuMit');
    expect(first.code).toContain('className={["sinario1-dansun-dijain-sujeong"');
    compiles(first.code);
    // 영어가 섞인 이름은 지금처럼 영어 부분만 쓴다. 한글도 영어도 없으면 Screen이다.
    expect(screen('ENT001 / 수취인 등록').name).toBe('ENT001');
    expect(screen('画面').name).toBe('Screen');
  });

  function namesScreen(): DesignDocument {
    let doc: DesignDocument = { version: 5, name: 'Names', components: {}, tokens: {}, pages: [{ id: PAGE, name: 'Page 1', children: [], objects: {} }] };
    doc = add(doc, { id: 'screen', type: 'frame', name: 'Shop', parentId: null, x: 0, y: 0, width: 800, height: 600, fills: solid('#ffffff') });
    const text = (id: string, name: string, value: string, y: number, patch: Partial<NodeInput> = {}): void => {
      doc = add(doc, { id, type: 'text', name, parentId: 'screen', x: 40, y, width: 300, height: 24, fills: solid('#111111'), text: value, fontSize: 16, lineHeight: 24, ...patch });
    };
    text('logo', 'T', 'Burger Buzz Shop', 20, { fontSize: 32, lineHeight: 40, height: 40 });
    text('cost', 'Rs 150', 'RS. 150', 80);
    text('cost2', 'Price tag', '$9.99', 110);
    text('cta', 'Order Now', 'Order Now', 140);
    text('ko', '설명', '오늘의 추천 메뉴입니다', 170);
    text('dup1', 'Label', 'One', 200);
    text('dup2', 'Label', 'Two', 230);
    text('para', 'Body', 'First line of a long paragraph that wraps', 260, { height: 72 });
    doc = add(doc, { id: 'pic1', type: 'rectangle', name: 'Hero', parentId: 'screen', x: 400, y: 20, width: 100, height: 80, fills: [{ type: 'image', assetId: 'aa11bb22cc33', fit: 'fill' }] });
    doc = add(doc, { id: 'pic2', type: 'rectangle', name: 'Hero', parentId: 'screen', x: 400, y: 120, width: 100, height: 80, fills: [{ type: 'image', assetId: 'ff00ee11dd22', fit: 'fill' }] });
    doc = add(doc, { id: 'pic3', type: 'rectangle', name: '사진', parentId: 'screen', x: 400, y: 220, width: 100, height: 80, fills: [{ type: 'image', assetId: '123456abcdef', fit: 'fill' }] });
    return doc;
  }

  it('names text props by role and content and numbers them only on collisions', () => {
    const { code } = exportTsx(namesScreen(), PAGE, 'screen');
    const props = [...code.matchAll(/^ {2}(\w+)\?: string;$/gm)].map((match) => match[1]);
    // 한 글자 이름(T)은 뜻이 없어 짧은 글 내용으로, 가격은 price, 버튼 글자는 내용, 한글 이름·글은 역할(text), 같은 이름은 둘째부터 번호.
    expect(props).toEqual(['burgerBuzzShop', 'price', 'price2', 'orderNow', 'text', 'label', 'label2', 'body']);
    compiles(code);
  });

  it('names image files after the layer and the first six hash characters', () => {
    const { assetFiles } = exportTsx(namesScreen(), PAGE, 'screen', { assetFile: (id) => `${id}.png` });
    expect(assetFiles).toEqual({ aa11bb22cc33: 'hero-aa11bb.png', ff00ee11dd22: 'hero-ff00ee.png', '123456abcdef': 'image-123456.png' });
  });

  it('keeps one-line text on one line at the design width and lets it wrap on narrow screens', () => {
    const { css } = exportTsx(namesScreen(), PAGE, 'screen');
    // 높이가 한 줄인 글자는 줄을 바꾸지 않는다(브라우저 글자가 1px 넓어도 Figma처럼 한 줄).
    expect(rule(css, 'shop__order-now')).toContain('white-space: pre;');
    expect(css).toMatch(/@media \(max-width: 767px\) \{[\s\S]*\.shop__order-now \{\n {4}white-space: pre-wrap;\n {4}overflow-wrap: break-word;/);
    // 여러 줄 상자는 줄을 바꾸고, 상자보다 긴 낱말은 낱말 안에서 바꾼다.
    expect(rule(css, 'shop__body')).toMatch(/white-space: pre-wrap;\n {2}overflow-wrap: break-word;/);
  });
});
