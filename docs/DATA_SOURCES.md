# Data sources and assets

Everything in this repository is either written for it or openly licensed. There is no customer data, no scraped data, no stock photography and no third-party request at runtime.

| Item | Path | Size | Origin | License and attribution |
|---|---|---:|---|---|
| The synthetic day: 6 technicians, 36 work orders, 9 sites, the 8-item checklist, the seeded note | `worker/fixture.ts` | 7.4 KB (with the drawings) | Written for this project, ported from the approved design prototype. Every name, site and job is invented. | Project's own. Any resemblance to a real person or place is unintended. |
| Three door drawings: before, after, latch edge | `worker/fixture.ts` (`doorSvg`) | part of the file above | Drawn by hand as SVG for this project. Each carries the words "ILLUSTRATIVE DRAWING" inside the image. Used on the landing, as the seeded photo and as the "sample drawing" a visitor can submit. | Project's own. Not photographs. |
| Recorded report templates | `fixtures/recorded-report.json` | 3.1 KB | Written by hand in the model's output format. No model produced any of it. | Project's own. |
| Check script examples: input, a clean draft, a flawed draft | `examples/job-input.json`, `job-draft.json`, `job-draft-flawed.json` | 2.4, 1.7, 1.9 KB | Written by hand, same fictional job. | Project's own. |
| Example export: the customer copy of the sample job | `examples/completion-report-FP-2262.json`, `.pdf` | 5.3 KB, 142 KB | Produced by the app itself during `npm run e2e` (the demo script, recorded mode), saved with `UPDATE_EXAMPLES=1`. | Project's own output from the fixtures above. |
| Barlow Condensed 600, 700 (Latin subset, woff2) | `public/fonts/barlow-condensed-latin-*.woff2` | 22.3, 22.4 KB | Jeremy Tribby, github.com/jpt/barlow, subset files from Fontsource. | SIL Open Font License 1.1. Full text in `public/fonts/OFL.txt`. |
| Atkinson Hyperlegible Next 400, 600, 700 (Latin subset, woff2) | `public/fonts/atkinson-hyperlegible-next-latin-*.woff2` | 12.1, 12.7, 12.7 KB | Braille Institute of America, github.com/googlefonts/atkinson-hyperlegible-next, subset files from Fontsource. | SIL Open Font License 1.1. Full text in `public/fonts/OFL.txt`. |
| App icon and favicon | `public/icons/icon.svg`, `icon-180.png`, `icon-192.png`, `icon-512.png`, `public/favicon.svg` | 0.3, 1.8, 1.8, 5.0, 0.3 KB | Drawn as SVG for this project; PNGs rendered from it by `scripts/make-icons.mjs`. | Project's own. |
| Evidence screenshots and PDFs | `evidence/` | varies | Captured from the built app by `e2e/evidence.spec.ts`. | Project's own. |
| Shared code copied from the sibling project bidpilot | `worker/meter.ts`, `worker/lib.ts`, `migrations/0001_ledger.sql`, parts of `worker/core.test.ts` | | Same author. The first line of each file names the source commit. | Same terms as this repository. |

Runtime dependencies (installed from npm, not vendored): `@anthropic-ai/sdk`, `hono`, `react`, `react-dom`, `zod`, each under its own license (MIT or Apache-2.0).

Prices in `worker/meter.ts` were read from the provider's public pricing page on 2026-11-29 and are refused as stale after 45 days.

Market observations behind the price hypothesis are public vendor pages read on 2026-11-29; they are cited in the planning notes outside this repository and nothing from them is reproduced here.
