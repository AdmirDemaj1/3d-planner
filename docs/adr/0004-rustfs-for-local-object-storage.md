# ADR 0004: RustFS instead of MinIO for local S3-compatible storage

- Status: accepted
- Date: 2026-12-06
- Sprint: 0
- Differs from: plan section 2 ("S3-compatible object storage (MinIO locally)")

## Context

MinIO stopped publishing community container images and binaries in late 2025. `minio/minio`
is no longer on Docker Hub, so an image pinned today could not be pulled by new developers or
by CI.

## Decision

Use **RustFS 1.0.7** (`rustfs/rustfs`), an Apache-2.0, S3-compatible server, for local
development and CI. A one-shot `storage-init` container (`amazon/aws-cli`) creates the
`homecraft-assets` bucket.

The application only talks to storage through the S3 API, using `S3_ENDPOINT`, `S3_BUCKET` and
`S3_ACCESS_KEY`/`S3_SECRET_KEY`. Production can use AWS S3, Cloudflare R2 or any other
S3-compatible service without code changes.

## Consequences

- Nothing in the code is tied to RustFS. If it causes problems, SeaweedFS or Garage can replace
  it by changing only `infra/docker-compose.yml`.
- Production storage is still undecided (open question Q4).
