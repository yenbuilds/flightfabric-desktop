# FlightFabric 0.15.1 · Public Alpha

## [Download for Windows (.exe)](https://github.com/yenbuilds/flight-fabric/releases/download/v0.15.1/FlightFabric.Setup.0.15.1.exe)

**Public alpha · Free · Windows 64-bit · MSFS 2024 and X-Plane 12**

Check for updates in **Settings > About** on your PC. If you use 0.12.1 or
earlier, choose **Quit FlightFabric** from the system tray and run the
installer above. Your settings and flights are kept.

## What's new

- **MSFS 2024 toolbar:** Install, repair or remove the toolbar in a linked Community folder. FlightFabric shows you the actual locations before you confirm.
- **Offline drives:** If your configured packages drive is disconnected, FlightFabric waits for you to reconnect it instead of changing a copy in the default folder.
- **Toolbar removal:** Reconnect the drive and choose **Check again** to remove a remaining copy in Community2024 without reinstalling.
- **Voice control:** You can still give cockpit commands and ask about your SimBrief flight plan. Spoken cockpit status questions have been retired.
- **PMDG 777 timeline:** The standard automation events replace the separate Flight Guidance lane. Your recordings and saved scores are kept.

<details>
<summary><strong>Updating the MSFS 2024 toolbar</strong></summary>

If the toolbar already works, you can leave it installed. This update changes
how FlightFabric manages the toolbar on your PC.

Close MSFS before making changes in **Settings > MSFS 2024 toolbar panel**.
If you use linked folders, check the paths in the confirmation window.
Cancel if you do not recognise a location. Start MSFS again after making changes.

FlightFabric saves Windows folder settings in a separate backup. If you keep
other files inside the toolbar folder, move them somewhere safe before
repairing or removing it.

</details>

<details>
<summary><strong>Other changes and limitations</strong></summary>

- Generate a new preview before rescoring a flight if you created the preview in an earlier version.
- The live WebSocket `controls` message and optional command log have been retired. Flight recordings still include pilot inputs.
- X-Plane 12 support remains experimental.

</details>

<details>
<summary><strong>Installer verification</strong></summary>

The Windows installer is `FlightFabric.Setup.0.15.1.exe`. This alpha is unsigned,
so Windows may show **Unknown publisher**. GitHub lists the SHA-256 checksum
beside the installer in **Assets**.

</details>

[Getting started](https://github.com/yenbuilds/flight-fabric#readme) ·
[Licence](https://github.com/yenbuilds/flight-fabric/blob/v0.15.1/LICENSE.md) ·
[Third-party notices](https://github.com/yenbuilds/flight-fabric/blob/v0.15.1/THIRD_PARTY_NOTICES.md)

Thank you to everyone who tested flights, reported issues and supported FlightFabric.
