import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** tools\figma-rule-checker\figma-rule-checker.html 안의 측정 엔진(<script id="engine">)을 꺼내 쓴다. */
interface Entry { count: number; second: number; total: number; note: string; items: Array<{ id: string; name: string; detail: string; code: string }> }
interface Check { id: string; label: string; how: string; total?: boolean; pair?: boolean }
interface Screen { id: string; name: string; file: string; nodes: number; checks: Record<string, Entry> }
interface Result { checks: Check[]; screens: Screen[]; defaults: string[]; files: Array<{ name: string; status: string }> }
interface Engine {
  analyze(files: Array<{ name: string; text: string }>): Result;
  cellText(check: Check, entry: Entry): string;
  hasViolation(check: Check, entry: Entry): boolean;
  toMarkdown(result: Result, selected: Set<string>, meta: { time: string; source: string }): string;
}
const html = readFileSync(fileURLToPath(new URL('../../tools/figma-rule-checker/figma-rule-checker.html', import.meta.url)), 'utf8');
const holder = { exports: {} as Engine };
new Function('module', 'globalThis', html.match(/<script id="engine">([\s\S]*?)<\/script>/)![1]!)(holder, globalThis);
const engine = holder.exports;

type Node = Record<string, unknown> & { id: string; name: string; type: string; children?: Node[] };
const bound = { color: { type: 'VARIABLE_ALIAS', id: 'v1' } };
const fill = (): unknown[] => [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 }, boundVariables: bound }];
const text = (id: string, name: string): Node => ({ id, name, type: 'TEXT', fills: fill(), styles: { text: 's1' } });
const frame = (id: string, name: string, children: Node[], patch: Record<string, unknown> = {}): Node => ({ id, name, type: 'FRAME', layoutMode: 'VERTICAL', fills: fill(), children, ...patch });
const file = (name: string, root: Node): { name: string; text: string } => ({ name, text: JSON.stringify({ nodes: { [root.id]: { document: root } } }) });

/** 버튼 세트와 그것을 쓰는 화면 Home. screenChildren으로 화면에 위반을 넣는다. */
function project(screenChildren: Node[] = [], screenPatch: Record<string, unknown> = {}): Array<{ name: string; text: string }> {
  const variant = (id: string, name: string): Node => ({ ...frame(id, name, [text(`${id}t`, 'Label'), frame(`${id}i`, 'Icon', [text(`${id}x`, 'Glyph')])]), type: 'COMPONENT' });
  const set: Node = { id: 'c:1', name: 'Button', type: 'COMPONENT_SET', children: [variant('c:2', 'State=Default'), variant('c:3', 'State=Disabled')] };
  const screen = frame('s:1', 'Home', [{ id: 's:2', name: 'Button', type: 'INSTANCE', componentId: 'c:2', children: [] }, ...screenChildren], { itemSpacing: 8, boundVariables: { itemSpacing: { id: 'v2' } }, ...screenPatch });
  return [file('components/components.json', { id: 'p:1', name: 'Components', type: 'CANVAS', children: [set] }), file('screens/Home.json', { id: 'p:2', name: 'Screens', type: 'CANVAS', children: [screen] })];
}
const home = (result: Result): Screen => result.screens.find((screen) => screen.id === 's:1')!;
const cells = (screen: Screen, result: Result): Record<string, string> => Object.fromEntries(result.checks.map((check) => [check.id, engine.cellText(check, screen.checks[check.id]!)]));

