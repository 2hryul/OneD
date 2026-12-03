import type { FigDocument, FigNode, FigPaint } from 'openfig-core';
import { applyPoint, invert, multiply } from './geometry.ts';
import type { Matrix } from './model.ts';
import type { FigFrameEntry } from './figmaImport.ts';

/**
 * Figma REST API로 프레임을 받아 `.fig`(kiwi) 노드 모양으로 바꾼다. 바꾼 문서는 `.fig` 가져오기와 같은 변환기(importFigNode)를 거친다.
 * 브라우저가 api.figma.com을 직접 부른다(CORS 허용). 토큰과 디자인은 사용자 브라우저와 Figma 사이에서만 오간다.
 */

const API = 'https://api.figma.com/v1';

export interface FigmaLink { fileKey: string; nodeId: string | null }

/**
 * Figma 링크에서 파일 키와 node-id를 읽는다. design·file·proto·board 주소와 브랜치 주소(/branch/<키>)를 받는다.
 * 주소의 node-id는 `1-2`(새 형식)나 `1:2`(예전 형식)다. 링크가 아니면 null.
 */
export function parseFigmaLink(input: string): FigmaLink | null {
  let url: URL;
  try { url = new URL(input.trim()); } catch { return null; }
  if (!/(^|\.)figma\.com$/.test(url.hostname)) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  const kind = parts.findIndex((part) => ['design', 'file', 'proto', 'board'].includes(part));
  if (kind < 0 || !parts[kind + 1]) return null;
  const branch = parts.indexOf('branch');
  const fileKey = branch > kind && parts[branch + 1] ? parts[branch + 1]! : parts[kind + 1]!;
  const raw = url.searchParams.get('node-id');
  const nodeId = raw && /^\d+[-:]\d+$/.test(raw) ? raw.replace('-', ':') : null;
  return { fileKey, nodeId };
}

/** 사람이 고칠 수 있는 이유를 담은 API 오류. status 0은 네트워크 오류다. */
/** 기다릴 시간(초)을 사람이 읽는 말로. 396317 → "약 4일 14시간", 90 → "1분 30초", 30 → "30초". */
export function waitText(seconds: number): string {
  const total = Math.ceil(seconds);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const rest = total % 60;
  // 하루가 넘으면 분·초는 의미가 없어 일·시간만, 한 시간이 넘으면 시간·분만 쓴다.
  if (days) return `약 ${days}일${hours ? ` ${hours}시간` : ''}`;
  if (hours) return `약 ${hours}시간${minutes ? ` ${minutes}분` : ''}`;
  if (minutes) return `${minutes}분${rest ? ` ${rest}초` : ''}`;
  return `${rest}초`;
}

export class FigmaApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<Pick<Response, 'ok' | 'status' | 'headers' | 'json' | 'arrayBuffer'>>;

async function getJson<T>(fetcher: Fetch, path: string, token: string): Promise<T> {
  let response: Awaited<ReturnType<Fetch>>;
  try { response = await fetcher(`${API}${path}`, { headers: { 'X-Figma-Token': token } }); }
  catch (error) { throw new FigmaApiError(`Figma에 연결하지 못했습니다. 네트워크와 방화벽을 확인하세요 (${error instanceof Error ? error.message : String(error)}).`, 0); }
  if (response.ok) return response.json() as Promise<T>;
  const body = await response.json().catch(() => ({})) as { err?: string; message?: string };
  const detail = body.err ?? body.message ?? '';
  if (response.status === 403) throw new FigmaApiError(`토큰이 틀렸거나 이 파일을 볼 권한이 없습니다. Figma 설정에서 만든 개인 토큰(file_content:read 권한)인지, 파일 공유 대상에 내 계정이 있는지 확인하세요.${detail ? ` (${detail})` : ''}`, 403);
  if (response.status === 404) throw new FigmaApiError(`파일을 찾지 못했습니다. 링크가 맞는지 확인하세요.${detail ? ` (${detail})` : ''}`, 404);
  if (response.status === 429) {
    const wait = Number(response.headers.get('Retry-After'));
    throw new FigmaApiError(`Figma 요청 한도를 넘었습니다. ${Number.isFinite(wait) && wait > 0 ? `${waitText(wait)} 뒤` : '잠시 뒤'} 다시 시도하세요.`, 429);
  }
  throw new FigmaApiError(`Figma API 오류 ${response.status}${detail ? ` - ${detail}` : ''}`, response.status);
}

