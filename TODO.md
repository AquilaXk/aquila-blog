# TODO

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
