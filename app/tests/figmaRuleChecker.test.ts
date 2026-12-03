import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** tools\figma-rule-checker\figma-rule-checker.html 안의 규칙 엔진(<script id="engine">)을 꺼내 쓴다. */
interface Finding { rule: string; level: 'FAIL' | 'WARN' | 'REVIEW'; id: string; name: string; detail: string; key: string; target?: string }
interface Result { findings: Finding[]; files: Array<{ name: string; status: string }>; targets: Array<{ id: string; included: boolean; duplicate: boolean }>; checklist: Record<string, string[]>; rules: Array<{ id: string }> }
interface Engine {
  analyze(files: Array<{ name: string; text: string }>, options?: { exclude?: Set<string> }): Result;
  summarize(result: Result, reviewed: Set<string>, checked: Set<string>): { overall: string; fails: number; open: number };
  toMarkdown(result: Result, state: { reviewed: Set<string>; checked: Set<string>; notes: Record<string, string> }, meta: { time: string; source: string }): string;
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
const file = (name: string, root: Node): { name: string; text: string } => ({ name, text: JSON.stringify({ nodes: { [root.id]: { document: root, components: {} } } }) });

/** 버튼 세트(Primary·Disabled)와 그것을 쓰는 화면. patch로 화면에 위반을 넣는다. */
function project(screenChildren: Node[] = [], extraComponents: Node[] = []): Array<{ name: string; text: string }> {
  const variant = (id: string, name: string): Node => ({ ...frame(id, name, [text(`${id}t`, 'Label'), frame(`${id}i`, 'Icon', [text(`${id}x`, 'Glyph')])]), type: 'COMPONENT' });
  const set: Node = { id: 'c:1', name: 'Button', type: 'COMPONENT_SET', fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 } }], cornerRadius: 5, componentPropertyDefinitions: { State: { type: 'VARIANT', variantOptions: ['Default', 'Disabled'] } }, children: [variant('c:2', 'State=Default'), variant('c:3', 'State=Disabled')] };
  const components: Node = { id: 'p:1', name: 'Components', type: 'CANVAS', children: [set, ...extraComponents] };
  const screen = frame('s:1', 'Home', [{ id: 's:2', name: 'Button', type: 'INSTANCE', componentId: 'c:2', children: [] }, ...screenChildren]);
  return [file('components.json', components), file('screens/Home.json', { id: 'p:2', name: 'Screens', type: 'CANVAS', children: [screen] })];
}
const levels = (result: Result, rule: string): string[] => result.findings.filter((finding) => finding.rule === rule).map((finding) => finding.level);

describe('Figma rule checker engine', () => {
  it('passes a clean project and does not check the component set frame itself', () => {
    const result = engine.analyze(project());
    expect(result.findings).toEqual([]);
    expect(engine.summarize(result, new Set(), new Set()).overall).toBe('REVIEW');
  });

  it('catches one planted violation per rule', () => {
    const detached: Node = { ...frame('s:3', 'Primary button', [text('s:3t', 'Label'), frame('s:3i', 'Icon', [text('s:3x', 'Glyph')])]), absoluteBoundingBox: undefined };
    const raw = { ...text('s:4', 'Title'), fills: [{ type: 'SOLID', color: { r: 0.1, g: 0.45, b: 0.91, a: 1 } }], styles: {} };
    const result = engine.analyze(project([
      frame('s:5', 'Frame 1234', [text('s:6', 'A')], { layoutMode: 'NONE' }),
      detached, raw,
      { id: 's:7', name: 'Button Disabled', type: 'INSTANCE', componentId: 'c:9', children: [] },
      { ...frame('s:8', 'Old notice', [text('s:9', 'B')]), visible: false },
      { id: 's:10', name: 'Wrapper', type: 'GROUP', children: [], fills: [] }
    ], [{ ...frame('c:9', 'Button Disabled', [text('c:9t', 'Label')]), type: 'COMPONENT' }]));
    expect(levels(result, 'R1')).toContain('FAIL');
    expect(result.findings.find((finding) => finding.rule === 'R2' && finding.level === 'FAIL')?.detail).toMatch(/Detach/);
    expect(levels(result, 'R3').filter((level) => level === 'FAIL')).toHaveLength(2);
    expect(result.findings.find((finding) => finding.rule === 'R4')?.name).toBe('Frame 1234');
    expect(result.findings.find((finding) => finding.rule === 'R5' && finding.level === 'FAIL')?.name).toBe('Button Disabled');
    expect(levels(result, 'R6')).toEqual(['WARN', 'WARN']);
    // 숨김 레이어의 하위는 R6에서만 센다(오토 레이아웃·토큰 판정에 다시 나오지 않는다).
    expect(result.findings.filter((finding) => finding.id === 's:9')).toEqual([]);
  });

  it('marks intent questions as REVIEW: screen root without auto layout, repeated frames that are not instances', () => {
    const row = (index: number): Node => frame(`r:${index}`, `Row/${index}`, [text(`r:${index}a`, 'Date'), text(`r:${index}b`, 'Amount')]);
    const files = project([frame('t:1', 'Table', [row(0), row(1), row(2)])]);
    const screens = JSON.parse(files[1]!.text);
    screens.nodes['p:2'].document.children[0].layoutMode = 'NONE';
    const result = engine.analyze([files[0]!, { name: 'screens/Home.json', text: JSON.stringify(screens) }]);
    expect(result.findings.map((finding) => `${finding.rule} ${finding.level}`).sort()).toEqual(['R1 REVIEW', 'R2 REVIEW']);
  });

  it('counts a node once across files, reports unreadable files and keeps decisions when targets change', () => {
    const files = project();
    const result = engine.analyze([...files, { ...files[1]!, name: 'screens.json' }, { name: 'broken.json', text: '{' }, { name: 'other.json', text: '{"a":1}' }]);
    expect(result.files.map((item) => item.status)).toEqual(['checked', 'checked', 'duplicate', 'error', 'skip']);
    expect(result.targets.filter((target) => target.duplicate)).toHaveLength(1);
    const withRaw = project([{ ...text('s:4', 'Title'), styles: {} }]);
    const keys = engine.analyze(withRaw).findings.map((finding) => finding.key);
    expect(engine.analyze(withRaw, { exclude: new Set(['c:1']) }).findings.map((finding) => finding.key)).toEqual(keys);
    expect(engine.analyze(withRaw, { exclude: new Set(['s:1']) }).findings).toEqual([]);
  });

  it('writes reviewer checks and notes into markdown without breaking tables', () => {
    const result = engine.analyze(project([{ ...text('s:4', 'A | <b>'), styles: {} }]));
    const md = engine.toMarkdown(result, { reviewed: new Set(), checked: new Set(['R1-0']), notes: { 'R1-0': '루트는 고정 폭 | 의도' } }, { time: 'T', source: 'S' });
    expect(md).toContain('**전체 판정: 불통과**');
    expect(md).toContain('- [x] 화면 루트');
    expect(md).toContain('메모: 루트는 고정 폭 | 의도');
    expect(md).toContain('A \\| &lt;b>');
    expect(md).toMatch(/## 검사 범위[\s\S]*\| 포함 \| screens\/Home\.json \| Home `s:1`/);
  });
});
