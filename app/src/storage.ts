import { openIndexedDb } from './assets';
import { parseDocument, sampleDocument, type DesignDocument } from './model';

export const STORAGE_KEY = 'canvas-studio-v1';
export const RECOVERY_KEY = 'canvas-studio-v1.recovery';
const DOC_DB = 'canvas-studio-docs';
const DOC_STORE = 'docs';

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** 자동 저장본을 담는 곳. 보통은 IndexedDB이고, IndexedDB를 쓸 수 없는 브라우저에서는 localStorage, 둘 다 없으면 none(늘 저장 실패)이다. */
export interface DocStore {
  kind: 'indexeddb' | 'localstorage' | 'none';
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/** localStorage(또는 같은 모양의 저장소)를 DocStore로 쓴다. 약 5MB를 넘는 문서는 저장에 실패한다. */
export function keyValueDocStore(store: KeyValueStore): DocStore {
  return {
    kind: 'localstorage',
    get: async (key) => store.getItem(key),
    set: async (key, value) => store.setItem(key, value),
    remove: async (key) => store.removeItem(key)
  };
}

/**
 * IndexedDB 자동 저장소. 연결 하나를 열어 두고 다시 쓴다.
 * 같은 저장소의 readwrite 트랜잭션은 만든 순서대로 끝나므로 마지막에 요청한 저장이 남는다.
 */
export function indexedDbDocStore(): DocStore {
  let connection: Promise<IDBDatabase> | null = null;
  const open = (): Promise<IDBDatabase> => {
    connection ??= openIndexedDb(DOC_DB, DOC_STORE).then((db) => {
      // 브라우저가 연결을 닫으면(저장소 정리 등) 다음 요청에서 다시 연다.
      db.onclose = () => { connection = null; };
      return db;
    }, (error: unknown) => { connection = null; throw error; });
    return connection;
  };
  const request = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(DOC_STORE, mode);
      const pending = work(tx.objectStore(DOC_STORE));
      tx.oncomplete = () => resolve(pending.result);
      tx.onabort = () => reject(new Error(`[indexedDbDocStore] 자동 저장소 작업 실패 - ${tx.error?.message ?? 'aborted'}`));
    });
  };
  return {
    kind: 'indexeddb',
    get: async (key) => {
      const value = await request<unknown>('readonly', (store) => store.get(key));
      return typeof value === 'string' ? value : null;
    },
    set: async (key, value) => { await request('readwrite', (store) => store.put(value, key)); },
    remove: async (key) => { await request('readwrite', (store) => store.delete(key)); }
  };
}

export interface Startup {
  document: DesignDocument;
  /** 저장본을 읽지 못해 샘플로 시작했거나, 작은 저장소로 물러났을 때 보여 줄 안내. 정상이면 undefined. */
  notice?: string;
  /** 보관 중인 복구본 원문들(먼저 보관한 것부터). 없으면 빈 목록. */
  recovery: string[];
  /** 이번 실행에서 자동 저장에 쓸 저장소. */
  store: DocStore;
}

/**
 * 시작 문서와 자동 저장소를 정한다. IndexedDB를 먼저 쓰고, 예전 버전이 localStorage에 남긴 저장본은 IndexedDB로 옮긴다.
 * IndexedDB를 열 수 없거나 옮기지 못하면 localStorage로 물러나 지금까지처럼 동작한다. 그때는 예전 저장본을 지우지 않는다.
 *
 * Args:
 *   primary: IndexedDB 저장소(테스트에서는 메모리 저장소)
 *   legacy: localStorage. 쓸 수 없으면 null
 */
export async function openStartup(primary: DocStore, legacy: KeyValueStore | null): Promise<Startup> {
  try {
    if (legacy) await migrateLegacy(legacy, primary);
    else await primary.get(STORAGE_KEY);
  } catch (error) {
    const fallback = legacy ? keyValueDocStore(legacy) : null;
    const why = `브라우저 저장소(IndexedDB)를 쓸 수 없어 ${fallback ? '작은 저장소(약 5MB)에 자동 저장합니다' : '자동 저장하지 않습니다'} (${reason(error)}). 큰 문서는 JSON 저장으로 보관하세요.`;
    if (!fallback) return { document: sampleDocument(), notice: why, recovery: [], store: unavailableStore() };
    const loaded = await loadStoredDocument(fallback);
    return { ...loaded, notice: loaded.notice ?? why, store: fallback };
  }
  return { ...(await loadStoredDocument(primary)), store: primary };
}

/**
 * localStorage의 저장본과 복구본을 IndexedDB로 옮긴다.
 * IndexedDB에 이미 다른 저장본이 있으면(다른 탭이 먼저 옮김 등) localStorage 저장본은 복구본 목록에 더한다.
 * 모든 쓰기가 끝난 뒤에만 localStorage를 지우고, 그 사이 다른 탭이 값을 바꿨으면 지우지 않는다(다음 실행에서 다시 옮긴다).
 * 그래서 중간에 실패해도 localStorage는 그대로이고, 어느 경우에도 사용자의 작업을 지우지 않는다.
 */