/** REST 노드 중 어댑터가 읽는 부분. 나머지 필드는 무시한다. */
export interface RestNode {
  id: string; name: string; type: string; visible?: boolean; children?: RestNode[];
  size?: { x: number; y: number }; relativeTransform?: number[][]; absoluteBoundingBox?: { x: number; y: number; width: number; height: number } | null;
  fills?: RestPaint[]; strokes?: RestPaint[]; strokeWeight?: number; strokeAlign?: string; strokeDashes?: number[]; opacity?: number; effects?: RestEffect[];
  cornerRadius?: number; rectangleCornerRadii?: number[]; clipsContent?: boolean; isMask?: boolean; scrollBehavior?: string;
  layoutMode?: string; itemSpacing?: number; counterAxisSpacing?: number; paddingLeft?: number; paddingRight?: number; paddingTop?: number; paddingBottom?: number;
  primaryAxisAlignItems?: string; counterAxisAlignItems?: string; primaryAxisSizingMode?: string; counterAxisSizingMode?: string; layoutWrap?: string; strokesIncludedInLayout?: boolean;
  layoutAlign?: string; layoutGrow?: number; layoutPositioning?: string; layoutSizingHorizontal?: string; layoutSizingVertical?: string;
  minWidth?: number | null; maxWidth?: number | null; minHeight?: number | null; maxHeight?: number | null;
  constraints?: { horizontal?: string; vertical?: string };
  characters?: string; style?: RestTypeStyle; characterStyleOverrides?: number[]; styleOverrideTable?: Record<string, RestTypeStyle>;
  lineTypes?: string[]; lineIndentations?: number[];
  fillGeometry?: RestPath[]; strokeGeometry?: RestPath[];
  componentId?: string; styles?: Record<string, string>;
  /** 프로토타입 연결. transitionNodeID는 예전 형식(클릭하면 그 화면으로)이다. */
  interactions?: RestInteraction[]; transitionNodeID?: string | null;
}
interface RestInteraction { trigger?: { type?: string; timeout?: number } | null; actions?: Array<{ type?: string; destinationId?: string | null; navigation?: string; url?: string } | null> | null }
interface RestPath { path: string; windingRule?: string }
interface RestColor { r: number; g: number; b: number; a: number }
interface RestPaint {
  type: string; visible?: boolean; opacity?: number; color?: RestColor; boundVariables?: { color?: { id?: string } };
  gradientHandlePositions?: Array<{ x: number; y: number }>; gradientStops?: Array<{ position: number; color: RestColor }>;
  scaleMode?: string; imageRef?: string | null; imageTransform?: number[][]; filters?: Record<string, number>;
}
interface RestEffect { type: string; visible?: boolean; radius?: number; color?: RestColor; offset?: { x: number; y: number }; spread?: number }
interface RestTypeStyle {
  fontFamily?: string; fontWeight?: number; italic?: boolean; fontSize?: number; textAlignHorizontal?: string; textAlignVertical?: string;
  letterSpacing?: number; lineHeightPx?: number; lineHeightPercentFontSize?: number; lineHeightUnit?: string; textAutoResize?: string; textDecoration?: string; textCase?: string; fills?: RestPaint[];
}
interface RestComponentMeta { key?: string; name?: string; componentSetId?: string; remote?: boolean }
interface RestStyleMeta { key: string; name: string; styleType: string }
export interface RestNodeEntry { document: RestNode; components?: Record<string, RestComponentMeta>; componentSets?: Record<string, { key?: string; name?: string }>; styles?: Record<string, RestStyleMeta> }
export interface RestNodesResponse { name?: string; nodes: Record<string, RestNodeEntry | null> }

/** 파일의 페이지 맨 위 프레임 목록. 링크에 node-id가 없을 때 고르게 한다. */
export async function listFigmaFrames(link: FigmaLink, token: string, fetcher: Fetch = fetch): Promise<{ name: string; frames: FigFrameEntry[] }> {
  // 섹션 안 프레임까지 보려면 페이지 아래 두 단계가 필요하다(.fig 목록과 같게 섹션 대신 그 안의 프레임을 보여 준다).
  const file = await getJson<{ name: string; document: RestNode }>(fetcher, `/files/${encodeURIComponent(link.fileKey)}?depth=3`, token);
  return { name: file.name, frames: (file.document.children ?? []).flatMap(pageFrames) };
}
const FRAME_LIKE = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'GROUP']);

/** 페이지(CANVAS) 하나의 맨 위 프레임과 섹션 바로 아래 프레임. page 노드는 자식 두 단계까지 받아 와야 한다. */
function pageFrames(page: RestNode): FigFrameEntry[] {
  const frames: FigFrameEntry[] = [];
  const add = (node: RestNode): void => {
    const box = node.absoluteBoundingBox;
    if (box && FRAME_LIKE.has(node.type)) frames.push({ id: node.id, name: node.name || node.id, page: page.name, width: Math.round(box.width), height: Math.round(box.height), type: node.type });
  };
  for (const top of page.children ?? []) {
    if (top.type === 'SECTION') (top.children ?? []).forEach(add);
    else add(top);
  }
  return frames;
}

/** 링크의 node-id가 프레임이 아니라 페이지일 때. 그 페이지의 프레임 목록을 담아 고르게 한다. */
export class FigmaPageLinkError extends FigmaApiError {
  readonly frames: FigFrameEntry[];
  constructor(pageName: string, frames: FigFrameEntry[]) {
    super(frames.length
      ? `링크가 '${pageName}' 페이지를 가리킵니다. 가져올 프레임을 고르세요.`
      : `링크가 '${pageName}' 페이지를 가리키는데, 페이지 맨 위에 프레임이 없습니다. 가져올 노드를 Figma에서 고르고 링크를 복사하세요.`, 400);
    this.frames = frames;
  }
}

export interface FetchProgress { (message: string): void }

/**
 * 프레임 하나와 그 인스턴스가 쓰는 컴포넌트(세트), 그림을 받아 kiwi 모양 문서로 만든다.
 * 컴포넌트 안의 인스턴스가 쓰는 컴포넌트도 3단계까지 따라간다. 다른 파일(라이브러리)의 컴포넌트는 이 파일에 없어 받지 않는다.
 */
