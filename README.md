# 하루 3초 (DayClip)

**온디바이스 1~5초 영상 다이어리 PWA** — 서버도, 계정도, 분석 도구도 없습니다.
찍은 영상과 자동 사진은 전부 브라우저의 IndexedDB에만 저장되고, 한 번 열면 오프라인에서도 동작합니다.

- 라이브: <https://gtwangi.github.io/dayclip/>
- 기술: 순수 HTML / CSS / JavaScript, 빌드 도구 0, 외부 CDN 0, Service Worker 오프라인 캐시

## 기능

### 1. 촬영 (기본 화면)
- `getUserMedia` 실시간 카메라 미리보기 (후면 `environment` 기본, 전면/후면 전환 버튼)
- 촬영 길이 **1초 / 2초 / 3초(기본) / 4초 / 5초**
- 촬영은 **항상 카메라 원본(폰 방향) 프레임 그대로** — v6부터 촬영 탭의 `원본 / 9:16 / 16:9` 버튼은 없앴다. 카메라에는 `1920×1080`(16:9) 원본 스트림만 요청(`aspectRatio` 미지정, `resizeMode: 'none'`), 세로로 들면 Android 가 1080×1920(9:16) 풀프레임을 그대로 주고, 실제 `videoWidth × videoHeight` 에 미리보기 박스·녹화·자동 사진·저장 비율을 그대로 맞춰 **검은 여백 0, 크롭 0**: 후면은 카메라 원본 스트림을 그대로 녹화(재인코딩 없음), 전면은 같은 크기 캔버스에 좌우반전만. 비율 선택은 `이어붙이기` 탭의 합본 비율(`9:16` / `16:9`)에만 남김 — 합본은 `drawContain`(무크롭, 여백 허용)
- 촬영 화면 왼쪽 아래 배지에 `3초 · 1080×1920 · 9:16 · v10` 처럼 **현재 해상도·방향·비율·버전** 표시
- **가로모드 UI (v6 → v8)**: 폰·폴더블을 눕혀 `orientation: landscape` + 폭 560px 이상 + 높이 1024px 이하가 되면 촬영 탭이 2단으로 바뀐다 — 왼쪽에 큰 카메라 미리보기(0px 크롭), 오른쪽에 촬영 길이·자동 사진·셔터/앨범/보관함을 세로로 쌓는다. 상단 바·하단 탭바도 얇게 줄여 세로 공간을 카메라에 넘기고, 보관함·이어붙이기 탭은 560px 기둥으로 가운데 정렬해 가로 넘침 없이 쓸 수 있다. v6 은 `max-height: 560px` 만 걸어 폴드7 커버 가로만 2단이었고 펼친 가로(약 960×780)는 빠졌는데, v8 은 높이 1024px 까지 넓혀 커버·펼침 모두 2단이고 `manifest.json` 의 `orientation: any` 로 설치형 PWA(WebAPK)도 회전을 막지 않는다
- **뒤로가기 두 번으로 종료 (v6 → v9)**: 메인 `촬영` 화면에서 뒤로가기 한 번 → 열린 시트/라이트박스/재생·내보내기 패널을 먼저 닫고, 다른 탭이면 `촬영` 탭으로 돌아오고, 이미 메인이면 `한 번 더 누르면 종료됩니다` 토스트와 함께 센티널을 비우고 2초 뒤 다시 쌓는다 — 그 2초 안의 두 번째 뒤로가기는 히스토리 맨 앞에서 브라우저·설치형 앱이 앱을 닫는다(v6/v7 의 `history.back()` 은 안드로이드 설치형 PWA 에서 앱을 닫지 못했다). **v9 뒤로가기 센티널 재설계**: v8 은 로드 직후 제스처 없이 `pushState` 로 센티널을 쌓았는데, 크롬/삼성 브라우저의 history manipulation intervention 이 그 항목을 스킵 가능(skippable)으로 표시해 뒤로가기에서 건너뛰고 popstate 없이 바로 닫혔다(갤럭시 Z 폴드7 실기기 “터치해도 바로꺼짐”). v9 는 로드 직후에는 아무것도 쌓지 않고, 첫 실제 제스처(`touchend`·`pointerup`·`click`·`keydown` — user activation 을 주는 이벤트만, `touchstart`·`pointerdown` 제외)에서 `{ dayclipRoot: true, g: true }` 를 한 번만 쌓는다(연타해도 `history.length` 불변). 뒤로가기 직후 재무장은 `g` 없는 항목으로 쌓고 다음 제스처가 그 위에 `g: true` 항목을 올리며, 뒤로가기가 구형 항목에 닿으면 popstate 에서 조용히 한 칸 더 내려가 토스트·재무장을 처리한다
- **미리보기 안정화 (v5)**: `.stage` 크기는 실제 적용값과 2px 이상 달라질 때만 다시 쓰고(불필요한 리레이아웃 0), `#camVideo`·`.stage` 를 GPU 합성 레이어로 고정(`translateZ(0)`·`backface-visibility: hidden`, `disableRemotePlayback`). 라이브 미리보기 **watchdog** 이 1.5초마다 프레임 진행(`currentTime`·`requestVideoFrameCallback`)을 확인해 2.5초 이상 멈추거나 트랙이 ended/muted 면 `srcObject` 재연결 → 그래도 멈추면 `startCamera()` 로 복구(쿨다운·백오프, 콘솔 `dayclip watchdog recover`)
- **자동 사진 캡처** — 녹화 중 지정 시점의 프레임을 원본 비율 그대로(무크롭) 고화질 JPEG로 함께 저장
  - `끄기` / `시작 1장` / `중간 1장`(기본) / `끝 1장` / `시작+끝 2장` (선택은 `localStorage`에 저장)
