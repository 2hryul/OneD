import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { transformSync } from 'esbuild';
import { importFigNode, listFigFrames, listFigTopNodes, readFigFile } from '../src/figmaImport';
import { parseDocument, walkPage } from '../src/model';
import { exportTsx } from '../src/export';
import { layoutContainer } from '../src/layoutEdits';

/**
 * 실제 .fig 회귀: 폴더 안 모든 파일의 가져오기 창 프레임을 앱과 같은 순서로 가져와,
 * 저장 왕복이 원본과 같고 React 코드가 컴파일되는지 본다. .fig는 Git에 넣지 않으므로
 * FIGMA_TEST_DIR(예: D:\SOURCE\figma-clone\test)을 준 때만 돈다.
 */
const dir = process.env.FIGMA_TEST_DIR;
const files = dir && existsSync(dir) ? readdirSync(dir).filter((name) => name.toLowerCase().endsWith('.fig')) : [];

describe('real .fig files', () => {
  it.skipIf(!dir)('FIGMA_TEST_DIR is set to a folder with .fig files', () => {
    expect(files.length, `[realFiles] .fig 파일이 없음: ${dir}`).toBeGreaterThan(0);
  });

  for (const file of files) {
    it(`imports, saves and exports every frame of ${file}`, () => {
      const fig = readFigFile(new Uint8Array(readFileSync(join(dir!, file))));
      const frames = listFigFrames(fig);
      const entries = frames.length ? frames : listFigTopNodes(fig);
      expect(entries.length, `[realFiles] 가져올 프레임 없음: ${file}`).toBeGreaterThan(0);
      for (const entry of entries) {
        const where = `${file} ${entry.id} ${entry.name}`;
        const { document } = importFigNode(fig, entry.id);
        expect(walkPage(document.pages[0]!).length, where).toBeGreaterThan(0);
        expect(parseDocument(JSON.stringify(document)), where).toEqual(document);
        const { code } = exportTsx(document, document.pages[0]!.id, entry.id);
        expect(() => transformSync(code, { loader: 'tsx', jsx: 'automatic' }), where).not.toThrow();
      }
    }, 300_000);
  }

  it.skipIf(!dir)('reports layout deviation against stored Figma coordinates', () => {
    let containers = 0;
    let different = 0;
    let worst = 0;
    for (const file of files) {
      const fig = readFigFile(new Uint8Array(readFileSync(join(dir!, file))));
      const frames = listFigFrames(fig);
      for (const entry of frames.length ? frames : listFigTopNodes(fig)) {
        const { document } = importFigNode(fig, entry.id);
        const page = document.pages[0]!;
        for (const container of walkPage(page).filter((node) => Boolean(node.layout))) {
          containers++;
          let max = 0;
          for (const change of layoutContainer(document, page.id, container.id).redo) {
            if (change.type !== 'modObj') continue;
            const node = page.objects[change.id];
            if (!node) continue;
            for (const key of ['x', 'y', 'width', 'height'] as const) {
              const value = change.set[key];
              if (typeof value === 'number') max = Math.max(max, Math.abs(value - node[key]));
            }
          }
          if (max > 0.5) different++;
          worst = Math.max(worst, max);
        }
      }
    }
    console.info(`[real-layout] files=${files.length} containers=${containers} over0.5px=${different} max=${worst.toFixed(2)}px`);
    expect(files.length).toBeGreaterThan(0);
  }, 300_000);
});
