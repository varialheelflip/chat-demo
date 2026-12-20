type D1Result<T> = {
  results: T[]
  success: boolean
  meta?: { changes?: number }
}

type D1PreparedStatement = {
  bind(...values: unknown[]): D1PreparedStatement
  first<T = Record<string, unknown>>(): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>
  run(): Promise<{ success: boolean; meta?: { changes?: number } }>
}

type D1Database = {
  prepare(query: string): D1PreparedStatement
  batch(statements: D1PreparedStatement[]): Promise<unknown>
}

type Fetcher = {
  fetch(request: Request): Promise<Response>
}

type Env = {
  DB: D1Database
  ASSETS: Fetcher
  ACCESS_KEY?: string
}

type FileAttachment = {
  id: string
  serverId?: string | null
  imageSizeChecked?: boolean
  objectKey?: string | null
  name: string
  size: number
  isImage: boolean
  mimeType: string
}

type UserMessage = {
  id: string
  role: 'user'
  content: string
  files: FileAttachment[]
  createdAt: number
  parentId?: string | null
  selectedChildId?: string
}

type AssistantMessage = {
  id: string
  role: 'assistant'
  createdAt: number
  parentId?: string | null
  selectedChildId?: string
  [key: string]: unknown
}

type Message = UserMessage | AssistantMessage

type Session = {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messages: Message[]
  rootMessageId?: string | null
}

type SessionSummary = Pick<Session, 'id' | 'title' | 'createdAt' | 'updatedAt'>

type SessionRow = {
  id: string
  title: string
  created_at: number
  updated_at: number
  root_message_id: string | null
}

type MessageRow = {
  id: string
  role: 'user' | 'assistant'
  parent_id: string | null
  selected_child_id: string | null
  created_at: number
  payload: string
}

type AttachmentRow = {
  message_id: string
  position: number
  id: string
  object_key: string | null
  server_id: string | null
  image_size_checked: number | null
  name: string
  size: number
  is_image: number
  mime_type: string
}

const MAX_IMPORT_SESSIONS = 10

class BadRequest extends Error {}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json;charset=UTF-8',
      'Cache-Control': 'no-store',
    },
  })

const encoder = new TextEncoder()

const timingSafeEqual = (left: string, right: string): boolean => {
  const a = encoder.encode(left)
  const b = encoder.encode(right)
  let diff = a.length ^ b.length
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0)
  }
  return diff === 0
}

const readBearerToken = (request: Request): string | null => {
  const header = request.headers.get('Authorization')
  const match = header ? /^Bearer\s+(\S+)$/i.exec(header) : null
  return match?.[1] ?? null
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const normalizeSession = (session: Session): Session => {
  if (session.rootMessageId !== undefined) {
    return session
  }
  return {
    ...session,
    rootMessageId: session.messages[0]?.id ?? null,
    messages: session.messages.map((message, index, messages) => ({
      ...message,
      parentId: messages[index - 1]?.id ?? null,
      selectedChildId: messages[index + 1]?.id,
    })),
  }
}

const readSession = (value: unknown): Session => {
  if (!isRecord(value)) {
    throw new BadRequest('Invalid session')
  }
  const { id, title, createdAt, updatedAt, messages } = value
  if (typeof id !== 'string' || !id) {
    throw new BadRequest('Invalid session id')
  }
  if (typeof title !== 'string') {
    throw new BadRequest('Invalid session title')
  }
  if (typeof createdAt !== 'number' || typeof updatedAt !== 'number') {
    throw new BadRequest('Invalid session time')
  }
  if (!Array.isArray(messages)) {
    throw new BadRequest('Invalid messages')
  }
  for (const message of messages) {
    if (
      !isRecord(message) ||
      typeof message.id !== 'string' ||
      (message.role !== 'user' && message.role !== 'assistant') ||
      typeof message.createdAt !== 'number'
    ) {
      throw new BadRequest('Invalid message')
    }
    if (message.role === 'user') {
      const files = message.files
      if (typeof message.content !== 'string' || !Array.isArray(files)) {
        throw new BadRequest('Invalid user message')
      }
      for (const file of files) {
        if (
          !isRecord(file) ||
          typeof file.id !== 'string' ||
          typeof file.name !== 'string' ||
          typeof file.size !== 'number' ||
          typeof file.isImage !== 'boolean' ||
          typeof file.mimeType !== 'string'
        ) {
          throw new BadRequest('Invalid attachment')
        }
      }
    }
  }
  return normalizeSession(value as unknown as Session)
}

const readBody = async (request: Request): Promise<unknown> => {
  try {
    return await request.json()
  } catch {
    throw new BadRequest('Invalid JSON body')
  }
}

const toSummary = (session: Session): SessionSummary => ({
  id: session.id,
  title: session.title,
  createdAt: session.createdAt,
  updatedAt: session.updatedAt,
})

const insertSessionStatements = (db: D1Database, session: Session): D1PreparedStatement[] => {
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO sessions (id, title, created_at, updated_at, root_message_id)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           created_at = excluded.created_at,
           updated_at = excluded.updated_at,
           root_message_id = excluded.root_message_id`
      )
      .bind(
        session.id,
        session.title,
        session.createdAt,
        session.updatedAt,
        session.rootMessageId ?? null
      ),
  ]
  const attachments = new Map<string, FileAttachment>()
  const joins: { messageId: string; position: number; attachmentId: string }[] = []

  session.messages.forEach((message, seq) => {
    let payload: string
    if (message.role === 'user') {
      payload = JSON.stringify({ content: message.content })
      message.files.forEach((file, position) => {
        attachments.set(file.id, file)
        joins.push({ messageId: message.id, position, attachmentId: file.id })
      })
    } else {
      const rest: Record<string, unknown> = { ...message }
      delete rest.id
      delete rest.role
      delete rest.createdAt
      delete rest.parentId
      delete rest.selectedChildId
      payload = JSON.stringify(rest)
    }
    statements.push(
      db
        .prepare(
          `INSERT INTO messages
             (session_id, id, seq, role, parent_id, selected_child_id, created_at, payload)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          session.id,
          message.id,
          seq,
          message.role,
          message.parentId ?? null,
          message.selectedChildId ?? null,
          message.createdAt,
          payload
        )
    )
  })

  for (const file of attachments.values()) {
    statements.push(
      db
        .prepare(
          `INSERT INTO attachments
             (id, object_key, server_id, image_size_checked, name, size, is_image, mime_type)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             object_key = COALESCE(attachments.object_key, excluded.object_key),
             server_id = excluded.server_id,
             image_size_checked = excluded.image_size_checked,
             name = excluded.name,
             size = excluded.size,
             is_image = excluded.is_image,
             mime_type = excluded.mime_type`
        )
        .bind(
          file.id,
          file.objectKey ?? null,
          file.serverId ?? null,
          file.imageSizeChecked === undefined ? null : file.imageSizeChecked ? 1 : 0,
          file.name,
          file.size,
          file.isImage ? 1 : 0,
          file.mimeType
        )
    )
  }

  for (const join of joins) {
    statements.push(
      db
        .prepare(
          `INSERT INTO message_attachments (session_id, message_id, position, attachment_id)
           VALUES (?, ?, ?, ?)`
        )
        .bind(session.id, join.messageId, join.position, join.attachmentId)
    )
  }

  return statements
}

