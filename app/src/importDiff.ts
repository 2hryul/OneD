import { walkPage, type DesignDocument, type DesignNode, type Page } from './model';

/**
 * 같은 Figma 프레임을 다시 가져왔을 때 지금 문서와의 차이. Figma 노드 id(가져오기가 그대로 쓴다)로 짝을 짓는다.
 * 바뀐 요소마다 무엇이 바뀌었는지(위치·크기·스타일·글자·이름·쌓임 순서)를 모은다.
 */
export type ChangeKind = 'moved' | 'resized' | 'style' | 'text' | 'renamed' | 'reordered';
export interface NodeChange { id: string; name: string; kinds: ChangeKind[] }
export interface ImportDiff { rootId: string; added: NodeChange[]; removed: NodeChange[]; changed: NodeChange[]; total: number }

/** 비교할 속성 묶음. 편집기에서만 정하는 값(역할, 잠금, 프로토타입)과 렌더 보조 값(글리프 윤곽)은 보지 않는다. 쌓임 순서는 따로 본다. */
const KINDS: Record<Exclude<ChangeKind, 'reordered'>, readonly (keyof DesignNode)[]> = {
  moved: ['x', 'y', 'transform', 'parentId'],
  resized: ['width', 'height'],
  style: ['fills', 'strokes', 'effects', 'opacity', 'radius', 'fontSize', 'fontFamily', 'fontWeight', 'lineHeight', 'letterSpacing', 'textAlign', 'verticalAlign',
    'textCase', 'textDecoration', 'paragraphs', 'hidden', 'layout', 'item', 'constraints', 'vectorPaths', 'path', 'boolOp', 'mask', 'clipContent', 'viewBox', 'fillRule'],
  text: ['text', 'spans'],
  renamed: ['name']
};

/** 퍼블리셔가 편집기에서 정해 두고, 다시 가져와도 지켜야 하는 값. Figma 파일에는 없다. */
const LOCAL_KEYS = ['role', 'locked', 'interactions'] as const satisfies readonly (keyof DesignNode)[];

/** 프레임 자리(캔버스 위 위치와 부모)는 퍼블리셔가 옮길 수 있어 비교하지 않고 반영할 때도 지킨다. */
const ROOT_PLACEMENT = ['x', 'y', 'transform', 'parentId'] as const satisfies readonly (keyof DesignNode)[];

/**
 * 같은 node id라도 요소의 절반 넘게 짝이 없으면 다른 디자인으로 본다. 1:2 같은 id는 Figma 파일마다 흔해서,
 * id만 보면 다른 파일의 프레임을 수정본으로 착각하고 퍼블리셔가 정한 역할을 엉뚱한 요소에 옮긴다.
 */
const MIN_SHARED = 0.5;

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 0.01;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => same(item, b[index]));
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every((key) => same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
  }
  return false;
}

/** 두 쪽에 다 있는 자식들의 순서가 다른지. 추가·삭제로 생긴 자리 이동은 이미 추가·삭제로 드러나므로 세지 않는다. */
function reordered(before: DesignNode, after: DesignNode, shared: (id: string) => boolean): boolean {
  const order = (node: DesignNode): string[] => (node.children ?? []).filter(shared);
  return !same(order(before), order(after));
}

/**
 * 두 페이지에서 rootId 아래 요소들을 비교한다. 지금 문서에 root가 없거나(처음 가져오기),
 * 짝이 있는 요소가 절반이 안 되면(같은 id의 다른 디자인) null이다.
 */
export function diffImport(before: Page, after: Page, rootId: string): ImportDiff | null {
  if (!before.objects[rootId] || !after.objects[rootId]) return null;
  const old = new Map(walkPage(before, [rootId]).map((node) => [node.id, node]));
  const next = new Map(walkPage(after, [rootId]).map((node) => [node.id, node]));
  const sharedCount = [...next.keys()].filter((id) => old.has(id)).length;
  if (sharedCount / Math.max(old.size, next.size) < MIN_SHARED) return null;
  const shared = (id: string): boolean => old.has(id) && next.has(id);
  const diff: ImportDiff = { rootId, added: [], removed: [], changed: [], total: 0 };
  for (const [id, node] of next) {
    const prev = old.get(id);
    if (!prev) { diff.added.push({ id, name: node.name, kinds: [] }); continue; }
    const ignored: readonly string[] = id === rootId ? ROOT_PLACEMENT : [];
    const kinds: ChangeKind[] = (Object.keys(KINDS) as Array<keyof typeof KINDS>).filter((kind) => KINDS[kind].some((key) => !ignored.includes(key) && !same(prev[key], node[key])));
    if (reordered(prev, node, shared)) kinds.push('reordered');
    if (kinds.length) diff.changed.push({ id, name: node.name, kinds });
  }
  for (const [id, node] of old) if (!next.has(id)) diff.removed.push({ id, name: node.name, kinds: [] });
  diff.total = diff.added.length + diff.removed.length + diff.changed.length;
  return diff;
}

