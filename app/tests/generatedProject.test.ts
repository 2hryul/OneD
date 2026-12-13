import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { sampleDocument } from '../src/model';
import { exportTsx } from '../src/export';
import { applyChanges } from '../src/changes';
import { createComponent, createInstance } from '../src/components';

describe('generated React project', () => {
  it('builds exported files in a separate Vite project', async () => {
    const root = mkdtempSync(join(process.cwd(), '.generated-project-'));
    try {
      let doc = sampleDocument();
      doc = applyChanges(doc, createComponent(doc, 'page-1', 'rect-2', 'button').redo);
      doc = applyChanges(doc, createInstance(doc, 'page-1', 'button', { parentId: 'frame-1', x: 400, y: 400 }, () => 'new-button').tx.redo);
      const exported = exportTsx(doc, 'page-1', 'frame-1');
      for (const file of exported.files) {
        const path = join(root, file.path);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, file.data);
      }
      writeFileSync(join(root, 'index.html'), '<div id="root"></div><script type="module" src="/main.tsx"></script>');
      writeFileSync(join(root, 'main.tsx'), `import { createRoot } from 'react-dom/client';\nimport { ${exported.name} } from './${exported.name}';\ncreateRoot(document.getElementById('root')!).render(<${exported.name} />);\n`);
      await build({ root, configFile: false, plugins: [react()], logLevel: 'silent', build: { outDir: 'dist' } });
      expect(readFileSync(join(root, 'dist', 'index.html'), 'utf8')).toContain('assets/');
    } finally { rmSync(root, { recursive: true, force: true }); }
  }, 30_000);
});
