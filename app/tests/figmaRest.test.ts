import { describe, expect, it } from 'vitest';
import { FigmaApiError, FigmaPageLinkError, fetchFigmaFrame, listFigmaFrames, parseFigmaLink, readFigmaToken, restToFig, waitText, writeFigmaToken, type RestNode, type RestNodesResponse } from '../src/figmaRest';
import { importFigNode, importFigNodes, withLinkedScreens } from '../src/figmaImport';
import { diffImport } from '../src/importDiff';
import { parseDocument, type DesignNode } from '../src/model';

const at = (x: number, y: number): number[][] => [[1, 0, x], [0, 1, y]];
const solid = (r: number, g: number, b: number) => ({ type: 'SOLID', color: { r, g, b, a: 1 } });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

/**
 * Figma REST /nodes 응답을 본뜬 화면. 페이지의 (100, 50)에 있는 400×300 프레임(세로 오토 레이아웃),
 * 굵은 구간이 있는 제목, 그룹(사각형·벡터), 그림, 버튼 인스턴스(글자를 바꿈).
 * groupRelative면 그룹 자식의 relativeTransform이 그룹 기준이고, 아니면 그룹 바깥 프레임 기준이다(두 해석 모두 같은 자리여야 한다).
 */
function screen(groupRelative = false): RestNodesResponse {
  const inGroup = (x: number, y: number): number[][] => groupRelative ? at(x, y) : at(16 + x, 68 + y);
  const document: RestNode = {
    id: '1:2', name: 'Home', type: 'FRAME', size: { x: 400, y: 300 }, relativeTransform: at(100, 50), absoluteBoundingBox: { x: 100, y: 50, width: 400, height: 300 },
    fills: [solid(1, 1, 1)], clipsContent: true,
    layoutMode: 'VERTICAL', itemSpacing: 12, paddingTop: 16, paddingLeft: 16, paddingRight: 16, paddingBottom: 16, primaryAxisAlignItems: 'MIN', counterAxisAlignItems: 'MIN',
    children: [
      {
        id: '1:3', name: 'Title', type: 'TEXT', size: { x: 368, y: 40 }, relativeTransform: at(16, 16), absoluteBoundingBox: { x: 116, y: 66, width: 368, height: 40 },
        fills: [solid(0.1, 0.1, 0.2)], characters: 'Hi Bold', layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'HUG',
        style: { fontFamily: 'Inter', fontWeight: 400, fontSize: 24, lineHeightPx: 32, lineHeightUnit: 'PIXELS', letterSpacing: 0.5, textAlignHorizontal: 'LEFT', textAlignVertical: 'TOP', textAutoResize: 'HEIGHT' },
        characterStyleOverrides: [0, 0, 0, 1, 1, 1, 1], styleOverrideTable: { 1: { fontWeight: 700 } }
      },
      {
        id: '1:4', name: 'Badge', type: 'GROUP', size: { x: 100, y: 60 }, relativeTransform: at(16, 68), absoluteBoundingBox: { x: 116, y: 118, width: 100, height: 60 },
        children: [
          { id: '1:5', name: 'Glow', type: 'RECTANGLE', size: { x: 100, y: 60 }, relativeTransform: inGroup(0, 0), absoluteBoundingBox: { x: 116, y: 118, width: 100, height: 60 }, cornerRadius: 8,
            fills: [{ type: 'GRADIENT_LINEAR', gradientHandlePositions: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }, { x: 0, y: 1 }], gradientStops: [{ position: 0, color: { r: 1, g: 0, b: 0, a: 1 } }, { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } }] }] },
          { id: '1:6', name: 'Star', type: 'VECTOR', size: { x: 20, y: 20 }, relativeTransform: inGroup(40, 20), absoluteBoundingBox: { x: 156, y: 138, width: 20, height: 20 },
            fills: [solid(1, 0.8, 0)], fillGeometry: [{ path: 'M10 0L20 20L0 20Z', windingRule: 'NONZERO' }] }
        ]
      },
      { id: '1:8', name: 'Photo', type: 'RECTANGLE', size: { x: 120, y: 40 }, relativeTransform: at(16, 140), absoluteBoundingBox: { x: 116, y: 190, width: 120, height: 40 },
        fills: [{ type: 'IMAGE', scaleMode: 'FILL', imageRef: 'abc123' }] },
      {
        id: '1:7', name: 'Button', type: 'INSTANCE', componentId: '2:1', size: { x: 120, y: 40 }, relativeTransform: at(16, 192), absoluteBoundingBox: { x: 116, y: 242, width: 120, height: 40 },
        fills: [solid(0.2, 0.4, 1)],
        children: [{ id: 'I1:7;2:2', name: 'Label', type: 'TEXT', size: { x: 80, y: 20 }, relativeTransform: at(20, 10), absoluteBoundingBox: { x: 136, y: 252, width: 80, height: 20 },
          fills: [solid(1, 1, 1)], characters: 'Buy', style: { fontFamily: 'Inter', fontWeight: 600, fontSize: 14 } }]
      }
    ]
  };
  return { name: 'Shop', nodes: { '1:2': { document, components: { '2:1': { key: 'k1', name: 'State=Default', componentSetId: '2:0' } }, componentSets: { '2:0': { name: 'Button' } }, styles: {} } } };
}

