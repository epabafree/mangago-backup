# Changelog

## 3.0.0 — 2026-12-12

Full rewrite.

- New floating control panel with shelf/list toggles, CSV/JSON choice, speed setting, live progress, activity log and download buttons.
- Pages are now fetched in the background instead of navigating the tab, so runs can't get stuck in a redirect loop or a stale lock.
- Cancel at any time and download partial results.
- Retries with back-off on network errors, HTTP 429 and 5xx.
- Custom list index pagination is now followed (lists beyond page 1 were missed before).
- Duplicate items are removed and empty pages end a crawl early.
- CSV files carry a UTF-8 BOM so Excel shows non-Latin titles correctly, and cells are guarded against formula injection.
- Rating is blank (not 0) for unrated manga.
- New JSON export containing the full backup.
- No longer depends on Mangago's jQuery, and no longer silences `alert`/`confirm` on the page.
- Cleans up storage keys left by 2.x.

## 2.0.4

- Last release of "Mangago Ultimate Backup (All-in-One)".
