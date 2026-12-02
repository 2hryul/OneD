import { resolveGradientGeometry, type FigColor, type FigDocument, type FigNode, type FigPaint } from 'openfig-core';
import { figGlyphPath, glyphKey } from './glyphs.ts';
import { sniffImageMime, type AssetRecord } from './assets.ts';
import type { Effect, GradientStop, ImageAdjust, ImageFit, Paint, Stroke, TextAlign, TextCase, TextDecoration, TextParagraph, TextSpan, VerticalAlign } from './model.ts';

/** #rrggbb에 투명도를 붙인다. styleCss.withAlpha와 같은 규칙이지만, node 스크립트가 이 파일을 바로 읽도록 확장자 없는 모듈을 가져오지 않는다. */
function withAlpha(color: string, alpha: number): string {
  return alpha >= 1 || !/^#[0-9a-f]{6}$/i.test(color) ? color : `${color}${Math.round(Math.max(0, alpha) * 255).toString(16).padStart(2, '0')}`;
}

/** 가져오기에서 변환하지 못했거나 근사한 항목. 노드·속성·원인을 남겨 다음 작업의 근거로 쓴다(SPEC S3-04). */
export interface ImportIssue { nodeId: string; name: string; kind: string; detail: string }

/** 스타일 변환 중 쌓이는 결과. 같은 이미지는 해시가 같아 한 번만 담는다. */
export interface StyleSink {
  fig: FigDocument;
  assets: Map<string, AssetRecord>;
  issues: ImportIssue[];
  /** 글꼴을 쓸 수 있는지. 없으면 텍스트에 글리프 윤곽을 저장한다. 없으면 모두 있다고 본다. */
  fontAvailable?: (family: string) => boolean;
}

type FigEffect = NonNullable<FigNode['effects']>[number];

const IMAGE_FIT: Record<string, ImageFit> = { FILL: 'fill', FIT: 'fit', TILE: 'tile', STRETCH: 'stretch', CROP: 'stretch' };

export function figColor(color: FigColor | undefined, alpha = 1): string {
  if (!color) return '#000000';
  const channel = (value: number): string => Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16).padStart(2, '0');
  const a = (color.a ?? 1) * alpha;
  return `#${channel(color.r)}${channel(color.g)}${channel(color.b)}${a < 1 ? channel(a) : ''}`;
}

function hashHex(hash: Uint8Array | string | undefined): string | null {
  if (!hash) return null;
  return typeof hash === 'string' ? hash : [...hash].map((value) => value.toString(16).padStart(2, '0')).join('');
}

function issue(sink: StyleSink, node: FigNode, nodeId: string, kind: string, detail: string): void {
  sink.issues.push({ nodeId, name: node.name || node.type, kind, detail });
}

/**
 * Figma 채우기 목록을 Paint 목록으로 바꾼다. 순서(뒤쪽이 위)는 그대로 둔다.
 * 각도형·다이아몬드 그라디언트와 영상 채우기는 아직 표현하지 못해 보고만 남긴다.
 */
export function figPaints(sink: StyleSink, node: FigNode, nodeId: string, paints: FigPaint[] | undefined): Paint[] {
  const result: Paint[] = [];
  const visible = (paints ?? []).filter((paint) => paint.visible !== false);
  for (const paint of visible) {
    const converted = figPaint(sink, node, nodeId, paint, visible.length > 1);
    if (converted) result.push(converted);
  }
  return result;
}

/** layered는 이 채우기가 여러 겹 중 하나인지(그림 색 보정을 DOM·React에서 표현할 수 있는지 판단에 쓴다). */
function figPaint(sink: StyleSink, node: FigNode, nodeId: string, paint: FigPaint, layered: boolean): Paint | null {
  const opacity = paint.opacity !== undefined && paint.opacity < 1 ? { opacity: paint.opacity } : {};
  if (paint.type === 'SOLID') return { type: 'solid', color: figColor(paint.color), ...opacity };
  if (paint.type === 'GRADIENT_LINEAR' || paint.type === 'GRADIENT_RADIAL') return figGradient(sink, node, nodeId, paint, opacity);
  if (paint.type === 'IMAGE') return figImage(sink, node, nodeId, paint, opacity, layered);
  issue(sink, node, nodeId, 'paint-unsupported', `채우기 ${paint.type}`);
  return null;
}

