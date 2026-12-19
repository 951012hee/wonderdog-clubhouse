# WONDERDOG CLUBHOUSE

원더독 크루의 아지트 팬사이트. 방 일러스트(`assets/background.webp`) 위에 사물 이미지를 1920×1080 좌표(`assets/layout.json`)로 올리고, 사물을 누르면 카메라가 다가가 각 메뉴가 열립니다.

- `index.html` — 화면·동작 전부 (한 파일)
- `assets/` — 배경, 사물, 마스크, 케이크, 네온 층
- `vercel.json` — `/api/*` 요청을 이전 원더독 사이트(wonderdog-crew.vercel.app)의 서버로 넘깁니다. 일정·멤버·관리자 비밀번호·랭킹·방송 상태는 그 서버가 관리합니다.

정적 사이트라 빌드 과정이 없습니다. 이 저장소에 push하면 Vercel이 바로 배포합니다.
