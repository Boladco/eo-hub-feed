# EO Hub live feed

Every 6 hours GitHub Actions runs `scraper/scrape.mjs` (IDEX exhibitors and products, brochures, defence news)
and publishes the result with GitHub Pages. The EO Hub app downloads `manifest.json` and `patch.json` in the background.

- `web/data/` is a copy of the data built into the app; the feed only carries what changed since then.
  Copy it again from the app whenever the app ships with new built-in data.
- `media/` holds brochures that are not on IDEX; they are published under `media/`.
- `feed/` is the starting point for the very first run.

Run it by hand: Actions → "Scrape show data" → Run workflow.
