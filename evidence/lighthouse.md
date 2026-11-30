# Lighthouse (lab, emulated)

**Lab measurements, emulated mobile.** Lighthouse 12.8.2, default mobile preset (emulated Moto G Power, simulated slow 4G, 4x CPU slowdown), headless Chromium from Playwright (build 1255), against the production build served locally by `npm run preview` on a Mac. These are not field data and not a deployed site: there is no real network between the browser and the server.

Measured 2026-11-30 04:16 UTC (2026-11-29 local evening).

## Commands

```
npm run preview                                   # production build + local D1 + Worker on :8788
export CHROME_PATH="$(node -e "console.log(require('@playwright/test').chromium.executablePath())")"

# Landing: the public entry route
npx --yes lighthouse@12 http://localhost:8788/ --chrome-flags="--headless=new" --output=json --output-path=landing.json --quiet

# Phone workspace: what a technician opens. A sample session is started first and its cookie passed in,
# so Lighthouse loads the real seeded job, not the start gate.
COOKIE=$(curl -s -i -X POST http://localhost:8788/api/demo/start -H 'content-type: application/json' -d '{}' | grep -i '^set-cookie' | sed 's/^[^:]*: //; s/;.*//')
npx --yes lighthouse@12 http://localhost:8788/work --chrome-flags="--headless=new" --extra-headers="{\"Cookie\":\"$COOKIE\"}" --output=json --output-path=work.json --quiet
```

## Results

| Route | Run | Performance | Accessibility | Best practices | SEO | LCP | CLS | TBT |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `/` landing | before | 98 | 100 | 96 | 100 | 2.1 s | 0.005 | 0 ms |
| `/` landing | after | 97 | 100 | 100 | 100 | 2.3 s | 0.004 | 0 ms |
| `/work` phone workspace | before | **74** | 100 | 100 | 63 | 2.0 s | **0.987** | 0 ms |
| `/work` phone workspace | after | 98 | 100 | 100 | 63 | 2.2 s | 0.001 | 0 ms |

Targets: performance 90 or more, accessibility 95 or more, LCP 2.5 s or less, CLS 0.1 or less. One run each; scores move a point or two between runs.

## What was wrong and what changed

- **Workspace CLS 0.987 (failed).** Traced with a `layout-shift` PerformanceObserver: the loading panel's top margin collapsed through `main` and through the phone panel, so when the real content replaced it everything below jumped by 16 to 32 px, and the footer started inside the viewport and was then pushed out. Fix in `src/styles.css`: `main` and `.device` are flow roots (no margin collapsing), `main` is at least one viewport tall so the footer starts below the fold, and the phone panel reserves height while its job loads. Shifts after the fix: 0.0012 and 0.0002.
- **Landing best practices 96.** The landing asked `/api/session` on a first visit and logged the expected 401 to the console. Marketing routes (`/`, `/pricing`) no longer ask about a session.
- **Workspace SEO 63 is intended.** `/work` is served with `X-Robots-Tag: noindex`; only `/` and `/pricing` may be indexed.
- Landing LCP is within target but not by much (2.1 to 2.3 s under simulated slow 4G). The LCP element is the headline, which waits for the one script bundle (about 90 KB gzipped) because the page is rendered in the browser.

## Zoom and reflow

Checked by `e2e/evidence.spec.ts` on the landing and the phone workspace: at 320 CSS px wide, and at 640x450 CSS px with a device scale factor of 2 (a 1280 px window at 200% zoom). The test fails if any element extends past the viewport or the page scrolls sideways. Two real overflows were found and fixed this way at 320 px: the top bar (12 px) and the "Acting as" select in the footer (23 px). Screenshots: `reflow-320-landing.png`, `reflow-320-workspace.png`, `zoom-200-landing.png`, `zoom-200-workspace.png`. In the full-page workspace captures the save-state banner is drawn part-way down the page: it is `position: sticky`, and a full-page capture paints it at the scroll position of the capture, not where a user sees it.
