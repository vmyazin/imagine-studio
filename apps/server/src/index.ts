import { resolve } from 'node:path'
import { config } from 'dotenv'
import { createApp } from './app.ts'
import { openRepository } from './db.ts'

// npm starts workspace scripts inside apps/server. Keep existing libraries and overrides at the root.
const root = resolve(import.meta.dirname, '../../..')
config({ path: [resolve(root, '.env.local'), resolve(root, '.env')], quiet: true })

const app = createApp(openRepository(resolve(root, process.env.DATA_DIR || 'data')))
const port = Number(process.env.PORT) || 8787
app.listen(port, '127.0.0.1', () => {
  console.log('Imagine Studio listening at http://127.0.0.1:' + port)
})
