import { create } from 'zustand'

const STORAGE_KEY = 'chat-demo:access-key'
const HASH_PARAM = 'key'

const readStoredKey = () => {
  try {
    const value = localStorage.getItem(STORAGE_KEY)?.trim()
    return value ? value : null
  } catch {
    return null
  }
}

const writeStoredKey = (value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(STORAGE_KEY)
    } else {
      localStorage.setItem(STORAGE_KEY, value)
    }
  } catch {
    // 存储不可用时只在内存中生效
  }
}

let accessKey = readStoredKey()

/** 访问密钥失效（401）时置为 true，界面据此显示提示。 */
export const useAuthStatus = create<{ unauthorized: boolean }>(() => ({ unauthorized: false }))

export const getAccessKey = () => accessKey

/** 读取书签地址 hash 里的访问密钥（#key=...），新密钥优先于本地缓存。 */
export const initAccessKey = () => {
  const fromHash = new URLSearchParams(location.hash.slice(1)).get(HASH_PARAM)?.trim()
  if (!fromHash || fromHash === accessKey) {
    return
  }
  accessKey = fromHash
  writeStoredKey(fromHash)
  useAuthStatus.setState({ unauthorized: false })
}

export const markUnauthorized = () => {
  accessKey = null
  writeStoredKey(null)
  useAuthStatus.setState({ unauthorized: true })
}

export const withAuthHeaders = (headers?: HeadersInit): Headers => {
  const result = new Headers(headers)
  if (accessKey) {
    result.set('Authorization', `Bearer ${accessKey}`)
  }
  return result
}