- 원형 셔터 버튼 + 진행 링 카운트다운, 지정 시간에 자동 정지
- 촬영 후 **미리보기 / 다시 찍기 / 저장**(한 줄 메모 + 날짜 변경 가능, 기본 오늘)
- 코덱 자동 감지 (`MediaRecorder.isTypeSupported`): WebM(VP9/VP8) 우선, 미지원 브라우저는 MP4 — 화면 상단 배지에 표시
- 카메라 권한 거부·카메라 없음 시 안내 + 다시 시도 버튼
- **앨범(파일 가져오기)**: `<input type="file" accept="video/*">`로 갤러리 영상 추가

### 2. 보관함 (달력)
- 월간 달력에 영상이 있는 날 썸네일 표시, 여러 개면 개수 배지, 자동 사진이 있으면 카메라 배지
- 날짜를 누르면 하루 상세 시트: 영상(여러 개 가능) · 자동 사진 크게 보기/개별 다운로드 · 메모 수정 · 개별 다운로드 · 삭제(페이지 내 확인, `confirm()` 미사용)
- 저장공간 사용량 표시(IndexedDB 용량 + `navigator.storage.estimate()`)와 백업 안내
- **가벼운 달력 조회 (v7)**: 달력 요약은 `date` 인덱스 커서로 한 건씩 읽어 `{ id, date, durationSec, photoCount, thumb, byteSize }` 메타데이터만 집계한다(영상 blob 을 한꺼번에 메모리에 올리지 않음). 용량 표시도 이 요약을 그대로 재사용해 `getAllClips()` 를 두 번 부르지 않는다. 이어붙이기 기간 조회도 `date` 인덱스 범위(`IDBKeyRange.bound(start, end)`)로 해당 기간만 읽고, 탭을 떠나면 썸네일 object URL 을 해제한다

### 3. 이어붙이기 (릴)
- 기간: `이번 달` / `최근 30일` / `올해` / `전체` / `직접 선택(시작~종료일)`
- `날짜 자막 표시(YYYY.MM.DD)` 켜기/끄기, 합본 비율 `9:16` / `16:9`
- **클립 선택 (v5)**: 기간을 불러오면 전부 선택 상태. 썸네일을 누르면 선택/해제(선택: 주황 테두리+✓ 배지, 해제: 흐리게+빈 원 배지). 스트립 위 한 줄 버튼 `전체 선택` / `전체 해제` / `날짜별 1개씩`(날짜마다 가장 최근 클립 1개만) · 요약은 `선택 2 / 3개 · 총 6초` 처럼 선택 합계 표시, 0개면 `이어보기`·`합본 영상 저장` 비활성화. **이어보기와 합본 저장은 선택된 클립만 시간순으로 사용**
- **날짜별 그룹 (v10)**: 클립 목록을 날짜(`YYYY-MM-DD`)별 섹션으로 나눠 보여 준다 — 오름차순(12.25 → 12.26). 각 그룹 헤더는 `12.25 (금)` + 우측 배지 `✓ 3/3 · 8초`(그 날 선택 수 / 전체 수 · 선택 길이, 다 골랐으면 ✓), 헤더를 누르면 **그 날 클립 전체 선택/해제** 토글. 카드 하단 라벨은 중복되는 날짜 대신 클립 길이를 표시하고, 그룹 안은 52px 썸네일을 6열 자동 줄바꿈 그리드로 배치한다. `이어보기` / `합본 영상 저장` 버튼은 그룹 목록 위로 올려 날짜가 늘어나도 항상 보이게 했다. 데이터 모델(IndexedDB) 변경 없음 — 순수 UI 그룹핑
- **연속 이어보기 플레이어**: 시간순으로 자동 연결 재생, 날짜 자막 오버레이 + 진행 바 + 일시정지
- **합본 영상 저장**: 클립을 순서대로 오프스크린 `<canvas>`에 그리고 `canvas.captureStream()` + `MediaRecorder`로 실시간 녹화 → 진행률 표시 → `.webm`/`.mp4` 다운로드
  - 오디오는 Web Audio(`MediaElementAudioSourceNode`)로 합쳐 시도하고, 실패하거나 무음 클립이면 조용히 영상만 저장

