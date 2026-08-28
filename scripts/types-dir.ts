/**
 * Shared bun-types resolution — the type ground truth lives in this
 * workspace's node_modules, pinned to the runtime version (exact 1.4.0),
 * not in a foreign checkout.
 */

function resolveTypesDir(): string {
  const pkgJson = Bun.resolveSync("bun-types/package.json", process.cwd())
  return pkgJson.slice(0, pkgJson.lastIndexOf("/"))
}

export const TYPES_DIR = resolveTypesDir()