const saveSession = async (db: D1Database, session: Session): Promise<void> => {
  await db.batch([
    db.prepare('DELETE FROM message_attachments WHERE session_id = ?').bind(session.id),
    db.prepare('DELETE FROM messages WHERE session_id = ?').bind(session.id),
    ...insertSessionStatements(db, session),
    db.prepare(
      `DELETE FROM attachments
       WHERE NOT EXISTS (
         SELECT 1 FROM message_attachments WHERE message_attachments.attachment_id = attachments.id
       )`
    ),
  ])
}

const loadSession = async (db: D1Database, id: string): Promise<Session | undefined> => {
  const row = await db
    .prepare('SELECT id, title, created_at, updated_at, root_message_id FROM sessions WHERE id = ?')
    .bind(id)
    .first<SessionRow>()
  if (!row) {
    return undefined
  }
  const { results: messageRows } = await db
    .prepare(
      `SELECT id, role, parent_id, selected_child_id, created_at, payload
       FROM messages WHERE session_id = ? ORDER BY seq ASC`
    )
    .bind(id)
    .all<MessageRow>()
  const { results: attachmentRows } = await db
    .prepare(
      `SELECT ma.message_id, ma.position, a.id, a.object_key, a.server_id,
              a.image_size_checked, a.name, a.size, a.is_image, a.mime_type
       FROM message_attachments ma
       JOIN attachments a ON a.id = ma.attachment_id
       WHERE ma.session_id = ?
       ORDER BY ma.message_id, ma.position`
    )
    .bind(id)
    .all<AttachmentRow>()

  const filesByMessage = new Map<string, FileAttachment[]>()
  for (const file of attachmentRows) {
    const list = filesByMessage.get(file.message_id) ?? []
    list.push({
      id: file.id,
      serverId: file.server_id,
      ...(file.image_size_checked === null
        ? {}
        : { imageSizeChecked: file.image_size_checked !== 0 }),
      ...(file.object_key === null ? {} : { objectKey: file.object_key }),
      name: file.name,
      size: file.size,
      isImage: file.is_image !== 0,
      mimeType: file.mime_type,
    })
    filesByMessage.set(file.message_id, list)
  }

  const messages: Message[] = messageRows.map((message) => {
    const payload = JSON.parse(message.payload) as Record<string, unknown>
    const common = {
      id: message.id,
      createdAt: message.created_at,
      parentId: message.parent_id,
      ...(message.selected_child_id === null ? {} : { selectedChildId: message.selected_child_id }),
    }
    if (message.role === 'user') {
      return {
        ...common,
        role: 'user',
        content: typeof payload.content === 'string' ? payload.content : '',
        files: filesByMessage.get(message.id) ?? [],
      }
    }
    return { ...payload, ...common, role: 'assistant' } as AssistantMessage
  })

  return {
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    rootMessageId: row.root_message_id,
    messages,
  }
}