function figGradient(sink: StyleSink, node: FigNode, nodeId: string, paint: FigPaint, opacity: { opacity?: number }): Paint | null {
  const width = node.size?.x ?? 1;
  const height = node.size?.y ?? 1;
  const kind = paint.type === 'GRADIENT_LINEAR' ? 'linear' : 'radial';
  const stopsOf = (): GradientStop[] => (paint.stops ?? []).map((stop) => ({ offset: stop.position, color: figColor(stop.color) }));
  // Figma REST는 행렬 대신 상자 비율 좌표의 핸들(시작, 끝, 폭)을 준다.
  const handles = (paint as { gradientHandles?: Array<{ x: number; y: number }> }).gradientHandles;
  if (handles && handles.length >= 3) {
    const [start, end, side] = handles as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
    if (kind === 'linear') return { type: 'linear', from: start, to: end, stops: stopsOf(), ...opacity };
    const radius = (point: { x: number; y: number }): number => Math.hypot((point.x - start.x) * width, (point.y - start.y) * height);
    return { type: 'radial', center: start, radius: { x: radius(end) / width, y: radius(side) / height }, stops: stopsOf(), ...opacity };
  }
  const geometry = paint.transform ? resolveGradientGeometry({ type: kind, transform: paint.transform }, width, height) : null;
  const stops: GradientStop[] = (paint.stops ?? []).map((stop) => ({ offset: stop.position, color: figColor(stop.color) }));
  if (!geometry) { issue(sink, node, nodeId, 'paint-unsupported', `${paint.type} 기하 해석 실패`); return null; }
  if (geometry.type === 'linear') {
    return { type: 'linear', from: { x: geometry.start.x / width, y: geometry.start.y / height }, to: { x: geometry.end.x / width, y: geometry.end.y / height }, stops, ...opacity };
  }
  if (Math.abs(geometry.angle) > 0.01) issue(sink, node, nodeId, 'paint-approximated', `원형 그라디언트 회전 ${Math.round(geometry.angle)}도 무시`);
  return { type: 'radial', center: { x: geometry.center.x / width, y: geometry.center.y / height }, radius: { x: geometry.radiusX / width, y: geometry.radiusY / height }, stops, ...opacity };
}

function figImage(sink: StyleSink, node: FigNode, nodeId: string, paint: FigPaint, opacity: { opacity?: number }, layered: boolean): Paint {
  const id = hashHex(paint.image?.hash) ?? '';
  const bytes = id ? sink.fig.images.get(id) : undefined;
  const mime = bytes ? sniffImageMime(bytes) : null;
  if (!bytes || !mime) issue(sink, node, nodeId, 'image-missing', `이미지 ${id || '(해시 없음)'} ${bytes ? '형식 판별 실패' : '파일에 없음'}`);
  else if (!sink.assets.has(id)) sink.assets.set(id, { id, mime, bytes });
  const mode = String((paint as FigPaint & { imageScaleMode?: string }).imageScaleMode ?? 'FILL');
  const t = paint.transform;
  if (t && (Math.abs(t.m00 - 1) > 1e-3 || Math.abs(t.m11 - 1) > 1e-3 || Math.abs(t.m02) > 1e-3 || Math.abs(t.m12) > 1e-3)) {
    issue(sink, node, nodeId, 'image-crop', `이미지 자르기·위치 변환(${mode}) 무시`);
  }
  const adjust = imageAdjust(sink, node, nodeId, paint, layered);
  return { type: 'image', assetId: id, fit: IMAGE_FIT[mode] ?? 'fill', ...opacity, ...(adjust ? { adjust } : {}) };
}

/**
 * Figma 그림 채우기의 색 보정(paintFilter). 필드는 .fig에 든 스키마(PaintFilterMessage)를 따른다.
 * 값은 -1..1이고 0이 보정 없음이다. 스키마에 saturation 필드는 없어 채도는 vibrance로 읽는다.
 */
