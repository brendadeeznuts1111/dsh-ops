/** Node-compatible file and process helpers. The web host is Node, not Bun. */

import { execFile } from "node:child_process"
import { readFile, writeFile } from "node:fs/promises"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

export async function readJsonFile<T>(path: URL): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null
    throw error
  }
}

export async function writeJsonFile(path: URL, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8")
}

export async function writeTextFile(path: URL, text: string): Promise<void> {
  await writeFile(path, text, "utf8")
}

export async function runCommand(file: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync(file, args, { encoding: "utf8" })
    return stdout
  } catch (error) {
    const err = error as { stderr?: string; message?: string }
    throw new Error(`${file} ${args.join(" ")} failed: ${err.stderr?.trim() || err.message || String(error)}`)
  }
}
