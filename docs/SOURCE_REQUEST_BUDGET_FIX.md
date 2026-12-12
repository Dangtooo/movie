# Interactive request amplification and KK 429 (live follow-up)

## Live evidence
Authenticated production checks after PR #8 merged (0ba1cdf):
- KK edge details recorded an actual upstream **429**, reason **http**, operations_total=39 and a new six-hour application cooldown. The blocked public detail request returned SOURCE_RATE_LIMITED with Retry-After **21,273 seconds**. That header was the application's synthesized wait, not evidence that upstream requested six hours.
- NC detail was independently healthy: the known Kẻ Chủ Mưu public ID returned **200**, one server, embed-only. This is metadata success, not proof its external embed host plays.

## Fix the avoidable amplification
- Movie-card hover uses listing metadata; no automatic movie-detail fetch on hover.
- Similar cards use listing metadata; opening one modal no longer eagerly fetches six unrelated details. Explicit open/watch still fetches detail.
- Non-watch descriptive metadata cache lasts 15 minutes, reducing re-fetches across hero rotations. Watch still explicitly bypasses it for fresh playback URLs.
- Indexed favorites use trusted server-side catalog metadata rather than fetching episodes merely to bookmark.
- Repeat progress for an already validated (authenticated profile, movie, server, episode) row uses that exact DB row. New episodes and other profiles still require upstream validation. Session checks, monotonic versions, measured original-source times, newer backward seeks and iframe no-fabricated-time semantics remain unchanged. No episode/video inventory is stored in DB.

## Interactive rate-limit semantics
- A real 429 honors its actual Retry-After; absent a usable value, fallback is 60 seconds, not an unconditional six-hour viewer ban.
- New policy stores the retry duration. Old v1/v2 unknown six-hour *default* 429 states get a conservative ten-minute recovery window; known/explicit longer waits stay intact. Real 403 remains six hours; collector pacing/breakers are unchanged. No IP rotation, retries past a known upstream wait, proxy or challenge bypass.
- Transient 5xx policy from PR #8 remains bounded, separate from real access/rate errors.

## Verified
- Frontend: **113 passed**, production build passed.
- Workers on an isolated PostgreSQL DB: **28 passed**, TypeScript check and main Worker deploy dry-run passed.
- Regression tests prove zero detail calls on hover/similar preload/bookmark, zero repeated upstream detail calls for the same validated progress row, continued source validation for another profile/new episode, stale-event behavior, and respecting 57-second 429 Retry-After instead of adding six hours.

No migration, new credential, auth weakening, production cooldown deletion, DB reset or catalog refresh trigger. The agent has not deployed this patch. After merge/deploy, test one fresh KK detail and playback on the supplied production origin, then normal modal/episode/progress behavior. This is request reduction and correct backoff, not a guarantee of unlimited upstream access or a completed catalog backfill. Unrelated README edits remain outside the commit.
