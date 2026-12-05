/**
 * Unified CLI for dsh-ops — every tool behind one inspected entrypoint.
 *
 *   bun run ops                    list commands (name, flags, description)
 *   bun run ops <cmd> --help       per-command help
 *   bun run ops <cmd> [flags]      run a command
 *
 * Global conventions: --json switches a command to machine-readable output;
 * --depth N controls Bun.inspect depth in failure dumps; exit 0 = healthy.
 * The launchd workers (heal, watch) call their scripts directly and are
 * unaffected by this entrypoint.
 */

import { styleText } from "node:util"

type Cmd = {
  name: string
  description: string
  flags?: string
  run: (args: string[]) => Promise<number | void>
}

/** Spawn a self-contained script (kept out-of-process by design). */
function spawnScript(script: string, args: string[]): Promise<number> {
  const proc = Bun.spawn([process.execPath, `scripts/${script}`, ...args], {
    cwd: new URL("..", import.meta.url).pathname,
    stdout: "inherit",
    stderr: "inherit",
    stdin: "inherit",
  })
  return proc.exited
}

const COMMANDS: Cmd[] = [
  {
    name: "status",
    description: "live status table of the deployment",
    flags: "[--watch N]",
    run: async (args) => (await import("./status.ts")).runStatus(args),
  },
  {
    name: "heal",
    description: "self-heal pass: services, tunnel, token rotation (launchd cron body)",
    run: async () => (await import("./heal.ts")).default.scheduled(),
  },
  {
    name: "token",
    description: "current browser-auth token + redemption URLs",
    flags: "[--renew]",
    run: async (args) => (await import("./token.ts")).run(args),
  },
  {
    name: "watch",
    description: "one official-watch check; delivers a report only on real change",
    run: async () => (await import("../watch.ts")).runWatchOnce(),
  },
  {
    name: "sync-tip",
    description: "fast-forward deepseek-harness master + fork/master to official tip",
    flags: "[--dry-run]",
    run: async (args) => (await import("./sync-tip.ts")).runSyncTip(args),
  },
  {
    name: "deliver",
    description: "queue a prompt into the official-watch session",
    flags: "[--handshake]",
    run: async (args) => (await import("../deliver.ts")).run(args),
  },
  {
    name: "mcp",
    description: "serve the MCP stdio control plane (long-lived)",
    run: async () => (await import("./mcp.ts")).serve(),
  },
  {
    name: "smoke",
    description: "WebView UI smoke test through the real auth path",
    flags: "[--json] [--depth N]",
    run: (args) => spawnScript("webview-smoke.ts", args),
  },
  {
    name: "audit",
    description: "Bun API usage audit + host portability lint",
    flags: "[--json]",
    run: async (args) => (await import("./api-audit.ts")).run(args),
  },
  {
    name: "docs-drift",
    description: "mechanical diff of Bun's docs table + utils page vs last run",
    run: async () => (await import("./docs-drift.ts")).run(),
  },
  {
    name: "coverage",
    description: "three-way coverage matrix: runtime × docs × table",
    run: async () => (await import("./api-coverage.ts")).main(),
  },
  {
    name: "types",
    description: "bun-types declared surface vs runtime vs catalog",
    run: async () => (await import("./type-surface.ts")).main(),
  },
  {
    name: "symbols",
    description: "validate every Bun API symbol: runtime, kind, reference page, catalog",
    run: async (args) => (await import("./symbol-validate.ts")).run(args),
  },
  {
    name: "fences",
    description: "docs code-fence census: messy info strings separated + inspect.table",
    run: async () => (await import("./fence-audit.ts")).run(),
  },
  {
    name: "radar",
    description: "docs intelligence: content rules, cross-reference, prose, coverage delta",
    flags: "[--json]",
    run: async (args) => (await import("./radar.ts")).run(args),
  },
  {
    name: "version",
    description: "CLI version, bun runtime version/revision, resolved binary",
    run: async () => {
      const pkg = (await Bun.file(new URL("../package.json", import.meta.url)).json()) as { version?: string }
      const bin = Bun.which("bun") ?? process.execPath
      console.log(`dsh-ops    ${pkg.version ?? "0.0.0"}`)
      // Same combined form as `bun --revision`.
      console.log(`bun        ${Bun.version}+${String(Bun.revision).slice(0, 9)}`)
      console.log(`binary     ${bin}`)
      return 0
    },
  },
  {
    name: "flags",
    description: "empirically verified Bun runtime/package-manager flags (72)",
    flags: "[--json]",
    run: async (args) => (await import("./flags.ts")).run(args),
  },
  {
    name: "ffi",
    description: "bun:ffi full conformance: 4-way surface matrix + execution tiers",
    flags: "[--json]",
    run: (args) => spawnScript("ffi.ts", args),
  },
  {
    name: "conformance",
    description: "module conformance registry: sqlite, test, workers, fetch (surface + tiers)",
    flags: "[module] [--json]",
    run: (args) => spawnScript("conformance.ts", args),
  },
  {
    name: "node",
    description: "node:* compat conformance — verifies the 1.4 changelog claims by execution",
    flags: "[suite] [--json]",
    run: (args) => spawnScript("node-compat.ts", args),
  },
]

function pad(cell: string, width: number): string {
  return cell + " ".repeat(Math.max(0, width - Bun.stringWidth(cell)))
}

function help(command?: string): void {
  if (command === undefined) {
    const nameW = Math.max(...COMMANDS.map((c) => Bun.stringWidth(c.name)), "COMMAND".length)
    const flagsW = Math.max(...COMMANDS.map((c) => Bun.stringWidth(c.flags ?? "")), "FLAGS".length)
    console.log(styleText("bold", `${pad("COMMAND", nameW)}  ${pad("FLAGS", flagsW)}  DESCRIPTION`))
    for (const c of COMMANDS) {
      console.log(`${pad(c.name, nameW)}  ${pad(c.flags ?? "", flagsW)}  ${c.description}`)
    }
    console.log(`\nglobal: --help · --json where supported · --depth N for inspect dumps · exit 0 = healthy`)
    return
  }
  const cmd = COMMANDS.find((c) => c.name === command)
  if (cmd === undefined) {
    console.error(`unknown command: ${command}`)
    help()
    process.exitCode = 1
    return
  }
  console.log(`${cmd.name} — ${cmd.description}`)
  console.log(`flags: ${cmd.flags ?? "(none)"}`)
}

export async function main(argv: string[]): Promise<number> {
  const [name, ...rest] = argv
  if (name === undefined || name === "--help" || name === "-h") {
    help()
    return 0
  }
  if (name === "--version" || name === "-v" || name === "version") {
    const version = COMMANDS.find((c) => c.name === "version")
    return version === undefined ? 1 : await version.run([])
  }
  if (rest.includes("--help") || rest.includes("-h")) {
    help(name)
    return 0
  }
  const cmd = COMMANDS.find((c) => c.name === name)
  if (cmd === undefined) {
    console.error(`unknown command: ${name}\n`)
    help()
    return 1
  }
  const result = await cmd.run(rest)
  return typeof result === "number" ? result : 0
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2))
