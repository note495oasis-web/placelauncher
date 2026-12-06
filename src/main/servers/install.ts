import { spawn } from 'child_process'
import { createHash, randomUUID } from 'crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'fs'
import { join, relative } from 'path'
import { serverApiJson, serverDownload, serverRequest } from './net'
import { ensureJava, type JavaInfo } from '../game/java'
import { fetchManifest, fetchVersionJson, type Artifact, type VersionEntry, type VersionJson } from '../game/versions'
import { gameDir } from '../game/paths'
import {
  getServer,
  serverDir,
  updateServerInstall,
  type LocalServer,
  type ServerCore,
  type ServerProgress
} from './manager'

interface PaperDownload {
  name: string
  size: number
  url: string
  checksums?: { sha256?: string }
}

interface PaperBuild {
  id: number
  channel: string
  downloads: Record<string, PaperDownload>
}

interface LoaderVersion {
  version: string
  stable?: boolean
}

interface LoaderEntry {
  loader: LoaderVersion
}

interface PurpurVersion {
  builds: { latest: string; all: string[] }
}

const INSTALL_TIMEOUT = 10 * 60 * 1000

function compareVersions(a: string, b: string): number {
  const left = a.split(/[.-]/)
  const right = b.split(/[.-]/)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const x = left[i] ?? '0'
    const y = right[i] ?? '0'
    const nx = Number(x)
    const ny = Number(y)
    if (Number.isFinite(nx) && Number.isFinite(ny)) {
      if (nx !== ny) return nx - ny
    } else if (x !== y) {
      return x.localeCompare(y)
    }
  }
  return 0
}

function newest(values: string[]): string {
  return [...values].sort(compareVersions).at(-1) ?? ''
}

function isPrerelease(version: string): boolean {
  return /(?:alpha|beta|pre|rc|snapshot)/i.test(version)
}

function neoForgeArtifact(versionId: string): { artifact: 'forge' | 'neoforge'; prefix: string } {
  if (versionId === '1.20.1') return { artifact: 'forge', prefix: '1.20.1-' }
  if (versionId.startsWith('1.')) {
    const parts = versionId.slice(2).split('.')
    while (parts.length < 2) parts.push('0')
    return { artifact: 'neoforge', prefix: `${parts.join('.')}.` }
  }
  if (versionId.startsWith('26.')) {
    const parts = versionId.split('.')
    while (parts.length < 3) parts.push('0')
    return { artifact: 'neoforge', prefix: `${parts.join('.')}.` }
  }
  return { artifact: 'neoforge', prefix: `${versionId}.` }
}

