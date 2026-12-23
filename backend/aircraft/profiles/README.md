# Aircraft profiles

A profile tells FlightFabric how to recognise an aircraft, how to read its
state and which controls it accepts. Each profile belongs to one simulator and
has a key in the form `namespace/simulator/id`, for example
`bundled/msfs/fbw-a32nx` or `bundled/xplane/generic`.

## Where profiles live

Profiles are written in YAML under `backend/aircraft/aircraft-integrations/`,
next to each aircraft's fields, actions and command bindings. FlightFabric
discovers YAML files directly. Validation checks for duplicate profile keys
and compares filenames with the release profile in `release-profiles/user.json`.

This folder holds the code that loads and matches profiles, the
[profile schema](aircraft-profile.schema.json) and the
[vendor list for disabling generic fallback](no-generic-fallback-vendors.json).

FlightFabric loads only the `bundled/...` profiles that ship with a release.
Profiles can't be imported, edited or overridden from a user folder, and files
in the old `Profiles/Aircraft/Local/` and `Profiles/Aircraft/Community/` folders
are ignored. Those folders are unrelated to the MSFS `Community` folder.

## File shape

A YAML file has `schemaVersion: 1`, an optional top-level `integration` block
with the aircraft's adapter fields, actions and commands, and a `profiles` map
keyed by full profile key. One file can hold a family base and its variants.
Aircraft without an adapter get a profile-only file such as
`profile-msfs-fss-e175.yaml`.

```yaml
schemaVersion: 1
profiles:
  bundled/msfs/example-airliner:
    version: 2
    id: example-airliner
    name: Example Airliner
    simulator: msfs
    namespace: bundled
    extends: bundled/msfs/boeing-base
    aircraft:      # how the aircraft behaves
      category: C
      flaps: {}
      landing: {}
      stability: {}
    integration:   # how the simulator exposes it
      matching: {}
      telemetry: {}
      controls: {}
      presentation: {}
    meta: {}
    provenance: {}
```

Put aircraft behaviour under `aircraft`: flap detents, landing configuration,
engine count and type, and stability metadata. Put anything that names a
simulator primitive under `integration`: title or `.acf` matching, LVARs,
datarefs, SDK channels, commands, control actions and UI presentation.

Use the full `namespace/simulator/id` form for `extends`.

## Families and variants

One profile can cover a family, such as `example-airliner-family`, when the
variants share bindings, cockpit signals, controls, flap and gear behaviour and
scoring assumptions. Flight logs keep the exact simulator aircraft name, and
`aircraft_profile_id` records which profile was active.

Split a variant into its own profile only when FlightFabric needs to model a
real difference: other LVAR, SDK, dataref or command names, a different engine
layout, different flap detents or limits, or different stability or fallback
rules. Let the variant inherit what still matches, and keep an alias so older
logs and settings still resolve.

## Stability and debrief scoring

Approach scoring uses shared, versioned rules rather than per-aircraft limits.
Aircraft outside category A use the common `transport-v4` rules. Category A
aircraft use the lighter `ga-profile-v4` rules, where `aircraft.stability`
values can override the common ones. Landing grade overrides in
`aircraft.landing.grades` also apply only to category A.

For transport aircraft, editing `aircraft.stability` doesn't change the score.
Profiles still matter because they decode gear, flap, spoiler and throttle
data. A saved result is explained by its recorded scoring context, not by the
profile active today.

`vref` ranges are metadata. FlightFabric doesn't calculate the pilot's Vref or
Vapp. The transport assessment uses a selected-speed target only when the
autothrottle is active and the source is reliable (see
`backend/stability/approach-assessment.ts`).

## Telemetry

`integration.telemetry.preferred` names the main data source. For MSFS,
`simconnect` keeps the normal SimConnect frame for speed, altitude, attitude,
engines, gear, flaps and general systems. LVARs listed under
`integration.telemetry.lvars` are still read and fill in the specific fields
the profile maps, such as autopilot modes, MCP or FCU windows, spoilers and
lights. Having LVARs isn't a reason to change `preferred`. Pick another source
only when SimConnect is unreliable for that aircraft, and record why in
`provenance.verification`.

