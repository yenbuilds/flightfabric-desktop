# Backend types

Most backend types live next to the code that uses them. For example,
`backend/lifecycle/flight-lifecycle.ts` keeps its own types and compiles to
`dist/backend/lifecycle/flight-lifecycle.js`.

This folder is only for types that many modules share, such as ambient
declarations and `.d.ts` shims for untyped packages. The one handwritten shim
today is `ws.d.ts`.

Types don't replace runtime checks. Keep sanitizers, schema validation and
input guards in the runtime code.

## Generated declarations

`generated/` is build output, so don't edit it by hand. Change the source
module and run:

```sh
npm run build:backend:types
```

This does a fresh `tsc -b` build. After a successful build it deletes generated
files whose source module is gone.
Review the output and commit it together with the source change.

## Other builds and checks

- `npm run build:backend:runtime` builds runnable JavaScript into
  `dist/backend/` and copies `shared/` and `frontend/` to `dist/`.
- `npm run typecheck:backend:tests` checks the tests in `backend/tests/` (unit)
  and `tests/backend/` (integration). The production typecheck and the
  declaration build skip those folders.

See the [test layout](../../docs/DEVELOPMENT-TOOLS.md#test-layout) and
[architecture](../../architecture.md) for more.
