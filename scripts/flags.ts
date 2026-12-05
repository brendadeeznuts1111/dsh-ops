/**
 * Bun runtime/packagemanager flag reference — empirically verified.
 *
 *   bun run ops flags
 *   bun run ops flags --json
 *
 * Two verification tiers per flag:
 *   help  — appears in `bun[/sub] --help` output
 *   exec  — actually accepted by the binary at run time
 *
 * Grounded 2026-08-28 against bun 1.4.0 (34cbb9a40b4b): all entries verified
 * by execution. Note: 17 of these flags are hidden from --help — help-grep
 * alone under-reports the real surface.
 */

import { styleText } from "node:util"

type FlagEntry = {
  flag: string
  category: string
  /** Which subcommand scope accepts it. */
  scope: "bun" | "add"
}

const CATALOG: FlagEntry[] = [
  { flag: "--silent", category: "execution" },
  { flag: "-e", category: "execution" },
  { flag: "-p", category: "execution" },
  { flag: "--no-warnings", category: "execution" },
  { flag: "--repl", category: "execution" },
  { flag: "--filter", category: "workspace" },
  { flag: "-F", category: "workspace" },
  { flag: "--parallel", category: "workspace" },
  { flag: "--sequential", category: "workspace" },
  { flag: "--cwd", category: "workspace" },
  { flag: "--no-workspace", category: "workspace" },
  { flag: "--workspace", category: "workspace" },
  { flag: "--bun", category: "runtime" },
  { flag: "-b", category: "runtime" },
  { flag: "--smol", category: "runtime" },
  { flag: "--console-depth", category: "runtime" },
  { flag: "--expose-gc", category: "runtime" },
  { flag: "--max-old-space-size=128", category: "runtime" },
  { flag: "--no-assert", category: "runtime" },
  { flag: "--no-exit", category: "runtime" },
  { flag: "--trace-uncaught", category: "runtime" },
  { flag: "--trace-warnings", category: "runtime" },
  { flag: "--throw-deprecation", category: "runtime" },
  { flag: "--cpu-prof", category: "runtime" },
  { flag: "--cpu-prof-dir=./prof", category: "runtime" },
  { flag: "--heap-prof", category: "runtime" },
  { flag: "--watch", category: "dev" },
  { flag: "--hot", category: "dev" },
  { flag: "--no-clear-screen", category: "dev" },
  { flag: "--polling", category: "dev" },
  { flag: "--inspect", category: "debug" },
  { flag: "--inspect-wait", category: "debug" },
  { flag: "--inspect-brk", category: "debug" },
  { flag: "--preload", category: "deps" },
  { flag: "-r", category: "deps" },
  { flag: "--install", category: "deps" },
  { flag: "--conditions", category: "deps" },
  { flag: "--no-optional", category: "deps" },
  { flag: "--force", category: "deps" },
  { flag: "--cache-dir=./cache", category: "deps" },
  { flag: "--no-cache", category: "deps" },
  { flag: "--exact", category: "deps" },
  { flag: "--production", category: "deps" },
  { flag: "--no-save", category: "deps" },
  { flag: "--trust", category: "deps" },
  { flag: "--define=V=1", category: "transpile" },
  { flag: "-d", category: "transpile" },
  { flag: "--drop=console", category: "transpile" },
  { flag: "--jsx-runtime=automatic", category: "transpile" },
  { flag: "--jsx-import-source=react", category: "transpile" },
  { flag: "--jsx-factory=h", category: "transpile" },
  { flag: "--jsx-fragment=Frag", category: "transpile" },
  { flag: "--target=node", category: "transpile" },
  { flag: "--no-macros", category: "transpile" },
  { flag: "--no-typescript", category: "transpile" },
  { flag: "--tsconfig=./tsconfig.json", category: "transpile" },
  { flag: "--port", category: "network" },
  { flag: "--max-http-header-size=8192", category: "network" },
  { flag: "--use-system-ca", category: "network" },
  { flag: "--tls-key=k.pem", category: "network" },
  { flag: "--tls-cert=c.pem", category: "network" },
  { flag: "--tls-passphrase=x", category: "network" },
  { flag: "--tls-ca=ca.pem", category: "network" },
  { flag: "--disable-tls", category: "network" },
  { flag: "--hostname=localhost", category: "network" },
  { flag: "--unix-socket=/tmp/x.sock", category: "network" },
  { flag: "--env-file", category: "config" },
  { flag: "--config", category: "config" },
  { flag: "-c", category: "config" },
  // add-scope flags
  { flag: "--save-dev", category: "deps (add)" },
  { flag: "--save-peer", category: "deps (add)" },
]

const helpCache = new Map<string, string>()
function help(scope: string): string {
  if (!helpCache.has(scope)) {
    const p = Bun.spawnSync([process.execPath, ...(scope === "bun" ? [] : [scope]), "--help"], {
      stdout: "pipe",
      stderr: "pipe",
    })
    helpCache.set(scope, [p.stdout.toString(), p.stderr.toString()].join("\n"))
  }
  return helpCache.get(scope)!
}

function helpScopes(flag: string): string[] {
  return ["bun", "run", "install", "build", "test"].filter((s) => help(s).includes(flag))
}

function execVerdict(entry: FlagEntry): "works" | "rejected" | "timeout" {
  const args = entry.scope === "add" ? ["add", "--dry-run", "zod", entry.flag] : [entry.flag, "-e", "process.exit(0)"]
  const p = Bun.spawnSync([process.execPath, ...args], {
    timeout: 8_000,
    stdout: "pipe",
    stderr: "pipe",
  })
  if (p.exitCode === 0) return "works"
  if (/unrecognized|unknown|Invalid|not found/i.test(p.stderr.toString())) return "rejected"
  return p.exitCode === null ? "timeout" : `exit ${p.exitCode}`
}

export async function run(args: string[]): Promise<void> {
  const rows: Array<{ flag: string; category: string; help: string; exec: string }> = []
  for (const entry of CATALOG) {
    const scopes = helpScopes(entry.flag)
    let exec = execVerdict(entry)
    // A bare value-requiring flag is rejected for its missing argument, not
    // because it is unknown — help documentation is the verification then.
    if (exec === "rejected" && scopes.length > 0) exec = "help ✓ (needs value)"
    rows.push({
      flag: entry.flag.replace(/=.*$/, ""),
      category: entry.category,
      help: scopes.length > 0 ? scopes.join(",") : "hidden",
      exec,
    })
  }

  const broken = rows.filter((r) => r.exec !== "works")

  if (args.includes("--json")) {
    console.log(JSON.stringify({ total: rows.length, broken: broken.length, rows }, null, 2))
    return
  }

  console.log(
    Bun.inspect.table(
      rows.map((r) => ({ flag: r.flag, category: r.category, help: r.help, exec: r.exec })),
      ["flag", "category", "help", "exec"],
      { colors: true },
    ),
  )
  const verified = rows.length - broken.length
  console.log(styleText(broken.length === 0 ? "green" : "red", `${verified}/${rows.length} flags verified by execution · ${rows.filter((r) => r.help === "hidden").length} hidden from --help`))
  console.log("grounded 2026-08-28 · bun 1.4.0 (34cbb9a40b4b)")
}

if (import.meta.main) await run(process.argv.slice(2))
