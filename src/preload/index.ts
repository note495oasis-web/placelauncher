import { contextBridge, ipcRenderer } from 'electron'

export interface MsPromptPayload {
  userCode: string
  verificationUri: string
  expiresIn: number
  interval: number
  message?: string
}

export interface InstanceLoaderInfo {
  type: 'fabric' | 'forge' | 'neoforge' | 'quilt'
  version: string
}

export type ServerCore = 'vanilla' | 'paper' | 'purpur' | 'fabric' | 'forge' | 'neoforge' | 'quilt'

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

export interface ServerNetworkInfo {
  hostname: string
  addresses: { address: string; name: string }[]
}

export interface ServerProgress {
  serverId: string
  phase: string
  done: number
  total: number
}

export interface ServerStatus {
  serverId: string
  state: 'starting' | 'running' | 'stopping' | 'stopped' | 'error'
  code?: number | null
  message?: string
}

export interface ServerLogEvent {
  serverId: string
  line: string
}

export interface LauncherInstance {
  name: string
  displayName: string
  versionId: string
  loader?: InstanceLoaderInfo
  memoryMb?: number
  javaMajor?: number
  width?: number
  height?: number
  javaArgs?: string
  coverHue?: number
  createdAt: number
  lastPlayed?: number
  source?: string
}

export interface CrashFix {
  kind: 'disable-mods' | 'install-mod' | 'set-memory' | 'set-java' | 'restore-backup'
  label: string
  files?: string[]
  modId?: string
  memoryMb?: number
  javaMajor?: number
  backupId?: string
}

export interface CrashAnalysis {
  summary: string
  errorLine?: string
  reportRel?: string
  fixes: CrashFix[]
}

export interface BackupEntry {
  id: string
  ts: number
  label: string
  auto: boolean
}

export interface WorldEntry {
  name: string
  sizeMb: number
  modified: number
}

export interface ScreenshotEntry {
  name: string
  thumb: string
  ts: number
}

export interface ImportableInstance {
  path: string
  name: string
  versionId: string
  loader?: InstanceLoaderInfo
}

export interface TrackedMod {
  source: 'modrinth' | 'curseforge' | 'url'
  projectId?: string
  filename: string
  url: string
  subdir: string
  size?: number
}

export interface ModpackManifestInfo {
  format: 1
  name: string
  versionId: string
  loader?: InstanceLoaderInfo
  files: TrackedMod[]
  configZip?: string
  createdAt: number
}

export interface FriendIdentity {
  userId: string
  username: string
  token: string
  friendCode: string
}

export interface FriendInfo {
  userId: string
  username: string
  friendCode: string
  online: boolean
  status: string
  versionId: string | null
  instanceName: string | null
  loader: InstanceLoaderInfo | null
}

export interface WorldInfo {
  userId: string
  username: string
  session: string
  hosting: boolean
  port: number | null
  versionId: string | null
  instanceName: string | null
}

export interface PresenceStatus {
  status: 'online' | 'in-game' | 'away'
  versionId?: string | null
  instanceName?: string | null
  loader?: InstanceLoaderInfo | null
}

export interface SharedModpack {
  manifest: ModpackManifestInfo
  ownerUsername: string
  createdAt: number
}

export interface UpdateStatus {
  state: 'idle' | 'checking' | 'available' | 'current' | 'downloading' | 'ready' | 'error' | 'dev'
  version?: string
  percent?: number
  message?: string
}

export interface LogEntry {
  ts: number
  level: 'info' | 'warn' | 'error' | 'debug' | 'game'
  source: string
  message: string
}

