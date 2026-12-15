// work-ledger OpenCode V2 plugin: prepends the work-ledger brief to the first prompt of a session.
// Installed by the work-ledger skill attach script; the ledger CLI stays the single source of truth.
import { Plugin } from "@opencode/plugin"
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { dirname, join, resolve } from "node:path"

function resolveCli(dir: string): string | null {
  const local = join(dir, "tools", "work", "work.mjs")
  if (existsSync(local)) return local
  try {
    const common = execFileSync("git", ["-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir"], {
      encoding: "utf8",
      timeout: 4000,
    }).trim()
    const alt = join(dirname(common), "tools", "work", "work.mjs")
    return existsSync(alt) ? alt : null
  } catch {
    return null
  }
}

export default Plugin.define({
  id: "work-ledger",
  async setup(ctx) {
    const dir = resolve(
      (ctx.location as any)?.directory ?? (ctx.location as any)?.project?.directory ?? process.cwd(),
    )
    const cli = resolveCli(dir)
    if (!cli) return
    const brief = () => {
      try {
        // Use `node` from PATH, not process.execPath: the OpenCode server runtime is not Node.
        return execFileSync("node", [cli, "hook", "opencode", "session-start"], {
          cwd: dir,
          encoding: "utf8",
          timeout: 8000,
        }).trim()
      } catch {
        return ""
      }
    }
    const seen = new Set<string>()
    let firstDone = false
    await ctx.session.hook("prompt", async (event: any) => {
      const key = event.sessionID ?? event.sessionId ?? event.messageID ?? event.messageId
      const k = key != null ? String(key) : null
      if (k ? seen.has(k) : firstDone) return
      if (k) seen.add(k)
      else firstDone = true
      const text = brief()
      if (text && event.prompt && typeof event.prompt.text === "string") {
        event.prompt.text = `<work-ledger-brief>\n${text}\n</work-ledger-brief>\n\n${event.prompt.text}`
      }
    })
  },
})
