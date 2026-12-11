import { config } from 'dotenv'
import { createApp } from './app.ts'
import { openRepository } from './db.ts'

config({ path: ['.env.local', '.env'], quiet: true })

const app = createApp(openRepository())
app.listen(8787, '127.0.0.1', () => {
  console.log('Imagine Studio listening at http://127.0.0.1:8787')
})
