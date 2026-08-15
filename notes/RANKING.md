# Ranking vs official (2026-08-15)

Seeded from the research pass. Update this file when `state.json` reports a change.

## Snapshot at seed

| Ref | Value |
|---|---|
| Official `master` | `47f943859bef60e4160492346772ded9b24f765a` (2026-08-13 11:38 UTC) |
| `fork/master` | same SHA, 0 ahead / 0 behind |
| `preview/local-access` | `ed867055d0` (6 commits ahead) |
| `preview/client-domain-graph` | `707450f066` (1 commit ahead) |
| Git version | `0.1.0-rc.5` |
| npm `@deepseek-ai/dsh` | `0.1.0-rc.6` (published ~1h after git tip; no `rc.5` tarball) |

## Official — take / watch / already have

1. **WATCH** npm `0.1.0-rc.6` with no git commit. Do not vendor the tarball. Take only when official git moves.
2. **ALREADY HAVE** `#2519` public npm family / `47f9438`.
3. **KEEP OURS** privileged `/api` opt-in (`dc074171`). Community #2117 wants `trustedHosts` instead of `[]`; that is worse than `allowPrivilegedOnTrustedHosts`.
4. **KEEP OURS** remote browse picker + Access docs. Official still loopback-only; #2126 is the Win32 UTF-16 NUL bug.
5. **WATCH** #2118 / #2119 (history freeze, plugin isolation). High value; collide with `preview/client-domain-graph`.
6. **IGNORE** unofficial plugin marketplace and community plugins unless we install them as plugins.

## Fork-only — keep / isolate / finish

| Rank | Item | Verdict |
|---|---|---|
| 1 | `allowPrivilegedOnTrustedHosts` | Keep. Highest leverage. |
| 2 | Remote browse + `ACCESS.md` | Keep preview-only. |
| 3 | PWA (network-only SW) | Keep preview. Rebase carefully when official touches `apps/web`. |
| 4 | Tutorial-tools package move | Finish or stash. Only dirty work in the product tree. |
| 5 | Client domain-graph | Keep isolated. Highest future conflict. |

## Action on the next official git commit

Take it onto `fork/master`, then rebase `preview/local-access` before `preview/client-domain-graph`.
