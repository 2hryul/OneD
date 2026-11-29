import { describe, expect, it } from 'vitest';
import { deltaExport, diffImport, mergeRevision } from '../src/importDiff';
import { exportTsx, MANIFEST_PATH, type ExportManifest } from '../src/export';
import type { DesignDocument, DesignNode, Page } from '../src/model';

const node = (id: string, patch: Partial<DesignNode> = {}): DesignNode =>
  ({ id, type: 'rectangle', name: id, parentId: 'root', x: 10, y: 10, width: 100, height: 40, transform: [1, 0, 0, 1, 0, 0], fills: [{ type: 'solid', color: '#336699' }], ...patch });

/** Figma에서 가져온 화면 하나(제목, 버튼, 사진). patch로 수정본을 만든다. */
function screen(patch: Record<string, Partial<DesignNode> | null> = {}, extra: DesignNode[] = [], rootPatch: Partial<DesignNode> = {}): Page {
  const base: DesignNode[] = [
    node('title', { type: 'text', name: 'Title', text: 'Welcome', fontSize: 24, x: 20, y: 20 }),
    node('cta', { name: 'Button', x: 20, y: 80 }),
    node('photo', { name: 'Photo', x: 20, y: 140, fills: [{ type: 'image', assetId: 'abc123', fit: 'fill' }] })
  ];
  const kids = [...base, ...extra].filter((kid) => patch[kid.id] !== null).map((kid) => ({ ...kid, ...(patch[kid.id] ?? {}) }));
  const root = node('root', { type: 'frame', name: 'Home', parentId: null, x: 0, y: 0, width: 400, height: 300, children: kids.map((kid) => kid.id), ...rootPatch });
  return { id: 'p', name: 'P', children: ['root'], objects: Object.fromEntries([root, ...kids].map((item) => [item.id, item])) };
}
const docOf = (page: Page): DesignDocument => ({ version: 5, name: 'Doc', components: {}, tokens: {}, pages: [page] }) as unknown as DesignDocument;

describe('re-import diff', () => {
  it('finds no change when the same frame is imported again', () => {
    expect(diffImport(screen(), screen(), 'root')).toMatchObject({ total: 0, added: [], removed: [], changed: [] });
  });

  it('reports one text change and one color change as two changes with their kinds', () => {
    const diff = diffImport(screen(), screen({ title: { text: 'Welcome back' }, cta: { fills: [{ type: 'solid', color: '#ff6633' }] } }), 'root')!;
    expect(diff.total).toBe(2);
    expect(diff.changed).toEqual([{ id: 'title', name: 'Title', kinds: ['text'] }, { id: 'cta', name: 'Button', kinds: ['style'] }]);
  });

  it('tells added, removed, moved and resized elements apart', () => {
    const diff = diffImport(screen(), screen({ photo: null, cta: { x: 60, width: 160 } }, [node('badge', { name: 'Badge' })]), 'root')!;
    expect(diff.added.map((change) => change.id)).toEqual(['badge']);
    expect(diff.removed.map((change) => change.id)).toEqual(['photo']);
    expect(diff.changed).toEqual([{ id: 'cta', name: 'Button', kinds: ['moved', 'resized'] }]);
    // 루트 children 순서가 바뀐 것은 추가·삭제로 이미 드러나므로 루트는 바뀜으로 세지 않는다.
    expect(diff.total).toBe(3);
  });

  it('ignores editor-only values and treats a first import as no diff', () => {
    // 퍼블리셔가 정한 역할, 렌더 보조 값(글리프 윤곽), 0.01px 안의 좌표 차이는 변경이 아니다.
    const edited = screen({ cta: { role: 'button', locked: true }, title: { glyphs: { key: 'k', d: 'M0 0' }, x: 20.004 } });
    expect(diffImport(edited, screen(), 'root')!.total).toBe(0);
    expect(diffImport(screen(), screen(), 'missing')).toBeNull();
  });

  it('counts layer renames and z-order changes, which change the exported code', () => {
    const renamed = diffImport(screen(), screen({ cta: { name: 'Buy button' } }), 'root')!;
    expect(renamed.changed).toEqual([{ id: 'cta', name: 'Buy button', kinds: ['renamed'] }]);
    const swapped = screen();
    swapped.objects.root!.children = ['photo', 'cta', 'title'];
    expect(diffImport(screen(), swapped, 'root')!.changed).toEqual([{ id: 'root', name: 'Home', kinds: ['reordered'] }]);
  });

  it('does not count moving the frame itself on the canvas', () => {
    expect(diffImport(screen({}, [], { x: 800, y: 300 }), screen(), 'root')!.total).toBe(0);
  });

  it('treats a frame that shares only its id as a different design, not a revision', () => {
    // 다른 Figma 파일의 프레임도 1:2 같은 id를 쓴다. 짝이 있는 요소가 절반이 안 되면 수정본이 아니다.
    const other = screen({ title: null, cta: null, photo: null }, [node('a', { name: 'A' }), node('b', { name: 'B' }), node('c', { name: 'C' })]);
    expect(diffImport(screen(), other, 'root')).toBeNull();
  });

  it('applies only the frame: keeps the document name, other pages, outside nodes, frame position and editor-only values', () => {
    const current = docOf(screen({ cta: { role: 'button', locked: true, interactions: [{ trigger: 'click', action: { type: 'open-url', url: 'https://example.com/' } }] } }, [], { x: 800 }));
    current.name = 'My project';
    current.pages[0]!.objects.note = node('note', { name: 'Note', parentId: null });
    current.pages[0]!.children.push('note');
    current.pages.push({ id: 'mine', name: 'My notes', children: ['memo'], objects: { memo: node('memo', { parentId: null, role: 'section' }) } });
    const revision = docOf(screen({ cta: { fills: [{ type: 'solid', color: '#ff6633' }] }, photo: null }));
    const merged = mergeRevision(current, revision, 'root');
    expect(merged.name).toBe('My project');
    expect(merged.pages.map((page) => page.name)).toEqual(['P', 'My notes']);
    expect(merged.pages[0]!.objects.note).toBeDefined();
    expect(merged.pages[0]!.objects.photo).toBeUndefined();
    expect(merged.pages[0]!.objects.root).toMatchObject({ x: 800, children: ['title', 'cta'] });
    expect(merged.pages[0]!.objects.cta).toMatchObject({ role: 'button', locked: true, interactions: [{ trigger: 'click' }], fills: [{ type: 'solid', color: '#ff6633' }] });
    // 원본 문서들은 그대로다.
    expect(revision.pages[0]!.objects.cta!.role).toBeUndefined();
    expect(current.pages[0]!.objects.photo).toBeDefined();
  });

  it('replaces imported main components one by one and keeps other mains on the components page', () => {
    const mainsPage = (ids: string[], color: string): Page => ({ id: 'components', name: 'Components', children: ids, objects: Object.fromEntries(ids.map((id) => [id, node(id, { parentId: null, fills: [{ type: 'solid', color }] })])) });
    const current = docOf(screen());
    current.pages.push(mainsPage(['main:1', 'main:other'], '#111111'));
    const revision = docOf(screen());
    revision.pages.push(mainsPage(['main:1', 'main:2'], '#222222'));
    const merged = mergeRevision(current, revision, 'root');
    const page = merged.pages.find((item) => item.id === 'components')!;
    expect(page.children).toEqual(['main:1', 'main:other', 'main:2']);
    expect(page.objects['main:1']!.fills).toEqual([{ type: 'solid', color: '#222222' }]);
    expect(page.objects['main:other']!.fills).toEqual([{ type: 'solid', color: '#111111' }]);
  });
});

