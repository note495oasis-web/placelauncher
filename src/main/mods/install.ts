import { basename, join } from 'path'
import { mkdirSync, readdirSync, existsSync, rmSync, statSync } from 'fs'
import { download } from '../net/http'

export type ContentDir = 'mods' | 'plugins' | 'resourcepacks' | 'shaderpacks'

function safeFilename(filename: string): string {
  const safe = basename(filename.replace(/\\/g, '/')).replace(/[<>:"|?*\u0000-\u001f]/g, '_').trim()
  if (!safe || safe === '.' || safe === '..') throw new Error('Некорректное имя файла')
  return safe
}

export async function installFile(
  instanceDir: string,
  file: { url: string; filename: string },
  subdir: ContentDir = 'mods',
  onProgress?: (received: number, total: number) => void
): Promise<string> {
  if (!file.url) throw new Error('У файла нет ссылки для скачивания (возможно, автор запретил распространение).')
  const dir = join(instanceDir, subdir)
  mkdirSync(dir, { recursive: true })
  const dest = join(dir, safeFilename(file.filename))
  await download(file.url, dest, onProgress)
  return dest
}

export function listContentFiles(instanceDir: string, subdir: ContentDir): string[] {
  const dir = join(instanceDir, subdir)
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((f) => !f.startsWith('.') && statSync(join(dir, f)).isFile())
}

export function removeContentFile(instanceDir: string, subdir: ContentDir, filename: string): void {
  rmSync(join(instanceDir, subdir, safeFilename(filename)), { force: true })
}