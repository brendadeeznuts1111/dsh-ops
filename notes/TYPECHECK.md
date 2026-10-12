# Type-check follow-up

`bun check` (Bun 1.4.3) reports 31 errors. `tsc --noEmit` reports the same set. CI runs `bun run typecheck:bun` with `continue-on-error: true` until this list is empty; then remove that line from `.github/workflows/check.yml`.

Re-run: `bun check --no-pretty`

`bun-types` matches the 1.4.3 runtime, so these are real errors, not stale typings. 16 are in `scripts/node-compat.ts`, which is not committed yet.

## `scripts/node-compat.ts` (16)

- 86: TS2345 `null` passed where `string | undefined` is expected.
- 170: TS2322 `symbol` not assignable to `unique symbol | Dict<string> | undefined`.
- 220, 251, 338, 478: TS2339 `.port` on `string | AddressInfo`; narrow `server.address()` first.
- 268, 269: TS2503 namespace `http` not found; import it as a type.
- 394: TS2345 callback passed where `readonly Module[]` is expected.
- 401 (x2): TS2339 `.n` on `Object`.
- 469, 474: TS2339 `pushStream` / `respond` on `Http2Stream`; use `ServerHttp2Stream`.
- 469 (x2), 482: TS7006 implicit `any` parameters (`err`, `push`, `c`).

## `scripts/conformance.ts` (11)

- 61, 238, 330: TS2322 `number` returned where `void` is expected.
- 103: TS2345 `Buffer` passed where `string` is expected.
- 293: TS2345 `void` passed where `Promise<unknown>` is expected.
- 316: TS2741 TCP listener assigned to a `UnixSocketListener` slot.
- 348: TS2345 `Server` passed where `{ port: number }` is expected.
- 405, 440: TS2741 / 441, 475: TS2339 `.port` read from a `UnixSocketListener`.

## Other (4)

- `plugin.ts:79`, `plugin.ts:101`: TS2322 tool handlers don't match `(args, exec: ToolRunContext) => Promise<Record<string, never>>`.
- `scripts/ffi.ts:119`: TS2345 `Pointer | null` passed where `number | bigint` is expected.
- `tests/mcp-server.test.ts:90`: TS2339 `checkedAt` missing from the health payload type.
