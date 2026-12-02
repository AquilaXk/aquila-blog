# Cache Consistency Contract

## 목적

공개 post read path의 ETag, Redis/local cache, CDN cache tag, 작성자 표시 변경의 일관성 계약을 정의한다.

## 구현 근거

| 책임 | 구현 |
| --- | --- |
| ETag seed | `back/src/main/kotlin/com/back/boundedContexts/post/adapter/web/PostPublicReadEtagSeedBuilder.kt` |
| Cache header | `back/src/main/kotlin/com/back/boundedContexts/post/adapter/web/PostPublicReadCacheHeaderWriter.kt` |
| Cache tag token | `back/src/main/kotlin/com/back/boundedContexts/post/application/support/PostCacheTags.kt` |
| Read cache eviction | `back/src/main/kotlin/com/back/boundedContexts/post/application/service/PostReadCacheInvalidator.kt` |
| Write side effect | `back/src/main/kotlin/com/back/boundedContexts/post/application/service/PostWriteSideEffectHandler.kt` |
| Invalidation scope | `back/src/main/kotlin/com/back/boundedContexts/post/application/service/PostWriteSideEffectCommand.kt` |
| Author update listener | `back/src/main/kotlin/com/back/boundedContexts/post/application/service/PostAuthorPublicReadCacheInvalidationListener.kt` |
| Member profile event | `back/src/main/kotlin/com/back/boundedContexts/member/application/event/MemberPublicProfileChangedEvent.kt` |

## Consistency guarantee

- Keep feed and detail ETag seeds sensitive to the displayed post (`publishedAt` 포함) and author representation.
- On `PostPublicReadQueryService` Redis cache hits (`snapshot`, `meta+content`, `backlinks`, `adjacent`, `series`, `@Cacheable` read pages), skip DB pre-checks (`isPublicDetailReadable`) and do not acquire a `@Transactional(readOnly = true)` DB transaction before cache resolution.
- `GET /post/api/v1/posts/{id}` serves anonymous requests with `PostPublicReadCachePolicies.DETAIL` (`public, max-age=15, s-maxage=60, stale-while-revalidate=60`), weak `ETag` (`304 Not Modified`), `Vary: Authorization, Cookie`, and `Surrogate-Key` / `Cache-Tag` headers.
- `GET /post/api/v1/posts/{id}` and `GET /post/api/v1/posts/slug/{slug}` enforce Fail-Closed isolation (`private, no-store, max-age=0`, `Vary: Authorization, Cookie`, no `ETag`, no `304`, and no surrogate headers).
- Fail-Closed isolation triggers when requests include `Authorization`, auth cookies (`AuthCookieNames`), non-anonymous `SecurityContext`, or response `Authorization` or `Set-Cookie` headers.
- `GET /post/api/v1/posts/slug/{slug}` resolves canonical slugs through `PostQueryCacheNames.SLUG_RESOLVE`.
- A `Found` result delegates to `postId` detail caches.
- A `Redirect` result returns `301 Moved Permanently` with `Location` and `X-Canonical-Post-Slug`, and non-public or missing posts return `404`.
- author representation은 `authorId`, `authorName`, `authorProfileImgUrl` / `authorProfileImageUrl` 계열을 length-prefixed token으로 포함한다.
- post write side effect는 DB commit 이후 task로 실행되어 read cache eviction, 첨부파일 retention 동기화, CDN purge·도메인 이벤트 발행을 분리 수행한다.
- author nickname/profile image 변경은 `MemberPublicProfileChangedEvent`로 발행되고, post read cache는 `invalidateAuthorRepresentation`으로 clear된다.
- Cache tag는 `PostCacheTags`에서 단일 정의하며 response header와 purge key drift를 줄인다.

## Invalidation scope

| 변경 | Eviction target |
| --- | --- |
| public post create/delete/restore/hard delete | hot read pages, search first page, impacted tag pages, public tags, detail, impacted series |
| public post title/content/tag/listed visibility 변경 | impact에 따라 hot read pages, search, tag pages, public tags, detail, impacted series |
| detail-only 변경 | detail snapshot/meta/content/negative cache 및 `SLUG_RESOLVE` |
| author public representation 변경 | admin first page, feed, explore, cursor first page, bootstrap, search, public detail snapshot/meta/content, series clear |
| tag count 변경 | local tag count cache와 `PostQueryCacheNames.TAGS` public key |

## Retry 조건

- post write side effect task는 `post.write.side-effect`이며 `maxRetries=5`, `baseDelaySeconds=10`, `backoffMultiplier=2.0`, `maxDelaySeconds=300`으로 재시도된다.
- cache eviction 자체는 idempotent하므로 같은 task가 여러 번 실행되어도 안전해야 한다.
- author update listener는 transaction after-commit에서 동작하며 eviction 실패를 warn log로 남긴다. listener 실패는 member update transaction을 되돌리지 않는다.

## Idempotency key

- Queue key는 post write side effect payload UID이다.
- CDN/cache purge key는 `PostCacheTags.writeInvalidationTags(postId, beforeTags, afterTags)` 결과와 invalidation scope로 결정된다.
- ETag key는 response body DTO의 public representation으로 계산되며 별도 저장 상태를 만들지 않는다.

## 실패 후 수동 복구

1. post write side effect task가 FAILED이면 `GET /system/api/v1/adm/tasks`에서 `post.write.side-effect` 상태를 확인한다.
2. `POST /system/api/v1/adm/operations/task-dlq-replay`에 새 UUID `operationId`, 필수 bounded `reason`, `taskType=post.write.side-effect`를 보내 replay operation을 접수하고 같은 actor의 `GET /system/api/v1/adm/operations/{operationId}`로 현재 결과를 확인한다.
3. author representation stale이 의심되면 해당 member update 이후 post read caches가 clear됐는지 `post.read.cache.evict` metric의 `reason=author-representation`을 확인한다.
4. CDN stale이 의심되면 response의 cache tag와 `PostCacheTags` token이 같은지 확인하고, 해당 post/tag/list/detail tag를 purge한다.
5. Redis 장애 또는 cache miss는 공개 read path가 DB/source fallback을 사용하므로 데이터 정합성보다 응답 지연을 먼저 점검한다.

## 금지 사항

- ETag seed에 포함된 public field를 변경하면서 read cache invalidation 범위를 갱신하지 않으면 안 된다.
- `PostCacheTags` 밖에서 임의 cache tag string을 만들지 않는다.
- author nickname/profile image 변경은 post cache clear와 연결되어야 한다.
