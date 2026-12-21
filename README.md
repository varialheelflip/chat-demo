# chat-demo

English | [简体中文](README.zh-CN.md)

A chat demo powered by the DeepSeek API. Chat history is stored in Cloudflare D1 through a Worker, while the browser connects directly to the configured DeepSeek API service. Enter your API key in Settings before your first chat. The Worker API is protected by a single access key.

## Getting started

Install Node.js 22.12+ and pnpm, then run:

```sh
git clone https://github.com/deepseek-ai/chat-demo.git
cd chat-demo
pnpm install
pnpm build
pnpm db:init:local
```

Create `.dev.vars` in the project root (git-ignored) with a random access key:

```sh
ACCESS_KEY=your-random-access-key
```

Generate one with `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`.

Start the local Worker, then the frontend dev server in another terminal:

```sh
pnpm worker:dev
pnpm dev
```

Open `http://localhost:8090/#key=your-random-access-key`. The dev server proxies `/api` to the local Worker at http://localhost:8787. The key is read from the URL hash, saved in localStorage, and removed from the address bar; API requests send it as an `Authorization: Bearer` header.

## Deploying to Cloudflare

1. Log in and create a D1 database:

   ```sh
   pnpm exec wrangler login
   pnpm exec wrangler d1 create deepseek-chat-db
   ```

2. Put the returned `database_id` into [wrangler.toml](wrangler.toml).
3. Build the frontend, initialize the remote schema, and deploy the Worker with its static assets:

   ```sh
   pnpm build
   pnpm db:init:remote
   pnpm worker:deploy
   ```

4. Set the access key as a Worker Secret:

   ```sh
   pnpm exec wrangler secret put ACCESS_KEY
   ```

   Open the deployed URL with `#key=<ACCESS_KEY>` appended and bookmark it. To rotate the key, run `wrangler secret put ACCESS_KEY` again and update the bookmark; old bookmarks stop working immediately.

## Features

- Multiple conversations with automatic titles, renaming, and deletion; edit prompts, regenerate replies, and switch between message branches.
- Streaming replies, Flash / Pro model switching, multi-level deep thinking, smart search, link reading, and source citations; stop generation or continue eligible replies.
- Upload, paste, or drag and drop attachments; use voice input and read replies aloud. A live audio spectrum appears in the first row of the input area while recording on mobile.
- Markdown, syntax highlighting, KaTeX math, and Mermaid diagrams.
- Simplified Chinese and English, light and dark themes, mobile layouts, location settings, and chat history import and export.

## Data and storage

Your API key and settings are stored in the browser's localStorage. Conversations, messages, and attachment metadata are stored in Cloudflare D1 through the Worker, so different devices see the same chat history. Original attachment files stay in the current device's IndexedDB as a local cache; server-side attachment storage (R2) is not enabled in this version. Sending messages, uploading attachments, and using speech features sends the relevant content to the configured API service.

The Worker API requires the `ACCESS_KEY` secret. The frontend reads the key from the page URL hash (`#key=<ACCESS_KEY>`), keeps it in localStorage, removes it from the address bar, and sends it as an `Authorization: Bearer` header. The hash is not sent to the server. Static assets remain public; if the key is missing or invalid, API requests return 401, the locally stored key is cleared, and the app asks you to reopen the page with a valid key.

History import and export in Settings use ZIP archives. After confirmation and successful validation, importing replaces all conversations and local attachments, with a limit of 10 chats per import. Exports include conversations and locally available original images, but exclude API keys, settings, and original non-image attachments. See the [history import/export documentation (Chinese)](src/services/chat/history/README.md) for the archive format and preservation details.

Settings → Data → Delete all chats clears all conversations, local original attachments, and unsent drafts after confirmation. It stops ongoing replies and returns to a new chat. Your API key and settings are preserved; files already uploaded to the API service are not deleted.

## Development

| Command               | Description                               |
| --------------------- | ----------------------------------------- |
| `pnpm dev`            | Start the frontend dev server (port 8090) |
| `pnpm worker:dev`     | Start the local Worker (port 8787)        |
| `pnpm worker:deploy`  | Deploy the Worker and static assets       |
| `pnpm build`          | Build the frontend into `dist/`           |
| `pnpm db:init:local`  | Create tables in the local D1 database    |
| `pnpm db:init:remote` | Create tables in the remote D1 database   |
| `pnpm type`           | Run TypeScript type checks                |
| `pnpm lint`           | Lint with oxlint                          |
| `pnpm format`         | Format with oxfmt                         |

[rspack.config.ts](rspack.config.ts) uses `https://api.deepseek.com` by default. Use `createConfig({ apiOrigin, devServer })` to customize the API origin and development server proxy.

Chat uses `deepseek-flash` by default and lets you switch between Flash / Pro and thinking effort (none / low / high / max) in the input area, through Anthropic-compatible Messages / Files APIs. Speech features use ASR / TTS endpoints. Requests include extensions for thinking effort, search, link reading, titles, and `latest_reminder`, so the configured service must support the corresponding capabilities. Supported attachment formats are determined by server-side validation.

```text
src/
  app/                 Application layout, themes, and global styles
  components/          Chat, settings, Markdown, and other UI components
  i18n/                English and Chinese translations
  services/
    api/               API requests, SSE, and protocol types
    chat/              Conversations, message branches, storage, and history import/export
    markdown/          Markdown parsing, syntax highlighting, and diagrams
    speech/            Audio recording and read-aloud playback
  utils/               Shared utilities
server/
  index.ts             Worker entry: session API and static asset fallback
  schema.sql           D1 table definitions
```

## License

[MIT](LICENSE). The build copies the license to `dist/LICENSE`; include it when distributing the app. Third-party dependencies are subject to their own licenses.
