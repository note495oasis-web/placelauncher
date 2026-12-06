import { app, BrowserWindow, ipcMain, clipboard, shell } from 'electron'
import { basename, dirname, join } from 'path'
import { hostname as osHostname, networkInterfaces } from 'os'
import { readdirSync } from 'fs'
import { spawn } from 'child_process'
import { log, logLines, getLogs, clearLogs, saveLogs } from './logger'
import { getSettings, setSettings, type Settings } from './store'
import { testEndpoint, refreshPool, poolStatus, type ProxyEndpoint } from './net/proxy'
import { loginWithDeviceCode } from './auth/microsoft'
import { loginAuthlib, ELY_BY } from './auth/authlib'
import { listAccounts, getActive, setActive, removeAccount, addOffline } from './auth/accounts'
import { getAccountHead } from './auth/head'
import { fetchManifest } from './game/versions'
import { launchInstance, stopGame, isRunning, gameDir, getLastGameLog, getLaunchStartedAt, type LaunchRequest } from './game/runner'
import { analyzeCrash, applyFix, type CrashFix } from './crash/analyzer'
import { createBackup, listBackups, restoreBackup, deleteBackup } from './instances/backups'
import { findJava, downloadJava } from './game/java'
import { searchModrinth, getModrinthVersions } from './mods/modrinth'
import { searchCurseforge, getCurseforgeFiles } from './mods/curseforge'
import { installFile, listContentFiles, removeContentFile, type ContentDir } from './mods/install'
import { installModrinthPack, installCurseforgePack } from './mods/packs'
import type { ModSearchOptions } from './mods/types'
import {
  listInstances,
  createInstance,
  updateInstance,
  deleteInstance,
  duplicateInstance,
  instanceDir,
  type Instance,
  type InstanceLoader
} from './instances/manager'
import { listWorlds, listScreenshots, getCover, setCover, openInstanceFile } from './instances/extras'
import {
  acceptServerEula,
  createServer,
  deleteServer,
  getServer,
  isServerCoreReady,
  listServers,
  serverDir,
  updateServer,
  type ServerCore,
  type ServerPatch
} from './servers/manager'
import { installServerCore } from './servers/install'
import {
  getServerLogs,
  isServerRunning,
  runningServerIds,
  sendServerCommand,
  startServer,
  stopServer
} from './servers/runner'
import { scanAllLaunchers, importPrismInstance, type PrismInstanceInfo } from './instances/importPrism'
import {
  exportModpack,
  importModpack,
  installTrackedMod,
  listTracked,
  unrecordInstall,
  type ModpackManifest,
  type TrackedFile
} from './instances/modpack'
import { friends, type PresenceStatus } from './friends/client'
import {
  initFriendsEvents,
  getWorlds,
  getHostState,
  getGuestState,
  startHost,
  stopHost,
  startJoin,
  stopJoin,
  setStatus,
  shareInstance,
  importShared
} from './friends/service'

let msLoginAbort: AbortController | null = null

function serverContentDir(id: string, subdir: string): ContentDir {
  const server = getServer(id)
  if (!server) throw new Error('Сервер не найден')
  const expected = server.core === 'paper' || server.core === 'purpur' ? 'plugins' : 'mods'
  if (subdir !== expected) throw new Error(`Для ${server.core} используется папка ${expected}`)
  return subdir
}

function serverNetworkInfo(): { hostname: string; addresses: { address: string; name: string }[] } {
  const seen = new Set<string>()
  const addresses: { address: string; name: string }[] = []
  for (const [name, entries] of Object.entries(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal || seen.has(entry.address)) continue
      seen.add(entry.address)
      addresses.push({ address: entry.address, name })
    }
  }
  const priority = (entry: { address: string; name: string }): number => {
    if (/^(?:ethernet|wi-fi|беспроводная сеть|подключение по локальной сети)/i.test(entry.name)) return 0
    if (/^(?:169\.254\.)/.test(entry.address)) return 2
    return 1
  }
  addresses.sort((a, b) => priority(a) - priority(b))
  return { hostname: osHostname(), addresses }
}

