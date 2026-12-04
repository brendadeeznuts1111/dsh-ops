/**
 * One bounded, proxy-proof `fetch` for the loopback origin.
 *
 * Bun's `fetch` reads `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` (and `NO_PROXY`)
 * on **every** call, each time it runs — not once at startup. A proxy configured
 * for model egress would therefore also capture the local service check and the
 * launch-token redemption, which either fails the check or hands the token URL to
 * a proxy. `proxy: false` pins the request to a direct connection regardless of
 * the environment; it is the per-request equivalent of the `NO_PROXY=127.0.0.1,
 * localhost,::1` the VPS `.env` already sets.
 *
 * `redirect: "manual"` is deliberate: callers need the origin's own status (a
 * `303` is the redemption success signal), not whatever the redirect leads to.
 * @param url - absolute loopback URL.
 * @param timeoutMs - hard deadline for the whole request.
 * @see https://bun.com/docs/runtime/networking/fetch#proxying-requests
 */
export function loopbackFetch(url: string, timeoutMs = 3_000): Promise<Response> {
  return fetch(url, {
    proxy: false,
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });
}
