import { net } from 'electron'
import { writeFileSync } from 'fs'
import { apiJson, apiRequest, download } from '../net/http'
import { getSettings } from '../store'

async function chromiumRequest(url: string, method = 'GET'): Promise<{ status: number; body: Buffer }> {
  const response = await net.fetch(url, { method })
  return { status: response.status, body: Buffer.from(await response.arrayBuffer()) }
}

export async function serverRequest(url: string, method = 'GET'): Promise<{ status: number; body: Buffer }> {
  if (getSettings().proxy.mode !== 'off') return apiRequest(url, { method })
  return chromiumRequest(url, method)
}

export async function serverApiJson<T>(url: string): Promise<T> {
  if (getSettings().proxy.mode !== 'off') return apiJson<T>(url)
  const response = await chromiumRequest(url)
  if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status} for ${url}`)
  return JSON.parse(response.body.toString('utf8')) as T
}

export async function serverDownload(
  url: string,
  dest: string,
  onProgress?: (received: number, total: number) => void
): Promise<void> {
  if (getSettings().proxy.mode !== 'off') {
    await download(url, dest, onProgress)
    return
  }
  const response = await net.fetch(url)
  if (response.status !== 200) throw new Error(`HTTP ${response.status} while downloading ${url}`)
  const total = Number(response.headers.get('content-length') ?? 0)
  const chunks: Buffer[] = []
  let received = 0
  if (response.body) {
    const reader = response.body.getReader()
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const chunk = Buffer.from(value)
      chunks.push(chunk)
      received += chunk.length
      onProgress?.(received, total)
    }
  }
  writeFileSync(dest, Buffer.concat(chunks))
}
