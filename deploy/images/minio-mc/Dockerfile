# syntax=docker/dockerfile:1
# Digest-pinned mirror build of PGSTY MC (MinIO client community fork, Go 1.27.4, UBI 9.9).
# Used by deploy/homeserver/minio_service_identity.sh for least-privilege key rotation and audits.
# Upstream source: https://github.com/pgsty/mc (AGPL-3.0-or-later)
FROM pgsty/mc:RELEASE.2026-11-12T00-00-00Z@sha256:b532278b7a3747dbab6fe45eebb40a653efa704e6758e24e9d9ec54fc96c1800

LABEL org.opencontainers.image.title="Aquila Blog MinIO Client (PGSTY MC)" \
      org.opencontainers.image.description="Digest-pinned PGSTY MC client image for Aquila Blog storage service-account lifecycle." \
      org.opencontainers.image.source="https://github.com/AquilaXk/aquila-blog" \
      org.opencontainers.image.version="RELEASE.2026-11-12T00-00-00Z" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"