export async function fetchFigmaFrame(link: FigmaLink & { nodeId: string }, token: string, fetcher: Fetch = fetch, progress: FetchProgress = () => undefined): Promise<{ fig: FigDocument; fileName: string; missingImages: number }> {
  const key = encodeURIComponent(link.fileKey);
  const nodes = (ids: string[]): Promise<RestNodesResponse> => getJson<RestNodesResponse>(fetcher, `/files/${key}/nodes?ids=${ids.map(encodeURIComponent).join(',')}&geometry=paths`, token);
  // 페이지 링크(node-id가 CANVAS)를 geometry까지 받으면 페이지 전체를 내려받게 되고, 크기 없는 루트로 들어온다.
  // 자식 두 단계만 가볍게 먼저 받아 페이지면 프레임 목록을 돌려준다.
  progress('링크 확인 중');
  const probe = (await getJson<RestNodesResponse>(fetcher, `/files/${key}/nodes?ids=${encodeURIComponent(link.nodeId)}&depth=2`, token)).nodes[link.nodeId];
  if (!probe) throw new FigmaApiError(`이 파일에 노드 ${link.nodeId}가 없습니다. 링크의 node-id를 확인하세요.`, 404);
  if (probe.document.type === 'CANVAS') throw new FigmaPageLinkError(probe.document.name, pageFrames(probe.document));
  progress('프레임 읽는 중');
  const first = await nodes([link.nodeId]);
  if (!first.nodes[link.nodeId]) throw new FigmaApiError(`이 파일에 노드 ${link.nodeId}가 없습니다. 링크의 node-id를 확인하세요.`, 404);
  const responses = [first];
  const have = new Set(collectIds(first));
  for (let depth = 0; depth < 3; depth++) {
    const wanted = mainsToFetch(responses, have);
    if (!wanted.length) break;
    progress(`컴포넌트 ${wanted.length}개 읽는 중`);
    const more = await nodes(wanted);
    responses.push(more);
    for (const id of collectIds(more)) have.add(id);
    for (const id of wanted) have.add(id);
  }
  const refs = imageRefs(responses);
  const images = new Map<string, Uint8Array>();
  if (refs.length) {
    progress(`그림 ${refs.length}개 주소 받는 중`);
    const urls = (await getJson<{ meta?: { images?: Record<string, string | null> } }>(fetcher, `/files/${key}/images`, token)).meta?.images ?? {};
    let done = 0;
    await mapLimit(refs, 6, async (ref) => {
      const url = urls[ref];
      if (!url) return;
      try {
        const response = await fetcher(url);
        if (response.ok) images.set(ref, new Uint8Array(await response.arrayBuffer()));
      } catch { /* 받지 못한 그림은 변환기가 image-missing으로 보고한다 */ }
      progress(`그림 ${++done}/${refs.length}개 받는 중`);
    });
  }
  return { fig: restToFig(responses, images), fileName: first.name ?? link.fileKey, missingImages: refs.length - images.size };
}

async function mapLimit<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) await work(items[next++]!); }));
}

function* walkRest(node: RestNode): Generator<RestNode> {
  yield node;
  for (const child of node.children ?? []) yield* walkRest(child);
}

function collectIds(response: RestNodesResponse): string[] {
  return Object.values(response.nodes).flatMap((entry) => entry ? [...walkRest(entry.document)].map((node) => node.id) : []);
}

/** 받은 트리의 인스턴스가 쓰는데 아직 받지 않은 메인. variant면 세트 전체를 받는다(다른 상태로 바꾸고 상태 CSS를 만들려면 세트가 필요하다). */
function mainsToFetch(responses: RestNodesResponse[], have: Set<string>): string[] {
  const wanted = new Set<string>();
  for (const response of responses) {
    for (const entry of Object.values(response.nodes)) {
      if (!entry) continue;
      for (const node of walkRest(entry.document)) {
        if (node.type !== 'INSTANCE' || !node.componentId) continue;
        const meta = entry.components?.[node.componentId];
        if (meta?.remote) continue;
        const target = meta?.componentSetId ?? node.componentId;
        if (!have.has(target) && !have.has(node.componentId)) wanted.add(target);
      }
    }
  }
  return [...wanted];
}

function imageRefs(responses: RestNodesResponse[]): string[] {
  const refs = new Set<string>();
  for (const response of responses) {
    for (const entry of Object.values(response.nodes)) {
      if (!entry) continue;
      for (const node of walkRest(entry.document)) for (const paint of node.fills ?? []) if (paint.type === 'IMAGE' && paint.imageRef) refs.add(paint.imageRef);
    }
  }
  return [...refs];
}

/* ---------- REST → kiwi 어댑터 ---------- */

/** REST id를 kiwi guid로. 인스턴스 안 노드 id("I1:2;3:4")도 그대로 문자열 id가 되도록 마지막 ':'에서 나눈다. */
function guidOf(id: string): { sessionID: number; localID: number } {
  const at = id.lastIndexOf(':');
  return { sessionID: id.slice(0, at) as unknown as number, localID: id.slice(at + 1) as unknown as number };
}

const toMatrix = (rows: number[][] | undefined): Matrix | null => rows && rows.length >= 2 ? [rows[0]![0]!, rows[1]![0]!, rows[0]![1]!, rows[1]![1]!, rows[0]![2]!, rows[1]![2]!] : null;
const kiwiTransform = (m: Matrix) => ({ m00: m[0], m01: m[2], m02: m[4], m10: m[1], m11: m[3], m12: m[5] });