describe('Figma rule checker (violation table)', () => {
  it('shows the seven checks as counts and violation / total for a clean screen', () => {
    const result = engine.analyze(project());
    expect(result.checks.map((check) => check.label)).toEqual(['오토 레이아웃 없는 프레임', '인스턴스 / Detach 의심', '토큰 없이 직접 넣은 색', '스타일 없이 직접 넣은 글자', '변수 없이 직접 넣은 간격', '기본 이름(Frame 12 등)', '숨김 레이어 / 빈 그룹']);
    expect(result.checks.every((check) => check.how.length > 20)).toBe(true);
    expect(home(result).nodes).toBe(2);
    expect(cells(home(result), result)).toEqual({ autolayout: '0', instance: '1 / 0', color: '0 / 1', text: '0 / 0', spacing: '0 / 1', name: '0', cleanup: '0 / 0' });
  });

  it('counts one planted violation per row and lists the layers', () => {
    const detached = frame('s:3', 'Primary button', [text('s:3t', 'Label'), frame('s:3i', 'Icon', [text('s:3x', 'Glyph')])]);
    const result = engine.analyze(project([
      frame('s:5', 'Frame 1234', [text('s:6', 'A')], { layoutMode: 'NONE' }),
      detached,
      { ...text('s:4', 'Title'), fills: [{ type: 'SOLID', color: { r: 0.1, g: 0.45, b: 0.91, a: 1 } }], styles: {} },
      frame('s:7', 'Row', [text('s:8', 'B')], { paddingLeft: 16 }),
      { ...text('s:9', 'Old'), visible: false },
      { id: 's:10', name: 'Wrapper', type: 'GROUP', children: [], fills: [] }
    ]));
    const screen = home(result);
    expect(cells(screen, result)).toMatchObject({ autolayout: '1', instance: '1 / 1', color: '1 / 11', text: '1 / 6', spacing: '1 / 2', name: '1', cleanup: '1 / 1' });
    expect(screen.checks.instance!.items[0]!.detail).toMatch(/Detach 의심: 컴포넌트 "Button"와 구조·크기가 같음/);
    expect(screen.checks.color!.items[0]).toMatchObject({ id: 's:4', detail: '칠 #1A73E8', code: 'fills[0].color: "#1A73E8", fills[0].boundVariables.color: 없음, boundVariables.fills: 없음, styles.fill: 없음' });
    expect(screen.checks.spacing!.items[0]).toMatchObject({ detail: 'paddingLeft = 16', code: 'paddingLeft: 16, boundVariables.paddingLeft: 없음' });
    expect(screen.checks.autolayout!.items[0]!.code).toBe('type: "FRAME", layoutMode: "NONE", children.length: 1');
    expect(screen.checks.cleanup!.items.map((item) => item.code)).toEqual(['visible: false, componentPropertyReferences.visible: 없음', 'type: "GROUP", children.length: 0, fills: [], strokes: 없음']);
    expect(result.checks.filter((check) => engine.hasViolation(check, screen.checks[check.id]!)).map((check) => check.id)).toEqual(['autolayout', 'instance', 'color', 'text', 'spacing', 'name', 'cleanup']);
  });

  it('marks a screen root placed by coordinates and does not count instances as violations', () => {
    const result = engine.analyze(project([], { layoutMode: 'NONE' }));
    const screen = home(result);
    expect(engine.cellText(result.checks[0]!, screen.checks.autolayout!)).toBe('1 (화면 루트)');
    expect(screen.checks.autolayout!.items[0]).toMatchObject({ detail: '화면 루트 좌표 배치', code: 'type: "FRAME", layoutMode: "NONE", children.length: 1' });
    expect(engine.hasViolation(result.checks[1]!, screen.checks.instance!)).toBe(false);
  });

  it('picks screens from screens files by default, counts a screen once and skips non-Figma files', () => {
    const files = project();
    const board = file('description.json', { id: 'p:3', name: 'Docs', type: 'CANVAS', children: [frame('d:1', 'Home / Description', [text('d:2', 'Note')])] });
    const result = engine.analyze([...files, { ...files[1]!, name: 'screens.json' }, board, { name: 'broken.json', text: '{' }, { name: 'manifest.json', text: '{"a":1}' }]);
    expect(result.screens.map((screen) => screen.id)).toEqual(['s:1', 'd:1']);
    expect(result.defaults).toEqual(['s:1']);
    expect(result.files.filter((item) => item.status !== 'ok').map((item) => item.status)).toEqual(['error', 'skip']);
  });

  it('writes the table, the methods and the violating layers into markdown', () => {
    const result = engine.analyze(project([{ ...text('s:4', 'A | <b>'), styles: {} }]));
    const md = engine.toMarkdown(result, new Set(['s:1']), { time: 'T', source: 'S' });
    expect(md).toContain('| 규칙 | Home (3개 요소) |');
    expect(md).toContain('| 스타일 없이 직접 넣은 글자 | 1 / 1 |');
    expect(md).toContain('## 적용 규칙');
    expect(md).toContain('### 스타일 없이 직접 넣은 글자 — Home');
    expect(md).toContain('| `s:4` | A \\| &lt;b> | Home | ? ?px<br>`styles.text: 없음, boundVariables.fontSize: 없음, style.fontFamily: 없음, style.fontSize: 없음, style.fontWeight: 없음` |');
  });
});
