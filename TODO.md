# TODO

## P2 — 블로그 플랫폼 기능 고도화
- [ ] [P2] 이미지 업로드 파이프라인 고도화: ImageUploadAdmissionValidator가 추출한 width/height를 응답·DB에 보존하고 WebP/AVIF 변형·LQIP 생성 검토

## P2 — 운영 인프라 이미지 취약점 개선
- [ ] [P2] `ghcr.io/aquilaxk/minio` 및 `ghcr.io/aquilaxk/minio-mc` 이미지를 최신 Go 툴체인·패치 베이스로 재빌드하고 `env.contract.json`·`minio_service_identity.sh`·`HOME_SERVER_ENV` 다이제스트 갱신
- [ ] [P2] 서드파티 `jangka512/pgj` 이미지를 자체 관리 `postgres:16-bookworm` + PGroonga 이미지로 교체하고 Flyway·복구 리허설 검증 후 `DB_IMAGE` 전환
