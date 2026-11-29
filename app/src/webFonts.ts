/**
 * 내보낸 코드가 디자인 글꼴을 불러오는 fonts.css. Google Fonts에 있는 글꼴은 @import, 시스템 글꼴은 그대로 두고,
 * 나머지는 @font-face 자리와 안내를 둔다. 판정은 아래 내장 표로 한다(네트워크로 묻지 않는다).
 */

/**
 * Google Fonts에 있는 글꼴과 낼 수 있는 굵기. 'a..b'는 가변 글꼴의 굵기 범위, 쉼표 목록은 정적 굵기다.
 * 표에 없는 굵기를 요청하면 Google Fonts가 그 요청 전체를 거절하므로, 디자인 굵기를 가까운 굵기로 맞춘다.
 * 표는 tests/webFonts.test.ts의 네트워크 점검(VERIFY_GOOGLE_FONTS=1)으로 실제 응답과 맞춰 둔다.
 */
const GOOGLE_FONTS: Record<string, string> = {
  'ABeeZee': '400', 'Abril Fatface': '400', 'Albert Sans': '100..900', 'Alfa Slab One': '400', 'Almarai': '300,400,700,800', 'Amatic SC': '400,700',
  'Anton': '400', 'Archivo': '100..900', 'Archivo Black': '400', 'Arvo': '400,700', 'Asap': '100..900', 'Assistant': '200..800',
  'Baloo 2': '400..800', 'Barlow': '100,200,300,400,500,600,700,800,900', 'Be Vietnam Pro': '100,200,300,400,500,600,700,800,900', 'Bebas Neue': '400',
  'Bitter': '100..900', 'Black Han Sans': '400', 'Bricolage Grotesque': '200..800', 'Cabin': '400..700', 'Cairo': '200..1000', 'Catamaran': '100..900',
  'Caveat': '400..700', 'Chakra Petch': '300,400,500,600,700', 'Comfortaa': '300..700', 'Cormorant Garamond': '300..700', 'Courgette': '400',
  'Crimson Text': '400,600,700', 'Dancing Script': '400..700', 'Dela Gothic One': '400', 'DM Mono': '300,400,500', 'DM Sans': '100..1000',
  'DM Serif Display': '400', 'Do Hyeon': '400', 'Dongle': '300,400,700', 'Dosis': '200..800', 'EB Garamond': '400..800', 'Encode Sans': '100..900',
  'Epilogue': '100..900', 'Exo 2': '100..900', 'Figtree': '300..900', 'Fira Code': '300..700', 'Fira Sans': '100,200,300,400,500,600,700,800,900',
  'Fjalla One': '400', 'Fredoka': '300..700', 'Gabarito': '400..900', 'Gothic A1': '100,200,300,400,500,600,700,800,900', 'Gowun Batang': '400,700',
  'Gowun Dodum': '400', 'Great Vibes': '400', 'Gugi': '400', 'Hahmlet': '100..900', 'Hanken Grotesk': '100..900', 'Heebo': '100..900',
  'Hind': '300,400,500,600,700', 'IBM Plex Mono': '100,200,300,400,500,600,700', 'IBM Plex Sans': '100,200,300,400,500,600,700',
  'IBM Plex Sans KR': '100,200,300,400,500,600,700', 'IBM Plex Serif': '100,200,300,400,500,600,700', 'Inconsolata': '200..900', 'Indie Flower': '400',
  'Instrument Sans': '400..700', 'Instrument Serif': '400', 'Inter': '100..900', 'Inter Tight': '100..900', 'JetBrains Mono': '100..800', 'Josefin Sans': '100..700',
  'Jua': '400', 'Kanit': '100,200,300,400,500,600,700,800,900', 'Karla': '200..800', 'Kaushan Script': '400', 'Kosugi Maru': '400', 'Lato': '100,300,400,700,900',
  'Lexend': '100..900', 'Lexend Deca': '100..900', 'Libre Baskerville': '400,700', 'Libre Franklin': '100..900', 'Lilita One': '400', 'Lobster': '400',
  'Lora': '400..700', 'M PLUS 1p': '100,300,400,500,700,800,900', 'Manjari': '100,400,700', 'Manrope': '200..800', 'Maven Pro': '400..900',
  'Merriweather': '300..900', 'Montserrat': '100..900', 'Mukta': '200,300,400,500,600,700,800', 'Mulish': '200..1000', 'Nanum Brush Script': '400',
  'Nanum Gothic': '400,700,800', 'Nanum Gothic Coding': '400,700', 'Nanum Myeongjo': '400,700,800', 'Nanum Pen Script': '400', 'Nosifer': '400',
  'Noto Sans': '100..900', 'Noto Sans JP': '100..900', 'Noto Sans KR': '100..900', 'Noto Sans SC': '100..900', 'Noto Sans TC': '100..900',
  'Noto Serif': '100..900', 'Noto Serif JP': '200..900', 'Noto Serif KR': '200..900', 'Nunito': '200..1000', 'Nunito Sans': '200..1000',
  'Onest': '100..900', 'Open Sans': '300..800', 'Orbit': '400', 'Oswald': '200..700', 'Outfit': '100..900', 'Overpass': '100..900', 'Oxygen': '300,400,700',
  'Pacifico': '400', 'Passion One': '400,700,900', 'Permanent Marker': '400', 'Play': '400,700', 'Playfair Display': '400..900', 'Plus Jakarta Sans': '200..800',
  'Poor Story': '400', 'Poppins': '100,200,300,400,500,600,700,800,900', 'Prompt': '100,200,300,400,500,600,700,800,900', 'PT Sans': '400,700', 'PT Serif': '400,700',
  'Public Sans': '100..900', 'Questrial': '400', 'Quicksand': '300..700', 'Raleway': '100..900', 'Red Hat Display': '300..900', 'Red Hat Text': '300..700',
  'Righteous': '400', 'Roboto': '100..900', 'Roboto Condensed': '100..900', 'Roboto Mono': '100..700', 'Roboto Slab': '100..900', 'Rubik': '300..900',
  'Russo One': '400', 'Saira': '100..900', 'Sarabun': '100,200,300,400,500,600,700,800', 'Satisfy': '400', 'Sawarabi Gothic': '400', 'Shadows Into Light': '400',
  'Signika': '300..700', 'Song Myung': '400', 'Sora': '100..800', 'Source Code Pro': '200..900', 'Source Sans 3': '200..900', 'Space Grotesk': '300..700',
  'Space Mono': '400,700', 'Stylish': '400', 'Sunflower': '300,500,700', 'Syne': '400..800', 'Tajawal': '200,300,400,500,700,800,900', 'Teko': '300..700',
  'Titillium Web': '200,300,400,600,700,900', 'Ubuntu': '300,400,500,700', 'Unbounded': '200..900', 'Urbanist': '100..900', 'Varela Round': '400',
  'Work Sans': '100..900', 'Yanone Kaffeesatz': '200..700', 'Yeon Sung': '400', 'Zen Kaku Gothic New': '300,400,500,700,900', 'Zilla Slab': '300,400,500,600,700'
};

