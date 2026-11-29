# React 코드 zip 내보내기

사용자가 요소를 고르고 **React 코드**를 누르면 TSX·CSS 초안이 코드 창에 나오고, **zip 받기**로 프로젝트에 넣을 파일 묶음을 받는다. 화면 TSX·CSS와 `export-manifest.json`은 늘 들어가고, 필요하면 `fonts.css`(글자에 글꼴이 있을 때), `tokens.css`(토큰이나 글자 변수가 있을 때), `components/`와 `components/index.ts`(컴포넌트가 있을 때), `assets/`(그림과 내보내기가 만든 일러스트 SVG)가 더해진다. TS·TSX 파일은 `// Canvas Studio가 만든 파일입니다…`, CSS는 `/* … */` 머리말로 시작한다.

## Sub-features

- `code-open` 요소를 고르면 React 코드 버튼이 켜지고 코드 창이 열린다(제목 `<이름>.tsx · <이름>.css`).
- `code-tabs` 파일 이름 탭 전환, `TSX 복사`/`CSS 복사`, `TSX·CSS 다운로드`(두 파일을 따로 내려받음).
- `code-zip` zip 받기가 나눈 파일 묶음을 내려주고 상태 표시줄에 `zip을 받았습니다(파일 N개).`를 보여 준다.
- `code-zip-assets` 그림이 든 요소는 zip에 `assets/` 그림이 들어간다(샘플 문서에는 그림이 없어 여정에서 다루지 않음).
- `code-delta` zip을 받으면 대응표가 localStorage `canvas-studio-manifest:<문서 이름>:<루트 id>`에 남고, 같은 창에 곧바로 **변경분 zip (N개 파일)** 버튼이 생긴다(N은 바뀐 파일과 새 그림 수, 바뀐 게 없으면 0). 누르면 `<이름>-changes.zip`에 바뀐 파일·새 그림·대응표만 담고 `변경분 zip을 받았습니다(파일 N개).`를 보여 준다. 새 컨텍스트에서 도는 여정은 이 버튼을 보지 않는다.
- `code-role` 오른쪽 디자인 패널의 **웹 역할**(`getByLabel('웹 역할')`, 기본 `자동(레이어 이름으로)`과 역할 12개)이 내보낼 태그를 정한다. 예: 샘플의 `Description`을 `button`으로 바꾸면 TSX가 `<button className="landing-page__description" type="button">`이 된다(속성 순서는 className이 먼저다).

## How to get to it (user POV)

- 왼쪽 레이어 목록이나 캔버스에서 요소 선택 → 위쪽 **React 코드** → 코드 창 아래 **zip 받기**. 속성 패널의 `React 컴포넌트 보기 →`와 코드 탭의 링크로도 코드 창이 열린다.
- 오른쪽 패널 **코드** 탭은 선택 요소의 CSS 검사 창이다(zip과 다름).

## Driving it with run.mjs

Preconditions:

- `doctor.mjs`가 `FAIL` 없이 끝난다.
- 첫 화면이 샘플 문서다(새 컨텍스트라 항상 그렇다).

- **실행.** `node .claude/skills/verify-canvas-studio/harness/run.mjs code-zip`.
- **선택.** 레이어 목록의 `Landing page` 행을 누른다. React 코드 버튼이 켜진다.
- **코드 창.** React 코드를 누르면 `.code-modal`이 열리고 제목이 `LandingPage.tsx · LandingPage.css`. 스크린샷 `01-code-modal.png`.
- **zip 받기.** zip 받기를 누르면 `LandingPage.zip`이 내려온다. 항목에 `.tsx`와 `.css`가 있고, TSX에 `Design starts here`가 있다. 상태 표시줄 파일 수가 zip 항목 수와 같다.
- **증거.** `download-LandingPage.zip`, `zip-entries.json`, `02-after-zip.png`, `summary.json`.

## Gotchas

- 요소를 하나만 골라야 React 코드 버튼이 켜진다(아무것도 안 고르거나 둘 이상 고르면 꺼져 있다). 선택 상태를 먼저 확인한다.
- 코드 창 바깥을 누르면 창이 닫힌다. zip 받기 전에 다른 곳을 누르지 않는다.
- 컴포넌트·variant가 있는 문서는 zip에 `components/`와 `components/index.ts`가 더 생긴다. `tokens.css`·`fonts.css`는 컴포넌트가 아니라 토큰·글꼴에 따라 생긴다. 샘플 문서의 zip은 `LandingPage.tsx`·`LandingPage.css`·`export-manifest.json` 세 파일이다(2026-11-29 확인).
- 앱의 zip은 무압축(저장 방식)이라 `zipEntries`로 바로 글자를 읽을 수 있다. 압축 방식이 바뀌면 `text`가 `null`이 되어 글자 확인이 실패한다. `text`는 그림 바이트도 UTF-8 글자로 바꾸므로, zip을 풀어 빌드해 보려면 그림은 바이트 그대로 꺼내야 한다.
- 디자인이 쓰는 그림이 저장소(IndexedDB)에 없으면(예: ZIP 없는 예전 형식 .fig) 코드는 그 그림을 import하지 않는다. `img` 대신 `role="img"` 상자를 내고 배경을 체크무늬로 채우며, 상태 표시줄에 `그림 N개는 저장소에 없어 빈 자리로 냈습니다.`가 붙는다. 2026-11-24 `test/web-urban-riders.fig`의 Search 두 화면(`1:95`, `1:117`)으로 받은 zip이 strict `tsc`와 esbuild 빌드를 통과하는 것을 확인했다.
