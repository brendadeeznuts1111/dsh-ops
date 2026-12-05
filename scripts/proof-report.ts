/**
 * Render the proof run into a standalone HTML report.
 *
 *   bash reports/proof/run.sh          # writes out.json (run this first)
 *   bun run proof:report               # writes reports/proof/report.html
 *
 * The output is one self-contained file: inline CSS, no scripts, no network
 * fetches. It is regenerated from `out.json`, so the page cannot drift from the
 * checks that produced it.
 */

type Result = { status: "PASS" | "FAIL"; name: string; detail: string }

type Proof = {
  meta: { at: string; bun: string; repo: string; daemon: string }
  pass: number
  fail: number
  results: Result[]
}

const SOURCE = "reports/proof/out.json"
const TARGET = "reports/proof/report.html"

const UNPROVEN = [
  "Desktop profile boot — align proves the paths resolve, not that the app loads them. First evidence is the next launch.",
  "Live dsh-web restart — its home patch and relative specs are inert until that server restarts.",
  "CI on ubuntu — the check workflow runs bun run verify, which was not executed on Linux here.",
]

export function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")
}

function rows(results: Result[]): string {
  return results
    .map((result) => {
      const ok = result.status === "PASS"
      return `      <tr class="${ok ? "ok" : "bad"}">
        <td><span class="badge">${escapeHtml(result.status)}</span></td>
        <td class="name">${escapeHtml(result.name)}</td>
        <td class="detail">${escapeHtml(result.detail) || "&mdash;"}</td>
      </tr>`
    })
    .join("\n")
}

export function renderReport(proof: Proof): string {
  const healthy = proof.fail === 0
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>dsh-ops proof run · ${escapeHtml(proof.meta.at)}</title>
<style>
  :root { color-scheme: dark; --bg:#0b0f17; --panel:#121a26; --border:#27324a; --text:#e6edf7; --dim:#8b98ab;
          --ok:#34d399; --bad:#ff5c5c; --accent:#4d6bfe; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--text);
         font: 15px/1.5 -apple-system, BlinkMacSystemFont, "SF Pro Text", Helvetica, sans-serif; }
  main { max-width: 1080px; margin: 0 auto; padding: 48px 28px 72px; }
  h1 { font-size: 30px; letter-spacing: -0.02em; margin: 0 0 6px; }
  .sub { color: var(--dim); font-size: 13px; }
  .sub code { background: #1a2434; padding: 1px 6px; border-radius: 5px; }
  .meta { display:flex; flex-wrap:wrap; gap:8px; margin:22px 0 28px; }
  .chip { border:1px solid var(--border); background:var(--panel); border-radius:999px;
          padding:5px 12px; font-size:12.5px; color:var(--dim); }
  .chip b { color:var(--text); font-weight:600; }
  .verdict { display:flex; align-items:baseline; gap:14px; margin:0 0 26px; }
  .verdict .big { font-size:44px; font-weight:700; letter-spacing:-0.03em; }
  .ok .big { color: var(--ok); } .bad .big { color: var(--bad); }
  table { width:100%; border-collapse:collapse; background:var(--panel);
          border:1px solid var(--border); border-radius:12px; overflow:hidden; }
  th { text-align:left; font-size:11.5px; letter-spacing:0.08em; text-transform:uppercase;
       color:var(--dim); font-weight:600; padding:12px 16px; border-bottom:1px solid var(--border); }
  td { padding:11px 16px; border-bottom:1px solid #1b2434; vertical-align:top; }
  tr:last-child td { border-bottom:0; }
  td.name { font-weight:500; white-space:nowrap; }
  td.detail { color:var(--dim); font-size:13px; word-break:break-word; }
  .badge { display:inline-block; font-size:11px; font-weight:700; letter-spacing:0.06em;
           padding:2px 8px; border-radius:6px; }
  tr.ok .badge { color:var(--ok); background:rgba(52,211,153,0.12); }
  tr.bad .badge { color:var(--bad); background:rgba(255,92,92,0.12); }
  h2 { font-size:17px; margin:38px 0 10px; }
  ul { margin:0; padding-left:20px; color:var(--dim); }
  li { margin:6px 0; }
  footer { margin-top:40px; color:var(--dim); font-size:12px; border-top:1px solid var(--border); padding-top:14px; }
</style>
</head>
<body>
<main>
  <h1>dsh-ops proof run</h1>
  <div class="sub">Rendered from <code>reports/proof/out.json</code> · re-run with <code>bash reports/proof/run.sh &amp;&amp; bun run proof:report</code></div>

  <div class="meta">
    <span class="chip">run <b>${escapeHtml(proof.meta.at)}</b></span>
    <span class="chip">repo <b>${escapeHtml(proof.meta.repo)}</b></span>
    <span class="chip">bun <b>${escapeHtml(proof.meta.bun)}</b></span>
    <span class="chip">desk daemon <b>${escapeHtml(proof.meta.daemon)}</b></span>
  </div>

  <div class="verdict ${healthy ? "ok" : "bad"}">
    <span class="big">${healthy ? "All checks passed" : `${String(proof.fail)} failed`}</span>
    <span class="sub">${String(proof.pass)} pass · ${String(proof.fail)} fail</span>
  </div>

  <table>
    <thead><tr><th style="width:76px">Result</th><th style="width:320px">Check</th><th>Evidence</th></tr></thead>
    <tbody>
${rows(proof.results)}
    </tbody>
  </table>

  <h2>Not proven here</h2>
  <ul>
${UNPROVEN.map((line) => `    <li>${escapeHtml(line)}</li>`).join("\n")}
  </ul>

  <h2>How this was checked</h2>
  <ul>
    <li>Every row is an exit code or served byte from the real artifact — a live socket, a live process, or the GitHub-served document — not a summary.</li>
    <li>Negative controls: a deliberately broken market index must exit 1, and a manufactured 1000&times; bench baseline must fail <code>--strict</code>.</li>
    <li>The first version of the harness returned the wrong exit code and produced false passes; it was fixed before this run, which is why the table can be trusted.</li>
  </ul>

  <footer>Generated ${escapeHtml(new Date().toISOString())} · source of truth: the checks in <code>reports/proof/run.sh</code></footer>
</main>
</body>
</html>
`
}

async function main(): Promise<number> {
  const file = Bun.file(SOURCE)
  if (!(await file.exists())) {
    console.error(`missing ${SOURCE} — run: bash reports/proof/run.sh`)
    return 2
  }
  const proof = (await file.json()) as Proof
  if (!Array.isArray(proof.results) || proof.results.length === 0) {
    console.error(`${SOURCE} has no results`)
    return 1
  }
  await Bun.write(TARGET, renderReport(proof))
  console.log(`wrote ${TARGET} (${String(proof.results.length)} checks, ${String(proof.pass)} pass, ${String(proof.fail)} fail)`)
  return proof.fail === 0 ? 0 : 1
}

if (import.meta.main) process.exit(await main())
