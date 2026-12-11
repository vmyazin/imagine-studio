import { mkdir } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer-core'

const origin = 'http://localhost:5173'
async function api(path, body) {
  const response = await fetch(
    origin + '/api/' + path,
    body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  )
  if (!response.ok) throw new Error('Studio returned ' + response.status)
  return response.json()
}

const status = await api('status')
if (!status.forcedMock || status.backend !== 'mock') throw new Error('Start npm run dev:mock first.')
const batches = [
  {
    prompt:
      'Abstract silk ribbons in saturated primary colors, a study of movement and light on textured paper',
    aspectRatio: '3:2',
    stylize: 450,
    variety: 50,
    mode: 'raw',
  },
  {
    prompt:
      'A glowing sun over a quiet alpine lake, layers of distant mountains and pine trees reflected in the water. A vintage Japanese landscape print with soft grain and dreamy colors.',
    aspectRatio: '16:9',
    stylize: 700,
    weird: 200,
    variety: 30,
    speed: 'quality',
  },
]
for (const batch of batches) {
  const { id } = await api('generations', { ...batch, batchSize: 4 })
  const deadline = Date.now() + 30000
  while (true) {
    const { status } = await api('generations/' + id)
    if (status === 'done') break
    if (status !== 'running' || Date.now() > deadline) throw new Error('Mock batch failed.')
    await delay(200)
  }
}
await mkdir('docs/screenshots', { recursive: true })
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1440, height: 900 },
})
try {
  const page = await browser.newPage()
  page.on('pageerror', (e) => console.error(e.message))
  await page.goto(origin)
  const capture = async (name) => {
    await page.mouse.move(1, 1)
    await page.evaluate(() => document.fonts.ready)
    await delay(300)
    await page.screenshot({ path: 'docs/screenshots/' + name + '.png' })
  }
  await page.waitForFunction(
    () => [...document.querySelectorAll('.open img')].filter((i) => i.naturalWidth).length >= 4,
  )
  await capture('create-feed')
  const settings = '[aria-label="Generation settings"]'
  await page.click(settings)
  await page.click('.size .segments button:last-child')
  await page.focus('[aria-label="Aspect ratio"]')
  await page.keyboard.press('End')
  await page.evaluate(() => document.activeElement.blur())
  await capture('settings-popover')
  await page.keyboard.press('Escape')
  await page.click('.open')
  await page.waitForSelector('.large')
  await page.evaluate(() => document.querySelector('.large').decode())
  await capture('lightbox')
} finally {
  await browser.close()
}
