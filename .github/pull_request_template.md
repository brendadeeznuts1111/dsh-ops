## Summary

<!-- One paragraph: what changes for the caller, operator, or reader. -->

## Why

<!-- What was wrong or missing, and the failure it caused. Link the issue if there is one. -->

## Verification

Paste the measured result, not "it builds":

- `bun fmt --no-script --check .` ->
- `bun run lint` ->
- `bun run verify` ->
- `bun test <affected files>` -> pass / fail counts

## Risk and rollback

<!-- What could break, what it is gated behind, and how to revert it. -->

## Scope

- [ ] Behaviour change is covered by a test in `tests/`
- [ ] Host-linked `@deepseek-ai/*` peers remain intact (`bun run link:host`)
- [ ] No credentials, tokens, or customer identifiers added
- [ ] Unrelated working-tree changes left out of the commit

## Commit message format

Commits must use `<type>(<scope>): <subject>` (max 72 chars), a blank line, and trailers:

```text
Why: <the reason this change exists>
What: <the concrete change>
Evidence: <test/command/output proving it works>
```

The local `commit-msg` hook checks this; CI enforces it on PR commits (`--no-verify` does not bypass CI).

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
