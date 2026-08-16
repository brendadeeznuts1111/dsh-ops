# Ranking vs official (2026-08-16)

Official git did not move. Watch fired because `preview/local-access` advanced.

## Snapshot

| Ref | Value |
|---|---|
| Official `master` | `47f943859bef60e4160492346772ded9b24f765a` (2026-08-13 11:38 UTC) |
| `fork/master` | same SHA, 0 ahead / 0 behind |
| `preview/local-access` | `87ba69d6c275` (7 commits ahead) |
| `preview/client-domain-graph` | `707450f066` (1 commit ahead) |
| Git version | `0.1.0-rc.5` |
| npm `@deepseek-ai/dsh` | `0.1.0-rc.6` (still no matching git commit) |

## What moved this check

`preview/local-access` `ed867055d0` → `87ba69d6c275`: tutorial-tools leaf retired into `@deepseek-ai/dsh-tutorial-tools` (weather seam + tutorial preset). Preview-only. Official master untouched.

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
| 1 | `allowPrivilegedOnTrustedHosts` | Keep. Highest leverage. Still on preview (`dc074171`). |
| 2 | Remote browse + `ACCESS.md` | Keep preview-only. |
| 3 | PWA (network-only SW) | Keep preview. Rebase carefully when official touches `apps/web`. |
| 4 | Tutorial-tools weather seam | Landed on preview (`87ba69d6`). Do not put on `fork/master`. |
| 5 | Client domain-graph | Keep isolated. Highest future conflict. |

## Action on the next official git commit

Take it onto `fork/master`, then rebase `preview/local-access` before `preview/client-domain-graph`. Keep `allowPrivilegedOnTrustedHosts` if official copies discussion #2117.