## Adapters and panels

Aircraft panels work with stable logical field and action IDs. Raw vendor
names, source choice and write mechanics stay in the backend. A profile gets a
panel in one of two ways.

**Bundled adapter.** The profile names an adapter:

```yaml
integration:
  aircraftSpecific:
    adapter: fbw-a32nx
```

The adapter only activates when both the adapter ID and the full profile key
match a backend registration, so only `bundled/msfs/fbw-a32nx` can use
`fbw-a32nx`. Writes also need the current profile revision. The adapter's
fields, decoders, actions, guards, confirmation rules, transport routes and
command bindings live in the file's top-level `integration` block. The shared
command vocabulary is in `aircraft-integrations/shared-commands.yaml`. Profile
entries must not contain calculator code, routes or guard definitions, and they
can't replace the source that confirms a write. Sources are listed in order of
preference and the first supported one is chosen when the profile loads. There
is no live failover.

**Read-only template.** Without an adapter, a profile can declare bounded read
fields and pick a registered template:

```yaml
integration:
  telemetry:
    aircraftSpecific:
      fields:
        mcp.altitudeFt:
          source: { type: sdk, adapter: clientdata-manifest, path: automation.mcp.altitudeFt }
          decode: { type: number, precision: 0 }
  presentation:
    aircraftSpecific:
      template: example-template
```

Here `source.adapter` names a telemetry source, not a trusted integration.
Templates receive decoded values only, never raw SDK payloads or code from a
profile.

## Flaps

Flap notches turn the flap handle index or a custom flap LVAR into a cockpit
label. X-Plane profiles can give each detent a `handleRatio` so the lever
position snaps to the right stop. Wing deflection is measured separately.

Stability scoring treats flaps as set when extension is above 10 percent or the
notch is above zero, then checks that flap percentage doesn't change after the
stability gate. The value doesn't need to appear in `landingNotches`.

Broad base profiles (`airbus-base`, `boeing-base`, `widebody-base`,
`regional-jet`, `ga-base`, `turboprop-base`) and generic fallbacks must not
define `aircraft.flaps.notches`. Put detents on a specific aircraft or a narrow
family. An empty `notches` array is fine when the handle slots are unverified
but the block carries other data. Profiles with active flap LVARs need a
verified, non-empty table.

## Control actions

The UI sends intents such as `gear down` or `autopilot heading set 240`, and
`integration.controls` turns them into simulator actions. An action can be one
object or an ordered list, so a preferred control can fall back to a safer one:

```yaml
integration:
  controls:
    autopilot:
      selectorActions:
        headingSet:
          - { type: input-event, name: CUSTOM_HEADING_INPUT, verification: untested }
          - { type: key-event, name: HEADING_BUG_SET, verification: verified }
```

- **MSFS types:** `key-event`, `input-event`, `html-event`, `lvar` and
  `simvar`. The SimConnect sidecar runs `key-event`, `lvar` and `simvar`, plus
  `input-event` when it reports Input Event support. `html-event` can't be sent from
  outside the sim.
- **X-Plane types:** `command` and `dataref`, with `backend: xplane`. Commands
  need Web API v2 or newer and only confirm delivery; dataref writes are read
  back. The generic X-Plane profile maps only stock gear, flaps and exterior
  lights.
- **Generic fallback:** without a profile mapping, MSFS allows only gear up,
  down and toggle and flaps up or down one step. `genericFallback: true` allows
  broad simulator controls. `genericFallback: false` blocks even gear and flaps
  unless `standardSurfaceFallback: true` is also set. `standardLightFallback:
  true` adds the standard light controls. For PMDG, profile normalization
  always disables both generic and standard surface fallback. Explicitly
  mapped controls still work.
- **Verification:** every active action needs `verification`. Use `untested`
  when a source exists but nothing has been tried in the sim, `partial` when
  only part of the chain has been checked, and `verified` when the name is in
  `provenance.sources[]` and the write has been tested on the aircraft.

