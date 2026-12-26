<div align="center">
  <img src="readme-assets/flight-fabric-icon.png" width="112" alt="FlightFabric logo">
  <h1>FlightFabric for MSFS 2024 and X-Plane 12</h1>
  <p><strong>Control your airliner by voice or from another screen.</strong></p>
  <p>Live flight data, automatic recording, and landing reviews for Microsoft Flight Simulator 2024 and X-Plane 12.</p>
  <p>
    <a href="https://www.flightfabric.com/download/windows/"><strong>Download for Windows (.exe)</strong></a>
    &nbsp;&middot;&nbsp;
    <a href="https://www.flightfabric.com/">Website</a>
    &nbsp;&middot;&nbsp;
    <a href="RELEASE_NOTES.md">What's new</a>
  </p>
  <p><strong><span data-release-channel>Public alpha</span></strong> · v<span data-release-version>0.15.1</span> · Windows 64-bit · Free</p>
  <p data-release-note>Still in development. Expect bugs and incomplete aircraft support.</p>
</div>

FlightFabric is built for high-fidelity third-party airliners from developers
such as PMDG, Fenix, FlyByWire, iniBuilds and ToLiss. Set a heading, change the selected
altitude or switch on the lights with your voice, from a phone or tablet, or
from a window beside the simulator. It can also record each flight
automatically, and after landing it shows how the approach, touchdown and
rollout went.

