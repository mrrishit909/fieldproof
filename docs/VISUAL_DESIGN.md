# Visual design

Source: the approved brief and prototype for FieldProof. The product is used one-handed outdoors, so the rules are large, high contrast and literal.

## Colour

| Token | Hex | Role | Contrast |
|---|---|---|---|
| `--ink` | #0B2545 | Text, rules, borders | 15.4:1 on white, 13.3:1 on mist |
| `--blue` | #0B4F8A | Synchronized, structure, job IDs, approved | 8.4:1 on white, 7.2:1 on mist |
| `--amber` | #FFB000 | Saved on this device, the capture action, unresolved | Ink on amber 8.4:1 |
| `--white` | #FFFFFF | Surfaces | |
| `--mist` | #E8EFF6 | Ground | |
| `--rust` | #8A2A0B | Sync failed, rejected by code. Nothing else | 8.7:1 on white |

Every text pair is at least 7:1; the axe scan runs the enhanced-contrast rule on the main screens. **State is always also a word**: "Saved on this device", "Synchronized", "Sync failed", "Conflict", "Unresolved". Colour never carries meaning alone. Amber means one thing on the phone: this is still only here.

## Type

| Face | Weights | Role |
|---|---|---|
| Barlow Condensed | 600, 700, uppercase | Job IDs, status chips, section heads, schedule blocks, the save-state word |
| Atkinson Hyperlegible Next | 400, 600, 700 | Controls and all running text |

Fallbacks: Arial Narrow, Verdana. Scale in px: 15, 16, 18, 22, 24, 32, 44, 56, 96. Body is 18 on the phone and 16 on a desktop. Line height 1.5. Reading widths: pitch 34em, findings 38em, dialog 32rem. The customer copy uses the text face for its headings, not the condensed face: it is a document for someone outside the trade.

## Space and targets

4 px unit; spacing 8, 12, 16, 24. Phone controls are 56 px high, 48 px minimum everywhere, enforced by a test. Borders are 2 px ink; no shadows except the focus ring and the action bar's edge. Focus is a 3 px ink outline at 2 px offset plus a 7 px amber ring, visible on white, blue and amber.

## Compositions

| Width | Landing | Workspace |
|---|---|---|
| 320 to 767 | Headline, the action, then the record plate; pitch after the record | One column: save-state banner (sticky), signal row, current job, one capture card, report gate, checklist, what this phone sent, rest of the day |
| 768 to 1023 | Headline and action above; the plate with the drawing beside its captions | Two columns under the banner and job: act (capture, report) and review (checklist, sent) |
| 1024 and up | The record fills 8 of 12 columns, the pitch 4 | Dispatcher schedule (technicians against hours), the job ledger, and the phone as a 416 px live panel. Below 1280 the ledger folds the technician under the site. |

The crew report is a working sheet with a sign-off column; on a phone the sign-off becomes a bar fixed to the bottom. The customer copy has a different hierarchy on purpose: outcome and acceptance first, then the before and after pair, then the lines with their sources, with no job-number plate.

## Images

Original SVG drawings, labelled "ILLUSTRATIVE DRAWING" inside the image. Record pair 4:3 on the phone and 16:10 on a desktop, cropped from the top so the label stays. Queue thumbnails 56 px square. No stock photos, no logos, no faces.