Actions are simulator tokens, not scripts. Names, units and values are bounded,
and unexpected fields or nested payloads are rejected. Adapter routes and
calculator code belong in the adapter, not in `integration.controls`. Reads and
writes are declared separately even when they use the same name, because many
aircraft read state from a different variable than the one they write.

## Matching

Selection fails safe:

1. A manual override wins, even when the aircraft changes.
2. Otherwise FlightFabric matches the simulator's aircraft identity.
3. Conflicting product, AI traffic or passive-aircraft evidence rules a
   candidate out.
4. If the result is still ambiguous, the generic profile for that simulator is
   used.

**MSFS** matches on the aircraft `TITLE`, which is read on every connection.
Paths from `AircraftLoaded` are a hint only, and `aircraft.cfg` fields are used
only when that exact file can be read. MSFS 2024 modular liveries have no
unique title, so an unknown custom title falls back to generic or to the manual
selector. Don't add broad ICAO or folder-name guesses to avoid that.

MSFS keys under `integration.matching`:

- `titleContains`, `titleRegex`, `titleExcludes`
- `configPathContains`, `configPathRegex`, `configPathExcludes`
- `aircraftCfg` for fields such as `icao_type_designator`, `title` and
  `ui_createdby`, which must identify both the type and the vendor

Exclusions beat every positive rule. The one exception is a bare `Community`
path segment: it neither triggers an exclusion nor counts as evidence, while
more specific exclusions still apply. Child profiles inherit their parent's exclusions unless
they replace the arrays.

**X-Plane** uses `integration.matching.xplane.acfPaths`, `acfFileNames` and
`aliases`. When variants share one `.acf`, `integration.controls.xplaneIdentity`
limits writes to a path pattern plus the live ICAO code. The ToLiss profile
uses this for the A320neo.

## Adding a profile

Add the profile to its family's YAML file, or create a profile-only file in
`aircraft-integrations/` and add its path to `include.backend` in `release-profiles/user.json`.
See the [MSFS](../aircraft-integrations/profile-msfs-generic.yaml) and
[X-Plane](../aircraft-integrations/profile-xplane-generic.yaml) profiles for
working examples. Start with the smallest set of fields your aircraft needs.

```yaml
schemaVersion: 1
profiles:
  bundled/msfs/my-aircraft:
    version: 2
    id: my-aircraft
    name: My Aircraft
    simulator: msfs
    namespace: bundled
    aircraft:
      category: C
    integration:
      matching:
        titleContains: [My Aircraft]
      telemetry:
        preferred: simconnect
    meta:
      status: experimental
      platforms: [msfs2020, msfs2024]
```

## Provenance

Every active custom mapping needs a matching entry in `provenance.sources[]`:
LVARs, SDK channels, adapter selections, X-Plane datarefs and commands, and
custom control action names. Name the exact variables in the source notes. A
wildcard such as `VENDOR787_MCP_*` is fine when the source covers the whole
family. Standard MSFS SimVars are covered by the Microsoft SDK.

A source can set `supportsActiveMappings: true` when:

- `authority` is `simulator-vendor` or `aircraft-vendor`;
- `access` is `public` or `vendor-install`;
- `type` is `official-sdk`, `official-docs` or a vendor-run `forum`;
- its notes name the exact variables or a documented wildcard.

An experimental, partially verified profile can instead point to a checked-in
in-sim test record (`type: manual-testing`, `authority: operator`).

Explain any `preferred` source other than `simconnect`, and any SimVar marked
unreliable or suppressed. A profile with active custom mappings is
`meta.status: production` only when `provenance.verification.status` is
`verified`, and the reverse. Keep a mapping inactive until its evidence is in
place.

## Validation

- `npm run validate:profiles` (add `-- --strict` for strict mode)
- `node scripts/validate-profile-completeness.js`
- `npm run test:aircraft-profile-provenance`
- `npm run build:backend:runtime`
- `npm run test:rust-sidecar` when SDK mappings change