describe('export manifest and changed-files zip', () => {
  const exportOf = (page: Page) => exportTsx(docOf(page), 'p', 'root', { assetFile: (id) => `${id}.png` });

  it('writes a manifest of file hashes, asset files and node classes, and marks generated files', () => {
    const { files } = exportOf(screen());
    const manifest = JSON.parse(files.find((file) => file.path === MANIFEST_PATH)!.data) as ExportManifest;
    expect(manifest.root).toBe('root');
    expect(Object.keys(manifest.files).sort()).toEqual(['Home.css', 'Home.tsx', 'tokens.css'].filter((path) => files.some((file) => file.path === path)).sort());
    expect(manifest.assets).toEqual({ 'assets/photo-abc123.png': 'abc123' });
    expect(manifest.nodes.title).toEqual({ file: 'Home.tsx', className: 'home__title' });
    expect(manifest.nodes.root).toEqual({ file: 'Home.tsx', className: 'home' });
    expect(files.find((file) => file.path === 'Home.tsx')!.data.startsWith('// Canvas Studio가 만든 파일입니다.')).toBe(true);
    expect(files.find((file) => file.path === 'Home.css')!.data.startsWith('/* Canvas Studio가 만든 파일입니다.')).toBe(true);
  });

  it('puts only changed files and the manifest in the changed-files zip', () => {
    const first = exportOf(screen());
    const previous = JSON.parse(first.files.find((file) => file.path === MANIFEST_PATH)!.data) as ExportManifest;
    // 같은 디자인이면 대응표만 담는다.
    expect(deltaExport(previous, first.files, MANIFEST_PATH)).toEqual({ files: [first.files.find((file) => file.path === MANIFEST_PATH)!], assets: [], removed: [] });
    // 색 하나를 바꾸면 CSS만 바뀐다. 글자 하나를 바꾸면 TSX만 바뀐다(글자는 TSX의 기본값).
    const colored = exportOf(screen({ cta: { fills: [{ type: 'solid', color: '#ff6633' }] } }));
    expect(deltaExport(previous, colored.files, MANIFEST_PATH).files.map((file) => file.path)).toEqual(['Home.css', MANIFEST_PATH]);
    const retitled = exportOf(screen({ title: { text: 'Welcome back' } }));
    expect(deltaExport(previous, retitled.files, MANIFEST_PATH).files.map((file) => file.path)).toEqual(['Home.tsx', MANIFEST_PATH]);
    // 그림을 바꾸면 새 그림 파일을 담고, 이전 그림은 지울 파일로 알린다.
    const swapped = exportOf(screen({ photo: { fills: [{ type: 'image', assetId: 'def456', fit: 'fill' }] } }));
    expect(deltaExport(previous, swapped.files, MANIFEST_PATH)).toMatchObject({ assets: ['assets/photo-def456.png'], removed: ['assets/photo-abc123.png'] });
  });
});
