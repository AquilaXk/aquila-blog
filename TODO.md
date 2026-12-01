# TODO

## P0 — 위생·정합성 즉시 수정
- [ ] [P0] HtmlContentSanitizerTest의 타 상용 앱명 제거, back/README.md 깨진 docs/session-handoff.md 링크 정리, 금지 파일 가드 본문 위생 검사 확장
- [ ] [P0] Caddyfile·public-api-read-caddy-paths.sot·PostSecurityConfigurer의 미구현 죽은 경로(/posts/*/meta, /posts/*/content) 제거

## P1 — 읽기 성능·캐시·트랜잭션·무결성 개선
- [ ] [P1] PostPublicReadQueryService 캐시 히트 시 매 요청 DB 선조회(isPublicDetailReadable) 및 불필요 readOnly 트랜잭션 커넥션 점유 해소
- [ ] [P1] getPostSeries Redis 캐시 계층 추가 및 발행·수정·삭제 시 시리즈 캐시 무효화 연동
- [ ] [P1] CloudFileService delete/bulkDelete의 afterCommit MinIO 삭제 실패 시 TaskFacade 재시도 큐 적재
- [ ] [P1] PostApplicationService.bulkActionForAdmin N+1 삭제 스냅샷 조회 및 건별 afterCommit·태스크 등록 배치화
- [ ] [P1] 컨트롤러 계층(ApiV1AdmPostController, ApiV1PostCommandController, ApiV1AdmCloudController) @Transactional을 애플리케이션 서비스 경계로 이동
- [ ] [P1] Post 엔티티 publishedAt 컬럼 분리(Flyway expand→backfill→contract)로 예약 발행·초안 승격 시 정확한 공개 시각 노출
- [ ] [P1] 비로그인 공개 글 상세(/post/api/v1/posts/{id})의 전면 private, no-store 정책 재검토 및 조건부 ETag·엣지 캐시 분리 설계

## P2 — 블로그 플랫폼 기능 고도화
- [ ] [P2] 사람 친화적 Slug 컬럼·유니크 인덱스·이전 Slug 301/308 리다이렉트 이력 테이블 및 공개 API 도입
- [ ] [P2] PGroonga 전문검색 개선: 다중 토큰 AND 우선 랭킹, pgroonga_score 정렬, pgroonga_snippet_html 하이라이트 스니펫 및 태그·시리즈 패싯 필터 지원
- [ ] [P2] 이미지 업로드 파이프라인 고도화: ImageUploadAdmissionValidator가 추출한 width/height를 응답·DB에 보존하고 WebP/AVIF 변형·LQIP 생성 검토
- [ ] [P2] 공개 시리즈 목록(/post/api/v1/posts/series) API 추가 및 PostWithContentDto에 tags·category·wordCount·readingMinutes 포함해 웹 중복 파싱 제거
- [ ] [P2] /sitemap API 커서 페이지네이션 지원(10,000건·6,000건 한계 해소) 및 백링크 조회 128 KiB·200건 절단 한계 보완
- [ ] [P2] 미사용 추천 랭킹 파이프라인(PostRecommendRankingService/FeatureStore) 활용 또는 쓰기 경로 피처 갱신 오버헤드 정리 결정
- [ ] [P2] 내부 ISR/SSR 재검증 요청의 Caddy edge_client_ip_capture 폴백으로 인한 단일 IP Rate-Limit(120/min) 버킷 공유 분리

## P3 — 백엔드 구조 분해·코드 위생
- [ ] [P3] REFACTORING_ROADMAP Phase 2/PR-5 마무리: 거대 서비스(PostApplicationService 1,923줄, PostPublicReadQueryService 1,184줄, PostRepositoryImpl 1,102줄) 유스케이스·쿼리 단위 분해
- [ ] [P3] PostRepositoryImpl의 Hibernate loadedState 직접 변조 제거 및 안전한 영속성 경로로 치환
- [ ] [P3] 죽은 문자열 기반 ETag 빌더(PostPublicReadEtagSeedBuilder), 중복 DTO 필드(authorUsername/authorProfileImageDirectUrl), NoSuchElementException 불일치 정리
