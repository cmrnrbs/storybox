import { ExternalLink, Folder, FolderOpen, HardDrive, LogOut, RefreshCw, SquarePen, UsersRound } from 'lucide-react'
import { useState } from 'react'
import { REPO } from '../../shared/about'
import type { Run } from '../../shared/types'
import type { PageProps } from './App'
import { Logo, Switch } from './bits'
import { ago, count, size, STOPPED, TASK_NAME } from './text'

function outcome({ task, files, result }: Run) {
  const saved = files ? `${count(files)} yeni dosya` : ''
  if (result !== 'ok') return [STOPPED[result].title, saved].filter(Boolean).join(', ')
  return task === 'people' ? 'Yenilendi' : saved || 'Yeni bir şey yok'
}

export function Settings({ state }: PageProps) {
  const { settings, archive, engine, runs } = state
  const [updating, setUpdating] = useState(false)
  const [note, setNote] = useState('')
  const [leaving, setLeaving] = useState(false)
  const manual = settings.storyHours === 0
  const update = async () => {
    setUpdating(true)
    const { status, version } = await window.api.updateEngine()
    setUpdating(false)
    setNote(status === 'updated' ? `${version} sürümüne güncellendi.` : status === 'current' ? 'En güncel sürüm kurulu.' : 'Güncelleme indirilemedi. İnternet bağlantını kontrol et.')
  }
  return (
    <div className="page settings">
      <header><div><h1>Ayarlar<span className="total">Sürüm {state.version}</span></h1></div></header>
      <div className="totals">
        <div><b>{count(archive.files)}</b><span>Saklanan dosya</span><i><Folder size={20} strokeWidth={1.8} aria-hidden /></i></div>
        <div><b>{size(archive.bytes)}</b><span>Disk kullanımı</span><i><HardDrive size={20} strokeWidth={1.8} aria-hidden /></i></div>
        <div><b>{count(state.selected.people)}</b><span>İzlenen kişi</span><i><UsersRound size={20} strokeWidth={1.8} aria-hidden /></i></div>
      </div>

      <section>
        <h2>Tarama</h2>
        <div className="row">
          <div>
            <strong>Tarama sıklığı</strong>
            <p>{manual ? 'Yeni içerikler yalnızca “Şimdi tara”ya basınca iner. Hikâyeler 24 saatte silindiği için bakmadığın günlerinki kaçar.'
              : 'Hikâyelere bu aralıkla, paylaşımlara günde bir kez kendiliğinden bakılır. Sık bakmak hesabının uyarı alma riskini artırabilir.'}</p>
          </div>
          <div className="segments-pick" role="group" aria-label="Tarama sıklığı">
            {[0, 4, 8, 12].map((h) => <button key={h} aria-pressed={settings.storyHours === h} onClick={() => window.api.setStoryHours(h)}>{h ? `${h} saatte bir` : 'Elle'}</button>)}
          </div>
        </div>
        <div className="row">
          <div><strong>Bilgisayar açılınca başlat</strong><p>{manual ? 'Pencere açılmadan simgesi hazır bekler, kendiliğinden tarama başlamaz.' : 'Pencere açılmadan arka planda çalışır. Kapalı kalan günlerin hikâyeleri sonradan alınamaz.'}</p></div>
          <Switch on={settings.openAtLogin} label="Bilgisayar açılınca başlat" onChange={(on) => window.api.setOpenAtLogin(on)} />
        </div>
        <div className="row">
          <div><strong>Takip listesi</strong><p>{manual ? 'Bir haftayı geçtiyse taramadan önce yenilenir.' : 'Haftada bir kendiliğinden yenilenir.'} Yeni takip ettiklerin sen açana kadar indirilmez.</p></div>
          <button disabled={!!state.activity} onClick={() => window.api.refreshPeople()}><RefreshCw size={16} aria-hidden />Şimdi yenile</button>
        </div>
      </section>

      <section>
        <h2>Arşiv</h2>
        <div className="row">
          <div><strong>Klasör</strong><p>Klasörü değiştirirsen yeni dosyalar oraya iner, eskiler yerinde kalır.</p><p className="path"><Folder size={16} aria-hidden /><span>{settings.folder}</span></p></div>
          <button onClick={() => window.api.openFolder()}><FolderOpen size={16} aria-hidden />Klasörü aç</button>
          <button onClick={() => window.api.chooseFolder()}><SquarePen size={16} aria-hidden />Değiştir</button>
        </div>
      </section>

      <section>
        <h2>Son taramalar</h2>
        {runs.length ? (
          <ul className="runs">
            {runs.map((r, i) => (
              <li key={i}>
                <strong>{TASK_NAME[r.task]}</strong>
                <span data-bad={(r.result !== 'ok' && r.result !== 'cancelled') || undefined}>{outcome(r)}</span>
                <small>{ago(r.at)}</small>
              </li>
            ))}
          </ul>
        ) : <p className="none">Henüz tarama yapılmadı.</p>}
      </section>

      <section>
        <h2>Uygulama</h2>
        <div className="row">
          <div className="about"><Logo size={44} /><span><strong>StoryBox {state.version}</strong><p>Açık kaynaklı ve GPL-2.0 lisanslı. Instagram ya da Meta ile bağlantısı yoktur.</p></span></div>
          <a href={REPO} target="_blank" rel="noreferrer"><ExternalLink size={16} aria-hidden />GitHub’da aç</a>
        </div>
        <div className="row">
          <div><strong>İndirme motoru {engine.version}</strong><p>{note || 'Instagram bir şeyi değiştirip indirme bozulursa buradan güncelle.'}</p></div>
          <button disabled={updating || !!state.activity} onClick={update}><RefreshCw size={16} aria-hidden />{updating ? 'Bakılıyor' : 'Güncelleme ara'}</button>
        </div>
        {state.loggedIn && (
          <div className="row">
            <div><strong>Instagram oturumu</strong><p>{leaving ? 'Tarama durur. İnen dosyalar ve seçimlerin kalır.' : 'Çıkış yaparsan yeniden giriş yapana kadar tarama durur.'}</p></div>
            {leaving ? <><button onClick={() => setLeaving(false)}>Vazgeç</button><button className="danger" onClick={() => window.api.logout().then(() => setLeaving(false))}>Çıkış yap</button></>
              : <button onClick={() => setLeaving(true)}><LogOut size={16} aria-hidden />Çıkış yap</button>}
          </div>
        )}
      </section>
    </div>
  )
}
