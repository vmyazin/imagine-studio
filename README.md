# Imagine Studio

A local, single-user image studio built with React 19, Vite, Express and TypeScript. Generate a batch, watch each image appear, and reuse a prompt or an image for the next one.

![Create feed with two batches of locally rendered mock images](docs/screenshots/create-feed.png)

## Quick start

Use Node.js 22.13 or newer and npm. From the project root, try the studio without spending any quota.

```sh
npm install
npm run dev:mock
```

Open [localhost:5173](http://localhost:5173). Try a sample prompt or enter your own. Mock mode creates deterministic landscape and abstract prints using pngjs. It uses the prompt as a seed and does not interpret the subject or reference images.

Vite proxies `/api` and `/images` to Express on port 8787. Stop the mock server before starting another mode.

### Choose a backend

- **Codex subscription** is the default. Install the Codex CLI, sign in with `codex login --device-auth`, then run `npm run dev`. Check the login method in Settings. Read the integration notes below before generating.
- **OpenAI API key** uses a separately billed API. Set `OPENAI_API_KEY` in a local `.env.local` file or enter a key in Settings. Run `npm run dev` and select OpenAI API key in Settings.
- **Mock** can also be selected in Settings during a normal run. `npm run dev:mock` forces mock rendering regardless of the saved backend.

To serve the production build locally, run `npm run build` followed by `npm start`. Open [127.0.0.1:8787](http://127.0.0.1:8787). The same environment overrides apply.

**Keep this app on your own computer.** It has no user authentication. Use only trusted prompts and files, particularly with the CLI, which can run commands. Live backends receive the compiled prompt and attached references. Each image, including each rerun, can consume quota. Cancellation may not stop work already accepted by a provider.

## Creating images

- Attach PNG, JPEG or WebP references. The limit is 16 MB each and 16 references total, including style references.
- Open the sliders to set orientation, aspect ratio, stylization, weirdness, variety, mode, speed and batch size. Generation settings persist in the browser. Save a preset and manage defaults in Personalize.
- Search prompts, browse batches by date, or use Organize to see all finished images and mark favorites. Use the sidebar to switch between light and dark mode.
- Open an image, switch with the arrow keys or filmstrip, and press Escape to close. Download, rerun, reuse the prompt and parameters, or attach the image as a reference. Deleting a batch cancels pending work and removes the batch files.

![Generation settings with image size, aesthetics, model and presets](docs/screenshots/settings-popover.png)

![Lightbox with a large preview, batch filmstrip and creation actions](docs/screenshots/lightbox.png)

## Configuration and storage

Use `.env.example` as a template. Process variables have priority over `.env.local`, then `.env`.

| Variable | Effect |
| --- | --- |
| `CODEX_BIN` | CLI command or absolute executable path, default `codex` |
| `MOCK_IMAGE_GEN` | Set to `1` to force the mock backend |
| `OPENAI_API_KEY` | Optional server-side key with priority over the saved key |
| `IMAGE_CONCURRENCY` | Maximum simultaneous images per batch, defaulting to the batch size |
| `IMAGE_TIMEOUT_MS` | Timeout per image, default 300000 ms |

The repository writes `data/db.json` through a temporary file and atomic rename. Run one server process per data directory. Settings, references, presets and generation metadata persist there. A key saved in Settings is **plaintext on disk**. The API returns only a masked hint. Keep `data/` and local environment files private and excluded from version control.

Generated PNGs live at `data/images/<generationId>/<index>.png`. References live at `data/references/<id>.<ext>` independently of the original batch. Removing a reference thumbnail detaches it from the prompt and leaves the file available for older creations.

## Architecture

- `src/shared/` contains the models and defaults. `src/client/` contains the React UI, CSS variables, API client, EventSource subscription and polling fallback.
- `server/app.ts` and `server/routes.ts` handle settings, status, presets, multipart uploads, generations, favorites and SSE. POST a GenerationParams object to `/api/generations` to receive a running batch immediately. The server sends updated batches over `/api/events` and serves completed files under `/images`.
- `server/generations.ts` runs parallel workers, persists each result, and records partial success. Interrupted images are marked failed on restart to avoid automatically repeating paid requests.
- `server/promptCompiler.ts` translates controls and preset modifiers into natural-language guidance. Variety adds a different direction per image. Live requests use the nearest of 1024×1024, 1536×1024 and 1024×1536. Mock images use the requested proportions. The lightbox shows actual output dimensions.
- `server/backends/` implements the single-image contract. OpenAI uses `gpt-image-2` with `n=1`, low quality for Fast and high for Quality. It sends JSON to `/v1/images/generations` or multipart data to `/v1/images/edits` for references and reads `b64_json`. Tests mock fetch. No paid request was used to verify the integration.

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

With `npm run dev:mock` running in a separate terminal, run `node scripts/screenshot.mjs`. It requires forced mock mode and adds two batches to local history. It uses puppeteer-core with `/usr/bin/google-chrome` at 1440×900 and updates the three images in `docs/screenshots/`. Use a clean local library for public screenshots.

## Stage 2 roadmap

Full Organize filtering, a complete style preset editor for CRUD operations and style references, Vary and Upscale actions, and dark mode polish.

## License

[MIT](LICENSE) © 2026 Vasily Myazin