type FigPaintFilter = Partial<Record<'exposure' | 'brightness' | 'contrast' | 'vibrance' | 'temperature' | 'tint' | 'highlights' | 'shadows' | 'detail' | 'vignette', number>>;

/** CSS filter로 흉내 낼 수 없는 보정 항목과 보고서에 쓸 이름. */
const UNSUPPORTED_FILTERS = [['temperature', '색온도'], ['tint', '틴트'], ['highlights', '하이라이트'], ['shadows', '그림자'], ['detail', '디테일'], ['vignette', '비네트']] as const;

/**
 * 그림 색 보정을 CSS filter 배율로 근사하고 보고서에 남긴다.
 * 노출은 사진의 노출 단계(stop)처럼 2^값, 밝기는 1+값으로 곱해 brightness로, 대비는 1+값으로, 채도(vibrance)는 1+값 saturate로 바꾼다.
 * vibrance는 원래 채도가 낮은 색만 더 올리지만 CSS에는 그런 함수가 없어 채도로 근사한다. 나머지 항목은 표현하지 못한다.
 * 값은 Figma 범위(-1..1)로 자른다. 손상된 파일의 큰 값이 Infinity가 되어 문서를 저장·동기화할 수 없게 되는 것을 막는다.
 * layered(여러 겹 채우기 속 그림)면 DOM 렌더러·React 출력은 이 보정을 그리지 못한다(Canvas·SVG만 그린다).
 */
function imageAdjust(sink: StyleSink, node: FigNode, nodeId: string, paint: FigPaint, layered: boolean): ImageAdjust | undefined {
  const filter = (paint as FigPaint & { paintFilter?: FigPaintFilter }).paintFilter;
  if (!filter) return undefined;
  const value = (key: keyof FigPaintFilter): number => { const raw = filter[key]; return typeof raw === 'number' && Number.isFinite(raw) && Math.abs(raw) >= 0.005 ? Math.min(1, Math.max(-1, raw)) : 0; };
  const round = (number: number): number => Math.round(number * 100) / 100;
  const adjust: ImageAdjust = {};
  const brightness = 2 ** value('exposure') * (1 + value('brightness'));
  if (Math.abs(brightness - 1) >= 0.005) adjust.brightness = round(brightness);
  if (value('contrast')) adjust.contrast = round(1 + value('contrast'));
  if (value('vibrance')) adjust.saturate = round(1 + value('vibrance'));
  const ignored = UNSUPPORTED_FILTERS.filter(([key]) => value(key)).map(([key, label]) => `${label} ${round(value(key))}`);
  const approximated = Object.entries(adjust).map(([key, number]) => `${key}(${number})`);
  const notes = [...(ignored.length ? [`표현 못 함: ${ignored.join(', ')}`] : []), ...(layered ? ['여러 겹 채우기 속 그림이라 DOM 렌더러·React 출력에는 보정이 빠짐(Canvas·SVG만 적용)'] : [])];
  if (approximated.length) issue(sink, node, nodeId, 'image-adjust-approximated', `그림 색 보정을 CSS 필터 ${approximated.join(' ')}로 근사${notes.length ? ` · ${notes.join(' · ')}` : ''}`);
  else if (ignored.length) issue(sink, node, nodeId, 'image-adjust-unsupported', `그림 색 보정 무시: ${ignored.join(', ')}`);
  return approximated.length ? adjust : undefined;
}

/** 단색 선만 변환한다. 선 위치(inside/center/outside)와 점선 간격을 보존한다. */
export function figStrokes(sink: StyleSink, node: FigNode, nodeId: string): Stroke[] {
  const width = node.strokeWeight ?? 1;
  if (!width) return [];
  const align = (node.strokeAlign ?? 'CENTER').toLowerCase() as Stroke['align'];
  const dash = Array.isArray(node.dashPattern) && node.dashPattern.length ? { dash: node.dashPattern as number[] } : {};
  const strokes: Stroke[] = [];
  for (const paint of node.strokePaints ?? []) {
    if (paint.visible === false) continue;
    if (paint.type !== 'SOLID') { issue(sink, node, nodeId, 'stroke-unsupported', `선 ${paint.type}`); continue; }
    strokes.push({ color: figColor(paint.color, paint.opacity ?? 1), width, align, ...dash });
  }
  return strokes;
}

