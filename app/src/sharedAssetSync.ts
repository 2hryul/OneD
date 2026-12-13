import type { AssetRecord } from './assets';

/** 한 번의 동기화. 먼저 로컬 이미지를 올리고, 없는 이미지는 서버에서 가져온다. */
export async function syncSharedAssetPass(options: {
  ids: readonly string[];
  uploaded: Set<string>;
  readLocal: (ids: readonly string[]) => Promise<AssetRecord[]>;
  upload: (asset: AssetRecord) => Promise<void>;
  download: (ids: string[]) => Promise<AssetRecord[]>;
  saveLocal: (records: AssetRecord[]) => Promise<boolean>;
  cancelled: () => boolean;
}): Promise<void> {
  const ids = options.ids.filter((id) => !options.uploaded.has(id));
  if (!ids.length) return;
  const local = await options.readLocal(ids);
  if (options.cancelled()) return;
  const localIds = new Set(local.map((asset) => asset.id));
  for (const asset of local) {
    await options.upload(asset);
    if (options.cancelled()) return;
    options.uploaded.add(asset.id);
  }
  const missing = ids.filter((id) => !localIds.has(id));
  for (let offset = 0; offset < missing.length; offset += 100) {
    const records = await options.download(missing.slice(offset, offset + 100));
    if (options.cancelled()) return;
    if (records.length && await options.saveLocal(records)) {
      if (options.cancelled()) return;
      records.forEach((asset) => options.uploaded.add(asset.id));
    }
  }
}
