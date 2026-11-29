# 내보낸 코드 품질 측정

퍼블리셔와 개발자가 Figma 디자인을 Canvas Studio로 받아 웹 화면 코드로 쓸 때의 품질을 숫자로 잰다. `test/`(또는 `VERIFY_FIG_DIR`)의 `.fig` 프레임마다 실제 앱 흐름으로 React zip을 받아 빌드하고, 화면 폭별 배치와 태그, 편집기 대비 픽셀 차이를 재서 [역할별 만족도 개선 계획](../../../../doc/계획_역할별만족도_20261124.md)의 목표와 비교한다.

## Sub-features

- `eq-flow` 프레임마다 열기 → 가져오기(node-id) → React 코드 → zip 받기를 앱에서 그대로 한다. 가져오기 창 목록의 프레임을 모두 돈다.
- `eq-build` 받은 zip을 바이트 그대로 풀어 strict `tsc`(앱과 같은 설정)와 esbuild로 빌드한다. 패키지는 `app/node_modules`를 빌려 쓴다.
- `eq-layout` 1440·768·375px에서 화면 밖 요소 수와 비율, 글자 넘침 수(줄 상자 기준 `textOverflow`, 예전 scroll 기준 `textOverflowScroll`), 가로 스크롤 폭, 태그 수(`h1`~`h3`, `input`, `textarea`, `button`, `a`, `img`, `nav`, `header`, `footer`)를 잰다.
- `eq-pixel` 디자인 폭으로 띄운 내보낸 화면과 편집기 100% 화면(DOM 렌더러)의 픽셀 차이(채널 차이 32 초과 비율)와 차이 이미지를 남긴다.
- `eq-targets` 목표 표로 달성·미달·측정 안 됨을 판정한다. 목표 미달은 여정 실패가 아니다. 여정이 실패하는 경우는 측정을 끝내지 못한 프레임, 프레임 목록을 못 읽음, 잰 프레임이 0개, 편집기·페이지 콘솔 오류나 4xx/5xx 응답(`/favicon.ico` 404 제외)이다.

## How to get to it (user POV)

- 퍼블리셔가 하는 일과 같다. 위쪽 **열기** → `.fig` → 가져오기 창에서 프레임 → **가져오기** → 보고서 **닫기** → **React 코드** → **zip 받기** → 압축을 풀어 프로젝트에서 빌드하고 화면 폭을 바꿔 본다.

## Driving it with run.mjs

Preconditions:

- `doctor.mjs`가 `FAIL` 없이 끝난다.
- `test/`에 `.fig`가 있다(`*.fig`는 Git 제외라 각자 둔다. 목록과 출처는 [fig-import.md](./fig-import.md)).
- `app/node_modules`가 설치되어 있다(typescript, esbuild, react를 빌려 쓴다).

- **실행.** `node .claude/skills/verify-canvas-studio/harness/run.mjs export-quality`. 일부만 재려면 `VERIFY_FIG_ONLY="urban-riders.fig#1:2"`처럼 프레임 키(`파일#node-id`) 일부를 준다. 폴더는 `VERIFY_FIG_DIR`로 바꾼다.
- **프레임마다.** `<증거>/<파일_node-id>/`에 zip, 푼 `src/`, `dist/`, `editor.png`, `export-1440.png`·`export-768.png`·`export-375.png`, `export-design.png`, `diff.png`, `metrics.json`이 생긴다.
- **전체.** `<증거>/metrics.json`(프레임별 지표)과 `<증거>/targets.json`(목표 판정), 콘솔 끝에 `결과: N/M 목표 달성`.

**목표** (계획 Appendix D의 9개 중 내보낸 코드로 잴 수 있는 6개. Login `input`/`button`, 수정본 비교, 자동 저장 한도는 이 여정이 재지 않는다. 코드는 `harness/quality-metrics.mjs`의 `TARGETS`)

