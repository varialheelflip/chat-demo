# chat-demo

English | [简体中文](README.zh-CN.md)

A chat demo powered by the DeepSeek API. Chat history is stored in Cloudflare D1 through a Worker, while the browser connects directly to the configured DeepSeek API service. Enter your API key in Settings before your first chat.

## Getting started

Install Node.js 22.12+ and pnpm, then run:

```sh
git clone https://github.com/deepseek-ai/chat-demo.git
cd chat-demo
pnpm install
pnpm build
pnpm db:init:local
pnpm worker:dev
```

In another terminal, start the frontend development server:

```sh
pnpm dev
```

Open http://localhost:8090. The dev server proxies `/api` to the local Worker at http://localhost:8787.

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

## Features

- Multiple conversations with automatic titles, renaming, and deletion; edit prompts, regenerate replies, and switch between message branches.
- Streaming replies, deep thinking, smart search, link reading, and source citations; stop generation or continue eligible replies.
- Upload, paste, or drag and drop attachments; use voice input and read replies aloud. A live audio spectrum appears in the first row of the input area while recording on mobile.
- Markdown, syntax highlighting, KaTeX math, and Mermaid diagrams.
- Simplified Chinese and English, light and dark themes, mobile layouts, location settings, and chat history import and export.

## Data and storage

Your API key and settings are stored in the browser's localStorage. Conversations, messages, and attachment metadata are stored in Cloudflare D1 through the Worker, so different devices see the same chat history. Original attachment files stay in the current device's IndexedDB as a local cache; server-side attachment storage (R2) is not enabled in this version. Sending messages, uploading attachments, and using speech features sends the relevant content to the configured API service.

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

Chat uses `deepseek-flash` by default through Anthropic-compatible Messages / Files APIs. Speech features use ASR / TTS endpoints. Requests include extensions for search, link reading, titles, and `latest_reminder`, so the configured service must support the corresponding capabilities. Supported attachment formats are determined by server-side validation.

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