async function xmlVersions(url: string): Promise<string[]> {
  const res = await serverRequest(url)
  if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}: ${url}`)
  const xml = res.body.toString('utf8')
  return [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1].trim())
}

function fallbackJavaMajor(versionId: string): number {
  if (/^26(?:\.|w)/.test(versionId)) return 25
  if (/^(?:1\.20\.[5-9]|1\.21(?:\.|$)|2[2-9]w|2\d{2}w)/.test(versionId)) return 21
  if (/^(?:1\.20(?:\.|$)|1\.19(?:\.|$)|1\.18(?:\.|$)|22w|23w|24w)/.test(versionId)) return 17
  if (/^(?:1\.17(?:\.|$)|21w)/.test(versionId)) return 16
  return 8
}

function checksum(file: string, algorithm: 'sha1' | 'sha256'): string {
  return createHash(algorithm).update(readFileSync(file)).digest('hex')
}

async function optionalSha1(url: string): Promise<string | undefined> {
  try {
    const res = await serverRequest(`${url}.sha1`)
    if (res.status < 200 || res.status >= 300) return undefined
    const value = res.body.toString('utf8').trim().match(/^[a-fA-F0-9]{40}$/)
    return value?.[0].toLowerCase()
  } catch {
    return undefined
  }
}

async function downloadArtifact(
  url: string,
  dest: string,
  onProgress: (received: number, total: number) => void,
  verify?: { sha1?: string; sha256?: string; size?: number }
): Promise<void> {
  mkdirSync(join(dest, '..'), { recursive: true })
  const temp = `${dest}.${randomUUID()}.part`
  try {
    await serverDownload(url, temp, onProgress)
    const size = statSync(temp).size
    if (verify?.size !== undefined && size !== verify.size) throw new Error(`Неверный размер файла: ${size} из ${verify.size}`)
    if (verify?.sha1 && checksum(temp, 'sha1') !== verify.sha1.toLowerCase()) throw new Error('Контрольная сумма SHA1 не совпала')
    if (verify?.sha256 && checksum(temp, 'sha256') !== verify.sha256.toLowerCase()) throw new Error('Контрольная сумма SHA256 не совпала')
    renameSync(temp, dest)
  } catch (err) {
    rmSync(temp, { force: true })
    throw err
  }
}

function emitInstallerLog(line: string, onLog?: (line: string) => void): void {
  const clean = line.replace(/\u001b\[[0-9;]*m/g, '').trimEnd()
  if (clean.trim()) onLog?.(clean)
}

function runInstaller(java: JavaInfo, jar: string, args: string[], cwd: string, onLog?: (line: string) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(java.path, ['-jar', jar, ...args], { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    const feed = (chunk: Buffer): void => {
      const text = chunk.toString()
      output = `${output}${text}`.slice(-12000)
      emitInstallerLog(text, onLog)
    }
    child.stdout.on('data', feed)
    child.stderr.on('data', feed)
    const timer = setTimeout(() => {
      emitInstallerLog('Установщик работает слишком долго и будет остановлен.', onLog)
      child.kill()
    }, INSTALL_TIMEOUT)
    child.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(`Установщик завершился с кодом ${code ?? 'неизвестно'}\n${output.slice(-3000)}`))
    })
  })
}

function findNamedFile(root: string, names: string[]): string | null {
  if (!existsSync(root)) return null
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const file = join(root, entry.name)
    if (entry.isFile() && names.includes(entry.name)) return file
    if (entry.isDirectory()) {
      const found = findNamedFile(file, names)
      if (found) return found
    }
  }
  return null
}

function relativeFile(root: string, file: string): string {
  return relative(root, file).replace(/\\/g, '/')
}

async function versionMetadata(server: LocalServer): Promise<{ entry: VersionEntry; json: VersionJson }> {
  const manifest = await fetchManifest()
  const entry = manifest.versions.find((v) => v.id === server.versionId)
  if (!entry) throw new Error(`Minecraft ${server.versionId} не найден в официальном списке версий`)
  const json = await fetchVersionJson(gameDir(), entry)
  return { entry, json }
}

async function installFabric(
  server: LocalServer,
  dir: string,
  java: JavaInfo,
  progress: (info: ServerProgress) => void,
  onLog?: (line: string) => void
): Promise<Pick<LocalServer, 'coreVersion' | 'jarPath' | 'javaMajor'>> {
  const encoded = encodeURIComponent(server.versionId)
  const entries = await serverApiJson<LoaderEntry[]>(`https://meta.fabricmc.net/v2/versions/loader/${encoded}`)
  const loaders = entries.map((entry) => entry.loader).filter((loader) => loader.version)
  const stable = loaders.filter((loader) => loader.stable && !isPrerelease(loader.version))
  const loaderVersion = newest((stable.length ? stable : loaders).map((loader) => loader.version))
  const loader = loaders.find((item) => item.version === loaderVersion)
  if (!loader) throw new Error(`Fabric не поддерживает Minecraft ${server.versionId}`)
  const installers = await serverApiJson<LoaderVersion[]>('https://meta.fabricmc.net/v2/versions/installer')
  const stableInstallers = installers.filter((item) => item.stable && !isPrerelease(item.version))
  const installerVersion = newest((stableInstallers.length ? stableInstallers : installers).map((item) => item.version))
  const installer = installers.find((item) => item.version === installerVersion)
  if (!installer) throw new Error('Fabric не вернул версию установщика')
  progress({ phase: 'Загрузка установщика Fabric', done: 0, total: 1 })
  const installerDir = join(gameDir(), 'cache', 'server-installers')
  const installerJar = join(installerDir, `fabric-installer-${installer.version}.jar`)
  await downloadArtifact(
    `https://maven.fabricmc.net/net/fabricmc/fabric-installer/${installer.version}/fabric-installer-${installer.version}.jar`,
    installerJar,
    (received, total) => progress({ phase: 'Загрузка установщика Fabric', done: received, total: total || 1 }),
    { sha1: await optionalSha1(`https://maven.fabricmc.net/net/fabricmc/fabric-installer/${installer.version}/fabric-installer-${installer.version}.jar`) }
  )
  progress({ phase: 'Установка Fabric', done: 0, total: 1 })
  await runInstaller(java, installerJar, ['server', '-mcversion', server.versionId, '-loader', loader.version, '-dir', dir, '-downloadMinecraft'], dir, onLog)
  const launchJar = join(dir, 'fabric-server-launch.jar')
  if (!existsSync(launchJar)) throw new Error('Fabric не создал fabric-server-launch.jar')
  progress({ phase: 'Установка Fabric', done: 1, total: 1 })
  return { coreVersion: loader.version, jarPath: relativeFile(dir, launchJar), javaMajor: java.major }
}

