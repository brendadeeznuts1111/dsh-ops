/**
 * Cheap detector: official git master + npm @deepseek-ai/dsh vs last snapshot.
 * Prints one line only when something moved. Safe to run from launchd.
 */

export type Snapshot = {
  checkedAt: string
  officialMaster: string
  forkMaster: string
  previewLocalAccess: string
  npmDsh: string
}

const OFFICIAL = "https://github.com/deepseek-ai/deepseek-harness.git"
const FORK = "https://github.com/brendadeeznuts1111/deepseek-harness.git"
const NPM = "https://registry.npmjs.org/@deepseek-ai/dsh/latest"
const STATE_PATH = new URL("./state.json", import.meta.url)

export type WatchResult = {
  snapshot: Snapshot
  previous: Snapshot | null
  keys: string[]
}

export function parseLsRemote(stdout: string, ref: string): string {
  const needle = `\t${ref}`
  for (const line of stdout.split("\n")) {
    if (line.endsWith(needle)) {
      const sha = line.slice(0, line.indexOf("\t")).trim()
      if (/^[0-9a-f]{40}$/.test(sha)) return sha
    }
  }
  throw new Error(`missing ${ref} in ls-remote output`)
}

async function lsRemote(url: string, refs: string[]): Promise<string> {
  const proc = Bun.spawn(["git", "ls-remote", url, ...refs], {
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (exitCode !== 0) {
    throw new Error(`git ls-remote ${url} failed (${exitCode}): ${stderr.trim()}`)
  }
  return stdout
}

async function npmLatest(): Promise<string> {
  const res = await fetch(NPM, {
    headers: { accept: "application/json" },
  })
  if (!res.ok) throw new Error(`npm registry ${res.status} ${res.statusText}`)
  const body = (await res.json()) as { version?: unknown }
  if (typeof body.version !== "string" || body.version.length === 0) {
    throw new Error("npm registry response missing version")
  }
  return body.version
}

async function loadState(): Promise<Snapshot | null> {
  const file = Bun.file(STATE_PATH)
  if (!(await file.exists())) return null
  return file.json() as Promise<Snapshot>
}

function changedKeys(prev: Snapshot | null, next: Snapshot): string[] {
  if (!prev) return ["initial"]
  const keys: Array<keyof Omit<Snapshot, "checkedAt">> = [
    "officialMaster",
    "forkMaster",
    "previewLocalAccess",
    "npmDsh",
  ]
  return keys.filter((key) => prev[key] !== next[key])
}

export function formatWatchLine(next: Snapshot, prev: Snapshot | null, keys: string[]): string {
  const short = (sha: string) => sha.slice(0, 12)
  if (!prev || keys.includes("initial")) {
    return `INIT official=${short(next.officialMaster)} npm=${next.npmDsh} fork=${short(next.forkMaster)} preview=${short(next.previewLocalAccess)}`
  }
  const bits = keys.map((key) => {
    if (key === "npmDsh") return `npm ${prev.npmDsh}→${next.npmDsh}`
    const k = key as keyof Snapshot
    return `${key} ${short(String(prev[k]))}→${short(String(next[k]))}`
  })
  return `CHANGED ${bits.join(" ")}`
}

export async function runWatch(): Promise<WatchResult> {
  const [officialOut, forkOut, npmDsh] = await Promise.all([
    lsRemote(OFFICIAL, ["refs/heads/master"]),
    lsRemote(FORK, ["refs/heads/master", "refs/heads/preview/local-access"]),
    npmLatest(),
  ])

  const next: Snapshot = {
    checkedAt: new Date().toISOString(),
    officialMaster: parseLsRemote(officialOut, "refs/heads/master"),
    forkMaster: parseLsRemote(forkOut, "refs/heads/master"),
    previewLocalAccess: parseLsRemote(forkOut, "refs/heads/preview/local-access"),
    npmDsh,
  }

  const previous = await loadState()
  const keys = changedKeys(previous, next)
  await Bun.write(STATE_PATH, `${JSON.stringify(next, null, 2)}\n`)
  if (keys.length > 0) {
    console.log(formatWatchLine(next, previous, keys))
  }
  return { snapshot: next, previous, keys }
}

async function maybeDeliver(result: WatchResult): Promise<void> {
  const realChange = result.keys.length > 0 && !result.keys.includes("initial")
  if (!realChange) return
  const { deliverReport } = await import("./deliver.ts")
  const inbox = await deliverReport(result.snapshot, result.previous, result.keys)
  console.log(`delivered session=${inbox.sessionId}`)
}

export default {
  async scheduled() {
    await maybeDeliver(await runWatch())
  },
}

if (import.meta.main) {
  await maybeDeliver(await runWatch())
}
