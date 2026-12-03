# Ideation: 검증에서 드러난 결함 보완 계획 (Figma 대체 수준으로)

- 작성: 2026-12-03 08:43
- 요청: "발견된 결함은 Figma를 100% 대체하도록 수정계획 수립해서 보완진행"

## 0. 범위에 대한 판단

이번 검증(new_test, MUI 링크, uswds·VNPL·Launch UI 실파일)에서 드러난 결함과 빈틈을 Figma와 같은 결과가 나오도록 메운다. "Figma 100% 대체"는 이 계획만으로는 달성되지 않는다. Figma에는 실시간 다중 편집, 변수 모드 전환, 스마트 애니메이트, 스크롤·고정 영역, 조건부 프로토타입, 개발 모드 등 이번 검증이 다루지 않은 기능이 많다. 이 문서는 **확인된 결함**을 우선순위대로 고치고, 남는 차이는 끝에 목록으로 남긴다.

## 1. 결함·빈틈 목록 (근거)

| ID | 구분 | 내용 | 근거 |
|---|---|---|---|
| G-1 | 우리 코드 | Figma 프로토타입 연결(interactions)을 `.fig`·REST 모두 가져오지 않는다 | `figmaImport.ts`·`figmaRest.ts`에 처리 없음. Launch UI `.fig`에 연결 50개(클릭 이동 8, URL 13, hover 상태 바꿈 47)가 있으나 가져온 문서에 0개 |
| G-2 | 우리 코드 | 가져오기가 프레임 하나만 문서로 만든다. 연결의 목적지 화면이 같이 들어오지 않아 연결이 성립하지 않는다 | `importFigNode(fig, rootId)` 단일 루트, `finishImport`가 문서를 통째로 바꾼다 |
| G-3 | 우리 코드 | 화면을 하나씩 내보내므로 화면끼리 이어지는 앱이 없다. `onNavigate`·`onOpenChange`·`onBack`을 받아 화면을 바꾸는 코드를 사용자가 직접 써야 한다 | `exportTsx(doc, page, selectedId)` 단일 화면 |
| G-4 | 우리 코드 | REST로 가져올 때 변수에 연결된 칠의 저장 색이 변수 값과 다르면 틀린 색이 나온다(D-8: Confirm 제목 흰색) | 같은 변수 `87:17`을 쓰는 칠 519개 중 518개가 남색, 1개만 흰색. REST 노드 응답에는 변수 값이 없다(변수 API는 Enterprise 전용) |
| G-5 | 우리 코드 | Figma 요청 한도 초과 안내가 초 단위 숫자로만 나온다(D-4) | "396,317초 뒤 다시 시도" |
| G-6 | 우리 코드 | 컴포넌트 안쪽 레이어(인스턴스 안 버튼)에 건 연결은 내보낼 곳이 없다 | `<Modal …/>` 한 줄로 나감. Launch UI 클릭 연결 21개는 모두 인스턴스 자체에 걸려 있어 이번 실파일에는 해당 사례가 없다 |
| G-7 | 원본 데이터 | new_test는 프로토타입 연결이 없고, 머리글 메뉴가 글자 하나, Confirm 제목 색이 변수와 다르다 | 검증 문서 `doc\검증_버튼메뉴동작_new_test_20261203.md` |

## 2. 방안 비교와 선택

### G-1 연결 가져오기
| 방안 | 내용 | 판단 |
|---|---|---|
| A | `.fig`(kiwi `prototypeInteractions`)와 REST(`interactions`)를 각각 모델로 바꾼다 | 변환 규칙이 두 벌 |
| B (선택) | REST `interactions`를 kiwi 모양으로 바꿔(`restToFig`) 변환 규칙은 `.fig` 하나로 둔다 | REST가 이미 kiwi 어댑터 구조라 일관된다 |