async function installQuilt(
  server: LocalServer,
  dir: string,
  java: JavaInfo,
  progress: (info: ServerProgress) => void,
  onLog?: (line: string) => void
): Promise<Pick<LocalServer, 'coreVersion' | 'jarPath' | 'javaMajor'>> {
  const entries = await serverApiJson<LoaderEntry[]>(`https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(server.versionId)}`)
  const loaders = entries.map((entry) => entry.loader).filter((loader) => loader.version)
  const stable = loaders.filter((loader) => !isPrerelease(loader.version))
  const loaderVersion = newest((stable.length ? stable : loaders).map((loader) => loader.version))
  const loader = loaders.find((item) => item.version === loaderVersion)
  if (!loader) throw new Error(`Quilt не поддерживает Minecraft ${server.versionId}`)
  const metadata = 'https://maven.quiltmc.org/repository/release/org/quiltmc/quilt-installer/maven-metadata.xml'
  const versions = await xmlVersions(metadata)
  const installerVersion = newest(versions)
  if (!installerVersion) throw new Error('Quilt не вернул версию установщика')
  const installerUrl = `https://maven.quiltmc.org/repository/release/org/quiltmc/quilt-installer/${installerVersion}/quilt-installer-${installerVersion}.jar`
  progress({ phase: 'Загрузка установщика Quilt', done: 0, total: 1 })
  const installerJar = join(gameDir(), 'cache', 'server-installers', `quilt-installer-${installerVersion}.jar`)
  await downloadArtifact(installerUrl, installerJar, (received, total) =>
    progress({ phase: 'Загрузка установщика Quilt', done: received, total: total || 1 }),
    { sha1: await optionalSha1(installerUrl) }
  )
  progress({ phase: 'Установка Quilt', done: 0, total: 1 })
  await runInstaller(java, installerJar, ['install', 'server', server.versionId, loader.version, `--install-dir=${dir}`, '--download-server'], dir, onLog)
  const launchJar = join(dir, 'quilt-server-launch.jar')
  if (!existsSync(launchJar)) throw new Error('Quilt не создал quilt-server-launch.jar')
  progress({ phase: 'Установка Quilt', done: 1, total: 1 })
  return { coreVersion: loader.version, jarPath: relativeFile(dir, launchJar), javaMajor: java.major }
}

async function installMavenLoader(
  server: LocalServer,
  core: 'forge' | 'neoforge',
  dir: string,
  java: JavaInfo,
  progress: (info: ServerProgress) => void,
  onLog?: (line: string) => void
): Promise<Pick<LocalServer, 'coreVersion' | 'jarPath' | 'launchArgsFile' | 'javaMajor'>> {
  const neo = neoForgeArtifact(server.versionId)
  const artifactId = core === 'forge' ? 'forge' : neo.artifact
  const metadataUrl = core === 'forge'
    ? 'https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml'
    : `https://maven.neoforged.net/releases/net/neoforged/${artifactId}/maven-metadata.xml`
  const versions = await xmlVersions(metadataUrl)
  const prefix = core === 'forge' ? `${server.versionId}-` : neo.prefix
  const candidates = versions.filter((version) => version.startsWith(prefix))
  const stable = candidates.filter((version) => !isPrerelease(version))
  const selected = newest(stable.length ? stable : candidates)
  if (!selected) throw new Error(`${core === 'forge' ? 'Forge' : 'NeoForge'} не имеет сборки для Minecraft ${server.versionId}`)
  const base = core === 'forge'
    ? `https://maven.minecraftforge.net/net/minecraftforge/forge/${selected}`
    : `https://maven.neoforged.net/releases/net/neoforged/${artifactId}/${selected}`
  const artifact = `${artifactId}-${selected}-installer.jar`
  const installerUrl = `${base}/${artifact}`
  progress({ phase: `Загрузка ${core === 'forge' ? 'Forge' : 'NeoForge'}`, done: 0, total: 1 })
  const installerJar = join(gameDir(), 'cache', 'server-installers', artifact)
  await downloadArtifact(installerUrl, installerJar, (received, total) =>
    progress({ phase: `Загрузка ${core === 'forge' ? 'Forge' : 'NeoForge'}`, done: received, total: total || 1 }),
    { sha1: await optionalSha1(installerUrl) }
  )
  progress({ phase: `Установка ${core === 'forge' ? 'Forge' : 'NeoForge'}`, done: 0, total: 1 })
  await runInstaller(java, installerJar, ['--installServer', dir], dir, onLog)
  const argsFile = findNamedFile(dir, [process.platform === 'win32' ? 'win_args.txt' : 'unix_args.txt'])
  if (argsFile) {
    progress({ phase: 'Установка завершена', done: 1, total: 1 })
    return { coreVersion: selected, launchArgsFile: relativeFile(dir, argsFile), javaMajor: java.major }
  }
  const serverJar = findNamedFile(dir, [
    `${artifactId}-${selected}-server.jar`,
    `${artifactId}-${selected}-shim.jar`,
    `forge-${server.versionId}-${selected.slice(server.versionId.length + 1)}-server.jar`
  ])
  if (serverJar) {
    progress({ phase: 'Установка завершена', done: 1, total: 1 })
    return { coreVersion: selected, jarPath: relativeFile(dir, serverJar), javaMajor: java.major }
  }
  throw new Error(`${core === 'forge' ? 'Forge' : 'NeoForge'} не создал файлы запуска сервера`)
}

