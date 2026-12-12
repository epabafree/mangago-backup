# Mangago Backup

A userscript that backs up your whole [Mangago](https://www.mangago.me) library to files you keep: your **Want to Read**, **Reading** and **Already Read** shelves, plus **every custom list** you've made. One click, one panel, no page hopping.

<p align="center"><img src="docs/panel.png" alt="The Mangago Backup panel after a finished backup" width="420"></p>

## Install

1. Install a userscript manager: [Tampermonkey](https://www.tampermonkey.net/), [Violentmonkey](https://violentmonkey.github.io/) or [ScriptCat](https://scriptcat.org/).
2. **[Click here to install Mangago Backup](https://github.com/epabafree/mangago-backup/raw/main/mangago-backup.user.js)** and confirm in your userscript manager.

Your manager will check this repo for updates automatically.

> On Chrome/Edge with Tampermonkey you may need to turn on **Developer mode** (or "Allow user scripts") on the extensions page before userscripts run.

## Use

1. Log in to Mangago and open your profile (any page under `mangago.me/home/people/<your id>/`).
2. Click the **Backup** button (bottom right, or next to your name on the Home tab).
3. Pick what to save and the formats you want, then press **Start backup**.

Files download automatically when it finishes. You can keep browsing in another tab while it runs. Closing the tab stops it, and the script warns you first.

## What you get

| File | Contents |
| --- | --- |
| `mangago-<id>-<date>-library.csv` | One row per manga on your shelves: Status, Title, Author, Rating, Date, Link, Thumbnail |
| `mangago-<id>-<date>-lists.csv` | One row per manga in a custom list: List, Title, Author, Rating, Date, Link, Thumbnail, List URL |
| `mangago-<id>-<date>.json` | Everything above in one structured file, the best format for re-importing later |

CSV files open cleanly in Excel, Google Sheets and Numbers (Japanese, Korean and Chinese titles included).

## Features

- **Background fetching.** Pages load in the background, so your tab never navigates away and a refresh can't leave a half-finished run stuck.
- **Progress you can see.** Live progress bar, per-shelf counts and an activity log.
- **Cancel anytime** and still download whatever was collected so far.
- **Resilient.** Retries with back-off when Mangago is slow or rate-limits, and keeps going if a single list fails.
- **Polite speed settings.** Gentle, Normal or Fast delays between page loads.
- **Private.** Nothing is sent anywhere. Your data goes straight from Mangago into files on your computer.
- Light and dark themes that follow your system.

## FAQ

**My shelves came back empty.** Make sure you're logged in. Private shelves only show up for their owner.

**Can I back up someone else's public library?** Yes. Open their profile and run it there.

**I use a Mangago mirror domain.** Add a matching `@match` line in your userscript manager's editor, e.g. `// @match https://www.example-mirror.com/home/people/*`.

**Something broke after a Mangago update.** Please [open an issue](https://github.com/epabafree/mangago-backup/issues) and paste the activity log from the panel.

## Upgrading from 2.x

3.0 is a full rewrite. Remove the old "Mangago Ultimate Backup (All-in-One)" script first so you don't get two buttons. Any leftover data from 2.x is cleaned up automatically on first run.

## License

[MIT](LICENSE) © eppy
