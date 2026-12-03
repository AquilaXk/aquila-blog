# TODO

## P2 — 운영 인프라 이미지 취약점 개선
- [ ] [P2] GHCR 패키지 설정(`minio`, `minio-mc`)에서 `AquilaXk/aquila-blog` Actions `Write` 권한을 연결한 뒤 `.github/workflows/infra-images.yml` (`push=true`, `target=minio`/`minio-mc`)을 재실행하고 `env.contract.json`·`minio_service_identity.sh`·`minio-service-account-integration.test.sh`·`HOME_SERVER_ENV` 다이제스트 갱신
- [ ] [P2] 라이브 `HOME_SERVER_ENV` 정본에서 `DB_IMAGE`를 게시 완료된 `ghcr.io/aquilaxk/postgres-pgroonga:18-pgroonga-4.1.0@sha256:0d467a752f23732820f34f97b431884b47f6e8fc8eab7e1414dc31f66a69036e`로 갱신(코드·compose·Testcontainers·복구 리허설 전환 완료)
