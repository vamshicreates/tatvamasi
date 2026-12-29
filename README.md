# Tatvamasi · Nāda to Nirvāna

Website for Smita's Tatvamasi, 100 timeless spiritual compositions from [@SmitaSpiritual](https://www.youtube.com/@SmitaSpiritual).
Live at https://tatvamasi-pi.vercel.app. Built by [Swipeup Productions](https://swipeupproductions.com/).

## Add a new song

1. Open `data/catalogue.json` and copy the first entry in `songs`.
2. Change `id`, `number`, `slug`, `youtubeId`, `title`, `duration` (seconds), `publishedAt`, `theme`, `concepts`, `artists`, `poet`, `meaning`, `credits`, `moods` and `alt`.
3. Set `artwork.frame` to 1, 2 or 3, whichever YouTube still has the least text on it
   (`https://i.ytimg.com/vi/VIDEO_ID/maxres1.jpg`, `maxres2.jpg`, `maxres3.jpg`). `zoom`, `x` and `y` crop it.
4. Commit to `main`. Vercel builds the site. Counts, latest song, filters, progress, sitemap and the song's own page update by themselves.

If something is wrong (a repeated number, a missing title, an unknown theme) the build stops, says why, and the live site stays as it was.

- `status`: `draft` and `review` songs show on Vercel preview deployments only. `published` songs go live.
- `featuredRank`: 1 to 6 pins a song to the home page. Empty places are filled with recent releases.
- `daily`: `"2027-01-14": "tv027"` chooses Today's Tatva for a date. Other days rotate through the songs.
- `reflection`: `{ "en": "…" }` adds Smita's own words to a song page once she approves them.
- `meaning.te`, and `text.te` on a concept, replace the "Available in English" label on Telugu pages.
- Share previews: run `python3 tools/og.py` after adding a song. Without it the general preview is used.
- Renamed a slug? Add `{ "source": "/tatvam/old", "destination": "/tatvam/new", "permanent": true }` to `redirects` in `vercel.json`, and the same for `/te/tatvam/…`.

This repository may be public, so keep rights and permission records out of it.

## Files

| Path | What it holds |
| --- | --- |
| `data/catalogue.json` | Every song, theme, concept, poet and feeling |
| `data/i18n.json` | Every word of the interface, in English and Telugu |
| `data/site.json` | Address, channel links, hero still, analytics provider |
| `src/` | Styles and behaviour |
| `tools/build.mjs` | Checks the catalogue and writes the site to `dist/` (`node tools/build.mjs`) |

When the final domain is ready, change `baseUrl` in `data/site.json`.

Analytics: play requests, confirmed starts, errors, theme choices, shares, saves and subscribe clicks are announced as
`tatvamasi:event` in the browser. Nothing is sent anywhere until `analytics.provider` is set to `"vercel"` in `data/site.json`.

## Go back to the version before "changes v2"

The site before the redesign is commit `927e824`. To return to it, run `git revert` on the "changes v2" commit and push,
or choose the earlier deployment in Vercel and press Instant Rollback.
