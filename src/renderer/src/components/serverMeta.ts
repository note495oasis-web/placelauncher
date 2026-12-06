export const SERVER_CORE_OPTIONS: { value: ServerCore; label: string; hint: string }[] = [
  { value: 'vanilla', label: 'Vanilla', hint: 'Официальный сервер без модов и плагинов' },
  { value: 'paper', label: 'Paper', hint: 'Быстрый сервер с поддержкой плагинов' },
  { value: 'purpur', label: 'Purpur', hint: 'Paper с дополнительными настройками и плагинами' },
  { value: 'fabric', label: 'Fabric', hint: 'Лёгкий загрузчик модов' },
  { value: 'forge', label: 'Forge', hint: 'Сервер для модов Forge' },
  { value: 'neoforge', label: 'NeoForge', hint: 'Сервер для модов NeoForge' },
  { value: 'quilt', label: 'Quilt', hint: 'Сервер для модов Quilt' }
]

export function coreLabel(core: ServerCore): string {
  return SERVER_CORE_OPTIONS.find((item) => item.value === core)?.label ?? core
}

export function coreHue(core: ServerCore): number {
  const hues: Record<ServerCore, number> = {
    vanilla: 105,
    paper: 145,
    purpur: 275,
    fabric: 195,
    forge: 35,
    neoforge: 15,
    quilt: 225
  }
  return hues[core]
}

export function serverContent(core: ServerCore): { dir: 'plugins' | 'mods'; label: string; projectType: 'plugin' | 'mod'; loader?: string } {
  return core === 'paper' || core === 'purpur'
    ? { dir: 'plugins', label: 'Плагины', projectType: 'plugin' }
    : { dir: 'mods', label: 'Моды', projectType: 'mod', loader: core }
}
