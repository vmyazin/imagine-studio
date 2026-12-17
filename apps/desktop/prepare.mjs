// Stage only production files. Neither the user's library nor .env files belong in the app.
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { build } from 'esbuild'

const root = resolve(import.meta.dirname, '../..')
const tauri = join(import.meta.dirname, 'src-tauri')
const runtime = join(tauri, 'runtime')
const binaries = join(tauri, 'binaries')
const arch = { arm64: 'aarch64', x64: 'x86_64' }[process.arch]
if (process.platform !== 'darwin' || !arch) throw new Error('Build on the target Mac.')
const links = execFileSync('otool', ['-L', process.execPath], { encoding: 'utf8' })
if (links.trim().split('\n').slice(1).some(line => !/^\s*\/(usr\/lib|System\/Library)\//.test(line))) {
  throw new Error('Use the standalone Node.js distribution (e.g. nvm), without Homebrew dylibs.')
}
const npm = (...args) => execFileSync('npm', args, { cwd: root, encoding: 'utf8' })
console.log(npm('run', 'build'))
rmSync(runtime, { recursive: true, force: true })
mkdirSync(binaries, { recursive: true })
copyFileSync(process.execPath, join(binaries, 'node-' + arch + '-apple-darwin'))
cpSync(join(root, 'apps/web/dist'), join(runtime, 'dist'), { recursive: true })
copyFileSync(resolve(dirname(process.execPath), '../LICENSE'), join(runtime, 'NODE-LICENSE'))
copyFileSync(join(root, 'LICENSE'), join(runtime, 'LICENSE'))

// Bundle our TypeScript and shared workspace. Keep the actual npm dependency tree for
// sharp's native libraries, Photon WASM and Draw Things' CommonJS-relative decoder.
const server = join(root, 'apps/server')
const { dependencies } = JSON.parse(readFileSync(join(server, 'package.json'), 'utf8'))
await build({
  entryPoints: [join(server, 'src/desktop.ts')],
  outfile: join(runtime, 'server.mjs'),
  platform: 'node',
  target: 'node22',
  format: 'esm',
  bundle: true,
  external: Object.keys(dependencies).filter(name => name !== '@imagine-studio/shared'),
})
const modules = npm('ls', '--workspace', 'apps/server', '--omit=dev', '--all', '--parseable')
for (const path of modules.trim().split('\n')) {
  const name = relative(root, path)
  if (!name || name.startsWith('node_modules/@imagine-studio/')) continue
  if (!name.startsWith('node_modules/')) throw new Error('Unexpected dependency path: ' + name)
  cpSync(path, join(runtime, name), {
    recursive: true,
    filter: file => basename(file) !== 'node_modules',
  })
}