const KIWI_TYPE: Record<string, string> = { COMPONENT: 'SYMBOL', COMPONENT_SET: 'FRAME', GROUP: 'FRAME', SECTION: 'FRAME' };
const ADAPTED = new Set(['FRAME', 'GROUP', 'SECTION', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'RECTANGLE', 'ELLIPSE', 'TEXT', 'VECTOR', 'LINE', 'STAR', 'REGULAR_POLYGON', 'BOOLEAN_OPERATION']);
const VECTOR_TYPES = new Set(['VECTOR', 'LINE', 'STAR', 'REGULAR_POLYGON', 'BOOLEAN_OPERATION']);
const H_CONSTRAINT: Record<string, string> = { LEFT: 'MIN', RIGHT: 'MAX', CENTER: 'CENTER', LEFT_RIGHT: 'STRETCH', SCALE: 'SCALE' };
const V_CONSTRAINT: Record<string, string> = { TOP: 'MIN', BOTTOM: 'MAX', CENTER: 'CENTER', TOP_BOTTOM: 'STRETCH', SCALE: 'SCALE' };
const EFFECT_TYPE: Record<string, string> = { LAYER_BLUR: 'FOREGROUND_BLUR' };
const WEIGHT_NAME: Record<number, string> = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' };
const FILTER_KEYS: Record<string, string> = { exposure: 'exposure', contrast: 'contrast', saturation: 'vibrance', temperature: 'temperature', tint: 'tint', highlights: 'highlights', shadows: 'shadows' };

/** variables: 변수 id → 받은 응답 안에서 그 변수에 묶인 단색 칠의 가장 많은 색(변수 값 대신 쓴다). */
interface AdaptContext { nodes: FigNode[]; adapted: Set<string>; styles: Map<string, FigNode>; styleMeta: Record<string, RestStyleMeta>; variables: Map<string, RestColor> }

/**
 * REST 응답들을 kiwi 모양 문서로 바꾼다. 같은 노드가 여러 응답에 있으면 처음 것만 쓴다.
 * 위치는 노드마다 페이지 기준 행렬을 구한 뒤 kiwi 부모 기준으로 바꿔 담는다.
 */
const colorKey = (color: RestColor): string => [color.r, color.g, color.b, color.a ?? 1].map((value) => Math.round(value * 255)).join(',');

/**
 * REST 노드 응답에는 변수 값이 없고(변수 API는 Enterprise 전용) 칠마다 저장된 색만 있다. 저장된 색은 보통 변수 값과 같지만
 * 가끔 예전 값으로 남는다(new_test Confirm 제목: 변수 87:17에 묶인 칠 519개 중 518개가 남색, 1개만 흰색).
 * 같은 변수에 묶인 단색 칠의 색을 세어 가장 많은 색을 그 변수의 값으로 본다. 1등이 둘 이상이면 고르지 않는다.
 */
function variableColors(entries: readonly RestNodeEntry[]): Map<string, RestColor> {
  const votes = new Map<string, Map<string, { color: RestColor; count: number }>>();
  const seen = new Set<string>();
  for (const entry of entries) {
    for (const node of walkRest(entry.document)) {
      if (seen.has(node.id)) continue;
      seen.add(node.id);
      for (const item of [...(node.fills ?? []), ...(node.strokes ?? [])]) {
        const id = item.boundVariables?.color?.id;
        if (item.type !== 'SOLID' || !id || !item.color) continue;
        const tally = votes.get(id) ?? new Map<string, { color: RestColor; count: number }>();
        const key = colorKey(item.color);
        tally.set(key, { color: item.color, count: (tally.get(key)?.count ?? 0) + 1 });
        votes.set(id, tally);
      }
    }
  }
  const result = new Map<string, RestColor>();
  for (const [id, tally] of votes) {
    const ranked = [...tally.values()].sort((a, b) => b.count - a.count);
    if (ranked.length === 1 || ranked[0]!.count > ranked[1]!.count) result.set(id, ranked[0]!.color);
  }
  return result;
}

/** 변수에 묶인 단색 칠의 색이 그 변수의 다수 색과 다르면 다수 색으로 바꾸고, 가져오기 보고가 쓸 수 있게 노드에 남긴다. */
function withVariableColor(context: AdaptContext, kiwi: Record<string, unknown>, item: RestPaint): RestPaint {
  const id = item.boundVariables?.color?.id;
  const value = id ? context.variables.get(id) : undefined;
  if (item.type !== 'SOLID' || !id || !value || !item.color || colorKey(item.color) === colorKey(value)) return item;
  const hex = (color: RestColor): string => `#${[color.r, color.g, color.b].map((part) => Math.round(part * 255).toString(16).padStart(2, '0')).join('')}`;
  const fixes = (kiwi.restVariableFixes as Array<{ variable: string; from: string; to: string }> | undefined) ?? [];
  fixes.push({ variable: id, from: hex(item.color), to: hex(value) });
  kiwi.restVariableFixes = fixes;
  return { ...item, color: { ...value } };
}

