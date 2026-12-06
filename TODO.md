# TODO

## P1 — 동시성·트랜잭션·쿼리 안정성
- [ ] [P1] `PostPublicReadQueryService.getPublicPostDetail`의 `executeReadOnlyTransaction` 내부 `withDetailCacheLock` 중첩을 역전해 캐시 미스 대기 중 DB 커넥션 풀 고갈 해소, `getPublicSearchFacets`/`getPublicBacklinks`/`getPostSeries`/`getPublicSeriesArchive`/`getAdjacentPosts`의 트랜잭션 내 Redis 쓰기 분리 및 single-flight 병합 적용 (`back/src/main/kotlin/com/back/boundedContexts/post/application/service/PostPublicReadQueryService.kt`)
- [ ] [P1] `MemberSessionService` `@Transactional` 내부 동기 Redis 회전 이력·유예 쓰기/삭제, 인메모리 clear, 커밋 전 캐시 무효화를 `afterCommit` 경계로 분리 (`back/src/main/kotlin/com/back/boundedContexts/member/subContexts/session/application/service/MemberSessionService.kt`)
- [ ] [P1] `UploadedFileReferenceQueryService`와 `PostAttachmentRetentionService`의 파일당 단건 조회·`member_attr LIKE '%...%'` N+1을 `post_image_reference` `IN (:keys)` 배치 조회와 `member_attr` 1회 선로드로 통합 (`back/src/main/kotlin/com/back/global/storage/application/UploadedFileReferenceQueryService.kt`, `PostAttachmentRetentionService.kt`)
- [ ] [P1] `CloudFileService.upload`에서 `copyToTempFile` 호출 전 `minOf(maxFileSizeBytes, maxOf(photo, video, doc, archive))` 상한 초과 시 `413 PAYLOAD_TOO_LARGE` Fail-Closed 선검증 추가 (`back/src/main/kotlin/com/back/boundedContexts/cloud/application/service/CloudFileService.kt`)

## P2 — 검색·타입 안전성·보안 의존성
- [ ] [P2] `PostPGroongaSearchExecutor.findPublicSearchFacets`의 동일 PGroonga CTE 3회 중복 실행을 단일 `UNION ALL` 쿼리로 통합하고 `withIndexScanHint`에 `try/finally` 복원 및 패싯 경로 적용 (`back/src/main/kotlin/com/back/boundedContexts/post/adapter/persistence/PostPGroongaSearchExecutor.kt`)
- [ ] [P2] `AdminEmailAuthenticationService.verifyCode`의 `ConsumeResult as? Matched` 비완전 캐스팅을 완전 `when` 분기로 교체 (`back/src/main/kotlin/com/back/boundedContexts/member/application/service/AdminEmailAuthenticationService.kt`)
- [ ] [P2] `CloudFileReconcileService`의 루프 내 단건 `save()`를 배치 저장으로 전환 (`back/src/main/kotlin/com/back/boundedContexts/cloud/application/service/CloudFileReconcileService.kt`)
- [ ] [P2] OWASP Dependency-Check 임시 CVE 억제 2건(`CVE-2026-53914` Kotlin 2.4.20+/ktlint 호환, `CVE-2026-144292`/`CVE-2026-140391` `swagger-ui` DOMPurify 3.5.1+) 상류 패치 출시 시 업그레이드 후 제거 (`back/config/dependency-check-suppressions.xml`)

## P3 — 코드 위생·유지보수성
- [ ] [P3] 900줄 초과 핵심 서비스(`PostApplicationService`, `CloudVideoUploadSessionService`, `PostPublicReadQueryService`, `TaskProcessingScheduledJob`) 책임 분할 및 템플릿 KDoc 5개 파일 정리
- [ ] [P3] `MemberActionLogApplicationService`의 직접 `ObjectMapper()` 생성을 Spring 빈 주입으로 전환 (`back/src/main/kotlin/com/back/boundedContexts/member/subContexts/memberActionLog/application/service/MemberActionLogApplicationService.kt`)
- [ ] [P3] `minio_service_identity.sh` 문자열 비교 구간에 `LC_ALL=C` 명시 및 `shellcheck` 지시어 보강 (`deploy/homeserver/minio_service_identity.sh`)
