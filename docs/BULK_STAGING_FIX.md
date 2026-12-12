# Slow remote staging seed: batch-write and progress fix

## Diagnosis
The production workflow on commit 995cfb4 was alive, migrations had passed, but the supplied read-only SQL showed only the runner heartbeat (`phase=idle`), no provider ingest checkpoints, and 2,700 KK rows in `source_items`. This identifies the pre-ingest legacy-copy phase, not a live NguonC crawl or missing Supabase/GitHub integration.

The previous seed loop did ORM lookups/flushes/title writes per movie over a remote DB and did not report a seed phase. An alive heartbeat therefore misleadingly said idle while copying records.

## Fix
- Batch at most 300 normalized MovieCards: one existing-row lookup, bulk source writes and batched title writes. No episode/video inventory is copied.
- Existing staging wins during legacy seed. A partial seed made by the old version is revisited in bounded batches without replacing those rows.
- New `catalog_state['seed:progress']` stores per-provider cursors/counts in the same transaction as inserted metadata. Completed `staged_seed` semantics and live backfill checkpoints are unchanged.
- Normal listing-page writes also use batches. Same-modified rows only refresh last_seen; restored presence, dirty flags, first_seen, changed identity/title aliases and detail-attempt semantics are preserved.
- Batch incremental provider read-model upserts, preserving public IDs.
- Explicit seeding phase/counts; committed seed checkpoints; provider start/page checkpoints; dedup checkpoints; CLI heartbeat logging every 15 seconds. Actions uses unbuffered Python. Additive `seed` catalog-status field on both runtimes.

## Safety and verification
- No migration, DB reset, destructive table operation, account/library change, checkpoint deletion, rate increase, TMDB request or upstream access bypass.
- Full backend regression: **152 passed, 1 skipped** on SQLite and isolated PostgreSQL 16 with Python containers capped at 512MiB. After the final log-only edit, the 35 targeted bulk/staging/provider tests passed again.
- **20 Worker tests** and TypeScript check passed.
- New tests: single-record/bulk equivalence, 300 records in <=6 SQL cursor executions instead of per-record statements, resumable post-commit seed interruption, existing-staging priority, atomic rollback of rows/titles/page checkpoint.
- SQL cursor execution counts are not a guarantee of remote wall-clock completion. Initial provider crawling and offline matching can still take time; progress is now visible.

## Apply
Merge the fix, cancel the older running workflow to release its lock, then use **Run workflow -> main** (not re-run of the old commit). Existing partial rows are retained. Keep Hyperdrive and Actions pointed at the same Supabase project. No SQL cleanup or reset is needed. An already-running GitHub job does not reload this code after merge.

No production workflow cancellation, DB write or deployment was performed by the agent while preparing this fix. Unrelated pre-existing README edits remain outside the commit.
