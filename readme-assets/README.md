# README assets

The root README has no screenshots, tour GIF or installer images. It links to
the [FlightFabric website](https://www.flightfabric.com/), which holds the
current screenshots and demo, so they are kept in one place. The README
screenshots, tour GIF and SmartScreen image were removed on 10 December 2026;
earlier versions remain in Git history.

## Logos

- `flightfabric-logo.svg` is the canonical logo source. Regenerate the
  application icons with `npm run icons:generate` and check them with
  `npm run icons:check`. See
  [logo ownership](../docs/FRONTEND-TAILWIND-THEMING.md#product-logo).
- `flight-fabric-icon.png` is the logo at the top of the root README.
- `flightfabric-logo-1.png` is the blog's custom logo (see
  `site/blog-theme/README.md`).

## Link preview card

`social-card.html` is the source of the image shown when the website is shared.
It uses `social-card-cockpit.jpg` (a frame from the published voice demo, cropped
above its caption) and the website's phone presets capture. Open it in Chrome at
1200 x 630, save the screenshot as `site/flightfabric/assets/social-card-<date>.jpg`
and update the `og:image` and `twitter:image` links, including the one in
`scripts/generate-aircraft-pages.js`.

## Website screenshots

`scripts/dev/capture-readme-assets.js` renders the real app components with the
offline workbench fixture and sample data; no simulator, microphone or account
is contacted. It writes website screenshots to
`site/flightfabric/assets/app-<date>/` and nothing to this folder, despite its
name.

```powershell
npm.cmd run build:backend:runtime
npm.cmd run frontend:build
$captureDate = Get-Date -Format yyyyMMdd
node scripts/dev/capture-readme-assets.js $captureDate
```

The argument is a `YYYYMMDD` capture date. Full-window captures and the capture
report are kept under `.tmp/readme-assets-<date>/`. Desktop crops get a static
Windows-style title bar and phone captures a slim phone frame; the framing does
not change the captured interface. Voice-test results and toolbar installation
states are simulated fixture data.

Inspect every image before publishing: check for legible text, complete images
and useful framing, and make sure no cursor labels or automation overlays are
visible.
