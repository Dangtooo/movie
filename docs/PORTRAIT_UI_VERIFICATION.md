# Portrait movie UI — local verification

## Change
- Catalog/carousel/favorite/similar movie cards use a 2:3 frame and the normalized provider `poster_url` first, not the landscape thumbnail.
- Detail dialog uses a portrait poster alongside title/metadata/story/actions, keeping Cinevo charcoal/red/white, typography and 6px corners. Mobile puts description/actions below the poster/title row.
- Trailer is opt-in and mounted in its own 16:9 section **below** the movie summary. It never replaces/crops into the poster. Expand/collapse, retry/unavailable feedback and a normal YouTube link remain available.
- Portrait-card hover retains quick actions but does not autoplay a landscape trailer over the poster. Hero backdrop behavior is unchanged.
- No backend, catalog ingestion, authentication or playback-source changes.

## Verified
- `cd frontend && npm test`: **110 passed**.
- `npm run build`: passed (existing large Player chunk advisory remains).
- Local frontend rebuilt/restarted, checked through Orca embedded Chromium with an isolated QA account.
- Six real listing images were portraits: 1365×2048, 2000×3000, 336×504, 336×504, 283×504, 336×504; frames measured 224×336. No horizontal overflow.
- **White Album 2**: real provider portrait/detail metadata, desktop and 390px mobile layout. Mobile dialog 366px wide; portrait 110×165; no horizontal overflow. This source record has no trailer, so no invented trailer button.
- **Biệt Đội Siêu Anh Hùng 4: Hồi Kết**: real provider trailer. Clicking Xem trailer mounted YouTube below the summary; no iframe in the portrait header. Desktop frame 958×539; 390px-mobile frame 328×185. YouTube loaded its official trailer/player during the check. Not a guarantee of all third-party trailers/devices.
- Unit tests cover portrait URL selection, explicit trailer placement/toggle, unavailable/retry feedback, Escape dismissal and restoring body scroll/focus.

Screenshots:
- `screenshots/portrait-detail-desktop.png`
- `screenshots/portrait-detail-mobile.png`
- `screenshots/portrait-trailer-below.png`

No production deployment or physical iPhone verification in this UI change. Existing unrelated README edits are left uncommitted.
