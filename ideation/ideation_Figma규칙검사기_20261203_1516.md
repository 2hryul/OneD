# Ideation — Figma → React 변환 규칙 검사기 (HTML)

## 요청
Figma REST JSON(`GET /files/:key/nodes` 결과, 예: `test\new_test\metadata\`)을 담은 소스 폴더를 고르면,
변환 전에 지켜야 할 디자인 규칙 6개를 AI 없이 판정해 보여 주고, 사람이 봐야 하는 항목을 함께 내고, 결과를 md로 내려받는 단일 HTML 페이지.

## 검사 규칙 (판정 근거 = JSON 필드·이름 정규식·구조 비교)
| # | 규칙 | 근거 필드 |
|---|---|---|
| R1 | 레이아웃은 Auto Layout | `layoutMode`, `layoutPositioning` |
| R2 | 디자인 시스템 컴포넌트는 인스턴스로 | `type`, `componentId`, 구조 지문(타입·레이아웃·자식 구조 해시) |
| R3 | 색·글꼴·간격은 Variables/Styles | `boundVariables`, `styles`, 칠 안 `boundVariables.color` |
| R4 | 레이어·컴포넌트 이름 규칙 | 이름 정규식(도구 기본 이름, 코드 이름 형식) |
| R5 | 상태는 Variant로 | `COMPONENT_SET` 소속 여부, 상태 단어, `componentPropertyDefinitions` |
| R6 | 숨김·빈 레이어 정리 | `visible`, `componentPropertyReferences.visible`, 자식·칠·선 유무 |

## 구현 방안 비교
| 방안 | 장점 | 단점 |
|---|---|---|
| A. 단일 HTML + 브라우저 File API(폴더 선택) | 설치 없음, 폐쇄망 PC의 Edge에서 바로 실행, 파일이 밖으로 나가지 않음 | 수백 MB 폴더는 메모리 부담(현재 입력은 약 4MB) |
| B. Python CLI + HTML 보고서 | CI에 넣기 쉬움 | 폐쇄망에 Python·실행 권한 필요, 화면에서 사람 검토 기록이 어려움 |
| C. 편집기(app) 안 기능 | 가져오기와 한 화면 | 앱 빌드·배포에 묶임, REST JSON은 앱 입력이 아님 |
→ **A 선택.** 같은 규칙 엔진을 나중에 CLI(B)로 옮길 수 있도록 엔진을 화면 코드와 분리된 순수 함수로 둔다.

## 최적 언어
- **JavaScript(브라우저 내장)** — 웹 UI, 설치 없음, Windows 11 Edge/Chrome 기본 지원.
- 빌드·인스톨러 불필요(파일 하나 복사). 장기 유지: 표준 DOM·File API만 사용.

## 제약사항과 극복
| 제약 | 극복 |
|---|---|
| 폐쇄망: CDN 불가 | 스킬 기본(Tailwind CDN) 대신 **CSS를 파일 안에 직접** 작성. 외부 요청 0건 |
| file://에서 fetch 불가 | `<input webkitdirectory>`·끌어 놓기로 읽음(File API) |
| 같은 노드가 여러 파일에 중복(screens.json과 screens/*.json) | 문서 루트 id로 한 번만 검사 |
| 인스턴스 안 노드는 컴포넌트 소관 | R1·R2 반복·R4·R6은 인스턴스 안을 건너뛰고, R3(override 직접값)만 본다 |
| 숨김 레이어 하위가 다른 규칙에 또 걸림 | 숨김 레이어는 R6에서만 세고 하위는 다른 규칙에서 제외 |
| Detach 표시가 REST JSON에 없음 | 이름 일치 + 구조 지문 일치로 판정, 많이 고친 사본은 놓칠 수 있음(한계 표시) |
| 레이어 이름에 HTML이 들어 있을 수 있음 | 화면 출력 시 모두 이스케이프 |
| "의도"는 스크립트가 판단 불가 | 사람 검토(REVIEW) 등급 + 고정 체크리스트, 체크·메모를 md에 포함 |

## 판정 등급
- FAIL(필수 위반, 규칙 불통과) / WARN(권고 위반) / REVIEW(사람 판단 필요)
- 규칙 판정: FAIL 0이면 통과. 전체: FAIL 있으면 불통과, 없고 REVIEW가 남으면 조건부, 모두 없으면 통과.