export function restToFig(responses: readonly RestNodesResponse[], images: Map<string, Uint8Array> = new Map()): FigDocument {
  const entries = responses.flatMap((response) => Object.values(response.nodes).filter((entry): entry is RestNodeEntry => Boolean(entry)));
  const context: AdaptContext = { nodes: [], adapted: new Set(), styles: new Map(), styleMeta: {}, variables: variableColors(entries) };
  // 나중에 받은 컴포넌트 세트가 앞서 받은 노드(예: 링크한 variant)를 품고 있으면, 그 노드는 세트 안에서 한 번만 바꾼다.
  // 그래야 같은 노드가 두 번 들어가지 않고, variant가 세트에 속한다는 관계도 남는다.
  const nested = new Set(entries.flatMap((entry) => [...walkRest(entry.document)].slice(1).map((node) => node.id)));
  for (const entry of entries) {
    if (nested.has(entry.document.id) || context.adapted.has(entry.document.id)) continue;
    Object.assign(context.styleMeta, entry.styles ?? {});
    const { world, parentWorld } = rootWorld(entry.document);
    adapt(context, entry.document, null, world, parentWorld, null);
  }
  const nodes = [...context.nodes, ...context.styles.values()];
  const nodeMap = new Map(context.nodes.map((node) => [`${node.guid.sessionID}:${node.guid.localID}`, node]));
  const childrenMap = new Map<string, FigNode[]>();
  for (const node of context.nodes) {
    if (!node.parentIndex) continue;
    const parent = `${node.parentIndex.guid.sessionID}:${node.parentIndex.guid.localID}`;
    childrenMap.set(parent, [...(childrenMap.get(parent) ?? []), node]);
  }
  return { header: { prelude: 'figma-rest', version: 0 }, nodes, nodeMap, childrenMap, schema: null, compiledSchema: null, rawChunks: [], message: {}, images };
}

function boxMatrix(node: RestNode): Matrix {
  const box = node.absoluteBoundingBox;
  return [1, 0, 0, 1, box?.x ?? 0, box?.y ?? 0];
}

/**
 * 받은 트리 맨 위 노드의 페이지 기준 행렬과 그 부모의 행렬. relativeTransform은 부모 기준이라 섹션이나 프레임 안의 노드면
 * 페이지 기준인 absoluteBoundingBox와 어긋난다. 상자 중심이 absoluteBoundingBox 중심에 오도록 옮겨 페이지 기준으로 맞춘다.
 * 부모 행렬은 맨 위 노드가 그룹일 때 자식 좌표의 두 해석을 견주는 데 쓴다.
 */
function rootWorld(node: RestNode): { world: Matrix; parentWorld: Matrix } {
  const relative = toMatrix(node.relativeTransform);
  const box = node.absoluteBoundingBox;
  if (!relative) return { world: boxMatrix(node), parentWorld: [1, 0, 0, 1, 0, 0] };
  if (!box) return { world: relative, parentWorld: [1, 0, 0, 1, 0, 0] };
  const center = applyPoint(relative, { x: (node.size?.x ?? box.width) / 2, y: (node.size?.y ?? box.height) / 2 });
  const world: Matrix = [relative[0], relative[1], relative[2], relative[3], relative[4] + box.x + box.width / 2 - center.x, relative[5] + box.y + box.height / 2 - center.y];
  return { world, parentWorld: multiply(world, invert(relative)) };
}

/**
 * 노드 하나를 바꾸고 자식으로 내려간다. world는 이 노드의 페이지 기준 행렬, parentWorld는 kiwi 부모의 행렬이다.
 * coordWorld는 자식의 relativeTransform이 기준으로 삼을 수 있는 가장 가까운 비그룹 조상의 행렬이다.
 */
function adapt(context: AdaptContext, node: RestNode, parent: { rest: RestNode; kiwi: FigNode; index: number } | null, world: Matrix, coordWorld: Matrix, parentWorld: Matrix | null): void {
  if (context.adapted.has(node.id)) return;
  context.adapted.add(node.id);
  const width = node.size?.x ?? node.absoluteBoundingBox?.width ?? 0;
  const height = node.size?.y ?? node.absoluteBoundingBox?.height ?? 0;
  const local = parentWorld ? multiply(invert(parentWorld), world) : world;
  const kiwi = convert(context, node, parent?.rest ?? null, width, height);
  kiwi.transform = kiwiTransform(local);
  // kiwi는 순서 문자열을 문자 코드 순으로 비교하므로 자릿수를 맞춘 숫자 문자열을 쓴다.
  if (parent) kiwi.parentIndex = { guid: parent.kiwi.guid, position: String(parent.index).padStart(6, '0') };
  context.nodes.push(kiwi);
  const grouping = node.type === 'GROUP' || node.type === 'BOOLEAN_OPERATION';
  // 불리언 연산의 피연산자는 fillGeometry에 이미 합쳐져 있다. 변환기도 내려가지 않으므로 받지 않는다.
  if (node.type === 'BOOLEAN_OPERATION') return;
  const childCoord = grouping ? coordWorld : world;
  (node.children ?? []).forEach((child, index) => {
    if (!ADAPTED.has(child.type)) return;
    const relative = toMatrix(child.relativeTransform);
    const childWorld = relative ? chooseWorld(child, relative, world, childCoord, grouping) : boxMatrix(child);
    adapt(context, child, { rest: node, kiwi, index }, childWorld, childCoord, world);
  });
}

