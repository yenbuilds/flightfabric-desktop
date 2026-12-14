# FlightFabric 0.14.0 · Public Alpha

## [Download for Windows (.exe)](https://github.com/yenbuilds/flight-fabric/releases/download/v0.14.0/FlightFabric.Setup.0.14.0.exe)

**Public alpha · Free · Windows 64-bit · MSFS 2024 and X-Plane 12**

In the regular desktop app, open **Settings >
About** to check for updates. If you use FlightFabric
0.12.1 or earlier, choose **Quit FlightFabric** from the system tray and run
the installer above. Your settings and flights are kept.

## What's new

- **X-Plane 12:** Use the same FlightFabric app with MSFS 2024 or X-Plane 12. Select the simulator name at the top of the window to switch.
- **X-Plane aircraft pages:** Control the ToLiss A320neo, Zibo 737-800X and the stock 737-800 and A330-300 from their own pages or by voice. Try “set heading two seven zero”.
- **X-Plane flight reviews:** Record flights in your existing Logbook. Takeoff and landing reviews use the runways from your installed X-Plane scenery.
- **Logbook:** Scored landings open in their own window with larger text, and long flights that ran out of memory now open in Replay. New recordings are nearly half the size.
- **Removed:** Cabin announcements, the phone microphone preview, experimental Autotaxi and the OBS stream widgets. Use a microphone connected to your PC for voice. Automatic pushback and taxi route guidance stay.

<details>
<summary><strong>Connecting X-Plane and finding your flights</strong></summary>

A fresh install opens in MSFS 2024 mode. To connect X-Plane, select **MSFS 2024**
at the top of the window, then **Switch to X-Plane 12**. FlightFabric restarts.
You can also change it under **Settings > General > Simulator Connection**.
You can reopen recordings from either simulator after switching. Each simulator
remembers its own aircraft selection.

</details>

<details>
<summary><strong>What has been checked in X-Plane</strong></summary>

X-Plane support is experimental, and the four aircraft have different controls.
Other X-Plane aircraft show live flight data. Pushback and taxi guidance are for
MSFS 2024 only.

- **ToLiss A320neo:** Most controls were checked on the ground. Autopilot
  handover and the flight control unit knobs were also checked in the air.
  Managed NAV and climb, LOC, APPR and autothrust still need a check in flight.
  The page needs the X-Plane 12 A320neo aircraft file.
- **Zibo 737-800X:** Most controls were checked on the ground. LNAV, VNAV,
  LVL CHG, APP and the vertical speed target still need a check in flight.
- **Stock 737-800 and A330-300:** Most cockpit functions were checked while
  parked. Their new pages still need a check with the aircraft running.
- **Landing reviews:** A complete ToLiss A320neo flight was checked live, with
  its landing scored from above 1,000 ft.
- **Another flight in the same aircraft:** Stop the recording first. Otherwise
  the new flight is added to the same recording.

</details>

<details>
<summary><strong>More changes</strong></summary>

- The installer is about 10% smaller. Setup no longer leaves a 600 MB copy of
  itself on your PC, and removes the one left by earlier versions.
- The Aircraft page has one **Control library**, listing the controls that work
  on your aircraft with their voice phrases.
- 3D maps use flat ground, so airports no longer turn into bumps when height is
  exaggerated. The Terrain setting is hidden until terrain returns.
- A loaded SimBrief plan is cleared when FlightFabric restarts. Your SimBrief
  username is kept.
- Number keys no longer switch pages. Use the sidebar or **Go to** (`Ctrl+K`).
- FlightFabric keeps running when you quit MSFS, so the Logbook and your debrief
  stay available, and it reconnects when MSFS starts again.
- The approach score's Throttle Movement check is now **Thrust Changes**,
  measured on engine N1 and marked for jets only. Saved scores are kept unless
  you rescore them.
- A pushback with the engines off no longer saves as its own short flight.
- Searching and sorting Recent flights no longer pauses FlightFabric when you
  have many saved flights.
- Aircraft pages and the MSFS toolbar panel refresh readings once a second,
  which cuts Wi-Fi traffic to phones and tablets.
- X-Plane flights save the simulator's date and time, and the 3D map is lit for
  the simulator's time of day.
- Also removed: cabin altitude readings and their warning, the Cloud, Precip and
  Rough air summary figures, aircraft pictures in reviews, the Debug telemetry
  window, Recovery Launcher in the tray menu and the takeoff heading caution.

</details>

<details>
<summary><strong>Updating the MSFS toolbar or removing the old phone certificate</strong></summary>

To update the MSFS toolbar, close MSFS, open **Settings > Devices > MSFS 2024
toolbar panel**, choose **Update** or **Reinstall**, then restart MSFS.

If you installed a **FlightFabric PC** certificate for the phone microphone,
remove its profile under **VPN & Device Management** on iPhone or iPad, or
remove the certificate under **User credentials** on Android.

</details>

<details>
<summary><strong>Installer verification</strong></summary>

The Windows installer is `FlightFabric.Setup.0.14.0.exe`. This alpha is unsigned,
so Windows may show **Unknown publisher**. GitHub lists the SHA-256 checksum
beside the installer in **Assets**.

</details>

[Getting started](https://github.com/yenbuilds/flight-fabric#readme) ·
[Licence](https://github.com/yenbuilds/flight-fabric/blob/v0.14.0/LICENSE.md) ·
[Third-party notices](https://github.com/yenbuilds/flight-fabric/blob/v0.14.0/THIRD_PARTY_NOTICES.md)

Thank you to everyone who tested flights, reported issues and supported FlightFabric.