## PWA
- `manifest.json`: 이름 `하루 3초`, `display: standalone`, `orientation: any`(v8 — v7까지는 `portrait` 이라 설치형 PWA 가 세로로 고정됐다), 192/512(마스커블 포함) PNG 아이콘
- `sw.js`: cache-first, 버전 캐시(`dayclip-v10`) — 페이지 로드 때 `registration.update()` 로 즉시 업데이트 확인, 새 SW 가 제어권을 잡으면 `app.js` 의 `controllerchange` 핸들러가 한 번만 새로고침(SW `activate` 의 중복 `clients.navigate` 제거), 첫 로드 후 완전 오프라인
- 모바일 우선 UI: Pretendard/시스템 한글 산세리프, 라이트/다크 테마(`prefers-color-scheme`), 하단 3탭 바(`촬영 · 보관함 · 이어붙이기`), `env(safe-area-inset-bottom)` 대응, 터치 영역 44px 이상

## 파일 구성
```
index.html      화면 마크업 (3탭 + 미리보기/상세 시트 + 라이트박스)
styles.css      스타일 (라이트/다크)
app.js          촬영·달력·이어붙이기·합본 내보내기 로직
db.js           IndexedDB 래퍼 (clips 스토어, date 인덱스)
manifest.json   PWA 매니페스트
sw.js           오프라인 캐시 서비스 워커
icons/          앱 아이콘 (Pillow로 생성)
.nojekyll       GitHub Pages Jekyll 비활성화
```

## 데이터 모델 (IndexedDB `dayclip` / store `clips`)
| 필드 | 설명 |
|---|---|
| `id` | UUID |
| `date` | `YYYY-MM-DD` (사용자 지정 가능) |
| `createdAt` | ISO 시각 |
| `memo` | 한 줄 메모 |
| `blob`, `mime` | 영상 Blob과 MIME |
| `duration` | 초 (1~5, 가져온 영상은 실제 길이) |
| `aspect` | 실제 비율 라벨 (예: `9:16`, `16:9`, `4:3`) |
| `width`, `height` | 저장된 영상의 실제 가로×세로 픽셀 (원본 모드에서는 카메라 원본 그대로) |
| `photos` | 자동 사진 배열 `{ blob, label, text, at }` |
| `thumb` | 달력·릴 목록용 JPEG 썸네일 |
| `source` | `camera` 또는 `import` |

## 브라우저 지원 · 한계
- **Android Chrome / Samsung Internet (Galaxy Fold 등)**: 카메라 녹화 WebM(VP9→VP8), 합본 WebM. 가장 매끄럽습니다.
- **iOS Safari 15+**: 카메라 녹화·합본 모두 **MP4**(`video/mp4`)로 자동 전환됩니다. 다운로드는 `<a download>` 대신 공유 시트가 열려 ‘비디오 저장’으로 사진 앱에 넣습니다. iOS는 WebM 재생이 안 되므로 외부에서 가져온 WebM 파일은 재생되지 않을 수 있습니다.
- 카메라·마이크는 HTTPS(또는 localhost)에서만 열립니다. GitHub Pages는 HTTPS입니다.
- `IndexedDB`는 브라우저/기기별로 분리됩니다. **기기를 바꾸거나 브라우저 데이터를 지우면 기록이 사라지므로**, 소중한 영상은 보관함에서 개별 다운로드로 백업하세요. (클라우드 동기화·계정 없음)
- 합본 내보내기는 실시간 녹화라 클립 길이의 합만큼 시간이 걸립니다.
- MediaRecorder로 만든 WebM은 길이 메타데이터가 없을 수 있어, 일부 플레이어에서 총 길이가 ∞로 표시될 수 있습니다(재생·저장은 정상). 길이 표시가 꼭 필요하면 MP4를 쓰는 iOS Safari나 외부 변환 도구를 이용하세요.
- HEVC(아이폰 .mov 원본 등)처럼 브라우저가 디코딩하지 못하는 코덱은 가져오기가 거부됩니다.

## 개인정보
- 서버 업로드 없음 · 분석/추적 없음 · 외부 CDN/폰트/스크립트 없음
- Service Worker는 같은 출처(same-origin) 정적 파일만 캐시합니다.