/**
 * 그룹 자식의 relativeTransform이 그룹 기준인지 그룹 바깥 프레임 기준인지는 문서마다 다르다.
 * 두 해석으로 상자 중심을 구해 absoluteBoundingBox 중심에 가까운 쪽을 고른다. 그룹이 아니면 부모 기준이다.
 */
function chooseWorld(child: RestNode, relative: Matrix, parentWorld: Matrix, coordWorld: Matrix, grouping: boolean): Matrix {
  const viaParent = multiply(parentWorld, relative);
  if (!grouping) return viaParent;
  const viaCoord = multiply(coordWorld, relative);
  const box = child.absoluteBoundingBox;
  if (!box) return viaCoord;
  const half = { x: (child.size?.x ?? box.width) / 2, y: (child.size?.y ?? box.height) / 2 };
  const target = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const miss = (m: Matrix): number => { const p = applyPoint(m, half); return Math.hypot(p.x - target.x, p.y - target.y); };
  return miss(viaParent) < miss(viaCoord) ? viaParent : viaCoord;
}

const REST_CONNECTION: Record<string, string> = { BACK: 'BACK', CLOSE: 'CLOSE', URL: 'URL', NODE: 'INTERNAL_NODE' };

/** REST 프로토타입 연결을 kiwi prototypeInteractions 모양으로. 변환 규칙은 figPrototype 하나만 둔다. */
function prototypeInteractions(node: RestNode): Array<Record<string, unknown>> {
  const items = (node.interactions ?? []).flatMap((interaction) => {
    if (!interaction?.trigger?.type) return [];
    const actions = (interaction.actions ?? []).flatMap((action) => {
      if (!action?.type) return [];
      return [{
        connectionType: REST_CONNECTION[action.type] ?? action.type,
        ...(action.navigation ? { navigationType: action.navigation } : {}),
        ...(action.destinationId ? { transitionNodeID: guidOf(action.destinationId) } : {}),
        ...(action.url ? { connectionURL: action.url } : {})
      }];
    });
    return [{ event: { interactionType: interaction.trigger.type, ...(interaction.trigger.timeout !== undefined ? { transitionTimeout: interaction.trigger.timeout } : {}) }, actions }];
  });
  if (!items.length && node.transitionNodeID) items.push({ event: { interactionType: 'ON_CLICK' }, actions: [{ connectionType: 'INTERNAL_NODE', navigationType: 'NAVIGATE', transitionNodeID: guidOf(node.transitionNodeID) }] });
  return items;
}

function convert(context: AdaptContext, node: RestNode, parent: RestNode | null, width: number, height: number): FigNode {
  const kiwi: FigNode = { guid: guidOf(node.id), type: KIWI_TYPE[node.type] ?? node.type, name: node.name, size: { x: width, y: height } };
  const extra = kiwi as Record<string, unknown>;
  if (node.id.includes(';')) extra.pathId = node.id.slice(node.id.lastIndexOf(';') + 1);
  if (node.type === 'GROUP') Object.assign(extra, { resizeToFit: true, frameMaskDisabled: true });
  if (node.type === 'COMPONENT_SET') extra.isStateGroup = true;
  const interactions = prototypeInteractions(node);
  if (interactions.length) extra.prototypeInteractions = interactions;
  if (node.visible === false) kiwi.visible = false;
  if (node.opacity !== undefined && node.opacity < 1) kiwi.opacity = node.opacity;
  if (node.fills) kiwi.fillPaints = node.fills.map((item) => paint(withVariableColor(context, extra, item)));
  if (node.strokes) kiwi.strokePaints = node.strokes.map((item) => paint(withVariableColor(context, extra, item)));
  if (node.strokeWeight !== undefined) kiwi.strokeWeight = node.strokeWeight;
  if (node.strokeAlign) kiwi.strokeAlign = node.strokeAlign as FigNode['strokeAlign'];
  if (node.strokeDashes?.length) extra.dashPattern = node.strokeDashes;
  if (node.effects?.length) kiwi.effects = node.effects.map((effect) => ({ type: (EFFECT_TYPE[effect.type] ?? effect.type) as never, visible: effect.visible, radius: effect.radius, color: effect.color, offset: effect.offset, spread: effect.spread }));
  if (node.cornerRadius) kiwi.cornerRadius = node.cornerRadius;
  if (node.rectangleCornerRadii?.length === 4) {
    const [tl, tr, br, bl] = node.rectangleCornerRadii;
    Object.assign(extra, { rectangleTopLeftCornerRadius: tl, rectangleTopRightCornerRadius: tr, rectangleBottomRightCornerRadius: br, rectangleBottomLeftCornerRadius: bl });
  }
  if (node.clipsContent === false && node.type !== 'GROUP') kiwi.frameMaskDisabled = true;
  if (node.isMask) extra.mask = true;
  if (node.scrollBehavior === 'FIXED') extra.scrollBehavior = 'FIXED_WHEN_CHILD_OF_SCROLLING_FRAME';
  if (node.constraints) Object.assign(extra, { horizontalConstraint: H_CONSTRAINT[node.constraints.horizontal ?? ''], verticalConstraint: V_CONSTRAINT[node.constraints.vertical ?? ''] });
  Object.assign(extra, layoutFields(node), childLayoutFields(node, parent));
  if (node.type === 'TEXT') Object.assign(extra, textFields(node));
  if (VECTOR_TYPES.has(node.type)) {
    extra.restGeometry = {
      fill: (node.fillGeometry ?? []).map((path) => ({ svgPath: path.path })),
      stroke: (node.strokeGeometry ?? []).map((path) => ({ svgPath: path.path }))
    };
  }
  if (node.type === 'INSTANCE' && node.componentId) Object.assign(extra, { symbolData: { symbolID: guidOf(node.componentId) }, restResolved: true });
  styleRefs(context, node, kiwi);
  return kiwi;
}

