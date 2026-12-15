# Mangago Backup

A userscript that backs up your whole [Mangago](https://www.mangago.me) profile into **one Excel workbook**: your shelves, custom lists, albums and every photo in them, topics and replies, favorites, and who you follow. One click, one file, nothing leaves your browser.

Mangago won't be around forever. This exists so years of reading history, notes and collections don't vanish with it.

<p align="center"><img src="docs/panel.png" alt="The Mangago Backup panel after a finished backup" width="420"></p>

## Two ways to use it

| | **Website** | **Userscript** |
| --- | --- | --- |
| Install | Nothing. Open [epabafree.github.io/mangago-backup](https://epabafree.github.io/mangago-backup/), paste your profile link | A userscript manager plus this script |
| What it can see | Public profile data | Everything, including private shelves (runs while you're logged in) |
| Output | Same Excel workbook | Same Excel workbook |

The website and the userscript share one engine (`mangago-backup.user.js`), so they always produce the same workbook. The website uses a small Cloudflare Worker to read public Mangago pages. See [`worker/README.md`](worker/README.md) for how to deploy it.

## Install the userscript

1. Install a userscript manager: [Tampermonkey](https://www.tampermonkey.net/), [Violentmonkey](https://violentmonkey.github.io/) or [ScriptCat](https://scriptcat.org/).
2. **[Click here to install Mangago Backup](https://github.com/epabafree/mangago-backup/raw/main/mangago-backup.user.js)** and confirm in your userscript manager.

Your manager will check this repo for updates automatically.

> On Chrome/Edge with Tampermonkey you may need to turn on **Developer mode** (or "Allow user scripts") on the extensions page before userscripts run.

## Use

1. Log in to Mangago and open your profile (any page under `mangago.me/home/people/<your id>/`).
2. Click the **Backup** button (bottom right, or next to your name on the Home tab).
3. Pick what to save, then press **Back up to Excel**.

The `.xlsx` file downloads automatically when it finishes. You can keep browsing in another tab while it runs. Closing the tab stops it, and the script warns you first.

## What you get

One file, `mangago-backup-<name>-<date>.xlsx`, with a sheet for each part of your profile:

| Sheet | One row per… | Includes |
| --- | --- | --- |
| **Summary** | section | Who, when, and a completeness check: what was saved vs. what your profile says you have |
| **Library** | manga on your shelves | Shelf, title, author, your rating, date marked, your tags, your notes, status, release year, links |
| **Lists** | custom list | Name, description, item count, created/updated dates, recommends |
| **List Items** | entry in a list | Position, manga or album, author, genres, site score, the list's note for that entry, date added |
| **Albums** | album | Name, description, photo count, created date, cover |
| **Album Photos** | photo | Album, caption, photo page and full-size image link |
| **Topics** | topic you posted | Date, title, full text, likes, reply count, which manga it's on |
| **Topic Replies** | reply under your topics | Who replied, when, and what they said |
| **Favorites** | favorite | Type (album, topic, manga…), title, excerpt, date marked |
| **People** | person | Following or follower, name, profile link |

Every sheet has a frozen header row, filters, and clickable links. Emoji are kept, and dates are written as `YYYY-MM-DD HH:MM` so they sort correctly. It opens in Excel, Google Sheets, Numbers and LibreOffice.

## Features

- **Background fetching.** Pages load in the background, so your tab never navigates away and a refresh can't leave a half-finished run stuck.
- **Progress you can see.** Live progress bar, per-shelf counts and an activity log.
- **Completeness check.** The Summary sheet compares what was saved against the counts on your profile, so you can see if anything is missing.
- **Cancel anytime** and still download whatever was collected so far, as a file marked `-partial`.
- **Resilient.** Retries with back-off when Mangago is slow or rate-limits, and keeps going if a single list or album fails.
- **Polite speed settings.** Gentle, Normal or Fast delays between page loads.
- **Private.** Nothing is sent anywhere. Your data goes straight from Mangago into a file on your computer.
- Light and dark themes that follow your system.

## FAQ

**How long does it take?** Most profiles finish in a few minutes. Huge albums take longest: each page holds 18 photos, so an album of 3,000 photos is about 170 page loads. Untick **Album photos** for a quick run.

**My shelves came back empty.** Make sure you're logged in. Private shelves only show up for their owner.

**Can I back up someone else's public library?** Yes. Open their profile and run it there.

**I use a Mangago mirror domain.** Add a matching `@match` line in your userscript manager's editor, e.g. `// @match https://www.example-mirror.com/home/people/*`.

**Something broke after a Mangago update.** Please [open an issue](https://github.com/epabafree/mangago-backup/issues) and paste the activity log from the panel.

## Made by

**eppy**: follow [@epppyyy on Twitter](https://x.com/epppyyy) for updates and new tools.

## License

[MIT](LICENSE) © eppy