export function figEffects(sink: StyleSink, node: FigNode, nodeId: string): Effect[] {
  const effects: Effect[] = [];
  for (const effect of node.effects ?? []) {
    if (effect.visible === false) continue;
    const converted = figEffect(effect);
    if (converted) effects.push(converted);
    else issue(sink, node, nodeId, 'effect-unsupported', `효과 ${effect.type}`);
  }
  return effects;
}

function figEffect(effect: FigEffect): Effect | null {
  if (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') {
    return { type: effect.type === 'DROP_SHADOW' ? 'drop-shadow' : 'inner-shadow', x: effect.offset?.x ?? 0, y: effect.offset?.y ?? 0,
      blur: effect.radius ?? 0, spread: effect.spread ?? 0, color: figColor(effect.color, effect.opacity ?? 1) };
  }
  if (effect.type === 'FOREGROUND_BLUR') return { type: 'layer-blur', radius: effect.radius ?? 0 };
  if (effect.type === 'BACKGROUND_BLUR') return { type: 'background-blur', radius: effect.radius ?? 0 };
  return null;
}

export function fontWeight(style: string | undefined): number {
  if (!style) return 400;
  if (/black|heavy/i.test(style)) return 900;
  if (/extra.?bold/i.test(style)) return 800;
  if (/semi.?bold/i.test(style)) return 600;
  if (/bold/i.test(style)) return 700;
  if (/medium/i.test(style)) return 500;
  if (/extra.?light|thin/i.test(style)) return 200;
  if (/light/i.test(style)) return 300;
  return 400;
}

interface FigUnitValue { value?: number; units?: string }

/** Figma 줄 높이를 px로. RAW는 글자 크기의 배수, PERCENT는 글자 크기의 백분율이다. */
export function lineHeightPx(value: FigUnitValue | undefined, fontSize: number): number | undefined {
  if (!value || value.value === undefined) return undefined;
  if (value.units === 'PIXELS') return round(value.value);
  if (value.units === 'PERCENT') return round((value.value / 100) * fontSize);
  if (value.units === 'RAW') return round(value.value * fontSize);
  return undefined;
}

export function letterSpacingPx(value: FigUnitValue | undefined, fontSize: number): number | undefined {
  if (!value || !value.value) return undefined;
  return round(value.units === 'PERCENT' ? (value.value / 100) * fontSize : value.value);
}

const TEXT_ALIGN: Record<string, TextAlign> = { LEFT: 'left', CENTER: 'center', RIGHT: 'right', JUSTIFIED: 'justify' };
const VERTICAL_ALIGN: Record<string, VerticalAlign> = { TOP: 'top', CENTER: 'middle', BOTTOM: 'bottom' };

/** 텍스트 도형의 글자 스타일과 구간 스타일. 구간은 characterStyleIDs가 같은 연속 글자를 묶어 styleOverrideTable 값을 적용한다. */
export function figTextStyle(sink: StyleSink, node: FigNode, nodeId: string): Record<string, unknown> {
  const fontSize = node.fontSize ?? 16;
  const lineHeight = lineHeightPx(node.lineHeight as FigUnitValue | undefined, fontSize);
  const letterSpacing = letterSpacingPx(node.letterSpacing as FigUnitValue | undefined, fontSize);
  const spans = figSpans(sink, node, nodeId);
  const base = { text: node.textData?.characters ?? '', fontSize, fontFamily: node.fontName?.family ?? 'Arial', fontWeight: fontWeight(node.fontName?.style) };
  // 이 PC에 없는 글꼴은 Figma가 저장한 글리프 윤곽으로 그린다. 구간 스타일이 있는 텍스트는 윤곽과 구간을 맞출 수 없어 제외한다.
  const missing = !spans.length && sink.fontAvailable && !sink.fontAvailable(base.fontFamily);
  const glyphPath = missing ? figGlyphPath(sink.fig, node) : null;
  return {
    ...base,
    ...(glyphPath ? { glyphs: { key: glyphKey(base), d: glyphPath } } : {}),
    ...(node.textAlignHorizontal && TEXT_ALIGN[node.textAlignHorizontal] !== 'left' ? { textAlign: TEXT_ALIGN[node.textAlignHorizontal] } : {}),
    ...(node.textAlignVertical && VERTICAL_ALIGN[node.textAlignVertical as string] !== 'top' ? { verticalAlign: VERTICAL_ALIGN[node.textAlignVertical as string] } : {}),
    ...(lineHeight !== undefined ? { lineHeight } : {}),
    ...(letterSpacing !== undefined ? { letterSpacing } : {}),
    ...textLook(node as Record<string, unknown>),
    ...figParagraphs(node),
    ...(spans.length ? { spans } : {})
  };
}

