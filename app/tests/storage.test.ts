import { describe, expect, it } from 'vitest';
import { parseNumberInput } from '../src/numberInput';
import { RECOVERY_KEY, STORAGE_KEY, autosaver, keyValueDocStore, loadStoredDocument, openStartup, readRecovery, type DocStore } from '../src/storage';
import { sampleDocument } from '../src/model';

/** localStorage 흉내. failWrites면 쓰기마다 용량 초과를 던진다. */
function memoryStore(initial: Record<string, string> = {}, failWrites = false) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { if (failWrites) throw new Error('QuotaExceededError'); data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); }
  };
}

/** IndexedDB 흉내. 용량 제한이 없다. broken이면 열 때부터 실패한다(시크릿 창·막힌 브라우저). */
function memoryDb(initial: Record<string, string> = {}, options: { broken?: boolean; writes?: string[] } = {}): DocStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  const guard = async (): Promise<void> => { if (options.broken) throw new Error('IndexedDB blocked'); };
  return {
    kind: 'indexeddb',
    data,
    get: async (key) => { await guard(); return data.get(key) ?? null; },
    set: async (key, value) => { await guard(); options.writes?.push(value); data.set(key, value); },
    remove: async (key) => { await guard(); data.delete(key); }
  };
}

const named = (name: string): string => JSON.stringify({ ...sampleDocument(), name });

describe('auto-save recovery', () => {
  it('opens a valid saved document as is', async () => {
    const result = await loadStoredDocument(memoryDb({ [STORAGE_KEY]: named('My work') }));
    expect(result.document.name).toBe('My work');
    expect(result.notice).toBeUndefined();
  });

  it('keeps an unreadable saved document as a recovery copy and tells the user', async () => {
    const broken = { ...sampleDocument(), name: 'My work' };
    broken.pages[0]!.objects['frame-1']!.width = 0;
    const raw = JSON.stringify(broken);
    const store = memoryDb({ [STORAGE_KEY]: raw });
    const result = await loadStoredDocument(store);
    expect(result.document.name).toBe('Untitled design');
    expect(result.notice).toContain('복구본으로 보관');
    expect(result.recovery).toBe(raw);
    expect(await readRecovery(store)).toBe(raw);
  });

  it('does not overwrite an earlier recovery copy', async () => {
    const store = memoryDb({ [STORAGE_KEY]: '{not json', [RECOVERY_KEY]: 'older work' });
    await loadStoredDocument(store);
    expect(await readRecovery(store)).toBe('older work');
  });

  it('reports a failed save instead of throwing', async () => {
    expect(await autosaver(keyValueDocStore(memoryStore({}, true)))(sampleDocument())).toBe(false);
    expect(await autosaver(keyValueDocStore(memoryStore()))(sampleDocument())).toBe(true);
  });
});

