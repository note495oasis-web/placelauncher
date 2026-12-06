import { useEffect, useRef, useState } from 'react'
import { api, errText } from '../lib'
import { useToast } from './toast'
import { Button, Field, Modal, Progress, Select, TextInput } from './ui'
import { SERVER_CORE_OPTIONS, serverContent } from './serverMeta'

export default function CreateServerModal({
  open,
  onClose,
  onCreated
}: {
  open: boolean
  onClose: () => void
  onCreated: () => void
}): JSX.Element {
  const toast = useToast()
  const [versions, setVersions] = useState<{ id: string; type: string }[]>([])
  const [displayName, setDisplayName] = useState('')
  const [version, setVersion] = useState('')
  const [core, setCore] = useState<ServerCore>('paper')
  const [memoryMb, setMemoryMb] = useState(4096)
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState<LocalServer | null>(null)
  const [progress, setProgress] = useState<ServerProgress | null>(null)
  const [installLogs, setInstallLogs] = useState<string[]>([])
  const targetRef = useRef<string | null>(null)

  useEffect(() => {
    if (!open) return
    setCreated(null)
    setProgress(null)
    setInstallLogs([])
    setDisplayName('')
    setCore('paper')
    setMemoryMb(4096)
    api.listVersions()
      .then((result) => {
        setVersions(result.versions)
        setVersion(result.latest.release)
      })
      .catch((e) => toast(errText(e), 'error'))
  }, [open])

  useEffect(() => {
    if (!open) return
    const offProgress = api.onServerProgress((info) => {
      if (info.serverId === targetRef.current) setProgress(info)
    })
    const offLog = api.onServerInstallLog((event) => {
      if (event.serverId !== targetRef.current) return
      setInstallLogs((prev) => [...prev.slice(-199), event.line])
    })
    return () => {
      offProgress()
      offLog()
    }
  }, [open])

  async function create(): Promise<void> {
    if (!displayName.trim() || !version) {
      toast('Укажите название и версию Minecraft.', 'error')
      return
    }
    setBusy(true)
    setInstallLogs([])
    setProgress({ serverId: '', phase: 'Создание папки сервера', done: 0, total: 1 })
    try {
      const server = created ?? await api.createServer({ displayName: displayName.trim(), versionId: version, core, memoryMb })
      if (!created) {
        setCreated(server)
        targetRef.current = server.id
        onCreated()
      }
      setProgress({ serverId: server.id, phase: 'Подготовка установки', done: 0, total: 1 })
      await api.installServerCore(server.id)
      toast(`Сервер «${server.displayName}» создан. Примите EULA в его настройках.`, 'success')
      targetRef.current = null
      onCreated()
      onClose()
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  const content = serverContent(core)
  const selectedCore = SERVER_CORE_OPTIONS.find((item) => item.value === core)

  return (
    <Modal open={open} title="Создать локальный сервер" onClose={onClose} wide locked={busy}>
      <div className="grid-2">
        <Field label="Название сервера">
          <TextInput value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Мой сервер" disabled={busy} />
        </Field>
        <Field label="Версия Minecraft" hint="Доступны все официальные версии, включая старые и снапшоты">
          <Select value={version} onChange={(e) => setVersion(e.target.value)} disabled={busy}>
            {versions.map((item) => (
              <option key={item.id} value={item.id}>{item.id}{item.type !== 'release' ? ` (${item.type})` : ''}</option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Ядро сервера" hint={selectedCore?.hint}>
        <Select value={core} onChange={(e) => setCore(e.target.value as ServerCore)} disabled={busy || !!created}>
          {SERVER_CORE_OPTIONS.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </Select>
      </Field>
      <p className="muted small">
        {content.dir === 'plugins' ? 'Paper и Purpur используют плагины.' : `${selectedCore?.label} использует моды.`}
        {' '}Ядро установится автоматически с проверкой контрольных сумм, где они доступны.
      </p>
      <Field label={`Память: ${(memoryMb / 1024).toFixed(1)} ГБ`} hint="Выделяется только во время работы сервера">
        <input
          className="range"
          type="range"
          min={1024}
          max={16384}
          step={512}
          value={memoryMb}
          disabled={busy || !!created}
          onChange={(e) => setMemoryMb(Number(e.target.value))}
        />
      </Field>
      {created && !busy && (
        <p className="muted small">Папка сервера уже создана. Можно закрыть окно и повторить установку ядра в настройках сервера.</p>
      )}
      {progress && <Progress value={progress.done} max={progress.total || 1} label={progress.phase} />}
      {installLogs.length > 0 && (
        <div className="console server-install-console">
          {installLogs.map((line, index) => <div key={index} className="console-line">{line}</div>)}
        </div>
      )}
      <div className="btn-row">
        <Button onClick={create} disabled={busy || !version}>
          {busy ? 'Установка…' : created ? 'Повторить установку ядра' : 'Создать сервер'}
        </Button>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Закрыть</Button>
      </div>
    </Modal>
  )
}
