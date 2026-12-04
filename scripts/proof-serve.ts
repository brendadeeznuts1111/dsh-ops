/**
 * Serve the generated proof report as an embedded HTML route.
 *
 *   bun run proof:serve                 # dev: http://127.0.0.1:4031/
 *   PORT=8080 bun run proof:serve
 *
 * Or compile it into one executable that carries the HTML inside it:
 *
 *   bun build --compile scripts/proof-serve.ts --outfile reports/proof/proof-report
 *   ./reports/proof/proof-report        # same page, no files beside it
 *
 * `--compile --html` is not a flag in Bun 1.4.5 (`No output files to bundle`);
 * HTML enters an executable through this HTML import instead.
 */
import report from "../reports/proof/report.html"

const port = Number(process.env.PORT ?? 4031)

const server = Bun.serve({
  port,
  routes: {
    "/": report,
  },
  fetch(request) {
    return Response.json({ error: "not_found", path: new URL(request.url).pathname }, { status: 404 })
  },
})

// `report.index` is the document path, not its bytes; the executable embeds the bundle.
console.log(`proof report on ${server.url.href}`)
