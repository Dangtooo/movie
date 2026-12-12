# Cloud catalog versus local / independent detail cooldown

## Confirmed production observation
PR #6 was merged as 0875949. Run 48955038884 returned success, but the actual import step only lasted approximately four seconds and printed:

`Another refresh owns the database lock; no duplicate import started.`

That run performed no source import or publish. Success was misleading; it does not show that cloud catalog counts caught up with the historical local snapshot. The lock holder has not been identified/terminated by the agent.

## Fixes
- CLI lock contention now exits unsuccessfully with an explicit deferred/no-import message instead of a green completed-refresh result.
- Supabase transaction-pooler port 6543 is rejected for this session-advisory-lock importer; use Session pooler 5432. This is a preflight safeguard, not proof the user's secret used the wrong port. Future lock connections use application_name `cinevo-catalog-lock` for diagnostics.
- Hono previously consulted `source:kk/nc`, which are the GitHub collector's persistent breakers, before calling the private source service. Collector rejection therefore could incorrectly suppress an untested Cloudflare detail request.
- Cloudflare detail calls now have separate durable `source:edge-detail:kk/nc` breakers. Collector state remains untouched. Real edge 403/429 still defers for at least six hours; five transient failures do likewise. Larger Retry-After is respected, concurrent in-flight success does not clear an active cooldown, and one provider remains independent of the other.
- Private adapter performs one attempt and conveys only its upstream HTTP status through an internal header. That header is consumed server-side and is not forwarded by the main public API. Existing Vietnamese errors and iframe security remain unchanged.
- Catalog status has separate `cooldown` (collector) and `detailCooldown` fields. No migration is required.

## Verification
- Isolated PostgreSQL 16 full backend suite, Python capped at 512MiB: **154 passed, 1 skipped**.
- **22 Worker tests**, TypeScript check, main and private-service deploy dry-runs passed.
- Tests cover healthy edge details despite a blocked collector, genuine persisted edge 403 with longer Retry-After, provider independence, five-error breaker, private header non-exposure, transaction-pooler preflight and unsuccessful CLI outcome on a busy catalog lock.
- No production DB edits, lock release, session termination, source re-crawl or Worker deployment performed by the agent for this fix.

## Read-only diagnostics (run each SELECT separately)

Find the catalog lock holder without exposing SQL text, credentials or client addresses:

```sql
SELECT l.pid, a.application_name, a.state,
       a.backend_start, a.query_start,
       a.wait_event_type, a.wait_event,
       (SELECT updated_at FROM catalog_state WHERE key='runner') AS runner_heartbeat,
       now() AS checked_at
FROM pg_locks l
LEFT JOIN pg_stat_activity a ON a.pid=l.pid
WHERE l.locktype='advisory' AND l.classid=0
  AND l.objid=43918101 AND l.objsubid=1 AND l.granted;
```

An idle lock connection alone is NOT proof of abandonment: the importer holds a separate idle connection while staging work uses other connections. Identify the owner and compare heartbeat/progress before considering any administrative termination. Do not delete checkpoint rows or reset the DB.

Check progress and collector/edge errors separately:

```sql
SELECT key, updated_at, stats->>'phase' AS phase,
       stats->>'next_page' AS next_page,
       stats->>'total_pages' AS total_pages,
       stats->>'last_error_status' AS last_error_status,
       stats->>'cooldown_until' AS cooldown_until
FROM catalog_state
WHERE key IN ('runner','seed:progress','ingest:kk','ingest:nc',
              'source:kk','source:nc','source:edge-detail:kk','source:edge-detail:nc');
```

Local metadata/history, GitHub runner access, Cloudflare metadata access and browser video-host access are different evidence. This fix neither transfers the local snapshot into Supabase nor guarantees upstream access from Cloudflare. A real upstream 403 still needs an authorized hosting/network solution; no proxy/IP rotation/challenge-cookie bypass is included.