Screenshots, a short cockpit demo and setup guides are on the
[FlightFabric website](https://www.flightfabric.com/).

> [!IMPORTANT]
> FlightFabric is free, experimental alpha software for consumer flight
> simulators. It is not certified, approved, or intended for real-world aviation.
> Do not rely on it for real-world operations, navigation, training, or safety
> decisions.

## What it does

- **Control the aircraft.** Use voice commands on your PC, or on-screen controls
  made for each supported aircraft on your PC, a phone, a tablet or another
  computer.
- **Follow the flight.** See your position, route progress, speed, altitude,
  aircraft state, warnings and SimBrief plan as you fly.
- **Review what happened.** Replay the flight path and timeline, then check
  approach stability, touchdown, centreline tracking and rollout.

## Get flying

Use your own PC on a trusted private network. Don't use FlightFabric on
work or school computers or networks.

1. [Download FlightFabric for Windows](https://www.flightfabric.com/download/windows/).
2. Run the installer and follow the steps.
3. Open FlightFabric and start your simulator. It connects to MSFS 2024 by
   default. For X-Plane 12 (from version 0.14.0), choose **Settings > General >
   Simulator Connection > X-Plane 12 Web API (experimental)**, save, and restart
   FlightFabric.

The download is the full Windows 64-bit installer. You don't need the
**Source code** archives on GitHub.

### Expect a Windows warning

The alpha installer isn't code signed yet, so Windows can't verify who
published it. The first time you run it, SmartScreen shows a red **Windows
protected your PC** screen. This is normal for a small unsigned app and isn't a
virus report.

1. Select **More info**. The screen then shows the app name and **Unknown
   publisher**.
2. Check that the app is `FlightFabric.Setup.<version>.exe` and that you
   downloaded it from the link above, then select **Run anyway**.

The website's [installation help](https://www.flightfabric.com/install/)
walks through each step.

If there's no **Run anyway** option, or Windows reports a virus or other
threat, stop and [report the exact warning](https://github.com/yenbuilds/flight-fabric/issues).
Don't turn off antivirus, SmartScreen or Smart App Control to install
FlightFabric.

<details>
<summary><strong>Optional: check the downloaded file</strong></summary>

To check your download, compare its SHA-256 checksum with the value GitHub
shows beside the installer on the
<a data-release-notes href="https://github.com/yenbuilds/flight-fabric/releases/tag/v0.15.1">release page</a>.
You don't need to do this to install the app.

</details>

## Voice control

The first-run introduction asks whether to turn on voice control. You can
change that later in **Settings > Voice**, where you can also choose a
push-to-talk key or controller button. The talk button is on the **Aircraft**
page. With voice control off, FlightFabric doesn't listen for commands or look
for microphones.

With voice control on, **Test microphone** in the voice settings checks your
microphone and speech recognition without the simulator running. Say the
phrase shown, then see what was heard or play back your recording. The test
sends nothing to the aircraft. **Test spoken feedback** checks your speakers or
headset.

FlightFabric recognises speech on your PC. It processes microphone audio in
memory while you hold the talk button and briefly after you let go to catch
your last word. It never saves, logs or sends that audio over the network.

**Use FlightFabric 0.14.1 or later for voice control.** In 0.10.0 through
0.14.0, if you enabled phone and tablet access, connected browsers could
receive desktop push-to-talk transcripts without pairing. Until you update,
turn off **Use FlightFabric on phones and tablets** and restart FlightFabric.
From 0.14.1, the transcript stays in the desktop app. The MSFS toolbar
shows listening and command status without your words.

FlightFabric can also read results aloud using a Windows voice or its built-in
offline Kokoro voices.

Voice commands work with any aircraft FlightFabric has controls for, and are
most complete on the aircraft under [Aircraft support](#aircraft-support).
Depending on the aircraft, you can set autopilot targets and modes, operate
common controls such as lights and flaps, and run presets. FlightFabric detects the loaded aircraft and shows the
commands that work with it.

You can also [add your own voice phrases and MSFS controls](backend/aircraft/profiles/README.md#custom-controls-and-voice)
using local YAML files, including changing one control on a supported aircraft.

## Aircraft support

Dedicated controls and voice commands cover high-fidelity third-party airliners
in MSFS 2024, including the PMDG 737 and 777, Fenix A32X, FlyByWire A32NX and
iniBuilds A350.
Other aircraft still show live flight data. The website's
[aircraft pages](https://www.flightfabric.com/aircraft/) list every supported
aircraft, what works on each and what has been tested.

In X-Plane 12 (from version 0.14.0), the stock 737-800 and A330-300, the Zibo
737-800X and the ToLiss A319, A320 and A321 have experimental cockpit controls and voice
commands in the desktop app. ToLiss cockpit checks cover the A320neo so far.
Other X-Plane aircraft show live flight data. Flights from both
simulators go into the same Logbook.

MSFS 2020 isn't supported or tested.

## Use FlightFabric on another screen

### Phone, tablet or second computer

Connect both devices to the same trusted private network. Browser traffic
isn't encrypted, so don't use work, school, guest or public networks.

1. On the simulator PC, choose **Connect phone** in FlightFabric.
2. Turn on **Use FlightFabric on phones and tablets**. Keep **Allow aircraft
   controls on paired devices** on to use controls from the device, or turn it
   off for a read-only screen.
3. Save, then restart FlightFabric.
4. Scan the QR code with your phone's camera, or type the address shown. No app
   is needed.
5. Choose **Request access** on your device. Match the six-digit code on the
   PC and choose **Approve viewing only** or **Approve controls**. Starting
   with 0.14.1, every browser needs your approval, even for viewing only.

Browser approval lasts up to 12 hours and ends when FlightFabric restarts.
Starting a new flight does not require another code.

After your first tap, the page keeps the screen awake while it's open, so it
can stay on for the whole flight.

### Panel Studio (in development)

On a device approved for controls, open **Controls → Panels** with the
matching aircraft loaded. **Default Panels** come with FlightFabric.
You can open the 737 **Radios** panel straight away, even if you've never
saved a panel.

To customise it, open **Panel Studio** on the PC, select the aircraft and
choose **Radios → Copy & edit → Save copy**. Your version appears under
**My Panels**. Choose **Edit** to change or delete it, or **Duplicate** to
start another panel. You can also start from scratch with **New**.

The original stays available. Updates can improve the defaults without
replacing your saved layouts.

### Inside MSFS 2024

Close MSFS, then open **Settings > MSFS 2024 toolbar panel** in FlightFabric and
choose **Install** for your MSFS 2024 installation. Next time you fly, a
**FlightFabric** button in the in-flight toolbar opens a panel with your
SimBrief summary, aircraft presets, voice commands and questions for the current
aircraft, push-to-talk status, your last landing and the flight phase. The panel only
connects to FlightFabric on the same PC.

Toolbar updates are manual. When **Toolbar update required** appears, close
MSFS, choose **Update** in the same settings section, then restart MSFS.
Most desktop updates need no changes in MSFS. If you change FlightFabric's
network ports, choose **Update ports**.
The [toolbar panel guide](https://www.flightfabric.com/msfs-2024-toolbar-panel/)
has more detail.

**Pushback & taxi** can push you back from the gate. Choose your departure
airport and runway, check the preview, release the parking brake and select
**Start pushback**. FlightFabric pushes the aircraft back, turns it towards the
taxi route for your runway and stops. You then taxi yourself along the route.
The same controls are on the **Aircraft** page in the main app.

## Build from source

Most people should use the installer above. These steps are for building
FlightFabric yourself.

<details>
<summary><strong>Requirements and setup</strong></summary>

### Requirements

- Node.js 22.12 or newer
- npm
- Windows for the full Electron and MSFS workflow
- Microsoft Flight Simulator 2024 or X-Plane 12 for simulator testing
- Microsoft Flight Simulator 2024 SDK for `SimConnect.dll`
- Rust with `cargo` on `PATH`
- Visual Studio Build Tools 2022 or newer with the **Desktop development with
  C++** workload, or another MSVC toolchain that provides `link.exe`

Confirm Rust and the Microsoft linker are available:

```powershell
cargo --version
Get-Command link.exe
```

Install the project dependencies:

```powershell
npm install
npm --prefix backend install
npm run frontend:install
npm run electron:install
```

Fetch the required local airport and runway data before running FlightFabric
from source or running the complete test suite:

```powershell
npm run data:sync:required
```

Build and start the desktop app:

```powershell
npm run electron
```

To run only the backend and use FlightFabric in a browser, build the frontend
and backend, start the backend, then open `http://localhost:8100`:

```powershell
npm run frontend:build
npm run build:backend:runtime
npm --prefix backend start
```

In 0.14.1 or later, choose **Request access** in the local browser.
Type `approve` followed by a space and the six-digit code in the terminal
that started FlightFabric. This grants that browser desktop access.
The Electron app connects automatically.

Run the dead-code audit after changing entry points, imports, exports, or
dependencies:

```powershell
npm run dead-code
```

Knip's runtime-loaded entry points are documented in `knip.json`. Review its
findings before removing code; the audit does not delete files automatically.
Browser test fixtures are served as HTML script entry points, with `vue` and
`pinia` resolved from the frontend installation by the test Vite aliases. Root
`ajv`, `ajv-formats`, and `dotenv` dependencies support the compiled backend in
`dist/`, so they are retained even though their source imports live in `backend/`.

</details>

<details>
<summary><strong>Provide SimConnect.dll</strong></summary>

`SimConnect.dll` is not included in the public source mirror. It is Microsoft's
proprietary runtime, and its redistribution terms are uncertain; the
FlightFabric AGPL does not cover it.

1. In Microsoft Flight Simulator 2024, enable **Developer Mode** under General
   options.
2. From the Developer Mode toolbar, choose **Help**, then **SDK Installer**, and install
   the SDK. See Microsoft's
   [SDK installation guide](https://docs.flightsimulator.com/msfs2024/html/1_Introduction/SDK_Overview.htm).
3. Locate the DLL, normally at:

   ```text
   C:\MSFS 2024 SDK\SimConnect SDK\lib\SimConnect.dll
   ```

The build detects that location automatically. For a custom SDK location, copy
the DLL to:

```text
backend\telemetry-provider\simconnect\SimConnect.dll
```

or set `FF_SIMCONNECT_DLL_PATH` before building:

```powershell
$env:FF_MSFS2024_SDK_ROOT = 'D:\MSFS 2024 SDK'
$env:FF_SIMCONNECT_DLL_PATH = Join-Path $env:FF_MSFS2024_SDK_ROOT 'SimConnect SDK\lib\SimConnect.dll'
npm run build
```

The repository DLL takes priority, followed by the compiled backend copy,
`FF_SIMCONNECT_DLL_PATH`, then installed SDK locations. Windows packaging
requires the DLL from the latest **retail** MSFS 2024 SDK and access to
Microsoft's SDK release feed. The reviewed version and SHA-256 checksum in
`scripts/simconnect-runtime.json` identify the DLL extracted from Microsoft's
official SDK archive. The selected, staged and packaged DLLs must match that
record. Preview SDKs are excluded. A stale repository or compiled copy fails
the build even when a newer fallback is available.

For a custom SDK installation, set `FF_MSFS2024_SDK_ROOT` to its root directory
(containing `version.txt` and `SimConnect SDK`). An SDK installation is optional
when the DLL matches the current provenance record. Without that record, the
guard checks the installed SDK's version and DLL instead. A stale or invalid
record must be refreshed after verifying the new official archive; it cannot
be bypassed by a fallback. Run `npm run release:simconnect:check` for
the read-only online check before building; `npm run test:simconnect-sdk` runs
the offline regression tests without requiring an installed SDK.

Do not commit the DLL to a public fork. Review the
[Microsoft Flight Simulator SDK licence](https://docs.flightsimulator.com/msfs2024/html/1_Introduction/SDK_EULA.htm)
that applies to your installation.

</details>

<details>
<summary><strong>Provide the offline voice model</strong></summary>

Offline voice recognition uses the Apache-2.0
`sherpa-onnx-streaming-zipformer-en-2023-06-21` English LibriSpeech + GigaSpeech
model. Its weights are build
inputs, pinned to an immutable upstream revision, and are not stored in Git.

The first `npm run electron` or `npm run build` downloads the roughly 181 MiB
runtime subset from a pinned upstream revision, checks every file against the
sizes and SHA-256 values in `electron/voice/voice-model-manifest.js`, then caches it
under `electron/resources/models/`. The same step downloads the Apache-2.0
Kokoro-82M voices used for offline spoken feedback (a 334 MiB archive, checked
against its pinned SHA-256) and caches them in the same folder. Later builds
reuse the verified cache. Packaged apps include both models and never download
them at runtime.

For an offline build, download and extract Sherpa's
[`sherpa-onnx-streaming-zipformer-en-2023-06-21` archive](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-en-2023-06-21.tar.bz2)
and point `FF_VOICE_MODEL_DIR` at the extracted directory. Also download the
[`kokoro-multi-lang-v1_0` archive](https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_0.tar.bz2)
and point `FF_KOKORO_ARCHIVE` at the file:

```powershell
$env:FF_VOICE_MODEL_DIR = 'D:\models\sherpa-onnx-streaming-zipformer-en-2023-06-21'
$env:FF_KOKORO_ARCHIVE = 'D:\models\kokoro-multi-lang-v1_0.tar.bz2'
npm --prefix electron run provision:voice-model
```

The repository supplies the BPE vocabulary for aviation hotwords, so
`FF_VOICE_MODEL_DIR` needs only the upstream encoder, decoder, joiner, and
`tokens.txt` files. Provisioning fails if any required file differs from the
pinned contents.

</details>

<details>
<summary><strong>Run and package the app</strong></summary>

Run the Electron app from source:

```powershell
npm run electron
```

Build the packaged Windows app:

```powershell
npm run build
```

Packaged output is written to `dist/electron`.

</details>

## License and Corresponding Source

FlightFabric is free software, licensed under the
[GNU Affero General Public License version 3](LICENSE.md),
`AGPL-3.0-only`. Complete corresponding source for each released version is
available from the [FlightFabric releases page](https://github.com/yenbuilds/flight-fabric/releases).

The public repository is a source mirror. Each update preserves the latest
development commit's message and includes a `Source-Commit` reference for
traceability.

Notices, source links, and licence terms for third party components are in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## More information

- [Website](https://www.flightfabric.com/): screenshots, demo, aircraft pages and setup guides
- [Release notes](RELEASE_NOTES.md)
- [Safety notice](SAFETY-NOTICE.md)
- [How FlightFabric uses AI](AI_POLICY.md)
- [Security policy](SECURITY.md)
