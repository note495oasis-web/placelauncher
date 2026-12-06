import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { isAbsolute, join, relative, resolve, sep } from 'path'
import { gameDir } from '../game/paths'

export const SERVER_CORES = ['vanilla', 'paper', 'purpur', 'fabric', 'forge', 'neoforge', 'quilt'] as const
export type ServerCore = (typeof SERVER_CORES)[number]

export interface ServerProperties {
  'server-ip': string
  'server-port': number
  'max-players': number
  'online-mode': boolean
  'white-list': boolean
  motd: string
  difficulty: string
  gamemode: string
  pvp: boolean
  'allow-flight': boolean
  'spawn-monsters': boolean
  'spawn-animals': boolean
  'enable-command-block': boolean
  'view-distance': number
  'simulation-distance': number
  [key: string]: string | number | boolean
}

export interface LocalServer {
  id: string
  displayName: string
  versionId: string
  core: ServerCore
  coreVersion?: string
  coreBuild?: string
  jarPath?: string
  launchArgsFile?: string
  javaMajor?: number
  memoryMb: number
  javaArgs?: string
  eulaAccepted: boolean
  createdAt: number
  lastPlayed?: number
  installedAt?: number
  properties: ServerProperties
}

export type ServerPatch = Partial<
  Pick<LocalServer, 'displayName' | 'memoryMb' | 'javaMajor' | 'javaArgs' | 'properties'>
>

export interface ServerProgress {
  phase: string
  done: number
  total: number
}

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/
const VERSION_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/
const DIFFICULTIES = new Set(['peaceful', 'easy', 'normal', 'hard'])
const GAME_MODES = new Set(['survival', 'creative', 'adventure', 'spectator'])

export function serversDir(): string {
  return join(gameDir(), 'servers')
}

export function serverDir(id: string): string {
  assertServerId(id)
  return join(serversDir(), id)
}

function assertServerId(id: string): void {
  if (!ID_RE.test(id)) throw new Error('Некорректный идентификатор сервера')
}

function metaPath(id: string): string {
  return join(serverDir(id), 'server.json')
}

function parseProperties(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith('!')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim()
  }
  return out
}

function propString(value: string | number | boolean): string {
  return String(value).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n')
}

function readRawProperties(id: string): Record<string, string> {
  const file = join(serverDir(id), 'server.properties')
  return existsSync(file) ? parseProperties(readFileSync(file, 'utf8')) : {}
}

function normalizeProperties(raw: Record<string, string>, defaults: Partial<ServerProperties> = {}): ServerProperties {
  const number = (key: string, fallback: number, min: number, max: number): number => {
    const value = Number(raw[key])
    return Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback
  }
  const bool = (key: string, fallback: boolean): boolean => raw[key] === undefined ? fallback : raw[key] === 'true'
  const result: ServerProperties = {
    'server-ip': raw['server-ip'] ?? defaults['server-ip'] ?? '',
    'server-port': number('server-port', defaults['server-port'] ?? 25565, 1, 65535),
    'max-players': number('max-players', defaults['max-players'] ?? 20, 1, 1000),
    'online-mode': bool('online-mode', defaults['online-mode'] ?? true),
    'white-list': bool('white-list', defaults['white-list'] ?? false),
    motd: raw.motd ?? defaults.motd ?? 'Сервер PlaceLauncher',
    difficulty: DIFFICULTIES.has(raw.difficulty) ? raw.difficulty : defaults.difficulty ?? 'normal',
    gamemode: GAME_MODES.has(raw.gamemode) ? raw.gamemode : defaults.gamemode ?? 'survival',
    pvp: bool('pvp', defaults.pvp ?? true),
    'allow-flight': bool('allow-flight', defaults['allow-flight'] ?? false),
    'spawn-monsters': bool('spawn-monsters', defaults['spawn-monsters'] ?? true),
    'spawn-animals': bool('spawn-animals', defaults['spawn-animals'] ?? true),
    'enable-command-block': bool('enable-command-block', defaults['enable-command-block'] ?? false),
    'view-distance': number('view-distance', defaults['view-distance'] ?? 10, 2, 32),
    'simulation-distance': number('simulation-distance', defaults['simulation-distance'] ?? 10, 2, 32)
  }
  for (const [key, value] of Object.entries(raw)) {
    if (!(key in result)) result[key] = value
  }
  return result
}

