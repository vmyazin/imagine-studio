# Imagine Studio

A personal, local image studio built with React 19, Vite, Express, and TypeScript.

**Stage 0** includes a responsive studio shell, draft prompts, saved settings, and a local status API. Codex, OpenAI, and mock generation are stubs. The app cannot generate images yet. You can run it without an API key or Codex installation.

## Run locally

Use Node.js 22.13+ and npm. Run these commands from the project root.

```sh
npm install
npm run dev
```

Open [localhost:5173](http://localhost:5173). Vite proxies `/api` and `/images` to Express on port 8787.

To serve the built client, stop the dev server and run the following commands. Express serves the app at [127.0.0.1:8787](http://127.0.0.1:8787).

```sh
npm run build
npm start
```

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Check client and server TypeScript without emitting files |
| `npm run lint` | Run ESLint, including React Hooks rules |
| `npm test` | Run repository and API tests with Vitest |
| `npm run build` | Typecheck both projects and build the client into `dist/` |

## Local configuration

Optionally copy `.env.example` to `.env.local`. Existing process variables take precedence, followed by `.env.local` and `.env`.

| Variable | Effect |
| --- | --- |
| `CODEX_BIN` | Path to the Codex executable, defaulting to `codex` |
| `MOCK_IMAGE_GEN` | Set to `1` to select mock mode without changing saved settings |
| `OPENAI_API_KEY` | Optional server-side key that takes precedence over the saved key |

Keep the app local. It has no user authentication. Settings and metadata live in `data/db.json`. A key saved through the API is stored there in plaintext. Prefer an environment variable. Keep `data/` and local environment files private and out of version control.

## API

- `GET /api/status` returns the effective backend, a `mock` flag, and Codex login status. A missing CLI, failed check, or timeout reports `loggedIn: false`.
- `GET /api/settings` returns the saved backend, theme, optional Codex model, and a masked key hint when configured.
- `PUT /api/settings` merges a JSON object containing any of `backend`, `theme`, `codexModel`, and `openaiApiKey`. An empty string clears a saved model or key. The response has the same shape as GET.

## Project layout

- `src/client/` contains the React shell and light and dark theme variables.
- `src/shared/types.ts` defines generation, image, preset, reference, settings, and status types.
- `server/db.ts` writes a temporary file and renames it in the same directory. Use one server process per data directory.
- `server/backends/` defines the single-image contract and stubs. Future outputs belong in `data/images/<generationId>/<index>.png` and uploads in `data/references/<id>.<ext>`.

## Codex integration notes

Local inspection of Codex CLI 0.177.1 confirmed that `exec` supports image attachments, a working directory, ephemeral sessions, and JSONL events. The feature list showed image generation enabled. The installed Imagegen skill documents `$CODEX_HOME/generated_images/` as the default output location. The status route runs only `codex login status` and returns a boolean and a recognized method name.

No live generation was run. The binary contains strings such as `image_generation_end` and `saved_path`, but their presence in the JSONL stream is unverified. A future backend should check for a requested `output.png`, then other new images in the job directory, then image paths or encoded data in events. Each fallback still needs validation.

## License

[MIT](LICENSE) © 2026 Vasily Myazin
