```
## 1. Product rules
- Brand name: "Cinevo" (text wordmark only, red-accent, bold condensed font). Do NOT use the Netflix name, logo, or any Netflix assets.
- Interface language: Vietnamese. Keep all UI text short and functional (Phát, Thông tin khác, Danh sách của tôi, Tiếp tục xem...).
- ABSOLUTELY NO filler copy: no slogans, no motivational or movie quotes, no marketing taglines, no lorem ipsum, no "Welcome" banners, no emoji. Only real data: title, year, rating, runtime, genres, overview, cast.
- Simple, uncluttered UI. Every element must have a function.

## 3. Design tokens (CSS variables)
- Background #141414, surface #1f1f1f, elevated #2a2a2a, text #fff, muted #b3b3b3, accent red #e50914, accent hover #f6121d.
- Font: system stack "Inter", "Helvetica Neue", Arial, sans-serif. Hero title 56-72px weight 800, row title 20px weight 600.
- Radius 4px on cards, 6px on modals. Page side padding clamp(16px, 4vw, 60px).
- Easings: --ease-out: cubic-bezier(.22,1,.36,1); --ease-in-out: cubic-bezier(.65,0,.35,1). Durations: 150ms micro, 300ms standard, 600ms large.

## 4. Layout and features

### 4.1 Navbar (fixed)
- Transparent with a top-down dark gradient at scrollY=0, fades to solid #141414 after 10px of scroll (transition 300ms).
- Left: wordmark + links (Trang chủ, Phim, Mới & Phổ biến, Danh sách của tôi). Active link is bold white, others muted with hover brighten.
- Right: search icon that expands into an input (width 0 -> 260px, 300ms) with a magnifier inside and a clear button; closes on blur if empty. Then a profile avatar with a dropdown that fades and slides down 8px.
- Mobile: links collapse into a "Duyệt" dropdown.

### 4.2 Hero billboard (top of page, the main focus)
- Full width, height 80vh (min 520px). Shows featured movies from trending (take 6 with a backdrop).
- AUTO-ROTATION: switch to the next movie every 8 seconds. Transition: crossfade 800ms between backdrops, with a slow Ken Burns effect on the active backdrop (scale 1.0 -> 1.08 over 10s, slight translate), title/overview/buttons fade-up (translateY 24px -> 0, opacity 0 -> 1, 600ms, staggered 80ms).
- Left-bottom content: movie title (large, text-shadow), single meta line (year · age rating badge · runtime · top genres), overview clamped to 3 lines, two buttons: "Phát" (white bg, black text, play icon) and "Thông tin khác" (translucent gray bg, info icon). Buttons: hover scale 1.04, active scale .97.
- Right-bottom: small mute/unmute circular button and an age-rating badge with a left border, like the reference style.
- Pagination indicators: thin horizontal bars (one per featured movie). The active bar fills from left to right over exactly the 8s rotation time (use CSS animation synced with the timer). Clicking a bar jumps to that movie and restarts the timer.
- Pause rotation while the tab is hidden, while the mouse hovers the hero content, or while the trailer plays; resume afterwards. Respect visibilitychange.
- After 2.5s on a slide, if a YouTube trailer exists, fade in a muted autoplaying iframe (youtube-nocookie, controls=0, modestbranding=1, playsinline=1, loop) over the backdrop with a 600ms crossfade; fade back to the backdrop when it ends or on slide change. Mute button toggles audio via the postMessage API.
- Bottom of hero: gradient fade into the page background (linear-gradient to bottom, transparent -> #141414) plus a left-side gradient for text legibility.
- Keyboard: ArrowLeft/ArrowRight change hero slide when hero is in view.
- Swipe left/right on touch devices.

### 4.3 Content rows
- Rows overlap the hero bottom by about -80px (like the reference). Row title on the left; on row hover, a small "Xem tất cả >" label slides in.
- Row rows to include: Tiếp tục xem (only if localStorage has progress, cards show a red progress bar at the bottom), Top 10 hôm nay (large outlined numbers 1-10 overlapping the poster left edge, poster cards), Đang thịnh hành, Phổ biến, Đánh giá cao, Mới chiếu, then one row per genre.
- Carousel: horizontal overflow with scroll-snap-type x mandatory, hidden scrollbar. Left/right arrow buttons appear on row hover (fade 200ms, full height gradient hit area); clicking scrolls by one full page with smooth easing. Hide the left arrow at start and the right arrow at end. A tiny page-indicator (dashes) top-right of the row shows the current page.
- Cards: 16:9 thumbnail (backdrop w780) for normal rows, 2:3 poster for Top 10. Show only the title bottom-left on the thumbnail (no extra text). Lazy-load images with IntersectionObserver, blur-up fade-in (opacity 0 -> 1, 400ms) over a shimmer skeleton.
- Reveal-on-scroll: each row fades up (translateY 30px -> 0, 600ms) when it enters the viewport; its cards stagger in 40ms each.

### 4.4 Card hover preview (important)
- After 400ms hover delay (cancel if mouse leaves), the card scales to 1.35 and elevates (z-index above neighbors, box-shadow 0 14px 40px rgba(0,0,0,.7)) with transition 300ms var(--ease-out). Neighbor cards shift sideways smoothly so nothing overlaps awkwardly. The first visible card scales from left origin, the last from right origin.
- An info panel slides out below the thumbnail inside the enlarged card: round buttons (Play filled white, Add to list with plus/check morph, Like), a "Thông tin khác" chevron button at the right, a line with match % (green) · age badge · runtime, and up to 3 genres separated by dots.
- After 1.2s of hover, play a muted trailer preview inside the card thumbnail (crossfade). Stop it on mouse leave.
- On touch devices there is no hover preview; tap opens the detail modal.

### 4.5 Detail modal
- Opens when clicking a card, "Thông tin khác", or a search result. FLIP animation: the modal expands from the clicked card's bounding box to its centered position (500ms var(--ease-out)), backdrop dims to rgba(0,0,0,.7) with blur(2px). Close with X, Esc, or clicking outside; reverse the animation. Lock body scroll while open.
- Top: backdrop or trailer with a bottom gradient; title, Play button, add-to-list and like buttons.
- Body (two columns on desktop): year · runtime · age badge · HD badge; overview; right column: Diễn viên (first 4), Thể loại, Đạo diễn.
- Section "Phim tương tự": 3-column grid of cards with title, runtime, short overview and a plus button.

### 4.6 Search
- Debounce 350ms. While a query is active, replace the content area with a responsive grid (6 columns desktop, 2 mobile) of results with fade-in stagger. Empty state is a single plain line with the query ("Không tìm thấy kết quả cho ..."). Clearing the input restores the home view (with a fade).

### 4.7 My List
- Stored in localStorage. Add/remove with a plus -> check icon morph (rotate and scale, 250ms). Page "Danh sách của tôi" shows the grid. Persist "like" state too.

### 4.8 Player view
- Route #/watch/{id}. Full-screen black page. Video source is a config constant VIDEO_SOURCE_RESOLVER(movie) that returns a URL I provide myself (mp4 or HLS .m3u8, use hls.js from a CDN if needed); if it returns nothing, play the YouTube trailer as a fallback.
- Custom controls, auto-hide after 3s of mouse inactivity (fade 300ms, cursor hidden): back arrow + title top-left; bottom bar with play/pause, 10s back, 10s forward, volume slider (expands on hover), progress bar (thickens on hover, buffered segment in lighter gray, red played portion, round scrubber handle, time tooltip above the cursor), time remaining, speed menu (0.5x-2x), subtitles menu (if tracks exist), fullscreen toggle.
- Keyboard: Space/K play-pause, J/L ±10s, ArrowLeft/Right ±5s, ArrowUp/Down volume, M mute, F fullscreen, Esc exit. Double-click toggles fullscreen. Show a brief center icon pulse when toggling play/pause or seeking.
- Save progress to localStorage every 5s (movieId, time, duration); resume from there next time; show it in the "Tiếp tục xem" row.
- Show a buffering spinner when waiting.

### 4.9 Routing and states
- Hash routing: #/ (home), #/watch/{id}, #/list. Page transitions: fade 200ms out, 300ms in. Scroll position restored when returning from the player.
- Footer: a minimal single line with the wordmark and copyright year. Nothing else.

## 5. Animation checklist (all must be implemented)
1. Navbar transparent -> solid on scroll
2. Hero crossfade + Ken Burns + staggered text fade-up
3. Hero progress bars filling in sync with the 8s timer
4. Trailer crossfade over the hero backdrop
5. Row reveal on scroll with card stagger
6. Carousel arrow fade + smooth page scroll + page dashes
7. Card hover scale with delay, neighbor shift, info panel slide
8. Plus -> check icon morph
9. Modal FLIP expand/collapse + backdrop blur
10. Search box expand/collapse
11. Skeleton shimmer and image blur-up
12. Player control auto-hide, progress hover thicken, center pulse icon
13. Button hover/active micro-interactions
- Animate ONLY transform and opacity (GPU friendly). Use will-change sparingly. Wrap everything in a prefers-reduced-motion media query that disables Ken Burns, stagger, and scale, keeping simple fades.

## 6. Quality requirements
- Responsive: 1920px, 1280px, 768px, 390px. Cards per row: 6 / 5 / 3 / 2.
- Accessible: semantic HTML, aria-labels on icon buttons, visible focus ring, focus trap in the modal, alt text on images.
- Performance: lazy-load, cancel in-flight fetches when navigating, remove event listeners when views unmount, no layout thrash (batch reads/writes).
- Clean code: organized in sections with comments (config, state, api, components, router, player, utils). Use small functions and template literals for rendering; escape all API text before inserting into the DOM.
- Cross-browser: latest Chrome, Safari, Firefox.

## 7. Output
- Return only the complete index.html in one code block, followed by a short list of how to set TMDB_KEY and VIDEO_SOURCE_RESOLVER. No other commentary.
```