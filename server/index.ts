import { config } from 'dotenv'
import { createApp } from './app.ts'
import { openRepository } from './db.ts'

config({ path: ['.env.local', '.env'], quiet: true })

const app = createApp(openRepository(process.env.DATA_DIR || 'data'))
const port = Number(process.env.PORT) || 8787
app.listen(port, '127.0.0.1', () => {
  console.log('Imagine Studio listening at http://127.0.0.1:' + port)
})