/** 버튼 컴포넌트 세트(기본·Hover). 인스턴스가 쓰는 메인을 두 번째 요청으로 받는다. */
function buttonSet(): RestNodesResponse {
  const variant = (id: string, name: string, color: number, label: string): RestNode => ({
    id, name, type: 'COMPONENT', size: { x: 120, y: 40 }, relativeTransform: at(id === '2:1' ? 0 : 140, 0), absoluteBoundingBox: { x: id === '2:1' ? 1000 : 1140, y: 0, width: 120, height: 40 },
    fills: [solid(0.2, 0.4, color)],
    children: [{ id: label, name: 'Label', type: 'TEXT', size: { x: 80, y: 20 }, relativeTransform: at(20, 10), absoluteBoundingBox: { x: 0, y: 0, width: 80, height: 20 }, fills: [solid(1, 1, 1)], characters: 'Button', style: { fontFamily: 'Inter', fontWeight: 600, fontSize: 14 } }]
  });
  return { nodes: { '2:0': { document: { id: '2:0', name: 'Button', type: 'COMPONENT_SET', size: { x: 260, y: 40 }, relativeTransform: at(1000, 0), absoluteBoundingBox: { x: 1000, y: 0, width: 260, height: 40 }, children: [variant('2:1', 'State=Default', 1, '2:2'), variant('2:3', 'State=Hover', 0.8, '2:4')] } } } };
}

const objectsOf = (doc: ReturnType<typeof importFigNode>['document']): Record<string, DesignNode> => Object.assign({}, ...doc.pages.map((page) => page.objects));

describe('Figma links', () => {
  it('reads the file key and node id from design, file, proto and branch links', () => {
    expect(parseFigmaLink('https://www.figma.com/design/AbC123/Shop?node-id=779-23219&t=x')).toEqual({ fileKey: 'AbC123', nodeId: '779:23219' });
    expect(parseFigmaLink('https://www.figma.com/file/AbC123/Shop?node-id=1%3A2')).toEqual({ fileKey: 'AbC123', nodeId: '1:2' });
    expect(parseFigmaLink('https://figma.com/proto/AbC123/Shop')).toEqual({ fileKey: 'AbC123', nodeId: null });
    expect(parseFigmaLink('https://www.figma.com/design/AbC123/branch/Br456/Shop?node-id=3-4')).toEqual({ fileKey: 'Br456', nodeId: '3:4' });
    expect(parseFigmaLink('https://example.com/design/AbC123')).toBeNull();
    expect(parseFigmaLink('1:2')).toBeNull();
  });
});