const listSessions = async (db: D1Database): Promise<SessionSummary[]> => {
  const { results } = await db
    .prepare('SELECT id, title, created_at, updated_at FROM sessions ORDER BY updated_at DESC')
    .all<SessionRow>()
  return results.map((row) => ({
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }))
}

const deleteSession = async (db: D1Database, id: string): Promise<string[]> => {
  await db.batch([
    db.prepare('DELETE FROM message_attachments WHERE session_id = ?').bind(id),
    db.prepare('DELETE FROM messages WHERE session_id = ?').bind(id),
    db.prepare('DELETE FROM sessions WHERE id = ?').bind(id),
  ])
  const orphanCondition = `NOT EXISTS (
    SELECT 1 FROM message_attachments WHERE message_attachments.attachment_id = attachments.id
  )`
  const { results } = await db
    .prepare(`SELECT id FROM attachments WHERE ${orphanCondition}`)
    .all<{ id: string }>()
  if (results.length > 0) {
    await db.prepare(`DELETE FROM attachments WHERE ${orphanCondition}`).run()
  }
  return results.map((row) => row.id)
}

const replaceSessions = async (db: D1Database, sessions: Session[]): Promise<SessionSummary[]> => {
  const statements: D1PreparedStatement[] = [
    db.prepare('DELETE FROM message_attachments'),
    db.prepare('DELETE FROM messages'),
    db.prepare('DELETE FROM attachments'),
    db.prepare('DELETE FROM sessions'),
  ]
  for (const session of sessions) {
    statements.push(...insertSessionStatements(db, session))
  }
  await db.batch(statements)
  return sessions.map(toSummary)
}

const handleApi = async (request: Request, env: Env): Promise<Response> => {
  const url = new URL(request.url)
  const db = env.DB

  if (!url.pathname.startsWith('/api/') && url.pathname !== '/api') {
    return env.ASSETS.fetch(request)
  }

  if (!env.ACCESS_KEY) {
    // eslint-disable-next-line no-console
    console.error('ACCESS_KEY is not configured')
    return json({ error: 'Access key is not configured' }, 500)
  }
  const token = readBearerToken(request)
  if (!token || !timingSafeEqual(token, env.ACCESS_KEY)) {
    return json({ error: 'Unauthorized' }, 401)
  }

  if (url.pathname === '/api/sessions' && request.method === 'GET') {
    return json(await listSessions(db))
  }

  if (url.pathname === '/api/sessions/replace' && request.method === 'POST') {
    const body = await readBody(request)
    if (!isRecord(body) || !Array.isArray(body.sessions)) {
      throw new BadRequest('Invalid sessions')
    }
    if (body.sessions.length > MAX_IMPORT_SESSIONS) {
      throw new BadRequest(`Cannot import more than ${MAX_IMPORT_SESSIONS} sessions`)
    }
    const sessions = body.sessions.map(readSession)
    if (new Set(sessions.map((session) => session.id)).size !== sessions.length) {
      throw new BadRequest('Duplicate session ids')
    }
    return json(await replaceSessions(db, sessions))
  }

  const match = /^\/api\/sessions\/([^/]+)$/.exec(url.pathname)
  if (match) {
    const id = decodeURIComponent(match[1])
    if (request.method === 'GET') {
      const session = await loadSession(db, id)
      return session ? json(session) : json({ error: 'Session not found' }, 404)
    }
    if (request.method === 'PUT') {
      const session = readSession(await readBody(request))
      if (session.id !== id) {
        throw new BadRequest('Session id mismatch')
      }
      await saveSession(db, session)
      return json({ ok: true })
    }
    if (request.method === 'PATCH') {
      const body = await readBody(request)
      if (!isRecord(body) || typeof body.title !== 'string') {
        throw new BadRequest('Invalid title')
      }
      await db.prepare('UPDATE sessions SET title = ? WHERE id = ?').bind(body.title, id).run()
      return json({ ok: true })
    }
    if (request.method === 'DELETE') {
      return json({ orphanedAttachmentIds: await deleteSession(db, id) })
    }
  }

  return json({ error: 'Not found' }, 404)
}

// eslint-disable-next-line import/no-default-export
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handleApi(request, env)
    } catch (error) {
      if (error instanceof BadRequest) {
        return json({ error: error.message }, 400)
      }
      // eslint-disable-next-line no-console
      console.error(error)
      return json({ error: 'Internal server error' }, 500)
    }
  },
}
