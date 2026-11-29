# 저장 뒤 새로 고침

사용자가 문서를 고치면 브라우저에 자동 저장되어 새로 고침해도 그대로 열리고, **JSON 저장**으로 받은 파일은 다시 열 수 있다.

## Sub-features

- `persist-autosave` 편집이 IndexedDB `canvas-studio-docs`(저장소 `docs`, 키 `canvas-studio-v1`)에 저장되고 새로 고침 뒤 다시 읽힌다. IndexedDB를 쓸 수 없는 브라우저에서는 알림과 함께 localStorage `canvas-studio-v1`에 저장한다.
- `persist-json-save` JSON 저장이 `<문서 이름>.json`(이름이 비면 `design.json`)을 내려준다(version·pages가 있는 문서, 그림이 있으면 base64 `assets`도 담는다).
- `persist-reopen` 내려받은 JSON을 열기로 다시 열 수 있다.
- `persist-recovery` 자동 저장본을 못 읽으면 복구본 목록(키 `canvas-studio-v1.recovery`, 원문들의 JSON 배열. 예전 버전이 남긴 원문 하나도 첫 항목으로 읽는다)에 더하고 샘플로 시작한다. 상태 표시줄에 `복구본 다운로드`(여럿이면 `(N개)`, zip 하나)가 뜬다(여정 없음, `app/tests/storage.test.ts`가 다룬다. 실제 앱에서는 IndexedDB `docs`의 `canvas-studio-v1`에 깨진 글자를 넣고 새로 고치면 알림과 `복구본 다운로드`가 뜨고, 받은 `canvas-studio-recovery.json`이 넣은 글자와 같다). 복구본이 여럿이면 `canvas-studio-recovery.zip`(`canvas-studio-recovery-N.json`)으로 받는다. 목록은 지우지 않으므로 새로 고칠 때마다 버튼이 다시 뜬다.
- `persist-migrate` 예전 버전이 localStorage에 남긴 저장본은 처음 실행 때 IndexedDB로 옮기고 localStorage에서 지운다. IndexedDB에 이미 다른 저장본이 있으면 복구본 목록에 더한다. 모든 쓰기가 끝난 뒤에만, 그리고 그 사이 다른 탭이 값을 바꾸지 않았을 때만 localStorage를 지운다. 중간에 IndexedDB가 실패하면 localStorage는 그대로이고 localStorage로 물러난다.

## How to get to it (user POV)

- 위쪽 `문서 이름` 입력란이나 캔버스에서 편집 → 자동 저장(상단 점이 "자동 저장됨").
- 위쪽 **JSON 저장** 버튼.
- 브라우저 새로 고침.

## Driving it with run.mjs

Preconditions:

- `doctor.mjs`가 `FAIL` 없이 끝난다.

- **실행.** `node .claude/skills/verify-canvas-studio/harness/run.mjs reload-persist`.
- **편집.** `문서 이름`을 `persist-<시각>`으로 바꾼다. 스크린샷 `01-renamed.png`.
- **JSON 저장.** JSON 저장을 누르면 `persist-<시각>.json`이 내려온다. 파일의 `name`이 바꾼 이름이고 `version`(숫자)과 `pages`(배열)가 있다.
- **새로 고침.** 자동 저장본에 바꾼 이름이 들어갔는지(최대 5초 기다림) 확인한 뒤 페이지를 새로 고친다. `문서 이름`이 그대로이고 `Landing page` 행이 있다. 스크린샷 `02-after-reload.png`.
- **다시 열기.** 이름을 `reset-before-reopen`으로 바꾼 뒤 내려받은 JSON을 열기로 연다. `문서 이름`이 `persist-<시각>`으로 돌아온다. 스크린샷 `03-reopened-download.png`.
- **증거.** `download-persist-<시각>.json`, 스크린샷 3장, `summary.json`.

## Gotchas

- 드래그 중에는 자동 저장을 미룬다(드래그가 끝날 때 한 번). 드래그로 편집했으면 포인터를 놓은 뒤 저장본을 확인한다.
- 자동 저장본은 IndexedDB라 20MB 문서도 저장된다(2026-11-29 PR-7 검증 때 손으로 만든 20.7MB·8549개 요소 문서로 확인, 저장 약 1초. 이 크기를 재현하는 스크립트는 저장소에 없다). `자동 저장 공간이 부족합니다…`는 저장이 실패하면 뜬다. 보통은 localStorage로 물러나 약 5MB를 넘은 경우지만, IndexedDB 쓰기가 실패해도 같은 문구다. IndexedDB가 실패하고 `window.localStorage`도 읽을 수 없으면 저장소가 없는 상태가 되어 `이 브라우저는 저장소를 막아 자동 저장하지 않습니다…`를 띄우고 편집은 된다.
- 저장본은 `readAutosave(page)`(`harness/lib.mjs`)로 읽는다. IndexedDB를 먼저, 없으면 localStorage를 보므로 예전 앱(trunk)에도 같은 여정을 돌릴 수 있다.
- 자동 저장은 비동기다. 저장 중에 들어온 편집은 기다렸다가 마지막 문서 하나만 쓴다. 이름을 바꾼 직후 저장본을 읽으면 아직 이전 값일 수 있으니 기다리며 다시 읽는다.
- 공유 파일을 열어 둔 동안에는 로컬 자동 저장본에 쓰지 않는다. 새로 고치면 공유 전 로컬 문서가 열린다. **파일 닫기(로컬로)**를 누르면 화면의 공유 문서가 그때부터 로컬 문서로 저장된다.
- 새 컨텍스트는 저장소가 비어 있으므로 이 여정 안에서만 새로 고침을 검증할 수 있다. 다른 여정의 저장본에 기대지 않는다.
