# Apex PPF — Car Detailing Funnel (demo)

A 3-step lead-generation funnel for a paint-protection-film (PPF) / car-detailing
business. Built as a clean, self-contained static site to demo Inflowave's
website **import** feature and the **funnel-steps** model.

## Funnel steps

| # | Step        | File            | `step_type`   | Purpose                                   |
|---|-------------|-----------------|---------------|-------------------------------------------|
| 1 | Survey      | `index.html`    | `survey`      | Qualify: coverage, vehicle, timeline      |
| 2 | Schedule    | `schedule.html` | `schedule`    | Pick a slot + capture name/email/phone    |
| 3 | Thank you   | `thank-you.html`| `thank_you`   | Confirmation + echoed booking summary     |

Flow: Survey → (on submit) → Schedule → (on submit) → Thank you.
Answers persist client-side via `sessionStorage` and are echoed on the
thank-you page.

## Files
The serveable site lives under **`public/`** (the Inflowave BYO-repo publish
pipeline serves `public/index.html` — a static site with no build step must put
its entry point there):
- `public/index.html`, `public/schedule.html`, `public/thank-you.html` — the three steps
- `public/styles.css` — shared Apple-minimal styling (black/white/grays)
- `public/script.js` — single-select chips, step advance, summary echo

## Machine-readable step hints
Each page carries `data-iw-funnel`, `data-iw-step`, and `data-iw-step-order`
on `<body>`, and forms carry `data-iw-action="submit"` + `data-iw-next` so an
importer can reconstruct the ordered funnel (survey → schedule → thank_you).

## Run locally
Just open `public/index.html` in a browser, or:
```bash
cd public && python3 -m http.server 8000
```
