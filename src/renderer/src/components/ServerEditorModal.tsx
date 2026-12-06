import { useEffect, useRef, useState } from 'react'
import { api, errText } from '../lib'
import { useToast } from './toast'
import { Badge, Button, Field, Modal, Progress, Select, TextInput, Toggle } from './ui'
import { IconFolder, IconRefresh } from './Icons'
import ModPicker from './ModPicker'
import { coreLabel, serverContent } from './serverMeta'

type EditorTab = 'content' | 'settings'

interface SettingsForm {
  displayName: string
  memoryMb: number
  port: string
  maxPlayers: string
  motd: string
  difficulty: string
  gamemode: string
  javaMajor: string
  javaArgs: string
  onlineMode: boolean
  pvp: boolean
  whiteList: boolean
  allowFlight: boolean
  commandBlocks: boolean
}

export default function ServerEditorModal({
  server,
  running,
  initialTab = 'content',
  onClose,
  onChanged
}: {
  server: LocalServer | null
  running: boolean
  initialTab?: EditorTab
  onClose: () => void
  onChanged: () => void
}): JSX.Element {
  const toast = useToast()
  const [tab, setTab] = useState<EditorTab>('content')
  const [installed, setInstalled] = useState<string[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [installProgress, setInstallProgress] = useState<ServerProgress | null>(null)
  const [installLogs, setInstallLogs] = useState<string[]>([])
  const [eulaChecked, setEulaChecked] = useState(false)
  const [form, setForm] = useState<SettingsForm>({
    displayName: '', memoryMb: 4096, port: '25565', maxPlayers: '20', motd: '',
    difficulty: 'normal', gamemode: 'survival', javaMajor: '', javaArgs: '',
    onlineMode: true, pvp: true, whiteList: false, allowFlight: false, commandBlocks: false
  })
  const targetRef = useRef<string | null>(null)

  useEffect(() => {
    if (!server) return
    targetRef.current = server.id
    setTab(initialTab)
    setEulaChecked(false)
    setInstallLogs([])
    setInstallProgress(null)
    const p = server.properties
    setForm({
      displayName: server.displayName,
      memoryMb: server.memoryMb,
      port: String(p['server-port']),
      maxPlayers: String(p['max-players']),
      motd: p.motd,
      difficulty: p.difficulty,
      gamemode: p.gamemode,
      javaMajor: server.javaMajor ? String(server.javaMajor) : '',
      javaArgs: server.javaArgs ?? '',
      onlineMode: p['online-mode'],
      pvp: p.pvp,
      whiteList: p['white-list'],
      allowFlight: p['allow-flight'],
      commandBlocks: p['enable-command-block']
    })
    void refreshContent(server.id)
  }, [server?.id, initialTab])

  useEffect(() => {
    if (!server) return
    const offProgress = api.onServerProgress((info) => {
      if (info.serverId === targetRef.current) setInstallProgress(info)
    })
    const offLog = api.onServerInstallLog((event) => {
      if (event.serverId !== targetRef.current) return
      setInstallLogs((prev) => [...prev.slice(-199), event.line])
    })
    return () => {
      offProgress()
      offLog()
    }
  }, [server?.id])

  const content = server ? serverContent(server.core) : null

  async function refreshContent(id: string): Promise<void> {
    const current = getServerForContent(id)
    if (!current) return
    try {
      setInstalled(await api.listServerContent(id, serverContent(current.core).dir))
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  function getServerForContent(id: string): LocalServer | null {
    return server?.id === id ? server : null
  }

  async function install(project: ModProject, file: ModFile, source: 'modrinth' | 'curseforge'): Promise<void> {
    if (!server || !content) return
    setBusyId(file.id)
    try {
      setInstalled(await api.installServerContent(server.id, source, project.id, {
        url: file.url,
        filename: file.filename,
        size: file.size
      }, content.dir))
      toast(`Установлено: ${file.filename}`, 'success')
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusyId(null)
    }
  }

  async function remove(filename: string): Promise<void> {
    if (!server || !content) return
    try {
      setInstalled(await api.removeServerContent(server.id, content.dir, filename))
      toast(`Удалено: ${filename}`, 'success')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  async function save(): Promise<void> {
    if (!server) return
    const port = Number(form.port)
    const maxPlayers = Number(form.maxPlayers)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      toast('Порт должен быть от 1 до 65535.', 'error')
      return
    }
    if (!Number.isInteger(maxPlayers) || maxPlayers < 1 || maxPlayers > 1000) {
      toast('Количество игроков должно быть от 1 до 1000.', 'error')
      return
    }
    setSaving(true)
    try {
      await api.updateServer(server.id, {
        displayName: form.displayName,
        memoryMb: form.memoryMb,
        javaMajor: form.javaMajor ? Number(form.javaMajor) : undefined,
        javaArgs: form.javaArgs,
        properties: {
          ...server.properties,
          'server-port': port,
          'max-players': maxPlayers,
          motd: form.motd,
          difficulty: form.difficulty,
          gamemode: form.gamemode,
          'online-mode': form.onlineMode,
          pvp: form.pvp,
          'white-list': form.whiteList,
          'allow-flight': form.allowFlight,
          'enable-command-block': form.commandBlocks
        }
      })
      toast('Настройки сервера сохранены.', 'success')
      onChanged()
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function installCore(): Promise<void> {
    if (!server) return
    setInstalling(true)
    setInstallLogs([])
    setInstallProgress({ serverId: server.id, phase: 'Подготовка', done: 0, total: 1 })
    try {
      await api.installServerCore(server.id)
      toast('Ядро сервера установлено.', 'success')
      onChanged()
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setInstalling(false)
      setInstallProgress(null)
    }
  }

  async function acceptEula(): Promise<void> {
    if (!server || !eulaChecked) return
    try {
      await api.acceptServerEula(server.id)
      setEulaChecked(false)
      toast('Minecraft EULA принята.', 'success')
      onChanged()
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  return (
    <Modal open={!!server} title={`Настройки сервера: ${server?.displayName ?? ''}`} onClose={onClose} wide locked={installing}>
      {server && content && (
        <>
          <div className="editor-tabs">
            <button className={`editor-tab ${tab === 'content' ? 'active' : ''}`} onClick={() => setTab('content')}>{content.label}</button>
            <button className={`editor-tab ${tab === 'settings' ? 'active' : ''}`} onClick={() => setTab('settings')}>Настройки</button>
            <Badge tone="accent">{coreLabel(server.core)} {server.versionId}</Badge>
          </div>

          {tab === 'content' && (
            <>
              <div className="installed-block">
                <div className="picker-head">
                  <h3 className="grid-head-title">Установлено ({installed.length})</h3>
                  <Button variant="ghost" onClick={() => refreshContent(server.id)}><span className="btn-ic"><IconRefresh size={14} /></span>Обновить</Button>
                </div>
                {running && <p className="muted small">Остановите сервер, чтобы добавлять или удалять {content.label.toLowerCase()}.</p>}
                {installed.length === 0 ? (
                  <p className="muted small">Пока пусто.</p>
                ) : (
                  <div className="installed-list">
                    {installed.map((filename) => (
                      <div key={filename} className="installed-row">
                        <span className="installed-name">{filename}</span>
                        <Button variant="ghost" disabled={running} onClick={() => remove(filename)}>Удалить</Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {!running && (
                <>
                  <div className="section-title"><h2>Добавить {content.label.toLowerCase()}</h2></div>
                  <ModPicker
                    gameVersion={server.versionId}
                    loader={content.loader}
                    projectType={content.projectType}
                    searchPlaceholder={`Поиск ${content.label.toLowerCase()}…`}
                    actionLabel="Установить"
                    busyId={busyId}
                    onPick={install}
                  />
                </>
              )}
            </>
          )}

          {tab === 'settings' && (
            <>
              <div className="server-settings-grid">
                <Field label="Название сервера">
                  <TextInput value={form.displayName} maxLength={64} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
                </Field>
                <Field label="Порт" hint="Другие игроки подключаются к IP компьютера и этому порту">
                  <TextInput type="number" min={1} max={65535} value={form.port} onChange={(e) => setForm({ ...form, port: e.target.value })} />
                </Field>
                <Field label="Максимум игроков">
                  <TextInput type="number" min={1} max={1000} value={form.maxPlayers} onChange={(e) => setForm({ ...form, maxPlayers: e.target.value })} />
                </Field>
                <Field label="Сложность">
                  <Select value={form.difficulty} onChange={(e) => setForm({ ...form, difficulty: e.target.value })}>
                    <option value="peaceful">Мирная</option>
                    <option value="easy">Лёгкая</option>
                    <option value="normal">Обычная</option>
                    <option value="hard">Сложная</option>
                  </Select>
                </Field>
                <Field label="Игровой режим">
                  <Select value={form.gamemode} onChange={(e) => setForm({ ...form, gamemode: e.target.value })}>
                    <option value="survival">Выживание</option>
                    <option value="creative">Творческий</option>
                    <option value="adventure">Приключение</option>
                    <option value="spectator">Наблюдатель</option>
                  </Select>
                </Field>
                <Field label="Версия Java" hint="Пусто = автоматически; для новых Minecraft может требоваться Java 21 или 25">
                  <TextInput type="number" min={8} max={30} value={form.javaMajor} onChange={(e) => setForm({ ...form, javaMajor: e.target.value })} placeholder="Автоматически" />
                </Field>
              </div>
              <Field label="MOTD" hint="Описание сервера в списке multiplayer">
                <TextInput value={form.motd} maxLength={512} onChange={(e) => setForm({ ...form, motd: e.target.value })} />
              </Field>
              <Field label={`Память: ${(form.memoryMb / 1024).toFixed(1)} ГБ`}>
                <input
                  className="range"
                  type="range"
                  min={1024}
                  max={16384}
                  step={512}
                  value={form.memoryMb}
                  onChange={(e) => setForm({ ...form, memoryMb: Number(e.target.value) })}
                />
              </Field>
              <Field label="Дополнительные аргументы JVM" hint="Например -XX:+UseG1GC">
                <TextInput value={form.javaArgs} onChange={(e) => setForm({ ...form, javaArgs: e.target.value })} />
              </Field>
              <div className="server-toggle-grid">
                <Toggle checked={form.onlineMode} onChange={(value) => setForm({ ...form, onlineMode: value })} label="Проверка лицензии" hint="Лицензионные аккаунты Minecraft" />
                <Toggle checked={form.pvp} onChange={(value) => setForm({ ...form, pvp: value })} label="PvP" />
                <Toggle checked={form.whiteList} onChange={(value) => setForm({ ...form, whiteList: value })} label="Белый список" hint="Добавляйте ники командой whitelist add" />
                <Toggle checked={form.allowFlight} onChange={(value) => setForm({ ...form, allowFlight: value })} label="Разрешить полёт" />
                <Toggle checked={form.commandBlocks} onChange={(value) => setForm({ ...form, commandBlocks: value })} label="Командные блоки" />
              </div>

              <div className="server-card-section">
                <div className="server-section-head">
                  <div>
                    <h3>Minecraft EULA</h3>
                    <p className="muted small">Запуск сервера возможен только после явного принятия лицензии.</p>
                  </div>
                  {server.eulaAccepted ? <Badge tone="green">Принята</Badge> : <Badge tone="warn">Не принята</Badge>}
                </div>
                {!server.eulaAccepted && (
                  <div className="eula-box">
                    <Toggle checked={eulaChecked} onChange={setEulaChecked} label="Я прочитал(а) и принимаю Minecraft EULA" />
                    <div className="btn-row">
                      <Button disabled={!eulaChecked} onClick={acceptEula}>Принять EULA</Button>
                      <Button variant="ghost" onClick={() => window.launcher.copyText('https://www.minecraft.net/eula')}>Скопировать ссылку</Button>
                    </div>
                  </div>
                )}
              </div>

              <div className="server-card-section">
                <div className="server-section-head">
                  <div>
                    <h3>Ядро {coreLabel(server.core)}</h3>
                    <p className="muted small">
                      {server.coreVersion ? `Версия ${server.coreVersion}${server.coreBuild ? ` · сборка ${server.coreBuild}` : ''}` : 'Ещё не установлено'}
                    </p>
                  </div>
                  <Badge tone={server.jarPath || server.launchArgsFile ? 'green' : 'warn'}>
                    {server.jarPath || server.launchArgsFile ? 'Установлено' : 'Требуется установка'}
                  </Badge>
                </div>
                {installProgress && <Progress value={installProgress.done} max={installProgress.total || 1} label={installProgress.phase} />}
                {installLogs.length > 0 && (
                  <div className="console server-install-console">
                    {installLogs.map((line, index) => <div key={index} className="console-line">{line}</div>)}
                  </div>
                )}
                <div className="btn-row">
                  <Button onClick={installCore} disabled={installing || running}>
                    {installing ? 'Установка…' : server.installedAt ? 'Обновить ядро' : 'Установить ядро'}
                  </Button>
                  <Button variant="ghost" onClick={() => api.openServerFolder(server.id)}><span className="btn-ic"><IconFolder size={14} /></span>Папка сервера</Button>
                </div>
              </div>

              <div className="btn-row">
                <Button onClick={save} disabled={saving}>{saving ? 'Сохранение…' : 'Сохранить настройки'}</Button>
              </div>
            </>
          )}
        </>
      )}
    </Modal>
  )
}
