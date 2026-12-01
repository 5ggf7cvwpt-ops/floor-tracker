# floor-tracker

**Senate Floor Live**: desktop and mobile viewers for the U.S. Senate floor.

Live Senate floor transcript (closed captions), floor log, both Senate calendars, bill viewer, Standing Rules,
glossary and precedents, vote analytics, alerts, watchlist and Congressional Record cross-check.

- `senate-floor-live.html`: desktop app
- `senate-floor-mobile.html`: phone app (bottom tabs, sheets)

Open either file in a browser. Live features need an internet connection. The committed builds contain no API key:
paste a free Congress.gov key (api.congress.gov/sign-up) in the Bills tab once per browser.

## Rebuild

```
python3 tools/refresh_data.py   # today's calendars + bill data; needs curl, pdftotext and a key
python3 tools/build.py          # writes both HTML files
```

Put your key in `data/config.json` as `{"congressApiKey": "..."}` (git-ignored) to build it in for local use;
`NO_KEY=1 python3 tools/build.py` builds without it.

- `src/app.html`, `src/style.css`, `src/notes.js`, `src/features.js`: the app
- `src/vendor/`: hls.js 1.5.20 (Apache-2.0)
- `data/`: senators (portraits courtesy of the U.S. Senate Historical Office), bills, calendars, Standing Rules, course glossary and precedents
- `tools/`: calendar and rules parsers, data refresh, build
