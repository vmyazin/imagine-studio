# Imagine Studio

A local, single-user image studio built with React 19, Vite, Express and TypeScript. Generate a batch, watch each image appear, and reuse a prompt or an image for the next one.

![Create feed with two batches of locally rendered mock images](docs/screenshots/create-feed.png)

## Quick start

Use Node.js 22.13 or newer and npm. From the project root, try the studio without spending any quota.

```sh
npm install
npm run dev:mock
```

Open [localhost:5173](http://localhost:5173). Try a sample prompt or enter your own. Mock mode creates deterministic landscape and abstract prints using pngjs. It uses the prompt as a seed. Vary and Upscale work directly from the selected pixels. Ordinary mock prompts do not interpret uploaded images or subject matter.

Vite proxies `/api` and `/images` to Express on port 8787. Stop the mock server before starting another mode.

### Choose a backend

- **Codex subscription** is the default. Install the Codex CLI, sign in with `codex login --device-auth`, then run `npm run dev`. Check the login method in Settings. Read the integration notes below before generating.
- **OpenAI API key** uses a separately billed API. Set `OPENAI_API_KEY` in a local `.env.local` file or enter a key in Settings. Run `npm run dev` and select OpenAI API key in Settings.
- **Mock** can also be selected in Settings during a normal run. `npm run dev:mock` forces mock rendering regardless of the saved backend.

To serve the production build locally, run `npm run build` followed by `npm start`. Open [127.0.0.1:8787](http://127.0.0.1:8787). The same environment overrides apply.

**Keep this app on your own computer.** It has no user authentication. Use only trusted prompts and files, particularly with the CLI, which can run commands. Live backends receive the compiled prompt and attached references. Each image, including each rerun, can consume quota. Cancellation may not stop work already accepted by a provider.

## Create

Enter a prompt and press Enter or Generate. Open the sliders to choose an aspect ratio, stylization, weirdness, variety, mode, speed and a batch of 1, 2 or 4 images. The browser remembers your controls and attachments. A default preset overrides its style controls on load.

Attach PNG, JPEG or WebP images with the image button. Click a **Subject** thumbnail to change it to **Style**, or click again to switch back. Use × to detach a reference or remove the active preset. Each upload can be up to 16 MB. A request can include 16 references total, including preset pins and the source of a variation or upscale.

The feed groups batches by day. Use Search to find a prompt. Each image appears as it finishes. **Cancel** stops pending work and keeps finished images. Once the batch stops, **Retry** reruns just the failed or cancelled slot on its original backend. Switch back in Settings if necessary. A full **Rerun** uses the currently selected backend. Deleting a batch also stops pending work.

![Generation settings with image size, aesthetics, model and preset choices](docs/screenshots/settings-popover.png)

### Lightbox actions

Open a finished image and use the arrows or filmstrip to switch images. Press Escape to close. The action chip on a derived creation opens its parent when available.

| Row | What it does |
| --- | --- |
| Vary | **Subtle** preserves composition with small lighting and texture changes. **Strong** explores new framing and color. Both use the selected image as the subject and the current batch size, initially four. |
| Upscale | **Subtle** requests a faithful enlargement. **Creative** asks for additional texture and detail. Each creates a single high-quality image in its own history row. |
| Use | **Image** attaches the selected image as a subject. **Style** attaches it as a style reference and copies stylization, weirdness, variety, mode and the saved preset. **Prompt** restores the original text and parameters. |
| More | Rerun the batch, download a PNG or toggle the image's favorite heart. |

![Lightbox with a filmstrip and four groups of creation actions](docs/screenshots/lightbox-actions.png)

### Personalize

Create, edit, duplicate, apply or delete style presets. Save a name, description, prompt modifiers, negative prompt, stylization, weirdness, variety, mode and ratio. Pin style references from uploads or the existing reference picker. A star sets or clears the single default. The sliders popover also lets you apply a preset or save your current settings.

The server merges pinned and manually attached styles, removes duplicates and sends subjects first and styles last. The compiled prompt explains the role of each group. Switching or removing a pinned thumbnail affects the current prompt only. Older creations keep a snapshot of their preset so reruns still work after edits or deletion.

![Personalize with three presets and pinned references](docs/screenshots/personalize-presets.png)

### Organize

Search by prompt and combine favorites, preset, aspect ratio, backend and action filters. Sort newest or oldest first. Open an image for its full composition or use its quick actions to favorite, download or delete it. **Select** enables bulk favorite or unfavorite, download as ZIP and deletion. ZIP files are assembled in browser memory. Deleting the last image removes the empty batch. Remaining images keep their original indexes.

![Organize with filters and favorites](docs/screenshots/organize-library.png)

Use the theme switch in the navigation to change between light and dark mode. The server stores the choice and the browser caches it for the next paint.

![Create feed in dark mode](docs/screenshots/dark-mode.png)

## Configuration and storage

Use `.env.example` as a template. Process variables have priority over `.env.local`, then `.env`.

| Variable | Effect |
| --- | --- |
| `CODEX_BIN` | CLI command or absolute executable path, default `codex` |
| `MOCK_IMAGE_GEN` | Set to `1` to force the mock backend |
| `OPENAI_API_KEY` | Optional server-side key with priority over the saved key |
| `IMAGE_CONCURRENCY` | Maximum simultaneous images per batch, defaulting to the batch size |
| `IMAGE_TIMEOUT_MS` | Timeout per image, default 300000 ms |
| `DATA_DIR` | Where generations, images and settings are stored, default `./data` |
| `PORT` | Server port, default 8787 |

The repository writes `data/db.json` through a temporary file and atomic rename. Run one server process per data directory. Settings, references, presets and generation metadata persist there. A key saved in Settings is **plaintext on disk**. The API returns only a masked hint. Keep `data/` and local environment files private and excluded from version control.

Generated PNGs live at `data/images/<generationId>/<index>.png`. References live at `data/references/<id>.<ext>` independently of the original batch. Using an image as a reference, varying it or upscaling it saves an independent reference copy. Deleting the source image removes its generated file. Reference copies remain available for the picker, presets and reruns.

## Architecture

- `src/shared/` contains the models and defaults. `src/client/` contains the React UI, CSS variables, API client, EventSource subscription and polling fallback.
- `server/app.ts` and `server/routes.ts` handle settings, status, presets, multipart uploads, generations, favorites and SSE. POST a GenerationParams object to `/api/generations` to receive a running batch immediately. The server sends updated batches over `/api/events` and serves completed files under `/images`.
- `server/generations.ts` runs parallel workers, persists each result, and records partial success. Interrupted images are marked failed on restart to avoid automatically repeating paid requests.
- `server/promptCompiler.ts` translates controls and preset modifiers into natural-language guidance. Variety adds a different direction per image. Ordinary live requests use the nearest of 1024×1024, 1536×1024 and 1024×1536. Live upscales request the largest exact preset ratio in multiples of 16 within 3840 pixels per edge and 8,294,400 pixels total, based on the installed imagegen skill. Actual output sizes are unverified. Mock images use the requested proportions. Mock variations adjust crop and tint. Mock upscales double both dimensions with a 16-megapixel output limit. The lightbox shows actual output dimensions.
- `server/backends/` implements the single-image contract. OpenAI uses `gpt-image-2` with `n=1`, low quality for Fast and high for Quality. It sends JSON to `/v1/images/generations` or multipart data to `/v1/images/edits` for references and reads `b64_json`. Tests mock fetch. No paid request was used to verify the integration.

### Local API

All paths below are relative to `/api`. Requests use JSON except for file uploads. Generation requests return HTTP 202 and a running batch. The client consumes the updated batches via SSE and polls as a fallback.

| Path | Methods and inputs |
| --- | --- |
| `/generations`, `/generations/:id` | GET history or one batch, POST parameters to the collection, DELETE one batch |
| `/generations/:id/rerun`, `/generations/:id/cancel` | POST to repeat or stop a batch |
| `/generations/:id/images/:index` | PUT a boolean `favorite` or DELETE the completed image |
| `/generations/:id/images/:index/actions` | POST `action` of `vary-subtle`, `vary-strong`, `upscale-subtle` or `upscale-creative` with optional `batchSize` for variations |
| `/generations/:id/images/:index/retry`, `/generations/:id/images/:index/reference` | POST to retry a failed slot or save a reference with `kind` of `image` or `style` |
| `/images` | GET completed images with optional `q`, `favorite=true`, `stylePresetId`, `aspectRatio`, `backend`, `action` (imagine, vary, upscale) and `sort` (newest, oldest). Imagine includes reruns. Organize uses the same filter function on the live feed. |
| `/presets`, `/presets/:id` | GET all or one, POST to create or duplicate, PUT fields to edit and DELETE to remove |
| `/references`, `/references/:id` | GET the reference list or image bytes. POST multipart `file` and `kind` to the collection. |
| `/settings`, `/status`, `/events` | GET or PUT settings, GET backend status, GET event stream |

### Codex integration and verification

Local inspection used CLI 0.177.1. Help for `codex` and `codex exec` confirmed the working directory, workspace sandbox, ephemeral sessions, image attachments and JSONL output. `codex features list` showed image generation enabled. Offline `codex debug prompt-input` included the imagegen skill. The bundled skill documents `$CODEX_HOME/generated_images/` as the default destination. Binary strings included `thread.started`, `item.completed`, `image_generation_end` and `saved_path`. The status endpoint runs `codex login status` and only exposes a boolean and a recognized method.

The adapter starts one ephemeral `codex exec` per image in a fresh directory, attaches references with `-i`, and requests exactly one image using built-in `$imagegen` with a copy saved as `output.png`. It checks that file, then other images in the job directory, then paths and base64 in JSONL. File candidates must resolve inside the job or the generated-images directory. The adapter copies or converts the result to PNG and removes the job directory.

**Unverified live behavior** includes availability of the built-in tool and underlying image model in noninteractive sessions, adherence to size and quality instructions, copying into the job directory, and which event fields reach stdout. The tests simulate each discovery route with a fake executable. No live Codex image was generated. The optional `codexModel` setting selects the CLI agent model.

## Development

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Typecheck client and server |
| `npm run lint` | Check TypeScript and React Hooks |
| `npm test` | Run offline Vitest unit and HTTP integration tests |
| `npm run build` | Typecheck both projects and bundle the client into `dist/` |

After `npm run build`, run `node scripts/screenshot.mjs`. It starts an isolated mock Express server with a temporary database and a stub login check. It seeds three presets, pinned references, favorites, a variation and an upscale. Headless `/usr/bin/google-chrome` captures the six 1440×900 views in `docs/screenshots/`. The script leaves your local library untouched.

## License

[MIT](LICENSE) © 2026 Vasily Myazin