| 목표 | 대상 프레임 | 기준 |
|---|---|---|
| 375px 화면 밖 요소 비율 | 포트폴리오, Urban Login·Create account·Search `1:95` | 5% 이하 |
| strict tsc와 빌드 | 모든 프레임 | 성공 |
| 편집기 대비 픽셀 차이 | 위 네 화면과 버거 | 3% 이하 |
| 1440px 글자 넘침 | 버거 | 0 |
| 화면당 `h1` | 모든 프레임 | 1 이하 |
| TSX 줄 수 | Urban MacBook Pro `1:364` | 300 이하 |

**기준값.**

| 프레임 | PR-1 전 (`main` `a52e7c0`) 375 / 768px 밖 | PR-1 뒤 375 / 768px 밖 | 1440px 픽셀 차이 전 → 뒤 |
|---|---|---|---|
| 버거 | 29/29 · 26/29 | 7/33 · 7/33 | 4.4 → 5.0% |
| 포트폴리오 | 114/136 · 75/136 | 4/155 · 4/155 | 6.8 → 6.9% |
| Urban Login | 39/45 · 17/45 | 0/50 · 0/50 | 0.9 → 0.9% |
| Urban Create account | 45/48 · 24/48 | 0/52 · 0/52 | 1.0 → 1.0% |
| Urban Search `1:95` | 17/22 · 7/22 | 0/25 · 0/25 | 0.3 → 0.3% |

9개 프레임 모두 빌드 성공. 포트폴리오 `h1` 9개, MacBook TSX 4,944줄(PR-1 뒤 5,4xx줄, 흐름 묶음 때문). PR-1에서 화면 밖 요소의 정의를 바꿨다(SVG 안쪽 도형은 세지 않는다). 처음 기록한 값(버거 31/31, 포트폴리오 125/156, Login 49/55)은 옛 정의다.

PR-2(큰 일러스트를 SVG 파일 하나와 `img`로) 뒤 Urban MacBook Pro `1:364`는 TSX 5,4xx → 64줄, CSS 10KB, 375px 밖 2,415/4,777 → 1/27, 1440px 픽셀 차이 2.5 → 1.9%다. zip에 `assets/illustration*.svg` 5개가 생기고 빌드한 `main.js`는 1.35MB → 145KB다. 다른 8개 프레임의 지표와 TSX는 PR-1과 같다. 목표는 6개 중 3개 달성(375px 화면 밖, 빌드, MacBook TSX). 픽셀 차이(포트폴리오 6.9%, 버거 5.0%), 버거 글자 넘침(9), 포트폴리오 `h1`(9)은 미달이다.

PR-3(레이어 역할과 화면당 `h1` 하나) 뒤 모든 프레임의 `h1`이 1개 이하다. 포트폴리오는 `h1` 9개 → `h1` 1·`h2` 1·`h3` 2·`h4` 13이다(`h4`는 TSX에서 센 값, 하네스는 `h1`~`h3`만 센다). 제목 단계 말고는 9개 프레임의 TSX, CSS, 지표가 PR-2와 같다. 목표는 6개 중 4개 달성이다.

PR-5(글꼴·이름) 뒤 목표는 6개 중 5개 달성이다. 1440px 글자 넘침은 9개 프레임 모두 0(줄 상자 기준), 버거 픽셀 차이 5.0 → 3.4%, 포트폴리오 6.9 → 6.3%다. 버거 props는 `t0`·`rs15012` → `title`·`price`, 그림은 `213f8d….png` → `burger-photoroom-1-213f8d.png`이다. 남은 미달은 픽셀 차이(버거 3.4%, 포트폴리오 6.3%)다.

PR-4(상태 variant와 프로토타입 연결) 뒤에도 9개 프레임의 TSX·CSS는 PR-3과 바이트가 같다. `test/`의 샘플에는 상태 variant 세트와 클릭 연결이 없어서다. 그 동작은 `.verify-evidence/swarm-PR-4/pr4-fixture.json`처럼 문서를 만들어 열고 내보낸 화면을 빌드해 마우스·키보드로 확인한다.

