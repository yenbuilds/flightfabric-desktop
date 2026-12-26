# FlightFabric desktop app

This folder holds the Electron app that runs FlightFabric on Windows. It owns
the main window, tray menu, settings, updates, voice control and packaging, and
it runs the backend as a child process.

For the tools you need first (Node.js, Rust, the MSVC linker, `SimConnect.dll`
and the voice models), see [Build from source](../README.md#build-from-source)
in the main README.

## Run from source

```powershell
npm install
npm run electron:install
npm run electron
```

`npm run electron` builds the frontend and backend before it opens the app.

## Build the installer

```powershell
npm run build
```

The build compiles the backend, the Rust SimConnect sidecar and the frontend,
then packages the app. It downloads airport data if your copy is missing or out
of date. At the end it starts the packaged backend from an empty folder, so a
previous install can't hide a broken package.

You'll find the output in `dist/electron/`:

- `FlightFabric Setup <version>.exe`, the installer
- `FlightFabric <version>.exe`, a portable build for local testing
- `win-unpacked/FlightFabric.exe`, the unpacked app

Builds are unsigned unless you set `CSC_LINK` and `CSC_KEY_PASSWORD`, or
`WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD`.

For a release, `npm run electron:release` runs the release checks, builds the
installer and tests the packaged app. Only the installer is published, as
`FlightFabric.Setup.<version>.exe`.

## Main files

- `main.js` creates the window and tray and starts and stops the backend.
- `preload.js` gives the page a small `window.electronAPI` bridge.
- `voice/` runs voice control.
- `update/` checks for, verifies and installs updates.
- `backend-process/` starts, watches and stops the backend.
- `msfs/` finds MSFS and sets up the toolbar panel and the PMDG SDK.
- `window/` restores the window position and builds the menu.
- `security/` decides which links open, which pages can call the app and
  which permissions they get.
- `scripts/` builds the app and is not packaged. `build-electron.js` runs the
  build.

## Settings

Settings are stored in `%APPDATA%\Flight Fabric\Settings\settings.json`.
Environment variables override that file, and the file overrides the defaults.
Backend changes apply after you restart the app.

## Phones and tablets

Remote access is off by default. Turn on `network.remoteAccess` only on a
trusted private network. Browser traffic isn't encrypted, so don't use work,
school, guest or public networks.

Every browser needs approval on the simulator PC, even for viewing only.
Match the six-digit code before approving access. Aircraft controls also
require `network.remoteAircraftControl`, which is on by default. Approval
lasts up to 12 hours or until FlightFabric restarts. See the
[phone and tablet setup steps](../README.md#phone-tablet-or-second-computer).

Paired devices cannot change settings or reach recordings, history or profiles.

If a phone can't connect:

1. Use the full address shown on the simulator PC.
2. Check that `network.remoteAccess` is on.
3. Allow FlightFabric through Windows Firewall on private networks. The
   installed app runs as `FlightFabric.exe`; a backend started with
   `npm --prefix backend start` runs under Node.js.
4. Put the phone on the same Wi-Fi and make sure the router doesn't isolate
   devices.
5. Check for a VPN, Private Relay or DNS filter blocking local traffic.

## Troubleshooting

**Cannot find module `electron`.** Run `npm run electron:install`.

**Cargo was not found.** Install Rust, then open a new terminal:

```powershell
winget install --id Rustlang.Rustup -e --source winget
```

**The backend won't start.** Run `npm run build:backend:runtime`, then
`npm run test:electron`.

**The packaged app looks out of date.** Run `npm run build` again.
