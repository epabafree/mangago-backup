# Website proxy (Cloudflare Worker)

The website at <https://epabafree.github.io/mangago-backup/> runs entirely in the visitor's browser, but browsers won't let one site read another site's pages. This small Worker fetches public Mangago pages on the website's behalf.

It only allows the pages a backup needs (profiles, shelves, lists, albums, topics, favorites, following and followers). It never sends cookies or logins, and it caches each page for 5 minutes to keep load on Mangago low. The free Cloudflare plan allows 100,000 requests a day.

## Deploy it (about 5 minutes, free)

**Option A: in the browser, no tools needed**

1. Sign up or log in at <https://dash.cloudflare.com>.
2. Go to **Workers & Pages**, click **Create**, then **Create Worker**. Name it `mangago-backup` and click **Deploy**.
3. Click **Edit code**, delete everything in the editor, paste in the contents of [`worker.js`](worker.js), then click **Deploy**.
4. Optional but recommended: under **Settings → Variables and Secrets**, add a text variable `ALLOWED_ORIGINS` with the value `https://epabafree.github.io`. Then only your website can use the proxy.
5. Copy the Worker's address, which looks like `https://mangago-backup.<your-name>.workers.dev`.

**Option B: from a terminal**

```sh
cd worker
npx wrangler login
npx wrangler deploy
```

## Connect the website

The live site uses `https://mangago-backup.epsit-ghodke.workers.dev`. To use a different Worker, open `index.html` in the repo root, change this line and commit:

```js
var MANGAGO_BACKUP_PROXY = '';
```

To test a Worker before committing, open the website with `?proxy=` added to the address, for example `https://epabafree.github.io/mangago-backup/?proxy=https://mangago-backup.<your-name>.workers.dev`.

## Turn on GitHub Pages

In the repo, go to **Settings → Pages**. Under **Build and deployment**, set **Source** to **Deploy from a branch**, choose **main** and **/ (root)**, then click **Save**. The site appears at <https://epabafree.github.io/mangago-backup/> about a minute later.

## Check it works

Open `https://mangago-backup.<your-name>.workers.dev/?path=/home/people/1/home/` in a browser. You should see raw HTML from Mangago. If you see an error page from Mangago or Cloudflare instead, Mangago is blocking server traffic, and the website shows a clear message telling people to use the userscript.
