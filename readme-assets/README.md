# README assets

Despite the name, this folder mainly holds the FlightFabric logo. The main
README has no screenshots; it links to the
[FlightFabric website](https://www.flightfabric.com/) instead.

- `flightfabric-logo.svg` is the master logo that every app icon is generated
  from. After changing it, run `npm run icons:generate`; `npm run icons:check`
  lists any icon that is out of date.
- `flight-fabric-icon.png` is the logo at the top of the main README.
  `npm run icons:generate` writes it, so don't edit it by hand.

## Website screenshots

`scripts/dev/capture-readme-assets.js` takes the app screenshots used on the
website. It renders the real app screens with sample data and doesn't use a
simulator, microphone or account.

```powershell
npm.cmd run build:backend:runtime
npm.cmd run frontend:build
node scripts/dev/capture-readme-assets.js (Get-Date -Format yyyyMMdd)
```

The images are saved to `site/flightfabric/assets/app-<date>/`, not to this
folder. Desktop images get a simple Windows-style title bar and phone images a
slim phone frame. Voice test results and toolbar install states are simulated.
Look at every image before publishing it.
