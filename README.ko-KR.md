<p align="center">
  <img src="./public/icon.png" width="160" alt="MD Writer Logo" />
</p>

<h1 align="center">MD Writer</h1>

<p align="center">
  <strong>Tauri 2, Rust 도메인 코어, TipTap으로 만든 로컬 우선 Markdown 에디터</strong>
</p>

<p align="center">
  <a href="./README.md">English</a>
  ·
  <a href="./README.zh-CN.md">简体中文</a>
  ·
  <a href="./README.ja-JP.md">日本語</a>
  ·
  <a href="./README.ko-KR.md">한국어</a>
</p>

<p align="center">
  <a href="https://github.com/skillful2002/MD-Writer/releases">
    <img src="https://img.shields.io/github/v/release/skillful2002/MD-Writer?style=flat-square&color=blue" alt="Version" />
  </a>
  <a href="https://gitee.com/liuzhengguo/MD-Writer">
    <img src="https://img.shields.io/badge/Gitee-liuzhengguo-red?style=flat-square&logo=gitee" alt="Gitee" />
  </a>
  <a href="https://github.com/skillful2002/MD-Writer/blob/main/LICENSE">
    <img src="https://img.shields.io/badge/License-Apache--2.0-green?style=flat-square" alt="Apache-2.0" />
  </a>
</p>

## 주요 기능

- WYSIWYG 편집: TipTap / ProseMirror 기반으로 코드 블록, 표, 수식, Mermaid, Callout 등을 렌더링된 상태에서 편집할 수 있습니다.
- 로컬 우선 워크플로: 문서, 이미지, 워크스페이스는 기본적으로 모두 로컬에서 관리됩니다. AI를 켠 경우에도 필요한 대화 컨텍스트만 설정한 모델 API로 전송됩니다. 드롭한 이미지는 현재 문서 옆의 `.images/` 폴더에 저장됩니다.
- 이미지 베드(선택): 설정에서 업로드 대상을 구성하면 붙여넣기／드래그한 이미지가 바로 업로드되어 공개 URL이 삽입됩니다. 문서를 먼저 저장할 필요가 없습니다. 9개 프리셋(S3 호환 7개: AWS S3 / 알리바바 OSS / 텐센트 COS / 화웨이 OBS / 치뉴 Kodo / MinIO / 범용 S3, HTTP 2개: PicGo-Server / 사용자 정의 HTTP)을 기본 제공합니다. 자격 증명은 AES-256-GCM으로 설정 파일에 암호화 저장되며 평문은 저장되지 않습니다. http(s)만 허용하고 로컬／사설 주소는 기본 차단하며 리다이렉트는 따르지 않습니다. 로컬 MinIO / PicGo-Server를 쓰려면 '로컬 엔드포인트 허용'을 명시적으로 켜야 합니다.
- 저장 전 스냅샷(문서 기록): 저장할 때마다 디스크에 있던 이전 내용을 문서 옆의 숨김 폴더 `.md-writer-history/`에 복사합니다. "파일 → 버전 기록…"에서 최신순 목록, 미리보기, 사본으로 저장, 현재 문서 덮어쓰기 복원을 지원하며 보관 개수(기본 30)와 보관 일수(기본 7)를 설정할 수 있습니다. 원본 바이트를 보존하므로 GB18030 또는 BOM 파일도 원래 인코딩 그대로 복원됩니다.
- 멀리 탭: 탭 바에서 문서를 전환하며 드래그 정렬, 중클릭 닫기, 저장되지 않음 표시, 모두 저장을 지원합니다. 각 탭은 고유한 실행 취소 기록·커서·스크롤 위치를 유지하고, 재시작 시 저장되지 않은 내용까지 세션을 복원합니다.
- 전체 워크스페이스 검색: 리터럴／정규식／단어 단위 검색을 지원하며 저장되지 않은 버퍼를 디스크 내용보다 우선합니다. 결과는 파일별로 묶이고 줄·열로 이동합니다.
- 사용자 정의 툴바: 드래그 정렬, 표시／숨김, 아이콘 크기 전환, 레이아웃 가져오기／내보내기를 지원합니다. 서식·표 애플리케이션 메뉴도 모든 플랫폼에서 제공됩니다.
- 데스크톱 네이티브 경험: 다중 창 편집, 창 상태 저장, 네이티브 메뉴, 시스템 인쇄를 지원합니다.
- 내보내기: WeChat용 서식, HTML, Word(.docx), 긴 이미지(PNG), PDF를 지원합니다. 긴 이미지와 PDF는 동일한 HTML→Canvas 경로로 생성하며(PDF는 A4로 분할하고 책갈피·목차 링크를 포함, 이미지형이라 텍스트 선택 불가), 시스템 인쇄에 의존하지 않습니다. Word OOXML은 프론트엔드에서 직접 조립합니다.
- AI 비서(기본 비활성화): 오른쪽 하단 AI Dock에서 스트리밍 Markdown 응답, 생성 중지, 후속 질문, 반복 세션을 지원합니다. AI 결과는 제안으로 먼저 표시되며, 확인한 뒤 문서에 삽입됩니다.
- AI 명령: 명령 팔레트와 선택 영역 도구 모음에서 전체 요약, 개요 생성, 선택 영역 번역·설명·다듬기·확장·다시 쓰기를 실행할 수 있습니다. 필요한 선택 영역이나 현재 문서 컨텍스트만 전송됩니다.
- 세션 및 참조 추적: 세션 기록을 폴더와 문서별로 정리하고, 턴별 참조, 선택 영역, Token 사용량을 표시합니다. 긴 참조는 접히며, 사고 블록은 펼쳐 확인할 수 있습니다.
- 모델 및 데이터 관리: Ollama / OpenAI-compatible 사전 설정, Provider 추가·삭제·기본 설정, Provider / 모델 전환을 지원합니다. 모델 목록은 캐시를 우선 사용하고 백그라운드에서 동기화하며, 실패하면 이전 목록을 유지합니다. Token 통계 및 CSV 내보내기, 중복 파일명과 누락된 이미지 참조 검사도 제공됩니다. 문서와 API 키는 로컬에 저장되며, 설정한 모델 API로 필요한 컨텍스트만 전송됩니다.

