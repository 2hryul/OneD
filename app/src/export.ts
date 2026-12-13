import { variantName, walkPage, type Component, type DesignDocument, type DesignNode, type GridLayout, type InteractionAction, type LayerRole, type Page } from './model';
import { formatTracks } from './gridLayout';
import { hasMask, maskImageUrl, maskRuns } from './mask';
import { applyPoint, center, invert, isFlipped, linearPart, multiply, rotationDegrees, worldMatrix } from './geometry';
import { adjustedImageFill, fontStack, LIST_INDENT, paragraphRuns, pathPaint, paintsToBackground, strokeAndEffectCss, TEXT_DECORATION_LINE, TEXT_TRANSFORM, textCss, textRuns, withAlpha, type TextRun } from './styleCss';
import { pathToD } from './path';
import { inferFlow, type FlowMargin } from './flowInfer';
import { cssText, declarations, kebab, tokenCss, tokenVars, typographyVar, uniqueIn, withTokens, type CssRule, type Style, type TokenVars } from './exportCss';
import { nodesToSvg } from './svgExport';
import { safeUrl } from './prototype';
import { fontsCss } from './webFonts';
import { glyphKey } from './glyphs';
import { romanizeHangul } from './hangul';
import { crc32 } from './zip';
import { altText, boxElement, cleanName, controlState, fieldControl, fieldKind, firstText, hasRole, headingElement, headingLevels, inputElement, isIcon, selectBox, textElement, VISUALLY_HIDDEN, type ControlState, type Element, type FieldKind, type HeadingLevel } from './exportMarkup';

const JUSTIFY_CSS = { start: 'flex-start', center: 'center', end: 'flex-end', 'space-between': 'space-between' } as const;
const ALIGN_CSS = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch' } as const;

/** 묶어 받을 때의 텍스트 파일 하나. path는 묶음 안의 상대 경로(폴더 구분은 /)다. */
export interface ExportFile { path: string; data: string }

/**
 * 내보낸 결과. code는 미리보기용 한 파일 TSX이고 첫 줄들에서 cssFile(같은 폴더의 CSS 파일, 내용은 css)과 그림을 import한다.
 * files는 프로젝트에 넣을 형태로 나눈 파일들이다(화면 파일, components/컴포넌트별 TSX·CSS, components/index.ts, tokens.css).
 * assets는 코드와 CSS가 쓰는 그림 id 목록이다(묶어 받기용). missingAssets는 디자인이 쓰지만 파일이 없어 빈 자리(체크무늬)로 낸 그림 id다.
 */
/** assetFiles는 코드가 쓰는 그림 id → assets 폴더 안의 파일 이름이다. zip은 그림을 이 이름으로 넣는다. */
export interface ExportResult { name: string; code: string; css: string; cssFile: string; assets: string[]; assetFiles: Record<string, string>; missingAssets: string[]; files: ExportFile[] }

/**
 * assetFile: 그림 id → assets 폴더 안의 파일 이름(확장자 포함). 없으면 id를 그대로 쓴다.
 * hasAsset: 그 그림 파일이 있는지. 없는 그림을 import하면 받은 코드가 빌드되지 않으므로 빈 자리로 낸다. 없으면 모두 있다고 본다.
 */
export interface ExportOptions { assetFile?: (assetId: string) => string; hasAsset?: (assetId: string) => boolean }

