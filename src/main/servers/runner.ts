import { spawn, type ChildProcess } from 'child_process'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { ensureJava } from '../game/java'
import { gameDir } from '../game/paths'
import {
  getServer,
  isServerCoreReady,
  serverFile,
  touchServerPlayed,
  type LocalServer,
  type ServerProgress
} from './manager'

export type ServerState = 'starting' | 'running' | 'stopping' | 'stopped' | 'error'

export interface ServerStatus {
  serverId: string
  state: ServerState
  code?: number | null
  message?: string
}

const processes = new Map<string, ChildProcess>()
const starting = new Set<string>()
const manualStops = new Set<string>()
const logs = new Map<string, string[]>()
let shuttingDown = false
const LOG_LIMIT = 1200

function pushLog(id: string, line: string): void {
  const current = logs.get(id) ?? []
  current.push(line)
  if (current.length > LOG_LIMIT) current.splice(0, current.length - LOG_LIMIT)
  logs.set(id, current)
}

export function getServerLogs(id: string): string[] {
  return [...(logs.get(id) ?? [])]
}

export function runningServerIds(): string[] {
  return [...new Set([...processes.keys(), ...starting])]
}

export function isServerRunning(id: string): boolean {
  return processes.has(id) || starting.has(id)
}

export function sendServerCommand(id: string, command: string): boolean {
  const child = processes.get(id)
  const clean = command.replace(/[\r\n]/g, '').trim()
  if (!child?.stdin || !clean) return false
  if (clean.length > 256) throw new Error('Команда слишком длинная')
  child.stdin.write(`${clean}\n`)
  return true
}

async function prepareLaunch(server: LocalServer, onProgress: (info: ServerProgress) => void): Promise<{ javaPath: string; args: string[] }> {
  if (!server.eulaAccepted) throw new Error('Сначала примите Minecraft EULA в настройках сервера')
  const eulaFile = join(gameDir(), 'servers', server.id, 'eula.txt')
  if (!existsSync(eulaFile) || !/^eula=true\s*$/m.test(readFileSync(eulaFile, 'utf8'))) {
    throw new Error('Файл eula.txt не подтверждает принятие лицензии')
  }
  if (!isServerCoreReady(server.id)) throw new Error('Ядро сервера не установлено. Установите его в настройках.')
  onProgress({ phase: 'Проверка Java', done: 0, total: 1 })
  const java = await ensureJava(server.javaMajor ?? 17, gameDir(), (received, total) =>
    onProgress({ phase: 'Загрузка Java', done: received, total: total || 1 })
  )
  onProgress({ phase: 'Запуск сервера', done: 1, total: 1 })
  const xmx = Math.max(1, Math.round(server.memoryMb))
  const xms = Math.max(256, Math.floor(xmx / 2))
  const extra = (server.javaArgs ?? '').split(/\s+/).filter(Boolean)
  const launch = server.launchArgsFile
    ? [`@${serverFile(server.id, server.launchArgsFile)}`, 'nogui']
    : ['-jar', serverFile(server.id, server.jarPath ?? ''), 'nogui']
  return { javaPath: java.path, args: [`-Xms${xms}M`, `-Xmx${xmx}M`, ...extra, ...launch] }
}

export async function startServer(
  id: string,
  onProgress: (info: ServerProgress) => void = () => {},
  onLog: (line: string) => void = () => {},
  onStatus: (status: ServerStatus) => void = () => {}
): Promise<number> {
  if (shuttingDown) throw new Error('PlaceLauncher завершает работу')
  if (processes.has(id) || starting.has(id)) throw new Error('Этот сервер уже запущен')
  const server = getServer(id)
  if (!server) throw new Error('Сервер не найден')
  starting.add(id)
  manualStops.delete(id)
  logs.set(id, [])
  onStatus({ serverId: id, state: 'starting' })
  let prepared: { javaPath: string; args: string[] }
  try {
    prepared = await prepareLaunch(server, onProgress)
    if (shuttingDown) throw new Error('PlaceLauncher завершает работу')
  } catch (err) {
    starting.delete(id)
    const message = err instanceof Error ? err.message : String(err)
    onStatus({ serverId: id, state: 'error', message })
    throw err
  }

  const child = spawn(prepared.javaPath, prepared.args, {
    cwd: join(gameDir(), 'servers', id),
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  })
  processes.set(id, child)
  starting.delete(id)
  touchServerPlayed(id)
  onStatus({ serverId: id, state: 'running' })

  let pending = ''
  const feed = (chunk: Buffer): void => {
    pending += chunk.toString('utf8')
    const lines = pending.split(/\r?\n/)
    pending = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim()) continue
      pushLog(id, line)
      onLog(line)
    }
    if (pending.length > 16384) {
      pushLog(id, pending)
      onLog(pending)
      pending = ''
    }
  }
  child.stdout.on('data', feed)
  child.stderr.on('data', feed)
  child.stdin.on('error', () => {})

  return new Promise((resolve, reject) => {
    let settled = false
    child.once('error', (err) => {
      if (settled) return
      settled = true
      processes.delete(id)
      manualStops.delete(id)
      const message = err.message
      pushLog(id, message)
      onLog(message)
      onStatus({ serverId: id, state: 'error', message })
      reject(err)
    })
    child.once('exit', (code) => {
      if (pending.trim()) {
        pushLog(id, pending)
        onLog(pending)
        pending = ''
      }
      if (settled) return
      settled = true
      processes.delete(id)
      const manual = manualStops.delete(id)
      onStatus({ serverId: id, state: 'stopped', code: manual ? 0 : code })
      resolve(manual ? 0 : (code ?? 0))
    })
  })
}

export async function stopServer(id: string, onStatus: (status: ServerStatus) => void = () => {}): Promise<boolean> {
  const child = processes.get(id)
  if (!child) return false
  manualStops.add(id)
  onStatus({ serverId: id, state: 'stopping' })
  child.stdin?.write('stop\n')
  await new Promise<void>((resolve) => {
    let done = false
    const finish = (): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      child.removeListener('exit', finish)
      resolve()
    }
    const timer = setTimeout(() => {
      child.kill()
      finish()
    }, 15000)
    if (child.exitCode !== null || child.signalCode !== null) finish()
    else child.once('exit', finish)
  })
  return true
}

export async function stopAllServers(): Promise<void> {
  shuttingDown = true
  await Promise.all([...processes.keys()].map((id) => stopServer(id)))
}
