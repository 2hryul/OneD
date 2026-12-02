import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { transformSync } from 'esbuild';
import { FigmaPageLinkError, fetchFigmaFrame, parseFigmaLink } from '../src/figmaRest';
import { importFigNode } from '../src/figmaImport';
import { walkPage } from '../src/model';
import { exportTsx } from '../src/export';

/**
 * Figma API 실연결 확인. 요청 4번을 쓰고 Figma의 계정별 요청 한도가 매우 작아, FIGMA_LIVE=1을 줄 때만 돈다.
 * 토큰은 FIGMA_TOKEN 또는 app\.env의 FIGMA_TOKEN에서 읽는다.
 * 기본 대상은 공개 커뮤니티 파일 MUI for Figma의 Welcome 페이지 링크다. FIGMA_LIVE_LINK로 바꿀 수 있다.
 */
const LINK = process.env.FIGMA_LIVE_LINK ?? 'https://www.figma.com/design/BzXNSHqyItPmMrudEJi8Ax/Material-UI-for-Figma--and-MUI-X---Community-?node-id=6036-164056';

function readToken(): string {
  if (process.env.FIGMA_TOKEN) return process.env.FIGMA_TOKEN.trim();
  const envFile = join(__dirname, '..', '.env');
  if (!existsSync(envFile)) return '';
  const line = readFileSync(envFile, 'utf8').split(/\r?\n/).find((row) => row.startsWith('FIGMA_TOKEN='));
  return line ? line.slice('FIGMA_TOKEN='.length).trim() : '';
}

const live = process.env.FIGMA_LIVE === '1';
const token = live ? readToken() : '';

describe('Figma REST live', () => {
  it.skipIf(!live)('has a token when FIGMA_LIVE=1', () => {
    expect(token, '[figmaRestLive] 토큰 없음: FIGMA_TOKEN 환경 변수나 app\\.env의 FIGMA_TOKEN을 넣으세요').not.toBe('');
  });

  it.skipIf(!live || !token)('turns a page link into a frame list and imports the frame with its text styles', async () => {
    const link = parseFigmaLink(LINK)!;
    const failure = await fetchFigmaFrame({ ...link, nodeId: link.nodeId! }, token).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(FigmaPageLinkError);
    const frames = (failure as FigmaPageLinkError).frames;
    expect(frames.length).toBeGreaterThan(0);

    const frame = frames[0]!;
    const { fig } = await fetchFigmaFrame({ ...link, nodeId: frame.id }, token);
    const { document, report } = importFigNode(fig, frame.id);
    const nodes = walkPage(document.pages[0]!);
    expect(nodes[0]).toMatchObject({ width: frame.width, height: frame.height });
    expect(report.issues.filter((issue) => issue.kind === 'text-approximated')).toEqual([]);
    if (!process.env.FIGMA_LIVE_LINK) {
      // MUI Welcome에는 글머리표 목록·대문자 버튼·밑줄 링크·투명도 글자색이 있다.
      expect(nodes.some((node) => node.paragraphs?.some((paragraph) => paragraph.list === 'bullet'))).toBe(true);
      expect(nodes.some((node) => node.spans?.some((span) => span.textCase === 'upper' && span.textDecoration === 'underline'))).toBe(true);
      expect(nodes.some((node) => node.type === 'text' && node.fills.some((paint) => (paint.opacity ?? 1) < 1))).toBe(true);
    }
    expect(() => transformSync(exportTsx(document, document.pages[0]!.id, frame.id).code, { loader: 'tsx', jsx: 'automatic' })).not.toThrow();
  }, 120_000);
});
