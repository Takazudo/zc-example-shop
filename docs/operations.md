# Operator guide

## Before the first release

The operator controls Cloudflare, DNS, repository protections and the GitHub production environment. Keep the three Workers on one account. Set workers.dev and preview URLs off. Route only the two HTTPS origins in the host contract. Keep MAIL internal, the bucket private and the three database bindings distinct. Configure mail sending for a verified sender and restrict the sending identity. The public Worker receives only its static files and a binding to the CMS Published entrypoint. Ensure a CDN rule never caches CMS requests or published HTML.

Use the site-specific dotenvx production profile only in a private operator directory. Prepare an encrypted `.env.production` from the names in `.env.production.example` using dotenvx encrypt with the production file selected. Keep its private key in the operator vault, outside this checkout and CI. The optional tracked profile accepts quoted, encrypted values and the public key. Strip generated comment banners before importing. Run the format check before staging. Never display decrypted output, commit a private key, or upload a profile to an artifact. The operator registers AUTH_SECRET and the initial BOOTSTRAP_EMAIL on the CMS, and FROM on MAIL. Deployment must preserve existing Worker secrets. After the first successful code redemption remove BOOTSTRAP_EMAIL and verify readiness and administrator access again. Never repeat enrollment to recover a lost administrator.

Use the isolated initializer in the host contract before exposing the origins. Pin the reviewed seed digest independently of the package being run. Supply a read-only image loader rooted at images-src. Validate the resulting Teams ledger, 44 initial entries and 16 versions before enabling traffic. Record the private backup locations, D1 recovery bookmarks and last compatible Worker versions outside this repository.

## Change and promote

Feature PRs target develop. Only the same repository's develop can propose a promotion into main. Require the verify job and independent review on protected branches. Do not permit direct pushes. No PR receives production credentials. A successful main push uploads the three prebuilt packages together. Only the production job downloads them. The digest includes the commit, file names, lengths and bytes.

Set the repository variables TEAMS_DB_ID, CONTENT_DB_ID and AUTHORING_DB_ID for production package preparation on main. Synthetic local IDs fail release checks. Ensure the protected deployment environment matches the repository's three targets, has the expected account identifier in EXPECTED_ACCOUNT_ID, and has the two Cloudflare credentials referenced by the workflow. RECOVERY_BOOKMARKS is an operator-supplied JSON object mapping all three database names to fresh restore bookmarks. Quiesce writes for release preflight. Stale recovery evidence blocks rollout. The job checks the current main head immediately before starting. It deploys MAIL, CMS and visitor in order without cancelling an active release. GitHub may replace an older pending run with a newer one.

## Failure and recovery

- A failed check before rollout leaves the current versions in service. Resolve the mismatch, update the protected evidence and verify the same immutable artifact again.
- On unknown deployment outcome inspect active Worker versions before retrying. Record which Workers changed. If MAIL alone changed, verify backward compatibility with the existing CMS. If CMS changed, keep the Published binding compatible with the old visitor. Restore the last compatible Worker versions in reverse order when needed.
- Never undo a code deployment by deleting R2 objects or reseeding a database. If storage compatibility has changed, stop writers, retain evidence, restore into isolated replacement resources and verify the complete graph before a separately reviewed cutover. Preserve prior resources for recovery.
- Smoke checks require HTTPS, readiness 204, the initial product and its exact image, and anonymous refusal on protected paths. A failed smoke test is an incident even after all uploads succeeded. If an editor intentionally withdraws that product, review a replacement smoke path before the next release.

Only the local synthetic workflow is exercised before rollout. The operator must confirm actual resource identities, private mail routing, the first enrollment and external smoke results.
