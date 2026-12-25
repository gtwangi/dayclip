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

  async function getClipsInRange(start, end) {
    const all = await getAllClips();
    return all.filter((c) => c.date >= start && c.date <= end);
  }

  /* 날짜별 요약: { 'YYYY-MM-DD': { count, hasPhotos, thumb, id } } */
  async function getCalendarSummary() {
    const all = await getAllClips();
    const map = {};
    for (const c of all) {
      let e = map[c.date];
      if (!e) e = map[c.date] = { count: 0, hasPhotos: false, thumb: null, id: null };
      e.count += 1;
      if (c.photos && c.photos.length) e.hasPhotos = true;
      if (!e.thumb && c.thumb) { e.thumb = c.thumb; e.id = c.id; }
    }
    return map;
  }

  return {
    open, addClip, getClip, updateClip, deleteClip,
    getAllClips, getClipsByDate, getClipsInRange, getCalendarSummary,
  };
})();
