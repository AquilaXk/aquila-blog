# TODO

## P2 — 블로그 플랫폼 기능 고도화
- [ ] [P2] 사람 친화적 Slug 컬럼·유니크 인덱스·이전 Slug 301/308 리다이렉트 이력 테이블 및 공개 API 도입
- [ ] [P2] 이미지 업로드 파이프라인 고도화: ImageUploadAdmissionValidator가 추출한 width/height를 응답·DB에 보존하고 WebP/AVIF 변형·LQIP 생성 검토
- [ ] [P2] 미사용 추천 랭킹 파이프라인(PostRecommendRankingService/FeatureStore) 활용 또는 쓰기 경로 피처 갱신 오버헤드 정리 결정

## P3 — 백엔드 구조 분해·코드 위생
- [ ] [P3] REFACTORING_ROADMAP Phase 2/PR-5 마무리: 거대 서비스(PostApplicationService 1,923줄, PostPublicReadQueryService 1,184줄, PostRepositoryImpl 1,102줄) 유스케이스·쿼리 단위 분해
- [ ] [P3] PostRepositoryImpl의 Hibernate loadedState 직접 변조 제거 및 안전한 영속성 경로로 치환
- [ ] [P3] 죽은 문자열 기반 ETag 빌더(PostPublicReadEtagSeedBuilder), 중복 DTO 필드(authorUsername/authorProfileImageDirectUrl), NoSuchElementException 불일치 정리