async function migrateLegacy(legacy: KeyValueStore, target: DocStore): Promise<void> {
  let raw: string | null = null;
  let recoveryRaw: string | null = null;
  try { raw = legacy.getItem(STORAGE_KEY); recoveryRaw = legacy.getItem(RECOVERY_KEY); }
  catch { /* localStorage를 읽을 수 없으면 옮길 것도 없다 */ }
  const current = await target.get(STORAGE_KEY);
  if (raw === null && recoveryRaw === null) return;
  const rescue = parseRecoveries(recoveryRaw);
  if (raw !== null) {
    if (current === null) await target.set(STORAGE_KEY, raw);
    else if (current !== raw) rescue.push(raw);
  }
  if (rescue.length) await addRecoveries(target, rescue);
  forgetIf(legacy, STORAGE_KEY, raw);
  forgetIf(legacy, RECOVERY_KEY, recoveryRaw);
}

/** 옮긴 값이 아직 그대로일 때만 지운다. */
function forgetIf(store: KeyValueStore, key: string, copied: string | null): void {
  if (copied === null) return;
  try { if (store.getItem(key) === copied) store.removeItem(key); } catch { /* 지우지 못해도 다음 실행에서 같은 값이면 다시 지운다 */ }
}

/**
 * 복구본 칸의 값을 목록으로 읽는다. 지금은 원문들의 JSON 배열을, 예전 버전은 원문 하나를 그대로 저장했다.
 * 문서 원문은 객체(또는 깨진 글자)라 문자열 배열과 헷갈리지 않는다.
 */
export function parseRecoveries(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return value as string[];
  } catch { /* 깨진 원문 하나 */ }
  return [raw];
}

/** 복구본 목록에 원문들을 더한다(이미 있는 것은 건너뛴다). 쓰지 못하면 던진다. */
async function addRecoveries(store: DocStore, items: readonly string[]): Promise<void> {
  const list = parseRecoveries(await store.get(RECOVERY_KEY));
  const added = items.filter((item, index) => !list.includes(item) && items.indexOf(item) === index);
  if (!added.length) return;
  await store.set(RECOVERY_KEY, JSON.stringify([...list, ...added]));
}

/**
 * 자동 저장본을 읽어 시작 문서를 정한다.
 * 저장본을 해석하지 못하면 원문을 복구본 목록에 더한 뒤 샘플로 시작한다.
 * 곧바로 이어지는 자동 저장이 원문을 덮어쓰므로, 더하지 않으면 사용자의 작업이 사라진다. 더하지 못했으면 그렇게 알린다.
 */
export async function loadStoredDocument(store: DocStore): Promise<Omit<Startup, 'store'>> {
  let raw: string | null;
  try { raw = await store.get(STORAGE_KEY); }
  catch (error) { return { document: sampleDocument(), notice: `[loadStoredDocument] 자동 저장소 읽기 실패 - ${reason(error)}`, recovery: await readRecovery(store) }; }
  if (!raw) return { document: sampleDocument(), recovery: await readRecovery(store) };
  try { return { document: parseDocument(raw), recovery: await readRecovery(store) }; }
  catch (error) {
    let kept: boolean;
    try { await addRecoveries(store, [raw]); kept = true; } catch { kept = false; }
    const where = kept ? '이전 작업은 복구본으로 보관했습니다.' : '복구본도 저장하지 못했습니다.';
    return { document: sampleDocument(), notice: `자동 저장본을 열지 못해 샘플로 시작했습니다 (${reason(error)}). ${where}`, recovery: await readRecovery(store) };
  }
}

/**
 * 자동 저장 함수를 만든다. 저장 중에 들어온 요청은 기다렸다가 가장 마지막 문서 하나만 쓴다.
 * 문서는 바뀌지 않는 값이라 쓸 때 직렬화해도 된다. 그래서 건너뛴 요청은 직렬화도 하지 않는다.
 *
 * Returns:
 *   저장하면 true, 용량 초과 등으로 실패하면 false, 더 새 요청에 밀려 건너뛰었으면 null로 끝나는 함수.
 */
export function autosaver(store: DocStore): (document: DesignDocument) => Promise<boolean | null> {
  let latest = 0;
  let tail: Promise<unknown> = Promise.resolve();
  return (document) => {
    const ticket = ++latest;
    const result = tail.then(async () => {
      if (ticket !== latest) return null;
      try { await store.set(STORAGE_KEY, JSON.stringify(document)); return true; }
      catch { return false; }
    });
    tail = result;
    return result;
  };
}

/** 보관 중인 복구본 원문들. 없거나 읽을 수 없으면 빈 목록. */
export async function readRecovery(store: DocStore): Promise<string[]> {
  try { return parseRecoveries(await store.get(RECOVERY_KEY)); }
  catch { return []; }
}

/** IndexedDB도 localStorage도 쓸 수 없을 때. 편집은 되고 저장은 늘 실패로 알린다. */
function unavailableStore(): DocStore {
  const fail = async (): Promise<never> => { throw new Error('저장소를 쓸 수 없습니다'); };
  return { kind: 'none', get: async () => null, set: fail, remove: fail };
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