export function registerIpc(): void {
  initFriendsEvents()
  ipcMain.handle('app:version', () => app.getVersion())
  ipcMain.handle('app:uninstall', () => {
    if (basename(process.execPath).toLowerCase() === 'electron.exe') {
      throw new Error('Удаление доступно только в собранной версии лаунчера, не в отладочном запуске.')
    }
    const dir = dirname(process.execPath)
    const uninstaller = readdirSync(dir).find((f) => /^uninstall.*\.exe$/i.test(f))
    if (uninstaller) {
      spawn(join(dir, uninstaller), [], { detached: true, stdio: 'ignore' }).unref()
    } else {
      // unpacked build: no NSIS uninstaller, remove the app folder after this process exits
      spawn('cmd.exe', ['/c', `ping -n 3 127.0.0.1 >nul & rmdir /s /q "${dir}"`], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      }).unref()
    }
    setTimeout(() => app.quit(), 400)
    return true
  })
  ipcMain.handle('clipboard:write', (_event, text: string) => clipboard.writeText(text))
  ipcMain.handle('logs:get', () => getLogs())
  ipcMain.handle('logs:clear', () => {
    clearLogs()
    return true
  })
  ipcMain.handle('logs:save', () => saveLogs())
  ipcMain.handle('logs:upload', async () => {
    const text = getLogs()
      .map((e) => `[${new Date(e.ts).toLocaleTimeString('ru-RU', { hour12: false })}] [${e.level}] [${e.source}] ${e.message}`)
      .join('\n')
    if (!text.trim()) throw new Error('Логи пустые')
    const res = await fetch('https://api.mclo.gs/1/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ content: text }).toString()
    })
    const data = (await res.json()) as { success?: boolean; url?: string; error?: string }
    if (!data.success || !data.url) throw new Error(data.error || 'Сервис логов не ответил')
    log('info', 'launcher', `Логи опубликованы: ${data.url}`)
    return data.url
  })
  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:set', (_event, patch: Partial<Settings>) => setSettings(patch))

  ipcMain.handle('proxy:test', (_event, endpoint?: ProxyEndpoint) => {
    const p = endpoint ?? getSettings().proxy
    return testEndpoint({ type: p.type, host: p.host, port: p.port, username: p.username, password: p.password })
  })
  ipcMain.handle('proxy:status', () => ({ mode: getSettings().proxy.mode, ...poolStatus() }))
  ipcMain.handle('proxy:refresh', async () => {
    await refreshPool()
    return poolStatus()
  })

  ipcMain.handle('auth:accounts', () => listAccounts())
  ipcMain.handle('auth:active', () => getActive())
  ipcMain.handle('auth:setActive', (_event, id: string) => {
    setActive(id)
    return getActive()
  })
  ipcMain.handle('auth:remove', (_event, id: string) => {
    removeAccount(id)
    return listAccounts()
  })
  ipcMain.handle('auth:offline', (_event, username: string) => addOffline(username))
  ipcMain.handle('auth:head', (_event, id: string) => getAccountHead(id))
  ipcMain.handle('auth:ms:login', async () => {
    const clientId = getSettings().microsoftClientId
    const win = BrowserWindow.getAllWindows()[0]
    msLoginAbort = new AbortController()
    return loginWithDeviceCode(
      clientId,
      (prompt) => {
        clipboard.writeText(prompt.userCode)
        void shell.openExternal(prompt.verificationUri)
        win?.webContents.send('auth:ms:prompt', prompt)
      },
      msLoginAbort.signal
    )
  })
  ipcMain.handle('auth:ms:cancel', () => {
    msLoginAbort?.abort()
    return true
  })
  ipcMain.handle('auth:authlib:login', (_event, serverUrl: string, username: string, password: string) =>
    loginAuthlib(serverUrl || ELY_BY, username, password)
  )

  ipcMain.handle('game:versions', async (_event, type?: string) => {
    const manifest = await fetchManifest()
    const versions = type ? manifest.versions.filter((v) => v.type === type) : manifest.versions
    return {
      latest: manifest.latest,
      versions: versions.map((v) => ({ id: v.id, type: v.type, releaseTime: v.releaseTime }))
    }
  })
  ipcMain.handle('game:launch', (_event, req: LaunchRequest) => {
    const win = BrowserWindow.getAllWindows()[0]
    log('info', 'launcher', `Запуск экземпляра «${req.instanceName}»${req.versionId ? ` (${req.versionId})` : ''}`)
    return launchInstance(
      req,
      (p) => win?.webContents.send('game:progress', p),
      (line) => {
        logLines('game', 'game', line)
        win?.webContents.send('game:log', line)
      }
    )
      .then((code) => {
        log('info', 'launcher', `Игра завершена (код ${code})`)
        return code
      })
      .catch((err) => {
        log('error', 'launcher', err instanceof Error ? err.message : String(err))
        throw err
      })
  })
  ipcMain.handle('game:stop', () => {
    log('info', 'launcher', 'Остановка игры')
    stopGame()
    return true
  })
  ipcMain.handle('game:running', () => isRunning())
  ipcMain.handle('crash:analyze', (_event, instanceName: string) =>
    analyzeCrash(instanceName, getLastGameLog(), getLaunchStartedAt())
  )
  ipcMain.handle('crash:fix', (_event, instanceName: string, fix: CrashFix) => applyFix(instanceName, fix))

  ipcMain.handle('instance:backups:list', (_event, name: string) => listBackups(name))
  ipcMain.handle('instance:backups:create', (_event, name: string, label?: string) => {
    const entry = createBackup(name, label ?? 'ручной бэкап')
    log('info', 'backup', `Бэкап «${name}»: ${entry.label}`)
    return listBackups(name)
  })
  ipcMain.handle('instance:backups:restore', (_event, name: string, id: string) => {
    restoreBackup(name, id)
    log('info', 'backup', `Восстановление «${name}» из бэкапа ${id}`)
    return listBackups(name)
  })
  ipcMain.handle('instance:backups:delete', (_event, name: string, id: string) => {
    deleteBackup(name, id)
    return listBackups(name)
  })
  ipcMain.handle('java:find', () => findJava())
  ipcMain.handle('java:download', (_event, major: number) => {
    const win = BrowserWindow.getAllWindows()[0]
    return downloadJava(major, gameDir(), (received, total) =>
      win?.webContents.send('java:progress', { received, total })
    )
  })

  ipcMain.handle('mods:search', (_event, source: 'modrinth' | 'curseforge', query: string, opts: ModSearchOptions) =>
    source === 'curseforge' ? searchCurseforge(query, opts) : searchModrinth(query, opts)
  )
  ipcMain.handle('mods:versions', (_event, source: 'modrinth' | 'curseforge', projectId: string, opts: ModSearchOptions) =>
    source === 'curseforge' ? getCurseforgeFiles(projectId, opts) : getModrinthVersions(projectId, opts)
  )
  ipcMain.handle(
    'mods:install',
    async (
      _event,
      instanceName: string,
      source: TrackedFile['source'],
      projectId: string | undefined,
      file: { url: string; filename: string; size?: number },
      subdir: ContentDir
    ) => {
      try {
        createBackup(instanceName, `перед установкой ${file.filename}`, true)
      } catch (err) {
        log('warn', 'backup', err instanceof Error ? err.message : String(err))
      }
      return installTrackedMod(instanceName, source, projectId, file, subdir)
    }
  )
  ipcMain.handle('modpacks:install', (_event, source: 'modrinth' | 'curseforge', url: string, title: string) => {
    const win = BrowserWindow.getAllWindows()[0]
    const cb = (done: number, total: number): void => {
      win?.webContents.send('modpack:progress', { done, total })
    }
    return source === 'curseforge' ? installCurseforgePack(url, title, cb) : installModrinthPack(url, title, cb)
  })
  ipcMain.handle('content:list', (_event, instanceName: string, subdir: ContentDir) =>
    listContentFiles(instanceDir(instanceName), subdir)
  )
  ipcMain.handle('content:remove', (_event, instanceName: string, subdir: ContentDir, filename: string) => {
    try {
      createBackup(instanceName, `перед удалением ${filename}`, true)
    } catch (err) {
      log('warn', 'backup', err instanceof Error ? err.message : String(err))
    }
    removeContentFile(instanceDir(instanceName), subdir, filename)
    unrecordInstall(instanceName, filename, subdir)
    return listContentFiles(instanceDir(instanceName), subdir)
  })

  ipcMain.handle('instances:list', () => listInstances())
  ipcMain.handle(
    'instances:create',
    (_event, opts: { name: string; displayName?: string; versionId: string; loader?: InstanceLoader; source?: string }) =>
      createInstance(opts)
  )
  ipcMain.handle('instances:update', (_event, name: string, patch: Partial<Instance>) =>
    updateInstance(name, patch)
  )
  ipcMain.handle('instances:delete', (_event, name: string) => {
    deleteInstance(name)
    return listInstances()
  })
  ipcMain.handle('instance:openFolder', (_event, name: string) => shell.openPath(instanceDir(name)))
  ipcMain.handle('instances:duplicate', (_event, name: string) => {
    const copy = duplicateInstance(name)
    if (!copy) throw new Error('Экземпляр не найден')
    log('info', 'launcher', `Создана копия экземпляра «${name}» → «${copy.name}»`)
    return listInstances()
  })
  ipcMain.handle('instance:worlds', (_event, name: string) => listWorlds(name))
  ipcMain.handle('instance:screenshots', (_event, name: string) => listScreenshots(name))
  ipcMain.handle('instance:cover:get', (_event, name: string) => getCover(name))
  ipcMain.handle('instance:cover:set', (_event, name: string, dataUrl: string | null) => {
    setCover(name, dataUrl)
    return getCover(name)
  })
  ipcMain.handle('instance:openFile', (_event, name: string, rel: string) => openInstanceFile(name, rel))

  ipcMain.handle('servers:list', () => listServers())
  ipcMain.handle('servers:running', () => runningServerIds())
  ipcMain.handle('servers:network', () => serverNetworkInfo())
  ipcMain.handle('servers:create', (_event, opts: {
    displayName: string
    versionId: string
    core: ServerCore
    memoryMb?: number
    port?: number
  }) => {
    const server = createServer(opts)
    log('info', 'server', `Создан сервер «${server.displayName}» (${server.core} ${server.versionId})`)
    return server
  })
  ipcMain.handle('servers:update', (_event, id: string, patch: ServerPatch) => updateServer(id, patch))
  ipcMain.handle('servers:eula', (_event, id: string) => {
    const server = acceptServerEula(id)
    log('info', 'server', `EULA принята: «${server.displayName}»`)
    return server
  })
  ipcMain.handle('servers:install', async (_event, id: string) => {
    if (isServerRunning(id)) throw new Error('Остановите сервер перед переустановкой ядра')
    const win = BrowserWindow.getAllWindows()[0]
    const server = getServer(id)
    log('info', 'server', `Установка ядра: «${server?.displayName ?? id}»`)
    const result = await installServerCore(
      id,
      (progress) => win?.webContents.send('servers:progress', { serverId: id, ...progress }),
      (line) => win?.webContents.send('servers:install-log', { serverId: id, line })
    )
    log('info', 'server', `Ядро установлено: «${result.displayName}»`)
    return result
  })
  ipcMain.handle('servers:start', (_event, id: string) => {
    const win = BrowserWindow.getAllWindows()[0]
    const server = getServer(id)
    log('info', 'server', `Запуск сервера «${server?.displayName ?? id}»`)
    return startServer(
      id,
      (progress) => win?.webContents.send('servers:progress', { serverId: id, ...progress }),
      (line) => {
        logLines('info', 'server', line)
        win?.webContents.send('servers:log', { serverId: id, line })
      },
      (status) => win?.webContents.send('servers:status', status)
    ).then((code) => {
      log('info', 'server', `Сервер остановлен (код ${code})`)
      return code
    })
  })
  ipcMain.handle('servers:stop', async (_event, id: string) => {
    const win = BrowserWindow.getAllWindows()[0]
    return stopServer(id, (status) => win?.webContents.send('servers:status', status))
  })
  ipcMain.handle('servers:command', (_event, id: string, command: string) => sendServerCommand(id, command))
  ipcMain.handle('servers:logs', (_event, id: string) => getServerLogs(id))
  ipcMain.handle('servers:ready', (_event, id: string) => isServerCoreReady(id))
  ipcMain.handle('servers:openFolder', (_event, id: string) => shell.openPath(serverDir(id)))
  ipcMain.handle('servers:delete', (_event, id: string) => {
    if (isServerRunning(id)) throw new Error('Остановите сервер перед удалением')
    deleteServer(id)
    return listServers()
  })
  ipcMain.handle('servers:content:list', (_event, id: string, subdir: string) =>
    listContentFiles(serverDir(id), serverContentDir(id, subdir))
  )
  ipcMain.handle('servers:content:install', async (
    _event,
    id: string,
    source: 'modrinth' | 'curseforge' | 'url',
    projectId: string | undefined,
    file: { url: string; filename: string; size?: number },
    subdir: string
  ) => {
    if (isServerRunning(id)) throw new Error('Остановите сервер перед изменением плагинов и модов')
    const contentDir = serverContentDir(id, subdir)
    await installFile(serverDir(id), file, contentDir)
    return listContentFiles(serverDir(id), contentDir)
  })
  ipcMain.handle('servers:content:remove', (_event, id: string, subdir: string, filename: string) => {
    if (isServerRunning(id)) throw new Error('Остановите сервер перед изменением плагинов и модов')
    const contentDir = serverContentDir(id, subdir)
    removeContentFile(serverDir(id), contentDir, filename)
    return listContentFiles(serverDir(id), contentDir)
  })

  ipcMain.handle('import:scan', () => scanAllLaunchers())
  ipcMain.handle('import:prism', async (_event, info: PrismInstanceInfo) => {
    log('info', 'import', `Импорт из Prism: «${info.name}» (${info.versionId})`)
    const inst = await importPrismInstance(info, (done, total) => {
      if (done === total || done % 10 === 0) log('info', 'import', `Загрузка модов CurseForge: ${done}/${total}`)
    })
    const mods = listContentFiles(instanceDir(inst.name), 'mods').length
    log('info', 'import', `Импортировано «${inst.name}»: модов ${mods}`)
    return inst
  })

  ipcMain.handle('modpack:tracked', (_event, name: string) => listTracked(name))
  ipcMain.handle('modpack:export', (_event, name: string) => exportModpack(name))
  ipcMain.handle('modpack:import', (_event, manifest: ModpackManifest, newName: string) => {
    const win = BrowserWindow.getAllWindows()[0]
    return importModpack(manifest, newName, (done, total) =>
      win?.webContents.send('modpack:progress', { done, total })
    )
  })

  ipcMain.handle('friends:identity', () => friends.getIdentity())
  ipcMain.handle('friends:register', async (_event, username: string) => {
    const identity = await friends.register(username)
    friends.connectPresence()
    return identity
  })
  ipcMain.handle('friends:logout', () => {
    friends.logout()
    return true
  })
  ipcMain.handle('friends:me', () => friends.me())
  ipcMain.handle('friends:list', () => friends.listFriends())
  ipcMain.handle('friends:add', (_event, friendCode: string) => friends.addFriend(friendCode))
  ipcMain.handle('friends:remove', (_event, userId: string) => friends.removeFriend(userId))
  ipcMain.handle('friends:connect', () => {
    friends.connectPresence()
    return true
  })
  ipcMain.handle('friends:disconnect', () => {
    friends.disconnectPresence()
    return true
  })
  ipcMain.handle('friends:setStatus', (_event, status: PresenceStatus) => {
    setStatus(status)
    return true
  })
  ipcMain.handle('friends:worlds', () => getWorlds())
  ipcMain.handle('friends:share', (_event, instanceName: string) => shareInstance(instanceName))
  ipcMain.handle('friends:fetchModpack', (_event, code: string) => friends.fetchModpack(code))
  ipcMain.handle('friends:importModpack', (_event, code: string, newName: string) => {
    const win = BrowserWindow.getAllWindows()[0]
    return importShared(code, newName, (done, total) => win?.webContents.send('modpack:progress', { done, total }))
  })
  ipcMain.handle(
    'friends:host',
    (_event, opts: { port: number; versionId?: string | null; instanceName?: string | null }) => startHost(opts)
  )
  ipcMain.handle('friends:stopHost', () => {
    stopHost()
    return true
  })
  ipcMain.handle('friends:hostState', () => getHostState())
  ipcMain.handle('friends:join', (_event, session: string) => startJoin(session))
  ipcMain.handle('friends:stopJoin', () => {
    stopJoin()
    return true
  })
  ipcMain.handle('friends:guestState', () => getGuestState())
}