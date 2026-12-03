# Security scan merge gate (#1124, #1344)

PR → `main` merge-blocking vulnerability gates live in `.github/workflows/security.yml` and
`.github/workflows/reusable-backend-quality.yml` (dependency review).

## Repository split transition

This repository owns backend and runtime scanning. [AquilaXk/aquila-blog-web](https://github.com/AquilaXk/aquila-blog-web) owns Web
CodeQL, lockfile scanning, browser CSP checks, SBOM and image scanning, and Sonar. Its native `osv-scanner.toml` and
`.trivyignore.yaml` stay empty by default. Temporary Web exceptions require an unquoted `YYYY-MM-DD` or RFC3339 future expiry (`ignoreUntil` or `expired_at`), verified by Web security validation.

## Backend NVD path split (#1344)

| Event | `backend-dependency-check` |
| --- | --- |
| `pull_request` | Full OWASP/NVD `dependencyCheckAnalyze` **does not run**. The job succeeds immediately so required-check name drift does not block PRs. PRs still run `dependency-review`, `codeql`, Trivy `container-image-scan`, Syft `sbom`, and `vulnerability-exception-schema`. |
| `push` to `main` | Full NVD scan, fail-closed if `NVD_API_KEY` missing |
| weekly `schedule` / `workflow_dispatch` | Full NVD scan, fail-closed if `NVD_API_KEY` missing |

NVD update outage on main/schedule remains fail-closed (no silent skip). `#1389` configures Gradle
`nvd.datafeedUrl` to the ODC Builder cache
(`https://dependency-check.github.io/DependencyCheck_Builder/nvd_cache/nvdcve-{0}.json.gz`) so CI does not
crawl the NVD REST API for ~370k records (that path hung Deploy for hours after `#1388`).
`#1383`/`#1385` keep limited API retries (`nvd.maxRetryCount=20` / `nvd.delay=4000`) for residual API use.
Do not wrap the scan in a multi-hour shell retry loop. The `backend-dependency-check` job timeout is 120 minutes.
Do not treat PR green as “NVD clean”; trunk/schedule evidence is the full-scan gate.
`NVD_API_KEY` remains required on the workflow path (fail-closed secret contract); datafeed is the primary
DB refresh source under that gate.

### PR-facing Security jobs (typical required-check names)

- `backend-dependency-check` (PR: deferred success only — not a full NVD result)
- `vulnerability-exception-schema`
- `container-image-scan`
- `sbom`
- `codeql` (java-kotlin)
- plus reusable `dependency-review` from backend quality on PRs

## Required secrets / vars (names only — never commit values)

| Name | Kind | Purpose |
| --- | --- | --- |
| `NVD_API_KEY` | repository secret | OWASP dependency-check NVD API for backend scans |
| GitHub Dependency graph | repository Security setting | PR dependency review compare API |
| `GITHUB_TOKEN` | Actions default | GHCR read (if needed) and API auth for dependency review |

## Container image gate

- Backend target: built image from `back/Dockerfile` (matching the Deploy image)
- Trivy scope: `--scanners vuln --severity HIGH,CRITICAL` across OS packages and JAR libraries, including unfixed findings
- Scanner version: pinned Trivy `0.77.0` with `sha256sum --check -` verification in both `security.yml` and `deploy.yml`
- Temporary exceptions live in `.github/security/vulnerability-exceptions.yml`

## Infrastructure runtime image remediation plan

Homeserver runtime images outside `back/Dockerfile` carried upstream OS and Go findings on the Trivy `0.77.0` baseline (`2026-12-02`). First-party Dockerfiles now live under `deploy/images/` with a manual `workflow_dispatch` builder in `.github/workflows/infra-images.yml` (`push=false` by default).

Live `jangka512/pgj@sha256:a8bfcb8e5c64805429cd1406d0840ba1c13f70830e73d9f5e4a63cd7c1b62da7` runs PostgreSQL `18.1` on Debian 13 (`trixie`) with `PGDATA=/var/lib/postgresql/18/docker`. The replacement image uses `postgres:18` (Debian `trixie`) rather than `postgres:16-bookworm` so the live volume and glibc collations stay compatible in place.

| Image | Pin owner | Baseline (`CRIT` / `HIGH`, fixed) | Candidate (`deploy/images/*`, Trivy `0.77.0`) | Remaining cutover |
| --- | --- | --- | --- | --- |
| `ghcr.io/aquilaxk/minio` | `HOME_SERVER_ENV` (`MINIO_IMAGE`) | `3` / `52` (`3` / `51` fixed) | `0` / `1` (`0` / `0` fixed; `pgsty/silo:RELEASE.2026-11-12T00-00-00Z`, Go `1.27.4`, UBI `9.9`) | Grant Actions `Write` access to `AquilaXk/aquila-blog` in GHCR package settings, publish via `infra-images.yml` (`push=true`), verify `minio-service-account-integration.test.sh`, and update `HOME_SERVER_ENV`. |
| `ghcr.io/aquilaxk/minio-mc` | `deploy/env/env.contract.json`, `deploy/homeserver/minio_service_identity.sh`, `HOME_SERVER_ENV` (`MINIO_MC_IMAGE`) | `0` / `12` (`0` / `12` fixed) | `0` / `0` (`0` / `0` fixed; `pgsty/mc:RELEASE.2026-11-12T00-00-00Z`, Go `1.27.4`, UBI `9.9`) | Grant Actions `Write` access to `AquilaXk/aquila-blog` in GHCR package settings, publish via `infra-images.yml` (`push=true`), update digest allowlists, run `minio-service-account-integration.test.sh`, and update `HOME_SERVER_ENV`. |
| `ghcr.io/aquilaxk/postgres-pgroonga` (replaces `jangka512/pgj`) | `HOME_SERVER_ENV` (`DB_IMAGE`), test/dev compose, Testcontainers | `26` / `380` (`25` / `292` fixed) | Published `18-pgroonga-4.1.0@sha256:0d467a752f23732820f34f97b431884b47f6e8fc8eab7e1414dc31f66a69036e` (`0` / `0` fixed; `postgres:18` Debian `13.8`, PGroonga `4.1.0-1`, `setpriv` wrapper, SLSA/SBOM/vuln attested) | Compose, Testcontainers, restore drill, and deploy guards switched. Sync `DB_IMAGE` in `HOME_SERVER_ENV` from the live homeserver env source. |

`back/Dockerfile` no longer uses `jangka512/pgj` in its build stage, because `bootJar -x test` compiles without PostgreSQL or Redis.

## Exception allowlist

- File: `.github/security/vulnerability-exceptions.yml`
- Validator: `node tools/guards/check-vulnerability-exceptions.mjs`
- Required fields per entry: `package`, `cve`, `issue` (`#N` or GitHub issue URL), `owner` (`@handle`), `expiry` (`YYYY-MM-DD`), `reason`
- Expired or schema-invalid entries fail CI
- Applied to the Platform Trivy/NVD surfaces that invoke the validator
- **Match the ID each scanner actually reports.** OSV matching also checks the advisory's `aliases`,
  but Trivy matching is an exact comparison against the report's `VulnerabilityID`. When the two
  scanners name the same advisory differently, one entry will not cover both — add one entry per ID.
  Example: brace-expansion DoS is `GHSA-mh99-v99m-4gvg` (aliases `CVE-2026-14257`) in OSV and
  `CVE-2026-14257` in Trivy, so the `CVE-2026-14257` entry happens to cover both; a GHSA-only
  allowlist entry would suppress it in OSV while Trivy kept blocking it.
- **Does not apply** to OWASP `dependencyCheckAnalyze` (`failBuildOnCVSS`). Backend NVD suppressions use
  `back/config/dependency-check-suppressions.xml` wired via `dependencyCheck.suppressionFiles` in
  `back/build.gradle.kts` (#1387, #1391). Prefer upgrades; suppress only CPE false-positives
  (e.g. Netty 4.2.16.Final already vendor-fixed while NVD CPE includes that version) or temporary
  no-GA cases with `until` + issue link.

## Required repository secret

`NVD_API_KEY` must exist in repo Actions secrets. Missing secret fails full `backend-dependency-check` on `main` push, weekly schedule, and `workflow_dispatch` (by design). PR path does not consume the secret (#1344).

Full `backend-dependency-check` caches `~/.gradle/dependency-check-data` with a stable
`owasp-nvd-<os>-<ref>-v2` key shared across runs on the same ref. The job timeout is 120 minutes
because the ODC Builder datafeed prevents multi-hour NVD REST crawls (#1385, #1389).

### Local template / owner env

| Location | Purpose |
| --- | --- |
| `back/.env.default` | Tracked template (`NVD_API_KEY=NEED_TO_SET`) |
| `back/.env` (gitignored) | Owner local value; also used when exporting for local `dependencyCheckAnalyze` |

After filling `back/.env`, sync the Actions secret (do not commit the value):

```bash
# from repo root, with NVD_API_KEY set in the shell or extracted from back/.env
gh secret set NVD_API_KEY --body "$NVD_API_KEY"
```
