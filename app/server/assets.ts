import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readJson, writeJsonAtomic } from './jsonFile.ts';
import { sniffImageMime } from '../src/assets.ts';

export interface SharedAsset { id: string; mime: string; base64: string }
const MAX_ASSET_BYTES = 10 * 1024 * 1024;

/** 공유 파일마다 에셋을 분리하며, id는 경로에 직접 넣지 않는다. */
export class SharedAssets {
  private readonly dir: string;
  constructor(dir: string) { this.dir = dir; }

  private path(fileId: string, id: string): string {
    const hash = createHash('sha256').update(id).digest('hex');
    return join(this.dir, 'assets', fileId, `${hash}.json`);
  }

  get(fileId: string, ids: string[]): SharedAsset[] {
    const result: SharedAsset[] = [];
    let size = 0;
    for (const id of ids) {
      const record = readJson<SharedAsset | null>(this.path(fileId, id), null);
      if (!record || record.id !== id) continue;
      if (size + record.base64.length > 15 * 1024 * 1024) break;
      result.push(record); size += record.base64.length;
    }
    return result;
  }

  put(fileId: string, input: unknown): void {
    if (!input || typeof input !== 'object') throw new Error('이미지 형식이 올바르지 않습니다.');
    const { id, mime, base64 } = input as Record<string, unknown>;
    if (typeof id !== 'string' || !id || id.length > 256 || typeof mime !== 'string' || typeof base64 !== 'string' || base64.length > Math.ceil(MAX_ASSET_BYTES / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) throw new Error('이미지 형식이 올바르지 않습니다.');
    const bytes = Buffer.from(base64, 'base64');
    if (!bytes.length || bytes.length > MAX_ASSET_BYTES || sniffImageMime(bytes) !== mime) throw new Error('이미지 형식이나 크기가 올바르지 않습니다.');
    const path = this.path(fileId, id);
    const existing = readJson<SharedAsset | null>(path, null);
    if (existing && (existing.id !== id || existing.mime !== mime || existing.base64 !== base64)) throw new Error('이미 존재하는 이미지 ID의 내용이 다릅니다.');
    if (!existing) writeJsonAtomic(path, { id, mime, base64 });
  }
}
