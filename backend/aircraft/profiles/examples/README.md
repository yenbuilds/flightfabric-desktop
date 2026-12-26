# MSFS 2024 airliner controls and panels

The current development build includes the base lighting and display
controls for the **787-10, 747-8, 737 MAX 8, A320neo V2 and A330**.
Select the aircraft and open the **Control library** or try the voice
phrases below. No YAML installation is needed for these five profiles.
The published 0.15.1 release predates these additions and personal YAML.

The **A310-300** still needs its base or extended YAML for the extra
controls listed below. **BelugaXL** uses its own exact-title profile.
For any aircraft with an optional `-extended.yaml` file, that file includes
the base controls plus the [extra operations](../README.md#rules-for-authors)
in the last column.

To install a personal file, copy **one YAML per profile** to
`%APPDATA%\Flight Fabric\Custom\Aircraft\` and restart FlightFabric with
automatic aircraft matching. Existing base and extended copies still work
as personal overrides. A partial override keeps unrelated built-in controls.
To switch files, move the old copy out first. Two overrides of the same
key conflict. For the five built-in sets, moving your copy out and restarting
restores the defaults.

For a ready-made layout, choose the matching aircraft in **Panel Studio**,
select **New panel → Import from file**, open one of its JSON files and save.
The `-extended.json` panel needs the extended YAML. Existing panels and
phrases keep their command IDs. The JSON files stay outside the YAML directory.
The 787 and 747 `-switches.json` panels control individual landing and taxi
switches. The main panels group them and include the existing gear and flap
controls.

| Aircraft and panel files | Base controls and example files | Optional extended additions |
| --- | --- | --- |
| [Asobo 787-10](asobo-787/) | [Exterior and interior lights](asobo-787/787-10.yaml) | [Four MCP targets, COM and NAV standby, autobrake steps, spoiler arm](asobo-787/787-10-extended.yaml) |
| [Working Title 747-8i](workingtitle-747-8/) | [Exterior and interior lights](workingtitle-747-8/747-8i.yaml) | [Four MCP targets, COM and NAV standby, autobrake steps](workingtitle-747-8/747-8i-extended.yaml) |
| [Asobo 737 MAX 8](microsoft-737-max-8/) | [Four displays and ten interior dimmers](microsoft-737-max-8/737-max-8.yaml) | [COM and NAV standby, autobrake steps, spoiler arm](microsoft-737-max-8/737-max-8-extended.yaml) |
| [iniBuilds A310-300](inibuilds-a310/) (requires YAML) | [Four guidance dials, both flight directors, four display selectors, spoiler arm, eight lights and 20 dimmers](inibuilds-a310/a310-300.yaml) | [COM and NAV standby](inibuilds-a310/a310-300-extended.yaml) |
| [iniBuilds A320neo V2](inibuilds-a320neo-v2/) | [21 lighting and display dimmers](inibuilds-a320neo-v2/a320neo-v2.yaml) | [COM standby](inibuilds-a320neo-v2/a320neo-v2-extended.yaml) |
| [iniBuilds A330-200 RR](inibuilds-a330/) | [Four exterior switches and 12 dimmers](inibuilds-a330/a330-200rr.yaml) | [COM standby](inibuilds-a330/a330-200rr-extended.yaml) |
| iniBuilds BelugaXL (requires YAML) | [New profile with exact title matching](belugaxl/README.md) | See the separate trial for the FCU limitations. |

## Variants that share an example

The same built-in controls, voice phrases and panel library follow the
profile when you switch variants. One optional override covers the family.

| Example | MSFS 2024 variants sharing it |
| --- | --- |
| 737 MAX 8 | Passengers and BBJ |
| 747-8i | 747-8i and 747-8F |
| A320neo V2 | Standard and VIP |
| A330-200 RR | A330-200 and -300 passenger and VIP, plus -300P2F, each with GE or RR engines |

BelugaXL uses its own file. FlightFabric uses the aircraft configuration path
when a title alone is ambiguous. The [menu checks](../../../../docs/MSFS-AIRCRAFT-DISCOVERY.md)
confirmed profile selection and event names. The [cockpit checks](#live-checks)
apply only to the variants tested.

## Gear, flaps and flight guidance

Try “gear up”, “gear down”, “flaps increase one” or “flaps decrease one”
on any example except the A330 family. Each flap command requests one
detent. The A330 profile disables standard
surface commands. Its gear indications do not imply write support.

| Aircraft | Panel with gear and flaps | Guidance available in the control library |
| --- | --- | --- |
| 737 MAX 8 | [Flight controls](microsoft-737-max-8/FlightFabric-737-max-8-flight.json) | Four targets and the nine controls below, plus flight level change |
| A320neo V2 | [Flight controls](inibuilds-a320neo-v2/FlightFabric-a320neo-v2-flight.json) | Four targets and the nine controls below |
| 787-10 and 747-8i | Main panel | Four targets with extended YAML only. No mode buttons. |
| A310-300 | [Dials, gear and flaps](inibuilds-a310/FlightFabric-a310-300-dials.json) | Four dials, one step at a time. [Flight directors, displays and ground spoilers](inibuilds-a310/FlightFabric-a310-300-efis.json) are on a second panel. |
| BelugaXL | [Main panel](belugaxl/FlightFabric-BelugaXL.json) | Generic commands only. [Three targets did not respond](belugaxl/README.md#verification-on-25-december-2026). |
| A330-200 RR | None | None |

The four targets are speed, heading, altitude and vertical speed. The MAX
and A320 panels also include autopilot master, flight director, autothrottle
arm, speed hold, heading hold, altitude hold, vertical speed, NAV hold and approach.
The MAX and A320 panels reuse bundled controls and their readback checks.
Availability in a panel does not establish that the aircraft follows a
command. See the [MAX](../../../../docs/MICROSOFT-737-MAX-PROFILE-VALIDATION.md)
and [A320](../../../../docs/AIRCRAFT-ONBOARDING-SESSION-2026-10-02.md)
cockpit checks.

The PMDG 737 integration provides separate autopilot channels, flight
directors and course selectors, plus Mach selection, LNAV, VNAV, LOC and
N1. None of these examples duplicates that set. NAV hold does not select
Boeing LNAV or VNAV. The Airbus examples do not implement selected/managed
knob pushes and pulls.

## Live checks

Tests used MSFS 2024 1.9.37.0, stationary on the ground with the parking
brake set and autopilot off. The Boeing and Airbus checks below were run
on 25 December 2026 UTC. We compared the initial, changed and restored
readings through SimConnect. An Input Event reading can establish a switch
position without proving that a lamp illuminated. Some instruments report
only a simulator value. Check the cockpit for the effect you need.

### Boeing

- **787-10** (`787-10`). Try “red beacon on”, “pedestal light on” or
  “panel one brightness fifty”. Panel 1–5 and dimmers 26–31 moved from 50
  to 55, cabin 1–3 from 10 to 15. The glareshield and pedestal switches
  also reset stored brightness to zero when turned off. The test restored
  the original dimmers separately. The additional switches include three
  individual landing and three taxi inputs. The standard target, standby,
  brake and spoiler events were checked directly via SimConnect. The
  extended YAML dispatch was checked offline.
- **747-8i** (`747-8i`). Try “glareshield two on” or “cabin one brightness
  ten”. The aircraft exposed four landing switches, three taxi switches,
  three glareshield switches, a pedestal switch, five panel dimmers and
  seven numbered dimmers. The beacon selector moved between 0 and 2 while
  the generic beacon flag stayed on. The spoiler arm event produced no
  observed response and is omitted. The 747-8F still needs cockpit checks.
- **737 MAX 8** (`737 Max 8 Passengers` with the Asobo passenger configuration).
  The existing MCP and exterior light commands stay in place. The displays
  report percentages but expect fractions. Enter `0.55` to set 55%, or
  say “captain outer dim” for 55% and “captain outer normal” for 60%.
  Other dimmers use “low” for 10% and “off” for zero. Try “pedestal flood low”.
  Every dimmer responded through its named input. The background and
  circuit breaker dimmers had only Input Event evidence.

On the 787 and 747 the selected speed changed from 200 to 210 kt, heading
from 0 to 10°, altitude from 10,000 to 11,000 ft and vertical speed from
0 to +100 ft/min. Try “dial altitude five thousand” with an extended file.
On all three Boeings each COM standby changed from 124.850 to 124.875 MHz
and each NAV standby from 113.90 to 113.95 MHz. Active frequencies stayed
unchanged. Both autobrake directions moved the selector between positions
0 and 1. Those indexes have aircraft-specific meanings. The 787 and MAX
reported a change in spoiler arming without deployment. The 747 and MAX
extended commands went through FlightFabric's live command service.

### A310-300 Passenger Transport

MSFS reported `A310` with the iniBuilds `a310 passenger` configuration.
Automatic matching selected `bundled/msfs/inibuilds-a310`. These examples
add controls to that profile. The bundled monitoring page stays unchanged.

Try “left landing off”, “captain map brightness ten” or “nudge altitude up”.
Each nudge turns one dial one step. Use the aircraft’s own dial to check the
result. Speed and heading changed there while the generic MSFS targets stayed
fixed. No command pushes or pulls a knob or engages the autopilot.

Try “director one off”, “director two on”, “arm spoiler lever” or
“captain display mode two”. The navigation display selectors use positions
1–4 for mode and 0–4 for range. Range numbers are selector positions,
not distances in miles.

| Controls | Observed change before restoration |
| --- | --- |
| Speed, heading, altitude and vertical speed | A310 dial readings increased by 1 kt, 1°, 100 ft and 100 ft/min respectively. Each reverse step restored the original reading. Generic vertical speed lagged the dial. |
| Flight directors | Each side’s switch changed independently from on to off and back. The captain’s FD indication and guidance bars disappeared and returned. The first officer’s display was not checked. |
| Navigation displays | Each side’s mode and range inputs reported every included position, then returned to mode 3 and range 0. Display contents were not checked. |
| Ground spoilers | `HANDLING_SPOILERS_ARM` disarmed and rearmed the lever. `L:A310_SPOILERS_ARMED` followed both changes while the generic armed indication stayed on. |
| Flaps | The bundled relative commands moved the handle from detent 2 to 1 and back to 2, with trailing-edge movement. The separate absolute input retracted the flaps unexpectedly, so it is excluded. Two relative steps restored detent 2 and 15° trailing-edge flap. |
| Beacon, strobes and logo | Each light flag changed separately. Both tested logo positions left navigation lights on. |
| Left and right landing lights | Landing circuits 2 and 3 changed separately. Allow about 30 seconds for extension after the switch returns. |
| Left and right runway turnoff lights | Taxi circuits 3 and 2 changed separately. |
| Nose selector | Takeoff powered landing circuit 1 and taxi circuit 1. Taxi kept only the taxi circuit on. Off cleared both. |
| Ten named cockpit dimmers | Both yoke, map and main panel controls plus pedestal, reading, overhead and mode control changed from 0 to 10%. Each had distinct circuit readback. |
| Ten numbered dimmers | Circuits 12 and 13 changed from 50 to 55%, and 60–67 from 30 to 35%. Lamp locations remain unverified. |
| Extended radio controls | Both COM standby frequencies changed from 124.850 to 124.875 MHz and both NAV standbys from 113.90 to 113.95 MHz. Active frequencies stayed unchanged. |

The [A310 hardware discussion on the iniBuilds forum](https://forum.inibuilds.com/topic/6010-vars-not-working/)
identified candidate switch and dial variables. FlightFabric sent the commands
from personal YAML and a separate SimConnect client checked the aircraft
variables and light circuits. The dimmer, display and spoiler input names
came from the live Input Event list. The standard spoiler disarm command had
no observed effect. The example uses the named input instead. The parked
checks did not establish a mode change for heading select, NAV, profile,
altitude hold, level change, V/L, LAND, speed/Mach or autobrake buttons.
Checks cover the passenger configuration only.

### A320neo V2 and A330-200 RR

- **A320neo V2** (`A320neo V2` with the Microsoft/iniBuilds A20N configuration).
  Try “captain flood brightness ten”. The 21 dimmers include pedestal lights,
  FCU lighting, instrument displays and all three radio panels. The tray inputs
  appeared to move the same controls as the corresponding flood inputs, so
  only one mapping per side is included. The existing FCU and exterior
  commands remain unchanged.
- **A330-200 RR** (`A330-200 (RR)`). Try “main panel flood brightness ten”
  or “landing two off”. The controls follow the bundled A330 key across
  variants. Only the passenger RR model was tested. The beacon and wing
  inputs took 1 for on and 0 for off. The strobe input took 0 for on and
  1 for off. Repeating the off request left each switch off. The landing
  light switch changed only `LIGHT LANDING:2`. The taxi selector changed
  `LIGHT LANDING:1` while taxi lights stayed on, so it is omitted.
  The example adds no FCU target commands.

Both aircraft reported changes from 0 to 10 or 100 to 95 for the included
dimmers. Some displays supplied only the named Input Event reading.
Both COM standby channels changed from 124.850 to 124.875 MHz through
FlightFabric, with active frequencies unchanged. Try “set com one standby
one two four point eight seven five” with an extended file. Check the radio
after sending the command. These personal commands acknowledge dispatch
without waiting for a frequency change. Neither NAV standby channel moved
from 108.00 to 108.05 MHz, and spoiler disarm did not change the reported
armed state. Those commands are omitted from the overrides.

## How the mappings were checked

The named inputs in the YAML came from the selected aircraft via the
[SimConnect Input Event interface](https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/api-reference/inputevents/simconnect_setinputevent/).
The MSFS SDK documents the fixed operations for
[lights](https://docs.flightsimulator.com/msfs2024/retail/programming-apis/key-events/aircraft-electrical-events/),
[targets and autobrakes](https://docs.flightsimulator.com/msfs2024/retail/programming-apis/key-events/aircraft-autopilot-and-flight-assistance-events/),
[radios](https://docs.flightsimulator.com/msfs2024/retail/programming-apis/key-events/aircraft-radio-navigation-events/)
and [spoilers](https://docs.flightsimulator.com/msfs2024/retail/programming-apis/key-events/aircraft-flight-control-events/).

The live checks sampled the specific settings above. They do not verify
every detent, livery, display animation or operating mode. The A310 flight directors
and spoiler arm have aircraft variable readback. For controls without
readback, a successful dispatch alone cannot confirm a change. Offline checks covered text interpretation of the personal
phrases, command dispatch and panel import for phone and tablet layouts.
With a simulated connection, the four gear and flap phrases produced
`GEAR_UP`, `GEAR_DOWN`, `FLAPS_INCR` and `FLAPS_DECR` on all six supported
examples. Both the MAX and A320neo V2 blocked gear requests with stale data.
Live flap movement was checked on the A310 only. Gear movement and microphone
recognition were outside these checks.
