import { describe, expect, it } from 'vitest';
import type { AssetRecord } from '../src/assets';
import { syncSharedAssetPass } from '../src/sharedAssetSync';

describe('shared asset sync', () => {
  it('retries a missing image and transfers it from one participant to another', async () => {
    const asset: AssetRecord = { id: 'image', mime: 'image/png', bytes: new Uint8Array([1, 2, 3]) };
    const server = new Map<string, AssetRecord>();
    const alice = new Map([[asset.id, asset]]);
    const bob = new Map<string, AssetRecord>();
    const setup = (local: Map<string, AssetRecord>) => ({
      ids: ['image'], uploaded: new Set<string>(), cancelled: () => false,
      readLocal: async (ids: readonly string[]) => ids.flatMap((id) => local.get(id) ? [local.get(id)!] : []),
      upload: async (record: AssetRecord) => { server.set(record.id, record); },
      download: async (ids: string[]) => ids.flatMap((id) => server.get(id) ? [server.get(id)!] : []),
      saveLocal: async (records: AssetRecord[]) => { records.forEach((record) => local.set(record.id, record)); return true; }
    });
    const receiver = setup(bob);
    await syncSharedAssetPass(receiver);
    expect(bob.has('image')).toBe(false);
    await syncSharedAssetPass(setup(alice));
    await syncSharedAssetPass(receiver);
    expect(bob.get('image')).toEqual(asset);
    expect(receiver.uploaded.has('image')).toBe(true);
  });

  it('does not mark failed uploads as complete and retries on reconnect', async () => {
    const asset: AssetRecord = { id: 'image', mime: 'image/png', bytes: new Uint8Array([1]) };
    const uploaded = new Set<string>();
    let online = false;
    const pass = { ids: ['image'], uploaded, cancelled: () => false, readLocal: async () => [asset], upload: async () => { if (!online) throw new Error('offline'); }, download: async () => [], saveLocal: async () => true };
    await expect(syncSharedAssetPass(pass)).rejects.toThrow('offline');
    expect(uploaded.size).toBe(0);
    online = true;
    await syncSharedAssetPass(pass);
    expect(uploaded.has('image')).toBe(true);
  });
});
