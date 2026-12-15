# Changelog

## 3.1.0 — 2026-12-15

- **New website:** back up any public profile at epabafree.github.io/mangago-backup with no install. It runs the same engine as the userscript.
- **One Excel file** instead of separate CSV/JSON downloads, with a sheet for each section, a Summary sheet, frozen headers, filters and clickable links.
- **New: albums and every photo in them** (caption, photo page, full-size image link).
- **New: topics you've posted, with their replies.**
- **New: favorites, following and followers.**
- **Shelves now include** your tags, personal notes, rating label, publication status and release year.
- **Custom lists fixed:** list entries are now read correctly (author, genres, site score, the list's note per entry, date added), including albums saved in lists. List descriptions and created/updated dates are saved too.
- Completeness check on the Summary sheet compares saved counts with your profile's counts.
- Emoji in titles, notes and comments are restored instead of dropped.
- Dates in every format Mangago uses are converted to sortable `YYYY-MM-DD HH:MM`.
- Sidebar widgets are no longer picked up as your own data.

## 3.0.0 — 2026-12-12

First public release.

- Backs up Want to Read, Reading and Already Read shelves, plus every custom list.
- Floating control panel with shelf/list toggles, CSV/JSON choice, speed setting, live progress, activity log and download buttons.
- Pages are fetched in the background, so the tab never navigates away.
- Cancel at any time and download partial results.
- Retries with back-off on network errors, HTTP 429 and 5xx.
- CSV files open correctly in Excel with non-Latin titles, and cells are guarded against formula injection.
- Full backup also available as one JSON file.
