import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { BackendError, type ImageBackend } from './index.ts'
import { saveImage } from './output.ts'

export function openaiBackend(key?: string): ImageBackend {
  return {
    name: 'openai',
    async generateOne(req) {
      if (!key) throw new BackendError('Add an OpenAI API key in Settings.')
      const { prompt, size, quality, referenceFiles, signal } = req
      const fields = {
        model: 'gpt-image-2',
        prompt,
        size: `${size.width}x${size.height}`,
        quality,
        output_format: 'png',
      }
      const headers = new Headers({ Authorization: 'Bearer ' + key })
      let body: string | FormData
      if (referenceFiles.length) {
        body = new FormData()
        for (const [k, v] of Object.entries(fields)) body.append(k, v)
        body.append('n', '1')
        for (const file of referenceFiles) {
          const type = 'image/' + extname(file).slice(1).replace(/^jpg$/, 'jpeg')
          body.append('image[]', new Blob([await readFile(file, { signal })], { type }), basename(file))
        }
      } else {
        headers.set('Content-Type', 'application/json')
        body = JSON.stringify({ ...fields, n: 1 })
      }
      const endpoint = referenceFiles.length ? 'edits' : 'generations'
      const res = await fetch('https://api.openai.com/v1/images/' + endpoint, {
        method: 'POST',
        headers,
        body,
        signal,
        redirect: 'error',
      })
      if (!res.ok) throw new BackendError(`OpenAI request failed (HTTP ${res.status}).`)
      const result = (await res.json()) as { data?: { b64_json?: string }[] }
      const data = result.data?.[0]?.b64_json
      if (!data) throw new BackendError('OpenAI returned no image.')
      return saveImage(Buffer.from(data, 'base64'), req)
    },
  }
}