describe('Figma REST to document', () => {
  const imported = importFigNode(restToFig([screen(), buttonSet()], new Map([['abc123', PNG]])), '1:2', { fontAvailable: () => true });
  const objects = objectsOf(imported.document);

  it('places the frame at the origin and keeps child positions, sizes and auto layout', () => {
    expect(objects['1:2']).toMatchObject({ x: 0, y: 0, width: 400, height: 300, layout: { type: 'flex', direction: 'column', gap: 12, padding: [16, 16, 16, 16] } });
    expect(objects['1:2/1:3']).toMatchObject({ x: 16, y: 16, width: 368, item: { h: 'fill', v: 'auto' } });
    expect(objects['1:2/1:8']).toMatchObject({ x: 16, y: 140, width: 120, height: 40 });
    expect(imported.document.name).toBe('Home (1:2)');
  });

  it('puts group children in the same place whichever frame their transform is relative to', () => {
    for (const groupRelative of [false, true]) {
      const doc = objectsOf(importFigNode(restToFig([screen(groupRelative)]), '1:2', { fontAvailable: () => true }).document);
      expect(doc['1:2/1:4']).toMatchObject({ type: 'group', x: 16, y: 68 });
      expect(doc['1:2/1:4/1:5']).toMatchObject({ x: 16, y: 68, radius: 8 });
      expect(doc['1:2/1:4/1:6']).toMatchObject({ x: 56, y: 88 });
    }
  });

  it('places group children right when the linked frame sits inside a section or is itself a group', () => {
    // 섹션이 페이지의 (5000, 200)에 있고 프레임은 섹션 안 (0, 0)에 있다. relativeTransform은 부모(섹션) 기준이다.
    for (const groupRelative of [false, true]) {
      const inSection = screen(groupRelative);
      const offset = (node: RestNode): void => { if (node.absoluteBoundingBox) node.absoluteBoundingBox = { ...node.absoluteBoundingBox, x: node.absoluteBoundingBox.x + 4900, y: node.absoluteBoundingBox.y + 150 }; node.children?.forEach(offset); };
      offset(inSection.nodes['1:2']!.document);
      const doc = objectsOf(importFigNode(restToFig([inSection]), '1:2', { fontAvailable: () => true }).document);
      expect(doc['1:2/1:4/1:5']).toMatchObject({ x: 16, y: 68 });
      expect(doc['1:2/1:4/1:6']).toMatchObject({ x: 56, y: 88 });
    }
    // 링크한 노드가 그룹이면 자식도 그 그룹 기준 자리에 온다.
    for (const groupRelative of [false, true]) {
      const group = screen(groupRelative).nodes['1:2']!.document.children![1]!;
      const doc = objectsOf(importFigNode(restToFig([{ nodes: { '1:4': { document: group } } }]), '1:4', { fontAvailable: () => true }).document);
      expect(doc['1:4']).toMatchObject({ x: 0, y: 0 });
      expect(doc['1:4/1:5']).toMatchObject({ x: 0, y: 0 });
      expect(doc['1:4/1:6']).toMatchObject({ x: 40, y: 20 });
    }
  });

  it('adapts each node once when a fetched variant set contains the linked variant', () => {
    // Hover variant(2:3)를 링크했는데 그 안에 같은 세트의 Default variant(2:1) 인스턴스가 있다. 세트를 받으면 2:3이 다시 들어온다.
    const set = buttonSet();
    const hover = set.nodes['2:0']!.document.children![1]!;
    hover.children!.push({ id: '2:9', name: 'Inner', type: 'INSTANCE', componentId: '2:1', size: { x: 120, y: 40 }, relativeTransform: at(0, 0), absoluteBoundingBox: { x: 1140, y: 0, width: 120, height: 40 },
      children: [{ id: 'I2:9;2:2', name: 'Label', type: 'TEXT', size: { x: 80, y: 20 }, relativeTransform: at(20, 10), absoluteBoundingBox: { x: 1160, y: 10, width: 80, height: 20 }, characters: 'Inner', style: { fontSize: 14 } }] });
    const linked: RestNodesResponse = { nodes: { '2:3': { document: structuredClone(hover), components: { '2:1': { componentSetId: '2:0' } } } } };
    const fig = restToFig([linked, set]);
    const ids = fig.nodes.map((node) => `${node.guid.sessionID}:${node.guid.localID}`);
    expect(ids.length).toBe(new Set(ids).size);
    const imported = importFigNode(fig, '2:3', { fontAvailable: () => true });
    expect(objectsOf(imported.document)['2:3']!.children).toEqual(['2:3/2:4', '2:3/2:9']);
  });

  it('converts text styles and bold ranges', () => {
    expect(objects['1:2/1:3']).toMatchObject({ type: 'text', text: 'Hi Bold', fontFamily: 'Inter', fontSize: 24, fontWeight: 400, lineHeight: 32, letterSpacing: 0.5, spans: [{ start: 3, end: 7, fontWeight: 700 }] });
  });

  it('converts gradients, vector paths and image fills', () => {
    expect(objects['1:2/1:4/1:5']!.fills[0]).toMatchObject({ type: 'linear', from: { x: 0, y: 0.5 }, to: { x: 1, y: 0.5 }, stops: [{ offset: 0, color: '#ff0000' }, { offset: 1, color: '#0000ff' }] });
    expect(objects['1:2/1:4/1:6']).toMatchObject({ type: 'vector', vectorPaths: [{ d: 'M10 0L20 20L0 20Z', fill: '#ffcc00' }] });
    expect(objects['1:2/1:8']!.fills[0]).toMatchObject({ type: 'image', assetId: 'abc123', fit: 'fill' });
    expect(imported.assets.map((asset) => asset.id)).toEqual(['abc123']);
  });

  it('keeps instance overrides and links the instance to its imported variant set', () => {
    // 인스턴스 안 노드 id는 .fig에서 펼친 것과 같은 꼴(인스턴스/컴포넌트 안 id)이다.
    expect(objects['1:2/1:7/2:2']).toMatchObject({ text: 'Buy', shapeRef: 'set:2:0/2:1/2:2' });
    expect(objects['1:2/1:7']).toMatchObject({ componentId: '2:1', shapeRef: 'set:2:0/2:1' });
    expect(Object.values(imported.document.components).map((component) => component.variant)).toEqual([{ State: 'Default' }, { State: 'Hover' }]);
    expect(imported.report.expandedInstances).toBe(1);
    expect(imported.report.unresolvedInstances).toBe(0);
  });

  it('works with the revision diff like a .fig import', () => {
    const changed = screen();
    changed.nodes['1:2']!.document.children![0]!.characters = 'Hi there';
    const next = importFigNode(restToFig([changed, buttonSet()], new Map([['abc123', PNG]])), '1:2', { fontAvailable: () => true });
    const diff = diffImport(imported.document.pages[0]!, next.document.pages[0]!, '1:2')!;
    expect(diff.changed).toEqual([{ id: '1:2/1:3', name: 'Title', kinds: ['text'] }]);
  });
});