## 아키텍처

MD Writer는 명확한 세 계층으로 구성됩니다.

- Vue 3 + Pinia + TipTap: UI, 에디터 상호작용, 명령 디스패치를 담당합니다.
- Tauri 2: 플러그인, 권한 경계, 명령 / 이벤트 브리지를 담당합니다.
- Rust 도메인 코어: 문서, 워크스페이스, 창 런타임, watcher 일관성을 담당합니다.

프로젝트 제약:

- 프론트엔드 비즈니스 로직에서 `invoke`, `listen`, `emit`을 직접 호출하지 않습니다.
- 공개 Rust 명령은 구조화된 DTO와 `AppError`를 반환합니다.
- 일반적인 데스크톱 기능은 먼저 공식 Tauri 플러그인 사용을 우선합니다.

자세한 문서:

- [문서 인덱스](./docs/README.md)
- [아키텍처](./docs/ARCHITECTURE.md)
- [엔지니어링 표준](./docs/ENGINEERING_STANDARDS.md)
- [로드맵](./docs/ROADMAP.md)
- [AI 통합](./docs/AI-INTEGRATION-v2.md): AI 아키텍처, Provider 설정, 세션 및 컨텍스트 전략.

## 기술 스택

- 데스크톱 프레임워크: Tauri 2
- 네이티브 코어: Rust
- 프론트엔드: Vue 3 + TypeScript + Pinia + Vite
- 에디터: TipTap / ProseMirror
- Markdown: markdown-it + 커스텀 parser / serializer
- 스타일링: Tailwind CSS
- 네이티브 플러그인: store / window-state / dialog / opener / cli

## 개발

```bash
bun install
bun run dev
bun run dev:tauri
bun run build
bun run build:tauri
bun run lint
bun run format
bunx vue-tsc --noEmit
bun run test
cargo check --manifest-path src-tauri/Cargo.toml
```

## 현재 아키텍처 메모

- 저장 충돌 감지는 Rust `save_document`에 중앙화되어 있습니다.
- 워크스페이스 watcher 이벤트는 `workspace-changed`로 정규화됩니다.
- 시작 시 열기, 시스템에서 열기, 다중 창의 대기 중인 열기 요청은 공통 `app-open-paths` payload 모델을 사용합니다.
- `App.vue`는 조합 계층에 집중하며, 문서, 워크스페이스, 창 라이프사이클은 전용 session composable로 분리되어 있습니다.

## 기여

- Issue와 Pull Request는 GitHub에서 환영합니다.
- 아키텍처나 소유 경계를 변경하기 전에 `docs/ARCHITECTURE.md`와 `docs/ENGINEERING_STANDARDS.md`를 읽어 주세요.
- 새 기능을 추가할 때는 기존 플러그인이나 도메인 모듈로 처리할 수 없는 이유를 먼저 명확히 해 주세요.

## License

MD Writer는 [Apache License 2.0](LICENSE)에 따라 오픈소스로 공개됩니다.
