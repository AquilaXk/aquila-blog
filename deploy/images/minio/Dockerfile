# syntax=docker/dockerfile:1
# Digest-pinned mirror build of PGSTY SILO (MinIO community fork, Go 1.27.4, UBI 9.9).
# Bundles /usr/bin/silo, /usr/bin/mc (-> mcli), sh, rm, mktemp, and curl required by
# docker-compose.prod.yml and restore_external_backup_drill.sh.
# Upstream source: https://github.com/pgsty/silo (AGPL-3.0-or-later)
FROM pgsty/silo:RELEASE.2026-11-12T00-00-00Z@sha256:c20d112390b9a9ce8c11b8af95ad35bcaa62f4759663c09c936cd8d2b511f329

LABEL org.opencontainers.image.title="Aquila Blog MinIO (PGSTY SILO)" \
      org.opencontainers.image.description="Digest-pinned PGSTY SILO object storage server image for Aquila Blog Platform." \
      org.opencontainers.image.source="https://github.com/AquilaXk/aquila-blog" \
      org.opencontainers.image.version="RELEASE.2026-11-12T00-00-00Z" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"