/** 운영체제에 들어 있어 불러올 필요가 없는 글꼴(소문자). */
const SYSTEM_FONTS = new Set([
  'arial', 'arial black', 'helvetica', 'helvetica neue', 'times', 'times new roman', 'georgia', 'verdana', 'tahoma', 'trebuchet ms', 'courier', 'courier new',
  'segoe ui', 'system-ui', '-apple-system', 'blinkmacsystemfont', 'sf pro', 'sf pro display', 'sf pro text', 'sf mono', 'apple sd gothic neo', 'malgun gothic',
  '맑은 고딕', 'dotum', '돋움', 'gulim', '굴림', 'batang', '바탕', 'sans-serif', 'serif', 'monospace', 'cursive'
]);

const byLowerName = new Map(Object.keys(GOOGLE_FONTS).map((name) => [name.toLowerCase(), name]));

/** Google Fonts 표의 이름(대소문자 맞춤). 없으면 undefined. */
export function googleFontName(family: string): string | undefined {
  return byLowerName.get(family.trim().toLowerCase());
}

/** 디자인 굵기들을 그 글꼴이 낼 수 있는 굵기로 맞춘다(가변은 범위 안으로, 정적은 가장 가까운 굵기로). */
export function availableWeights(spec: string, wanted: Iterable<number>): number[] {
  const range = /^(\d+)\.\.(\d+)$/.exec(spec);
  const list = range ? [] : spec.split(',').map(Number);
  const fit = (weight: number): number => {
    if (range) return Math.min(Number(range[2]), Math.max(Number(range[1]), weight));
    return list.reduce((best, next) => (Math.abs(next - weight) < Math.abs(best - weight) ? next : best));
  };
  return [...new Set([...wanted].map(fit))].sort((a, b) => a - b);
}

/** 글꼴 하나의 Google Fonts CSS 주소. 굵기가 400 하나뿐이면 굵기를 적지 않는다. */
export function googleFontUrl(family: string, weights: readonly number[]): string {
  const name = family.replace(/ /g, '+');
  const axis = weights.length === 1 && weights[0] === 400 ? '' : `:wght@${weights.join(';')}`;
  return `https://fonts.googleapis.com/css2?family=${name}${axis}&display=swap`;
}

/**
 * fonts.css 내용. 쓰인 글꼴이 없으면 빈 문자열이다. @import는 CSS 파일 맨 앞에 와야 하므로 이 내용을 파일 처음에 둔다.
 * 표에 없는 글꼴의 @font-face는 local()만 쓴다. 없는 파일을 url()로 가리키면 번들러가 빌드를 멈추기 때문이다.
 */
export function fontsCss(families: ReadonlyMap<string, ReadonlySet<number>>): string {
  const imports: string[] = [];
  const local: string[] = [];
  const listed: string[] = [];
  for (const [family, weights] of families) {
    const sorted = [...weights].sort((a, b) => a - b);
    listed.push(`${family} ${sorted.join('·')}`);
    if (SYSTEM_FONTS.has(family.trim().toLowerCase())) continue;
    const google = googleFontName(family);
    if (google) { imports.push(`@import url('${googleFontUrl(google, availableWeights(GOOGLE_FONTS[google]!, sorted))}');`); continue; }
    const file = family.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'font';
    local.push(`/* ${family}: Google Fonts에 없는 글꼴입니다. 글꼴 파일(woff2)을 fonts/ 폴더에 두고 src에 url('./fonts/${file}-<굵기>.woff2') format('woff2')를 더하거나, 글꼴 CDN의 CSS를 불러오세요. */`);
    for (const weight of sorted) local.push(`@font-face {\n  font-family: ${JSON.stringify(family)};\n  font-weight: ${weight};\n  font-display: swap;\n  src: local(${JSON.stringify(family)});\n}`);
  }
  if (listed.length === 0) return '';
  return `${[`/* 디자인 글꼴: ${listed.join(', ')} */`, ...imports, ...local].join('\n')}\n`;
}

/** 표 자체(점검 테스트용). */
export const GOOGLE_FONT_TABLE: Readonly<Record<string, string>> = GOOGLE_FONTS;
