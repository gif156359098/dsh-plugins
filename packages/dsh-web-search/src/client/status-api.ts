import type { ProviderStatus } from '../types.js'

interface ApiEnvelope<T> {
  ok: boolean
  value?: T
  error?: { code?: string; message?: string }
}

async function readEnvelope<T>(response: Response): Promise<T | null> {
  if (!response.ok) return null
  const body = (await response.json()) as ApiEnvelope<T>
  return body.ok && body.value !== undefined ? body.value : null
}

export async function fetchProviderStatus(): Promise<ProviderStatus | null> {
  try {
    const response = await fetch('/web-search/status')
    return await readEnvelope<ProviderStatus>(response)
  } catch {
    return null
  }
}

export async function refreshProviderStatus(): Promise<ProviderStatus | null> {
  try {
    const response = await fetch('/web-search/refresh', { method: 'POST' })
    return await readEnvelope<ProviderStatus>(response)
  } catch {
    return null
  }
}
