import { describe, expect, it, vi } from 'vitest';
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
function memoryDb(initial: Record<string, string> = {}, options: { broken?: boolean; writes?: string[]; failSetOver?: number; onGet?: () => void } = {}): DocStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  const guard = async (): Promise<void> => { if (options.broken) throw new Error('IndexedDB blocked'); };
  return {
    kind: 'indexeddb',
    data,
    get: async (key) => { await guard(); options.onGet?.(); await Promise.resolve(); return data.get(key) ?? null; },
    set: async (key, value) => { await guard(); if (options.failSetOver !== undefined && value.length > options.failSetOver) throw new Error('QuotaExceededError'); options.writes?.push(value); data.set(key, value); },
    remove: async (key) => { await guard(); data.delete(key); },
    compareAndSet: async (key, expected, value) => { await guard(); const current = data.get(key) ?? null; if (current !== expected && current !== value) return false; if (options.failSetOver !== undefined && value.length > options.failSetOver) throw new Error('QuotaExceededError'); options.writes?.push(value); data.set(key, value); return true; }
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
    expect(result.recovery).toEqual([raw]);
    expect(await readRecovery(store)).toEqual([raw]);
  });

  it('keeps a broken document beside an earlier recovery copy instead of dropping it', async () => {
    // 예전 버전은 복구본 칸에 원문 하나를 그대로 저장했다. 그 값도 목록의 첫 항목으로 읽는다.
    const store = memoryDb({ [STORAGE_KEY]: '{not json', [RECOVERY_KEY]: 'older work' });
    const result = await loadStoredDocument(store);
    expect(result.notice).toContain('복구본으로 보관');
    expect(await readRecovery(store)).toEqual(['older work', '{not json']);
    // 같은 원문을 다시 만나도 두 번 담지 않는다.
    await loadStoredDocument(store);
    expect(await readRecovery(store)).toEqual(['older work', '{not json']);
  });

  it('retries if another tab adds a recovery copy at the same time', async () => {
    const db = memoryDb({ [STORAGE_KEY]: '{broken' });
    const compare = db.compareAndSet!;
    let raced = false;
    const racing: DocStore = { ...db, compareAndSet: async (key, expected, value) => {
      if (key === RECOVERY_KEY && !raced) { raced = true; db.data.set(RECOVERY_KEY, JSON.stringify(['other tab'])); }
      return compare(key, expected, value);
    } };
    const result = await loadStoredDocument(racing);
    expect(result.recovery).toEqual(['other tab', '{broken']);
    expect(result.saveBlocked).toBe(false);
  });

  it('says so when the broken document could not be kept', async () => {
    const store = memoryDb({ [STORAGE_KEY]: '{not json' });
    const failing: DocStore = { ...store, set: async () => { throw new Error('QuotaExceededError'); }, compareAndSet: async () => { throw new Error('QuotaExceededError'); } };
    expect((await loadStoredDocument(failing)).notice).toContain('복구본도 저장하지 못했습니다');
  });

  it('blocks autosave and offers the original when a recovery copy cannot be written', async () => {
    const db = memoryDb({ [STORAGE_KEY]: '{broken' });
    const failing: DocStore = { ...db, set: async () => { throw new Error('quota'); }, compareAndSet: async () => { throw new Error('quota'); } };
    const startup = await openStartup(failing, null);
    expect(startup.saveBlocked).toBe(true);
    expect(startup.recovery).toContain('{broken');
    expect(await autosaver(startup.store)(startup.document)).toBe(false);
    expect(db.data.get(STORAGE_KEY)).toBe('{broken');
  });

  it('blocks autosave when the initial document read fails after the store opens', async () => {
    const db = memoryDb({ [STORAGE_KEY]: named('original') });
    let reads = 0;
    const intermittent: DocStore = { ...db, get: async (key) => {
      if (key === STORAGE_KEY && ++reads === 2) throw new Error('read failed');
      return db.get(key);
    } };
    const startup = await openStartup(intermittent, null);
    expect(startup.saveBlocked).toBe(true);
    expect(await autosaver(startup.store)(startup.document)).toBe(false);
    expect(db.data.get(STORAGE_KEY)).toBe(named('original'));
  });

  it('reports a failed save instead of throwing', async () => {
    expect(await autosaver(keyValueDocStore(memoryStore({}, true)))(sampleDocument())).toBe(false);
    expect(await autosaver(keyValueDocStore(memoryStore()))(sampleDocument())).toBe(true);
  });

  it('uses a cross-tab lock for fallback compare-and-save', async () => {
    const request = vi.fn(async (_name: string, callback: () => boolean) => callback());
    vi.stubGlobal('navigator', { locks: { request } });
    try {
      const raw = memoryStore({ [STORAGE_KEY]: named('first') });
      const store = keyValueDocStore(raw);
      expect(await store.compareAndSet!(STORAGE_KEY, named('first'), named('second'))).toBe(true);
      expect(await store.compareAndSet!(STORAGE_KEY, named('first'), named('third'))).toBe(false);
      expect(raw.data.get(STORAGE_KEY)).toBe(named('second'));
      expect(request).toHaveBeenCalledTimes(2);
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('IndexedDB auto-save', () => {
  it('does not overwrite a newer document saved by another tab', async () => {
    const db = memoryDb({ [STORAGE_KEY]: named('Original') });
    const first = await openStartup(db, null);
    const second = await openStartup(db, null);
    const saveFirst = autosaver(first.store, first.baseRaw);
    const saveSecond = autosaver(second.store, second.baseRaw);
    expect(await saveFirst({ ...first.document, name: 'First tab' })).toBe(true);
    expect(await saveSecond({ ...second.document, name: 'Second tab' })).toBe('conflict');
    expect(JSON.parse(db.data.get(STORAGE_KEY)!).name).toBe('First tab');
    expect(await saveSecond({ ...second.document, name: 'More edits' })).toBe('conflict');
    expect(await saveFirst({ ...first.document, name: 'First tab again' })).toBe(true);
  });

  it('preserves the legacy document if another tab writes during migration', async () => {
    const legacy = memoryStore({ [STORAGE_KEY]: named('Legacy') });
    const db = memoryDb();
    const compare = db.compareAndSet!;
    let raced = false;
    const racing: DocStore = { ...db, compareAndSet: async (key, expected, value) => {
      if (key === STORAGE_KEY && !raced) { raced = true; db.data.set(STORAGE_KEY, named('Other tab')); }
      return compare(key, expected, value);
    } };
    const startup = await openStartup(racing, legacy);
    expect(startup.document.name).toBe('Other tab');
    expect(startup.recovery).toContain(named('Legacy'));
    expect(legacy.data.has(STORAGE_KEY)).toBe(false);
  });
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
    // 먼저 있던 복구본이 남고, 깨진 저장본도 복구본 목록에 더해진다.
    expect(startup.recovery).toEqual(['older work', '{not json']);
    expect(legacy.data.size).toBe(0);
  });

  it('never drops localStorage work when IndexedDB already holds another document', async () => {
    const legacy = memoryStore({ [STORAGE_KEY]: named('Older tab') });
    const db = memoryDb({ [STORAGE_KEY]: named('Newer') });
    const startup = await openStartup(db, legacy);
    expect(startup.document.name).toBe('Newer');
    expect(startup.recovery).toEqual([named('Older tab')]);
    expect(legacy.data.size).toBe(0);
    // 복구본이 이미 있어도 목록에 더해 앱에서 받을 수 있다(localStorage에 보이지 않게 남기지 않는다).
    const crowded = memoryStore({ [STORAGE_KEY]: named('Older tab'), [RECOVERY_KEY]: 'legacy rescue' });
    const later = await openStartup(memoryDb({ [STORAGE_KEY]: named('Newer'), [RECOVERY_KEY]: 'kept' }), crowded);
    expect(later.recovery).toEqual(['kept', 'legacy rescue', named('Older tab')]);
    expect(crowded.data.size).toBe(0);
  });

  it('keeps a broken IndexedDB document even after migration filled the recovery list', async () => {
    const db = memoryDb({ [STORAGE_KEY]: named('Newer') });
    await openStartup(db, memoryStore({ [STORAGE_KEY]: named('Older tab') }));
    db.data.set(STORAGE_KEY, '{"name":"Broken but mine",');
    const startup = await openStartup(db, memoryStore());
    // 앱은 시작 문서를 곧바로 자동 저장한다. 그래도 깨진 원문은 복구본 목록에 남아야 한다.
    await autosaver(startup.store)(startup.document);
    expect(startup.notice).toContain('복구본으로 보관');
    expect(startup.recovery).toEqual([named('Older tab'), '{"name":"Broken but mine",']);
  });

  it('leaves localStorage untouched when IndexedDB fails part-way, so the recovery copy stays reachable', async () => {
    const big = JSON.stringify({ ...sampleDocument(), name: 'Big work', pad: 'x'.repeat(50_000) });
    const legacy = memoryStore({ [STORAGE_KEY]: big, [RECOVERY_KEY]: named('Older rescued work') });
    const db = memoryDb({}, { failSetOver: 10_000 });
    const startup = await openStartup(db, legacy);
    expect(startup.store.kind).toBe('localstorage');
    expect(startup.document.name).toBe('Big work');
    expect(startup.recovery).toEqual([named('Older rescued work')]);
    expect([...legacy.data.keys()].sort()).toEqual([RECOVERY_KEY, STORAGE_KEY].sort());
  });

  it('does not delete an edit an old tab saved to localStorage during migration', async () => {
    const legacy = memoryStore({ [STORAGE_KEY]: named('v1') });
    let gets = 0;
    const db = memoryDb({}, { onGet: () => { if (++gets === 1) legacy.setItem(STORAGE_KEY, named('v2 latest edit')); } });
    await openStartup(db, legacy);
    expect(legacy.data.get(STORAGE_KEY)).toBe(named('v2 latest edit'));
    // 다음 실행에서 복구본 목록으로 옮겨져 앱에서 받을 수 있다.
    const next = await openStartup(db, legacy);
    expect(next.recovery).toContain(named('v2 latest edit'));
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
