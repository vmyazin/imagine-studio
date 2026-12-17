// Run after npm run build. Use an ephemeral library so public captures never
// include the operator's history, references, account status or settings.
import 'tsx/esm'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer-core'
import { createApp } from '../apps/server/src/app.ts'
import { openRepository } from '../apps/server/src/db.ts'

process.env.MOCK_IMAGE_GEN = '1'
delete process.env.OPENAI_API_KEY
const dir = await mkdtemp(join(tmpdir(), 'imagine-gallery-'))
const app = createApp(openRepository(dir), async () => ({ loggedIn: false, method: null }))
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
async function api(path, body, method = 'POST') {
  const form = body instanceof FormData
  const response = await fetch(
    origin + '/api/' + path,
    body && {
      method,
      headers: form ? undefined : { 'Content-Type': 'application/json' },
      body: form ? body : JSON.stringify(body),
    },
  )
  if (!response.ok) throw new Error(path + ' returned ' + response.status)
  return response.json()
}
async function generate(params, path = 'generations') {
  const { id } = await api(path, params)
  const deadline = Date.now() + 60000
  while (Date.now() < deadline) {
    const g = await api('generations/' + id)
    if (g.status === 'done') return g
    if (g.status !== 'running') break
    await delay(200)
  }
  throw new Error('Mock batch failed.')
}
const imagePath = (g, i) => 'generations/' + g.id + '/images/' + i
const favorite = (g, i) => api(imagePath(g, i), { favorite: true }, 'PUT')
async function pin(g, i) {
  const form = new FormData()
  form.set('file', await (await fetch(origin + g.images[i].file)).blob(), 'sample.png')
  form.set('kind', 'style')
  return (await api('references', form)).id
}
async function seed() {
  if (!(await api('status')).forcedMock) throw new Error('Mock mode required')
  const lake = await generate({
    prompt: 'Pine silhouettes at daybreak, still water and soft bands of color',
    aspectRatio: '2:3',
  })
  const silk = await generate({
    prompt: 'Abstract ribbon studies in gouache, folds of silk and visible brush strokes',
    aspectRatio: '3:4',
  })
  await favorite(silk, 1)
  const mist = await api('presets', {
    name: 'Morning mist',
    description: 'Cool blue shadows, pale skies and quiet reflections on water.',
    promptModifiers: 'Diffuse light, soft contours, a restrained palette of blue and cream',
    stylize: 320,
    weird: 20,
    variety: 15,
    aspectRatio: '2:3',
    mode: 'raw',
    styleReferenceIds: [await pin(lake, 1)],
  })
  const paper = await api('presets', {
    name: 'Paper & ink',
    description: 'Bold geometric shapes and flowing lines in saturated, contrasting inks.',
    promptModifiers: 'Layered screen print on ivory stock',
    negative: 'gloss, lettering',
    stylize: 540,
    weird: 180,
    variety: 55,
    aspectRatio: '3:2',
    mode: 'raw',
    styleReferenceIds: [await pin(silk, 2), await pin(silk, 0)],
  })
  const sun = await api('presets', {
    name: 'Golden hour',
    description: 'Warm light and deep indigo shadows with the soft grain of a vintage print.',
    promptModifiers: 'Vintage Japanese landscape print, warm rim light, paper grain',
    negative: 'watermarks, text',
    stylize: 700,
    weird: 200,
    variety: 30,
    aspectRatio: '16:9',
    isDefault: true,
    styleReferenceIds: [await pin(lake, 0), await pin(lake, 3)],
  })
  function imagine(p, prompt) {
    const { stylize, weird, variety, mode, aspectRatio } = p
    return generate({
      prompt,
      stylize,
      weird,
      variety,
      mode,
      aspectRatio,
      stylePresetId: p.id,
      speed: 'quality',
    })
  }
  const valley = await imagine(
    mist,
    'A blue valley in the first light of dawn, painted in layers of translucent ink',
  )
  const varied = await generate({ action: 'vary-strong' }, imagePath(valley, 1) + '/actions')
  await favorite(varied, 2)
  const upscale = await generate({ action: 'upscale-creative' }, imagePath(lake, 2) + '/actions')
  await favorite(upscale, 0)
  const ribbons = await imagine(
    paper,
    'Abstract silk ribbons in saturated primary colors, a study of movement and light on textured paper',
  )
  await favorite(ribbons, 2)
  const sunset = await imagine(
    sun,
    'A glowing sun over a quiet alpine lake, layers of distant mountains and pine trees reflected in the water. A vintage Japanese landscape print with soft grain and dreamy colors.',
  )
  await favorite(sunset, 0)
}
let browser
try {
  await seed()
  await mkdir('docs/screenshots', { recursive: true })
  browser = await puppeteer.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    defaultViewport: { width: 1440, height: 900 },
  })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(origin)
  const capture = async (name) => {
    await page.mouse.move(1, 1)
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all(
        [...document.images]
          .filter((i) => i.offsetWidth > 0 && i.getBoundingClientRect().top < innerHeight)
          .map((i) => i.decode()),
      )
    })
    await delay(300)
    await page.screenshot({ path: 'docs/screenshots/' + name + '.png' })
  }
  await page.waitForSelector('.badge')
  await page.waitForSelector('.open img')
  await capture('create-feed')
  await page.click('button[aria-label="Generation settings"]')
  await capture('settings-popover')
  await page.keyboard.press('Escape')
  await page.click('.open')
  await page.waitForSelector('.large')
  await capture('lightbox-actions')
  await page.keyboard.press('Escape')
  await page.click('nav button:nth-child(3)')
  await page.waitForSelector('.presets')
  await capture('personalize-presets')
  await page.click('nav button:nth-child(2)')
  await page.waitForSelector('.library')
  await capture('organize-library')
  await page.click('nav button:first-child')
  await page.click('.theme')
  await page.waitForSelector('.studio[data-theme="dark"]')
  await capture('dark-mode')
  if (errors.length) throw new Error(errors.join('\n'))
} finally {
  await browser?.close()
  server.close()
  await rm(dir, { recursive: true, force: true })
}