describe('IndexedDB auto-save', () => {
  it('moves a saved document out of localStorage on first start', async () => {
    const legacy = memoryStore({ [STORAGE_KEY]: named('My work') });
    const db = memoryDb();
    const startup = await openStartup(db, legacy);
    expect(startup.document.name).toBe('My work');
    expect(startup.store).toBe(db);
    expect(startup.notice).toBeUndefined();
    expect(db.data.get(STORAGE_KEY)).toBe(named('My work'));
    // 옮긴 뒤에는 localStorage를 비워 다른 값(대응표, 플러그인)이 쓸 공간을 돌려준다.
    expect(legacy.data.has(STORAGE_KEY)).toBe(false);
  });

  it('keeps the recovery rule for a broken document moved from localStorage', async () => {
    const legacy = memoryStore({ [STORAGE_KEY]: '{not json', [RECOVERY_KEY]: 'older work' });
    const db = memoryDb();
    const startup = await openStartup(db, legacy);
    expect(startup.document.name).toBe('Untitled design');
    expect(startup.notice).toContain('샘플로 시작');
    // 먼저 있던 복구본이 남고, 깨진 저장본은 IndexedDB 저장 자리에 그대로 옮겨진다(다음 자동 저장이 덮는다).
    expect(startup.recovery).toBe('older work');
    expect(legacy.data.size).toBe(0);
  });

  it('never drops localStorage work when IndexedDB already holds another document', async () => {
    const legacy = memoryStore({ [STORAGE_KEY]: named('Older tab') });
    const db = memoryDb({ [STORAGE_KEY]: named('Newer') });
    const startup = await openStartup(db, legacy);
    expect(startup.document.name).toBe('Newer');
    expect(startup.recovery).toBe(named('Older tab'));
    expect(legacy.data.size).toBe(0);
    // 복구본 자리도 차 있으면 localStorage에 그대로 둔다.
    const crowded = memoryStore({ [STORAGE_KEY]: named('Older tab') });
    await openStartup(memoryDb({ [STORAGE_KEY]: named('Newer'), [RECOVERY_KEY]: 'kept' }), crowded);
    expect(crowded.data.get(STORAGE_KEY)).toBe(named('Older tab'));
  });

  it('falls back to localStorage with a notice when IndexedDB cannot be opened', async () => {
    const legacy = memoryStore({ [STORAGE_KEY]: named('My work') });
    const startup = await openStartup(memoryDb({}, { broken: true }), legacy);
    expect(startup.document.name).toBe('My work');
    expect(startup.store.kind).toBe('localstorage');
    expect(startup.notice).toContain('IndexedDB');
    expect(legacy.data.get(STORAGE_KEY)).toBe(named('My work'));
    // 어느 저장소도 없어도 편집은 되고, 저장은 실패로 알린다.
    const none = await openStartup(memoryDb({}, { broken: true }), null);
    expect(none.document.name).toBe('Untitled design');
    expect(none.store.kind).toBe('none');
    expect(await autosaver(none.store)(sampleDocument())).toBe(false);
  });

  it('saves a document far larger than the localStorage quota', async () => {
    const big = sampleDocument();
    // 20MB 넘는 글자 하나. localStorage(약 5MB)는 담지 못한다.
    big.pages[0]!.objects['text-1']!.text = 'x'.repeat(21_000_000);
    expect(await autosaver(keyValueDocStore({ ...memoryStore(), setItem: (_key: string, value: string) => { if (value.length > 5_000_000) throw new Error('QuotaExceededError'); } }))(big)).toBe(false);
    const db = memoryDb();
    expect(await autosaver(db)(big)).toBe(true);
    expect((await openStartup(db, null)).document.pages[0]!.objects['text-1']!.text).toHaveLength(21_000_000);
  });

  it('writes only the newest document when edits arrive during a save', async () => {
    const writes: string[] = [];
    let release: () => void = () => undefined;
    const db = memoryDb();
    const slow: DocStore = { ...db, set: async (key, value) => { await new Promise<void>((resolve) => { release = resolve; }); writes.push(value); await db.set(key, value); } };
    const save = autosaver(slow);
    const first = save({ ...sampleDocument(), name: 'a' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    // a를 쓰는 동안 b·c·d가 들어오면 b·c는 건너뛰고 마지막 d만 쓴다.
    const later = ['b', 'c', 'd'].map((name) => save({ ...sampleDocument(), name }));
    release();
    expect(await first).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    expect(await Promise.all(later)).toEqual([null, null, true]);
    expect(writes.map((raw) => (JSON.parse(raw) as { name: string }).name)).toEqual(['a', 'd']);
  });
});

describe('number input', () => {
  it('keeps the current value while the field is empty or not a number', () => {
    expect(parseNumberInput('', 720, 1)).toBe(720);
    expect(parseNumberInput('  ', 720, 1)).toBe(720);
    expect(parseNumberInput('-', 720, 1)).toBe(720);
  });

  it('clamps to the minimum', () => {
    expect(parseNumberInput('0', 720, 1)).toBe(1);
    expect(parseNumberInput('-5', 8, 0)).toBe(0);
    expect(parseNumberInput('-40', 10)).toBe(-40);
    expect(parseNumberInput('250', 720, 1)).toBe(250);
  });
});