function writeProperties(id: string, properties: ServerProperties): void {
  const text = Object.entries(properties)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${propString(value)}`)
    .join('\n')
  writeFileSync(join(serverDir(id), 'server.properties'), `${text}\n`, 'utf8')
}

export function getServer(id: string): LocalServer | null {
  assertServerId(id)
  const file = metaPath(id)
  if (!existsSync(file)) return null
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as LocalServer
    if (parsed.id !== id || !SERVER_CORES.includes(parsed.core)) return null
    return { ...parsed, properties: normalizeProperties(readRawProperties(id), parsed.properties) }
  } catch {
    return null
  }
}

export function listServers(): LocalServer[] {
  const root = serversDir()
  if (!existsSync(root)) return []
  const out: LocalServer[] = []
  for (const entry of readdirSync(root)) {
    if (!ID_RE.test(entry)) continue
    const server = getServer(entry)
    if (server) out.push(server)
  }
  return out.sort((a, b) => (b.lastPlayed ?? b.createdAt) - (a.lastPlayed ?? a.createdAt))
}

function nextPort(): number {
  const used = new Set(listServers().map((s) => s.properties['server-port']))
  for (let port = 25565; port <= 25665; port++) {
    if (!used.has(port)) return port
  }
  throw new Error('Нет свободных портов в диапазоне 25565–25665')
}

export function createServer(opts: {
  displayName: string
  versionId: string
  core: ServerCore
  memoryMb?: number
  port?: number
}): LocalServer {
  if (!SERVER_CORES.includes(opts.core)) throw new Error('Неизвестный тип сервера')
  if (!VERSION_RE.test(opts.versionId)) throw new Error('Некорректная версия Minecraft')
  const displayName = opts.displayName.replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').trim().slice(0, 64)
  if (!displayName) throw new Error('Укажите название сервера')
  const port = Math.round(opts.port ?? nextPort())
  if (!Number.isFinite(port) || port < 1 || port > 65535) throw new Error('Порт должен быть от 1 до 65535')
  const memoryMb = Math.round(opts.memoryMb ?? 4096)
  if (!Number.isFinite(memoryMb) || memoryMb < 512 || memoryMb > 65536) {
    throw new Error('Память должна быть от 512 МБ до 64 ГБ')
  }

  const id = `s-${randomUUID().replace(/-/g, '').slice(0, 16)}`
  mkdirSync(serverDir(id), { recursive: true })
  const properties = normalizeProperties({}, {
    motd: displayName,
    'server-port': port
  })
  const server: LocalServer = {
    id,
    displayName,
    versionId: opts.versionId,
    core: opts.core,
    memoryMb,
    eulaAccepted: false,
    createdAt: Date.now(),
    properties
  }
  writeProperties(id, properties)
  writeFileSync(metaPath(id), JSON.stringify(server, null, 2), 'utf8')
  return server
}

export function updateServer(id: string, patch: ServerPatch): LocalServer {
  const server = getServer(id)
  if (!server) throw new Error('Сервер не найден')
  const displayName = patch.displayName === undefined
    ? server.displayName
    : patch.displayName.replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').trim().slice(0, 64)
  if (!displayName) throw new Error('Название сервера не может быть пустым')
  const memoryMb = Math.round(patch.memoryMb ?? server.memoryMb)
  if (!Number.isFinite(memoryMb) || memoryMb < 512 || memoryMb > 65536) {
    throw new Error('Память должна быть от 512 МБ до 64 ГБ')
  }
  const javaMajor = patch.javaMajor === undefined ? server.javaMajor : Math.round(patch.javaMajor)
  if (javaMajor !== undefined && (!Number.isInteger(javaMajor) || javaMajor < 8 || javaMajor > 30)) throw new Error('Некорректная версия Java')
  const propertyPatch = Object.fromEntries(
    Object.entries(patch.properties ?? {}).map(([key, value]) => {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(key)) throw new Error('Некорректный параметр сервера')
      return [key, String(value)]
    })
  )
  const properties = normalizeProperties(
    { ...readRawProperties(id), ...propertyPatch },
    server.properties
  )
  if (properties.motd.length > 512) throw new Error('MOTD слишком длинный')
  if (patch.javaArgs !== undefined && patch.javaArgs.length > 8192) throw new Error('Слишком много аргументов JVM')
  const next: LocalServer = {
    ...server,
    displayName,
    memoryMb,
    javaMajor,
    javaArgs: patch.javaArgs?.trim() || undefined,
    properties
  }
  writeProperties(id, properties)
  writeFileSync(metaPath(id), JSON.stringify(next, null, 2), 'utf8')
  return next
}

export function updateServerInstall(
  id: string,
  patch: Pick<LocalServer, 'coreVersion' | 'coreBuild' | 'jarPath' | 'launchArgsFile' | 'javaMajor' | 'installedAt'>
): LocalServer {
  const server = getServer(id)
  if (!server) throw new Error('Сервер не найден')
  const next = { ...server, ...patch }
  if (next.jarPath) serverFile(id, next.jarPath)
  if (next.launchArgsFile) serverFile(id, next.launchArgsFile)
  writeFileSync(metaPath(id), JSON.stringify(next, null, 2), 'utf8')
  return next
}

export function acceptServerEula(id: string): LocalServer {
  const server = getServer(id)
  if (!server) throw new Error('Сервер не найден')
  writeFileSync(join(serverDir(id), 'eula.txt'), 'eula=true\n', 'utf8')
  const next = { ...server, eulaAccepted: true }
  writeFileSync(metaPath(id), JSON.stringify(next, null, 2), 'utf8')
  return next
}

export function isServerCoreReady(id: string): boolean {
  const server = getServer(id)
  if (!server) return false
  try {
    if (server.launchArgsFile) serverFile(id, server.launchArgsFile)
    else if (server.jarPath) serverFile(id, server.jarPath)
    else return false
    return true
  } catch {
    return false
  }
}

export function serverFile(id: string, rel: string): string {
  assertServerId(id)
  if (!rel || isAbsolute(rel)) throw new Error('Некорректный путь файла сервера')
  const root = serverDir(id)
  const file = resolve(root, rel)
  const pathFromRoot = relative(root, file)
  if (!pathFromRoot || pathFromRoot.startsWith('..') || pathFromRoot.startsWith(sep)) {
    throw new Error('Файл находится вне папки сервера')
  }
  return file
}

export function deleteServer(id: string): void {
  assertServerId(id)
  rmSync(serverDir(id), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}

export function touchServerPlayed(id: string): void {
  const server = getServer(id)
  if (!server) return
  writeFileSync(metaPath(id), JSON.stringify({ ...server, lastPlayed: Date.now() }, null, 2), 'utf8')
}
