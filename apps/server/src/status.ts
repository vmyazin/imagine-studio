import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { StudioStatus } from '@imagine-studio/shared/types'

const run = promisify(execFile)

export async function codexLoginStatus(): Promise<StudioStatus['codex']> {
  try {
    const { stdout, stderr } = await run(process.env.CODEX_BIN || 'codex', ['login', 'status'], {
      timeout: 4000,
      maxBuffer: 64 * 1024,
    })
    // CLI versions may use stderr or append account details. Never forward raw output.
    const match = /^\s*Logged in\b(?: (?:using|with) (?:an? )?(ChatGPT|API key))?/im.exec(
      stdout + '\n' + stderr,
    )
    return { loggedIn: Boolean(match), method: match?.[1] ?? null }
  } catch {
    return { loggedIn: false, method: null }
  }
}
