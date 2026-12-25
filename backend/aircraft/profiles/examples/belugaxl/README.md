# Airbus BelugaXL trial

This personal profile targets the [Standard Edition A330-743L](https://flightsimulator.zendesk.com/hc/en-us/articles/12702272798364-Microsoft-Flight-Simulator-2024-FAQ).
The exact title `A330-BelugaXL` comes from a recorded MSFS 2024 SimConnect session.
Other A330s and other widebodies keep their existing bindings.

**Trial status.** MSFS reported changes to both lights. It did not report
changes to the three FCU targets. See [live results](#verification-on-25-december-2026)
before relying on the panel or voice phrases.

## Try it

1. Use a FlightFabric build with [custom YAML support](../../README.md#custom-controls-and-voice).
   Place [belugaxl.yaml](belugaxl.yaml) in `%APPDATA%\Flight Fabric\Custom\Aircraft`
   and restart FlightFabric. Leave aircraft matching on automatic.
2. In **Panel Studio**, choose **Airbus BelugaXL (A330-743L)**, then **New panel → Import from file**.
   Open [FlightFabric-BelugaXL.json](FlightFabric-BelugaXL.json) and save the copy.
3. For a first live check, load the BelugaXL parked. Note the beacon switch and light
   state, try “red beacon on” or “red beacon off”, check the actual aircraft, then
   restore the original state. A sent command alone does not establish movement.

The profile uses FlightFabric’s existing standard MSFS actions. Its additions are
the exact aircraft match, separate panel library and eleven personal phrases.
The two ground spoiler phrases are built in. To disable the profile, move the
YAML file out of the folder and restart. The saved panel stays in its library.

## Control reference

The [iniBuilds Beluga XL manual, version 1](https://www.flightsimulator.com/aircraft-manuals/)
describes the FCU and cockpit controls. The linked MSFS SDK sections describe
the simulator requests. No Beluga-specific LVars or Input Events are assumed.

| Control | Example phrases | Request and independent check |
| --- | --- | --- |
| Beacon and landing lights | “Red beacon on”, “landing lamps off” | [On or off](https://docs.flightsimulator.com/msfs2024/retail/programming-apis/key-events/aircraft-electrical-events/). Check the switches and exterior lamps. |
| Speed, heading and altitude | “Dial speed one eight zero”, “dial heading two seven zero”, “dial altitude five thousand” | [Selected targets](https://docs.flightsimulator.com/msfs2024/retail/programming-apis/key-events/aircraft-autopilot-and-flight-assistance-events/) in knots, degrees and feet. Check the FCU windows. No knob push or pull is requested. |
| Flaps | “Extend flaps one notch”, “retract flaps one notch” | [One detent](https://docs.flightsimulator.com/msfs2024/retail/programming-apis/key-events/aircraft-flight-control-events/). Check the lever and indicated position. |
| Gear | “Wheels up”, “wheels down” | [Directional request](https://docs.flightsimulator.com/msfs2024/retail/programming-apis/key-events/aircraft-general-systems-events/). Check gear indications during a normal simulated flight. |
| Ground spoilers | “Arm ground spoilers”, “disarm ground spoilers” | [Arm or disarm](https://docs.flightsimulator.com/msfs2024/retail/programming-apis/key-events/aircraft-flight-control-events/). Check the speedbrake lever and ground spoiler indication. |

## Verification on 25 December 2026

A read-only SimConnect session confirmed the title `A330-BelugaXL`. We checked
32 Input Events with one numeric parameter, including `AIRLINER_ECAM_FUEL`,
`AIRLINER_EFIS_CPT_RANGE` and `AIRLINER_BEACON_TOGGLE`. The simulator listed
`UNKNOWN_PITOT_COVERS` and `UNKNOWN_CHOCKS` twice each, so FlightFabric
rejected the ambiguous event list. The trial uses standard events throughout.
Reading the parameter type alone cannot establish which values to send.

Offline checks covered title matching, all 13 phrases, outgoing event names
and values, panel import and storage, and isolation after aircraft changes.

For the live check, the installed FlightFabric 0.15.1 test build loaded the
personal YAML (SHA-256 prefix `b87aac163c49`). The BelugaXL was parked in
MSFS 2024 1.9.37.0 with both engines running, parking brake set and autopilot
off. An isolated instance of the installed command service and telemetry
provider sent the commands from parsed text. A separate SimConnect client
read the simulator state before, during and after each test.

| Control | Requested change | Independent readback |
| --- | --- | --- |
| Beacon | On → off → on | `LIGHT BEACON` followed both changes. The aircraft’s beacon Input Event stayed at 1. |
| Landing lights | On → off → on | `LIGHT LANDING` and indices 1–3 followed both changes. The aircraft’s landing light Input Event stayed at 1. |
| Speed | 100 → 110 → 100 kt | `AUTOPILOT AIRSPEED HOLD VAR` stayed at 100. |
| Heading | 000 → 010 → 000° | `AUTOPILOT HEADING LOCK DIR` stayed at 0. |
| Altitude | 10,000 → 11,000 → 10,000 ft | `AUTOPILOT ALTITUDE LOCK VAR` stayed at 10,000. |

All five measured values ended at their starting values. The three FCU
requests returned `sent_unconfirmed`. The aircraft’s MCU Input Events read
zero throughout and did not establish the displayed targets. Cockpit switch
movement, lamp illumination, FCU displays, microphone recognition and the
aircraft package version remain unverified. Gear, flaps and spoilers were
tested offline only.
