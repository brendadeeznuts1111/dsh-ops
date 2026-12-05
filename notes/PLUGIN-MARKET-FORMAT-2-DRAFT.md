# Draft: Format 2 — `license` and `maintainers` (upstream)

Status: **proposal draft** (file as harness issue). Tracks Sportsdesk catalog needs; not implemented anywhere yet.

Cross-links: [SPORTSDESK-MARKET.md](./SPORTSDESK-MARKET.md), format 1 [Agent Note](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-10-02-plugin-market-index-format.md).

## Context

The format-1 plugin market index works well for discovery, but it lacks provenance metadata that enterprise and security operators need before installing a bundle. Format-1 readers **do not passthrough** unknown members: `parseMarketIndex` validates a fixed shape and drops undefined fields. Adding `license` or `maintainers` as extra JSON keys is **silently stripped** and never reaches Discover. This requires a deliberate **format upgrade**, not additive JSON on format 1.

## Proposal

Introduce **`format: 2`** (or a harness release that branches on `format` and projects these fields) with optional `license` and `maintainers` at **index root** and **per plugin** (plugin overrides root when both are set).

### Schema sketch

```json
{
  "format": 2,
  "license": "Apache-2.0",
  "maintainers": [{ "name": "Sportsdesk Ops", "url": "https://github.com/bw496915-cmyk" }],
  "plugins": [
    {
      "name": "dsh-plugin-security",
      "license": "UNLICENSED",
      "maintainers": [{ "name": "Security Team", "url": "https://github.com/..." }]
    }
  ]
}
```

### Field rules (suggested)

| Field         | Rule                                                                                                                                                                                    |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `license`     | SPDX license identifier string (validate with SPDX list or npm license rules).                                                                                                          |
| `maintainers` | Array of person objects; align with npm [`package.json` people fields](https://github.com/npm/package-json#people-fields-author-contributors) so generators can copy manifest metadata. |

### Why an explicit format bump

|                 | Format 1 (today)                 | Format 2 (proposed)                                     |
| --------------- | -------------------------------- | ------------------------------------------------------- |
| Unknown members | Dropped / rejected at validation | N/A — new fields are first-class                        |
| `format` value  | Must be `1`                      | `2` selects extended schema                             |
| Discover        | No license / maintainer UI       | License badge on card; optional index-level attribution |

### Backward compatibility

- **New reader**: Accepts `format: 1` and `format: 2` (branch before validation).
- **Legacy reader**: Rejects `format: 2` indexes (fail closed; acceptable for a published index URL until clients upgrade).

### Discover UI (product)

- **Card**: Show per-plugin `license` when present (badge).
- **Index header**: Optional root `license` / `maintainers` (catalog-level, not a substitute for per-bundle legal review).

### Downstream impact

- **Discover**: License badges and maintainer attribution.
- **Generators** (`dsh-plugin-market-index`): Emit from source `package.json` where available.
- **Third-party catalogs**: Standard provenance without overloading `description.en`.

## Sportsdesk position

Format 1 catalog on `main` is **saturated**; `UNLICENSED` / maintainer list are blocked until format 2 lands. See live index: `https://raw.githubusercontent.com/bw496915-cmyk/Sports-desk-ops/main/market/index.json`.
