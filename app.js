/* 하루 3초 — app.js
 * 온디바이스 1~5초 영상 다이어리 PWA. 외부 네트워크 요청 없음. */
(() => {
  'use strict';

  /* =========================================================
   *  공통 유틸
   * ========================================================= */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const pad2 = (n) => String(n).padStart(2, '0');
  const localDateStr = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const parseDate = (s) => { const p = s.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
  const fmtDateKR = (s) => { const d = parseDate(s); return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEKDAYS[d.getDay()]})`; };
  const fmtCaption = (s) => s.replace(/-/g, '.');
  const fmtSec = (sec) => { const t = Math.max(0, Math.floor((sec || 0) + 1e-6)); return `${Math.floor(t / 60)}:${pad2(t % 60)}`; };
  const fmtSecShort = (sec) => { const v = Math.round((sec || 0) * 10) / 10; return `${Number.isInteger(v) ? v : v.toFixed(1)}초`; };
  const fmtBytes = (b) => {
    const n = +b || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1048576) return `${(n / 1024).toFixed(0)} KB`;
    if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`;
    return `${(n / 1073741824).toFixed(2)} GB`;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const makeId = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
  const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const APP_VERSION = 'v10';

  const store = {
    get(k, fb) { try { const v = localStorage.getItem(k); return v == null ? fb : v; } catch (_) { return fb; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
  };

  /* 작은 DOM 헬퍼 */
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'html') el.innerHTML = v;
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    const add = (c) => {
      if (c == null || c === false) return;
      if (Array.isArray(c)) { c.forEach(add); return; }
      el.append(c.nodeType ? c : document.createTextNode(String(c)));
    };
    children.forEach(add);
    return el;
  }

  const revokeList = (list) => {
    for (const u of list) { try { URL.revokeObjectURL(u); } catch (_) {} }
    list.length = 0;
  };

  const CAM_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h1.3l.9-1.5h4.6l.9 1.5h1.3A2.5 2.5 0 0 1 18 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 4 16.5z"/><circle cx="11" cy="12" r="3"/></svg>';

  const PHOTO_LABELS = { off: '끄기', start: '시작 1장', middle: '중간 1장', end: '끝 1장', both: '시작+끝 2장' };

  let toastTimer = 0;
  function toast(msg, ms = 2500) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }

  /* =========================================================
   *  상태
   * ========================================================= */
  const state = {
    tab: 'capture',
    facing: store.get('dayclip.facing', 'environment') === 'user' ? 'user' : 'environment',
    /* v6: 촬영은 항상 카메라 원본 비율 그대로(0px 크롭) — 비율 선택 없음 */
    camW: 0, camH: 0,
    duration: [1, 2, 3, 4, 5].includes(+store.get('dayclip.dur', 3)) ? +store.get('dayclip.dur', 3) : 3,
    photoOpt: PHOTO_LABELS[store.get('dayclip.photoOpt', 'middle')] ? store.get('dayclip.photoOpt', 'middle') : 'middle',

    stream: null, camBusy: false, camError: null,
    recording: false, recPending: false, finishing: false,
    recorder: null, recChunks: [], recPhotos: [], recPhotoTasks: [], recTimers: [], recTick: 0,
    recStart: 0, recStopTimer: 0, recDuration: 3, recAspect: '9:16', recAspectMode: 'native', recWidth: 0, recHeight: 0, recMime: '',
    recFacing: 'environment', recStream: null, recCanvas: null, recCtx: null, recRaf: 0,

    draft: null, draftUrl: null, saving: false,

    calMonth: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
    calSummary: {}, calUrls: [], selectedDate: null,
    sheetDate: null, sheetUrls: [],

    stitchRange: 'month', stitchAspect: '9:16', stitchCaption: true,
    stitchClips: [], stitchStripUrls: [], stitchUrls: [], stitchPlaying: false, stitchDone: false,
    stitchRaf: 0, stitchIndex: 0, stitchClipDur: 0, stitchClipStart: 0, stitchTotal: 0, stitchPrefix: [],
    /* v5: 이어붙이기 클립 선택 — 선택된 id 집합 / 같은 기간 새로고침 판정용 */
    stitchSelectedIds: new Set(), stitchKnownIds: new Set(), stitchRangeKey: '', stitchQueue: [],
    reelUrl: null,
  };

  /* =========================================================
   *  코덱 자동 감지
   * ========================================================= */
  const MIME_CANDIDATES = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1.42001E',
    'video/mp4;codecs=h264',
    'video/mp4',
  ];
  let cachedMime;
  function pickMime() {
    if (cachedMime !== undefined) return cachedMime;
    cachedMime = '';
    if (window.MediaRecorder) {
      for (const m of MIME_CANDIDATES) {
        try { if (MediaRecorder.isTypeSupported(m)) { cachedMime = m; break; } } catch (_) {}
      }
    }
    return cachedMime;
  }
  function mimeLabel(m) {
    if (!window.MediaRecorder) return '녹화 미지원';
    const mm = m || pickMime();
    if (/mp4/i.test(mm)) return 'MP4';
    if (/webm/i.test(mm)) return 'WEBM';
    return '기본 형식';
  }

  /* =========================================================
   *  촬영 — 카메라
   * ========================================================= */
  function stopCameraTracks() {
    if (state.stream) {
      try { state.stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
      state.stream = null;
    }
    const v = $('#camVideo');
    if (v) { try { v.srcObject = null; } catch (_) {} }
  }

  function showCamFallback(msg) {
    stopCameraTracks();
    state.camError = msg;
    $('#camFallbackMsg').textContent = msg;
    $('#camFallback').hidden = false;
  }

  /* 카메라 제약 (v4).
   * 실기기(갤럭시 Z 폴드7) 검증 결과:
   * - width:1920, height:1080 (+ aspectRatio 16:9) 를 요청하면, 세로로 들었을 때 Android Camera2 는
   *   센서의 16:9 원본을 세로로 돌려 1080×1920(9:16) 풀프레임으로 준다.
   * - 반대로 1080×1920 + aspectRatio 9:16 을 요청하면 Camera2 가 4:3 스트림으로 폴백해
   *   위아래 검은 여백이 생겼다.
   * 그래서 aspectRatio 는 절대 넣지 않고, 세로 해상도(1080×1920)도 요청하지 않는다.
   * 항상 '가로 1920×1080 원본 스트림'만 ideal 로 요청하고, 실제 들어온 videoWidth×videoHeight 에
   * 미리보기·녹화·자동 사진·저장 비율을 그대로 맞춘다.
   * resizeMode: 'none' — 브라우저가 프레임을 잘라 원하는 비율로 맞추는 crop-and-scale 방지. */
  function cameraVideoConstraints(facing) {
    return {
      facingMode: facing === 'user' ? 'user' : { ideal: 'environment' },
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      resizeMode: 'none',
    };
  }

  function gcd(a, b) {
    a = Math.abs(a); b = Math.abs(b);
    while (b) { const t = a % b; a = b; b = t; }
    return a || 1;
  }

  /* 실제 픽셀 크기에서 약분한 비율 라벨 (1080×1920 → '9:16', 1920×1080 → '16:9', 1440×1080 → '4:3') */
  function aspectLabel(w, h) {
    if (!w || !h) return '—';
    const g = gcd(w, h);
    return `${Math.round(w / g)}:${Math.round(h / g)}`;
  }

  /* 마지막으로 .stage 에 실제 적용한 값 — v5부터는 2px 이상 달라질 때만 스타일을 다시 쓴다 */
  const stageFit = { w: 0, h: 0, aspect: '' };
  let stageFitRaf = 0;

  /* 촬영 화면 미리보기 박스(.stage)를 실제 카메라 프레임 비율에 맞춰 정확히 계산한다.
   * 스테이지 영역 안에 남는 픽셀 없이 딱 맞게 맞추므로 검은 레터박스/필러박스 0, 크롭 0.
   * (버튼 영역을 침범하지 않도록 .stage-wrap 의 가용 크기 안에서만 맞춘다)
   * v5: 스트리밍 중 반복 호출(updateCaptureLabels·visualViewport 흔들림)로 스타일을 계속
   * 다시 쓰면 안드로이드 웹뷰 합성 레이어가 멈칫하며 미리보기가 얼 수 있어,
   * 계산된 정수 px가 지난 적용값과 2px 이상 다를 때만 width/height를 쓴다. */
  function fitStage(force = false) {
    const stage = $('#stage');
    if (!stage) return;
    const wrap = stage.parentElement;
    if (!wrap) return;
    const video = $('#camVideo');
    const vw = (video && video.videoWidth) || state.camW || 0;
    const vh = (video && video.videoHeight) || state.camH || 0;
    let rw, rh;
    /* v6: 촬영은 항상 카메라 원본 프레임 비율 그대로 (해상도가 들어오기 전에만 9:16 임시값) */
    if (vw && vh) { rw = vw; rh = vh; }
    else { rw = 9; rh = 16; }
    const availW = wrap.clientWidth;
    const availH = wrap.clientHeight;
    if (!availW || !availH) return;
    /* padding(위 4px·아래 10px 등)을 뺀 실제 가용 영역 안에서만 맞춘다 */
    const wcs = getComputedStyle(wrap);
    const padX = (parseFloat(wcs.paddingLeft) || 0) + (parseFloat(wcs.paddingRight) || 0);
    const padY = (parseFloat(wcs.paddingTop) || 0) + (parseFloat(wcs.paddingBottom) || 0);
    const contentW = Math.max(1, availW - padX);
    const contentH = Math.max(1, availH - padY);
    const s = Math.min(contentW / rw, contentH / rh);
    let w = Math.max(1, Math.floor(rw * s));
    let h = Math.max(1, Math.round(w * rh / rw));
    if (h > contentH) { h = Math.floor(contentH); w = Math.max(1, Math.floor(h * rw / rh)); }
    const aspect = `${rw} / ${rh}`;
    const sizeChanged = force || Math.abs(w - stageFit.w) >= 2 || Math.abs(h - stageFit.h) >= 2;
    const aspectChanged = force || aspect !== stageFit.aspect;
    if (sizeChanged) {
      stage.style.width = `${w}px`;
      stage.style.height = `${h}px`;
      stageFit.w = w; stageFit.h = h;
    }
    if (aspectChanged) {
      stage.style.aspectRatio = aspect;
      stageFit.aspect = aspect;
    }
  }

  /* resize·visualViewport 이벤트가 연달아 와도 프레임당 한 번만 맞춘다.
   * force=true 는 회전(orientationchange)처럼 레이아웃이 통째로 바뀔 때만 쓴다
   * (resize 리스너가 Event 를 그대로 넘기지 않도록 화살표 함수로 감싼다). */
  function scheduleFitStage(force = false) {
    if (stageFitRaf) return;
    stageFitRaf = requestAnimationFrame(() => { stageFitRaf = 0; fitStage(force); });
  }

  /* 카메라 메타데이터(loadedmetadata)나 회전(resize)으로 실제 해상도가 정해질 때마다
   * 해상도 배지·스테이지 크기·저장 비율을 즉시 실제 프레임에 맞춘다.
   * v5: 해상도가 실제로 바뀐 게 아니면 스트리밍 중에는 아무것도 다시 쓰지 않는다. */
  function onCamMeta() {
    const v = $('#camVideo');
    const vw = (v && v.videoWidth) || 0;
    const vh = (v && v.videoHeight) || 0;
    if (!vw || !vh || (vw === state.camW && vh === state.camH)) return;
    state.camW = vw; state.camH = vh;
    console.info('dayclip camera frame', vw, vh, aspectLabel(vw, vh));
    fitStage();
    updateCaptureLabels();
  }

  function camResText() {
    const v = $('#camVideo');
    const vw = (v && v.videoWidth) || state.camW || 0;
    const vh = (v && v.videoHeight) || state.camH || 0;
    if (vw && vh) return `${vw}×${vh} · ${aspectLabel(vw, vh)}`;
    return '카메라 연결 중';
  }

  async function startCamera() {
    if (state.camBusy || state.recording || state.recPending) return;
    if (state.tab !== 'capture') return;
    state.camBusy = true;
    stopCameraTracks();
    const video = $('#camVideo');
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showCamFallback('이 브라우저에서는 카메라를 직접 열 수 없어요. 아래 ‘앨범’ 버튼으로 갤러리의 영상을 추가해 보세요.');
        return;
      }
      const videoConstraints = cameraVideoConstraints(state.facing);
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: { echoCancellation: true, noiseSuppression: true } });
      } catch (e1) {
        if (e1 && (e1.name === 'NotFoundError' || e1.name === 'DevicesNotFoundError' || e1.name === 'OverconstrainedError')) {
          // resizeMode 등 일부 제약을 거부하는 기기: 핵심 제약만으로 한 번 더 시도
          const basic = { facingMode: videoConstraints.facingMode, width: videoConstraints.width, height: videoConstraints.height };
          try {
            stream = await navigator.mediaDevices.getUserMedia({ video: basic, audio: { echoCancellation: true, noiseSuppression: true } });
          } catch (e2) {
            try { stream = await navigator.mediaDevices.getUserMedia({ video: basic, audio: false }); }
            catch (e3) { throw e3 || e2 || e1; }
          }
        } else {
          // 마이크가 없거나 막힌 경우: 영상만으로 재시도
          stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
        }
      }
      if (state.tab !== 'capture') {
        try { stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
        return;
      }
      state.stream = stream;
      state.camError = null;
      $('#camFallback').hidden = true;
      video.classList.toggle('mirror', state.facing === 'user');
      video.srcObject = stream;
      try { await video.play(); } catch (_) {}
      resetCamWatch(true);
      const vt = stream.getVideoTracks()[0];
      if (vt) {
        /* 트랙이 끝나도 state.stream 은 비우지 않는다 — watchdog 이 readyState==='ended' 를 보고
         * 카메라를 다시 연다. (여기서 null 로 비우면 watchdog 이 꺼져 스스로 복구하지 못함) */
        vt.addEventListener('ended', () => { if (state.stream === stream) console.info('dayclip watchdog track ended'); });
        try {
          const st = vt.getSettings ? vt.getSettings() : null;
          if (st) console.info('dayclip camera settings', st.width, st.height, st.aspectRatio, st.resizeMode || '-');
        } catch (_) {}
      }
      /* 실제 프레임 크기가 들어온 즉시 미리보기·배지·저장 비율을 맞춘다 */
      onCamMeta();
      requestAnimationFrame(onCamMeta);
      setTimeout(onCamMeta, 250);
    } catch (err) {
      console.warn('camera error', err);
      state.stream = null;
      const name = err && err.name;
      let msg = '카메라를 열지 못했어요. 권한이 꺼져 있거나 다른 앱이 쓰고 있을 수 있어요. 아래 ‘앨범’ 버튼으로 갤러리의 영상을 추가할 수도 있어요.';
      if (name === 'NotAllowedError' || name === 'SecurityError') msg = '카메라 권한이 꺼져 있어요. 주소창의 사이트 설정에서 카메라를 허용한 뒤 ‘카메라 다시 시도’를 눌러 주세요. 또는 ‘앨범’ 버튼으로 갤러리의 영상을 추가할 수 있어요.';
      else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') msg = '사용할 수 있는 카메라를 찾지 못했어요. ‘앨범’ 버튼으로 갤러리의 영상을 추가해 보세요.';
      else if (name === 'NotReadableError') msg = '카메라를 다른 앱이 쓰고 있어요. 잠시 후 ‘카메라 다시 시도’를 눌러 주세요.';
      showCamFallback(msg);
    } finally {
      state.camBusy = false;
    }
  }

  function stopCamera() {
    stopCameraTracks();
    camWatch.lastTime = -1;
    camWatch.lastAdvanceAt = 0;
  }

  /* =========================================================
   *  촬영 — 라이브 미리보기 watchdog (v5)
   *  갤럭시 Z 폴드7(안드로이드 커스텀탭)에서 세로 '원본' 박스일 때
   *  몇 초 뒤 미리보기 프레임이 멈추는 문제 대비:
   *  - 1.5초마다 currentTime·requestVideoFrameCallback 으로 프레임 진행 확인
   *  - 2.5초 이상 멈추거나 트랙이 ended/muted 면 srcObject 재연결 + play()
   *  - 재연결 후에도 또 멈추면 startCamera() 로 깨끗하게 재시작
   *  - 쿨다운·백오프로 과도한 재시도 루프 방지
   * ========================================================= */
  const camWatch = {
    lastTime: -1,
    lastAdvanceAt: 0,
    lastFrameAt: 0,
    frameCb: false,
    recoverStep: 0,
    lastRecoverAt: 0,
    hardCount: 0,
    timer: 0,
  };

  function camWatchCooldown() {
    /* 재시도 간격: 2초 → 4초 → 8초 … 최대 30초(연속 하드 복구가 쌓여도 폭주하지 않게) */
    return Math.min(30000, 2000 * Math.pow(2, Math.max(0, camWatch.hardCount - 1)));
  }

  function resetCamWatch(keepBackoff = true) {
    camWatch.lastTime = -1;
    camWatch.lastAdvanceAt = performance.now();
    if (camWatch.frameCb) camWatch.lastFrameAt = camWatch.lastAdvanceAt;
    camWatch.recoverStep = 0;
    if (!keepBackoff) { camWatch.lastRecoverAt = 0; camWatch.hardCount = 0; }
  }

  /* 실제로 새 프레임이 화면에 올라올 때마다 시각 갱신 — currentTime 은 흐르는데
   * 합성 프레임만 얼어붙는 경우까지 잡는다(지원 브라우저에서만). */
  function watchVideoFrameCallbacks() {
    const v = $('#camVideo');
    if (!v || typeof v.requestVideoFrameCallback !== 'function') return;
    const onFrame = () => {
      camWatch.frameCb = true;
      camWatch.lastFrameAt = performance.now();
      watchVideoFrameCallbacks();
    };
    try { v.requestVideoFrameCallback(onFrame); } catch (_) {}
  }

  function softReattachCamera() {
    const v = $('#camVideo');
    if (!v || !state.stream) return;
    try { v.srcObject = state.stream; } catch (_) {}
    try { const p = v.play(); if (p && p.catch) p.catch(() => {}); } catch (_) {}
  }

  function camWatchdogTick() {
    const v = $('#camVideo');
    if (!v) return;
    /* 촬영 중·미리보기 중·다른 탭·화면 꺼짐·카메라 닫힘 상태에서는 개입하지 않는다 */
    const streaming = state.tab === 'capture' && !document.hidden && !state.recording && !state.recPending
      && !state.draft && !state.camBusy && !!state.stream;
    if (!streaming) { camWatch.lastTime = -1; camWatch.lastAdvanceAt = 0; return; }
    const track = state.stream.getVideoTracks ? state.stream.getVideoTracks()[0] : null;
    const now = performance.now();
    if (!camWatch.lastAdvanceAt) {
      camWatch.lastAdvanceAt = now;
      if (camWatch.frameCb) camWatch.lastFrameAt = now;
      camWatch.lastTime = v.currentTime || 0;
      return;
    }
    const ct = v.currentTime || 0;
    if (ct > camWatch.lastTime + 1e-4) camWatch.lastAdvanceAt = now;
    camWatch.lastTime = ct;

    if (v.paused) { try { const p = v.play(); if (p && p.catch) p.catch(() => {}); } catch (_) {} }

    const ended = !track || track.readyState === 'ended';
    const muted = !!(track && track.muted);
    const lastSeen = Math.max(camWatch.lastAdvanceAt, camWatch.frameCb ? camWatch.lastFrameAt : 0);
    const stalled = now - lastSeen >= 2500;
    if (!ended && !muted && !stalled) {
      camWatch.recoverStep = 0;
      if (now - camWatch.lastRecoverAt > 20000) camWatch.hardCount = 0;
      return;
    }
    if (now - camWatch.lastRecoverAt < camWatchCooldown()) return;
    camWatch.lastRecoverAt = now;
    const reason = ended ? 'track-ended' : muted ? 'track-muted' : 'stalled';
    if (ended || camWatch.recoverStep >= 1) {
      /* 한 번 재연결해도 또 멈추면(또는 트랙이 끝났으면) 카메라를 깨끗하게 다시 연다 */
      camWatch.recoverStep = 0;
      camWatch.hardCount += 1;
      console.info('dayclip watchdog recover', reason);
      startCamera();
      return;
    }
    camWatch.recoverStep = 1;
    console.info('dayclip watchdog reattach', reason);
    try { if (track) track.enabled = true; } catch (_) {}
    softReattachCamera();
    camWatch.lastAdvanceAt = now;
    if (camWatch.frameCb) camWatch.lastFrameAt = now;
  }

  function startCamWatchdog() {
    if (camWatch.timer) return;
    camWatch.timer = setInterval(camWatchdogTick, 1500);
  }

  /* =========================================================
   *  촬영 — 컨트롤 상태
   * ========================================================= */
  function updateCaptureLabels() {
    $('#mimeBadge').textContent = mimeLabel();
    /* 해상도 + 현재 비율 + 버전(v6)을 한눈에 — 실기기에서 어느 버전이 도는지 바로 확인용 */
    $('#stageHint').textContent = `${state.duration}초 · ${camResText()} · ${APP_VERSION}`;
    $('#hintDur').textContent = `${state.duration}초`;
    $('#hintPhoto').textContent = state.photoOpt === 'off' ? '사진 없음' : PHOTO_LABELS[state.photoOpt];
    $$('#durSeg button').forEach((b) => b.setAttribute('aria-checked', String(+b.dataset.dur === state.duration)));
    $('#photoOpt').value = state.photoOpt;
    fitStage();
  }

  function setBusyUI(busy) {
    $('#captureControls').classList.toggle('busy', busy);
    $$('#captureControls button, #captureControls select').forEach((el) => { if (el.id !== 'shutterBtn') el.disabled = busy; });
    const flip = $('#flipBtn');
    if (flip) flip.disabled = busy;
  }

  function updateRecUI() {
    const on = state.recording;
    const btn = $('#shutterBtn');
    btn.classList.toggle('recording', on);
    btn.setAttribute('aria-label', on ? '촬영 중' : '촬영 시작');
    $('#recBadge').hidden = !on;
    $('#shutterCore').textContent = on ? String(state.recDuration) : 'REC';
    $('#ringFg').style.strokeDashoffset = on ? '0' : '289.03';
    $('#stageHint').hidden = on;
  }

  /* =========================================================
   *  촬영 — 프레임 → 사진/썸네일
   * ========================================================= */
  const BAR_BG = '#0f0c09';

  /* 소스(라이브 <video> 또는 캔버스)를 W×H 안에 contain 으로 담는다 — 프레임을 절대 자르지 않음(0px crop).
   * 남는 영역은 어두운 여백(레터박스/필러박스). 전면 카메라이면 좌우 반전. */
  function drawContainFrame(ctx, source, W, H, mirror = false) {
    const vw = source.videoWidth || source.width || 0;
    const vh = source.videoHeight || source.height || 0;
    if (!W || !H) return false;
    ctx.save();
    ctx.fillStyle = BAR_BG;
    ctx.fillRect(0, 0, W, H);
    if (!vw || !vh) { ctx.restore(); return false; }
    const scale = Math.min(W / vw, H / vh);
    const dw = vw * scale, dh = vh * scale;
    const dx = (W - dw) / 2, dy = (H - dh) / 2;
    if (mirror) { ctx.translate(W, 0); ctx.scale(-1, 1); }
    try { ctx.drawImage(source, dx, dy, dw, dh); }
    catch (_) { ctx.restore(); return false; }
    ctx.restore();
    return true;
  }

  /* 자동 사진·썸네일: 캔버스에 실제 카메라 프레임(videoWidth×videoHeight) 전체를 담는다(0px crop, 여백 0).
   * v6: 촬영 탭 비율 선택이 없어져 항상 원본 비율 그대로다. */
  function frameCanvas(source, maxLong = 1920, mirror = false) {
    const vw = source.videoWidth || source.width || 0;
    const vh = source.videoHeight || source.height || 0;
    if (!vw || !vh) return null;
    const long = Math.max(1, Math.round(Math.min(maxLong, Math.max(vw, vh))));
    const scale = long / Math.max(vw, vh);
    const outW = Math.max(1, Math.round(vw * scale));
    const outH = Math.max(1, Math.round(vh * scale));
    const canvas = document.createElement('canvas');
    canvas.width = outW; canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    if (!drawContainFrame(ctx, source, outW, outH, mirror)) return null;
    return { canvas, width: outW, height: outH };
  }

  function canvasToBlob(canvas, type = 'image/jpeg', quality = 0.85) {
    return new Promise((resolve) => {
      try { canvas.toBlob((b) => resolve(b || null), type, quality); } catch (_) { resolve(null); }
    });
  }

  /* =========================================================
   *  촬영 — 녹화
   * ========================================================= */
  function onShutter() {
    if (state.recording || state.recPending || state.draft) return;
    if (!window.MediaRecorder) {
      toast('이 브라우저는 영상 녹화를 지원하지 않아요. 앨범에서 영상을 추가해 주세요.');
      $('#fileInput').click();
      return;
    }
    if (!state.stream || !state.stream.active) {
      if (state.camError) { $('#fileInput').click(); return; }
      startCamera().then(() => {
        if (state.stream && state.tab === 'capture' && !state.recording && !state.recPending) startRecording();
      });
      return;
    }
    startRecording();
  }

  function startRecording() {
    if (state.recPending || state.recording || state.draft) return;
    const stream = state.stream;
    if (!stream || !stream.active) return;
    try {
      const mime = pickMime();
      const facing = state.facing;
      const video = $('#camVideo');
      const mirror = facing === 'user';
      const vw = video.videoWidth || 0, vh = video.videoHeight || 0;
      if (!vw || !vh) { toast('카메라 화면이 아직 준비 중이에요. 잠시 후 다시 눌러 주세요.'); return; }

      /* v6 녹화 스트림: 항상 카메라 원본 프레임(videoWidth×videoHeight) 그대로 저장(크롭 0·여백 0).
       *   · 후면: 네이티브 MediaStream 을 그대로 녹화 — 재인코딩 0, 원화질.
       *   · 전면: 실제 videoWidth×videoHeight 크기 캔버스에 좌우반전만 — 크롭 0, 여백 0.
       */
      const aspect = aspectLabel(vw, vh);
      const size = { w: vw, h: vh };

      let recStream = stream;
      let canvas = null;
      const needCanvas = mirror;
      if (needCanvas) {
        try {
          if (typeof document.createElement('canvas').captureStream !== 'function') throw new Error('canvas.captureStream unavailable');
          canvas = document.createElement('canvas');
          canvas.width = size.w; canvas.height = size.h;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('canvas 2d unavailable');
          drawContainFrame(ctx, video, size.w, size.h, mirror);
          const cs = canvas.captureStream(30);
          for (const t of stream.getAudioTracks()) { try { cs.addTrack(t); } catch (_) {} }
          if (!cs.getVideoTracks().length) throw new Error('no canvas video track');
          recStream = cs;
          state.recCanvas = canvas;
          state.recCtx = ctx;
          state.recStream = cs;
          const draw = () => {
            if (state.recCanvas !== canvas) return;
            if (video.readyState >= 2) drawContainFrame(ctx, video, size.w, size.h, mirror);
            state.recRaf = requestAnimationFrame(draw);
          };
          state.recRaf = requestAnimationFrame(draw);
        } catch (err) {
          console.warn('canvas recording unavailable, recording raw camera stream', err);
          if (state.recRaf) cancelAnimationFrame(state.recRaf);
          state.recRaf = 0;
          if (state.recStream && state.recStream !== stream) {
            try { state.recStream.getVideoTracks().forEach((t) => t.stop()); } catch (_) {}
          }
          state.recCanvas = null; state.recCtx = null; state.recStream = null;
          canvas = null;
          recStream = stream;
        }
      }

      const options = { videoBitsPerSecond: 6000000 };
      if (mime) options.mimeType = mime;
      if (recStream.getAudioTracks().length) options.audioBitsPerSecond = 128000;
      let rec;
      try { rec = new MediaRecorder(recStream, options); }
      catch (_) { rec = new MediaRecorder(recStream); }

      state.recorder = rec;
      state.recChunks = [];
      state.recPhotos = [];
      state.recPhotoTasks = [];
      state.recTimers = [];
      state.recMime = rec.mimeType || mime || 'video/webm';
      state.recDuration = state.duration;
      state.recAspect = aspect;
      state.recAspectMode = 'native';
      state.recWidth = recStream === stream ? vw : size.w;
      state.recHeight = recStream === stream ? vh : size.h;
      state.recFacing = facing;
      state.recording = true;
      state.recPending = true;

      rec.ondataavailable = (e) => { if (e.data && e.data.size) state.recChunks.push(e.data); };
      rec.onerror = (e) => { console.warn('MediaRecorder error', e); stopRecording(); };
      rec.onstop = finishRecording;

      rec.start(200);
      state.recStart = performance.now();
      scheduleAutoPhotos();
      setBusyUI(true);
      updateRecUI();
      tickRec();
      state.recStopTimer = setTimeout(stopRecording, state.duration * 1000);
    } catch (err) {
      console.warn('record start failed', err);
      if (state.recRaf) { try { cancelAnimationFrame(state.recRaf); } catch (_) {} }
      state.recRaf = 0;
      if (state.recStream && state.recStream !== stream) {
        try { state.recStream.getVideoTracks().forEach((t) => t.stop()); } catch (_) {}
      }
      state.recStream = null; state.recCanvas = null; state.recCtx = null;
      state.recording = false; state.recPending = false; state.recorder = null;
      setBusyUI(false);
      updateRecUI();
      toast('녹화를 시작하지 못했어요. 다시 시도해 주세요.');
    }
  }

  function tickRec() {
    cancelAnimationFrame(state.recTick);
    const step = () => {
      if (!state.recording) return;
      const elapsed = performance.now() - state.recStart;
      const total = state.recDuration * 1000;
      const p = Math.max(0, Math.min(1, elapsed / total));
      $('#ringFg').style.strokeDashoffset = String(289.03 * p);
      const remain = Math.max(0, state.recDuration - elapsed / 1000);
      $('#shutterCore').textContent = String(Math.max(0, Math.ceil(remain - 0.001)));
      $('#recTime').textContent = `${(elapsed / 1000).toFixed(1)}초`;
      state.recTick = requestAnimationFrame(step);
    };
    state.recTick = requestAnimationFrame(step);
  }

  function scheduleAutoPhotos() {
    const opt = state.photoOpt;
    const total = state.recDuration * 1000;
    const plan = [];
    if (opt === 'start') plan.push({ at: 100, label: 'start', text: '시작' });
    else if (opt === 'middle') plan.push({ at: total * 0.5, label: 'middle', text: '중간' });
    else if (opt === 'end') plan.push({ at: Math.max(120, total - 170), label: 'end', text: '끝' });
    else if (opt === 'both') {
      plan.push({ at: 100, label: 'start', text: '시작' });
      plan.push({ at: Math.max(120, total - 170), label: 'end', text: '끝' });
    }
    for (const item of plan) {
      const delay = Math.max(0, item.at - (performance.now() - state.recStart));
      state.recTimers.push(setTimeout(() => captureFrame(item.label, item.text), delay));
    }
  }

  function captureFrame(label, text) {
    if (!state.recording) return;
    const video = $('#camVideo');
    const at = Math.round(performance.now() - state.recStart);
    /* 자동 사진은 실제 프레임 비율 그대로(원본 모드) — 크롭 0, 여백 0 */
    const res = frameCanvas(video, 1920, state.recFacing === 'user');
    if (!res) return;
    const task = canvasToBlob(res.canvas, 'image/jpeg', 0.92).then((blob) => {
      if (blob) state.recPhotos.push({ blob, label, text, at, width: res.width, height: res.height });
    }).catch(() => {});
    state.recPhotoTasks.push(task);
  }

  function stopRecording() {
    if (!state.recording) return;
    clearTimeout(state.recStopTimer);
    state.recTimers.forEach((t) => clearTimeout(t));
    state.recTimers = [];
    cancelAnimationFrame(state.recTick);
    if (state.recRaf) { try { cancelAnimationFrame(state.recRaf); } catch (_) {} }
    state.recRaf = 0;
    state.recording = false;
    updateRecUI();
    const rec = state.recorder;
    try {
      if (rec && rec.state !== 'inactive') rec.stop();
      else finishRecording();
    } catch (_) { finishRecording(); }
  }

  function cleanupRecording() {
    if (state.recRaf) { try { cancelAnimationFrame(state.recRaf); } catch (_) {} }
    state.recRaf = 0;
    if (state.recStream && state.recStream !== state.stream) {
      try { state.recStream.getVideoTracks().forEach((t) => t.stop()); } catch (_) {}
    }
    state.recStream = null;
    state.recCanvas = null;
    state.recCtx = null;
    state.recorder = null;
    state.recChunks = [];
    state.recPhotos = [];
    state.recPhotoTasks = [];
    state.recording = false;
    state.recTimers.forEach((t) => clearTimeout(t));
    state.recTimers = [];
    cancelAnimationFrame(state.recTick);
    updateRecUI();
  }

  async function finishRecording() {
    if (state.finishing) return;
    state.finishing = true;
    try {
      await Promise.allSettled(state.recPhotoTasks);
      const type = (state.recMime || 'video/webm').split(';')[0];
      const blob = new Blob(state.recChunks, { type });
      if (!blob.size) throw new Error('empty recording');
      const photos = state.recPhotos.slice().sort((a, b) => a.at - b.at);
      let thumb = null;
      const res = frameCanvas($('#camVideo'), 360, state.recFacing === 'user');
      if (res) thumb = await canvasToBlob(res.canvas, 'image/jpeg', 0.72);
      const draft = {
        id: makeId(),
        date: localDateStr(),
        createdAt: new Date().toISOString(),
        memo: '',
        blob,
        mime: state.recMime,
        duration: state.recDuration,
        aspect: state.recAspect,
        width: state.recWidth,
        height: state.recHeight,
        photos,
        thumb,
        source: 'camera',
      };
      cleanupRecording();
      setBusyUI(false);
      state.recPending = false;
      openPreview(draft);
      state.recPending = false;
    } catch (err) {
      console.warn('finish recording failed', err);
      cleanupRecording();
      setBusyUI(false);
      toast('영상을 만들지 못했어요. 다시 찍어 주세요.');
    } finally {
      state.finishing = false;
      state.recPending = false;
    }
  }

  /* =========================================================
   *  미리보기 / 저장 시트
   * ========================================================= */
  function openPreview(draft) {
    state.draft = draft;
    if (state.draftUrl) { try { URL.revokeObjectURL(state.draftUrl); } catch (_) {} }
    state.draftUrl = URL.createObjectURL(draft.blob);
    const v = $('#previewVideo');
    v.src = state.draftUrl;
    try { v.load(); } catch (_) {}
    $('#previewMemo').value = draft.memo || '';
    $('#previewDate').value = draft.date || localDateStr();
    const photoTxt = draft.photos && draft.photos.length ? `자동 사진 ${draft.photos.length}장` : '자동 사진 없음';
    const sizeTxt = draft.width && draft.height ? ` · ${draft.width}×${draft.height}` : '';
    $('#previewInfo').textContent = `${(+draft.duration || 0).toFixed(1)}초 · ${draft.aspect}${sizeTxt} · ${mimeLabel(draft.mime)} · ${photoTxt}`;
    const save = $('#previewSave');
    save.disabled = false;
    save.textContent = '저장';
    $('#previewSheet').hidden = false;
  }

  function closePreview(discard = true) {
    $('#previewSheet').hidden = true;
    const v = $('#previewVideo');
    try { v.pause(); } catch (_) {}
    v.removeAttribute('src');
    try { v.load(); } catch (_) {}
    if (state.draftUrl) { try { URL.revokeObjectURL(state.draftUrl); } catch (_) {} state.draftUrl = null; }
    if (discard) state.draft = null;
  }

  async function saveDraft() {
    const draft = state.draft;
    if (!draft || state.saving) return;
    state.saving = true;
    const btn = $('#previewSave');
    btn.disabled = true;
    btn.textContent = '저장 중…';
    try {
      const dateVal = $('#previewDate').value;
      draft.date = /^\d{4}-\d{2}-\d{2}$/.test(dateVal) ? dateVal : localDateStr();
      draft.memo = ($('#previewMemo').value || '').trim().slice(0, 80);
      await DayClipDB.addClip(draft);
      state.draft = null;
      closePreview(true);
      toast('저장했어요 · 보관함에서 볼 수 있어요');
      if (state.tab === 'calendar') renderCalendar();
    } catch (err) {
      console.warn('save failed', err);
      toast('저장하지 못했어요: ' + (err && err.message ? err.message : '저장소 오류'));
      btn.disabled = false;
      btn.textContent = '저장';
    } finally {
      state.saving = false;
    }
  }

  /* =========================================================
   *  갤러리에서 영상 가져오기
   * ========================================================= */
  function probeDuration(video) {
    return new Promise((resolve) => {
      if (isFinite(video.duration) && video.duration > 0) { resolve(video.duration); return; }
      let done = false;
      const finish = (v) => { if (done) return; done = true; video.removeEventListener('timeupdate', onTime); resolve(v); };
      const onTime = () => {
        if (isFinite(video.duration) && video.duration > 0) finish(video.duration);
        else finish(null);
        try { video.currentTime = 0; } catch (_) {}
      };
      video.addEventListener('timeupdate', onTime);
      setTimeout(() => finish(isFinite(video.duration) && video.duration > 0 ? video.duration : null), 1500);
      try { video.currentTime = 1e101; } catch (_) { finish(null); }
    });
  }

  async function onFilePicked(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!(file.type || '').startsWith('video/') && !/\.(mp4|webm|mov|m4v|3gp|mkv)$/i.test(file.name || '')) {
      toast('영상 파일을 골라 주세요');
      return;
    }
    toast('영상을 불러오는 중…');
    const url = URL.createObjectURL(file);
    const probe = document.createElement('video');
    probe.preload = 'auto';
    probe.muted = true;
    probe.playsInline = true;
    probe.setAttribute('playsinline', '');
    const ok = await new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (done) return; done = true; resolve(v); };
      probe.addEventListener('loadeddata', () => finish(true), { once: true });
      probe.addEventListener('error', () => finish(false), { once: true });
      setTimeout(() => finish(probe.videoWidth > 0), 3000);
      probe.src = url;
      try { probe.load(); } catch (_) {}
    });
    if (!ok) {
      URL.revokeObjectURL(url);
      toast('이 영상은 브라우저에서 재생할 수 없어요 (HEVC 등 코덱 문제일 수 있어요)');
      return;
    }
    let dur = await probeDuration(probe);
    if (!dur || !isFinite(dur)) dur = 3;
    const aspect = aspectLabel(probe.videoWidth, probe.videoHeight);
    let thumb = null;
    const res = frameCanvas(probe, 360);
    if (res) thumb = await canvasToBlob(res.canvas, 'image/jpeg', 0.72);
    URL.revokeObjectURL(url);
    const mime = file.type || (/\.mp4$/i.test(file.name || '') ? 'video/mp4' : 'video/webm');
    const draft = {
      id: makeId(),
      date: localDateStr(),
      createdAt: new Date().toISOString(),
      memo: '',
      blob: file,
      mime,
      duration: Math.min(dur, 600),
      aspect,
      width: probe.videoWidth || 0,
      height: probe.videoHeight || 0,
      photos: [],
      thumb,
      source: 'import',
    };
    openPreview(draft);
    $('#previewInfo').textContent = `${Math.min(dur, 600).toFixed(1)}초 · ${aspect} · ${probe.videoWidth}×${probe.videoHeight} · ${mimeLabel(mime)} · 갤러리에서 추가`;
  }

  /* =========================================================
   *  달력(보관함)
   * ========================================================= */
  async function renderCalendar() {
    const grid = $('#calGrid');
    const y = state.calMonth.getFullYear();
    const m = state.calMonth.getMonth();
    $('#calTitle').textContent = `${y}년 ${m + 1}월`;
    revokeList(state.calUrls);
    let summary = null;
    try { summary = await DayClipDB.getCalendarSummary(); }
    catch (err) { console.warn('calendar load failed', err); }
    const cal = summary || {};
    state.calSummary = cal;

    const firstDow = new Date(y, m, 1).getDay();
    const days = new Date(y, m + 1, 0).getDate();
    const todayStr = localDateStr();
    const frag = document.createDocumentFragment();
    for (let i = 0; i < firstDow; i++) frag.append(h('div', { class: 'cal-cell blank', 'aria-hidden': 'true' }));

    for (let d = 1; d <= days; d++) {
      const dateStr = `${y}-${pad2(m + 1)}-${pad2(d)}`;
      const dow = (firstDow + d - 1) % 7;
      const item = cal[dateStr];
      const cls = ['cal-cell'];
      if (dow === 0) cls.push('sun'); else if (dow === 6) cls.push('sat');
      if (item) cls.push('has');
      if (dateStr === todayStr) cls.push('today');
      if (dateStr === state.selectedDate) cls.push('selected');
      const cell = h('button', {
        type: 'button', class: cls.join(' '), 'data-date': dateStr,
        'aria-label': `${m + 1}월 ${d}일${item ? `, 영상 ${item.count}개` : ''}`,
      });
      cell.append(h('span', { class: 'd', text: String(d) }));
      if (item && item.thumb) {
        const u = URL.createObjectURL(item.thumb);
        state.calUrls.push(u);
        cell.append(h('img', { class: 'cal-thumb', src: u, alt: '' }));
      }
      if (item) {
        const badges = h('span', { class: 'cal-badges' });
        if (item.count > 1) badges.append(h('span', { class: 'cal-badge', text: String(item.count) }));
        if (item.hasPhotos) badges.append(h('span', { class: 'cal-badge cam', html: CAM_SVG }));
        cell.append(badges);
      }
      frag.append(cell);
    }
    grid.replaceChildren(frag);
    /* v7: 방금 받은 요약을 그대로 넘겨 getAllClips() 로 영상 blob 을 다시 읽지 않는다 */
    updateStorageInfo(summary);
  }

  async function updateStorageInfo(summary) {
    const el = $('#storageUse');
    const note = $('#storageNote');
    let txt = '—';
    let noteTxt = '영상은 서버로 전송되지 않고 이 브라우저(IndexedDB)에만 저장돼요.';
    try {
      const s = summary || await DayClipDB.getCalendarSummary();
      let n = 0, photoN = 0, bytes = 0;
      for (const d of Object.keys(s)) {
        const e = s[d] || {};
        n += e.count || 0;
        photoN += e.photoCount || 0;
        bytes += e.byteSize || 0;
      }
      txt = n ? `영상 ${n} · 사진 ${photoN} · 약 ${fmtBytes(bytes)}` : '아직 저장된 영상이 없어요';
      if (navigator.storage && navigator.storage.estimate) {
        try {
          const est = await navigator.storage.estimate();
          if (est && est.usage != null) noteTxt += ` 브라우저 전체 사용량 약 ${fmtBytes(est.usage)}${est.quota ? ` / 여유 ${fmtBytes(est.quota - est.usage)}` : ''}.`;
        } catch (_) {}
      }
    } catch (err) { console.warn(err); txt = '저장공간을 확인하지 못했어요'; }
    el.textContent = txt;
    note.textContent = noteTxt;
  }

  /* =========================================================
   *  하루 상세 시트
   * ========================================================= */
  function openDaySheet(dateStr) {
    state.sheetDate = dateStr;
    state.selectedDate = dateStr;
    $$('#calGrid .cal-cell').forEach((c) => c.classList.toggle('selected', c.dataset.date === dateStr));
    $('#daySheet').hidden = false;
    renderDaySheet();
  }

  function closeDaySheet() {
    $('#daySheet').hidden = true;
    state.sheetDate = null;
    revokeList(state.sheetUrls);
    $('#dayBody').replaceChildren();
    $$('#calGrid .cal-cell.selected').forEach((c) => c.classList.remove('selected'));
    state.selectedDate = null;
  }

  async function renderDaySheet() {
    const dateStr = state.sheetDate;
    if (!dateStr) return;
    const body = $('#dayBody');
    revokeList(state.sheetUrls);
    $('#dayTitle').textContent = fmtDateKR(dateStr);
    let clips = [];
    try { clips = await DayClipDB.getClipsByDate(dateStr); }
    catch (err) { console.warn(err); }
    if (state.sheetDate !== dateStr) return;
    const photoCount = clips.reduce((s, c) => s + ((c.photos && c.photos.length) || 0), 0);
    const totalSec = clips.reduce((s, c) => s + (+c.duration || 0), 0);
    $('#daySub').textContent = clips.length
      ? `영상 ${clips.length}개 · ${fmtSecShort(totalSec)}${photoCount ? ` · 자동 사진 ${photoCount}장` : ''}`
      : '';
    if (!clips.length) {
      body.replaceChildren(h('div', { class: 'day-empty', text: '이 날은 아직 저장된 영상이 없어요. 촬영 탭에서 오늘의 3초를 남겨 보세요.' }));
      return;
    }
    const frag = document.createDocumentFragment();
    clips.forEach((clip) => frag.append(buildClipCard(clip)));
    body.replaceChildren(frag);
  }

  function buildClipCard(clip) {
    const url = URL.createObjectURL(clip.blob);
    state.sheetUrls.push(url);
    const ext = /mp4/i.test(clip.mime || '') ? 'mp4' : 'webm';
    const created = clip.createdAt ? new Date(clip.createdAt) : null;
    const timeTxt = created && !isNaN(created) ? `${pad2(created.getHours())}:${pad2(created.getMinutes())}` : '';
    const card = h('article', { class: 'clip-card' });

    const wrap = h('div', { class: 'clip-video-wrap' });
    wrap.append(h('video', { src: url, controls: true, playsinline: true, preload: 'metadata' }));
    wrap.append(h('span', { class: 'chip dark clip-dur', text: `${(+clip.duration || 0).toFixed(1)}초` }));
    card.append(wrap);

    const metaBits = [];
    if (timeTxt) metaBits.push(`저장 ${timeTxt}`);
    metaBits.push(clip.aspect || '9:16');
    metaBits.push(/mp4/i.test(clip.mime || '') ? 'MP4' : /webm/i.test(clip.mime || '') ? 'WEBM' : '영상');
    if (clip.source === 'import') metaBits.push('갤러리 추가');
    card.append(h('div', { class: 'clip-meta', text: metaBits.join(' · ') }));

    const memo = h('textarea', { class: 'memo-input', placeholder: '한 줄 메모 (선택)', maxlength: '120', rows: '1', 'aria-label': '한 줄 메모' });
    memo.value = clip.memo || '';
    const memoBtn = h('button', { class: 'btn small', type: 'button', text: '메모 저장' });
    memoBtn.addEventListener('click', async () => {
      memoBtn.disabled = true;
      try {
        const text = memo.value.trim().slice(0, 120);
        await DayClipDB.updateClip(clip.id, { memo: text });
        clip.memo = text;
        toast('메모를 저장했어요');
      } catch (err) { console.warn(err); toast('메모를 저장하지 못했어요'); }
      memoBtn.disabled = false;
    });
    card.append(h('div', { class: 'memo-row' }, memo, memoBtn));

    if (clip.photos && clip.photos.length) {
      const row = h('div', { class: 'photo-row' });
      clip.photos.forEach((ph) => {
        const pu = URL.createObjectURL(ph.blob);
        state.sheetUrls.push(pu);
        const b = h('button', { class: 'photo-thumb', type: 'button', 'aria-label': `자동 사진 ${ph.text || ''} 크게 보기` });
        b.append(h('img', { src: pu, alt: '' }));
        b.append(h('span', { text: ph.text || PHOTO_LABELS[ph.label] || '사진' }));
        b.addEventListener('click', () => openLightbox(ph, pu, clip, timeTxt));
        row.append(b);
      });
      card.append(row);
    }

    const dl = h('a', {
      class: 'btn small', href: url,
      download: `dayclip-${clip.date}-${timeTxt ? timeTxt.replace(':', '') : 'clip'}.${ext}`,
      text: '다운로드',
    });
    const del = h('button', { class: 'btn small danger', type: 'button', text: '삭제' });
    const actions = h('div', { class: 'clip-actions' }, dl, del);
    del.addEventListener('click', () => {
      const box = h('div', { class: 'confirm-box' });
      box.append(h('span', { text: '이 영상을 삭제할까요? 되돌릴 수 없어요.' }));
      const cancel = h('button', { class: 'btn small', type: 'button', text: '취소' });
      const ok = h('button', { class: 'btn small danger', type: 'button', text: '삭제' });
      cancel.addEventListener('click', () => box.replaceWith(actions));
      ok.addEventListener('click', async () => {
        ok.disabled = true;
        try {
          await DayClipDB.deleteClip(clip.id);
          toast('삭제했어요');
          await renderDaySheet();
          renderCalendar();
        } catch (err) {
          console.warn(err);
          toast('삭제하지 못했어요');
          ok.disabled = false;
        }
      });
      box.append(cancel, ok);
      actions.replaceWith(box);
    });
    card.append(actions);
    return card;
  }

  function openLightbox(photo, url, clip, timeTxt) {
    $('#lightboxImg').src = url;
    $('#lightboxCap').textContent = `${fmtCaption(clip.date)} · 자동 사진 ${photo.text || ''}${timeTxt ? ` · ${timeTxt}` : ''}`;
    const a = $('#lightboxDl');
    a.href = url;
    a.download = `dayclip-${clip.date}-${photo.label || 'photo'}${timeTxt ? '-' + timeTxt.replace(':', '') : ''}.jpg`;
    $('#lightbox').hidden = false;
  }

  function closeLightbox() {
    $('#lightbox').hidden = true;
    $('#lightboxImg').removeAttribute('src');
  }

  /* =========================================================
   *  이어붙이기 — 기간/목록
   * ========================================================= */
  function clipSeconds(clip, el) {
    const d = +clip.duration;
    if (isFinite(d) && d > 0) return d;
    if (el && isFinite(el.duration) && el.duration > 0) return el.duration;
    return 3;
  }

  function getStitchRange() {
    const today = new Date();
    const tStr = localDateStr(today);
    if (state.stitchRange === 'month') {
      return {
        start: localDateStr(new Date(today.getFullYear(), today.getMonth(), 1)),
        end: localDateStr(new Date(today.getFullYear(), today.getMonth() + 1, 0)),
      };
    }
    if (state.stitchRange === '30d') {
      return { start: localDateStr(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29)), end: tStr };
    }
    if (state.stitchRange === 'year') {
      return { start: `${today.getFullYear()}-01-01`, end: `${today.getFullYear()}-12-31` };
    }
    if (state.stitchRange === 'custom') {
      const s = $('#rangeStart').value || localDateStr(new Date(today.getFullYear(), today.getMonth(), 1));
      const e = $('#rangeEnd').value || tStr;
      return { start: s, end: e };
    }
    return { start: '0000-01-01', end: '9999-12-31' };
  }

  let stitchToken = 0;
  async function refreshStitch() {
    const token = ++stitchToken;
    revokeList(state.stitchStripUrls);
    $('#stitchStrip').replaceChildren();
    const r = getStitchRange();
    let clips = [];
    try { clips = await DayClipDB.getClipsInRange(r.start, r.end); }
    catch (err) { console.warn(err); }
    if (token !== stitchToken) return;
    if (r.start > r.end) clips = [];
    state.stitchClips = clips;

    /* v5 선택 상태: 기간이 바뀌면 전부 선택. 같은 기간을 새로고침하면 기존 선택은 유지하고
     * 새로 생긴 클립은 선택된 상태로 추가한다. */
    const rangeKey = `${r.start}|${r.end}`;
    const ids = clips.map((c) => c.id);
    if (state.stitchRangeKey !== rangeKey) {
      state.stitchRangeKey = rangeKey;
      state.stitchSelectedIds = new Set(ids);
    } else {
      const next = new Set();
      for (const id of ids) {
        if (state.stitchSelectedIds.has(id) || !state.stitchKnownIds.has(id)) next.add(id);
      }
      state.stitchSelectedIds = next;
    }
    state.stitchKnownIds = new Set(ids);

    const has = clips.length > 0;
    $('#stitchEmpty').hidden = has;
    if (has) {
      /* v10: 날짜(YYYY-MM-DD)별 섹션으로 묶는다. getClipsInRange 는 date·createdAt 오름차순이라
       * 날짜 그룹도 오름차순(12.25 → 12.26), 그룹 안 클립도 시간순 그대로다. */
      const byDate = new Map();
      for (const c of clips.slice(0, 120)) {
        let g = byDate.get(c.date);
        if (!g) { g = []; byDate.set(c.date, g); }
        g.push(c);
      }
      const frag = document.createDocumentFragment();
      for (const [date, dayClips] of byDate) {
        const wd = WEEKDAYS[parseDate(date).getDay()] || '';
        const row = h('div', { class: 'stitch-day-row' });
        dayClips.forEach((c, i) => {
          const sec = fmtSecShort(clipSeconds(c));
          const item = h('button', {
            type: 'button', class: 'strip-item', 'data-id': c.id, 'aria-pressed': 'false',
            'aria-label': `${fmtCaption(c.date)} ${i + 1}번째 클립, ${sec}, 선택 또는 해제`,
            title: `${fmtCaption(c.date)} · ${sec}`,
          });
          if (c.thumb) {
            const u = URL.createObjectURL(c.thumb);
            state.stitchStripUrls.push(u);
            item.append(h('img', { src: u, alt: '' }));
          } else {
            item.append(h('div', { class: 'ph', text: '▶' }));
          }
          /* 날짜는 그룹 헤더가 보여 주므로 카드 하단에는 클립 길이를 표시한다 */
          item.append(h('span', { class: 'strip-date', text: sec }));
          item.append(h('i', { class: 'strip-check', 'aria-hidden': 'true' }));
          row.append(item);
        });
        const head = h('button', {
          type: 'button', class: 'stitch-day-head', 'data-date': date, 'aria-pressed': 'false',
        },
          h('span', { class: 'stitch-day-title' },
            fmtCaption(date.slice(5)),
            ' ',
            h('span', { class: 'stitch-day-wd', text: `(${wd})` })
          ),
          h('span', { class: 'stitch-day-badge' })
        );
        frag.append(h('section', {
          class: 'stitch-day', 'data-date': date, 'aria-label': fmtDateKR(date),
        }, head, row));
      }
      $('#stitchStrip').replaceChildren(frag);
    }
    updateStitchSelectionUI();
  }

  /* =========================================================
   *  이어붙이기 — 클립 선택 (v5)
   * ========================================================= */
  function selectedStitchClips() {
    return state.stitchClips.filter((c) => state.stitchSelectedIds.has(c.id));
  }

  /* 선택 카운터·체크 배지·버튼 활성 상태를 한 곳에서 갱신 */
  function updateStitchSelectionUI() {
    const clips = state.stitchClips;
    const selected = selectedStitchClips();
    const has = clips.length > 0;
    const totalSec = selected.reduce((s, c) => s + clipSeconds(c), 0);
    $('#stitchSummary').textContent = has
      ? `선택 ${selected.length} / ${clips.length}개 · 총 ${fmtSecShort(totalSec)}`
      : '이 기간에는 저장된 영상이 없어요';
    $('#stitchBatch').hidden = !has;
    $$('#stitchStrip .strip-item').forEach((el) => {
      const on = state.stitchSelectedIds.has(el.dataset.id);
      el.classList.toggle('selected', on);
      el.setAttribute('aria-pressed', String(on));
    });
    /* v10: 날짜 그룹 헤더 — 그 날의 선택 수·선택 길이 배지, 다 골랐으면 ✓ 표시 */
    const dayStats = new Map();
    for (const c of clips) {
      let g = dayStats.get(c.date);
      if (!g) { g = { all: 0, on: 0, sec: 0 }; dayStats.set(c.date, g); }
      g.all += 1;
      if (state.stitchSelectedIds.has(c.id)) { g.on += 1; g.sec += clipSeconds(c); }
    }
    $$('#stitchStrip .stitch-day').forEach((sec) => {
      const date = sec.dataset.date;
      const g = dayStats.get(date) || { all: 0, on: 0, sec: 0 };
      const allOn = g.all > 0 && g.on === g.all;
      sec.classList.toggle('all-selected', allOn);
      sec.classList.toggle('none-selected', g.on === 0);
      const badge = sec.querySelector('.stitch-day-badge');
      if (badge) badge.textContent = `${allOn ? '✓ ' : ''}${g.on}/${g.all} · ${fmtSecShort(g.sec)}`;
      const head = sec.querySelector('.stitch-day-head');
      if (head) {
        head.setAttribute('aria-pressed', String(allOn));
        head.setAttribute('aria-label', `${fmtDateKR(date)} ${g.all}개 클립, ${allOn ? '전체 해제' : '전체 선택'}`);
      }
    });
    $('#stitchSelectAll').disabled = !has;
    $('#stitchSelectNone').disabled = !has || selected.length === 0;
    $('#stitchSelectDaily').disabled = !has;
    $('#stitchPlayBtn').disabled = !has || selected.length === 0 || exp.running;
    $('#exportBtn').disabled = !has || selected.length === 0 || exp.running;
  }

  function afterStitchSelectionChange() {
    stopStitchPlayback();
    if (!$('#exportPanel').hidden && !exp.running) resetExportPanel();
    updateStitchSelectionUI();
  }

  function setStitchSelection(ids) {
    state.stitchSelectedIds = new Set(ids);
    afterStitchSelectionChange();
  }

  function toggleStitchClip(id) {
    if (exp.running) return;
    if (!state.stitchClips.some((c) => c.id === id)) return;
    if (state.stitchSelectedIds.has(id)) state.stitchSelectedIds.delete(id);
    else state.stitchSelectedIds.add(id);
    afterStitchSelectionChange();
  }

  /* v10: 날짜 그룹 헤더 탭 — 그 날이 모두 선택돼 있으면 전체 해제, 아니면 전체 선택 */
  function toggleStitchDate(date) {
    if (exp.running) return;
    const dayClips = state.stitchClips.filter((c) => c.date === date);
    if (!dayClips.length) return;
    const allOn = dayClips.every((c) => state.stitchSelectedIds.has(c.id));
    const next = new Set(state.stitchSelectedIds);
    for (const c of dayClips) {
      if (allOn) next.delete(c.id);
      else next.add(c.id);
    }
    setStitchSelection(next);
  }

  function selectAllStitch() {
    setStitchSelection(state.stitchClips.map((c) => c.id));
  }

  function clearStitchSelection() {
    setStitchSelection([]);
  }

  /* 날짜별 1개씩 — 같은 날에는 가장 늦게(최근에) 저장된 클립 1개만 남긴다 */
  function selectOnePerDateStitch() {
    const pick = new Map();
    for (const c of state.stitchClips) {
      const prev = pick.get(c.date);
      if (!prev || String(c.createdAt || '') >= String(prev.createdAt || '')) pick.set(c.date, c);
    }
    setStitchSelection(Array.from(pick.values()).map((c) => c.id));
  }

  /* =========================================================
   *  이어붙이기 — 연속 재생
   * ========================================================= */
  function applyCaptionVisibility() {
    $('#stitchCaption').classList.toggle('hidden', !state.stitchCaption);
  }

  function stopStitchPlayback() {
    state.stitchPlaying = false;
    cancelAnimationFrame(state.stitchRaf);
    const v = $('#stitchVideo');
    try { v.pause(); v.onended = null; } catch (_) {}
    v.removeAttribute('src');
    try { v.load(); } catch (_) {}
    revokeList(state.stitchUrls);
    state.stitchQueue = [];
    $('#stitchPlayer').hidden = true;
    $('#stitchPauseBtn').textContent = '일시정지';
    if (selectedStitchClips().length) $('#stitchPlayBtn').textContent = '▶ 이어보기';
  }

  function startStitchPlayback() {
    /* v5: 선택된 클립만 시간순으로 이어 재생 */
    const clips = selectedStitchClips();
    if (!clips.length || exp.running) return;
    closeExportPanel();
    stopStitchPlayback();
    state.stitchPlaying = true;
    state.stitchDone = false;
    state.stitchIndex = 0;
    state.stitchQueue = clips;
    state.stitchUrls = clips.map((c) => URL.createObjectURL(c.blob));
    state.stitchPrefix = [];
    let acc = 0;
    clips.forEach((c) => { state.stitchPrefix.push(acc); acc += clipSeconds(c); });
    state.stitchTotal = acc || 1;
    const stage = $('#reelStage');
    stage.classList.toggle('ar-landscape', state.stitchAspect === '16:9');
    stage.classList.toggle('ar-portrait', state.stitchAspect === '9:16');
    $('#stitchPlayer').hidden = false;
    $('#stitchPlayBtn').textContent = '⟲ 처음부터';
    applyCaptionVisibility();
    try { $('#stitchPlayer').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (_) {}
    playStitchClip(0);
  }

  function playStitchClip(i) {
    if (!state.stitchPlaying) return;
    const clips = state.stitchQueue;
    if (i >= clips.length) { finishStitchPlayback(); return; }
    if (i < 0) i = 0;
    state.stitchIndex = i;
    const clip = clips[i];
    const v = $('#stitchVideo');
    v.onended = null;
    v.src = state.stitchUrls[i];
    v.onended = () => { if (state.stitchPlaying && state.stitchIndex === i) playStitchClip(i + 1); };
    $('#stitchCounter').textContent = `${i + 1} / ${clips.length}`;
    $('#stitchCaption').textContent = fmtCaption(clip.date);
    state.stitchClipDur = clipSeconds(clip, v);
    state.stitchClipStart = performance.now();
    try { v.currentTime = 0; } catch (_) {}
    const p = v.play();
    if (p && p.catch) p.catch((err) => console.warn('preview play blocked', err));
    $('#stitchPauseBtn').textContent = '일시정지';
    cancelAnimationFrame(state.stitchRaf);
    tickStitch();
  }

  function tickStitch() {
    cancelAnimationFrame(state.stitchRaf);
    const step = () => {
      if (!state.stitchPlaying) return;
      const v = $('#stitchVideo');
      const idx = state.stitchIndex;
      const dur = state.stitchClipDur || 1;
      const ct = v.currentTime || 0;
      const done = Math.min(state.stitchTotal, (state.stitchPrefix[idx] || 0) + Math.min(ct, dur));
      $('#stitchProgress').style.width = `${Math.min(100, (done / state.stitchTotal) * 100).toFixed(1)}%`;
      $('#stitchTime').textContent = `${fmtSec(done)} / ${fmtSec(state.stitchTotal)}`;
      if (!v.ended && !v.paused && ct >= dur + 0.2) { playStitchClip(idx + 1); return; }
      state.stitchRaf = requestAnimationFrame(step);
    };
    state.stitchRaf = requestAnimationFrame(step);
  }

  function finishStitchPlayback() {
    state.stitchPlaying = false;
    state.stitchDone = true;
    cancelAnimationFrame(state.stitchRaf);
    $('#stitchProgress').style.width = '100%';
    $('#stitchTime').textContent = `${fmtSec(state.stitchTotal)} / ${fmtSec(state.stitchTotal)}`;
    $('#stitchCounter').textContent = `${state.stitchQueue.length} / ${state.stitchQueue.length}`;
    $('#stitchPlayBtn').textContent = '▶ 다시 보기';
  }

  /* =========================================================
   *  합본 내보내기 (canvas.captureStream + MediaRecorder)
   * ========================================================= */
  const exp = { running: false, abort: false, finishClip: null, recorder: null, stream: null, canvas: null, ctx: null, urls: [], audio: null };

  function setupExportAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!exp.audio) {
        const ctx = new AC();
        const v = $('#exportVideo');
        const src = ctx.createMediaElementSource(v);
        const dest = ctx.createMediaStreamDestination();
        const gain = ctx.createGain();
        gain.gain.value = 1;
        src.connect(gain);
        gain.connect(dest);
        exp.audio = { ctx, src, dest, gain };
      }
      if (exp.audio.ctx.state === 'suspended') exp.audio.ctx.resume().catch(() => {});
      const track = (exp.audio.dest.stream.getAudioTracks() || [])[0];
      return track || null;
    } catch (err) {
      console.warn('export audio unavailable', err);
      return null;
    }
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* 합본용: 클립 영상을 자르지 않고 W×H 안에 contain 으로 담는다(여백은 어두운 배경) */
  function drawContain(ctx, video, W, H) {
    const vw = video.videoWidth, vh = video.videoHeight;
    ctx.fillStyle = BAR_BG;
    ctx.fillRect(0, 0, W, H);
    if (!vw || !vh) return;
    const scale = Math.min(W / vw, H / vh);
    const dw = vw * scale, dh = vh * scale;
    ctx.drawImage(video, (W - dw) / 2, (H - dh) / 2, dw, dh);
  }

  function drawCaption(ctx, text, W, H) {
    const fs = Math.round(Math.min(W, H) * 0.05);
    ctx.font = `700 ${fs}px "Pretendard Variable", Pretendard, -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const padX = Math.round(fs * 0.5);
    const padY = Math.round(fs * 0.34);
    const tw = ctx.measureText(text).width;
    const bw = tw + padX * 2;
    const bh = fs + padY * 2;
    const m = Math.round(Math.min(W, H) * 0.045);
    const x = m;
    const y = H - m - bh;
    ctx.fillStyle = 'rgba(0,0,0,0.58)';
    roundRect(ctx, x, y, bw, bh, Math.round(bh * 0.32));
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, x + padX, y + bh / 2 + 1);
  }

  function loadVideo(video, url) {
    return new Promise((resolve) => {
      let settled = false;
      let t = 0;
      const done = () => {
        if (settled) return;
        settled = true;
        video.removeEventListener('loadeddata', done);
        video.removeEventListener('canplay', done);
        video.removeEventListener('error', done);
        clearTimeout(t);
        resolve();
      };
      video.addEventListener('loadeddata', done);
      video.addEventListener('canplay', done);
      video.addEventListener('error', done);
      t = setTimeout(done, 2500);
      video.src = url;
      try { video.load(); } catch (_) {}
    });
  }

  function tryPlay(video) {
    let p;
    try { p = video.play(); } catch (err) { return Promise.reject(err); }
    return Promise.resolve(p).catch(() => {
      try { video.muted = true; } catch (_) {}
      return video.play();
    });
  }

  function renderClipToRecorder(video, clip, dur, W, H, ctx, before, total) {
    return new Promise((resolve) => {
      let finished = false;
      let raf = 0;
      let timer = 0;
      const finish = () => {
        if (finished) return;
        finished = true;
        cancelAnimationFrame(raf);
        clearTimeout(timer);
        video.onended = null;
        video.onerror = null;
        try { video.pause(); } catch (_) {}
        if (exp.finishClip === finish) exp.finishClip = null;
        resolve();
      };
      exp.finishClip = finish;
      const draw = () => {
        if (finished) return;
        if (!exp.abort) {
          drawContain(ctx, video, W, H);
          if (state.stitchCaption) drawCaption(ctx, fmtCaption(clip.date), W, H);
          const ct = Math.min(video.currentTime || 0, dur);
          const overall = Math.min(1, (before + ct) / total);
          $('#exportProgress').style.width = `${(overall * 100).toFixed(1)}%`;
        }
        raf = requestAnimationFrame(draw);
      };
      video.onended = finish;
      video.onerror = finish;
      timer = setTimeout(finish, 4000);
      tryPlay(video).then(() => {
        if (finished) { try { video.pause(); } catch (_) {} return; }
        clearTimeout(timer);
        timer = setTimeout(finish, Math.max(200, dur * 1000 + 100));
      }).catch(() => finish());
      draw();
    });
  }

  function resetExportPanel() {
    $('#exportPanel').hidden = true;
    $('#exportResult').hidden = true;
    $('#exportCancelBtn').hidden = false;
    const v = $('#reelVideo');
    try { v.pause(); } catch (_) {}
    v.removeAttribute('src');
    try { v.load(); } catch (_) {}
    if (state.reelUrl) { try { URL.revokeObjectURL(state.reelUrl); } catch (_) {} state.reelUrl = null; }
    $('#exportBtn').disabled = !selectedStitchClips().length;
    $('#exportProgress').style.width = '0%';
    $('#exportStatus').textContent = '준비 중…';
  }

  function cancelExport() {
    if (!exp.running) return;
    exp.abort = true;
    if (exp.finishClip) { try { exp.finishClip(); } catch (_) {} }
  }

  function closeExportPanel() {
    if (exp.running) { cancelExport(); return; }
    if (!$('#exportPanel').hidden) resetExportPanel();
  }

  async function startExport() {
    if (exp.running) return;
    /* v5: 선택된 클립만 시간순으로 합본에 넣는다 */
    const clips = selectedStitchClips().slice();
    if (!clips.length) return;
    if (!window.MediaRecorder) { toast('이 브라우저는 합본 저장(MediaRecorder)을 지원하지 않아요'); return; }
    stopStitchPlayback();
    if (!$('#exportPanel').hidden) resetExportPanel();
    exp.running = true;
    exp.abort = false;
    exp.finishClip = null;
    exp.urls = [];

    const vertical = state.stitchAspect === '9:16';
    const W = vertical ? 720 : 1280;
    const H = vertical ? 1280 : 720;
    const canvas = $('#exportCanvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0f0c09';
    ctx.fillRect(0, 0, W, H);
    $('#exportStageWrap').className = 'reel-stage ' + (vertical ? 'ar-portrait' : 'ar-landscape');
    $('#exportPanel').hidden = false;
    $('#exportResult').hidden = true;
    $('#exportCancelBtn').hidden = false;
    $('#exportProgress').style.width = '0%';
    $('#exportStatus').textContent = '준비 중…';
    $('#exportBtn').disabled = true;
    try { $('#exportPanel').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (_) {}
    exp.canvas = canvas;
    exp.ctx = ctx;

    let rec, stream;
    try {
      stream = canvas.captureStream(30);
      const at = setupExportAudio();
      if (at) stream.addTrack(at);
      const mime = pickMime();
      const opts = { videoBitsPerSecond: 4000000 };
      if (mime) opts.mimeType = mime;
      try { rec = new MediaRecorder(stream, opts); }
      catch (_) { rec = new MediaRecorder(stream); }
    } catch (err) {
      console.warn('export setup failed', err);
      exp.running = false;
      resetExportPanel();
      toast('합본 만들기를 준비하지 못했어요: ' + (err && err.message ? err.message : '오류'));
      return;
    }

    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const stopped = new Promise((resolve) => { rec.onstop = resolve; });
    try { rec.start(250); }
    catch (err) {
      console.warn('export record start failed', err);
      exp.running = false;
      try { stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
      resetExportPanel();
      toast('녹화를 시작하지 못했어요. 다시 시도해 주세요.');
      return;
    }
    exp.recorder = rec;
    exp.stream = stream;

    const totalDur = clips.reduce((s, c) => s + clipSeconds(c), 0) || 1;
    const video = $('#exportVideo');
    try { video.muted = false; } catch (_) {}
    let elapsed = 0;
    let failure = null;
    try {
      for (let i = 0; i < clips.length; i++) {
        if (exp.abort) break;
        const clip = clips[i];
        const url = URL.createObjectURL(clip.blob);
        exp.urls.push(url);
        await loadVideo(video, url);
        if (exp.abort) break;
        try { video.currentTime = 0; } catch (_) {}
        const dur = clipSeconds(clip, video);
        $('#exportStatus').textContent = `합치는 중… ${i + 1} / ${clips.length}`;
        await renderClipToRecorder(video, clip, dur, W, H, ctx, elapsed, totalDur);
        elapsed += dur;
      }
      if (!exp.abort) await sleep(200);
    } catch (err) { console.warn('export loop failed', err); failure = err; }

    try { if (rec.state !== 'inactive') rec.stop(); } catch (_) {}
    await stopped;
    try { stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
    for (const u of exp.urls) { try { URL.revokeObjectURL(u); } catch (_) {} }
    exp.urls = [];
    try { video.pause(); video.removeAttribute('src'); video.load(); } catch (_) {}
    exp.running = false;
    exp.recorder = null;
    exp.stream = null;
    exp.finishClip = null;
    $('#exportBtn').disabled = !selectedStitchClips().length;

    if (exp.abort || failure || !chunks.length) {
      resetExportPanel();
      toast(exp.abort ? '합본 만들기를 취소했어요' : '합본을 만들지 못했어요. 다시 시도해 주세요.');
      return;
    }
    const type = (rec.mimeType || pickMime() || 'video/webm').split(';')[0] || 'video/webm';
    const blob = new Blob(chunks, { type });
    const ext = /mp4/i.test(type) ? 'mp4' : 'webm';
    if (state.reelUrl) { try { URL.revokeObjectURL(state.reelUrl); } catch (_) {} }
    state.reelUrl = URL.createObjectURL(blob);
    $('#reelVideo').src = state.reelUrl;
    const a = $('#reelDownload');
    a.href = state.reelUrl;
    a.download = `dayclip-reel-${localDateStr().replace(/-/g, '')}-${state.stitchAspect.replace(':', 'x')}.${ext}`;
    $('#exportProgress').style.width = '100%';
    $('#exportStatus').textContent = `완성 · ${fmtBytes(blob.size)} · 약 ${fmtSecShort(totalDur)}`;
    $('#exportCancelBtn').hidden = true;
    $('#exportResult').hidden = false;
    $('#iosNote').hidden = !isIOS();
    try { $('#exportResult').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (_) {}
  }

  /* =========================================================
   *  탭 전환
   * ========================================================= */
  function switchTab(name) {
    if (!['capture', 'calendar', 'stitch'].includes(name)) return;
    if (state.tab === name) {
      if (name === 'calendar') renderCalendar();
      return;
    }
    const prev = state.tab;
    if (prev === 'capture' && (state.recording || state.recPending)) return;
    state.tab = name;
    $$('.tab-panel').forEach((p) => {
      const on = p.dataset.tab === name;
      p.hidden = !on;
      p.classList.toggle('active', on);
    });
    $$('.tab-btn').forEach((b) => {
      const on = b.dataset.tab === name;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });

    if (prev === 'capture') stopCamera();
    if (prev === 'stitch') {
      stopStitchPlayback();
      /* v7: 이어붙이기 탭을 떠나면 썸네일 object URL 을 해제한다 */
      revokeList(state.stitchStripUrls);
      $('#stitchStrip').replaceChildren();
      if (exp.running) cancelExport(); else if (!$('#exportPanel').hidden) resetExportPanel();
    }
    if (name === 'calendar') renderCalendar();
    if (name === 'stitch') { stopStitchPlayback(); refreshStitch(); }
    if (name === 'capture') {
      updateCaptureLabels();
      updateRecUI();
      if ((!state.stream || !state.stream.active) && !state.camError && !state.draft) startCamera();
    }
  }

  /* =========================================================
   *  뒤로가기 두 번으로 종료 (v6 → v9)
   *  - 메인(촬영) 화면에서는 history 센티널 한 칸을 쌓아 둔다.
   *  - 뒤로가기(popstate)로 센티널이 빠지면:
   *      1) 열린 시트·라이트박스·재생/내보내기 패널이 있으면 그것만 닫고 센티널 재무장
   *      2) 다른 탭(보관함·이어붙이기)에 있으면 촬영 탭으로 돌아가고 센티널 재무장
   *      3) 이미 메인 촬영 화면이면 — `한 번 더 누르면 종료됩니다` 토스트를 띄우고
   *         센티널을 바로 다시 쌓지 않는다. 그 상태(히스토리 맨 앞)에서 2초 안에 뒤로가기를
   *         한 번 더 누르면 브라우저·설치형 앱(WebAPK)이 앱을 그대로 닫는다.
   *         2초가 지나면 센티널을 다시 쌓아 다음 뒤로가기부터 같은 흐름을 반복한다.
   *
   *  v9에서 바꾼 것 — 크롬 history manipulation intervention(스킵 가능 항목) 대응 재설계:
   *   - v8 은 init() 에서 사용자 제스처 없이 pushState 를 먼저 쌓았다. 크롬/삼성 브라우저는
   *     제스처 없이 쌓인 항목을 skippable 로 표시하고, 뒤로가기 때 그 항목을 건너뛰어
   *     popstate 없이 앱을 바로 닫아 버렸다(갤럭시 Z 폴드7 실기기: "터치해도 바로꺼짐").
   *     게다가 v8 의 onSentinelGesture 는 history.state.dayclipRoot 가 이미 true 라
   *     "무장됨"으로 보고 아무것도 하지 않아, 제스처 센티널로 업그레이드되지 않았다.
   *   - v9 부터는 로드 직후(제스처 없이) 센티널을 쌓지 않는다. 첫 실제 제스처
   *     (touchend·pointerup·click·keydown — user activation 을 주는 이벤트)에서
   *     `{ dayclipRoot: true, g: true }` 를 한 번 쌓는다. 이 항목은 제스처 안에서 만들어져
   *     skippable 이 아니다. g:true 가 이미 있으면 다시 쌓지 않는다(연타해도 history.length 불변).
   *   - touchstart·pointerdown 은 user activation 으로 인정되지 않아 여기서 쌓으면 다시
   *     skippable 이 되므로 듣지 않는다.
   *   - 뒤로가기 직후의 재무장(scheduleRearm·시트 닫기·탭 복귀)은 제스처가 아니므로
   *     `{ dayclipRoot: true }` (g 없음 = 구형/스킵 가능) 로 쌓는다. 그 위에 다음 제스처가
   *     g:true 센티널을 한 칸 더 올리고, 뒤로가기가 구형 센티널에 닿으면 popstate 에서
   *     조용히 한 칸 더 내려가 기본 항목에서 토스트·재무장을 처리한다(3번 눌러야 닫히는 일 방지).
   *  - 탭 전환·시트 열기는 history 를 건드리지 않는다(일반 동작 그대로).
   * ========================================================= */
  const BACK_EXIT_WINDOW = 2000;
  let backRearmTimer = 0;

  const layerOpen = (sel) => { const el = $(sel); return !!el && !el.hidden; };
  const rootSentinelArmed = () => !!(history.state && history.state.dayclipRoot);
  const rootSentinelGestureArmed = () => !!(history.state && history.state.dayclipRoot && history.state.g);
  /* 제스처 없이 재무장된(스킵 가능할 수 있는) 구형 센티널 위에 현재 서 있는 상태 */
  const onStaleSentinel = () => !!(history.state && history.state.dayclipRoot && !history.state.g);

  /* gesture=true: 실제 제스처 핸들러 안에서만 호출 — user activation 이 붙은 항목을 쌓는다.
   * gesture=false: popstate 직후 재무장 — g 없는 항목을 쌓고, 다음 제스처가 위에 g:true 를 올린다. */
  function armRootSentinel(gesture) {
    if (gesture ? rootSentinelGestureArmed() : rootSentinelArmed()) return true;
    try { history.pushState(gesture ? { dayclipRoot: true, g: true } : { dayclipRoot: true }, ''); return true; } catch (_) { return false; }
  }

  function cancelRearm() {
    if (backRearmTimer) { clearTimeout(backRearmTimer); backRearmTimer = 0; }
  }

  /* 첫 뒤로가기 직후: 센티널 없이 2초를 비워 둔 뒤 다시 쌓는다.
   * 그 2초 사이의 두 번째 뒤로가기는 히스토리가 비어 있어 앱/탭을 그대로 닫는다. */
  function scheduleRearm() {
    cancelRearm();
    backRearmTimer = setTimeout(() => {
      backRearmTimer = 0;
      armRootSentinel(false);
    }, BACK_EXIT_WINDOW);
  }

  /* 제스처(touchend·pointerup·click·keydown)가 오면 제스처 센티널을 확인해 무장한다.
   * - 이미 g:true 센티널이면 아무것도 하지 않는다(연타해도 히스토리가 늘지 않음)
   * - 구형(g 없는) 센티널이면 위에 g:true 항목을 새로 쌓아 업그레이드한다
   * - 종료 창으로 센티널을 비워 둔 2초 동안은 재무장하지 않는다 — 두 번째 뒤로가기로 닫히도록 */
  function onSentinelGesture(e) {
    if (backRearmTimer) return;
    if (rootSentinelGestureArmed()) return;
    if (e && e.type === 'keydown') {
      /* Tab·Esc·수정 키는 user activation 이 아니다 — 여기서 쌓으면 다시 skippable 이 된다 */
      if (e.repeat || e.key === 'Tab' || e.key === 'Escape' || e.key === 'Shift' || e.key === 'Control'
        || e.key === 'Alt' || e.key === 'Meta' || e.key === 'CapsLock' || e.key === 'Dead' || e.key === 'Unidentified') return;
    }
    armRootSentinel(true);
  }

  function hookSentinelGestures() {
    /* user activation 을 주는 이벤트만: touchend · pointerup · click · keydown
     * (touchstart·pointerdown 은 activation 전이라 여기서 쌓으면 skippable 이 된다) */
    window.addEventListener('touchend', onSentinelGesture, { passive: true });
    window.addEventListener('pointerup', onSentinelGesture, { passive: true });
    window.addEventListener('click', onSentinelGesture, { passive: true });
    window.addEventListener('keydown', onSentinelGesture);
  }

  /* 맨 위에 떠 있는 것 하나만 닫는다 — 닫았으면 true */
  function closeTopLayer() {
    if (layerOpen('#lightbox')) { closeLightbox(); return true; }
    if (layerOpen('#daySheet')) { closeDaySheet(); return true; }
    if (layerOpen('#previewSheet')) { closePreview(true); return true; }
    if (state.tab === 'stitch') {
      if (layerOpen('#stitchPlayer')) {
        stopStitchPlayback();
        if (state.stitchClips.length) $('#stitchPlayBtn').textContent = '▶ 이어보기';
        return true;
      }
      if (layerOpen('#exportPanel')) {
        if (exp.running) cancelExport(); else resetExportPanel();
        return true;
      }
    }
    return false;
  }

  function onBackPopState() {
    if (closeTopLayer()) { cancelRearm(); armRootSentinel(false); return; }
    if (state.tab !== 'capture') { cancelRearm(); switchTab('capture'); armRootSentinel(false); return; }

    if (state.recording || state.recPending) {
      /* 촬영 중에는 닫지 않는다 — 센티널만 다시 쌓아 둔다 */
      cancelRearm();
      armRootSentinel(false);
      toast('촬영 중에는 닫을 수 없어요', 1500);
      return;
    }

    /* 제스처 센티널(g:true)이 구형 센티널(g 없음) 위에 겹쳐 있던 경우:
     * 방금 뒤로가기는 위의 제스처 센티널만 벗겨낸 것이라, 구형 센티널도 조용히 벗겨
     * 기본 항목으로 내려간다. 이어서 오는 popstate 가 토스트·재무장을 처리한다. */
    if (onStaleSentinel()) {
      cancelRearm();
      try { history.back(); return; } catch (_) {}
    }

    /* 메인 촬영 화면: 센티널을 비워 두고(BACK_EXIT_WINDOW) 그 사이 두 번째 뒤로가기로 종료 */
    scheduleRearm();
    toast('한 번 더 누르면 종료됩니다', BACK_EXIT_WINDOW);
  }

  /* =========================================================
   *  초기화
   * ========================================================= */
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    const ok = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (!ok) return;
    /* 구 SW 캐시에 걸린 브라우저가 새 SW(v6)로 바로 넘어오도록:
     * 새 SW 가 제어권을 가져가면(controllerchange) 한 번만 새로고침한다. */
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded) return;
      reloaded = true;
      location.reload();
    });
    const doReg = () => navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
      /* 페이지를 열 때마다 즉시 업데이트 확인 */
      reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) reg.update().catch(() => {});
      });
      return reg;
    }).catch((err) => console.warn('SW 등록 실패', err));
    if (document.readyState === 'complete') doReg();
    else window.addEventListener('load', doReg);
  }

  function init() {
    /* 촬영 탭 */
    $('#durSeg').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-dur]');
      if (!b || state.recording || state.recPending) return;
      state.duration = +b.dataset.dur;
      store.set('dayclip.dur', String(state.duration));
      updateCaptureLabels();
    });
    /* v6: 촬영 탭 비율 버튼(#aspectSeg)은 제거됐다 — 합본 비율은 이어붙이기 탭(#reelAspectSeg)에서만 고른다 */
    $('#photoOpt').addEventListener('change', (e) => {
      if (!PHOTO_LABELS[e.target.value]) return;
      state.photoOpt = e.target.value;
      store.set('dayclip.photoOpt', state.photoOpt);
      updateCaptureLabels();
    });
    $('#shutterBtn').addEventListener('click', onShutter);
    $('#flipBtn').addEventListener('click', () => {
      if (state.recording || state.recPending) return;
      state.facing = state.facing === 'user' ? 'environment' : 'user';
      store.set('dayclip.facing', state.facing);
      startCamera();
    });
    $('#importBtn').addEventListener('click', () => {
      if (!state.recording && !state.recPending) $('#fileInput').click();
    });
    $('#fileInput').addEventListener('change', onFilePicked);
    $('#retryCamBtn').addEventListener('click', () => { state.camError = null; startCamera(); });
    $('#lastBtn').addEventListener('click', () => switchTab('calendar'));

    /* 미리보기 */
    $('#previewSave').addEventListener('click', saveDraft);
    $('#previewDiscard').addEventListener('click', () => closePreview(true));
    $('#previewClose').addEventListener('click', () => closePreview(true));

    /* 보관함 */
    $('#calPrev').addEventListener('click', () => {
      state.calMonth = new Date(state.calMonth.getFullYear(), state.calMonth.getMonth() - 1, 1);
      renderCalendar();
    });
    $('#calNext').addEventListener('click', () => {
      state.calMonth = new Date(state.calMonth.getFullYear(), state.calMonth.getMonth() + 1, 1);
      renderCalendar();
    });
    $('#calToday').addEventListener('click', () => {
      const n = new Date();
      state.calMonth = new Date(n.getFullYear(), n.getMonth(), 1);
      renderCalendar();
    });
    $('#calGrid').addEventListener('click', (e) => {
      const cell = e.target.closest('.cal-cell[data-date]');
      if (cell) openDaySheet(cell.dataset.date);
    });
    $('#dayClose').addEventListener('click', closeDaySheet);
    $('#daySheet').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeDaySheet(); });
    $('#lightboxClose').addEventListener('click', closeLightbox);
    $('#lightbox').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeLightbox(); });

    /* 이어붙이기 */
    $('#rangeSeg').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-range]');
      if (!b || exp.running) return;
      state.stitchRange = b.dataset.range;
      $$('#rangeSeg button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      const custom = state.stitchRange === 'custom';
      $('#customRange').hidden = !custom;
      if (custom) {
        if (!$('#rangeStart').value) {
          const n = new Date();
          $('#rangeStart').value = localDateStr(new Date(n.getFullYear(), n.getMonth(), 1));
        }
        if (!$('#rangeEnd').value) $('#rangeEnd').value = localDateStr();
      }
      stopStitchPlayback();
      if (!$('#exportPanel').hidden) resetExportPanel();
      refreshStitch();
    });
    $('#rangeStart').addEventListener('change', () => {
      if (exp.running) return;
      stopStitchPlayback();
      refreshStitch();
    });
    $('#rangeEnd').addEventListener('change', () => {
      if (exp.running) return;
      stopStitchPlayback();
      refreshStitch();
    });
    $('#reelAspectSeg').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-aspect]');
      if (!b || exp.running) return;
      state.stitchAspect = b.dataset.aspect;
      $$('#reelAspectSeg button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      stopStitchPlayback();
      if (!$('#exportPanel').hidden) resetExportPanel();
    });
    $('#captionToggle').addEventListener('change', (e) => {
      state.stitchCaption = e.target.checked;
      applyCaptionVisibility();
    });
    $('#stitchPlayBtn').addEventListener('click', () => {
      if (exp.running) return;
      startStitchPlayback();
    });
    $('#stitchCloseBtn').addEventListener('click', () => {
      stopStitchPlayback();
      if (state.stitchClips.length) $('#stitchPlayBtn').textContent = '▶ 이어보기';
    });
    $('#stitchPauseBtn').addEventListener('click', () => {
      const v = $('#stitchVideo');
      if (!state.stitchPlaying) return;
      if (v.paused) {
        v.play().catch(() => {});
        $('#stitchPauseBtn').textContent = '일시정지';
      } else {
        v.pause();
        $('#stitchPauseBtn').textContent = '▶ 재생';
      }
    });
    $('#exportBtn').addEventListener('click', startExport);
    $('#exportCancelBtn').addEventListener('click', cancelExport);
    $('#exportResetBtn').addEventListener('click', () => resetExportPanel());

    /* 이어붙이기 — 클립 선택 (v5) */
    $('#stitchStrip').addEventListener('click', (e) => {
      const head = e.target.closest('.stitch-day-head[data-date]');
      if (head) { toggleStitchDate(head.dataset.date); return; }
      const item = e.target.closest('.strip-item[data-id]');
      if (item) toggleStitchClip(item.dataset.id);
    });
    $('#stitchSelectAll').addEventListener('click', selectAllStitch);
    $('#stitchSelectNone').addEventListener('click', clearStitchSelection);
    $('#stitchSelectDaily').addEventListener('click', selectOnePerDateStitch);

    /* 하단 탭 바 */
    $$('.tab-btn').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

    /* 화면 가림/복귀 */
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (state.tab === 'capture' && !state.recording && !state.recPending) stopCamera();
      } else if (state.tab === 'capture' && (!state.stream || !state.stream.active) && !state.camError && !state.draft) {
        startCamera();
      }
    });

    /* 카메라 실제 해상도·회전(resize) 및 창 크기 변화에 미리보기 스테이지를 맞춘다 */
    const camVideo = $('#camVideo');
    camVideo.addEventListener('loadedmetadata', onCamMeta);
    camVideo.addEventListener('resize', onCamMeta);
    window.addEventListener('resize', () => scheduleFitStage());
    window.addEventListener('orientationchange', () => setTimeout(() => scheduleFitStage(true), 120));
    if (window.visualViewport) window.visualViewport.addEventListener('resize', () => scheduleFitStage());
    watchVideoFrameCallbacks();
    startCamWatchdog();

    /* 초기 상태 */
    $('#captionToggle').checked = state.stitchCaption;
    const n = new Date();
    $('#rangeStart').value = localDateStr(new Date(n.getFullYear(), n.getMonth(), 1));
    $('#rangeEnd').value = localDateStr();
    updateCaptureLabels();
    updateRecUI();

    /* 뒤로가기 두 번으로 종료: popstate/pageshow 처리.
     * v9 부터 로드 직후에는 센티널을 쌓지 않는다(제스처 없이 쌓으면 skippable 이 되어
     * 뒤로가기에서 건너뛰어진다). 첫 제스처에서 hookSentinelGestures 가 g:true 센티널을 올린다. */
    window.addEventListener('popstate', onBackPopState);
    window.addEventListener('pageshow', (e) => {
      if (!e.persisted) return;
      cancelRearm();
      armRootSentinel(false);
    });
    hookSentinelGestures();

    registerSW();
    startCamera();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
