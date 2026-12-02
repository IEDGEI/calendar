# 공유 캘린더 배포 안내

## 포함 파일

- `index.html`: 입장 화면, 달력, 모임 정보와 설정창
- `styles.css`: 화면 스타일과 모바일 레이아웃
- `theme.js`: 기본 다크 모드, 테마 전환 및 브라우저에 선택 저장
- `app.js`: 방 입장, 일정 입력, Supabase 연결과 실시간 동기화
- `sw.js`: 앱 파일 캐시
- `manifest.webmanifest`, `icon.svg`: 웹 앱 이름, 색상, 아이콘
- `robots.txt`, `sitemap.xml`: 검색엔진 안내
- `*.sql`: 백엔드 설정 및 단계별 마이그레이션 기록

## Supabase

방 제목 수정 기능은 프런트엔드 배포 전에 `room_title_migration.sql`을 Supabase SQL Editor에서
한 번 실행해야 합니다. 기존 날짜 설정 함수에 제목까지 함께 저장하는 함수를 추가합니다.
기존 방·참가자·일정은 삭제하지 않으며, 방 참가자만 수정할 수 있습니다.
이전 4개 인자 함수도 유지하므로 이미 열려 있는 구버전 화면과 호환됩니다.
새 패키지 설치는 필요하지 않습니다. 다른 SQL 파일은 과거 설정 기록이므로 재실행하지 마세요.

방 안의 **일정 설정 → 방 제목**에서 1~80자로 수정하고 **방 설정 저장**을 누릅니다.
실시간 연결 중인 참가자에게는 변경된 제목이 자동 반영됩니다. 연결이 중지된 경우 새로고침하면 반영됩니다.

## GitHub와 Render

GitHub 저장소: https://github.com/IEDGEI/calendar

운영 주소: https://calendar-6fch.onrender.com/

Render가 게시하는 디렉터리에 웹 파일들을 함께 올립니다.

```text
index.html
styles.css
theme.js
app.js
sw.js
manifest.webmanifest
icon.svg
robots.txt
sitemap.xml
```

특히 `index.html`, `styles.css`, `theme.js`, `app.js`를 함께 갱신해야 화면과 동작이 일치합니다.
저장소 루트에 올리는 구성이라면 Publish Directory는 `.`입니다.
현재 Render 설정과 자동 배포 여부는 대시보드에서 확인합니다.

## 로컬 확인

날짜를 왼쪽 위에 표시하는 이전의 둥근 타일 디자인을 복원했습니다. 가능·불가·범위 밖
문구를 표시하고, 일정 입력 완료 버튼은 참가자 카드 아래에 있습니다. 최종 약속일만
새 버전의 연도·큰 날짜·요일 표시를 유지합니다. 검토 기록은 `REHEARSAL.md`에 있습니다.
복원 전 파일과 화면은 `work/design-versions/stageshow-before-restore-2026-11-13/`에 보관했습니다.
`work/stageshow-reference/`는 디자인 참고 및 검사 전용이며 배포하지 않습니다.

처음 방문하면 다크 모드로 열립니다. 상단 해/달 버튼으로 전환하면 선택을 브라우저에
저장하고 다음 방문에도 적용합니다. 저장이 제한된 브라우저에서는 현재 방문 중 전환만 적용됩니다.

프로젝트 루트에서 실행합니다.

```sh
node work/serve-static.js
```

미리보기: http://127.0.0.1:8765/

```sh
node work/validate-output.js
node work/validate-v2.js
node work/check-theme.cjs
```

모든 앱 파일 참조는 상대경로이므로 프로젝트 폴더를 옮겨도 유지됩니다.
`outputs/`의 현재 파일이 수정 기준입니다. `work/build-production.js`와
`work/upgrade-secure-calendar.js`는 과거 버전 생성·변환용이므로 최신 UI를
배포하기 위해 다시 실행하지 않습니다.

## 검증 범위

### 실시간 동기화 보완 (2026-12-03)

- 늦게 끝난 전체 조회가 이미 수신한 실시간 변경을 덮어쓰지 않도록 응답 순서를 검사합니다.
- 연결·재연결 성공 시 최신 데이터를 한 번 조회해 끊긴 동안의 변경을 복구합니다.
- 방을 나가거나 바꾸면 이전 방의 응답·이벤트·예약 조회를 무시합니다.
- 저장 중인 내 날짜 선택은 복구 조회로 되돌리지 않습니다. 상시 폴링은 추가하지 않았습니다.
- `node work/check-realtime-races.cjs`: 지연 응답, 연결 공백, 방 전환, 중복 조회, 저장 중 선택 회귀 검사.
- `node work/probe-live-realtime.cjs --live --deployed`: 기존 확인용 방 `52R6C8`의 제목을 변경하는 운영 검증입니다.
  실제 실행할 때만 사용하며, 사용자 방은 수정하지 않습니다.

이번 UI의 브라우저 검증은 예시 데이터를 사용해 DB 접속을 차단한 상태로 수행했습니다.
운영 DB의 저장 및 실시간 동기화는 배포 후 서로 다른 브라우저에서 별도 확인합니다.

## 디자인 지침 출처

Unslop by Damir Sokolovsky (@heydamir), CC BY 4.0.
https://github.com/heydamir/unslop