async function installCore(
  server: LocalServer,
  core: ServerCore,
  dir: string,
  json: VersionJson,
  progress: (info: ServerProgress) => void,
  onLog?: (line: string) => void
): Promise<Pick<LocalServer, 'coreVersion' | 'coreBuild' | 'jarPath' | 'launchArgsFile' | 'javaMajor'>> {
  const byteProgress = (phase: string) => (received: number, total: number): void => progress({ phase, done: received, total: total || 1 })
  if (core === 'vanilla') {
    const artifact: Artifact | undefined = json.downloads.server
    if (!artifact) throw new Error(`Для Minecraft ${server.versionId} нет официального серверного JAR`)
    progress({ phase: 'Загрузка Vanilla', done: 0, total: 1 })
    await downloadArtifact(artifact.url, join(dir, 'server.jar'), byteProgress('Загрузка Vanilla'), {
      sha1: artifact.sha1,
      size: artifact.size
    })
    return { jarPath: 'server.jar', javaMajor: json.javaVersion?.majorVersion ?? fallbackJavaMajor(server.versionId) }
  }
  if (core === 'paper') {
    const res = await serverApiJson<PaperBuild[]>(`https://fill.papermc.io/v3/projects/paper/versions/${encodeURIComponent(server.versionId)}/builds`)
    const build = res
      .filter((item) => item.channel === 'STABLE')
      .sort((a, b) => b.id - a.id)[0] ?? res.sort((a, b) => b.id - a.id)[0]
    const file = build?.downloads['server:default']
    if (!build || !file) throw new Error(`Paper не имеет сборки для Minecraft ${server.versionId}`)
    progress({ phase: 'Загрузка Paper', done: 0, total: 1 })
    await downloadArtifact(file.url, join(dir, 'server.jar'), byteProgress('Загрузка Paper'), {
      sha256: file.checksums?.sha256,
      size: file.size
    })
    return { coreBuild: String(build.id), jarPath: 'server.jar', javaMajor: json.javaVersion?.majorVersion ?? fallbackJavaMajor(server.versionId) }
  }
  if (core === 'purpur') {
    const res = await serverApiJson<PurpurVersion>(`https://api.purpurmc.org/v2/purpur/${encodeURIComponent(server.versionId)}`)
    const build = res.builds.latest
    if (!build) throw new Error(`Purpur не имеет сборки для Minecraft ${server.versionId}`)
    const url = `https://api.purpurmc.org/v2/purpur/${encodeURIComponent(server.versionId)}/latest/download`
    progress({ phase: 'Загрузка Purpur', done: 0, total: 1 })
    await downloadArtifact(url, join(dir, 'server.jar'), byteProgress('Загрузка Purpur'))
    return { coreBuild: build, jarPath: 'server.jar', javaMajor: json.javaVersion?.majorVersion ?? fallbackJavaMajor(server.versionId) }
  }

  progress({ phase: 'Проверка Java', done: 0, total: 1 })
  const required = json.javaVersion?.majorVersion ?? fallbackJavaMajor(server.versionId)
  const installerJavaMajor = core === 'quilt' ? Math.max(required, 17) : required
  const java = await ensureJava(installerJavaMajor, gameDir(), (received, total) =>
    progress({ phase: 'Загрузка Java', done: received, total: total || 1 })
  )
  if (core === 'fabric') return installFabric(server, dir, java, progress, onLog)
  if (core === 'quilt') return installQuilt(server, dir, java, progress, onLog)
  return installMavenLoader(server, core, dir, java, progress, onLog)
}

export async function installServerCore(
  id: string,
  onProgress: (info: ServerProgress) => void = () => {},
  onLog?: (line: string) => void
): Promise<LocalServer> {
  const server = getServer(id)
  if (!server) throw new Error('Сервер не найден')
  const dir = serverDir(id)
  mkdirSync(dir, { recursive: true })
  onProgress({ phase: 'Получение версии Minecraft', done: 0, total: 1 })
  const { json } = await versionMetadata(server)
  onProgress({ phase: 'Получение версии Minecraft', done: 1, total: 1 })
  const installed = await installCore(server, server.core, dir, json, onProgress, onLog)
  return updateServerInstall(id, {
    ...installed,
    coreVersion: installed.coreVersion,
    installedAt: Date.now()
  })
}
