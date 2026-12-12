# Live authenticated cloud diagnosis: temporary failure was labelled a six-hour block

## Direct evidence
Checked the supplied production origin `https://cinevo.dangto1008.workers.dev` in Orca Chromium using a separately registered QA account. No user password, cookie, DB URL or private credential was requested/exposed. No auth bypass, DB reset, lock release or cooldown-row deletion was performed.

Authenticated API observations:
- catalog mode `sources`, total **31,207**, complete **false**.
- Collector KK: real recorded 429, next page 58/1280. Collector NC: recorded 403, next page 359/3388. Their six-hour breakers are unchanged by this fix.
- Edge details for BOTH providers: last_error_status **503**, consecutive_errors **5**, roughly six hours of cooldown. This did not establish a real HTTP 403 at either edge detail service.
- `GET /api/movies/ke-tao-mua?refresh=1` and the known NC Kẻ Chủ Mưu public ID both returned Cinevo's generic blocked message, with Retry-After about 20,600 seconds, without trying the detail service.
- Independent regular authenticated routes remained healthy on the same cloud deployment: `GET /api/featured` returned **200 / 24 items** (~1.1s), and `GET /api/movies/ke-tao-mua/images` returned **200 / 5 backdrops** (~0.5s). Therefore a blanket claim that KK blocks all Cloudflare requests was unjustified.
- Latest completed refresh published only the available staged subset: KK 30,703 + NC 504 included, NC staging 3,575, complete=false. It deferred KK cooldown and an NC upstream error; green workflow status was not full source coverage.

## Corrected interactive policy
- Real 403/429 still get at least six hours and honor longer Retry-After.
- Five transient detail failures use bounded exponential waits: 30/60/120/240/300 seconds, not six hours and not an access-block message. An explicit Retry-After is honored immediately, including before the five-error threshold.
- Old v1 default six-hour **generic 5xx** states are interpreted as expired after five minutes. Genuine 403/429, unknown-reason states, explicitly longer legacy waits and v2 explicit waits are retained. No rows are deleted.
- Concurrent in-flight success cannot clear an active block; its reason remains distinct from a later transient error.
- Public API gets additive controlled error codes. Private transport/invalid-response/http categories are consumed server-side without forwarding diagnostic headers, URLs, payloads, exception text or credentials. The status endpoint retains safe last-error context and effective expiry.

## Verification and boundary
- Full backend on isolated PostgreSQL 16, Python limited to 512MiB: **155 passed, 1 skipped**.
- **25 Worker tests**, TypeScript check and both deploy dry-runs passed.
- Regressions cover recovery from the observed stale 503 state, preservation of genuine access blocks and longer waits, temporary message/code, immediate Retry-After and non-exposure of private headers/errors.

This identifies and fixes the observed application-imposed lockout. The underlying earlier detail 503 has NOT yet been reproduced after a live controlled retry: the currently deployed old policy blocks that attempt. After merge/deploy, re-test the authenticated detail routes on the same production origin and inspect the safe error code if a real detail failure remains. Do not claim all production playback is repaired until that succeeds. No additional live catalog refresh was triggered during this diagnosis.