/** 요청을 기록하는 가짜 fetch. 경로 앞부분이 맞는 첫 응답을 돌려준다. */
function fakeFetch(routes: Array<[string, unknown, number?, Record<string, string>?]>) {
  const calls: Array<{ url: string; token?: string }> = [];
  const fetcher = async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url, token: init?.headers?.['X-Figma-Token'] });
    const route = routes.find(([prefix]) => url.includes(prefix));
    const [, body, status = 200, headers = {}] = route ?? ['', { err: 'Not found' }, 404];
    return {
      ok: status < 400, status, headers: new Headers(headers),
      json: async () => body, arrayBuffer: async () => (body instanceof Uint8Array ? body.buffer : new ArrayBuffer(0))
    } as unknown as Response;
  };
  return { calls, fetcher };
}

describe('Figma REST requests', () => {
  const link = { fileKey: 'AbC123', nodeId: '1:2' };

  it('fetches the frame, then the variant set its instance uses, then the images', async () => {
    const { calls, fetcher } = fakeFetch([
      ['/nodes?ids=1%3A2', screen()], ['/nodes?ids=2%3A0', buttonSet()],
      ['/files/AbC123/images', { meta: { images: { abc123: 'https://s3.example/abc123' } } }], ['https://s3.example/abc123', PNG]
    ]);
    const steps: string[] = [];
    const { fig, fileName, missingImages } = await fetchFigmaFrame(link, 'figd_test', fetcher, (step) => steps.push(step));
    expect(calls.map((call) => call.url)).toEqual([
      'https://api.figma.com/v1/files/AbC123/nodes?ids=1%3A2&depth=2',
      'https://api.figma.com/v1/files/AbC123/nodes?ids=1%3A2&geometry=paths',
      'https://api.figma.com/v1/files/AbC123/nodes?ids=2%3A0&geometry=paths',
      'https://api.figma.com/v1/files/AbC123/images',
      'https://s3.example/abc123'
    ]);
    // 토큰은 Figma API에만 보내고, 그림 주소(서명된 저장소 주소)에는 보내지 않는다.
    expect(calls.map((call) => call.token)).toEqual(['figd_test', 'figd_test', 'figd_test', 'figd_test', undefined]);
    expect(fileName).toBe('Shop');
    expect(missingImages).toBe(0);
    expect(fig.images.get('abc123')).toEqual(PNG);
    expect(steps.at(-1)).toBe('그림 1/1개 받는 중');
  });

  it('turns API errors into reasons a user can act on', async () => {
    await expect(fetchFigmaFrame(link, 'bad', fakeFetch([['/nodes', { status: 403, err: 'Invalid token' }, 403]]).fetcher)).rejects.toThrow(/토큰이 틀렸거나/);
    await expect(fetchFigmaFrame(link, 't', fakeFetch([['/nodes', { err: 'Not found' }, 404]]).fetcher)).rejects.toThrow(/파일을 찾지 못했습니다/);
    await expect(fetchFigmaFrame(link, 't', fakeFetch([['/nodes', {}, 429, { 'Retry-After': '30' }]]).fetcher)).rejects.toThrow(/30초 뒤/);
    await expect(fetchFigmaFrame(link, 't', fakeFetch([['/nodes', { nodes: { '1:2': null } }]]).fetcher)).rejects.toThrow(/노드 1:2가 없습니다/);
    const offline = async (): Promise<never> => { throw new TypeError('Failed to fetch'); };
    await expect(fetchFigmaFrame(link, 't', offline)).rejects.toMatchObject({ status: 0 });
    await expect(fetchFigmaFrame(link, 't', offline)).rejects.toBeInstanceOf(FigmaApiError);
  });

  it('lists the top frames of each page when the link has no node id', async () => {
    const file = { name: 'Shop', document: { id: '0:0', name: 'Document', type: 'DOCUMENT', children: [
      { id: '0:1', name: 'Screens', type: 'CANVAS', children: [
        { id: '1:2', name: 'Home', type: 'FRAME', absoluteBoundingBox: { x: 0, y: 0, width: 1440, height: 900 } },
        { id: '1:9', name: 'Note', type: 'TEXT', absoluteBoundingBox: { x: 0, y: 0, width: 10, height: 10 } },
        // 섹션 자체 대신 그 안의 프레임을 보여 준다(.fig 목록과 같다).
        { id: '9:1', name: 'Flow', type: 'SECTION', absoluteBoundingBox: { x: 0, y: 0, width: 3000, height: 1000 }, children: [
          { id: '9:2', name: 'Checkout', type: 'FRAME', absoluteBoundingBox: { x: 0, y: 0, width: 390, height: 844 } }
        ] }
      ] }
    ] } };
    const { calls, fetcher } = fakeFetch([['?depth=3', file]]);
    expect(await listFigmaFrames({ fileKey: 'AbC123', nodeId: null }, 't', fetcher)).toEqual({ name: 'Shop', frames: [
      { id: '1:2', name: 'Home', page: 'Screens', width: 1440, height: 900, type: 'FRAME' },
      { id: '9:2', name: 'Checkout', page: 'Screens', width: 390, height: 844, type: 'FRAME' }
    ] });
    expect(calls[0]!.url).toBe('https://api.figma.com/v1/files/AbC123?depth=3');
  });

  it('offers the frames of the page when the link points at a page, without downloading the page', async () => {
    const page = { id: '0:1', name: 'Welcome', type: 'CANVAS', children: [
      { id: '1:2', name: 'Home', type: 'FRAME', absoluteBoundingBox: { x: 0, y: 0, width: 1440, height: 850 } },
      { id: '9:1', name: 'Flow', type: 'SECTION', absoluteBoundingBox: { x: 0, y: 0, width: 3000, height: 1000 }, children: [
        { id: '9:2', name: 'Checkout', type: 'FRAME', absoluteBoundingBox: { x: 0, y: 0, width: 390, height: 844 } }
      ] }
    ] };
    const { calls, fetcher } = fakeFetch([['/nodes?ids=0%3A1', { name: 'Shop', nodes: { '0:1': { document: page } } }]]);
    const failure = await fetchFigmaFrame({ fileKey: 'AbC123', nodeId: '0:1' }, 't', fetcher).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(FigmaPageLinkError);
    expect((failure as Error).message).toMatch(/'Welcome' 페이지를 가리킵니다/);
    expect((failure as FigmaPageLinkError).frames).toEqual([
      { id: '1:2', name: 'Home', page: 'Welcome', width: 1440, height: 850, type: 'FRAME' },
      { id: '9:2', name: 'Checkout', page: 'Welcome', width: 390, height: 844, type: 'FRAME' }
    ]);
    expect(calls.map((call) => call.url)).toEqual(['https://api.figma.com/v1/files/AbC123/nodes?ids=0%3A1&depth=2']);
  });

  it('carries REST text case, underline, list lines and fill opacity into the document', () => {
    const response = screen();
    const title = response.nodes['1:2']!.document.children![0]!;
    Object.assign(title, {
      characters: 'Hi\nOne\nTwo', characterStyleOverrides: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1], styleOverrideTable: { 1: { textDecoration: 'UNDERLINE', textCase: 'ORIGINAL' } },
      lineTypes: ['NONE', 'UNORDERED', 'ORDERED'], lineIndentations: [0, 1, 1], fills: [{ ...solid(0, 0, 0), opacity: 0.6 }]
    });
    title.style = { ...title.style, textCase: 'UPPER' };
    const { document } = importFigNode(restToFig([response]), '1:2', { fontAvailable: () => true });
    const node = document.pages[0]!.objects['1:2/1:3']!;
    expect(node).toMatchObject({ textCase: 'upper', paragraphs: [{}, { list: 'bullet', indent: 1 }, { list: 'number', indent: 1 }], spans: [{ start: 9, end: 11, textDecoration: 'underline' }] });
    expect(node.fills[0]).toMatchObject({ color: '#000000', opacity: 0.6 });
  });

  it('imports prototype links between screens brought in together and reports the rest', () => {
    const frame = (id: string, name: string, x: number, children: RestNode[] = []): RestNodesResponse => ({
      nodes: { [id]: { document: { id, name, type: 'FRAME', relativeTransform: at(x, 40), size: { x: 400, y: 300 }, absoluteBoundingBox: { x, y: 40, width: 400, height: 300 }, fills: [solid(1, 1, 1)], children } } }
    });
    const button = (id: string, x: number, interactions: RestNode['interactions'], extra: Partial<RestNode> = {}): RestNode =>
      ({ id, name: `Button ${id}`, type: 'RECTANGLE', relativeTransform: at(20, 20 + x), size: { x: 120, y: 40 }, absoluteBoundingBox: { x: 120, y: 60 + x, width: 120, height: 40 }, fills: [solid(0, 0, 1)], interactions, ...extra });
    const home = frame('1:2', 'Home', 100, [
      button('1:3', 0, [{ trigger: { type: 'ON_CLICK' }, actions: [{ type: 'NODE', destinationId: '1:10', navigation: 'NAVIGATE' }] }]),
      button('1:4', 50, [{ trigger: { type: 'ON_CLICK' }, actions: [{ type: 'NODE', destinationId: '1:20', navigation: 'OVERLAY' }] }]),
      button('1:5', 100, [{ trigger: { type: 'ON_HOVER' }, actions: [{ type: 'NODE', destinationId: '1:3', navigation: 'CHANGE_TO' }] }, { trigger: { type: 'ON_CLICK' }, actions: [{ type: 'URL', url: 'https://example.com/help' }] }]),
      button('1:6', 150, [], { transitionNodeID: '1:10' })
    ]);
    const detail = frame('1:10', 'Detail', 1600, [button('1:11', 0, [{ trigger: { type: 'AFTER_TIMEOUT', timeout: 2 }, actions: [{ type: 'BACK' }] }])]);
    const sheet = frame('1:20', 'Sheet', 3100);
    const fig = restToFig([home, detail, sheet]);
    const { document, report } = importFigNodes(fig, ['1:2', '1:10'], { fontAvailable: () => true });
    const objects = document.pages[0]!.objects;
    // 첫 화면은 원점, 둘째 화면은 Figma 캔버스에서의 거리(1500)만큼 떨어진다.
    expect([objects['1:2']!.x, objects['1:10']!.x]).toEqual([0, 1500]);
    expect(document.name).toBe('Home 외 1개');
    expect(objects['1:2/1:3']!.interactions).toEqual([{ trigger: 'click', action: { type: 'navigate', destination: '1:10' } }]);
    expect(objects['1:2/1:6']!.interactions).toEqual([{ trigger: 'click', action: { type: 'navigate', destination: '1:10' } }]);
    expect(objects['1:2/1:5']!.interactions).toEqual([{ trigger: 'click', action: { type: 'open-url', url: 'https://example.com/help' } }]);
    expect(objects['1:10/1:11']!.interactions).toEqual([{ trigger: 'after-delay', delay: 2000, action: { type: 'back' } }]);
    // 가져오지 않은 화면(Sheet)으로 가는 연결은 버리고, 옮기지 않는 variant 상태 바꿈과 함께 보고한다.
    expect(objects['1:2/1:4']!.interactions).toBeUndefined();
    expect(report.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'prototype-destination', detail: expect.stringContaining("'Sheet'(1:20)") }),
      expect.objectContaining({ kind: 'prototype-skipped', detail: expect.stringContaining('variant 상태 바꿈') })
    ]));
    expect(parseDocument(JSON.stringify(document))).toEqual(document);
    // 연결된 화면 찾기: Home에서 Detail·Sheet로, Detail에서는 더 가는 곳이 없다(뒤로는 목적지가 없다).
    expect(withLinkedScreens(fig, ['1:2'])).toEqual(['1:2', '1:10', '1:20']);
    expect(withLinkedScreens(fig, ['1:10'])).toEqual(['1:10']);
    // 목적지 화면도 가져오면 오버레이 연결이 남는다.
    const all = importFigNodes(fig, ['1:2', '1:10', '1:20'], { fontAvailable: () => true }).document.pages[0]!.objects;
    expect(all['1:2/1:4']!.interactions).toEqual([{ trigger: 'click', action: { type: 'open-overlay', destination: '1:20', position: 'center', closeOnOutside: true, background: false } }]);
  });

  it('says how long to wait after a rate limit in days, hours and minutes', () => {
    expect([waitText(30), waitText(90), waitText(3_660), waitText(396_317), waitText(86_400)]).toEqual(['30초', '1분 30초', '약 1시간 1분', '약 4일 14시간', '약 1일']);
  });

  it('uses the majority color of a variable when one REST paint kept a stale color', () => {
    const bound = (r: number, g: number, b: number) => ({ ...solid(r, g, b), boundVariables: { color: { id: 'VariableID:87:17' } } });
    const text = (id: string, fill: ReturnType<typeof bound>): RestNode => ({ id, name: `Text ${id}`, type: 'TEXT', characters: 'Hi', relativeTransform: at(10, 10), size: { x: 40, y: 20 }, absoluteBoundingBox: { x: 10, y: 10, width: 40, height: 20 }, fills: [fill], style: { fontFamily: 'Inter', fontSize: 14 } });
    const navy = bound(0.09, 0.17, 0.27);
    const response: RestNodesResponse = { nodes: { '1:2': { document: { id: '1:2', name: 'Screen', type: 'FRAME', relativeTransform: at(0, 0), size: { x: 400, y: 300 }, absoluteBoundingBox: { x: 0, y: 0, width: 400, height: 300 }, fills: [], children: [text('1:3', navy), text('1:4', navy), text('1:5', bound(1, 1, 1))] } } } };
    const { document, report } = importFigNode(restToFig([response]), '1:2', { fontAvailable: () => true });
    const color = (id: string) => (document.pages[0]!.objects[id]!.fills[0] as { color: string }).color;
    expect([color('1:2/1:3'), color('1:2/1:5')]).toEqual(['#172b45', '#172b45']);
    expect(report.issues).toEqual([expect.objectContaining({ nodeId: '1:2/1:5', kind: 'variable-color-mismatch', detail: expect.stringContaining('#ffffff') })]);
    // 1등이 갈리면(남색 1, 흰색 1) 고르지 않고 저장된 색을 둔다.
    const tie: RestNodesResponse = { nodes: { '1:2': { document: { ...response.nodes['1:2']!.document, children: [text('1:3', navy), text('1:5', bound(1, 1, 1))] } } } };
    const tied = importFigNode(restToFig([tie]), '1:2', { fontAvailable: () => true }).document.pages[0]!.objects;
    expect((tied['1:2/1:5']!.fills[0] as { color: string }).color).toBe('#ffffff');
  });

  it('refuses to import a page as the root frame', () => {
    const page = { id: '0:1', name: 'Welcome', type: 'CANVAS', children: [screen().nodes['1:2']!.document] };
    expect(() => importFigNode(restToFig([{ name: 'Shop', nodes: { '0:1': { document: page } } }]), '0:1')).toThrow(/프레임을 선택하세요/);
  });
});

describe('Figma token storage', () => {
  const store = () => { const data = new Map<string, string>(); return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } }; };

  it('keeps the token for this tab only unless the user asks to remember it', () => {
    const session = store(); const local = store();
    writeFigmaToken(session, local, ' figd_abc ', false);
    expect(readFigmaToken(session, local)).toEqual({ token: 'figd_abc', remembered: false });
    expect(local.data.size).toBe(0);
    writeFigmaToken(session, local, 'figd_abc', true);
    // 새 탭(빈 탭 저장소)에서도 읽힌다.
    expect(readFigmaToken(store(), local)).toEqual({ token: 'figd_abc', remembered: true });
    writeFigmaToken(session, local, '', false);
    expect([session.data.size, local.data.size]).toEqual([0, 0]);
  });
});
