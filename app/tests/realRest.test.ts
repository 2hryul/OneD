import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { transformSync } from 'esbuild';
import { importFigNode } from '../src/figmaImport';
import { restToFig, type RestNode, type RestNodesResponse } from '../src/figmaRest';
import { parseDocument, walkPage } from '../src/model';
import { exportTsx } from '../src/export';

/**
 * 저장해 둔 Figma REST `/files/:key/nodes` 응답 회귀. 링크 가져오기와 같은 변환(restToFig → importFigNode)을
 * 거쳐 저장 왕복과 React 코드 컴파일을 본다. 응답은 Git에 넣지 않으므로 FIGMA_REST_DIR을 준 때만 돈다.
 * 링크 가져오기는 쓰인 컴포넌트 메인을 더 받아 오므로, 여기서는 폴더 안 응답 전부를 메인 공급원으로 함께 넘긴다.
 */
const dir = process.env.FIGMA_REST_DIR;
const FRAME_LIKE = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'GROUP']);

function findJsonFiles(root: string): string[] {
  return readdirSync(root).flatMap((name) => {
    const path = join(root, name);
    if (name.startsWith('.') || name === '__MACOSX') return [];
    if (statSync(path).isDirectory()) return findJsonFiles(path);
    return name.toLowerCase().endsWith('.json') ? [path] : [];
  });
}

/** 앱이 링크 하나로 가져오는 대상과 같게: 페이지면 그 페이지의 프레임들, 아니면 그 노드 자체. */
function targetsOf(root: RestNode): RestNode[] {
  if (root.type !== 'CANVAS') return [root];
  return (root.children ?? []).flatMap((top) => (top.type === 'SECTION' ? top.children ?? [] : [top])).filter((node) => FRAME_LIKE.has(node.type) && node.absoluteBoundingBox);
}

const files = dir && existsSync(dir) ? findJsonFiles(dir) : [];
const responses = files.map((path) => JSON.parse(readFileSync(path, 'utf8')) as RestNodesResponse);

describe('saved Figma REST responses', () => {
  it.skipIf(!dir)('FIGMA_REST_DIR is set to a folder with REST JSON', () => {
    expect(files.length, `[realRest] JSON 파일이 없음: ${dir}`).toBeGreaterThan(0);
  });

  files.forEach((path, index) => {
    const label = relative(dir!, path);
    it(`imports, saves and exports every frame of ${label}`, () => {
      const own = responses[index]!;
      const fig = restToFig([own, ...responses.filter((_, other) => other !== index)]);
      const roots = Object.values(own.nodes).flatMap((entry) => (entry ? targetsOf(entry.document) : []));
      expect(roots.length, `[realRest] 가져올 프레임 없음: ${label}`).toBeGreaterThan(0);
      for (const target of roots) {
        const where = `${label} ${target.id} ${target.name}`;
        const { document, report } = importFigNode(fig, target.id);
        expect(walkPage(document.pages[0]!).length, where).toBeGreaterThan(0);
        expect(parseDocument(JSON.stringify(document)), where).toEqual(document);
        const { code } = exportTsx(document, document.pages[0]!.id, target.id);
        expect(() => transformSync(code, { loader: 'tsx', jsx: 'automatic' }), where).not.toThrow();
        const kinds = report.issues.reduce<Record<string, number>>((count, issue) => ({ ...count, [issue.kind]: (count[issue.kind] ?? 0) + 1 }), {});
        console.log(`[realRest] ${where} | nodes=${report.imported} instances=${report.expandedInstances} unresolved=${report.unresolvedInstances} approx=${report.approximatedShapes} overrides=${report.appliedOverrides}/${report.unappliedOverrides} issues=${JSON.stringify(kinds)}`);
      }
    }, 300_000);
  });
});
