import { describe, expect, it } from 'vitest';
import { availableWeights, fontsCss, googleFontUrl } from '../src/webFonts';

describe('fonts.css', () => {
  it('imports Google Fonts per family with weights the family has, and skips system fonts', () => {
    const css = fontsCss(new Map([['Lilita One', new Set([400])], ['Manjari', new Set([700, 400])], ['Inter', new Set([450, 1000])], ['Arial', new Set([400])]]));
    expect(css.split('\n')[0]).toBe('/* 디자인 글꼴: Lilita One 400, Manjari 400·700, Inter 450·1000, Arial 400 */');
    expect(css).toContain("@import url('https://fonts.googleapis.com/css2?family=Lilita+One&display=swap');");
    expect(css).toContain("@import url('https://fonts.googleapis.com/css2?family=Manjari:wght@400;700&display=swap');");
    // 가변 글꼴은 범위 안으로(1000 → 900) 맞춘다. 범위 밖 굵기는 요청 전체를 실패시킨다.
    expect(css).toContain("@import url('https://fonts.googleapis.com/css2?family=Inter:wght@450;900&display=swap');");
    expect(css).not.toContain('Arial:');
    expect(css).not.toContain('@font-face');
  });

  it('leaves a local @font-face and instructions for fonts not on Google Fonts', () => {
    const css = fontsCss(new Map([['Pretendard', new Set([400, 700])]]));
    expect(css).toContain('/* Pretendard: Google Fonts에 없는 글꼴입니다.');
    expect(css).toContain("url('./fonts/pretendard-<굵기>.woff2')");
    expect(css).toContain('@font-face {\n  font-family: "Pretendard";\n  font-weight: 700;\n  font-display: swap;\n  src: local("Pretendard");\n}');
    // 없는 파일을 url()로 가리키지 않는다(주석 안은 괜찮다). 번들러가 못 찾으면 빌드가 멈춘다.
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toContain('url(');
    expect(fontsCss(new Map())).toBe('');
  });

  it('maps design weights to the nearest weight a static family has', () => {
    expect(availableWeights('100,400,700', [500, 600, 800])).toEqual([400, 700]);
    expect(availableWeights('300..700', [100, 500])).toEqual([300, 500]);
  });

  // 표가 Google Fonts의 실제 응답과 맞는지 본다. 글꼴 이름만 보내는 네트워크 점검이라 평소에는 건너뛴다.
  it.skipIf(!process.env.VERIFY_GOOGLE_FONTS)('lists only families and weights Google Fonts serves', async () => {
    const { GOOGLE_FONT_TABLE } = await import('../src/webFonts');
    const failed: string[] = [];
    for (const [family, spec] of Object.entries(GOOGLE_FONT_TABLE)) {
      const range = /^(\d+)\.\.(\d+)$/.exec(spec);
      const weights = range ? [Number(range[1]), Number(range[2])] : spec.split(',').map(Number);
      const response = await fetch(googleFontUrl(family, weights), { headers: { 'User-Agent': 'Mozilla/5.0 Chrome/120' } });
      if (!response.ok) failed.push(`${family} ${spec} → ${response.status}`);
    }
    expect(failed).toEqual([]);
  }, 300_000);
});
