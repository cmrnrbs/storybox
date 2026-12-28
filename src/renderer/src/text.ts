import type { AccountKind, Activity, StopReason, Task } from '../../shared/types'

export const STOPPED: Record<StopReason, { title: string; body: string }> = {
  login: { title: 'Instagram oturumun kapanmış', body: 'Taramaya devam etmek için yeniden giriş yap.' },
  challenge: { title: 'Instagram doğrulama istiyor', body: 'Instagram uygulamasını aç, isteneni tamamla, sonra buradan devam et.' },
  limit: { title: 'Instagram istekleri sınırladı', body: 'Hesabını korumak için tarama durdu. Bugün bekle, yarın devam et.' },
  blocked: { title: 'Instagram isteği reddetti', body: 'Tarama durdu. Birkaç saat bekleyip devam et.' },
  network: { title: 'Instagram’a ulaşılamadı', body: 'Bağlantı gelince kendiliğinden yeniden denenecek.' },
  engine: { title: 'Instagram’ın yanıtı anlaşılamadı', body: 'Instagram bir şeyi değiştirmiş olabilir. İndirme motorunu güncellemeyi dene.' },
  disk: { title: 'Dosyalar kaydedilemedi', body: 'Disk alanını ve arşiv klasörünün yerinde olduğunu kontrol et.' },
  crash: { title: 'İndirme motoru kapandı', body: 'Devam et’e bas. Yine olursa motoru güncelle.' },
  cancelled: { title: 'Yarıda kesildi', body: '' }
}

export const KIND: Record<AccountKind, string> = {
  personal: 'Kişisel', creator: 'İçerik üretici', business: 'İşletme', unknown: 'Türü okunuyor'
}

export const TASK: Record<Task, string> = {
  people: 'Takip listen alınıyor', types: 'Hesap türleri okunuyor', stories: 'Hikâyeler taranıyor', posts: 'Paylaşımlar taranıyor',
  browse: 'Eski paylaşımlar listeleniyor', older: 'Eski paylaşımlar iniyor'
}
export const TASK_NAME: Record<Task, string> = {
  people: 'Takip listesi', types: 'Hesap türleri', stories: 'Hikâyeler', posts: 'Paylaşımlar', browse: 'Eski paylaşım listesi', older: 'Eski paylaşımlar'
}

const number = new Intl.NumberFormat('tr')
export const count = (n: number) => number.format(n)
export const compact = (n: number) => new Intl.NumberFormat('tr', { notation: 'compact', maximumFractionDigits: 1 }).format(n)

export const progress = (a: Activity) => {
  const unit = a.task === 'browse' || a.task === 'older' ? 'paylaşım' : 'kişi'
  return a.total === null ? (a.done ? `${count(a.done)} ${unit}` : '') : `${count(Math.min(a.done, a.total))} / ${count(a.total)} ${unit}`
}

/** Bir istek 12 paylaşım getirir; saatte en çok 60 istek yapılır. */
export function olderMinutes(posts: number) {
  const pages = Math.ceil(posts / 12)
  const hours = Math.floor(Math.max(0, pages - 1) / 60)
  return Math.max(1, hours * 60 + Math.round(((pages - hours * 60) * 10.5) / 60))
}

export function size(bytes: number) {
  const units = ['bayt', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (bytes >= 1000 && i < units.length - 1) (bytes /= 1000), i++
  return `${new Intl.NumberFormat('tr', { maximumFractionDigits: bytes < 10 && i > 1 ? 1 : 0 }).format(bytes)} ${units[i]}`
}

const date = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat('tr', options)
  return (seconds: number) => format.format(seconds * 1000)
}
export const clock = date({ hour: '2-digit', minute: '2-digit' })
export const longDate = date({ day: 'numeric', month: 'long', year: 'numeric' })
export const monthYear = date({ month: 'long', year: 'numeric' })
export const weekday = date({ weekday: 'long' })
export const dayMonth = date({ day: 'numeric', month: 'long' })

const dayIndex = (seconds: number) => Math.round(new Date(seconds * 1000).setHours(12, 0, 0, 0) / 86400_000)

/** "12 dk önce", "dün 21:40", "28 Aralık 2026" */
export function ago(seconds: number) {
  const diff = Date.now() / 1000 - seconds
  const days = dayIndex(Date.now() / 1000) - dayIndex(seconds)
  if (diff < 60) return 'az önce'
  if (diff < 3600) return `${Math.floor(diff / 60)} dk önce`
  if (days === 0) return `${Math.floor(diff / 3600)} sa önce`
  if (days === 1) return `dün ${clock(seconds)}`
  if (days < 7) return `${days} gün önce`
  return longDate(seconds)
}

/** "18:20", "yarın 02:20" */
export function upcoming(seconds: number) {
  const days = dayIndex(seconds) - dayIndex(Date.now() / 1000)
  if (seconds * 1000 <= Date.now()) return 'birazdan'
  return days === 0 ? `bugün ${clock(seconds)}` : days === 1 ? `yarın ${clock(seconds)}` : dayMonth(seconds)
}

/** Bir istek ortalama 10,5 saniye (438 kişilik gerçek listede ölçüldü). */
export function dailyMinutes(stories: number, posts: number, storyHours: number) {
  const requests = posts * 1.2 + stories * 0.4 * (24 / storyHours)
  return Math.max(5, Math.round((requests * 10.5) / 60 / 5) * 5)
}
export const duration = (minutes: number) =>
  minutes < 60 ? `${minutes} dakika` : `${Math.floor(minutes / 60)} saat${minutes % 60 ? ` ${minutes % 60} dakika` : ''}`

export const search = (text: string) => text.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/\p{M}/gu, '')