const api = {
  platform: process.platform,
  getAppVersion: (): Promise<string> => ipcRenderer.invoke('app:version'),
  uninstallLauncher: (): Promise<boolean> => ipcRenderer.invoke('app:uninstall'),
  copyText: (text: string): Promise<void> => ipcRenderer.invoke('clipboard:write', text),
  getSettings: (): Promise<Record<string, unknown>> => ipcRenderer.invoke('settings:get'),
  setSettings: (patch: Record<string, unknown>): Promise<Record<string, unknown>> =>
    ipcRenderer.invoke('settings:set', patch),

  testProxy: (endpoint?: Record<string, unknown>): Promise<{ ok: boolean; latency: number; status: number }> =>
    ipcRenderer.invoke('proxy:test', endpoint),
  proxyStatus: (): Promise<{ mode: string; count: number; active: string | null; lastRefresh: number }> =>
    ipcRenderer.invoke('proxy:status'),
  refreshProxyPool: (): Promise<{ count: number; active: string | null; lastRefresh: number }> =>
    ipcRenderer.invoke('proxy:refresh'),

  listAccounts: (): Promise<unknown[]> => ipcRenderer.invoke('auth:accounts'),
  getActiveAccount: (): Promise<unknown> => ipcRenderer.invoke('auth:active'),
  setActiveAccount: (id: string): Promise<unknown> => ipcRenderer.invoke('auth:setActive', id),
  removeAccount: (id: string): Promise<unknown[]> => ipcRenderer.invoke('auth:remove', id),
  addOfflineAccount: (username: string): Promise<unknown> => ipcRenderer.invoke('auth:offline', username),
  getAccountHead: (id: string): Promise<string | null> => ipcRenderer.invoke('auth:head', id),
  loginMicrosoft: (): Promise<unknown> => ipcRenderer.invoke('auth:ms:login'),
  cancelMicrosoft: (): Promise<boolean> => ipcRenderer.invoke('auth:ms:cancel'),
  loginAuthlib: (serverUrl: string, username: string, password: string): Promise<unknown> =>
    ipcRenderer.invoke('auth:authlib:login', serverUrl, username, password),
  onMsPrompt: (cb: (prompt: MsPromptPayload) => void): (() => void) => {
    const listener = (_event: unknown, prompt: MsPromptPayload): void => cb(prompt)
    ipcRenderer.on('auth:ms:prompt', listener)
    return () => ipcRenderer.removeListener('auth:ms:prompt', listener)
  },
  offMsPrompt: (): void => {
    ipcRenderer.removeAllListeners('auth:ms:prompt')
  },

  listVersions: (type?: string): Promise<unknown> => ipcRenderer.invoke('game:versions', type),
  launchGame: (req: { versionId: string; instanceName: string }): Promise<number> =>
    ipcRenderer.invoke('game:launch', req),
  stopGame: (): Promise<boolean> => ipcRenderer.invoke('game:stop'),
  isGameRunning: (): Promise<boolean> => ipcRenderer.invoke('game:running'),
  analyzeCrash: (instanceName: string): Promise<CrashAnalysis> => ipcRenderer.invoke('crash:analyze', instanceName),
  applyCrashFix: (instanceName: string, fix: CrashFix): Promise<string> =>
    ipcRenderer.invoke('crash:fix', instanceName, fix),
  findJava: (): Promise<{ path: string; major: number } | null> => ipcRenderer.invoke('java:find'),
  downloadJava: (major: number): Promise<{ path: string; major: number }> =>
    ipcRenderer.invoke('java:download', major),
  onJavaProgress: (cb: (info: { received: number; total: number }) => void): void => {
    ipcRenderer.on('java:progress', (_event, info) => cb(info))
  },
  offJavaProgress: (): void => {
    ipcRenderer.removeAllListeners('java:progress')
  },
  onGameProgress: (cb: (info: { phase: string; done: number; total: number }) => void): void => {
    ipcRenderer.on('game:progress', (_event, info) => cb(info))
  },
  onGameLog: (cb: (line: string) => void): void => {
    ipcRenderer.on('game:log', (_event, line: string) => cb(line))
  },
  offGameEvents: (): void => {
    ipcRenderer.removeAllListeners('game:progress')
    ipcRenderer.removeAllListeners('game:log')
  },

  searchMods: (source: string, query: string, opts: Record<string, unknown>): Promise<unknown[]> =>
    ipcRenderer.invoke('mods:search', source, query, opts),
  getModVersions: (source: string, projectId: string, opts: Record<string, unknown>): Promise<unknown[]> =>
    ipcRenderer.invoke('mods:versions', source, projectId, opts),
  installMod: (
    instanceName: string,
    source: 'modrinth' | 'curseforge' | 'url',
    projectId: string | undefined,
    file: { url: string; filename: string; size?: number },
    subdir: string
  ): Promise<string> => ipcRenderer.invoke('mods:install', instanceName, source, projectId, file, subdir),
  installModpack: (
    source: 'modrinth' | 'curseforge',
    url: string,
    title: string
  ): Promise<{ instance: LauncherInstance; skipped: number }> =>
    ipcRenderer.invoke('modpacks:install', source, url, title),
  listContent: (instanceName: string, subdir: string): Promise<string[]> =>
    ipcRenderer.invoke('content:list', instanceName, subdir),
  removeContent: (instanceName: string, subdir: string, filename: string): Promise<string[]> =>
    ipcRenderer.invoke('content:remove', instanceName, subdir, filename),

  listInstances: (): Promise<LauncherInstance[]> => ipcRenderer.invoke('instances:list'),
  createInstance: (opts: {
    name: string
    displayName?: string
    versionId: string
    loader?: InstanceLoaderInfo
    source?: string
  }): Promise<LauncherInstance> => ipcRenderer.invoke('instances:create', opts),
  updateInstance: (name: string, patch: Partial<LauncherInstance>): Promise<LauncherInstance | null> =>
    ipcRenderer.invoke('instances:update', name, patch),
  deleteInstance: (name: string): Promise<LauncherInstance[]> => ipcRenderer.invoke('instances:delete', name),
  duplicateInstance: (name: string): Promise<LauncherInstance[]> => ipcRenderer.invoke('instances:duplicate', name),
  openInstanceFolder: (name: string): Promise<string> => ipcRenderer.invoke('instance:openFolder', name),
  listWorlds: (name: string): Promise<WorldEntry[]> => ipcRenderer.invoke('instance:worlds', name),
  listScreenshots: (name: string): Promise<ScreenshotEntry[]> => ipcRenderer.invoke('instance:screenshots', name),
  getCover: (name: string): Promise<string | null> => ipcRenderer.invoke('instance:cover:get', name),
  setCover: (name: string, dataUrl: string | null): Promise<string | null> =>
    ipcRenderer.invoke('instance:cover:set', name, dataUrl),
  openInstanceFile: (name: string, rel: string): Promise<string> => ipcRenderer.invoke('instance:openFile', name, rel),

  listServers: (): Promise<LocalServer[]> => ipcRenderer.invoke('servers:list'),
  getServerNetworkInfo: (): Promise<ServerNetworkInfo> => ipcRenderer.invoke('servers:network'),
  createServer: (opts: {
    displayName: string
    versionId: string
    core: ServerCore
    memoryMb?: number
    port?: number
  }): Promise<LocalServer> => ipcRenderer.invoke('servers:create', opts),
  updateServer: (id: string, patch: Partial<LocalServer>): Promise<LocalServer> =>
    ipcRenderer.invoke('servers:update', id, patch),
  acceptServerEula: (id: string): Promise<LocalServer> => ipcRenderer.invoke('servers:eula', id),
  installServerCore: (id: string): Promise<LocalServer> => ipcRenderer.invoke('servers:install', id),
  startServer: (id: string): Promise<number> => ipcRenderer.invoke('servers:start', id),
  stopServer: (id: string): Promise<boolean> => ipcRenderer.invoke('servers:stop', id),
  sendServerCommand: (id: string, command: string): Promise<boolean> => ipcRenderer.invoke('servers:command', id, command),
  getServerLogs: (id: string): Promise<string[]> => ipcRenderer.invoke('servers:logs', id),
  runningServers: (): Promise<string[]> => ipcRenderer.invoke('servers:running'),
  isServerCoreReady: (id: string): Promise<boolean> => ipcRenderer.invoke('servers:ready', id),
  openServerFolder: (id: string): Promise<string> => ipcRenderer.invoke('servers:openFolder', id),
  deleteServer: (id: string): Promise<LocalServer[]> => ipcRenderer.invoke('servers:delete', id),
  listServerContent: (id: string, subdir: string): Promise<string[]> => ipcRenderer.invoke('servers:content:list', id, subdir),
  installServerContent: (
    id: string,
    source: 'modrinth' | 'curseforge' | 'url',
    projectId: string | undefined,
    file: { url: string; filename: string; size?: number },
    subdir: string
  ): Promise<string[]> => ipcRenderer.invoke('servers:content:install', id, source, projectId, file, subdir),
  removeServerContent: (id: string, subdir: string, filename: string): Promise<string[]> =>
    ipcRenderer.invoke('servers:content:remove', id, subdir, filename),
  onServerProgress: (cb: (progress: ServerProgress) => void): (() => void) => {
    const listener = (_event: unknown, progress: ServerProgress): void => cb(progress)
    ipcRenderer.on('servers:progress', listener)
    return () => ipcRenderer.removeListener('servers:progress', listener)
  },
  onServerLog: (cb: (event: ServerLogEvent) => void): (() => void) => {
    const listener = (_event: unknown, event: ServerLogEvent): void => cb(event)
    ipcRenderer.on('servers:log', listener)
    return () => ipcRenderer.removeListener('servers:log', listener)
  },
  onServerInstallLog: (cb: (event: ServerLogEvent) => void): (() => void) => {
    const listener = (_event: unknown, event: ServerLogEvent): void => cb(event)
    ipcRenderer.on('servers:install-log', listener)
    return () => ipcRenderer.removeListener('servers:install-log', listener)
  },
  onServerStatus: (cb: (status: ServerStatus) => void): (() => void) => {
    const listener = (_event: unknown, status: ServerStatus): void => cb(status)
    ipcRenderer.on('servers:status', listener)
    return () => ipcRenderer.removeListener('servers:status', listener)
  },

  listBackups: (name: string): Promise<BackupEntry[]> => ipcRenderer.invoke('instance:backups:list', name),
  createBackup: (name: string, label?: string): Promise<BackupEntry[]> =>
    ipcRenderer.invoke('instance:backups:create', name, label),
  restoreBackup: (name: string, id: string): Promise<BackupEntry[]> =>
    ipcRenderer.invoke('instance:backups:restore', name, id),
  deleteBackup: (name: string, id: string): Promise<BackupEntry[]> =>
    ipcRenderer.invoke('instance:backups:delete', name, id),

  scanImportable: (): Promise<ImportableInstance[]> => ipcRenderer.invoke('import:scan'),
  importPrism: (info: ImportableInstance): Promise<LauncherInstance> => ipcRenderer.invoke('import:prism', info),

  listTrackedMods: (name: string): Promise<TrackedMod[]> => ipcRenderer.invoke('modpack:tracked', name),
  exportModpack: (name: string): Promise<ModpackManifestInfo> => ipcRenderer.invoke('modpack:export', name),
  importModpack: (manifest: ModpackManifestInfo, newName: string): Promise<LauncherInstance> =>
    ipcRenderer.invoke('modpack:import', manifest, newName),
  onModpackProgress: (cb: (info: { done: number; total: number }) => void): (() => void) => {
    const listener = (_event: unknown, info: { done: number; total: number }): void => cb(info)
    ipcRenderer.on('modpack:progress', listener)
    return () => ipcRenderer.removeListener('modpack:progress', listener)
  },
  offModpackProgress: (): void => {
    ipcRenderer.removeAllListeners('modpack:progress')
  },

  getFriendIdentity: (): Promise<FriendIdentity | null> => ipcRenderer.invoke('friends:identity'),
  registerFriend: (username: string): Promise<FriendIdentity> => ipcRenderer.invoke('friends:register', username),
  logoutFriend: (): Promise<boolean> => ipcRenderer.invoke('friends:logout'),
  getFriendProfile: (): Promise<{ userId: string; username: string; friendCode: string; friends: number }> =>
    ipcRenderer.invoke('friends:me'),
  listFriends: (): Promise<FriendInfo[]> => ipcRenderer.invoke('friends:list'),
  addFriend: (friendCode: string): Promise<FriendInfo[]> => ipcRenderer.invoke('friends:add', friendCode),
  removeFriend: (userId: string): Promise<FriendInfo[]> => ipcRenderer.invoke('friends:remove', userId),
  connectFriends: (): Promise<boolean> => ipcRenderer.invoke('friends:connect'),
  disconnectFriends: (): Promise<boolean> => ipcRenderer.invoke('friends:disconnect'),
  setPresenceStatus: (status: PresenceStatus): Promise<boolean> => ipcRenderer.invoke('friends:setStatus', status),
  getWorlds: (): Promise<WorldInfo[]> => ipcRenderer.invoke('friends:worlds'),
  shareInstance: (instanceName: string): Promise<string> => ipcRenderer.invoke('friends:share', instanceName),
  fetchSharedModpack: (code: string): Promise<SharedModpack> => ipcRenderer.invoke('friends:fetchModpack', code),
  importSharedModpack: (code: string, newName: string): Promise<LauncherInstance> =>
    ipcRenderer.invoke('friends:importModpack', code, newName),
  hostWorld: (opts: { port: number; versionId?: string | null; instanceName?: string | null }): Promise<{ session: string; port: number }> =>
    ipcRenderer.invoke('friends:host', opts),
  stopHosting: (): Promise<boolean> => ipcRenderer.invoke('friends:stopHost'),
  getHostState: (): Promise<{ session: string; port: number } | null> => ipcRenderer.invoke('friends:hostState'),
  joinWorld: (session: string): Promise<{ localPort: number }> => ipcRenderer.invoke('friends:join', session),
  stopJoining: (): Promise<boolean> => ipcRenderer.invoke('friends:stopJoin'),
  getGuestState: (): Promise<{ localPort: number } | null> => ipcRenderer.invoke('friends:guestState'),
  onFriendsList: (cb: (friends: FriendInfo[]) => void): void => {
    ipcRenderer.on('friends:list', (_event, friends) => cb(friends))
  },
  onPresence: (cb: (info: FriendInfo) => void): void => {
    ipcRenderer.on('friends:presence', (_event, info) => cb(info))
  },
  onWorld: (cb: (info: WorldInfo) => void): void => {
    ipcRenderer.on('friends:world', (_event, info) => cb(info))
  },
  onFriendsConnection: (cb: (info: { connected: boolean }) => void): void => {
    ipcRenderer.on('friends:connection', (_event, info) => cb(info))
  },
  onFriendsSessionExpired: (cb: () => void): void => {
    ipcRenderer.on('friends:session-expired', () => cb())
  },
  onHosting: (cb: (info: { session: string; port: number } | null) => void): void => {
    ipcRenderer.on('friends:hosting', (_event, info) => cb(info))
  },
  onJoined: (cb: (info: { localPort: number } | null) => void): void => {
    ipcRenderer.on('friends:joined', (_event, info) => cb(info))
  },
  offFriendsEvents: (): void => {
    for (const ch of ['friends:list', 'friends:presence', 'friends:world', 'friends:connection', 'friends:hosting', 'friends:joined', 'friends:session-expired']) {
      ipcRenderer.removeAllListeners(ch)
    }
  },

  checkForUpdates: (): Promise<unknown> => ipcRenderer.invoke('update:check'),
  downloadUpdate: (): Promise<unknown> => ipcRenderer.invoke('update:download'),
  installUpdate: (): Promise<boolean> => ipcRenderer.invoke('update:install'),
  onUpdateStatus: (cb: (status: UpdateStatus) => void): void => {
    ipcRenderer.on('update:status', (_event, status) => cb(status))
  },
  offUpdateStatus: (): void => {
    ipcRenderer.removeAllListeners('update:status')
  },

  getLogs: (): Promise<LogEntry[]> => ipcRenderer.invoke('logs:get'),
  clearLogs: (): Promise<boolean> => ipcRenderer.invoke('logs:clear'),
  saveLogs: (): Promise<string | null> => ipcRenderer.invoke('logs:save'),
  uploadLogs: (): Promise<string> => ipcRenderer.invoke('logs:upload'),
  onLog: (cb: (entry: LogEntry) => void): (() => void) => {
    const listener = (_event: unknown, entry: LogEntry): void => cb(entry)
    ipcRenderer.on('logs:append', listener)
    return () => ipcRenderer.removeListener('logs:append', listener)
  },
  onLogsCleared: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on('logs:cleared', listener)
    return () => ipcRenderer.removeListener('logs:cleared', listener)
  }
}

export type LauncherApi = typeof api

contextBridge.exposeInMainWorld('launcher', api)