2026-11-29 `main`(`8b0017e`)에서 다시 잰 값: 목표 6개 중 5개 그대로, 남은 미달은 픽셀 차이(버거 3.4%, 포트폴리오 6.3%). PR-6이 생성 파일 머리말을 붙여 MacBook `1:364`는 TSX 66줄·CSS 11KB다. 포트폴리오 375px 밖은 5/155(3.2%), 768px 4/155다.

## Gotchas

- PR-5부터 내보낸 화면은 `fonts.css`로 Google Fonts를 불러온다. 측정에 네트워크(fonts.googleapis.com)가 필요하고, 막히면 대체 글꼴로 재서 픽셀 차이와 글자 넘침이 커진다. 표에 없는 글꼴(Pretendard 등)은 여전히 대체 글꼴이다.
- 글자 넘침은 줄 상자로 잰다. 가로로 넘치거나(마지막 글자 뒤 자간은 뺀다) 줄 수 × 줄 높이가 상자보다 크면 넘침이다. `scrollHeight` 기준은 줄 높이 100%인 글꼴의 위아래 여유(Lilita One 25px은 29px)와 CSS가 마지막 글자 뒤에 더하는 자간(Developer 33px)을 넘침으로 세는데, 둘 다 줄이 상자에 들어가도 생기고 Figma도 같게 그린다. 예전 수는 `textOverflowScroll`에 남는다(PR-5 뒤 버거 1, 포트폴리오 5).
- 편집기 화면은 DOM 렌더러로 찍는다. 글꼴이 없으면 편집기는 글리프 윤곽으로 그리므로 Figma 모양에 가깝고, 내보낸 화면과의 차이는 대부분 글자다.
- 화면 밖 요소는 폭이 있는 요소 중 오른쪽이 화면 폭을 넘거나 왼쪽이 0보다 작은 것이다. 루트가 `overflow: hidden`이라 가로 스크롤이 없어도 잘린 요소가 많을 수 있다.
- 프레임 키의 node-id가 파일마다 겹친다(`#1:2`는 버거와 Urban 모두에 있다). `VERIFY_FIG_ONLY`에는 파일 이름을 함께 준다.
- 전체 실행(9개 프레임)은 2026-11-29 이 PC에서 약 25초다(프레임 시간 합 23초). PR-2 뒤로 MacBook 화면이 일러스트 SVG로 줄어, 가장 큰 프레임은 Urban Search `1:117`(1440px 요소 254개)이고 가장 오래 걸리는 프레임은 `coloradjusted`(약 4초)다. 처음 기록(2026-11-24)은 중앙값 32초, 요소 4,302개 프레임이 약 10초였다. 일부만 잴 때 대상이 빠진 목표는 `측정 안 됨`이다.
- 같은 코드에서 세 번 돌린 지표는 모두 같았다. 기다림은 고정 시간이 아니라 조건(글꼴 준비, 두 프레임, 코드 창의 그림 확장자)으로 한다. 고정 대기를 다시 넣으면 실행 시간이 두 배가 된다(처음 버전 75초).
- 일러스트 SVG는 내보내기가 만든 파일이라 `state.assets`(zip 받기가 IndexedDB에서 읽는 목록)에 없다. 키가 `generated:`로 시작하고 zip의 `assets/`에 바로 들어간다. 일러스트로 볼지는 `findIllustrations`가 정한다(도형 20개 이상, 짧은 변 48px 이상, 글자·그림 채우기·인스턴스·인터랙션·오토 레이아웃·회전이 없는 가장 바깥 묶음).
- 배경이 투명한 프레임(OpenFigs 아이콘)은 편집기 캔버스 색이 비쳐 픽셀 차이가 65%로 나왔다. 편집기 화면은 캔버스를 흰색으로 바꿔 찍는다.
