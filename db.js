/* 하루 3초 — 온디바이스 저장소 (IndexedDB)
 * 모든 영상/사진은 이 브라우저 안에만 저장됩니다. 서버 통신 없음. */
const DayClipDB = (() => {
  const DB_NAME = 'dayclip';
  const DB_VERSION = 1;
  const STORE = 'clips';
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('이 브라우저에서는 IndexedDB를 사용할 수 없어요.'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: 'id' });
          store.createIndex('date', 'date', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      req.onerror = () => reject(req.error || new Error('저장소를 열지 못했어요.'));
      req.onblocked = () => reject(new Error('다른 탭에서 저장소를 쓰고 있어요.'));
    }).catch((err) => {
      dbPromise = null;
      throw err;
    });
    return dbPromise;
  }

  const reqP = (r) => new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const txDone = (t) => new Promise((res, rej) => {
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('transaction aborted'));
  });

  function byTime(a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return (a.createdAt || '') < (b.createdAt || '') ? -1 : (a.createdAt || '') > (b.createdAt || '') ? 1 : 0;
  }

  async function addClip(clip) {
    const db = await open();
    const t = db.transaction(STORE, 'readwrite');
    t.objectStore(STORE).put(clip);
    await txDone(t);
    return clip;
  }

  async function getClip(id) {
    const db = await open();
    const t = db.transaction(STORE, 'readonly');
    return reqP(t.objectStore(STORE).get(id));
  }

  async function updateClip(id, patch) {
    const db = await open();
    const t = db.transaction(STORE, 'readwrite');
    const store = t.objectStore(STORE);
    const current = await reqP(store.get(id));
    if (!current) {
      try { t.abort(); } catch (_) {}
      throw new Error('영상을 찾을 수 없어요.');
    }
    const next = Object.assign({}, current, patch, { id: current.id, updatedAt: new Date().toISOString() });
    store.put(next);
    await txDone(t);
    return next;
  }

  async function deleteClip(id) {
    const db = await open();
    const t = db.transaction(STORE, 'readwrite');
    t.objectStore(STORE).delete(id);
    await txDone(t);
  }

  async function getAllClips() {
    const db = await open();
    const t = db.transaction(STORE, 'readonly');
    const all = await reqP(t.objectStore(STORE).getAll());
    return (all || []).sort(byTime);
  }

  async function getClipsByDate(date) {
    const db = await open();
    const t = db.transaction(STORE, 'readonly');
    const rows = await reqP(t.objectStore(STORE).index('date').getAll(date));
    return (rows || []).sort(byTime);
  }

  /* v7: 영상 blob 은 빼고 가벼운 메타데이터만 복사한다 */
  function metaOf(c) {
    const photos = c.photos || [];
    let byteSize = (c.blob && c.blob.size) || 0;
    for (const p of photos) byteSize += (p && p.blob && p.blob.size) || 0;
    return {
      id: c.id,
      date: c.date,
      createdAt: c.createdAt || '',
      durationSec: +c.duration || 0,
      photoCount: photos.length,
      thumb: c.thumb || null,
      byteSize,
    };
  }

  /* date 인덱스 커서로 한 건씩 흘려보낸다 — 전체 레코드를 배열로 쌓지 않는다 */
  function scanIndex(index, range, onRow) {
    return new Promise((resolve, reject) => {
      const req = index.openCursor(range || null);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) { resolve(); return; }
        try { onRow(cur.value); } catch (err) { reject(err); return; }
        cur.continue();
      };
    });
  }

  async function getClipsInRange(start, end) {
    if (!(start <= end)) return [];
    const db = await open();
    const t = db.transaction(STORE, 'readonly');
    const rows = await reqP(t.objectStore(STORE).index('date').getAll(IDBKeyRange.bound(start, end)));
    return (rows || []).sort(byTime);
  }

  /* 날짜별 요약: { 'YYYY-MM-DD': { count, hasPhotos, thumb, id, photoCount, durationSec, byteSize } }
   * v7: date 인덱스 커서로 메타데이터만 집계 — 영상 blob 을 한꺼번에 메모리에 올리지 않는다. */
  async function getCalendarSummary() {
    const db = await open();
    const t = db.transaction(STORE, 'readonly');
    const index = t.objectStore(STORE).index('date');
    const map = {};
    const picks = {};
    await scanIndex(index, null, (c) => {
      const m = metaOf(c);
      let e = map[m.date];
      if (!e) e = map[m.date] = { count: 0, hasPhotos: false, thumb: null, id: null, photoCount: 0, durationSec: 0, byteSize: 0 };
      e.count += 1;
      e.photoCount += m.photoCount;
      e.durationSec += m.durationSec;
      e.byteSize += m.byteSize;
      if (m.photoCount) e.hasPhotos = true;
      if (m.thumb) {
        const p = picks[m.date];
        if (!p || m.createdAt < p.createdAt) picks[m.date] = { id: m.id, createdAt: m.createdAt, thumb: m.thumb };
      }
    });
    for (const d of Object.keys(picks)) { map[d].thumb = picks[d].thumb; map[d].id = picks[d].id; }
    return map;
  }

  return {
    open, addClip, getClip, updateClip, deleteClip,
    getAllClips, getClipsByDate, getClipsInRange, getCalendarSummary,
  };
})();