/** 지금 문서에서 다시 가져온 프레임이 있는 페이지. */
export function pageWith(doc: DesignDocument, rootId: string): Page | undefined {
  return doc.pages.find((page) => page.objects[rootId]);
}

function localValues(doc: DesignDocument): Map<string, Partial<DesignNode>> {
  const local = new Map<string, Partial<DesignNode>>();
  for (const page of doc.pages) {
    for (const node of Object.values(page.objects)) {
      const kept = Object.fromEntries(LOCAL_KEYS.filter((key) => node[key] !== undefined).map((key) => [key, node[key]]));
      if (Object.keys(kept).length) local.set(node.id, kept);
    }
  }
  return local;
}

/** page의 rootId 아래를 source의 같은 트리로 바꾼다. 지운 요소는 빠지고, 남는 요소는 local 값(역할·잠금·프로토타입)을 지킨다. */
function replaceSubtree(page: Page, source: Page, rootId: string, local: Map<string, Partial<DesignNode>>, keepPlacement: boolean): Page {
  const drop = new Set(walkPage(page, [rootId]).map((node) => node.id));
  const objects = Object.fromEntries(Object.entries(page.objects).filter(([id]) => !drop.has(id)));
  const oldRoot = page.objects[rootId];
  for (const node of walkPage(source, [rootId])) {
    const placement = keepPlacement && node.id === rootId && oldRoot ? Object.fromEntries(ROOT_PLACEMENT.map((key) => [key, oldRoot[key]])) : {};
    objects[node.id] = { ...node, ...local.get(node.id), ...placement } as DesignNode;
  }
  const children = page.children.includes(rootId) || oldRoot ? page.children : [...page.children, rootId];
  return { ...page, children, objects };
}

/**
 * 비교한 수정본을 지금 문서에 반영한다. 바뀌는 것은 비교 창이 센 프레임 트리와, 가져온 문서가 함께 가져온 메인 컴포넌트뿐이다.
 * 문서 이름, 다른 페이지, 프레임 밖 요소, 프레임 자리, 퍼블리셔가 정한 역할·잠금·프로토타입은 그대로 남는다. 원본 문서들은 바꾸지 않는다.
 */
export function mergeRevision(current: DesignDocument, imported: DesignDocument, rootId: string): DesignDocument {
  const target = pageWith(current, rootId);
  const source = pageWith(imported, rootId);
  if (!target || !source) throw new Error(`[mergeRevision] 프레임 ${rootId}가 두 문서에 모두 있어야 합니다.`);
  const local = localValues(current);
  const pages = current.pages.map((page) => page.id === target.id ? replaceSubtree(page, source, rootId, local, true) : page);
  // 가져온 문서의 다른 페이지(메인 컴포넌트)는 같은 id의 페이지에 메인 단위로 바꿔 넣는다. 없으면 페이지를 더한다.
  for (const extra of imported.pages.filter((page) => page !== source)) {
    const index = pages.findIndex((page) => page.id === extra.id);
    if (index < 0) { pages.push(extra); continue; }
    pages[index] = extra.children.reduce((page, mainId) => replaceSubtree(page, extra, mainId, local, false), pages[index]!);
  }
  return { ...current, pages, components: { ...current.components, ...imported.components }, tokens: { ...current.tokens, ...imported.tokens } };
}

/** 변경분 zip에 담을 것. files는 바뀌었거나 새로 생긴 파일과 대응표, assets는 새로 쓰는 그림 파일 경로, removed는 이제 쓰지 않는 파일이다. */
export interface DeltaExport { files: Array<{ path: string; data: string }>; assets: string[]; removed: string[] }

/**
 * 이전에 내보낸 대응표(previous)와 지금 내보낸 파일들을 견주어 변경분만 고른다. 대응표는 늘 담는다(다음 비교의 기준이 된다).
 * 그림 파일 이름에는 내용 해시가 들어 있어, 이름이 같으면 같은 그림이다.
 */
export function deltaExport(previous: ExportManifestLike, files: ReadonlyArray<{ path: string; data: string }>, manifestPath: string): DeltaExport {
  const current = JSON.parse(files.find((file) => file.path === manifestPath)?.data ?? '{}') as Partial<ExportManifestLike>;
  const now = current.files ?? {};
  const changed = files.filter((file) => file.path !== manifestPath && previous.files[file.path] !== now[file.path]);
  const removed = [...Object.keys(previous.files), ...Object.keys(previous.assets)].filter((path) => !(path in now) && !(path in (current.assets ?? {})));
  const assets = Object.keys(current.assets ?? {}).filter((path) => !(path in previous.assets));
  const manifest = files.find((file) => file.path === manifestPath);
  return { files: [...changed, ...(manifest ? [manifest] : [])], assets, removed };
}

/** 대응표에서 비교에 쓰는 부분(export.ts의 ExportManifest와 같은 모양). */
export interface ExportManifestLike { root: string; files: Record<string, string>; assets: Record<string, string> }