function paint(source: RestPaint): FigPaint {
  const base: FigPaint & Record<string, unknown> = { type: source.type, visible: source.visible, opacity: source.opacity };
  if (source.color) base.color = source.color;
  if (source.gradientStops) base.stops = source.gradientStops.map((stop) => ({ position: stop.position, color: stop.color }));
  if (source.gradientHandlePositions) base.gradientHandles = source.gradientHandlePositions;
  if (source.type === 'IMAGE') {
    base.image = { hash: source.imageRef ?? undefined };
    base.imageScaleMode = source.scaleMode;
    const crop = toMatrix(source.imageTransform);
    if (crop) base.transform = kiwiTransform(crop);
    if (source.filters) base.paintFilter = Object.fromEntries(Object.entries(source.filters).flatMap(([key, value]) => FILTER_KEYS[key] ? [[FILTER_KEYS[key], value]] : []));
  }
  return base;
}

const HUG = 'RESIZE_TO_FIT';

function layoutFields(node: RestNode): Record<string, unknown> {
  if (!node.layoutMode || node.layoutMode === 'NONE') return {};
  const fields: Record<string, unknown> = {
    stackMode: node.layoutMode,
    stackSpacing: node.itemSpacing ?? 0,
    stackVerticalPadding: node.paddingTop ?? 0, stackHorizontalPadding: node.paddingLeft ?? 0,
    stackPaddingRight: node.paddingRight ?? 0, stackPaddingBottom: node.paddingBottom ?? 0,
    stackPrimaryAlignItems: node.primaryAxisAlignItems ?? 'MIN', stackCounterAlignItems: node.counterAxisAlignItems ?? 'MIN',
    bordersTakeSpace: node.strokesIncludedInLayout ?? false
  };
  if (node.counterAxisSpacing !== undefined) fields.stackCounterSpacing = node.counterAxisSpacing;
  if (node.layoutWrap === 'WRAP') fields.stackWrap = 'WRAP';
  const row = node.layoutMode === 'HORIZONTAL';
  const hugH = node.layoutSizingHorizontal ? node.layoutSizingHorizontal === 'HUG' : (row ? node.primaryAxisSizingMode : node.counterAxisSizingMode) === 'AUTO';
  const hugV = node.layoutSizingVertical ? node.layoutSizingVertical === 'HUG' : (row ? node.counterAxisSizingMode : node.primaryAxisSizingMode) === 'AUTO';
  if (row ? hugH : hugV) fields.stackPrimarySizing = HUG;
  if (row ? hugV : hugH) fields.stackCounterSizing = HUG;
  return fields;
}

/** 부모 오토 레이아웃 안에서의 크기·위치 규칙. FILL은 부모 방향에 따라 늘이기(grow) 또는 맞추기(stretch)가 된다. */
function childLayoutFields(node: RestNode, parent: RestNode | null): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  const limits = { x: [node.minWidth, node.maxWidth], y: [node.minHeight, node.maxHeight] };
  const size = (index: 0 | 1) => ({ value: { x: limits.x[index] ?? null, y: limits.y[index] ?? null } });
  if (node.minWidth || node.minHeight) fields.minSize = size(0);
  if (node.maxWidth || node.maxHeight) fields.maxSize = size(1);
  if (!parent?.layoutMode || parent.layoutMode === 'NONE') return fields;
  if (node.layoutPositioning === 'ABSOLUTE') fields.stackPositioning = 'ABSOLUTE';
  const row = parent.layoutMode === 'HORIZONTAL';
  const primaryFill = (row ? node.layoutSizingHorizontal : node.layoutSizingVertical) === 'FILL' || (node.layoutGrow ?? 0) > 0;
  const counterFill = (row ? node.layoutSizingVertical : node.layoutSizingHorizontal) === 'FILL' || node.layoutAlign === 'STRETCH';
  if (primaryFill) fields.stackChildPrimaryGrow = 1;
  if (counterFill) fields.stackChildAlignSelf = 'STRETCH';
  return fields;
}

function fontStyle(style: RestTypeStyle | undefined, fallback?: RestTypeStyle): string {
  const weight = style?.fontWeight ?? fallback?.fontWeight ?? 400;
  const name = WEIGHT_NAME[Math.round(weight / 100) * 100] ?? 'Regular';
  return (style?.italic ?? fallback?.italic) ? `${name === 'Regular' ? '' : `${name} `}Italic` : name;
}