연결 종류 대응: 클릭·누름 → click, hover·mouse enter → mouse-enter, mouse leave → mouse-leave, 시간 지남 → after-delay. 동작: NAVIGATE·SWAP → navigate, OVERLAY → open-overlay, BACK → back, CLOSE → close-overlay, URL → open-url. variant 상태 바꿈(SWAP_STATE·CHANGE_TO)은 컴포넌트의 Hover·Pressed variant가 이미 CSS 상태로 나가므로 옮기지 않고 보고만 한다. 스크롤 이동(SCROLL_TO)은 모델이 없어 보고한다.

### G-2 여러 화면 가져오기
`importFigNodes(fig, rootIds)`를 새로 두고 `importFigNode`는 그 한 개짜리로 둔다. 루트들은 Figma 캔버스에서의 상대 위치를 유지한다. 목적지가 가져온 화면에 없으면 연결을 버리고 보고한다(목적지 이름 포함). 앱 가져오기 창은 프레임을 여러 개 고를 수 있게 하고, "연결된 화면 함께 가져오기"로 목적지를 자동으로 더한다.

### G-3 앱 내보내기
| 방안 | 내용 | 판단 |
|---|---|---|
| A | 화면마다 지금처럼 내보내고, 그 위에 화면 상태를 가진 `App.tsx`를 만들어 `onNavigate`·`onOpenChange`·`onBack`을 잇는다 | 화면 코드는 그대로라 기존 내보내기 품질·테스트를 그대로 쓴다 |
| B | 내보내기 엔진을 여러 루트용으로 고친다 | 범위가 크고 기존 출력이 바뀐다 |

A를 고른다. 화면별 폴더에 같은 컴포넌트가 중복되는 비용은 받아들이고 남는 차이 목록에 적는다.

### G-4 REST 변수 색
REST 응답 안에서 같은 변수 id에 묶인 칠의 색을 모아 가장 많은 색을 변수 값으로 본다. 다른 색을 가진 칠은 그 값으로 바꾸고 `variable-color-mismatch` 보고를 남긴다. 추정이므로 보고 문구에 "응답 안 다수 색으로 맞춤"을 적는다. `.fig`는 변수 값이 파일에 있어 이미 맞게 나온다.

### G-5 한도 안내
초를 "약 4일 14시간 뒤" 같은 사람이 읽는 시간으로 바꾼다.

### G-6 인스턴스 안쪽 연결
이번 실파일에 사례가 없어 이번 단계에서 하지 않는다. 사례가 생기면 인스턴스 안쪽 연결을 컴포넌트 클릭 prop으로 내보내는 방안을 검토한다.

## 3. 언어
TypeScript. 앱이 TypeScript·React이고 바꾸는 곳이 모두 앱 소스다. Windows 11 빌드·테스트는 기존 `npm run typecheck`·`npm test`·`npx vite build`로 된다.

## 4. 단계와 확인 (각 단계가 끝날 때 확인을 통과해야 다음 단계)

| 단계 | 내용 | 확인 |
|---|---|---|
| 1 | G-1 연결 가져오기 + G-2 여러 화면 가져오기(API) | 단위: kiwi·REST 연결 변환, 목적지 없음 보고. 실파일: Launch UI 연결 화면들을 함께 가져와 클릭 연결 수가 원본과 같음. 저장 왕복 |
| 2 | G-2 가져오기 창 여러 개 선택·연결 화면 함께 + G-3 앱 내보내기 | 단위: App.tsx 생성·컴파일. E2E: Launch UI 연결 화면을 가져와 앱으로 내보내고 Edge에서 눌러 화면이 바뀜 |
| 3 | G-4 REST 변수 색, G-5 한도 안내 | 단위: 다수 색 보정·보고, 시간 문구. new_test Confirm 제목이 남색으로 보임 |
| 4 | 전체 회귀 | `npm test`, 실파일(test\·Downloads·new_test), uswds E2E 픽셀 차이가 나빠지지 않음 |

## 5. 남는 차이 (이번 계획 밖)
- 인스턴스 안쪽 레이어 연결(G-6), 스크롤 이동, 스마트 애니메이트·전환 효과, 변수 모드 전환·조건부 연결
- 앱 내보내기의 컴포넌트 중복(화면별 폴더)
- REST 변수 값 자체(Enterprise 변수 API) 미사용
