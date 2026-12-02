# TODO

## P2 — 운영 인프라 이미지 취약점 개선
- [ ] [P2] QA 승인 후 `.github/workflows/infra-images.yml` (`push=true`)로 `ghcr.io/aquilaxk/minio`·`ghcr.io/aquilaxk/minio-mc` 다중 아키텍처 이미지를 GHCR에 게시하고 `env.contract.json`·`minio_service_identity.sh`·`minio-service-account-integration.test.sh`·`HOME_SERVER_ENV` 다이제스트 갱신
- [ ] [P2] QA 승인 후 `.github/workflows/infra-images.yml` (`push=true`)로 `ghcr.io/aquilaxk/postgres-pgroonga` (`postgres:18` Debian Trixie + PGroonga `4.1.0-1`) 이미지를 GHCR에 게시하고 Flyway·복구 리허설 검증 후 `jangka512/pgj` 대신 `DB_IMAGE`·Testcontainers 전환
