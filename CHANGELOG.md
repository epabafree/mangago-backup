# Changelog

## 3.0.0 — 2026-12-12

First public release.

- Backs up Want to Read, Reading and Already Read shelves, plus every custom list.
- Floating control panel with shelf/list toggles, CSV/JSON choice, speed setting, live progress, activity log and download buttons.
- Pages are fetched in the background, so the tab never navigates away.
- Cancel at any time and download partial results.
- Retries with back-off on network errors, HTTP 429 and 5xx.
- CSV files open correctly in Excel with non-Latin titles, and cells are guarded against formula injection.
- Full backup also available as one JSON file.