function identifier(name: string): string {
  const parts = name.normalize('NFKD').replace(/[^a-zA-Z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const result = parts.map((part) => part[0]!.toUpperCase() + part.slice(1)).join('');
  return /^[A-Za-z]/.test(result) ? result : `Design${result}`;
}


/**
 * 화면 컴포넌트 이름. 레이어 기본 이름(Frame 1707482846)이면 Screen이다.
 * 영어 없이 한글뿐인 이름은 로마자로 옮긴 앞 네 단어를 쓴다. 모두 Screen이 되면 따로 내보낸 두 화면의 CSS 클래스가 겹친다.
 */
function screenName(root: DesignNode): string {
  if (meaningfulName({ ...root, type: 'frame' })) return identifier(root.name);
  const romanized = romanizeHangul(root.name);
  if (romanized === root.name || !meaningfulName({ ...root, name: romanized, type: 'frame' })) return 'Screen';
  return identifier(romanized.replace(/[^a-zA-Z0-9]+/g, ' ').trim().split(/\s+/).slice(0, 4).join(' '));
}

/** 디자인 도구가 붙인 기본 이름(Frame 12, Group, Rectangle 3, Auto layout 등). 클래스 이름으로 쓰면 뜻이 없다. */
const GENERIC_LAYER = /^(frame|group|rectangle|rect|ellipse|vector|line|polygon|star|union|subtract|intersect|intersection|exclude|layer|text|auto-layout|container|div|instance|component|shape|image|img|bounding-box|mask|path|el)?(-copy)?(-\d+)*$/;

/**
 * 레이어 이름에서 뜻 있는 클래스 조각. 기본 이름, 숫자가 긴 이름(frame-1707482846), 글 내용을 그대로 쓴 글자 레이어 이름은 버린다.
 * 'Button/Primary', '24/Arrow forward' 같은 경로 이름은 전체를, 안 되면 마지막 조각을 쓰고, 길면 앞 네 단어만 남긴다.
 */
function meaningfulName(node: Pick<DesignNode, 'name' | 'type' | 'text'>): string | undefined {
  // 글자 레이어 이름은 기본으로 글 내용이다. 두 단어까지(Title, Help text)는 이름으로 쓰고, 문장이면 버린다.
  if (node.type === 'text' && node.text !== undefined && node.name.trim() === node.text.trim() && node.text.trim().split(/\s+/).length > 2) return undefined;
  for (const raw of [node.name, cleanName(node.name)]) {
    const name = kebab(raw, '');
    if (!name || name.startsWith('-') || /\d{4,}/.test(name) || GENERIC_LAYER.test(name)) continue;
    return name.split('-').slice(0, 4).join('-');
  }
  return undefined;
}

/** 이름에 뜻이 없을 때 쓰는 역할 이름. 요소 종류·레이아웃 방향·그림 여부로 고른다(title, text, icon, row, stack 등). */
function roleClass(node: DesignNode, element: Element): string {
  const tags: Record<string, string> = {
    h1: 'title', h2: 'title', h3: 'title', h4: 'title', p: 'text', a: 'link', button: 'button', img: 'image', svg: 'icon', input: 'input', textarea: 'input',
    nav: 'nav', header: 'header', footer: 'footer', section: 'section'
  };
  if (element.tag === 'label') return node.type === 'text' ? 'label' : 'field';
  if (tags[element.tag]) return tags[element.tag]!;
  if (element.attrs.includes('aria-hidden="true"')) return 'icon';
  if (node.type === 'text') return 'text';
  if (node.layout) return node.layout.type === 'grid' ? 'grid' : node.layout.direction === 'row' ? 'row' : 'stack';
  if (node.fills.some((paint) => paint.type === 'image')) return 'media';
  if (!node.children?.length) return node.type === 'ellipse' ? 'circle' : 'shape';
  return 'box';
}

/** JSX 안에서 변수 이름으로 쓸 수 없는 낱말. prop 이름이 이것과 같으면 구조 분해가 문법 오류가 된다. */
const RESERVED = new Set(['break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof', 'new', 'null', 'return', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void', 'while', 'with', 'yield', 'let', 'static', 'implements', 'interface', 'package', 'private', 'protected', 'public', 'await', 'arguments', 'eval']);

/** 컴포넌트 코드가 직접 쓰는 이름. prop이 이 이름을 가지면 덮어써지므로 피한다. */
const LOCAL_NAMES = ['style', 'className', 'rest', 'props', 'fieldId', 'key', 'ref', 'children'];

/** 스타일을 만들 때 도형 밖에서 알아야 하는 것. fluid는 화면 루트, control은 입력 요소(input·textarea), asset은 그림 파일 이름(파일이 없으면 null)이다. */
interface StyleHints { fluid?: boolean; control?: boolean; asset: (assetId: string) => string | null; flowParent?: boolean }

/**
 * JSX 속성 값. JSX 속성 문자열은 \n 같은 escape를 풀지 않고(글자 그대로 \n이 보인다) &amp; 같은 HTML 개체는 푼다.
 * escape나 &가 든 값은 JS 식으로 감싸 디자인 글자 그대로 넘긴다.
 */
function jsxValue(value: string): string {
  const literal = JSON.stringify(value);
  return /[\\&]/.test(literal) ? `{${literal}}` : literal;
}

/** CSS url()에 쓸 그림 경로. 파일이 없으면 null이라 paintsToBackground가 빈 자리(체크무늬)를 그린다. */
const assetUrl = (asset: StyleHints['asset']) => (assetId: string): string | null => { const file = asset(assetId); return file === null ? null : `./assets/${file}`; };

/**
 * 부모 안에서의 위치와 크기. 오토 레이아웃 부모의 흐름 안에 있으면 좌표 없이 크기 규칙만 쓰고(S4-05),
 * 그렇지 않으면 부모 기준 좌표를 제약(constraints)에 맞춰 쓴다.
 * 화면 루트는 원래 폭을 최대 폭으로 두고 좁은 화면에서는 줄어든다.
 */
function placement(node: DesignNode, parent: DesignNode | null, hints: Partial<StyleHints> = {}): Style {
  if (!parent) {
    if (hints.fluid) return { position: 'relative', width: '100%', maxWidth: node.width, minHeight: node.height, boxSizing: 'border-box' };
    // 오토 레이아웃 높이가 내용에 맞춤(hug)이면 인스턴스 글이 길어질 때 Figma처럼 늘어나야 한다. 디자인 높이는 최소값으로 지킨다.
    const hugHeight = Boolean(node.layout) && node.item?.v === 'auto';
    return { position: 'relative', width: node.width, ...(hugHeight ? { minHeight: node.height } : { height: node.height }), boxSizing: 'border-box' };
  }
  const inFlow = Boolean(parent.layout) && !node.item?.absolute;
  return inFlow ? flowPlacement(node, parent, Boolean(hints.control)) : absolutePlacement(node, parent, Boolean(hints.flowParent));
}

/**
 * 부모 기준 절대 위치. 부모가 프레임이고 서로 회전이 없으면 제약을 CSS로 옮긴다:
 * right·bottom은 반대쪽 거리, center는 50% 기준 거리, left-right·top-bottom은 양쪽 거리(크기는 따라 늘어남), scale은 비율.
 */
function absolutePlacement(node: DesignNode, parent: DesignNode, flowParent = false): Style {
  // 부모의 지역 좌표로 옮긴다. 부모 요소가 자기 회전·반전을 CSS로 다시 적용하므로, 페이지 좌표 차이를 그대로 쓰면 두 번 적용된다.
  const local = applyPoint(invert(worldMatrix(parent)), center(node));
  const left = round(local.x - node.width / 2);
  const top = round(local.y - node.height / 2);
  const relative = multiply(invert(linearPart(parent.transform)), linearPart(node.transform));
  const straight = Math.abs(relative[1]) < 1e-6 && Math.abs(relative[2]) < 1e-6;
  // 흐름 배치로 바꾼 그룹도 프레임처럼 크기가 바뀌므로 제약을 따른다.
  const constraints = (parent.type === 'frame' || flowParent) && straight ? node.constraints : undefined;
  const sides: Style = {
    ...axisPlacement(constraints?.h ?? 'left', left, node.width, parent.width, ['left', 'right', 'width']),
    ...axisPlacement(constraints?.v ?? 'top', top, node.height, parent.height, ['top', 'bottom', 'height'])
  };
  // 사람이 읽기 쉬운 순서(left, top, right, bottom, width, height)로 적는다.
  const style: Style = { position: 'absolute' };
  for (const key of ['left', 'top', 'right', 'bottom', 'width', 'height']) if (sides[key] !== undefined) style[key] = sides[key]!;
  style.boxSizing = 'border-box';
  return style;
}

/** 한 축의 제약을 CSS 속성으로. keys는 [시작 쪽, 끝 쪽, 크기] 속성 이름이다. */
function axisPlacement(constraint: string, start: number, size: number, parentSize: number, keys: [string, string, string]): Style {
  const [from, to, length] = keys;
  const end = round(parentSize - start - size);
  switch (constraint) {
    case 'right': case 'bottom': return { [to]: end, [length]: size };
    case 'center': {
      const offset = round(start - parentSize / 2);
      return { [from]: offset === 0 ? '50%' : `calc(50% ${offset < 0 ? '-' : '+'} ${Math.abs(offset)}px)`, [length]: size };
    }
    case 'left-right': case 'top-bottom': return { [from]: start, [to]: end };
    case 'scale': return { [from]: percent(start, parentSize), [length]: percent(size, parentSize) };
    default: return { [from]: start, [length]: size };
  }
}

/**
 * 오토 레이아웃 흐름 안의 크기 규칙. 입력 요소는 글자에 맞춘(hug) 크기 대신 상자의 남는 폭을 채운다.
 * 입력창이 placeholder 글자 폭(예: 24px)으로 나오면 실제로 쓸 수 없기 때문이다.
 */
function flowPlacement(node: DesignNode, parent: DesignNode, control: boolean): Style {
  const layout = parent.layout!;
  if (layout.type === 'grid') return gridPlacement(node, control);
  const row = layout.direction === 'row';
  const style: Style = { position: 'relative', boxSizing: 'border-box', flexShrink: 0 };
  const sizes = { h: node.item?.h ?? 'fix', v: node.item?.v ?? 'fix' };
  const main = row ? sizes.h : sizes.v;
  const cross = row ? sizes.v : sizes.h;
  if (main === 'fill' || (control && main === 'auto' && row)) style.flex = '1 1 0';
  else if (main === 'fix' || control) style[row ? 'width' : 'height'] = row ? node.width : node.height;
  if (cross === 'fill') style.alignSelf = 'stretch';
  else if (cross === 'fix' || control) style[row ? 'height' : 'width'] = row ? node.height : node.width;
  if (node.item?.alignSelf && cross !== 'fill') style.alignSelf = ALIGN_CSS[node.item.alignSelf];
  // flex 항목의 기본 min-width(auto)는 내용보다 작게 줄지 않는다. 채우기 항목이 실제로 줄어들 수 있게 0으로 둔다.
  if (control || (row && main === 'fill')) style.minWidth = 0;
  // 고정 폭도 부모보다 넓어지지는 않게 한다. 디자인 폭에서는 그대로이고, 화면이 좁아져 부모가 줄면 함께 줄어든다.
  if (typeof style.width === 'number') style.maxWidth = '100%';
  for (const key of ['minWidth', 'maxWidth', 'minHeight', 'maxHeight'] as const) if (node.item?.[key] !== undefined) style[key] = node.item[key]!;
  return style;
}

/**
 * Grid 칸 안의 크기와 자리. 채우기는 칸 크기로 늘이고(justify-self·align-self: stretch), 고정은 크기를 적는다.
 * 칸이 지정된 자식은 grid-row·grid-column(1부터)을 적고, 나머지는 CSS 자동 배치(편집기 엔진과 같은 행 순서)에 맡긴다.
 */
function gridPlacement(node: DesignNode, control: boolean): Style {
  const style: Style = { position: 'relative', boxSizing: 'border-box', minWidth: 0 };
  const cell = node.item?.gridCell;
  if (cell) { style.gridRow = String(cell.row + 1); style.gridColumn = String(cell.column + 1); }
  const h = node.item?.h ?? 'fix';
  const v = node.item?.v ?? 'fix';
  if (h === 'fill' || control) style.justifySelf = 'stretch';
  else if (h === 'fix') { style.width = node.width; style.maxWidth = '100%'; }
  if (v === 'fill') style.alignSelf = 'stretch';
  else if (v === 'fix' || control) style.height = node.height;
  for (const key of ['minWidth', 'maxWidth', 'minHeight', 'maxHeight'] as const) if (node.item?.[key] !== undefined) style[key] = node.item[key]!;
  return style;
}

/** Grid 컨테이너 CSS. 트랙은 편집기와 같은 글자(1fr 120px auto)로, 모자란 행은 내용에 맞춤(grid-auto-rows: auto)이다. */
function gridStyle(layout: GridLayout): Style {
  return {
    display: 'grid', gridTemplateColumns: formatTracks(layout.columns), ...(layout.rows.length ? { gridTemplateRows: formatTracks(layout.rows) } : {}), gridAutoRows: 'auto',
    columnGap: layout.columnGap, rowGap: layout.rowGap, justifyItems: layout.justifyItems, alignItems: layout.alignItems,
    padding: layout.padding.map((value) => `${value}px`).join(' ')
  };
}

function layoutStyle(node: DesignNode): Style {
  if (!node.layout) return {};
  if (node.layout.type === 'grid') return gridStyle(node.layout);
  const { direction, gap, crossGap, padding, justify, align, wrap } = node.layout;
  return {
    display: 'flex', flexDirection: direction, justifyContent: JUSTIFY_CSS[justify], alignItems: ALIGN_CSS[align],
    // 자동 간격(space-between)은 gap을 쓰지 않는다. 편집기 레이아웃 엔진과 같은 규칙이다.
    ...(justify === 'space-between' && !wrap ? {} : { [direction === 'row' ? 'columnGap' : 'rowGap']: gap }),
    ...(wrap ? { flexWrap: 'wrap', [direction === 'row' ? 'rowGap' : 'columnGap']: crossGap } : {}),
    padding: padding.map((value) => `${value}px`).join(' ')
  };
}

/** 채우기. 단색 하나뿐이면 background-color로 쓰고(퍼블리셔가 고치기 쉬운 형태), 여러 겹·그라디언트·그림은 background 겹으로 쓴다. */
function fillStyle(node: DesignNode, asset: StyleHints['asset']): Style {
  if (node.type !== 'frame' && node.type !== 'rectangle' && node.type !== 'ellipse') return {};
  // 색 보정한 그림은 요소가 아니라 ::before 겹에 그린다(addRule).
  if (adjustedImageFill(node)) return {};
  const [bottom, ...rest] = node.fills;
  if (bottom?.type === 'solid') {
    const color = withAlpha(bottom.color, bottom.opacity ?? 1);
    // 위 겹이 그라디언트뿐이면 background-image로 따로 쓴다. 그림 겹은 위치·크기까지 담은 background 줄임 속성이 필요하다.
    if (rest.length === 0) return { backgroundColor: color };
    if (rest.every((paint) => paint.type !== 'image')) return { backgroundColor: color, backgroundImage: paintsToBackground(rest, node.width, node.height, () => null)! };
  }
  const background = paintsToBackground(node.fills, node.width, node.height, assetUrl(asset));
  return background ? { background } : {};
}

/** 도형 하나의 스타일(위치·크기·채우기·선·효과·변환·글자). 토큰·글자 변수로 바꾸기 전 값이다. */
function styleFor(node: DesignNode, parent: DesignNode | null, hints: StyleHints): Style {
  const style: Style = { ...placement(node, parent, hints), ...layoutStyle(node), ...fillStyle(node, hints.asset) };
  Object.assign(style, strokeAndEffectCss(node));
  if (node.opacity !== undefined) style.opacity = node.opacity;
  if (node.type === 'ellipse') style.borderRadius = '50%';
  if (node.radius) style.borderRadius = node.radius;
  if (node.type === 'frame' && node.clipContent !== false) style.overflow = 'hidden';
  // CSS 변환은 부모 변환 위에 쌓이므로 부모에 대한 상대 행렬만 쓴다. 뒤집힌 도형은 회전 뒤 좌우 반전으로 쓴다(rotationDegrees가 반전을 뺀 각도를 준다).
  const relative = parent ? multiply(invert(linearPart(parent.transform)), linearPart(node.transform)) : node.transform;
  const degrees = rotationDegrees(relative);
  const turns = [degrees ? `rotate(${degrees}deg)` : '', isFlipped(relative) ? 'scaleX(-1)' : ''].filter(Boolean);
  if (turns.length) style.transform = turns.join(' ');
  if (node.type === 'text') {
    // Figma의 자동 폭 글자(Auto width)는 줄을 바꾸지 않는다. 브라우저 글꼴이 1~2px 넓게 그려져도 디자인 폭에서 한 줄을 지킨다
    // (디자인 폭보다 좁은 화면에서는 줄을 바꾸도록 미디어 규칙이 되돌린다). 고정 폭 글자는 상자보다 긴 낱말(공백 없는 URL·더미 글자)을
    // Figma처럼 낱말 안에서 바꾼다.
    Object.assign(style, textCss(node), { display: 'flex', flexDirection: 'column', ...(autoWidthText(node) ? { whiteSpace: 'pre' } : { whiteSpace: 'pre-wrap', overflowWrap: 'break-word' }) });
    style.fontSize = node.fontSize ?? 18;
    if (node.fontFamily) style.fontFamily = fontStack(node.fontFamily);
    // 제목 요소의 기본 굵기(bold)를 이기도록 보통 굵기도 적는다.
    style.fontWeight = node.fontWeight ?? 400;
  }
  // 글자 상자는 높이를 최소값으로 둔다. 좁은 화면에서 줄이 늘면 상자도 늘어나 아래 내용과 겹치지 않는다(입력 요소는 높이 고정).
  // 오토 레이아웃 상자는 디자인 폭에서 글꼴 차이로 커지지 않도록 기본은 고정하고, 좁은 화면 미디어 쿼리에서만 풀어 준다(stackOnNarrow).
  if (typeof style.height === 'number' && !hints.control && node.type === 'text') {
    style.minHeight = style.height;
    delete style.height;
  }
  return style;
}

/**
 * 글자 크기·굵기·글꼴·줄 높이를 글자 스타일 변수 하나(font: var(--font-…))로 묶는다.
 * 글꼴 이름이 없거나 글자 크기가 토큰에 연결된 텍스트는 그대로 둔다(연결된 토큰 변수를 살리기 위해).
 */
function withTypography(style: Style, node: DesignNode, vars: TokenVars): Style {
  if (node.type !== 'text' || !node.fontFamily || node.tokens?.fontSize) return style;
  const { fontSize: _size, fontWeight: _weight, fontFamily: _family, lineHeight: _line, ...rest } = style;
  return { ...rest, font: typographyVar(vars, { family: node.fontFamily, stack: fontStack(node.fontFamily), size: node.fontSize ?? 18, weight: node.fontWeight ?? 400, lineHeight: node.lineHeight }) };
}

/**
 * variant 속성 하나. state가 있으면 값이 모두 상호작용 상태(Default·Hover·Pressed·Focus·Disabled)인 속성이다.
 * 이 속성은 prop이 아니라 CSS 가상 클래스(:hover, :active, :focus-visible)가 되고, Disabled 값이 있으면 prop 이름(prop)은 disabled다.
 */
interface VariantProp { key: string; prop: string; values: string[]; boolean: boolean; state?: VariantState }
type StateKind = 'rest' | 'hover' | 'active' | 'focus' | 'disabled';
interface VariantState { kinds: ReadonlyMap<string, StateKind>; disabled?: string }

/** 상태 값 이름. active는 탭의 '선택됨'으로도 쓰여 넣지 않는다. */
const STATE_KINDS: Record<string, StateKind> = {
  default: 'rest', normal: 'rest', rest: 'rest', enabled: 'rest', idle: 'rest', static: 'rest',
  hover: 'hover', hovered: 'hover', mouseover: 'hover', pressed: 'active', press: 'active', clicked: 'active',
  focus: 'focus', focused: 'focus', focusvisible: 'focus', disabled: 'disabled', inactive: 'disabled'
};
const STATE_ORDER: Record<StateKind, number> = { rest: 0, hover: 1, focus: 2, active: 3, disabled: 4 };

/** 값이 모두 상태 이름이고 쉬는 상태와 다른 상태가 함께 있으면 상태 속성이다. */
function variantState(values: readonly string[]): VariantState | undefined {
  const kinds = new Map(values.map((value) => [value, STATE_KINDS[value.toLowerCase().replace(/[\s_-]+/g, '')]] as const));
  if ([...kinds.values()].some((kind) => !kind)) return undefined;
  const found = new Set(kinds.values());
  if (!found.has('rest') || found.size < 2) return undefined;
  return { kinds: kinds as Map<string, StateKind>, disabled: values.find((value) => kinds.get(value) === 'disabled') };
}

function stateKind(plan: ComponentPlan, member: Component): StateKind {
  const item = plan.variantProps.find((prop) => prop.state);
  return item ? item.state!.kinds.get(member.variant?.[item.key] ?? '') ?? 'rest' : 'rest';
}

/** 출력할 컴포넌트 하나(variant 세트면 세트 전체)의 이름과 props 구성. */
interface ComponentPlan {
  name: string;
  members: Component[];
  /**
   * 텍스트 레이어 이름(같은 이름이 또 나오면 '이름#2') → prop 이름. variant끼리 같은 이름·순번의 텍스트는 같은 prop을 쓴다.
   * 컴포넌트 속성에 연결된 텍스트는 빠진다. textKeys는 메인 안 텍스트 도형 id → prop 이름이다.
   */
  textProps: Map<string, string>;
  textKeys: Map<string, string>;
  /** 컴포넌트 속성 id → prop 이름·종류·기본값. 텍스트 속성은 문자열 prop, 불리언 속성은 조건부 렌더 prop이 된다. */
  componentProps: Map<string, { prop: string; type: 'text' | 'boolean'; defaultValue: string | boolean }>;
  variantProps: VariantProp[];
  code: string[];
  owner: Owner;
  /** 컴포넌트 루트의 HTML 태그. 반복 항목에 role="listitem"을 줄 수 있는지(div일 때만) 볼 때 쓴다. */
  rootTag?: string;
}

/** 파일 하나(컴포넌트 또는 화면)가 쓰는 것. 파일을 나눠 낼 때 import 줄을 만든다. */
interface Owner { name: string; uses: Set<string>; images: Set<string>; usesId: boolean }

/** 렌더 한 번의 결과. rules는 아직 파일 규칙(state.rules)에 붙이지 않은 이 렌더의 CSS 규칙이다. */
interface Rendered { body: string[]; usesId: boolean; rules: CssRule[]; rootTag?: string; api?: ScreenApi }

/**
 * 화면 컴포넌트가 밖에 여는 prop. 프로토타입의 화면 이동은 onNavigate(프레임 이름), 오버레이는 open과 onOpenChange, 뒤로는 onBack이다.
 * 입력란은 값 prop과 바뀜 콜백(emailValue, onEmailChange)을 받는다. names는 겹치지 않게 이미 쓴 prop 이름이다.
 */
interface ScreenApi { navigate: boolean; overlay: boolean; back: boolean; controls: Array<{ value: string; change: string }>; names: Set<string> }

function screenApiProps(api: ScreenApi): Array<{ name: string; type: string }> {
  return [
    ...(api.navigate ? [{ name: 'onNavigate', type: '(screen: string) => void' }] : []),
    ...(api.overlay ? [{ name: 'open', type: 'boolean' }, { name: 'onOpenChange', type: '(open: boolean, overlay: string) => void' }] : []),
    ...(api.back ? [{ name: 'onBack', type: '() => void' }] : []),
    ...api.controls.flatMap((control) => [{ name: control.value, type: 'string' }, { name: control.change, type: '(value: string) => void' }])
  ];
}

/** 화면이 연결을 처리하는 prop을 쓰는지. 컴포넌트 안 연결은 이 prop을 바깥으로 열고, 쓰는 쪽이 자기 prop을 넘긴다. */
type LinkFlags = Pick<ScreenApi, 'navigate' | 'overlay' | 'back'>;
const NO_LINKS: LinkFlags = { navigate: false, overlay: false, back: false };

function flagOf(action: InteractionAction): Partial<LinkFlags> {
  if (action.type === 'navigate') return { navigate: true };
  if (action.type === 'back') return { back: true };
  if (action.type === 'open-overlay' || action.type === 'toggle-overlay' || action.type === 'close-overlay') return { overlay: true };
  return {};
}

/**
 * 컴포넌트(세트면 모든 variant)의 메인과 그 안 중첩 컴포넌트가 가진 클릭 연결의 종류. 화면을 그리기 전에 알아야
 * 인스턴스 한 줄에 onNavigate 등을 넘길 수 있으므로 렌더와 상관없이 메인 트리를 훑어 정한다.
 */
function linkFlags(state: ExportState, componentId: string, seen = new Set<string>()): LinkFlags {
  const component = state.doc.components[componentId];
  if (!component) return NO_LINKS;
  const key = component.setId ?? component.id;
  const cached = state.linkFlags.get(key);
  if (cached) return cached;
  if (seen.has(key)) return NO_LINKS;
  seen.add(key);
  const flags = { ...NO_LINKS };
  const members = component.setId ? Object.values(state.doc.components).filter((item) => item.setId === component.setId) : [component];
  for (const member of members) {
    const main = mainOf(state.doc, member);
    if (!main) continue;
    for (const node of walkPage(main.page, [main.node.id])) {
      const action = node.id === main.node.id ? undefined : clickAction(node);
      if (action) Object.assign(flags, flagOf(action));
      if (node.id !== main.node.id && node.componentId && node.componentId !== componentId) {
        const inner = linkFlags(state, node.componentId, seen);
        flags.navigate ||= inner.navigate; flags.overlay ||= inner.overlay; flags.back ||= inner.back;
      }
    }
  }
  state.linkFlags.set(key, flags);
  return flags;
}

/** 누르면 일어나는 프로토타입 동작. 마우스 올리기·시간 지남 연결은 코드로 내지 않는다. */
function clickAction(node: DesignNode): InteractionAction | undefined {
  return node.interactions?.find((item) => item.trigger === 'click')?.action;
}

/** 연결이 있는 도형의 역할. 화면 이동·URL은 링크, 오버레이·뒤로는 버튼이다. 이름이나 퍼블리셔가 정한 역할이 있으면 그것을 따른다. */
function clickRole(node: DesignNode): LayerRole | undefined {
  const action = clickAction(node);
  if (!action || node.role || hasRole(node, 'button') || hasRole(node, 'link')) return undefined;
  return action.type === 'navigate' || action.type === 'open-url' ? 'link' : 'button';
}

function frameName(context: RenderContext, id: string | undefined): string {
  for (const page of context.state.doc.pages) if (id && page.objects[id]) return page.objects[id]!.name;
  return context.page.objects[context.rootId]?.name ?? '';
}

/** 연결의 클릭 처리 속성. a 요소의 URL 연결은 href가 된다. 쓴 화면 prop을 api에 표시한다. */
function clickAttrs(context: RenderContext, node: DesignNode, tag: string): string[] {
  const action = clickAction(node);
  const api = context.api ?? context.links;
  if (!action || !api) return [];
  switch (action.type) {
    case 'navigate':
      api.navigate = true;
      return [`onClick={(event) => { event.preventDefault(); onNavigate?.(${JSON.stringify(frameName(context, action.destination))}); }}`];
    case 'open-url': {
      // 파일에서 온 주소라 http·https만 코드에 쓴다(javascript: 등은 버린다).
      const url = safeUrl(action.url);
      if (!url) return [];
      return tag === 'a' ? [`href=${jsxValue(url)}`, 'target="_blank"', 'rel="noreferrer"'] : [`onClick={() => window.open(${JSON.stringify(url)}, '_blank', 'noreferrer')}`];
    }
    case 'open-overlay':
    case 'toggle-overlay': {
      api.overlay = true;
      const next = action.type === 'toggle-overlay' ? '!open' : 'true';
      return ['aria-haspopup="dialog"', 'aria-expanded={open ?? false}', `onClick={() => onOpenChange?.(${next}, ${JSON.stringify(frameName(context, action.destination))})}`];
    }
    case 'close-overlay':
      api.overlay = true;
      return [`onClick={() => onOpenChange?.(false, ${JSON.stringify(frameName(context, action.destination))})}`];
    case 'back':
      api.back = true;
      return ['onClick={() => onBack?.()}'];
  }
}

const CONTROL_WORDS = new Set(['placeholder', 'text', 'input', 'label', 'value', 'field', 'textfield', 'textbox', 'hint']);

/** 화면 입력란의 값·콜백 prop 이름. 레이어 이름(뜻이 없으면 placeholder 글자)에서 짓는다. */
function controlProps(context: RenderContext, node: DesignNode): { value: string; change: string } {
  const api = context.api!;
  // 'Placeholder', 'Password Input'처럼 입력란 일반 단어는 빼고, 남는 것이 없으면 placeholder 글자로 짓는다.
  const words = (meaningfulName(node) ? node.name : '').split(/[^A-Za-z0-9]+/).filter((word) => word && !CONTROL_WORDS.has(word.toLowerCase()));
  const base = identifier(words.join(' ') || node.text || 'Field');
  const unique = (name: string): string => { let next = name; for (let n = 2; api.names.has(next); n++) next = `${name}${n}`; api.names.add(next); return next; };
  const control = { value: unique(`${base[0]!.toLowerCase()}${base.slice(1)}Value`), change: unique(`on${base}Change`) };
  api.controls.push(control);
  return control;
}

/**
 * 파일 하나를 만드는 동안의 상태. rules는 CSS 규칙을 쓸 순서대로 모은다(컴포넌트 규칙이 그것을 쓰는 쪽보다 앞).
 * images는 img로 낸 그림 id → import 변수 이름, assets는 코드·CSS가 쓴 모든 그림 id, missing은 파일이 없어 빈 자리로 낸 그림 id다.
 * flow는 화면을 흐름 배치로 바꾼 결과(inferFlow)의 요소별 margin과 레이아웃을 새로 붙인 컨테이너다. 컴포넌트 내보내기에는 없다.
 * illustrations는 SVG 파일 하나로 낼 일러스트 도형 id, generated는 그렇게 만든 파일(도형 id → assets 안 파일 이름과 내용)이다.
 */
interface ExportState {
  /** 컴포넌트(세트) id → 그 안 클릭 연결 종류. */
  linkFlags: Map<string, LinkFlags>;
  doc: DesignDocument; plans: Map<string, ComponentPlan>; names: Set<string>; classes: Set<string>; rules: CssRule[]; vars: TokenVars;
  images: Map<string, string>; assets: Set<string>; missing: Set<string>; assetFile: (assetId: string) => string; hasAsset: (assetId: string) => boolean; usesId: boolean;
  flow: { margins: ReadonlyMap<string, FlowMargin>; inferred: ReadonlySet<string>; zIndex: ReadonlyMap<string, number>; gutters: ReadonlySet<string>; wrappers?: ReadonlySet<string>; overlays?: ReadonlySet<string> };
  illustrations: ReadonlySet<string>; generated: Map<string, { file: string; data: string }>;
  /** 그림 id → 사람이 읽는 파일 이름(레이어 이름-해시 앞 6자.확장자). 처음 쓴 도형의 이름으로 정한다. */
  assetNames: Map<string, string>;
  /** 내보낸 루트(선택한 도형) id. */
  rootId: string;
  /** Figma 노드 id → 그 요소를 낸 파일 주인(화면·컴포넌트 이름)과 클래스. export-manifest.json에 쓴다. */
  nodeClasses: Map<string, { owner: string; className: string }>;
}

/** 내보내기가 만든 파일(일러스트 SVG)을 가리키는 그림 키. 저장소 그림 id와 섞이지 않게 앞에 붙인다. */
const GENERATED = 'generated:';
const assetPath = (state: ExportState, key: string): string => (key.startsWith(GENERATED) ? key.slice(GENERATED.length) : state.assetNames.get(key) ?? state.assetFile(key));

/**
 * 그림 파일 이름을 정한다. 'burger-photoroom-213f8d.png'처럼 레이어 이름과 그림 id(내용 해시) 앞 6자다.
 * 레이어 이름에 뜻이 없으면(Rectangle 3, 한글만 등) image다. 확장자는 assetFile이 준 이름의 것을 쓴다.
 */
function nameAsset(state: ExportState, assetId: string, node: DesignNode): void {
  if (assetId.startsWith(GENERATED) || state.assetNames.has(assetId)) return;
  const ext = /\.[a-z0-9]+$/i.exec(state.assetFile(assetId))?.[0] ?? '';
  const base = meaningfulName(node) ?? 'image';
  const hash = assetId.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  const taken = new Set(state.assetNames.values());
  let file = `${base}-${hash.slice(0, 6)}${ext}`;
  for (let length = 8; taken.has(file) && length <= hash.length; length += 2) file = `${base}-${hash.slice(0, length)}${ext}`;
  for (let n = 2; taken.has(file); n++) file = `${base}-${hash.slice(0, 6)}-${n}${ext}`;
  state.assetNames.set(assetId, file);
}

/**
 * 일러스트로 볼 최소 도형 수와 최소 크기. 이보다 적거나 작은 아이콘(24px 등)은 인라인 svg가 색을 바꾸기 쉬워 그대로 둔다.
 * 도형 20개 이상인 탈것·사물 그림(Urban 카드의 버스·기차 20~49개)도 파일로 내야 모바일에서 함께 줄어든다.
 */
const ILLUSTRATION_MIN_SHAPES = 20;
const ILLUSTRATION_MIN_SIZE = 48;

/**
 * SVG 파일 하나로 낼 일러스트. 도형(벡터·사각형·타원·불리언)이 20개 이상, 짧은 변 48px 이상이고 글·그림 채우기·인스턴스·인터랙션이 없는
 * 프레임·그룹 중 가장 바깥 것이다. 오토 레이아웃 프레임과 화면 루트는 빼고, 숨긴 도형은 세지 않는다.
 * 글은 SVG <img> 안에서 글꼴을 못 불러오고, 그림은 외부 파일을 못 불러오며, 인스턴스·인터랙션은 코드로 남아야 하기 때문이다.
 */
export function findIllustrations(page: Page, rootId: string, hidden: ReadonlySet<string>): Set<string> {
  const found = new Set<string>();
  const visit = (id: string): { shapes: number; blocked: boolean } => {
    const node = page.objects[id];
    if (!node || hidden.has(id)) return { shapes: 0, blocked: false };
    let shapes = node.type === 'vector' || node.path || node.boolOp || node.type === 'ellipse' || node.type === 'rectangle' ? 1 : 0;
    // 그림·장식 말고 다른 역할(버튼, 제목 등)을 정한 도형은 그 요소로 내야 하므로 일러스트에 넣지 않는다.
    let blocked = node.type === 'text' || Boolean(node.componentId && !node.mainInstance) || node.fills.some((paint) => paint.type === 'image') || Boolean(node.interactions?.length) || Boolean(node.role && node.role !== 'image' && node.role !== 'decoration');
    const kids = (node.children ?? []).map(visit);
    for (const kid of kids) { shapes += kid.shapes; blocked ||= kid.blocked; }
    // 회전한 묶음은 SVG 영역(회전 후 외곽)과 요소 상자가 달라 빼고, 뒤집기만 한 묶음은 상자가 같아 넣는다.
    const unrotated = Math.abs(node.transform[1]) < 1e-6 && Math.abs(node.transform[2]) < 1e-6;
    // 역할을 그림으로 정한 묶음은 도형 수·크기와 상관없이 일러스트다.
    const large = shapes >= ILLUSTRATION_MIN_SHAPES && Math.min(node.width, node.height) >= ILLUSTRATION_MIN_SIZE && !node.layout;
    if (id !== rootId && (node.type === 'frame' || node.type === 'group') && !blocked && unrotated && (large || (node.role === 'image' && shapes > 0))) {
      for (const inner of walkPage(page, [id])) if (inner.id !== id) found.delete(inner.id);
      found.add(id);
    }
    return { shapes, blocked };
  };
  visit(rootId);
  return found;
}

/**
 * 폼 필드 렌더 계획. 제목(label), 입력 상자, 입력으로 바꿀 글자의 도형 id.
 * described는 입력을 설명하는 도움말·오류 도형 id → id 꼬리(hint, error)다. 입력의 aria-describedby가 이 id들을 가리킨다.
 */
interface FieldPlan { kind: FieldKind; state: ControlState; labelId?: string; boxId?: string; controlId?: string; described: Map<string, 'hint' | 'error'> }

const ERROR_NAME = /error|invalid|오류|에러/i;
const HINT_NAME = /hint|help|helper|desc|caption|message|도움|안내|설명/i;

interface RenderContext {
  state: ExportState;
  page: Page;
  hidden: ReadonlySet<string>;
  /** 이 렌더 범위의 텍스트 prop 이름. 키는 도형 id. */
  textProp: (node: DesignNode) => string | undefined;
  /** 렌더를 시작한 루트 도형. 루트 안의 인스턴스만 컴포넌트 사용으로 바꾼다. */
  rootId: string;
  /** BEM 블록 이름(루트 클래스). 하위 요소는 `블록__요소`가 된다. */
  block: string;
  /** 이 렌더에서 만든 CSS 규칙. 렌더가 끝나면 state.rules 뒤에 붙인다. */
  rules: CssRule[];
  /** 입력창으로 바꿀 텍스트 id → 비밀번호 여부. input 이름 컨테이너를 만날 때 채운다. */
  inputs: Map<string, boolean>;
  /** 루트의 역할을 고를 때 함께 볼 이름. variant 메인의 레이어 이름은 'Size=L, Status=Default'처럼 속성뿐이라 세트 이름(예: Button)을 쓴다. */
  rootRoleName?: string;
  /** 컴포넌트를 렌더하는 중이면 true. 루트 규칙은 인스턴스 위치 클래스와 한 요소에 걸리므로 순서를 지킨다. */
  component: boolean;
  /** 화면(컴포넌트가 아닌 선택 도형) 루트면 true. 폭이 화면에 맞춰 줄어든다. */
  fluid: boolean;
  field?: FieldPlan;
  /** radio·checkbox 컴포넌트. 루트 label 안에 실제 input을 넣는다. */
  choice?: { type: 'radio' | 'checkbox'; state: ControlState };
  /** 이 렌더가 useId로 만든 fieldId를 쓰는지. */
  usesId: boolean;
  /** 제목 글자(와 역할이 heading인 컨테이너)의 단계. 화면마다 h1은 하나다. */
  headings: ReadonlyMap<string, HeadingLevel>;
  /** 불리언 컴포넌트 속성으로 보이기가 정해지는 도형의 prop 이름과 기본값. 조건부 렌더로 낸다. */
  visibleProp?: (node: DesignNode) => { prop: string; defaultValue: boolean } | undefined;
  /** 클래스 이름이 겹치지 않게 모으는 곳. variant를 합쳐 보는 시험 렌더는 따로 쓴다. */
  classes: Set<string>;
  owner: Owner;
  disabledProp?: string;
  /** 화면 렌더에서만 있다. 프로토타입 연결과 입력란이 쓰는 화면 prop을 모은다. */
  api?: ScreenApi;
  /** 컴포넌트 렌더에서만 있다. 컴포넌트 안 연결이 쓰는 prop(onNavigate 등)만 모은다(입력란은 화면처럼 제어하지 않는다). */
  links?: ScreenApi;
  /** 루트 요소에 더 붙일 속성(합친 variant의 data-* 속성). */
  rootAttrs: string[];
  rootTag?: string;
  /** 불리언 속성 조건으로 이미 감싼 도형 id(같은 도형을 두 번 감싸지 않게). */
  toggled: Set<string>;
}

/**
 * 내보내지 않을 숨긴 도형. 불리언 속성으로 보이기가 정해지는 도형(keep)은 숨겨져 있어도 남겨 조건부 렌더로 낸다.
 */
function hiddenIn(page: Page, rootId: string, keep: (node: DesignNode) => boolean = () => false): Set<string> {
  return new Set(walkPage(page, [rootId]).filter((node) => node.hidden && node.id !== rootId && !keep(node)).flatMap((node) => walkPage(page, [node.id]).map((item) => item.id)));
}

function uniqueName(state: ExportState, base: string): string {
  let name = base;
  for (let index = 2; state.names.has(name); index++) name = `${base}${index}`;
  state.names.add(name);
  return name;
}

function visibleChildren(context: Pick<RenderContext, 'page' | 'hidden'>, node: DesignNode): DesignNode[] {
  return (node.children ?? []).map((id) => context.page.objects[id]).filter((child): child is DesignNode => Boolean(child && !context.hidden.has(child.id)));
}

/**
 * variant Type 값으로 폼 필드인 컴포넌트에서 제목·입력 상자·입력 글자를 찾는다.
 * 상자는 이름이 Type 값(txt, select 등)이나 input인 자식, 없으면 선·채우기가 있고 글자가 든 프레임이다. 제목은 상자 앞의 글자 든 자식이다.
 */
function planField(page: Page, hidden: ReadonlySet<string>, root: DesignNode, variant: Record<string, string> | undefined, setName?: string): FieldPlan | undefined {
  const kind = fieldKind(variant, setName);
  if (!kind) return undefined;
  const children = visibleChildren({ page, hidden }, root);
  const named = (child: DesignNode): boolean => child.type !== 'text' && (child.name.trim().toLowerCase() === kind.value || hasRole(child, 'input'));
  const boxed = (child: DesignNode): boolean => child.type === 'frame' && Boolean(child.strokes?.length || child.fills.length) && Boolean(firstText(page, child, hidden));
  const box = children.find(named) ?? children.find(boxed);
  const before = box ? children.slice(0, children.indexOf(box)) : children;
  const label = before.find((child) => child.type === 'text' || Boolean(firstText(page, child, hidden)));
  const control = box && kind.control !== 'select' ? firstText(page, box, hidden) : undefined;
  // 상자 뒤의 글자 든 자식 중 이름이 오류·도움말인 것이 입력의 설명이다(같은 종류는 처음 것만).
  const described = new Map<string, 'hint' | 'error'>();
  for (const child of box ? children.slice(children.indexOf(box) + 1) : []) {
    if (child.type !== 'text' && !firstText(page, child, hidden)) continue;
    const role = ERROR_NAME.test(child.name) ? 'error' : HINT_NAME.test(child.name) ? 'hint' : null;
    if (role && ![...described.values()].includes(role)) described.set(child.id, role);
  }
  return { kind, state: controlState(variant), labelId: label?.id, boxId: box?.id, controlId: control?.id, described };
}

/** radio·checkbox 이름의 컴포넌트이고 글자가 있으면 label로 감쌀 선택 컨트롤이다. 글자 없는 동그라미만이면 아이콘으로 둔다. */
function planChoice(page: Page, root: DesignNode, roleName: string | undefined, variant: Record<string, string> | undefined): RenderContext['choice'] {
  const name = { name: roleName ?? root.name };
  const type = hasRole(name, 'radio') ? 'radio' : hasRole(name, 'checkbox') ? 'checkbox' : null;
  if (!type || !walkPage(page, [root.id]).some((node) => node.type === 'text')) return undefined;
  return { type, state: controlState(variant) };
}

/** 입력 컨트롤에 도움말·오류 글자를 잇는 aria-describedby를 붙인다. */
function withDescription(element: Element, field: FieldPlan): Element {
  if (field.described.size === 0) return element;
  const ids = [...field.described.values()].map((role) => `\${fieldId}-${role}`).join(' ');
  return { ...element, attrs: [...element.attrs, `aria-describedby={\`${ids}\`}`] };
}

/** 텍스트 도형의 요소. 필드 제목·입력 글자, input 이름 컨테이너의 입력 글자, 그 밖에는 이름으로 고른 글 요소다. */
function textOf(node: DesignNode, phrasing: boolean, context: RenderContext): Element {
  const field = context.field;
  if (field && node.id === field.controlId) { context.usesId = true; return withDescription(fieldControl(field.kind, field.state), field); }
  if (field && node.id === field.labelId) { context.usesId = true; return { tag: 'label', attrs: ['htmlFor={fieldId}'], reset: { margin: 0 }, phrasing: true }; }
  if (context.inputs.has(node.id)) return inputElement(context.inputs.get(node.id)!);
  if (!phrasing && (node.role === 'input' || node.role === 'password')) return inputElement(node.role === 'password');
  return textElement(node, phrasing, context.headings.get(node.id));
}

/**
 * 일러스트를 SVG 파일 하나와 그것을 가리키는 img로 낸다. 파일 이름은 레이어 이름에서 만들고(겹치면 번호), assets/ 아래에 둔다.
 * 글이 없으므로 줄나눔 측정은 쓰지 않고, 그림 채우기가 없으므로 그림 주소도 쓰지 않는다(findIllustrations가 걸러 둔다).
 */
function illustrationElement(node: DesignNode, context: RenderContext): Element {
  const { state } = context;
  let entry = state.generated.get(node.id);
  if (!entry) {
    const taken = new Set([...state.generated.values()].map((item) => item.file));
    // 'Frame', 'Group 12' 같은 기본 이름은 뜻이 없으므로 illustration으로 둔다.
    const base = kebab(meaningfulName(node) ?? 'illustration', 'illustration');
    let file = `${base}.svg`;
    for (let n = 2; taken.has(file); n++) file = `${base}-${n}.svg`;
    const data = nodesToSvg(context.page, [node.id], { image: () => null, measure: {} as CanvasRenderingContext2D }) ?? '<svg xmlns="http://www.w3.org/2000/svg"/>';
    entry = { file, data: `${data}\n` };
    state.generated.set(node.id, entry);
  }
  const alt = node.role === 'decoration' ? '' : altText(node.name);
  return { tag: 'img', attrs: [`alt=${jsxValue(alt)}`], reset: { display: 'block' }, phrasing: true, assetId: `${GENERATED}${entry.file}` };
}

/** 도형에 맞는 HTML 요소. input 이름 컨테이너를 만나면 그 안의 첫 텍스트를 입력창으로 예약한다. */
function elementOf(node: DesignNode, phrasing: boolean, context: RenderContext): Element {
  const linked = (context.api ?? context.links) && node.id !== context.rootId ? clickRole(node) : undefined;
  if (linked) node = { ...node, role: linked };
  if (node.type === 'text') return textOf(node, phrasing, context);
  if (node.path || node.type === 'vector') return { tag: 'svg', attrs: [], reset: {}, phrasing: true };
  if (context.state.illustrations.has(node.id)) return illustrationElement(node, context);
  const field = context.field;
  if (field && node.id === field.labelId) { context.usesId = true; return { tag: 'label', attrs: ['htmlFor={fieldId}'], reset: { display: 'block' }, phrasing: true }; }
  if (field && node.id === field.boxId && field.kind.control === 'select') { context.usesId = true; return withDescription(selectBox(field.state), field); }
  if (node.id === context.rootId && context.choice) return { tag: 'label', attrs: [], reset: { display: 'block', cursor: 'pointer' }, phrasing: true };
  const level = phrasing ? undefined : context.headings.get(node.id);
  if (level) return headingElement(level);
  // variant 루트의 레이어 이름은 'Size=Icon, Color=Blue'처럼 속성뿐이다. 역할은 세트 이름으로 고르고, 아이콘 버튼 이름은 아이콘 이름으로 한다.
  const label = node.id === context.rootId && context.rootRoleName ? iconLabel(context, node) ?? cleanName(context.rootRoleName) : undefined;
  if (node.id === context.rootId && context.rootRoleName) node = { ...node, name: `${context.rootRoleName} ${node.name}` };
  // 아이콘만 든 버튼·링크는 버튼·링크가 먼저다(장식으로 숨기면 누를 수 있는 요소가 사라진다).
  const interactive = hasRole(node, 'button') || hasRole(node, 'link') || hasRole(node, 'input');
  if (!interactive && (!node.role || node.role === 'decoration') && isIcon(context.page, node)) return { tag: 'span', attrs: ['aria-hidden="true"'], reset: { display: 'block' }, phrasing: true };
  const input = !phrasing && hasRole(node, 'input') ? firstText(context.page, node, context.hidden) : undefined;
  const any = hasRole(node, 'button') && walkPage(context.page, [node.id]).some((item) => item.type === 'text' && !context.hidden.has(item.id));
  const element = boxElement(node, phrasing, { any, input: Boolean(input), label });
  if (element.tag === 'label' && input) context.inputs.set(input.id, hasRole(node, 'password'));
  if (element.tag === 'img' && element.assetId && !context.state.hasAsset(element.assetId)) {
    // 파일이 없는 그림은 import하지 않고 빈 자리 상자로 낸다(배경은 fillStyle이 체크무늬로 채운다). 그림 이름은 그대로 알린다.
    context.state.missing.add(element.assetId);
    const alt = element.attrs.find((attr) => attr.startsWith('alt='))?.slice(4);
    const attrs = alt && alt !== '""' ? ['role="img"', `aria-label=${alt}`] : [];
    return phrasing ? { tag: 'span', attrs, reset: { display: 'block' }, phrasing: true } : { tag: 'div', attrs, reset: {}, phrasing: false };
  }
  return element;
}

/** 글자 없는 버튼의 이름으로 쓸 첫 자식(아이콘 인스턴스 등)의 이름. 'ic/24/Search' → 'Search'. */
function iconLabel(context: RenderContext, node: DesignNode): string | undefined {
  const child = visibleChildren(context, node)[0];
  return child && meaningfulName(child) ? cleanName(child.name) : undefined;
}

/**
 * 디자인에서 한 줄인 글자. Figma 자동 폭(Auto width, 가로 크기 규칙 auto)이거나, 줄바꿈 문자가 없고 상자 높이가 한 줄인 글자다.
 * 브라우저는 마지막 글자 뒤에도 자간을 더하고 글꼴을 1px 안팎 넓게 그려 상자 폭에서 줄이 바뀌곤 한다(MENU → MEN / U).
 */
function autoWidthText(node: DesignNode): boolean {
  if (node.type !== 'text') return false;
  if (node.item?.h === 'auto') return true;
  if ((node.text ?? '').includes('\n')) return false;
  const size = node.fontSize ?? 18;
  const lineHeight = node.lineHeight ?? size * 1.2;
  // Figma가 저장한 글리프 윤곽이 지금 글자와 맞으면 그 세로 범위로 줄 수를 본다. 상자 높이는 고정 높이 상자에서 줄 수와 다를 수 있다
  // (RS. 150은 높이 50px 상자에 한 줄). 한 줄의 범위는 글자 높이 안팎이고, 두 줄이면 줄 높이 + 대문자 높이 이상이다.
  if (node.glyphs && node.glyphs.key === glyphKey(node)) {
    const extent = glyphExtent(node.glyphs);
    if (extent !== null) return extent < Math.max(lineHeight, size) + size * 0.4;
  }
  return node.height < lineHeight * 1.5;
}

/** 글리프 윤곽 경로의 세로 범위. 경로가 길어 한 번만 읽는다(글리프 객체는 흐름 배치 복사본과 원본이 같이 쓴다). */
const glyphExtents = new WeakMap<object, number | null>();
function glyphExtent(glyphs: NonNullable<DesignNode['glyphs']>): number | null {
  const cached = glyphExtents.get(glyphs);
  if (cached !== undefined) return cached;
  let min = Infinity;
  let max = -Infinity;
  let index = 0;
  for (const match of glyphs.d.matchAll(/-?\d+(?:\.\d+)?/g)) {
    if (index++ % 2 === 1) { const y = Number(match[0]); if (y < min) min = y; if (y > max) max = y; }
  }
  const extent = max >= min ? max - min : null;
  glyphExtents.set(glyphs, extent);
  return extent;
}

/** 줄을 바꾸게 되돌리는 글자 스타일. */
const WRAP: Style = { whiteSpace: 'pre-wrap', overflowWrap: 'break-word' };

/** 좁은 화면 기준. 태블릿 세로 폭(768px)보다 좁으면 가로 배치를 세로로 쌓는다. */
const NARROW_MEDIA = '(max-width: 767px)';

/**
 * 좁은 화면 규칙. 디자인 폭에서는 적용되지 않는다.
 * - 화면 출력에서 넓은(600px 이상) 가로 오토 레이아웃은 세로로 쌓는다(사이드바 + 본문 같은 단 구성). 줄바꿈 레이아웃과 컴포넌트 안쪽은 그대로 둔다.
 * - 고정 높이 오토 레이아웃 상자는 높이를 풀어(최소값으로) 줄이 늘어난 글자를 담는다.
 * - 흐름 배치로 바꾼 컨테이너(inferFlow)는 좌우 여백을 16px까지 줄이고, 600px보다 좁은 가로 줄은 줄바꿈한다.
 *   디자인 폭의 들여쓰기(왼쪽 margin)는 지운다. 위쪽 간격은 그대로 둔다.
 */
function stackOnNarrow(node: DesignNode, style: Style, context: RenderContext): Style | null {
  const { flow } = context.state;
  // 자동 폭 글자도 좁은 화면에서는 줄을 바꾼다(한 줄로 두면 화면 밖으로 나간다).
  const narrow: Style = autoWidthText(node) ? { ...WRAP } : {};
  const margin = flow.margins.get(node.id);
  if (margin && ((margin.axis === 'row' && margin.main) || (margin.axis === 'column' && margin.cross))) narrow.marginLeft = 0;
  if (margin?.axis === 'column' && margin.cross && typeof style.maxWidth === 'string') narrow.maxWidth = '100%';
  // 흐름 안의 고정 높이 요소(글자 등)는 좁은 화면에서 높이를 풀어 늘어난 줄이 아래 요소를 밀게 한다.
  if (node.parentId && flow.inferred.has(node.parentId) && !node.item?.absolute && typeof style.height === 'number' && (node.type === 'text' || node.layout)) Object.assign(narrow, { height: 'auto', minHeight: style.height });
  const layout = node.layout;
  if (!layout) return Object.keys(narrow).length ? narrow : null;
  if (typeof style.height === 'number') Object.assign(narrow, { height: 'auto', minHeight: style.height });
  if (!context.component && layout.type === 'flex' && layout.direction === 'row' && !layout.wrap && node.width >= 600) {
    Object.assign(narrow, { flexDirection: 'column', alignItems: 'stretch', columnGap: 0, rowGap: layout.justify === 'space-between' ? 0 : layout.gap });
  } else if (flow.inferred.has(node.id) && layout.type === 'flex' && layout.direction === 'row') {
    // 줄바꿈된 줄 사이 간격은 가로 간격(디자인에서 수백 px일 수 있다)이 아니라 16px 이하로 둔다.
    Object.assign(narrow, { flexWrap: 'wrap', rowGap: Math.min(layout.gap, 16) });
  }
  // 흐름 배치 안의 상자는 좌우 여백을 16px까지 줄인다. 여백만큼은 줄어들 수 없어 화면 밖으로 나가기 때문이다.
  // 좌우 여백이 같던 오토 레이아웃 상자(가운데 글자 버튼 등)는 내용을 가운데 정렬로 바꿔 모양을 지킨다.
  const inFlowContext = flow.inferred.has(node.id) || Boolean(node.parentId && flow.inferred.has(node.parentId));
  if (inFlowContext) {
    const [top, right, bottom, left] = layout.padding;
    if (flow.gutters.has(node.id)) narrow.padding = `${top}px 16px ${bottom}px 16px`;
    else if (left > 16 || right > 16) {
      narrow.padding = `${top}px ${Math.min(right, 16)}px ${bottom}px ${Math.min(left, 16)}px`;
      if (!flow.inferred.has(node.id) && layout.type === 'flex' && layout.direction === 'row' && left === right && layout.justify === 'start') narrow.justifyContent = 'center';
    }
  }
  return Object.keys(narrow).length ? narrow : null;
}

/**
 * 흐름 배치(inferFlow)에서 gap 하나로 못 맞춘 간격과 교차축 들여쓰기, 겹침 순서, 가로 줄의 줄어듦. 디자인 폭에서 원래 자리와 같게 한다.
 * 가로 margin은 부모 안쪽 폭에 대한 %로 낸다. 디자인 폭에서는 px과 같고, 태블릿 폭처럼 화면이 줄면 함께 줄어 요소를 밀어내지 않는다.
 * 도형 규칙(addRule)과 인스턴스 위치 규칙(usage)이 함께 쓴다.
 */
function flowSpacing(state: ExportState, node: DesignNode, parent: DesignNode | null, style: Style): void {
  const flowParent = parent && state.flow.inferred.has(parent.id) && parent.layout?.type === 'flex' ? parent : null;
  const margin = state.flow.margins.get(node.id);
  if (margin) {
    const [mainKey, crossKey] = margin.axis === 'row' ? ['marginLeft', 'marginTop'] : ['marginTop', 'marginLeft'];
    const inner = flowParent ? flowParent.width - flowParent.layout!.padding[1] - flowParent.layout!.padding[3] : 0;
    const horizontal = (value: number): string | number => (inner > 0 ? `${Math.round((value / inner) * 10000) / 100}%` : value);
    if (margin.main) style[mainKey] = mainKey === 'marginLeft' ? horizontal(margin.main) : margin.main;
    if (margin.cross) style[crossKey] = crossKey === 'marginLeft' ? horizontal(margin.cross) : margin.cross;
    // 열 안에서 왼쪽으로 들여 쓴 요소는 남은 폭(100% - 들여쓰기)보다 넓어지지 않게 한다. 디자인 폭에서는 꼭 맞는다.
    if (margin.axis === 'column' && typeof style.marginLeft === 'string' && typeof style.width === 'number') style.maxWidth = `${Math.round((100 - parseFloat(style.marginLeft)) * 100) / 100}%`;
  }
  // 흐름 배치로 바꾼 가로 줄의 요소는 줄어들 수 있다(디자인 폭에서는 꼭 맞아 줄지 않는다). 그래야 태블릿 폭에서 줄 밖으로 나가지 않는다.
  if (flowParent && flowParent.layout?.type === 'flex' && flowParent.layout.direction === 'row' && !node.item?.absolute) Object.assign(style, { flexShrink: 1, minWidth: 0 });
  const zIndex = state.flow.zIndex.get(node.id);
  if (zIndex !== undefined) style.zIndex = String(zIndex);
}

const CLICKABLE_TAGS = new Set(['a', 'button', 'input', 'textarea', 'select', 'label']);

function underOverlay(page: Page, node: DesignNode, overlays: ReadonlySet<string>): boolean {
  for (let id = node.parentId; id; id = page.objects[id]?.parentId ?? null) if (overlays.has(id)) return true;
  return false;
}

/** 도형의 CSS 규칙을 만든다. 요소 초기화 스타일 위에 도형 스타일을 덮고, 글자 스타일과 토큰 값은 변수로 바꾼다. */
function addRule(context: RenderContext, className: string, node: DesignNode, parent: DesignNode | null, element: Element, extra: Style = {}): void {
  const { state } = context;
  const root = node.id === context.rootId;
  const hints: StyleHints = { fluid: root && context.fluid, control: element.tag === 'input' || element.tag === 'textarea', flowParent: Boolean(parent && state.flow.inferred.has(parent.id)), asset: (id) => {
    if (!state.hasAsset(id)) { state.missing.add(id); return null; }
    state.assets.add(id);
    nameAsset(state, id, node);
    return assetPath(state, id);
  } };
  const style: Style = { ...element.reset, ...styleFor(node, parent, hints), ...extra };
  // 컴포넌트 안 고정 폭 글자가 prop이면 인스턴스마다 글이 바뀐다. 메인 견본 글이 한 줄이라는 추정으로 줄바꿈을 막으면 긴 값이 상자 밖으로 넘친다.
  if (context.component && node.type === 'text' && node.item?.h !== 'auto' && context.textProp(node)) Object.assign(style, WRAP);
  flowSpacing(state, node, parent, style);
  // 흐름 위 덮개는 디자인에서 클릭이 없던 투명 프레임이라 아래 입력·버튼의 클릭을 막는다. 덮개는 통과시키고, 그 안의 누를 수 있는 요소만 클릭을 받는다.
  const overlays = state.flow.overlays;
  if (overlays?.has(node.id)) style.pointerEvents = 'none';
  else if (overlays?.size && CLICKABLE_TAGS.has(element.tag) && underOverlay(context.page, node, overlays)) style.pointerEvents = 'auto';
  if (element.tag === 'img') delete style.background;
  // 일러스트 SVG에는 채우기·선·그림자·흐림·투명도·모서리 자르기가 이미 들어 있다. CSS로 한 번 더 걸지 않는다.
  if (element.assetId?.startsWith(GENERATED)) {
    // 뒤집기(scaleX(-1))도 SVG 좌표에 이미 들어 있다. CSS로 한 번 더 뒤집으면 원래대로 돌아가 버린다.
    for (const key of ['outline', 'outlineOffset', 'boxShadow', 'filter', 'opacity', 'overflow', 'borderRadius', 'transform']) delete style[key];
    // 흐름 배치 안에서 절대 위치로 남은 일러스트(밖으로 삐져나온 배경·장식)는 왼쪽 자리와 폭을 부모 폭에 대한 %로 내고 높이는 비율로 둔다.
    // 디자인 폭에서는 같은 자리이고, 화면이 줄면 잘리지 않고 함께 줄어든다.
    const shrinkingParent = parent && (state.flow.inferred.has(parent.id) || (context.fluid && parent.id === context.rootId));
    if (style.position === 'absolute' && parent && shrinkingParent && typeof style.left === 'number' && typeof style.width === 'number' && parent.width > 0) {
      const percent = (value: number): string => `${Math.round((value / parent.width) * 10000) / 100}%`;
      Object.assign(style, { left: percent(style.left), width: percent(style.width), height: 'auto', aspectRatio: `${round(node.width)} / ${round(node.height)}` });
    }
  }
  // 색 보정한 그림은 ::before 겹에만 filter를 건다. isolation으로 쌓임 맥락을 만들어 z-index -1 겹이 요소 배경 위·자식 아래에 깔리게 한다.
  const adjusted = adjustedImageFill(node);
  if (adjusted) style.isolation = 'isolate';
  const final = withTokens(withTypography(style, node, state.vars), node, state.vars);
  context.rules.push({ selector: `.${className}`, style: final, keepOrder: root && context.component });
  if (adjusted) {
    const background = paintsToBackground([adjusted.paint], node.width, node.height, assetUrl(hints.asset))!;
    context.rules.push({ selector: `.${className}::before`, style: { content: '""', position: 'absolute', inset: '0', zIndex: '-1', borderRadius: 'inherit', background, filter: adjusted.filter, pointerEvents: 'none' } });
  }
  // 흐름 배치 안의 요소는 디자인 폭보다 좁아지면(태블릿 폭) 높이를 최소값으로 풀어 늘어난 글 줄이 겹치지 않게 하고, 그림은 비율을 지킨다.
  // 디자인 폭에서는 적용되지 않아 원래 자리 그대로다.
  const designWidth = context.page.objects[context.rootId]?.width ?? 0;
  // 디자인 폭이 768px 이하면 좁은 화면 규칙이 같은 구간을 맡으므로 따로 내지 않는다.
  if (!context.component && parent && state.flow.inferred.has(parent.id) && !node.item?.absolute && typeof final.height === 'number' && designWidth > 768) {
    const relaxed: Style = element.tag === 'img' ? { height: 'auto', aspectRatio: `${round(node.width)} / ${round(node.height)}` } : node.type === 'text' || node.layout ? { height: 'auto', minHeight: final.height, ...(autoWidthText(node) ? WRAP : {}) } : {};
    if (Object.keys(relaxed).length) context.rules.push({ selector: `.${className}`, style: relaxed, media: `(max-width: ${Math.ceil(designWidth) - 1}px)` });
  }
  const stacked = stackOnNarrow(node, final, context);
  if (stacked) context.rules.push({ selector: `.${className}`, style: stacked, media: NARROW_MEDIA });
  if ((element.tag === 'input' || element.tag === 'textarea') && final.color !== undefined) context.rules.push({ selector: `.${className}::placeholder`, style: { color: final.color, opacity: 1 } });
}

/**
 * 여는 태그의 속성들. 루트는 기본 속성(type, aria-label, data-*) 뒤에 나머지 HTML 속성(rest: onClick, aria-*, id 등)을 펼쳐
 * 쓰는 쪽이 기본값을 바꿀 수 있게 하고, className은 밖에서 준 것을 더하며 style은 그대로 받는다.
 */
function openAttrs(className: string, root: boolean, attrs: string[], rootAttrs: string[]): string[] {
  if (!root) return [`className="${className}"`, ...attrs];
  return [...attrs, ...rootAttrs, '{...rest}', `className={[${JSON.stringify(className)}, className].filter(Boolean).join(' ')}`, 'style={style}'];
}

/** img 요소의 src. 그림은 파일 맨 위에서 import한다(번들러가 경로와 캐시 이름을 처리한다). */
function imageSource(context: RenderContext, assetId: string, node: DesignNode): string {
  const { state } = context;
  if (!assetId.startsWith(GENERATED)) state.assets.add(assetId);
  nameAsset(state, assetId, node);
  context.owner.images.add(assetId);
  const existing = state.images.get(assetId);
  if (existing) return `src={${existing}}`;
  const name = `imageSrc${state.images.size + 1}`;
  state.images.set(assetId, name);
  return `src={${name}}`;
}

/** 요소 클래스 이름. 레이어 이름에 뜻이 있으면 그것을, 없으면 역할 이름(title, row, icon 등)을 블록 이름 뒤에 붙인다. */
function elementClass(context: RenderContext, node: DesignNode, element: Element): string {
  return uniqueIn(context.classes, `${context.block}__${meaningfulName(node) ?? roleClass(node, element)}`);
}

/**
 * 같은 컴포넌트의 인스턴스만 셋 이상 든 div는 목록(role="list")이다(메뉴 항목, 카드 목록 등).
 * 항목 컴포넌트의 루트가 div일 때만 목록으로 본다. 버튼·링크 루트에 listitem 역할을 주면 원래 역할이 사라진다.
 */
function isList(context: RenderContext, node: DesignNode, element: Element): boolean {
  if (element.tag !== 'div' || node.id === context.rootId) return false;
  const children = visibleChildren(context, node);
  if (children.length < 3 || !children.every((child) => child.componentId && !child.mainInstance)) return false;
  const keyOf = (child: DesignNode): string | undefined => { const component = context.state.doc.components[child.componentId!]; return component?.setId ?? component?.id; };
  const key = keyOf(children[0]!);
  if (!key || !children.every((child) => keyOf(child) === key)) return false;
  return ensurePlan(context.state, children[0]!.componentId!)?.rootTag === 'div';
}

/** 도형 하나를 JSX 줄로. 다른 컴포넌트의 인스턴스는 그 컴포넌트를 쓰는 한 줄이 된다. listItem은 목록 부모 안의 항목인지다. */
function renderNode(node: DesignNode, parent: DesignNode | null, depth: number, context: RenderContext, phrasing = false, listItem = false): string[] {
  const indent = '  '.repeat(depth);
  const root = node.id === context.rootId;
  const toggle = root || context.toggled.has(node.id) ? undefined : context.visibleProp?.(node);
  if (toggle) {
    // 불리언 속성: prop이 거짓이면 그리지 않는다. 기본값은 컴포넌트 속성의 기본값이다.
    // 같은 렌더 상태(useId 사용 여부 등)를 이어 쓰도록 문맥은 그대로 두고 이 도형만 다시 감싸지 않게 표시한다(하위 도형의 속성은 그대로 판정).
    context.toggled.add(node.id);
    const inner = renderNode(node, parent, depth + 1, context, phrasing, listItem);
    context.toggled.delete(node.id);
    return [`${indent}{(${toggle.prop} ?? ${toggle.defaultValue}) && (`, ...inner, `${indent})}`];
  }
  // 교체된 중첩 인스턴스가 있는 바깥 인스턴스는 메인 컴포넌트 한 줄로 내면 교체가 사라진다.
  // 해당 인스턴스만 펼쳐 실제 자식 트리를 내보내고, 교체된 자식은 자신의 컴포넌트로 출력한다.
  const hasNestedSwap = node.componentId && !node.mainInstance && !root && walkPage(context.page, [node.id]).some((child) => child.id !== node.id && child.instanceSwap);
  if (node.componentId && !node.mainInstance && !root && !hasNestedSwap) return [`${indent}${usage(context, node, parent, listItem)}`];
  const element = elementOf(node, phrasing, context);
  if (root) context.rootTag = element.tag;
  const className = root ? context.block : elementClass(context, node, element);
  // 흐름 배치가 새로 만든 묶음(Row, Column)은 디자인에 없는 요소라 대응표에 넣지 않는다.
  if (!context.state.flow.wrappers?.has(node.id)) context.state.nodeClasses.set(node.id, { owner: context.owner.name, className });
  const masking = element.tag === 'img' || node.boolOp ? null : maskPlan(context, node);
  addRule(context, className, node, parent, element, masking?.self ? maskStyle(node, masking.self) : {});
  const clicks = root ? [] : clickAttrs(context, node, element.tag);
  // URL 연결이 있는 링크는 빈 href 대신 연결 주소를 쓴다.
  const own = clicks.some((attr) => attr.startsWith('href=')) ? element.attrs.filter((attr) => attr !== 'href="#"') : element.attrs;
  const attrs = [...(element.assetId ? [imageSource(context, element.assetId, node)] : []), ...own, ...clicks];
  const described = context.field?.described.get(node.id);
  if (described) attrs.unshift(`id={\`\${fieldId}-${described}\`}`);
  const list = !masking && isList(context, node, element);
  if (list) attrs.push('role="list"');
  const disabled = root && context.disabledProp ? [DISABLED_TAGS.has(element.tag) ? `disabled={${context.disabledProp}}` : `data-disabled={${context.disabledProp} || undefined}`] : [];
  const open = [element.tag, ...openAttrs(className, root, attrs, [...context.rootAttrs, ...disabled])].join(' ');
  if (node.type === 'text') return [`${indent}${textJsx(node, element, open, className, context)}`];
  if (node.path || node.type === 'vector') return [`${indent}<${open} ${vectorBody(node)}</svg>`];
  const childPhrasing = phrasing || element.phrasing;
  const body = masking
    ? masking.runs.flatMap((run) => renderRun(run, node, depth + 1, context, childPhrasing))
    : (element.tag === 'img' ? [] : visibleChildren(context, node)).flatMap((child) => renderNode(child, node, depth + 1, context, childPhrasing, list));
  const choice = root && context.choice ? context.choice : element.tag === 'label' && !phrasing ? checkboxRole(context, node) : undefined;
  const extra = choice ? [`${indent}  ${choiceInput(context, choice)}`] : [];
  if (body.length === 0 && extra.length === 0) return [`${indent}<${open} />`];
  return [`${indent}<${open}>`, ...extra, ...body, `${indent}</${element.tag}>`];
}

/**
 * 마스크 자식이 있는 도형의 출력 방식. 마스크 도형 자신은 어느 경우에도 내보내지 않는다.
 * - 첫 자식이 마스크이고 뒤가 모두 그 구간이며 도형 자신에 채우기·선·효과가 없으면, 도형 요소에 mask-image를 건다(아이콘의 Bounding box 마스크가 이 경우).
 * - 레이아웃이 없는 도형이면 마스크 구간마다 부모를 덮는 감싸개 요소에 mask-image를 건다.
 * - 오토 레이아웃 도형은 감싸개가 흐름을 바꾸므로 마스크 없이 내보낸다(한계).
 */
function maskPlan(context: RenderContext, node: DesignNode): { self?: DesignNode; runs: Array<{ mask?: DesignNode; ids: string[] }> } | null {
  if (!node.children?.length || !hasMask(context.page, node)) return null;
  const runs = maskRuns(context.page, node).map((run) => ({ ...run, ids: run.ids.filter((id) => !context.hidden.has(id)) }));
  const bare = node.fills.length === 0 && !node.strokes?.length && !node.effects?.length;
  if (runs.length === 1 && runs[0]!.mask && bare) return { self: runs[0]!.mask, runs: [{ ids: runs[0]!.ids }] };
  if (node.layout) return { runs: runs.map((run) => ({ ids: run.ids })) };
  return { runs };
}

/** mask-image 스타일. 마스크 그림은 부모 상자 크기의 SVG라 상자 전체에 늘려 붙인다. */
function maskStyle(parent: DesignNode, mask: DesignNode): Style {
  const image = maskImageUrl(parent, mask);
  return { maskImage: image, WebkitMaskImage: image, maskSize: '100% 100%', WebkitMaskSize: '100% 100%', maskRepeat: 'no-repeat', WebkitMaskRepeat: 'no-repeat' };
}

/** 마스크 구간 하나. 마스크가 있으면 부모를 그대로 덮는 감싸개(같은 좌표계)에 마스크를 걸고 그 안에 구간 자식을 낸다. */
function renderRun(run: { mask?: DesignNode; ids: string[] }, parent: DesignNode, depth: number, context: RenderContext, phrasing: boolean): string[] {
  const nodes = run.ids.map((id) => context.page.objects[id]).filter((child): child is DesignNode => Boolean(child));
  if (!run.mask) return nodes.flatMap((child) => renderNode(child, parent, depth, context, phrasing));
  const indent = '  '.repeat(depth);
  const tag = phrasing ? 'span' : 'div';
  const className = uniqueIn(context.classes, `${context.block}__mask`);
  context.rules.push({ selector: `.${className}`, style: { display: 'block', position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', ...maskStyle(parent, run.mask) } });
  return [`${indent}<${tag} className="${className}">`, ...nodes.flatMap((child) => renderNode(child, parent, depth + 1, context, phrasing)), `${indent}</${tag}>`];
}

/** 역할을 체크박스로 정한 도형의 실제 input. 안에 글자가 없으면 레이어 이름이 input의 이름이다. */
function checkboxRole(context: RenderContext, node: DesignNode): (NonNullable<RenderContext['choice']> & { label?: string }) | undefined {
  if (node.role !== 'checkbox') return undefined;
  const text = walkPage(context.page, [node.id]).some((item) => item.type === 'text' && !context.hidden.has(item.id));
  return { type: 'checkbox', state: controlState(undefined), label: text ? undefined : cleanName(node.name) };
}

/** radio·checkbox의 실제 input. 화면에서는 숨기고(디자인의 동그라미가 보임) 보조 기술과 키보드가 쓴다. */
function choiceInput(context: RenderContext, choice: NonNullable<RenderContext['choice']> & { label?: string }): string {
  const className = uniqueIn(context.classes, `${context.block}__control`);
  context.rules.push({ selector: `.${className}`, style: VISUALLY_HIDDEN });
  const attrs = [`type="${choice.type}"`, ...(choice.state.checked ? ['defaultChecked'] : []), ...(choice.state.disabled ? ['disabled'] : []), ...(choice.label ? [`aria-label=${jsxValue(choice.label)}`] : [])];
  return `<input className="${className}" ${attrs.join(' ')} />`;
}

/**
 * 텍스트 요소의 JSX. 입력 요소는 글자를 placeholder(채워진 상태면 defaultValue)로 넣는다.
 * 글자 구간 스타일(spans)이 있으면 구간마다 span으로 나눈다. prop으로 글자를 바꾸면 통째로 바뀐다.
 */
function textJsx(node: DesignNode, element: Element, open: string, className: string, context: RenderContext): string {
  const prop = context.textProp(node);
  const fallback = prop ? `${prop} ?? ` : '';
  if (element.tag === 'input' || element.tag === 'textarea') {
    const valueAttr = context.field?.controlId === node.id && context.field.state.filled ? 'defaultValue' : 'placeholder';
    // 화면 입력란은 값 prop을 주면 제어 컴포넌트, 주지 않으면 브라우저가 값을 가진다. 어느 쪽이든 바뀐 값을 콜백으로 알린다.
    const control = context.api ? controlProps(context, node) : undefined;
    const controlled = control ? ` value={${control.value}} onChange={(event) => ${control.change}?.(event.target.value)}` : '';
    return `<${open}${controlled} ${valueAttr}={${fallback}${JSON.stringify(node.text ?? '')}} />`;
  }
  const lists = node.paragraphs?.some((paragraph) => paragraph.list);
  const runs = node.spans?.length || lists ? richText(node, className, context, Boolean(lists)) : null;
  return `<${open}>{${fallback}${runs ?? JSON.stringify(node.text ?? '')}}</${element.tag}>`;
}

/**
 * 구간·목록이 있는 글. 텍스트 요소는 세로 정렬 때문에 세로 flex라서, 조각을 바로 넣으면 조각마다 한 줄이 된다.
 * 한 span으로 감싸 그 안에서는 글처럼 이어 흐르게 한다. 목록이 있으면 문단마다 블록 span과 기호를 둔다.
 */
function richText(node: DesignNode, className: string, context: RenderContext, lists: boolean): string {
  if (!lists) return `<span>${textRuns(node).map((run) => runJsx(node, run, className, context)).join('')}</span>`;
  const classes = new Map<number, { item: string; marker: string }>();
  const classesFor = (indent: number): { item: string; marker: string } => {
    const found = classes.get(indent);
    if (found) return found;
    const made = { item: uniqueIn(context.classes, `${className}-item`), marker: uniqueIn(context.classes, `${className}-marker`) };
    // 기호는 단계 칸 가운데에 두고 글은 칸 오른쪽부터 시작한다. 줄이 넘쳐도 둘째 줄이 글 시작에 맞는다.
    context.rules.push({ selector: `.${made.item}`, style: { display: 'block', position: 'relative', paddingLeft: indent * LIST_INDENT } });
    context.rules.push({ selector: `.${made.marker}`, style: { position: 'absolute', left: (indent - 1) * LIST_INDENT, width: LIST_INDENT, textAlign: 'center', textDecoration: 'none' } });
    classes.set(indent, made);
    return made;
  };
  const plain = uniqueIn(context.classes, `${className}-para`);
  context.rules.push({ selector: `.${plain}`, style: { display: 'block' } });
  const paragraphs = paragraphRuns(node).map(({ paragraph, marker, runs }) => {
    // 빈 문단도 한 줄 높이를 차지하도록 폭 없는 공백을 둔다.
    const body = runs.length ? runs.map((run) => runJsx(node, run, className, context)).join('') : '{"\\u200b"}';
    if (!marker) return `<span className="${plain}">${body}</span>`;
    const { item, marker: markerClass } = classesFor(Math.max(1, paragraph.indent ?? 1));
    return `<span className="${item}"><span className="${markerClass}" aria-hidden="true">{${JSON.stringify(marker)}}</span>${body}</span>`;
  });
  return `<span>${paragraphs.join('')}</span>`;
}

/** 글자 조각 하나. 구간 스타일(크기·굵기·글꼴·색·대소문자·밑줄)은 구간 클래스 규칙이 된다. */
function runJsx(node: DesignNode, run: TextRun, className: string, context: RenderContext): string {
  if (!run.span) return `{${JSON.stringify(run.text)}}`;
  const runClass = uniqueIn(context.classes, `${className}-run`);
  const style: Style = {};
  if (run.span.fontSize !== undefined) style.fontSize = run.span.fontSize;
  if (run.span.fontWeight !== undefined) style.fontWeight = run.span.fontWeight;
  if (run.span.fontFamily) style.fontFamily = fontStack(run.span.fontFamily);
  // 구간의 글꼴·굵기도 fonts.css가 불러오도록 쓰인 글꼴 목록에 넣는다(굵기만 바꾼 구간은 도형 글꼴의 그 굵기다).
  const family = run.span.fontFamily ?? node.fontFamily;
  if (family && (run.span.fontFamily || run.span.fontWeight !== undefined)) {
    const weights = context.state.vars.families.get(family) ?? new Set<number>();
    weights.add(run.span.fontWeight ?? node.fontWeight ?? 400);
    context.state.vars.families.set(family, weights);
  }
  if (run.span.color) style.color = run.span.color;
  if (run.span.textCase) style.textTransform = TEXT_TRANSFORM[run.span.textCase];
  if (run.span.textDecoration) style.textDecoration = TEXT_DECORATION_LINE[run.span.textDecoration];
  context.rules.push({ selector: `.${runClass}`, style: withTokens(style, { ...node, tokens: undefined }, context.state.vars) });
  return `<span className="${runClass}">{${JSON.stringify(run.text)}}</span>`;
}

/** svg 여는 태그의 나머지 속성과 경로들. 편집 경로·불리언은 결과 경로 하나로, 가져온 벡터는 경로 목록으로 낸다. */
function vectorBody(node: DesignNode): string {
  const hide = node.role === 'image' ? `role="img" aria-label=${jsxValue(cleanName(node.name))}` : 'aria-hidden="true"';
  if (node.path) {
    const paint = pathPaint(node);
    const attrs = `fill=${JSON.stringify(paint.fill)}${paint.fillRule ? ` fillRule="${paint.fillRule}"` : ''}${paint.stroke ? ` stroke=${JSON.stringify(paint.stroke)} strokeWidth={${paint.strokeWidth}}` : ''}`;
    return `viewBox="0 0 ${round(node.width)} ${round(node.height)}" overflow="visible" ${hide}><path d=${JSON.stringify(pathToD(node.path))} ${attrs} />`;
  }
  const paths = (node.vectorPaths ?? []).map((path) => `<path d=${JSON.stringify(path.d)} fill=${JSON.stringify(path.fill)}${path.fillRule ? ` fillRule="${path.fillRule}"` : ''}${path.stroke ? ` stroke=${JSON.stringify(path.stroke)} strokeWidth={${path.strokeWidth ?? 1}}` : ''} />`).join('');
  const view = node.viewBox ?? { width: node.width, height: node.height };
  return `viewBox="0 0 ${view.width} ${view.height}" preserveAspectRatio="none" ${hide}>${paths}`;
}

const BOOLEAN_VALUES = new Set(['true', 'false']);

/**
 * 컴포넌트(또는 그 variant 세트)를 함수 컴포넌트 코드로 만든다. 한 번 만든 것은 다시 쓴다.
 * variant 속성은 값의 유니온 타입 prop이 되고, 값이 true·false뿐이면 boolean prop이 된다. 텍스트 레이어는 이름별 문자열 prop이 된다.
 */
function ensurePlan(state: ExportState, componentId: string): ComponentPlan | null {
  const component = state.doc.components[componentId];
  if (!component) return null;
  const key = component.setId ?? component.id;
  const existing = state.plans.get(key);
  if (existing) return existing;
  const members = component.setId ? Object.values(state.doc.components).filter((item) => item.setId === component.setId) : [component];
  const name = uniqueName(state, identifier(component.name));
  const plan: ComponentPlan = { name, members, textProps: new Map(), textKeys: new Map(), componentProps: new Map(), variantProps: [], code: [], owner: { name, uses: new Set(), images: new Set(), usesId: false } };
  state.plans.set(key, plan);
  const taken = new Set(LOCAL_NAMES);
  const propName = (label: string): string => {
    const base = identifier(label);
    const lower = `${base[0]!.toLowerCase()}${base.slice(1)}`;
    const start = RESERVED.has(lower) ? `${lower}Value` : lower;
    let next = start;
    for (let index = 2; taken.has(next); index++) next = `${start}${index}`;
    taken.add(next);
    return next;
  };
  const keys = [...new Set(members.flatMap((member) => Object.keys(member.variant ?? {})))];
  let stateFound = false;
  plan.variantProps = keys.map((variantKey) => {
    const values = [...new Set(members.map((member) => member.variant?.[variantKey] ?? ''))];
    // 상태 속성은 하나만 가상 클래스로 낸다(둘째부터는 보통 variant prop).
    const state = stateFound ? undefined : variantState(values);
    if (state) {
      stateFound = true;
      return { key: variantKey, prop: state.disabled ? propName('disabled') : '', values, boolean: false, state };
    }
    return { key: variantKey, prop: propName(variantKey), values, boolean: values.every((value) => BOOLEAN_VALUES.has(value.toLowerCase())) };
  });
  for (const member of members) {
    const main = mainOf(state.doc, member);
    if (!main) continue;
    for (const prop of member.props ?? []) {
      if (!plan.componentProps.has(prop.id)) plan.componentProps.set(prop.id, { prop: propName(prop.name), type: prop.type, defaultValue: prop.defaultValue });
    }
    // 한 메인 안에 같은 이름의 글자가 여럿이면(목록의 'Documentation' 두 개) 순번으로 나눠 prop이 겹치지 않게 한다.
    const seen = new Map<string, number>();
    for (const node of walkPage(main.page, [main.node.id])) {
      if (node.type !== 'text' || node.propRefs?.text || insideNestedInstance(main.page, node, main.node.id)) continue;
      const count = (seen.get(node.name) ?? 0) + 1;
      seen.set(node.name, count);
      const key = count > 1 ? `${node.name}#${count}` : node.name;
      // 이름에 뜻이 없으면(0/40, DD-MM-YYYY, 문장) 역할 이름(title, text)으로 prop을 짓는다.
      const label = meaningfulName(node) ? node.name : looksLikeTitle(node) ? 'title' : 'text';
      if (!plan.textProps.has(key)) plan.textProps.set(key, propName(count > 1 ? `${label} ${count}` : label));
      plan.textKeys.set(node.id, plan.textProps.get(key)!);
    }
  }
  plan.code = componentCode(state, plan);
  return plan;
}

/** 도형의 속성 참조가 속한 가장 가까운 조상 컴포넌트 루트 id(자기 자신 제외). */
function propOwnerId(page: Page, node: DesignNode): string | undefined {
  for (let id = node.parentId; id; id = page.objects[id]?.parentId ?? null) if (page.objects[id]?.componentId) return id;
  return undefined;
}

function mainOf(doc: DesignDocument, component: Component): { page: Page; node: DesignNode } | null {
  const page = doc.pages.find((item) => item.id === component.pageId);
  const node = page?.objects[component.mainId];
  return page && node ? { page, node } : null;
}

function insideNestedInstance(page: Page, node: DesignNode, rootId: string): boolean {
  for (let current = node.parentId; current && current !== rootId; current = page.objects[current]?.parentId ?? null) if (page.objects[current]?.componentId) return true;
  return false;
}

/**
 * 루트를 렌더할 때의 선택 사항. member가 있으면 컴포넌트(variant 하나)를 렌더하는 중이다. fluid는 화면 루트다.
 * block·classes를 주면 그 블록 이름과 클래스 모음을 쓴다(variant를 합쳐 보는 시험 렌더). rootAttrs는 루트에 더 붙일 속성이다.
 */
interface RootOptions {
  textProp: RenderContext['textProp']; owner: Owner; member?: Component; fluid?: boolean; visibleProp?: RenderContext['visibleProp'];
  block?: string; classes?: Set<string>; rootAttrs?: string[];
  /** 상태 variant의 Disabled를 고르는 prop. 루트가 button 등이면 disabled, 아니면 data-disabled 속성이 된다. */
  disabledProp?: string;
  /** 화면 렌더면 이미 쓴 prop 이름(글자 prop). 연결·입력란 prop을 이 이름들과 겹치지 않게 짓는다. */
  screenProps?: readonly string[];
}

/** 루트 하나를 렌더한다. 만든 CSS 규칙은 돌려주기만 하고 파일 규칙에 붙이는 것은 부른 쪽이 정한다(합칠 수 있는지 보고 나서). */
function renderRoot(state: ExportState, page: Page, root: DesignNode, blockName: string, options: RootOptions): Rendered {
  const hidden = hiddenIn(page, root.id, (node) => Boolean(options.visibleProp?.(node)));
  const variant = options.member?.variant;
  const classes = options.classes ?? state.classes;
  const field = options.member ? planField(page, hidden, root, variant, options.member.name) : undefined;
  // 화면의 가장 큰 제목이 h1이다. 컴포넌트는 화면 안에 놓이므로 h2부터 쓴다.
  const headings = headingLevels(page, root.id, hidden, options.fluid ? 1 : 2, { rootName: options.member?.name, skip: new Set([field?.labelId, field?.controlId].filter((id): id is string => Boolean(id))) });
  const context: RenderContext = {
    state, page, hidden, rootId: root.id, textProp: options.textProp, visibleProp: options.visibleProp, block: options.block ?? uniqueIn(classes, kebab(blockName)), rules: [], inputs: new Map(),
    rootRoleName: options.member?.name, component: Boolean(options.member), fluid: Boolean(options.fluid), usesId: false, headings,
    field,
    choice: options.member ? planChoice(page, root, options.member.name, variant) : undefined,
    classes, owner: options.owner, rootAttrs: options.rootAttrs ?? [], toggled: new Set(), disabledProp: options.disabledProp,
    api: options.screenProps ? { navigate: false, overlay: false, back: false, controls: [], names: new Set([...options.screenProps, ...LOCAL_NAMES, 'onNavigate', 'open', 'onOpenChange', 'onBack']) } : undefined,
    links: options.member ? { navigate: false, overlay: false, back: false, controls: [], names: new Set() } : undefined
  };
  const body = renderNode(root, null, 2, context);
  return { body, usesId: context.usesId, rules: context.rules.map((rule) => ({ ...rule, owner: options.owner.name })), rootTag: context.rootTag, api: context.api };
}

/** 렌더 결과를 파일에 반영한다(CSS 규칙, useId 사용). */
function commit(state: ExportState, owner: Owner, rendered: Rendered): Rendered {
  state.rules.push(...rendered.rules);
  if (rendered.usesId) { state.usesId = true; owner.usesId = true; }
  return rendered;
}

/**
 * 함수 컴포넌트 본문. props를 구조 분해해 직접 정의한 prop은 이름으로 쓰고, 나머지 HTML 속성(rest)은 루트에 넘긴다.
 * 폼 필드면 제목과 입력을 잇는 id를 useId로 만든다.
 */
function functionLines(signature: string, names: string[], rendered: Rendered): string[] {
  const destructure = `  const { className, style, ${names.map((name) => `${name}, `).join('')}...rest } = props;`;
  return [`${signature} {`, destructure, ...(rendered.usesId ? ['  const fieldId = useId();'] : []), '  return (', ...rendered.body, '  );', '}', ''];
}

/** 컴포넌트가 정의한 prop 이름 전부(구조 분해와 HTML 속성 타입에서 뺄 이름). */
function planPropNames(plan: ComponentPlan): string[] {
  return [...plan.variantProps.filter((item) => item.prop).map((item) => item.prop), ...[...plan.componentProps.values()].map((item) => item.prop), ...plan.textProps.values()];
}

/** Props 타입. 직접 정의한 prop 외에 HTML 속성(onClick, id, aria-*, data-* 등)을 받는다. 같은 이름의 HTML 속성은 정의한 prop이 이긴다. */
function propsInterface(name: string, names: string[], lines: string[]): string[] {
  const omitted = ['children', 'dangerouslySetInnerHTML', ...names].map((item) => JSON.stringify(item)).join(' | ');
  return [`export interface ${name}Props extends Omit<HTMLAttributes<HTMLElement>, ${omitted}> {`, ...lines, '}', ''];
}

function componentCode(state: ExportState, plan: ComponentPlan): string[] {
  const props = [
    ...plan.variantProps.filter((item) => item.prop).map((item) => `  ${item.prop}?: ${item.boolean || item.state ? 'boolean' : item.values.map((value) => JSON.stringify(value)).join(' | ')};`),
    ...[...plan.componentProps.values()].map((item) => `  ${item.prop}?: ${item.type === 'boolean' ? 'boolean' : 'string'};`),
    ...[...plan.textProps.values()].map((prop) => `  ${prop}?: string;`)
  ];
  // 메인(과 중첩 컴포넌트) 안 연결이 쓰는 prop. 쓰는 화면이 자기 onNavigate 등을 넘긴다.
  const linkProps = screenApiProps({ ...linkFlags(state, plan.members[0]!.id), controls: [], names: new Set() });
  props.push(...linkProps.map((item) => `  ${item.name}?: ${item.type};`));
  const names = [...planPropNames(plan), ...linkProps.map((item) => item.name)];
  const lines = propsInterface(plan.name, names, props);
  const groups = plan.members.length > 1 ? variantGroups(state, plan) : null;
  const only = groups?.length === 1 ? groups[0]!.rendered : null;
  if (only) {
    plan.rootTag = only.rootTag;
    lines.push(...functionLines(`export function ${plan.name}(props: ${plan.name}Props)`, names, commit(state, plan.owner, only)));
    return lines;
  }
  // 묶음이 없으면 variant마다 함수 하나다. 이름에서 기호를 빼면 variant끼리 같아질 수 있어(예: 'Date range'와 'date-range') 함수 이름은 파일 안에서 겹치지 않게 만든다.
  const parts = groups ?? plan.members.map((member) => {
    const fn = plan.members.length > 1 ? uniqueName(state, `${plan.name}__${identifier(variantName(member.variant ?? {}) || member.id)}`) : plan.name;
    return { members: [member], fn, rendered: renderMember(state, plan, member, { fn }) };
  });
  if (plan.members.length > 1) {
    const ref = (prop: string): string => `props.${prop}`;
    const [head, ...rest] = parts.filter((part) => part.rendered);
    lines.push(`export function ${plan.name}(props: ${plan.name}Props) {`, ...rest.map((part) => `  if (${setCondition(plan, part.members, plan.members, ref)}) return <${part.fn} {...props} />;`), ...(head ? [`  return <${head.fn} {...props} />;`] : ['  return null;']), '}', '');
  }
  for (const part of parts) {
    if (!part.rendered) continue;
    plan.rootTag ??= part.rendered.rootTag;
    lines.push(...functionLines(`${plan.members.length > 1 ? '' : 'export '}function ${part.fn}(props: ${plan.name}Props)`, names, commit(state, plan.owner, part.rendered)));
  }
  return lines;
}

/** variant 하나(메인 컴포넌트)를 렌더한다. 텍스트·불리언 prop은 이 메인에 속한 도형에만 잇는다(중첩 인스턴스 안은 그 컴포넌트의 것). */
function renderMember(state: ExportState, plan: ComponentPlan, member: Component, options: { fn: string; block?: string; classes?: Set<string>; rootAttrs?: string[] }): Rendered | null {
  const main = mainOf(state.doc, member);
  if (!main) return null;
  const own = (node: DesignNode): boolean => !insideNestedInstance(main.page, node, main.node.id);
  const textProp = (node: DesignNode): string | undefined => {
    if (!own(node)) return undefined;
    const bound = node.propRefs?.text ? plan.componentProps.get(node.propRefs.text) : undefined;
    return bound?.prop ?? (node.propRefs?.text ? undefined : plan.textKeys.get(node.id));
  };
  const visibleProp = (node: DesignNode): { prop: string; defaultValue: boolean } | undefined => {
    const bound = node.propRefs?.visible ? plan.componentProps.get(node.propRefs.visible) : undefined;
    return bound?.type === 'boolean' && propOwnerId(main.page, node) === main.node.id ? { prop: bound.prop, defaultValue: bound.defaultValue === true } : undefined;
  };
  const disabledProp = plan.variantProps.find((item) => item.state?.disabled)?.prop;
  return renderRoot(state, main.page, main.node, options.fn, { member, textProp, visibleProp, owner: plan.owner, block: options.block, classes: options.classes, rootAttrs: options.rootAttrs, disabledProp });
}

/**
 * variant 하나를 고르는 루트 선택자. 보통 속성은 data 속성으로 :where 안에 두어 우선순위를 올리지 않고,
 * 상태 속성은 가상 클래스로 뒤에 붙인다(상태가 같은 variant의 기본 규칙을 이긴다). 누를 수 없는 상태에서는 hover 등이 걸리지 않는다.
 */
function variantScope(plan: ComponentPlan, member: Component, block: string, rootTag: string | undefined): string {
  const attrs = plan.variantProps.filter((item) => !item.state).map((item) => {
    const raw = member.variant?.[item.key] ?? '';
    return `[data-${kebab(item.prop)}=${JSON.stringify(item.boolean ? raw.toLowerCase() : raw)}]`;
  }).join('');
  const state = plan.variantProps.find((item) => item.state)?.state;
  const off = DISABLED_TAGS.has(rootTag ?? '') ? ':disabled' : '[data-disabled]';
  const kind = stateKind(plan, member);
  const pseudo = { rest: '', hover: ':hover', focus: ':focus-visible', active: ':active', disabled: off }[kind];
  const guard = kind !== 'rest' && kind !== 'disabled' && state?.disabled ? `:not(${off})` : '';
  return `.${block}${attrs ? `:where(${attrs})` : ''}${pseudo}${guard}`;
}

/** disabled 속성을 쓰는 태그. 다른 태그의 컴포넌트 루트는 data-disabled로 상태를 낸다. */
const DISABLED_TAGS = new Set(['button', 'input', 'select', 'textarea', 'fieldset']);

/** variant prop의 현재 값 식. 값이 없으면 세트 첫 variant의 값이다. ref는 prop을 읽는 식(props.size 또는 size)이다. */
function variantValue(plan: ComponentPlan, item: ComponentPlan['variantProps'][number], ref: (prop: string) => string): string {
  if (item.state) {
    const rest = item.values.find((value) => item.state!.kinds.get(value) === 'rest')!;
    return item.state.disabled ? `(${ref(item.prop)} ? ${JSON.stringify(item.state.disabled)} : ${JSON.stringify(rest)} as string)` : `(${JSON.stringify(rest)} as string)`;
  }
  const fallback = plan.members[0]!.variant?.[item.key] ?? '';
  return `(${ref(item.prop)} ?? ${item.boolean ? fallback.toLowerCase() === 'true' : JSON.stringify(fallback)})`;
}

/**
 * universe 중 chosen variant들만 참이 되는 조건식. variant 속성 하나의 값만으로 가를 수 있으면 그 속성만 쓰고(size === "L"),
 * 안 되면 variant마다 모든 속성을 비교하는 식을 ||로 잇는다.
 */
function setCondition(plan: ComponentPlan, chosen: readonly Component[], universe: readonly Component[], ref: (prop: string) => string): string {
  const valueOf = (member: Component, key: string): string => member.variant?.[key] ?? '';
  // 속성마다 chosen이 쓰는 값만 허용하는 조건을 AND로 묶어, universe에서 정확히 chosen만 고르면 그 식을 쓴다(Type === "area" && [...].includes(State)).
  const narrowing = plan.variantProps.map((item) => ({ item, values: [...new Set(chosen.map((member) => valueOf(member, item.key)))] }))
    .filter(({ item, values }) => universe.some((member) => !values.includes(valueOf(member, item.key))));
  const exact = universe.every((member) => chosen.includes(member) === narrowing.every(({ item, values }) => values.includes(valueOf(member, item.key))));
  if (exact) {
    return narrowing.map(({ item, values }) => {
      if (item.state) return stateTest(item, values, ref);
      const current = variantValue(plan, item, ref);
      if (item.boolean) return `${current} === ${values[0]!.toLowerCase() === 'true'}`;
      return values.length === 1 ? `${current} === ${JSON.stringify(values[0])}` : `[${values.map((value) => JSON.stringify(value)).join(', ')}].includes(${current.slice(1, -1)})`;
    }).join(' && ') || 'true';
  }
  return chosen.map((member) => `(${plan.variantProps.map((item) => {
    const value = valueOf(member, item.key);
    if (item.state) return stateTest(item, [value], ref);
    return `${variantValue(plan, item, ref)} === ${item.boolean ? value.toLowerCase() === 'true' : JSON.stringify(value)}`;
  }).join(' && ') || 'true'})`).join(' || ');
}

/**
 * 상태 속성 값 목록을 고르는 조건식. props로 고를 수 있는 것은 disabled뿐이라, hover 등은 쉬는 상태와 같이 본다
 * (그 모양은 가상 클래스가 낸다). 고를 수 없는 값만 든 목록은 거짓이다.
 */
function stateTest(item: VariantProp, values: readonly string[], ref: (prop: string) => string): string {
  const kinds = values.map((value) => item.state!.kinds.get(value));
  const off = kinds.includes('disabled');
  const on = kinds.includes('rest');
  if (!item.prop) return on ? 'true' : 'false';
  if (on && off) return 'true';
  return on ? `!${ref(item.prop)}` : off ? `Boolean(${ref(item.prop)})` : 'false';
}

/** 기준 스타일과 다른 선언만. 기준에만 있는 선언은 unset으로 지운다. */
function styleDiff(base: Style, next: Style): Style {
  const diff: Style = {};
  for (const [key, value] of Object.entries(next)) if (base[key] !== value) diff[key] = value;
  for (const key of Object.keys(base)) if (!(key in next)) diff[key] = 'unset';
  return diff;
}

/** variant마다 달라도 같은 구조로 보는 상태 속성. 합칠 때 variant 조건식 속성(disabled={…})으로 바꾼다. */
const FLAG_ATTRS = / (disabled|readOnly|defaultChecked|aria-invalid="true")(?=[ />])/g;

/** 구조 비교용 모양. 상태 속성을 뺀 JSX와 CSS 선택자 목록이다. */
function structureOf(rendered: Rendered): string {
  return [...rendered.body.map((line) => line.replace(FLAG_ATTRS, '')), ...rendered.rules.map((rule) => `${rule.selector}@${rule.media ?? ''}`)].join('\n');
}

/** 합칠 variant 묶음 하나. rendered가 없으면 메인을 찾지 못한 variant다. */
interface VariantGroup { members: Component[]; fn: string; rendered: Rendered | null }

/**
 * 구조(태그·클래스·글자·prop 연결)가 같은 variant끼리 묶는다. 묶음마다 함수 하나이고, 묶음 안의 variant 차이는 data 속성 CSS로 낸다.
 * 모두 한 묶음이면 함수 하나, 여러 묶음이면 variant 값으로 묶음을 고르는 함수가 앞에 선다(Form의 Type별 함수 + State는 CSS).
 * 어떤 variant도 합쳐지지 않으면 null(variant마다 함수).
 */
function variantGroups(state: ExportState, plan: ComponentPlan): VariantGroup[] | null {
  const trial = renderTrial(state, plan, plan.members, kebab(plan.name));
  if (!trial) return null;
  const byShape = new Map<string, Component[]>();
  trial.forEach(({ member, rendered }) => {
    const key = structureOf(rendered);
    byShape.set(key, [...(byShape.get(key) ?? []), member]);
  });
  if (byShape.size === plan.members.length) return null;
  const single = byShape.size === 1;
  return [...byShape.values()].map((members) => {
    if (members.length === 1) {
      const fn = uniqueName(state, `${plan.name}__${identifier(variantName(members[0]!.variant ?? {}) || members[0]!.id)}`);
      return { members, fn, rendered: renderMember(state, plan, members[0]!, { fn }) };
    }
    const fn = single ? plan.name : uniqueName(state, `${plan.name}__${groupLabel(plan, members)}`);
    return { members, fn, rendered: mergeGroup(state, plan, members, fn) };
  });
}

/** 묶음 함수 이름 꼬리. 묶음 안에서 값이 하나뿐인 variant 속성 값들(예: Type=area → Area)이다. */
function groupLabel(plan: ComponentPlan, members: readonly Component[]): string {
  const fixed = plan.variantProps.map((item) => [...new Set(members.map((member) => member.variant?.[item.key] ?? ''))]).filter((values) => values.length === 1).map((values) => values[0]!);
  return identifier(fixed.join(' ') || 'Group');
}

/** 루트 data 속성(합친 variant의 CSS가 고르는 값). */
function variantAttrs(plan: ComponentPlan): string[] {
  return plan.variantProps.filter((item) => !item.state).map((item) => {
    const current = variantValue(plan, item, (prop) => prop);
    const inner = current.slice(1, -1);
    return `data-${kebab(item.prop)}={${item.boolean ? `String(${inner})` : inner}}`;
  });
}

/** 같은 블록 이름·클래스 출발점으로 variant들을 렌더한다(구조 비교와 합치기용). 클래스 모음은 각자 복사본을 쓴다. */
function renderTrial(state: ExportState, plan: ComponentPlan, members: readonly Component[], blockName: string): Array<{ member: Component; rendered: Rendered; classes: Set<string>; block: string }> | null {
  const base = new Set(state.classes);
  const block = uniqueIn(base, blockName);
  const rootAttrs = variantAttrs(plan);
  const trials = [];
  for (const member of members) {
    const classes = new Set(base);
    const rendered = renderMember(state, plan, member, { fn: plan.name, block, classes, rootAttrs });
    if (!rendered) return null;
    trials.push({ member, rendered, classes, block });
  }
  return trials;
}

/**
 * 구조가 같은 variant들을 함수 하나로 합친다. 첫 variant의 규칙이 기본이고, 나머지는 다른 선언만 `.블록:where([data-…])` 아래에 낸다.
 * :where는 우선순위를 올리지 않아 인스턴스 위치 클래스가 계속 이긴다. 상태 속성(disabled 등)은 variant 조건식이 된다.
 */
function mergeGroup(state: ExportState, plan: ComponentPlan, group: readonly Component[], fn: string): Rendered | null {
  // 쉬는 상태가 기본 규칙이 되고, 가상 클래스 규칙은 hover → focus → 누름 → 누를 수 없음 순서로 뒤에 온다(뒤의 것이 이긴다).
  const members = [...group].sort((a, b) => STATE_ORDER[stateKind(plan, a)] - STATE_ORDER[stateKind(plan, b)]);
  const trials = renderTrial(state, plan, members, kebab(fn));
  const head = trials?.[0];
  if (!trials || !head || trials.some((trial) => structureOf(trial.rendered) !== structureOf(head.rendered))) return null;
  for (const name of head.classes) state.classes.add(name);
  const body = head.rendered.body.map((line, index) => mergeFlags(plan, members, trials.map((trial) => trial.rendered.body[index] ?? ''), line));
  const rules = [...head.rendered.rules];
  for (const trial of trials.slice(1)) {
    const scope = variantScope(plan, trial.member, head.block, head.rendered.rootTag);
    trial.rendered.rules.forEach((rule, index) => {
      const diff = styleDiff(head.rendered.rules[index]!.style, rule.style);
      if (Object.keys(diff).length === 0) return;
      const root = rule.selector === `.${head.block}`;
      rules.push({ ...rule, selector: root ? scope : `${scope} ${rule.selector}`, style: diff, keepOrder: root || rule.keepOrder });
    });
  }
  return { ...head.rendered, body, rules };
}

/** 한 줄에서 variant마다 다른 상태 속성을 조건식 속성으로. 모두 같으면 줄을 그대로 둔다. */
function mergeFlags(plan: ComponentPlan, members: readonly Component[], lines: readonly string[], line: string): string {
  const flagsOf = (text: string): string[] => [...text.matchAll(FLAG_ATTRS)].map((match) => match[1]!);
  const sets = lines.map(flagsOf);
  const all = [...new Set(sets.flat())];
  if (all.every((flag) => sets.every((set) => set.includes(flag)))) return line;
  const attrs = all.map((flag) => {
    const chosen = members.filter((_, index) => sets[index]!.includes(flag));
    const condition = setCondition(plan, chosen, members, (prop) => prop);
    // aria-invalid는 false여도 속성이 남으므로, 거짓이면 속성 자체를 빼도록 undefined로 둔다.
    return flag.startsWith('aria-invalid') ? `aria-invalid={(${condition}) || undefined}` : `${flag}={${condition}}`;
  });
  return line.replace(FLAG_ATTRS, '').replace(/^(\s*<[a-zA-Z][a-zA-Z0-9]*)/, `$1 ${attrs.join(' ')}`);
}

/**
 * 인스턴스를 컴포넌트 사용 한 줄로. variant 값과, 메인과 다른 텍스트만 props로 넘긴다. 위치는 부모 쪽 클래스로 준다.
 * listItem이면 목록 항목 역할을 붙인다(컴포넌트가 나머지 HTML 속성을 루트에 넘긴다).
 */
function usage(context: RenderContext, node: DesignNode, parent: DesignNode | null, listItem = false): string {
  const { state, page } = context;
  const component = node.componentId ? state.doc.components[node.componentId] : undefined;
  const plan = node.componentId ? ensurePlan(state, node.componentId) : null;
  if (!component || !plan) return `{/* 컴포넌트 ${node.componentId ?? ''} 없음 */}`;
  if (plan.owner !== context.owner) context.owner.uses.add(plan.name);
  const className = uniqueIn(context.classes, `${context.block}__${meaningfulName(node) ?? kebab(plan.name)}`);
  const style = placement(node, parent, { flowParent: Boolean(parent && state.flow.inferred.has(parent.id)) });
  flowSpacing(state, node, parent, style);
  context.rules.push({ selector: `.${className}`, style, keepOrder: true });
  // 좁은 화면에서는 다른 흐름 요소처럼 들여쓰기를 지운다.
  const margin = state.flow.margins.get(node.id);
  if (margin && ((margin.axis === 'row' && margin.main) || (margin.axis === 'column' && margin.cross))) context.rules.push({ selector: `.${className}`, style: { marginLeft: 0, ...(typeof style.maxWidth === 'string' ? { maxWidth: '100%' } : {}) }, media: NARROW_MEDIA, keepOrder: true });
  // 컴포넌트 루트의 좁은 화면 규칙(오토 레이아웃 높이 풀기)은 컴포넌트 CSS 파일에 있다. 파일을 나누면 뒤에 붙는 이 파일의 위치 규칙 높이가
  // 그것을 이기므로, 같은 규칙을 위치 클래스에도 둔다(한 파일로 낼 때와 같은 결과).
  const main = mainOf(state.doc, component);
  if (typeof style.height === 'number' && main?.node.layout) context.rules.push({ selector: `.${className}`, style: { height: 'auto', minHeight: round(main.node.height) }, media: NARROW_MEDIA });
  // 인스턴스에 건 연결은 컴포넌트 루트로 넘어가는 클릭 처리 속성이 된다(컴포넌트가 나머지 속성을 루트에 펼친다).
  const attrs = [`className="${className}"`, ...(listItem ? ['role="listitem"'] : []), ...clickAttrs(context, node, plan.rootTag ?? 'div')];
  // 컴포넌트 안에 연결이 있으면 이 화면(또는 바깥 컴포넌트)의 연결 처리 prop을 넘겨 준다.
  const inner = linkFlags(state, node.componentId!);
  const outer = context.api ?? context.links;
  if (outer) {
    if (inner.navigate) { outer.navigate = true; attrs.push('onNavigate={onNavigate}'); }
    if (inner.overlay) { outer.overlay = true; attrs.push('open={open}', 'onOpenChange={onOpenChange}'); }
    if (inner.back) { outer.back = true; attrs.push('onBack={onBack}'); }
  }
  for (const item of plan.variantProps) {
    const value = component.variant?.[item.key];
    // 인스턴스의 Hover·Pressed 같은 상태는 마우스가 정하므로 넘기지 않는다. Disabled만 prop이다.
    if (item.state) { if (value !== undefined && value === item.state.disabled) attrs.push(item.prop); continue; }
    if (value !== undefined) attrs.push(item.boolean ? `${item.prop}={${value.toLowerCase() === 'true'}}` : `${item.prop}=${jsxValue(value)}`);
  }
  // 인스턴스가 정한 컴포넌트 속성 값을 prop으로 넘긴다.
  for (const [propId, value] of Object.entries(node.propValues ?? {})) {
    const bound = plan.componentProps.get(propId);
    if (bound) attrs.push(typeof value === 'boolean' ? `${bound.prop}={${value}}` : `${bound.prop}=${jsxValue(value)}`);
  }
  for (const text of walkPage(page, [node.id])) {
    if (text.type !== 'text' || text.propRefs?.text || insideNestedInstance(page, text, node.id)) continue;
    const main = text.shapeRef ? findMainShape(state.doc, text.shapeRef) : undefined;
    const prop = main ? plan.textKeys.get(main.id) : undefined;
    if (prop && main && text.text !== main.text) attrs.push(`${prop}=${jsxValue(text.text ?? '')}`);
  }
  return `<${plan.name} ${attrs.join(' ')} />`;
}

function findMainShape(doc: DesignDocument, id: string): DesignNode | undefined {
  for (const page of doc.pages) if (page.objects[id]) return page.objects[id];
  return undefined;
}

/**
 * 선택한 도형과 하위 트리를 React/TypeScript 코드와 CSS 파일로 만든다.
 * 오토 레이아웃 프레임은 CSS flex로, 나머지는 부모 기준 좌표(제약 반영)로 나온다. 숨긴 도형은 빠진다.
 * 스타일은 BEM 클래스로 CSS 파일에 모이고, 태그는 레이어 이름·variant로 고르며(button, h1, input, label 등), 토큰과 글자 스타일은 CSS 변수가 된다.
 * 안에 든 인스턴스는 그 컴포넌트를 쓰는 JSX가 되고, 쓰인 컴포넌트는 같은 파일에 함수로 함께 나온다(S5-06).
 * 선택한 것이 메인 컴포넌트나 그 인스턴스면 그 컴포넌트 자체를 내보낸다.
 */
export function exportTsx(doc: DesignDocument, pageId: string, selectedId: string, options: ExportOptions = {}): ExportResult {
  const page = doc.pages.find((item) => item.id === pageId);
  const root = page?.objects[selectedId];
  if (!page || !root) throw new Error('Select a node to export');
  const state: ExportState = { doc, plans: new Map(), names: new Set(), classes: new Set(), rules: [], vars: tokenVars(doc), images: new Map(), assets: new Set(), missing: new Set(), assetFile: options.assetFile ?? ((id) => id), hasAsset: options.hasAsset ?? (() => true), usesId: false, flow: { margins: new Map(), inferred: new Set(), zIndex: new Map(), gutters: new Set() }, illustrations: new Set(), generated: new Map(), assetNames: new Map(), nodeClasses: new Map(), rootId: selectedId, linkFlags: new Map() };
  const componentId = root.componentId ?? (root.componentSet ? Object.values(doc.components).find((item) => item.setId === root.id)?.id : undefined);
  if (componentId && (root.mainInstance || root.componentSet)) {
    const plan = ensurePlan(state, componentId);
    if (plan) return result(state, plan.name);
  }
  const name = uniqueName(state, screenName(root));
  const owner: Owner = { name, uses: new Set(), images: new Set(), usesId: false };
  const hidden = hiddenIn(page, selectedId);
  const texts = walkPage(page, [selectedId]).filter((node) => node.type === 'text' && !hidden.has(node.id) && !(node.id !== selectedId && insideInstanceBelow(page, node, selectedId)));
  const taken = new Set<string>(LOCAL_NAMES);
  const props = new Map(texts.map((node) => [node.id, uniqueProp(taken, screenPropBase(node))]));
  // 오토 레이아웃이 없는 프레임·그룹은 흐름 배치로 바꿔 낸다(좁은 화면에서 줄바꿈·세로 쌓기가 되도록). 인스턴스 안은 컴포넌트가 따로 낸다.
  // 일러스트(도형이 많고 글·그림이 없는 묶음)는 SVG 파일 하나로 내므로 흐름 배치도 안쪽을 건드리지 않는다.
  state.illustrations = findIllustrations(page, selectedId, hidden);
  const flow = inferFlow(page, selectedId, hidden, (node) => (node.id !== selectedId && Boolean(node.componentId)) || state.illustrations.has(node.id));
  state.flow = flow;
  const textNames = texts.map((node) => props.get(node.id)!);
  const rendered = commit(state, owner, renderRoot(state, flow.page, flow.page.objects[selectedId]!, name, { textProp: (node) => props.get(node.id), fluid: true, owner, screenProps: textNames }));
  const api = rendered.api ? screenApiProps(rendered.api) : [];
  const names = [...textNames, ...api.map((item) => item.name)];
  const lines = [...textNames.map((prop) => `  ${prop}?: string;`), ...api.map((item) => `  ${item.name}?: ${item.type};`)];
  const own = [...propsInterface(name, names, lines), ...functionLines(`export function ${name}(props: ${name}Props)`, names, rendered)];
  return result(state, name, { owner, code: own });
}

/** 가격 글자(Rs 150, $9.99, 12,000원). 이름보다 이 역할이 prop 이름으로 낫다. */
const PRICE = /^(?:(?:rs\.?|₹|\$|€|£|¥|₩|usd|krw)\s*\d[\d.,]*|\d[\d.,]*\s*(?:원|won|usd|krw|\$|€))$/i;

/**
 * 화면 글자 prop 이름의 바탕. 가격이면 price, 뜻 있는 짧은 레이어 이름(세 단어까지)이면 그 이름,
 * 짧은 영문 글 내용(버튼 글자 Order Now 등)이면 그 내용, 아니면 역할(title, text)이다.
 */
function screenPropBase(node: DesignNode): string {
  const text = (node.text ?? '').trim();
  if (PRICE.test(text)) return 'price';
  const camel = (value: string): string => { const name = identifier(value); return `${name[0]!.toLowerCase()}${name.slice(1)}`; };
  const named = meaningfulName(node);
  if (named && named.replace(/-/g, '').length >= 2 && named.split('-').length <= 3) return camel(named);
  if (/^[A-Za-z][A-Za-z0-9 '’&-]{1,23}$/.test(text) && text.split(/\s+/).length <= 3) return camel(text);
  return looksLikeTitle(node) ? 'title' : 'text';
}

/** 겹칠 때만 번호를 붙인 prop 이름(title, title2, …). 예약어와 컴포넌트 안 지역 이름은 Text를 붙여 피한다. */
function uniqueProp(taken: Set<string>, base: string): string {
  const start = RESERVED.has(base) || LOCAL_NAMES.includes(base) ? `${base}Text` : base;
  let name = start;
  for (let n = 2; taken.has(name); n++) name = `${start}${n}`;
  taken.add(name);
  return name;
}

function looksLikeTitle(node: DesignNode): boolean {
  return (node.fontSize ?? 18) >= 24;
}

function insideInstanceBelow(page: Page, node: DesignNode, rootId: string): boolean {
  for (let current: string | null = node.id; current && current !== rootId; current = page.objects[current]?.parentId ?? null) if (page.objects[current]?.componentId && !page.objects[current]?.mainInstance) return true;
  return false;
}

/** react import 줄. HTML 속성 타입은 항상, useId는 폼 필드가 있을 때만. */
function reactImport(usesId: boolean): string {
  return usesId ? "import { useId, type HTMLAttributes } from 'react';" : "import type { HTMLAttributes } from 'react';";
}

function result(state: ExportState, name: string, screen?: { owner: Owner; code: string[] }): ExportResult {
  const cssFile = `${name}.css`;
  const images = [...state.images].map(([assetId, variable]) => `import ${variable} from './assets/${assetPath(state, assetId)}';`);
  const code = [reactImport(state.usesId), `import './${cssFile}';`, ...images, '', ...(screen?.code ?? []), ...[...state.plans.values()].flatMap((plan) => plan.code)].join('\n');
  const assetFiles = Object.fromEntries([...state.assets].map((id) => [id, assetPath(state, id)]));
  return { name, code, css: cssText(state.rules, state.vars), cssFile, assets: [...state.assets], assetFiles, missingAssets: [...state.missing], files: splitFiles(state, screen) };
}

/**
 * 프로젝트에 넣을 파일들. 컴포넌트마다 components/이름.tsx·이름.css, 화면은 맨 위 이름.tsx·이름.css, 토큰과 글꼴 안내는 tokens.css 하나다.
 * 각 TSX는 쓰는 컴포넌트를 먼저 import하고 자기 CSS를 마지막에 import한다. 번들러는 import 순서대로 CSS를 붙이므로
 * 컴포넌트 규칙 뒤에 그것을 쓰는 쪽(인스턴스 위치 클래스)이 와서, 한 파일로 낼 때와 같은 순서가 된다.
 */
function splitFiles(state: ExportState, screen?: { owner: Owner; code: string[] }): ExportFile[] {
  const tokens = tokenCss(state.vars);
  const fonts = fontsCss(state.vars.families);
  const files: ExportFile[] = [...(fonts ? [{ path: 'fonts.css', data: fonts }] : []), ...(tokens.length ? [{ path: 'tokens.css', data: `${tokens.join('\n\n')}\n` }] : [])];
  const plans = [...state.plans.values()];
  for (const plan of plans) files.push(...ownerFiles(state, plan.owner, plan.code, 'components/', '../', './'));
  if (screen) files.push(...ownerFiles(state, screen.owner, screen.code, '', './', './components/'));
  if (plans.length) files.push({ path: 'components/index.ts', data: `${plans.map((plan) => `export * from './${plan.name}';`).join('\n')}\n` });
  // 일러스트 SVG는 코드가 import하는 그림 파일이다(저장소의 그림과 달리 내보내기가 만든다).
  for (const { file, data } of state.generated.values()) files.push({ path: `assets/${file}`, data });
  const headed = files.map((file) => ({ ...file, data: withHeader(file.path, file.data) }));
  return [...headed, manifestFile(state, headed, screen?.owner.name)];
}

/** 생성 파일 머리말. 다시 내보내면 덮어쓰므로 직접 고치지 말고 밖에서 확장하라고 알린다. */
const GENERATED_NOTE = 'Canvas Studio가 만든 파일입니다. 다시 내보내면 덮어쓰므로 직접 고치지 말고, 쓰는 쪽에서 className·props로 확장하세요.';

function withHeader(path: string, data: string): string {
  if (path.endsWith('.tsx') || path.endsWith('.ts')) return `// ${GENERATED_NOTE}
${data}`;
  if (path.endsWith('.css')) return `/* ${GENERATED_NOTE} */
${data}`;
  return data;
}

/** 파일 내용의 짧은 지문(CRC-32 16진수). 다음 내보내기가 바뀐 파일만 고를 때 비교한다. */
export function contentHash(data: string | Uint8Array): string {
  return crc32(typeof data === 'string' ? new TextEncoder().encode(data) : data).toString(16).padStart(8, '0');
}

/**
 * 내보내기 대응표(export-manifest.json). 파일마다 지문, 코드가 쓰는 그림 파일, Figma 노드 id → 파일·클래스다.
 * 수정본을 다시 내보낼 때 이전 대응표와 견주어 바뀐 파일만 담은 zip(변경분 zip)을 만든다.
 */
export interface ExportManifest { version: 1; root: string; files: Record<string, string>; assets: Record<string, string>; nodes: Record<string, { file: string; className: string }> }

function manifestFile(state: ExportState, files: readonly ExportFile[], screen: string | undefined): ExportFile {
  const fileOf = (owner: string): string => (owner === screen ? `${owner}.tsx` : `components/${owner}.tsx`);
  const manifest: ExportManifest = {
    version: 1,
    root: state.rootId,
    files: Object.fromEntries(files.map((file) => [file.path, contentHash(file.data)])),
    assets: Object.fromEntries([...state.assets].map((id) => [`assets/${assetPath(state, id)}`, id])),
    nodes: Object.fromEntries([...state.nodeClasses].map(([id, { owner, className }]) => [id, { file: fileOf(owner), className }]))
  };
  return { path: MANIFEST_PATH, data: `${JSON.stringify(manifest, null, 2)}
` };
}

export const MANIFEST_PATH = 'export-manifest.json';

/** 파일 하나(TSX와 CSS). folder는 파일이 놓일 폴더, up은 그 폴더에서 묶음 맨 위까지, components는 컴포넌트 폴더까지의 경로다. */
function ownerFiles(state: ExportState, owner: Owner, code: string[], folder: string, up: string, components: string): ExportFile[] {
  const rules = state.rules.filter((rule) => rule.owner === owner.name);
  // CSS의 그림 url은 묶음 맨 위의 assets 폴더 기준으로 만들어져 있다. 하위 폴더 파일은 한 단계 위를 가리키게 고친다.
  const css = rules.length ? cssText(rules, state.vars, { tokens: false }).replaceAll('url("./assets/', `url("${up}assets/`) : '';
  const imports = [
    reactImport(owner.usesId),
    // 글꼴을 먼저 불러온다. fonts.css의 @import는 번들된 CSS 맨 앞에 와야 한다.
    ...(state.vars.families.size ? [`import '${up}fonts.css';`] : []),
    ...(state.vars.declarations.length ? [`import '${up}tokens.css';`] : []),
    ...[...owner.uses].map((used) => `import { ${used} } from '${components}${used}';`),
    ...[...owner.images].map((assetId) => `import ${state.images.get(assetId)} from '${up}assets/${assetPath(state, assetId)}';`),
    ...(css ? [`import './${owner.name}.css';`] : [])
  ];
  const files: ExportFile[] = [{ path: `${folder}${owner.name}.tsx`, data: `${[...imports, '', ...code].join('\n').trimEnd()}\n` }];
  if (css) files.push({ path: `${folder}${owner.name}.css`, data: css });
  return files;
}

/**
 * 도형 하나의 CSS 선언(검사 창용). 코드 내보내기와 같은 규칙으로 만들되, 글자 스타일은 변수로 묶지 않고 풀어서 보여 준다.
 * 토큰에 연결되거나 토큰과 같은 색은 var(--토큰)으로 나온다.
 */
export function inspectCss(doc: DesignDocument, pageId: string, nodeId: string): string {
  const page = doc.pages.find((item) => item.id === pageId);
  const node = page?.objects[nodeId];
  if (!page || !node) return '';
  const parent = node.parentId ? page.objects[node.parentId] ?? null : null;
  const style = withTokens(styleFor(node, parent, { asset: (id) => id }), node, tokenVars(doc));
  return `.${kebab(node.name)} {\n${declarations(style).join('\n')}\n}\n`;
}

/** 부모 가장자리까지의 거리(부모 지역 좌표, px). 최상위 도형은 부모가 없어 null이다. */
export interface EdgeDistance { top: number; right: number; bottom: number; left: number }

/** 검사 창의 간격 표시. 회전된 도형도 부모 기준 상자(중심과 크기)로 잰다. */
export function inspectSpacing(doc: DesignDocument, pageId: string, nodeId: string): EdgeDistance | null {
  const page = doc.pages.find((item) => item.id === pageId);
  const node = page?.objects[nodeId];
  const parent = node?.parentId ? page?.objects[node.parentId] : undefined;
  if (!node || !parent) return null;
  const local = applyPoint(invert(worldMatrix(parent)), center(node));
  const left = round(local.x - node.width / 2);
  const top = round(local.y - node.height / 2);
  return { top, left, right: round(parent.width - left - node.width), bottom: round(parent.height - top - node.height) };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function percent(value: number, total: number): string {
  return `${total ? round((value / total) * 100) : 0}%`;
}
