import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { api, errText, formatDate } from '../lib'
import { useToast } from './toast'
import { Badge, Button, EmptyState, Progress, SectionTitle, Spinner, TextInput } from './ui'
import {
  IconCopy,
  IconEdit,
  IconFolder,
  IconGlobe,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconServer,
  IconStop,
  IconTrash,
  IconUsers
} from './Icons'
import CreateServerModal from './CreateServerModal'
import ServerEditorModal from './ServerEditorModal'
import { coreHue, coreLabel } from './serverMeta'

const stateLabels: Record<ServerStatus['state'], string> = {
  starting: 'Запускается',
  running: 'Работает',
  stopping: 'Останавливается',
  stopped: 'Остановлен',
  error: 'Ошибка'
}

function activeState(state?: ServerStatus['state']): boolean {
  return state === 'starting' || state === 'running' || state === 'stopping'
}

function heroStyle(core: ServerCore): CSSProperties {
  const hue = coreHue(core)
  return { background: `linear-gradient(135deg, hsl(${hue} 48% 25%), hsl(${hue + 28} 58% 10%))` }
}

function serverAddress(host: string, port: number): string {
  return host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`
}

export default function ServersScreen({ createSignal = 0 }: { createSignal?: number }): JSX.Element {
  const toast = useToast()
  const [servers, setServers] = useState<LocalServer[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editorTab, setEditorTab] = useState<'content' | 'settings'>('content')
  const [statuses, setStatuses] = useState<Record<string, ServerStatus>>({})
  const [ready, setReady] = useState<Record<string, boolean>>({})
  const [progress, setProgress] = useState<Record<string, ServerProgress>>({})
  const [logs, setLogs] = useState<Record<string, string[]>>({})
  const [network, setNetwork] = useState<ServerNetworkInfo | null>(null)
  const [networkLoading, setNetworkLoading] = useState(false)
  const [query, setQuery] = useState('')
  const [command, setCommand] = useState('')
  const consoleRef = useRef<HTMLDivElement>(null)

  const selected = servers.find((server) => server.id === selectedId) ?? servers[0] ?? null
  const editing = servers.find((server) => server.id === editingId) ?? null
  const selectedStatus = selected ? statuses[selected.id] : undefined
  const selectedRunning = activeState(selectedStatus?.state)
  const selectedLogs = selected ? logs[selected.id] ?? [] : []
  const boundIp = selected?.properties['server-ip']?.trim() ?? ''
  const localhostOnly = boundIp === 'localhost' || boundIp === '127.0.0.1' || boundIp === '::1'
  const usableBoundIp = boundIp && !localhostOnly && boundIp !== '0.0.0.0' && boundIp !== '::' ? boundIp : ''
  const connectionHost = usableBoundIp || network?.addresses[0]?.address || ''
  const connectionAddress = selected && connectionHost
    ? serverAddress(connectionHost, selected.properties['server-port'])
    : ''
  const filtered = useMemo(() => {
    const text = query.trim().toLowerCase()
    return text
      ? servers.filter((server) => `${server.displayName} ${server.versionId} ${server.core}`.toLowerCase().includes(text))
      : servers
  }, [servers, query])

  async function refresh(): Promise<void> {
    setLoading(true)
    try {
      const list = await api.listServers()
      setServers(list)
      setSelectedId((prev) => prev && list.some((server) => server.id === prev) ? prev : list[0]?.id ?? null)
      const entries = await Promise.all(list.map(async (server) => [server.id, await api.isServerCoreReady(server.id)] as const))
      setReady(Object.fromEntries(entries))
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setLoading(false)
    }
  }

  async function refreshNetwork(): Promise<void> {
    setNetworkLoading(true)
    try {
      setNetwork(await api.getServerNetworkInfo())
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setNetworkLoading(false)
    }
  }

  useEffect(() => {
    if (createSignal > 0) setCreateOpen(true)
  }, [createSignal])

  useEffect(() => {
    void refresh()
    void refreshNetwork()
    api.runningServers().then((ids) => {
      setStatuses((prev) => {
        const next = { ...prev }
        for (const id of ids) next[id] = { serverId: id, state: 'running' }
        return next
      })
    }).catch(() => {})
    const offLog = api.onServerLog((event) => {
      setLogs((prev) => {
        const current = prev[event.serverId] ?? []
        return { ...prev, [event.serverId]: [...current.slice(-1199), event.line] }
      })
    })
    const offStatus = api.onServerStatus((status) => {
      setStatuses((prev) => ({ ...prev, [status.serverId]: status }))
      if (status.state === 'running' || status.state === 'stopped' || status.state === 'error') {
        setProgress((prev) => {
          const next = { ...prev }
          delete next[status.serverId]
          return next
        })
      }
      if (status.state === 'error' && status.message) toast(status.message, 'error')
    })
    const offProgress = api.onServerProgress((info) => setProgress((prev) => ({ ...prev, [info.serverId]: info })))
    return () => {
      offLog()
      offStatus()
      offProgress()
    }
  }, [])

  useEffect(() => {
    if (!selectedId) return
    api.getServerLogs(selectedId).then((lines) => {
      setLogs((prev) => prev[selectedId] ? prev : { ...prev, [selectedId]: lines })
    }).catch(() => {})
  }, [selectedId])

  useEffect(() => {
    if (consoleRef.current) consoleRef.current.scrollTop = consoleRef.current.scrollHeight
  }, [selectedLogs])

  function openEditor(server: LocalServer, tab: 'content' | 'settings'): void {
    setEditorTab(tab)
    setEditingId(server.id)
  }

  async function launch(server: LocalServer): Promise<void> {
    if (!ready[server.id]) {
      openEditor(server, 'settings')
      return
    }
    if (!server.eulaAccepted) {
      openEditor(server, 'settings')
      toast('Примите Minecraft EULA в настройках сервера.', 'info')
      return
    }
    try {
      void api.startServer(server.id).catch((e) => toast(errText(e), 'error'))
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  async function stop(server: LocalServer): Promise<void> {
    try {
      await api.stopServer(server.id)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  async function remove(server: LocalServer): Promise<void> {
    if (!window.confirm(`Удалить сервер «${server.displayName}» вместе с мирами и файлами?`)) return
    try {
      setServers(await api.deleteServer(server.id))
      setSelectedId((prev) => prev === server.id ? null : prev)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  async function sendCommand(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (!selected || !command.trim()) return
    try {
      await api.sendServerCommand(selected.id, command)
      setCommand('')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  async function copyAddress(address = connectionAddress): Promise<void> {
    if (!address) {
      toast('Сетевой IPv4-адрес не найден. Проверьте Wi-Fi или Ethernet.', 'error')
      return
    }
    try {
      await api.copyText(address)
      toast(`Скопировано: ${address}`, 'success')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  async function allowNetworkAccess(): Promise<void> {
    if (!selected || selectedRunning) return
    try {
      const updated = await api.updateServer(selected.id, { properties: { ...selected.properties, 'server-ip': '' } })
      setServers((prev) => prev.map((server) => server.id === updated.id ? updated : server))
      toast('Теперь сервер принимает подключения через сетевые адаптеры.', 'success')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  const selectedProgress = selected ? progress[selected.id] : undefined

  return (
    <div className="screen servers-screen">
      <SectionTitle
        action={<Button onClick={() => setCreateOpen(true)}><span className="btn-ic"><IconPlus size={15} /></span>Создать локальный сервер</Button>}
      >
        Локальные серверы
      </SectionTitle>

      {loading ? (
        <Spinner label="Загрузка серверов…" />
      ) : !selected ? (
        <EmptyState
          title="Локальных серверов пока нет"
          text="Создайте сервер на этом компьютере: Vanilla, Paper, Purpur, Fabric, Forge, NeoForge или Quilt."
          action={<Button onClick={() => setCreateOpen(true)}><span className="btn-ic"><IconPlus size={15} /></span>Создать сервер</Button>}
        />
      ) : (
        <>
          <div className="hero server-hero" style={heroStyle(selected.core)}>
            <div className="hero-cover"><IconServer size={46} /></div>
            <div className="hero-info">
              <h1 className="hero-title">{selected.displayName}</h1>
              <div className="instance-tags">
                <Badge tone="accent">{coreLabel(selected.core)}</Badge>
                <Badge>{selected.versionId}</Badge>
                {selected.coreBuild && <Badge>build {selected.coreBuild}</Badge>}
                <Badge tone={selectedRunning ? 'green' : selectedStatus?.state === 'error' ? 'warn' : 'neutral'}>
                  {stateLabels[selectedStatus?.state ?? 'stopped']}
                </Badge>
              </div>
              <div className="muted small hero-meta">
                Адрес для игроков: {connectionAddress || (localhostOnly ? 'только localhost' : 'не найден')}
                {' '}· Запускался: {formatDate(selected.lastPlayed)}
              </div>
            </div>
            <div className="hero-actions">
              {selectedStatus?.state === 'starting' ? (
                <button className="play-big" disabled><IconServer size={18} /> Запускается…</button>
              ) : selectedRunning ? (
                <button className="play-big stop" disabled={selectedStatus?.state === 'stopping'} onClick={() => stop(selected)}>
                  <IconStop size={18} /> {selectedStatus?.state === 'stopping' ? 'Останавливается…' : 'Остановить'}
                </button>
              ) : !ready[selected.id] ? (
                <button className="play-big" onClick={() => openEditor(selected, 'settings')}><IconServer size={18} /> Установить ядро</button>
              ) : !selected.eulaAccepted ? (
                <button className="play-big" onClick={() => openEditor(selected, 'settings')}><IconServer size={18} /> Принять EULA</button>
              ) : (
                <button className="play-big" onClick={() => launch(selected)}><IconPlay size={18} /> Запустить</button>
              )}
              <div className="hero-icons">
                <button className="icon-btn" title="Настроить" onClick={() => openEditor(selected, 'settings')}><IconEdit size={16} /></button>
                <button className="icon-btn" title="Скопировать адрес для игроков" disabled={!connectionAddress} onClick={() => copyAddress()}><IconCopy size={16} /></button>
                <button className="icon-btn" title="Папка сервера" onClick={() => api.openServerFolder(selected.id)}><IconFolder size={16} /></button>
                <button className="icon-btn danger" title="Удалить" onClick={() => remove(selected)}><IconTrash size={16} /></button>
              </div>
            </div>
          </div>

          <div className="card server-network-panel">
            <div className="server-section-head">
              <div className="server-network-title">
                <span className="server-network-icon"><IconUsers size={19} /></span>
                <div>
                  <h3>Подключение игроков</h3>
                  <p className="muted small">Сервер открыт для сети, когда поле server-ip пустое.</p>
                </div>
              </div>
              <Button variant="ghost" disabled={networkLoading} onClick={refreshNetwork}>
                <span className="btn-ic"><IconRefresh size={14} /></span>Обновить адреса
              </Button>
            </div>

            {localhostOnly && (
              <div className="server-network-warning">
                <div>
                  <strong>Сейчас доступен только с этого компьютера</strong>
                  <p className="muted small">В server.properties указан {boundIp}. Другие игроки не смогут подключиться.</p>
                </div>
                <Button disabled={selectedRunning} onClick={allowNetworkAccess}>Разрешить подключения из сети</Button>
              </div>
            )}

            <div className="server-network-grid">
              <section className="server-address-card">
                <div className="server-address-label"><IconUsers size={15} /> В одной Wi-Fi или локальной сети</div>
                {connectionAddress ? (
                  <>
                    <div className="server-address-value">
                      <code>{connectionAddress}</code>
                      <Button onClick={() => copyAddress()}><span className="btn-ic"><IconCopy size={14} /></span>Копировать</Button>
                    </div>
                    {!usableBoundIp && network && network.addresses.length > 1 && (
                      <div className="server-address-alternatives">
                        <span className="muted small">Другие сетевые адаптеры:</span>
                        {network.addresses.slice(1).map((entry) => (
                          <button key={`${entry.name}-${entry.address}`} className="server-address-chip" title={`Скопировать ${entry.address}:${selected.properties['server-port']}`} onClick={() => copyAddress(serverAddress(entry.address, selected.properties['server-port']))}>
                            <span>{entry.name}</span>
                            <code>{serverAddress(entry.address, selected.properties['server-port'])}</code>
                            <IconCopy size={13} />
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <p className="muted small">{networkLoading ? 'Определяем сетевые адреса…' : 'IPv4-адрес не найден. Подключите Wi-Fi, Ethernet или VPN и обновите список.'}</p>
                )}
                <p className="muted small">Друг открывает «Сетевая игра» → «Прямое подключение» и вводит этот адрес.</p>
              </section>

              <section className="server-address-card">
                <div className="server-address-label"><IconGlobe size={15} /> Через интернет</div>
                <ol className="server-network-steps">
                  <li>Запустите сервер и дождитесь строки <code>Done</code> в консоли.</li>
                  <li>В настройках роутера пробросьте TCP-порт <strong>{selected.properties['server-port']}</strong> на локальный адрес <strong>{connectionHost || 'этого компьютера'}</strong>.</li>
                  <li>Разрешите Java или PlaceLauncher в брандмауэре Windows для частной сети.</li>
                  <li>Отправьте другу ваш внешний IP и порт: <strong>ВНЕШНИЙ_IP:{selected.properties['server-port']}</strong>. Внешний IP обычно виден в кабинете провайдера или на странице роутера.</li>
                </ol>
                <p className="muted small">Если провайдер использует CGNAT, проброс порта может не работать. Тогда подойдёт Radmin VPN, Hamachi или другая программа виртуальной сети — используйте её адрес.</p>
              </section>
            </div>

            <div className="server-network-notes">
              {selected.properties['online-mode'] ? (
                <span>Проверка лицензии включена: друзьям нужны лицензионные аккаунты Minecraft.</span>
              ) : (
                <span>Проверка лицензии выключена: сервер допускает подключения без лицензионного аккаунта.</span>
              )}
              {selected.properties['white-list'] && <span>Белый список включён: добавьте ник друга командой whitelist add Ник.</span>}
              {(selected.core === 'fabric' || selected.core === 'forge' || selected.core === 'neoforge' || selected.core === 'quilt') && (
                <span>У друга должна быть та же версия Minecraft, загрузчик и моды.</span>
              )}
            </div>
          </div>

          <div className="card launch-panel server-console-panel">
            <div className="launch-head">
              <strong>Консоль: {selected.displayName}</strong>
              {(selectedStatus?.state === 'running' || selectedStatus?.state === 'stopping') && (
                <Button variant="danger" disabled={selectedStatus.state === 'stopping'} onClick={() => stop(selected)}>
                  {selectedStatus.state === 'stopping' ? 'Останавливается…' : 'Остановить'}
                </Button>
              )}
            </div>
            {selectedProgress && <Progress value={selectedProgress.done} max={selectedProgress.total || 1} label={selectedProgress.phase} />}
            {selectedStatus?.state === 'error' && selectedStatus.message && <p className="server-error">{selectedStatus.message}</p>}
            <div className="console server-console" ref={consoleRef}>
              {selectedLogs.length === 0 ? (
                <div className="console-line">Консоль пока пуста. Запустите сервер, чтобы увидеть его журнал.</div>
              ) : selectedLogs.map((line, index) => <div key={index} className="console-line">{line}</div>)}
            </div>
            {selectedStatus?.state === 'running' && (
              <form className="server-command-row" onSubmit={sendCommand}>
                <TextInput value={command} onChange={(e) => setCommand(e.target.value)} placeholder="Команда, например: say Привет" />
                <Button type="submit" disabled={!command.trim()}>Отправить</Button>
              </form>
            )}
          </div>

          <div className="grid-head">
            <h3>Все серверы</h3>
            <div className="grid-head-right">
              <div className="instance-search">
                <IconSearch size={14} />
                <input className="input" placeholder="Поиск серверов…" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <span className="muted small">{filtered.length}</span>
            </div>
          </div>
          <div className="instance-grid">
            {filtered.map((server) => {
              const status = statuses[server.id]
              const running = activeState(status?.state)
              const transitioning = status?.state === 'starting' || status?.state === 'stopping'
              return (
                <div
                  key={server.id}
                  className={`instance-card server-card ${selected.id === server.id ? 'selected' : ''}`}
                  onClick={() => setSelectedId(server.id)}
                >
                  <div className="card-cover" style={heroStyle(server.core)}>
                    <IconServer size={30} />
                    <button
                      className="card-play"
                      title={transitioning ? stateLabels[status?.state ?? 'stopped'] : running ? 'Остановить' : 'Запустить'}
                      disabled={transitioning}
                      onClick={(event) => {
                        event.stopPropagation()
                        if (running) void stop(server)
                        else void launch(server)
                      }}
                    >
                      {running ? <IconStop size={15} /> : <IconPlay size={15} />}
                    </button>
                  </div>
                  <div className="card-body">
                    <strong className="card-title">{server.displayName}</strong>
                    <div className="instance-tags">
                      <Badge tone="accent">{coreLabel(server.core)}</Badge>
                      <Badge>{server.versionId}</Badge>
                      <Badge tone={running ? 'green' : status?.state === 'error' ? 'warn' : 'neutral'}>{stateLabels[status?.state ?? 'stopped']}</Badge>
                    </div>
                    <div className="muted small card-meta">Порт {server.properties['server-port']} · {formatDate(server.lastPlayed)}</div>
                  </div>
                  <div className="card-actions">
                    <button className="icon-btn" title="Содержимое" onClick={(event) => { event.stopPropagation(); openEditor(server, 'content') }}><IconServer size={14} /></button>
                    <button className="icon-btn" title="Настройки" onClick={(event) => { event.stopPropagation(); openEditor(server, 'settings') }}><IconEdit size={14} /></button>
                    <button className="icon-btn" title="Папка сервера" onClick={(event) => { event.stopPropagation(); void api.openServerFolder(server.id) }}><IconFolder size={14} /></button>
                    <button className="icon-btn danger" title="Удалить" onClick={(event) => { event.stopPropagation(); void remove(server) }}><IconTrash size={14} /></button>
                  </div>
                </div>
              )
            })}
          </div>
          {filtered.length === 0 && <EmptyState title="Ничего не найдено" text={`По запросу «${query}» серверов нет.`} />}
        </>
      )}

      <CreateServerModal open={createOpen} onClose={() => setCreateOpen(false)} onCreated={refresh} />
      <ServerEditorModal
        server={editing}
        running={editing ? activeState(statuses[editing.id]?.state) : false}
        initialTab={editorTab}
        onClose={() => setEditingId(null)}
        onChanged={refresh}
      />
    </div>
  )
}
