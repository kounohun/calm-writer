# 여백 (Calm Writer)

눈이 편안한 개인용 글쓰기 에디터입니다. Windows 데스크톱(Tauri 2.0)과 iPad PWA(Safari 홈 화면 추가)에서 동일한 인터페이스로 작동합니다.

## 주요 기능

- **고딕 전용 타이포그래피**: `Pretendard` 산세리프 서체, 기본 19px 본문(`16px`–`24px` 조절), `line-height: 1.85`, 최대 폭 `680px` 중앙 정렬
- **눈이 편안한 컬러 팔레트**: 웜 스톤(`#F5F3EE`) · 소프트 차콜(`#1E1F22`) — 원색 `#FFFFFF`/`#000000` 미사용
- **시간대별 자동 테마 전환**: 기본 `07:00–19:00` 웜 스톤 / `19:00–07:00` 소프트 차콜 (매분 자동 반영, `Aa` 설정에서 시작 시각 변경 가능, 상단에서 `자동` / `웜 스톤` / `소프트 차콜` 즉시 전환)
- **즉시 자동저장**: 입력 후 ~400ms 디바운스 자동저장(IndexedDB + 로컬 백업), Tauri 데스크톱에서 로컬 `.txt`/`.md` 파일 연결 시 디스크 직접 자동저장
- **집중 모드 및 문서 목록**: 좌측 `내 문서` 사이드바, `+ 새 글`(`Ctrl/Cmd+N`), `☰ 목록` 접기(`Ctrl/Cmd+\`), 인라인 삭제 확인
- **파일 입출력 및 실시간 글자 수**: `.txt`/`.md` 열기·드래그 앤 드롭·내보내기(`Ctrl/Cmd+S`), 하단 `공백 포함 N자 · 공백 제외 M자`
- **iPadOS PWA 오프라인 지원**: `manifest.webmanifest`, Apple Touch 아이콘, Safe-Area 대응, Service Worker 오프라인 캐싱

## 로컬 실행 및 프리뷰

```bash
npm install
npm run dev      # 개발 서버 (http://localhost:1420)
npm run build    # 타입 검사 + 프로덕션 빌드 (dist/)
npm run preview  # 프로덕션 빌드 프리뷰 (http://localhost:4173)
npm test         # 단위 테스트
```

## iPad 홈 화면에 추가하기 (PWA)

1. `npm run build`로 생성된 `dist/` 폴더를 HTTPS 정적 호스팅(Cloudflare Pages, Vercel, Netlify, GitHub Pages 등)에 배포합니다.
2. iPad Safari에서 배포된 URL을 엽니다.
3. 상단 **공유(□↑) 버튼 → 홈 화면에 추가**를 선택합니다.
4. 이후 홈 화면의 **여백** 아이콘으로 실행하면 주소창 없는 전체 화면 앱으로 동작하며, 오프라인에서도 작성 및 자동저장이 유지됩니다.

## Windows 데스크톱 앱 빌드 (Tauri 2.0)

사전 요구 사항:
- Node.js 18+
- Rust (`rustup` / `rustc` / `cargo`)
- Visual Studio C++ Build Tools (MSVC)
- Microsoft Edge WebView2 Runtime (Windows 11 기본 포함)

```bash
npm run tauri build
```

빌드가 완료되면 `src-tauri/target/release/` 및 `src-tauri/target/release/bundle/`에 실행 파일과 설치 프로그램(`.exe` / `.msi`)이 생성됩니다.
