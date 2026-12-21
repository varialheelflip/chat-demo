# chat-demo

[English](README.md) | 简体中文

基于 DeepSeek API 的聊天示例。对话记录通过 Worker 存储在 Cloudflare D1 中，浏览器仍直接请求配置的 DeepSeek API 服务。首次使用时，请在设置中填写 API Key。Worker 接口通过单一访问密钥保护。

## 运行

准备 Node.js 22.12+ 和 pnpm：

```sh
git clone https://github.com/deepseek-ai/chat-demo.git
cd chat-demo
pnpm install
pnpm build
pnpm db:init:local
```

在项目根目录创建 `.dev.vars`（已被 git 忽略），写入随机访问密钥：

```sh
ACCESS_KEY=your-random-access-key
```

可用 `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"` 生成密钥。

启动本地 Worker，再另开终端启动前端开发服务器：

```sh
pnpm worker:dev
pnpm dev
```

打开 `http://localhost:8090/#key=your-random-access-key` 。开发服务器会将 `/api` 代理到本地 Worker（http://localhost:8787）。前端会从 URL hash 读取密钥并保存到 localStorage，随后从地址栏移除 hash；请求接口时通过 `Authorization: Bearer` 请求头发送。

## 部署到 Cloudflare

1. 登录 Cloudflare 并创建 D1 数据库：

   ```sh
   pnpm exec wrangler login
   pnpm exec wrangler d1 create deepseek-chat-db
   ```

2. 将返回的 `database_id` 填入 [wrangler.toml](wrangler.toml)。
3. 构建前端、初始化远程表结构并部署 Worker 与静态资源：

   ```sh
   pnpm build
   pnpm db:init:remote
   pnpm worker:deploy
   ```

4. 配置 Worker Secret 作为访问密钥：

   ```sh
   pnpm exec wrangler secret put ACCESS_KEY
   ```

   在部署后的地址后加上 `#key=<ACCESS_KEY>` 打开并保存为书签即可。需要更换密钥时再次执行 `wrangler secret put ACCESS_KEY` 并更新书签，旧书签会立即失效。

## 功能

- 多会话、自动标题、重命名与删除；编辑提问、重新生成和切换消息分支。
- 流式回答、Flash / Pro 模型切换、多档深度思考、智能搜索、链接阅读与来源引用；支持停止和符合条件的继续生成。
- 附件上传、粘贴与拖拽，语音输入和回复朗读；移动端录音时输入框首行显示实时频谱。
- Markdown、代码高亮、KaTeX 公式和 Mermaid 图表。
- 简体中文与英文、浅色与深色主题、移动端布局、位置设置、历史导入导出。

## 数据

API Key 和设置保存在浏览器 localStorage。会话、消息和附件元数据通过 Worker 保存在 Cloudflare D1 中，不同设备访问时可以看到相同的对话记录。附件原件仅作为本机缓存保存在当前设备的 IndexedDB 中，这一版尚未启用服务端附件存储（R2）。发送对话、上传附件和使用语音功能时，相应内容会提交给配置的 API 服务。

Worker 接口要求配置 `ACCESS_KEY` Secret。前端从页面地址 hash（`#key=<ACCESS_KEY>`）读取密钥并保存到 localStorage，随后从地址栏移除密钥，后续接口请求通过 `Authorization: Bearer` 请求头发送；hash 不会发送到服务器。静态资源仍然公开；密钥缺失或无效时接口返回 401，本地缓存的密钥会被清除，界面会提示使用有效密钥的地址重新打开。

设置中的历史导入导出使用 ZIP 格式。导入会在确认并校验成功后替换全部对话和本地附件，一次最多导入 10 个对话；导出包含会话与本地可用的图片原件，不包含 API Key、设置或非图片附件原件。格式与保留范围见[历史导入导出](src/services/chat/history/README.md)。

设置 → 数据管理 → 删除所有对话，会在确认后清空全部对话、本机附件原件和未发送的草稿，停止正在生成的回复并回到新对话。API Key 和其他设置保留，已上传到 API 服务的文件不受影响。

## 开发

| 命令                  | 用途                            |
| --------------------- | ------------------------------- |
| `pnpm dev`            | 启动前端开发服务器（8090 端口） |
| `pnpm worker:dev`     | 启动本地 Worker（8787 端口）    |
| `pnpm worker:deploy`  | 部署 Worker 与静态资源          |
| `pnpm build`          | 构建前端到 `dist/`              |
| `pnpm db:init:local`  | 在本地 D1 数据库创建表          |
| `pnpm db:init:remote` | 在远程 D1 数据库创建表          |
| `pnpm type`           | TypeScript 类型检查             |
| `pnpm lint`           | oxlint 检查                     |
| `pnpm format`         | oxfmt 格式化                    |

[rspack.config.ts](rspack.config.ts) 默认连接 `https://api.deepseek.com`。`createConfig({ apiOrigin, devServer })` 支持自定义 API 地址和开发服务器代理。

聊天默认使用 `deepseek-flash`，可在输入框切换 Flash / Pro 与深度思考强度（none / low / high / max），通过 Anthropic 兼容的 Messages / Files API 通信；语音使用 ASR / TTS 接口。请求使用思考强度、搜索、链接阅读、标题和 `latest_reminder` 等扩展，接入服务需支持相应能力。附件实际支持的格式以服务端校验为准。

```text
src/
  app/                 应用布局、主题与全局样式
  components/          聊天、设置、Markdown 等界面组件
  i18n/                中英文文案
  services/
    api/               API 请求、SSE 与协议类型
    chat/              会话、消息分支、存储与历史导入导出
    markdown/          Markdown 解析、代码高亮与图表
    speech/            录音与朗读
  utils/               通用工具
server/
  index.ts             Worker 入口：会话 API 与静态资源回退
  schema.sql           D1 表结构
```

## 许可证

[MIT](LICENSE)。构建会将许可证复制到 `dist/LICENSE`，分发时请一并保留；第三方依赖遵循各自的许可证。
