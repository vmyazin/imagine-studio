#!/usr/bin/env node
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
if (
  args[0] !== 'exec' ||
  realpathSync(args[args.indexOf('-C') + 1]) !== realpathSync(process.cwd()) ||
  !args.includes('--json') ||
  !args.includes('-i') ||
  !args.at(-1).includes('$imagegen')
)
  process.exit(1)
const png = Buffer.from(process.env.FIXTURE_PNG, 'base64')
switch (process.env.FIXTURE_MODE) {
  case 'path': {
    const dir = join(process.env.CODEX_HOME, 'generated_images', 'session')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'art.png')
    writeFileSync(file, png)
    console.log(JSON.stringify({ type: 'item.completed', item: { saved_path: file } }))
    break
  }
  case 'encoded':
    console.log(JSON.stringify({ result: { b64_json: png.toString('base64') } }))
    break
  case 'nested':
    mkdirSync('art')
    writeFileSync('art/render.png', png)
    break
  case 'missing':
    console.log(JSON.stringify({ saved_path: args[args.indexOf('-i') + 1] }))
    break
  default:
    writeFileSync('output.png', png)
}