function textFields(node: RestNode): Record<string, unknown> {
  const style = node.style ?? {};
  const fontSize = style.fontSize ?? 16;
  const lineHeight = style.lineHeightUnit === 'FONT_SIZE_%' && style.lineHeightPercentFontSize !== undefined ? { value: style.lineHeightPercentFontSize, units: 'PERCENT' }
    : style.lineHeightUnit === 'INTRINSIC_%' || style.lineHeightPx === undefined ? undefined
      : { value: style.lineHeightPx, units: 'PIXELS' };
  const ids = node.characterStyleOverrides ?? [];
  const table = Object.entries(node.styleOverrideTable ?? {}).map(([id, override]) => ({
    styleID: Number(id),
    ...(override.fontSize ? { fontSize: override.fontSize } : {}),
    ...(override.fontFamily || override.fontWeight || override.italic !== undefined ? { fontName: { family: override.fontFamily ?? style.fontFamily, style: fontStyle(override, style) } } : {}),
    ...(override.fills ? { fillPaints: override.fills.map(paint) } : {}),
    ...(override.textDecoration && override.textDecoration !== 'NONE' ? { textDecoration: override.textDecoration } : {}),
    ...(override.textCase && override.textCase !== 'ORIGINAL' ? { textCase: override.textCase } : {})
  }));
  // REST의 lineTypes(NONE·UNORDERED·ORDERED)와 lineIndentations를 .fig와 같은 textData.lines 모양으로 바꾼다.
  const lines = (node.lineTypes ?? []).map((type, index) => ({
    lineType: type === 'UNORDERED' ? 'UNORDERED_LIST' : type === 'ORDERED' ? 'ORDERED_LIST' : 'PLAIN',
    indentationLevel: node.lineIndentations?.[index] ?? 0
  }));
  return {
    textData: { characters: node.characters ?? '', ...(ids.length ? { characterStyleIDs: ids, styleOverrideTable: table } : {}), ...(lines.length ? { lines } : {}) },
    ...(style.textCase && style.textCase !== 'ORIGINAL' ? { textCase: style.textCase } : {}),
    ...(style.textDecoration && style.textDecoration !== 'NONE' ? { textDecoration: style.textDecoration } : {}),
    fontSize,
    fontName: { family: style.fontFamily ?? 'Inter', style: fontStyle(style) },
    ...(style.textAlignHorizontal ? { textAlignHorizontal: style.textAlignHorizontal } : {}),
    ...(style.textAlignVertical ? { textAlignVertical: style.textAlignVertical } : {}),
    ...(style.textAutoResize ? { textAutoResize: style.textAutoResize } : {}),
    ...(lineHeight ? { lineHeight } : {}),
    ...(style.letterSpacing ? { letterSpacing: { value: style.letterSpacing, units: 'PIXELS' } } : {})
  };
}

/** 채우기·선 스타일 참조. 변환기는 스타일 키로 스타일 노드를 찾아 색 토큰을 만든다. REST에는 스타일 노드가 없어 처음 쓴 노드의 색으로 만든다. */
function styleRefs(context: AdaptContext, node: RestNode, kiwi: FigNode): void {
  const extra = kiwi as Record<string, unknown>;
  for (const [slot, field, paints] of [['fill', 'styleIdForFill', node.fills], ['stroke', 'styleIdForStrokeFill', node.strokes]] as const) {
    const meta = node.styles?.[slot] ? context.styleMeta[node.styles[slot]!] : undefined;
    if (!meta || meta.styleType !== 'FILL') continue;
    extra[field] = { assetRef: { key: meta.key } };
    if (!context.styles.has(meta.key) && paints?.length) {
      context.styles.set(meta.key, { guid: guidOf(`style:${meta.key}`), type: 'STYLE', name: meta.name, styleType: 'FILL', key: meta.key, fillPaints: paints.map(paint) });
    }
  }
}

/* ---------- 토큰 보관 ---------- */

const TOKEN_KEY = 'canvas-studio-figma-token';
const LINK_KEY = 'canvas-studio-figma-link';

type KeyValue = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const safe = <T>(work: () => T, fallback: T): T => { try { return work(); } catch { return fallback; } };

/** 저장한 토큰과 그것이 이 브라우저에 기억된 것인지. 탭 저장소(sessionStorage)를 먼저 본다. */
export function readFigmaToken(session: KeyValue | null, local: KeyValue | null): { token: string; remembered: boolean } {
  const inSession = session ? safe(() => session.getItem(TOKEN_KEY), null) : null;
  const inLocal = local ? safe(() => local.getItem(TOKEN_KEY), null) : null;
  return { token: inSession ?? inLocal ?? '', remembered: Boolean(inLocal) };
}

/** 토큰을 탭 저장소에 두고, remember면 이 브라우저(localStorage)에도 둔다. 빈 토큰은 둘 다에서 지운다. */
export function writeFigmaToken(session: KeyValue | null, local: KeyValue | null, token: string, remember: boolean): void {
  const value = token.trim();
  safe(() => { if (value) session?.setItem(TOKEN_KEY, value); else session?.removeItem(TOKEN_KEY); }, undefined);
  safe(() => { if (value && remember) local?.setItem(TOKEN_KEY, value); else local?.removeItem(TOKEN_KEY); }, undefined);
}

/** 마지막으로 가져온 링크. 다시 가져와 수정본을 비교할 때 다시 붙여 넣지 않게 한다. 토큰은 담지 않는다. */
export function readFigmaLink(local: KeyValue | null): string {
  return local ? safe(() => local.getItem(LINK_KEY), null) ?? '' : '';
}

export function writeFigmaLink(local: KeyValue | null, link: string): void {
  safe(() => local?.setItem(LINK_KEY, link), undefined);
}