const TEXT_CASE: Record<string, TextCase> = { UPPER: 'upper', LOWER: 'lower', TITLE: 'title' };
const TEXT_DECORATION: Record<string, TextDecoration> = { UNDERLINE: 'underline', STRIKETHROUGH: 'strikethrough' };

/** 대소문자 변환과 밑줄·취소선. 도형과 구간이 같은 필드 이름(textCase·textDecoration)을 쓴다. ORIGINAL·NONE은 두지 않는다. */
function textLook(source: Record<string, unknown>): { textCase?: TextCase; textDecoration?: TextDecoration } {
  const textCase = TEXT_CASE[source.textCase as string];
  const textDecoration = TEXT_DECORATION[source.textDecoration as string];
  return { ...(textCase ? { textCase } : {}), ...(textDecoration ? { textDecoration } : {}) };
}

/** 문단별 목록. Figma는 textData.lines에 \n으로 나뉜 문단마다 한 항목을 둔다. 목록 문단이 없으면 아무것도 두지 않는다. */
function figParagraphs(node: FigNode): { paragraphs?: TextParagraph[] } {
  const lines = ((node.textData ?? {}) as { lines?: Array<{ lineType?: string; indentationLevel?: number }> }).lines ?? [];
  const paragraphs = lines.map((line): TextParagraph => {
    const list = line.lineType === 'UNORDERED_LIST' ? 'bullet' : line.lineType === 'ORDERED_LIST' ? 'number' : undefined;
    return list ? { list, indent: Math.max(1, line.indentationLevel ?? 1) } : {};
  });
  return paragraphs.some((paragraph) => paragraph.list) ? { paragraphs } : {};
}

function figSpans(sink: StyleSink, node: FigNode, nodeId: string): TextSpan[] {
  const textData = (node.textData ?? {}) as { characterStyleIDs?: number[]; styleOverrideTable?: Array<Record<string, any>> };
  const ids: number[] = textData.characterStyleIDs ?? [];
  const table = new Map<number, Record<string, any>>((textData.styleOverrideTable ?? []).map((entry: Record<string, any>) => [entry.styleID as number, entry]));
  const spans: TextSpan[] = [];
  for (let start = 0; start < ids.length;) {
    let end = start;
    while (end < ids.length && ids[end] === ids[start]) end++;
    const style = table.get(ids[start]!);
    if (ids[start] && style) {
      const span = spanStyle(style, sink, node, nodeId);
      if (Object.keys(span).length) spans.push({ start, end, ...span });
    }
    start = end;
  }
  return spans;
}

function spanStyle(style: Record<string, any>, sink: StyleSink, node: FigNode, nodeId: string): Omit<TextSpan, 'start' | 'end'> {
  const color = style.fillPaints ? figPaints(sink, node, nodeId, style.fillPaints).find((paint) => paint.type === 'solid') : undefined;
  return {
    ...(style.fontSize ? { fontSize: style.fontSize } : {}),
    ...(style.fontName?.style ? { fontWeight: fontWeight(style.fontName.style) } : {}),
    ...(style.fontName?.family ? { fontFamily: style.fontName.family } : {}),
    // 구간 색도 채우기 투명도를 색에 넣는다. 구간에는 따로 투명도 칸이 없다.
    ...(color && color.type === 'solid' ? { color: withAlpha(color.color, color.opacity ?? 1) } : {}),
    ...textLook(style)
  };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
