import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { markUnauthorized, withAuthHeaders } from './auth.js'
import { toSessionSummary, type Session, type SessionSummary } from './types.js'

/** IndexedDB 仅缓存附件原件；会话与消息保存在服务端 D1。 */
const DB_VERSION = 12

/** 文件原件按附件的本地 id 存储，所有引用同一 id 的消息共用一份；用于缩略图、打开查看，以及没有 serverId 时补传。 */
export type StoredFile = {
  id: string
  blob: Blob
}

interface ChatDB extends DBSchema {
  /** 当前设备上的文件原件缓存，不与服务端同步 */
  files: { key: string; value: StoredFile }
}

let dbPromise: Promise<IDBPDatabase<ChatDB>> | null = null

const abortTransaction = (tx: { abort(): void }) => {
  try {
    tx.abort()
  } catch {
    // 事务已因请求失败中止。
  }
}

// 每个操作拿到连接后立即创建事务；IndexedDB 按创建顺序执行范围重叠的事务，读取总能看到之前发起的写入。
const getDB = () =>
  (dbPromise ??= openDB<ChatDB>('chat-demo', DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('files')) {
        db.createObjectStore('files', { keyPath: 'id' })
      }
      // 旧版本把会话与导入暂存也放在这里；迁移到服务端后移除这些存储，仅保留本机原件缓存。
      const legacy = db as unknown as IDBDatabase
      for (const name of ['sessions', 'sessionSummaries', 'sessionsStaging', 'filesStaging']) {
        if (legacy.objectStoreNames.contains(name)) {
          legacy.deleteObjectStore(name)
        }
      }
    },
  }).catch((error: unknown) => {
    // 打开失败后允许界面重试，避免一直复用已拒绝的 Promise。
    dbPromise = null
    throw error
  }))

const sessionPath = (id: string) => `/api/sessions/${encodeURIComponent(id)}`

class AuthError extends Error {
  constructor() {
    super('Unauthorized')
    this.name = 'AuthError'
  }
}

const errorFrom = async (response: Response) => {
  if (response.status === 401) {
    markUnauthorized()
    return new AuthError()
  }
  const text = await response.text().catch(() => '')
  return new Error(text || `Request failed: ${response.status}`)
}

const apiFetch = (path: string, init?: RequestInit) =>
  fetch(path, { ...init, headers: withAuthHeaders(init?.headers) })

const apiRequest = async <T = unknown>(path: string, init?: RequestInit): Promise<T> => {
  const response = await apiFetch(path, init)
  if (!response.ok) {
    throw await errorFrom(response)
  }
  if (response.status === 204) {
    return undefined as T
  }
  return (await response.json()) as T
}

const jsonRequest = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

// 会话写操作按调用顺序串行发送，避免较早的整会话保存在网络层后到达而覆盖较新的状态。
let writeQueue: Promise<unknown> = Promise.resolve()
const enqueueWrite = <T>(task: () => Promise<T>): Promise<T> => {
  const next = writeQueue.then(task)
  writeQueue = next.catch(() => {})
  return next
}

export const loadSessionSummaries = async (): Promise<SessionSummary[]> =>
  (await apiRequest<SessionSummary[]>('/api/sessions')).map(toSessionSummary)

export const loadSession = async (id: string): Promise<Session | undefined> => {
  const response = await apiFetch(sessionPath(id))
  if (response.status === 404) {
    return undefined
  }
  if (!response.ok) {
    throw await errorFrom(response)
  }
  return (await response.json()) as Session
}

const putFiles = async (files: StoredFile[]) => {
  if (!files.length) {
    return
  }
  const tx = (await getDB()).transaction('files', 'readwrite')
  await Promise.all([...files.map((file) => tx.store.put(file)), tx.done])
}

export const saveSession = (session: Session, files: StoredFile[] = []): Promise<void> =>
  enqueueWrite(async () => {
    await putFiles(files)
    await apiRequest(sessionPath(session.id), jsonRequest('PUT', session))
  })

/** 未打开的会话也可重命名，只更新服务端标题。 */
export const renameSession = (id: string, title: string): Promise<void> =>
  enqueueWrite(async () => {
    await apiRequest(sessionPath(id), jsonRequest('PATCH', { title }))
  })

/** 删除会话，清理服务端已无引用的附件元数据，并删除本机对应原件；远端 DeepSeek 文件不删。 */
export const deleteSession = (sessionId: string): Promise<void> =>
  enqueueWrite(async () => {
    const { orphanedAttachmentIds } = await apiRequest<{ orphanedAttachmentIds: string[] }>(
      sessionPath(sessionId),
      { method: 'DELETE' }
    )
    if (!orphanedAttachmentIds.length) {
      return
    }
    const tx = (await getDB()).transaction('files', 'readwrite')
    await Promise.all([...orphanedAttachmentIds.map((id) => tx.store.delete(id)), tx.done])
  })

export const saveFiles = (files: StoredFile[]): Promise<void> => putFiles(files)

export const loadFile = async (id: string): Promise<Blob | undefined> =>
  (await (await getDB()).get('files', id))?.blob

const replaceLocalFiles = async (files: StoredFile[]): Promise<void> => {
  const tx = (await getDB()).transaction('files', 'readwrite')
  await Promise.all([
    (async () => {
      try {
        await tx.store.clear()
        for (const file of files) {
          await tx.store.put(file)
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

/** 用新的会话列表整体替换服务端数据（空数组即清空），并同步替换本机附件原件缓存。 */
export const replaceSessions = (
  sessions: Session[],
  files: StoredFile[]
): Promise<SessionSummary[]> =>
  enqueueWrite(async () => {
    const summaries = await apiRequest<SessionSummary[]>(
      '/api/sessions/replace',
      jsonRequest('POST', { sessions })
    )
    await replaceLocalFiles(files)
    return summaries.map(toSessionSummary)
  })

/** 本地存储失败不打断对话，只在控制台留痕 */
export const reportStorageError = (action: string) => (error: unknown) => {
  // eslint-disable-next-line no-console
  console.error(`[storage] ${action} failed`, error)
}
