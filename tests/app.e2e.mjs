// Gerçek uygulamayı sahte motor ve sahte oturumla dener. Instagram'a bağlanmaz.
// Kullanım: node tests/app.e2e.mjs [ekran-görüntüsü-klasörü] [light|dark]
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright'

const root = join(import.meta.dirname, '..')
const [shots, theme = 'light'] = process.argv.slice(2)
const data = mkdtempSync(join(tmpdir(), 'storybox-'))
const app = await _electron.launch({
  args: [root],
  executablePath: createRequire(import.meta.url)('electron'),
  colorScheme: theme,
  env: {
    ...process.env,
    STORYBOX_DATA: data,
    STORYBOX_ENGINE: JSON.stringify([process.execPath, join(import.meta.dirname, 'fake-engine.mjs')]),
    FAKE_ENGINE: 'app'
  }
})
const archive = join(data, 'arsiv')
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && !/404/.test(m.text()) && errors.push(m.text()))
  const shot = async (name) => shots && (await page.waitForTimeout(450), await page.screenshot({ path: join(shots, `${theme}-${name}.png`), scale: 'css' }))
  const button = (name, exact = false) => page.getByRole('button', { name, exact })
  // waitForFunction söz döndüren işlevi beklemez, hemen geçer; durum bu yüzden buradan yoklanır.
  const until = async (what, test, arg) => {
    for (let i = 0; i < 80; i++) {
      if (await page.evaluate(test, arg)) return
      await page.waitForTimeout(100)
    }
    throw new Error(`beklenen olmadı: ${what}`)
  }
  // Zamanlayıcının işi bitirdiğini durumdan okur; işler arasındaki kısa boşluğa aldanmaz.
  const settled = async () => {
    for (let i = 0; i < 80; i++) {
      const s = await page.evaluate(() => window.api.state())
      if (!s.activity && s.peopleLoaded && !s.untyped && (!s.confirmed || (s.lastScanAt && (s.settings.storyHours ? s.nextAt > Date.now() / 1000 : s.nextAt === null)))) return
      await page.waitForTimeout(100)
    }
    throw new Error('tarama bitmedi')
  }

  // Uygulama simgesindeki kutu her pencerede görünmeli; bozuk ya da eksik görsel testi düşürür.
  const logoIn = async (place) => {
    assert.equal(await page.locator(`${place} img.logo`).count(), 1, `${place} içinde logo olmalı`)
    await page.waitForFunction((q) => document.querySelector(q).naturalWidth === 144, `${place} img.logo`)
  }
  await button('Instagram ile giriş yap').waitFor()
  await logoIn('.welcome')
  await page.waitForTimeout(shots ? 900 : 0)
  await shot('1-karsilama')
  await app.evaluate(async ({ session }) => {
    const jar = session.fromPartition('persist:instagram').cookies
    const soon = Date.now() / 1000 + 3600
    for (const [name, value] of [['sessionid', 'sahte'], ['ds_user_id', '1']])
      await jar.set({ url: 'https://www.instagram.com', domain: '.instagram.com', name, value, expirationDate: soon })
  })
  await page.evaluate(() => window.api.resume())

  // Kişi seçimi: liste kendiliğinden gelir, onaya kadar hiçbir dosya inmez.
  await page.getByRole('heading', { name: 'Kimleri saklayalım?' }).waitFor()
  await settled()
  await page.locator('.card').nth(59).waitFor({ state: 'attached' })
  const chosen = async () => (await page.evaluate(() => window.api.state())).selected.people
  assert.equal(await chosen(), 48, 'kişisel hesaplar önerilmeli')
  await logoIn('.people')
  await shot('2-secim')
  await page.getByLabel('Kişi ara').fill('IPEK')
  assert.equal(await page.locator('.card').count(), 4, 'Türkçe arama I/İ/i ayırmamalı')
  await button('Hepsini kapat').click()
  await page.waitForFunction(() => !document.querySelector('.card[data-on]'))
  assert.ok(await button('Hepsini kapat').isDisabled(), 'hepsi kapalıyken kapat düğmesi pasif olmalı')
  assert.ok(await button('Gösterilenlerin hepsini aç').isEnabled())
  await page.getByLabel('Kişi ara').fill('')
  await button(/^İşletme/).click()
  assert.equal(await page.locator('.card').count(), 6)
  assert.equal(await page.locator('.card[data-on]').count(), 0, 'işletmeler kapalı gelmeli')
  await button(/^Hepsi \d/).click()
  const selected = await chosen()
  assert.ok(selected < 48)
  assert.equal(existsSync(archive), false, 'onaydan önce hiçbir şey inmemeli')

  // Onay ilk taramayı başlatır.
  await button('Arşivi başlat').click()
  await page.locator('.story').first().waitFor()
  await settled()
  await page.locator('.post').first().waitFor()
  assert.ok(readdirSync(archive).length > 10)
  assert.ok(!readdirSync(archive).some((n) => n.startsWith('ipek')), 'kapatılan kişi inmemeli')
  await logoIn('.app > aside')
  await shot('3-bugun')
  await page.locator('main').evaluate((m) => m.scrollTo(0, 520))
  await shot('4-bugun-asagi')
  assert.equal(await page.locator('.gone').count(), 0)

  // Hikâye oynatıcı: video oynar, ileri gider, izlenen işaretlenir.
  await page.locator('main').evaluate((m) => m.scrollTo(0, 0))
  await page.locator('.story').first().click()
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.3)
  await page.keyboard.press('Space')
  await logoIn('.player')
  await shot('5-video')
  await page.keyboard.press('ArrowRight')
  await page.locator('.player img[alt$="hikâyesi"]').waitFor()
  await page.keyboard.press('Space')
  await page.waitForTimeout(300)
  await page.keyboard.press('Space')
  await shot('6-hikaye')
  await page.keyboard.press('Escape')
  await page.locator('.player').waitFor({ state: 'detached' })
  const seen = await page.evaluate(async () => (await window.api.recentStories()).flatMap((e) => e.items).filter((i) => i.seen).length)
  assert.ok(seen >= 2)

  // Çoklu paylaşım
  await button('zeynep.yildiz paylaşımı, 10 öğe').click()
  assert.equal(await page.locator('.strip button').count(), 10)
  await page.keyboard.press('ArrowRight')
  await page.locator('.viewer .stage video').waitFor()
  await page.keyboard.press('ArrowRight')
  await logoIn('.viewer')
  await shot('7-paylasim')
  await page.keyboard.press('Escape')

  await page.getByRole('navigation').getByRole('button', { name: 'Anılar' }).click()
  await page.getByRole('heading', { name: 'Geçen yıllarda bugün' }).waitFor()
  await shot('8-anilar')
  await page.getByRole('navigation').getByRole('button', { name: /Kişiler/ }).click()
  await page.getByRole('heading', { name: 'Kişiler' }).waitFor()
  await shot('9-kisiler')
  // Sıralama: iki yönde ad, iki yönde takip sırası; seçim sayfa değişince hatırlanır.
  const names = () => page.locator('.card .who strong').allTextContents()
  const az = await names()
  await page.getByLabel('Sırala').selectOption({ label: 'Z → A' })
  assert.deepEqual(await names(), [...az].reverse())
  await page.getByLabel('Sırala').selectOption({ label: 'En yeni takip' })
  assert.deepEqual((await names()).slice(0, 3), ['ayse.yildiz', 'mehmet.yildiz', 'zeynep.yildiz'])
  await shot('9b-yeni-takip')
  await page.getByLabel('Sırala').selectOption({ label: 'En eski takip' })
  assert.equal((await names()).at(-1), 'ayse.yildiz')
  await page.getByRole('navigation').getByRole('button', { name: 'Bugün' }).click()
  await page.keyboard.press('ControlOrMeta+k')
  assert.ok(await page.getByLabel('Kişi ara').evaluate((x) => x === document.activeElement), 'kısayol aramaya götürmeli')
  assert.equal(await page.getByLabel('Sırala').inputValue(), 'oldest')
  await page.getByLabel('Sırala').selectOption({ label: 'A → Z' })

  // Elle tarama varsayılandır: kişi eklemek ya da profil açmak Instagram'a istek göndermez, yalnızca "Şimdi tara" indirir.
  const aside = page.locator('aside')
  const visit = async (who) => {
    await page.getByRole('navigation').getByRole('button', { name: /Kişiler/ }).click()
    await button(`${who} profilini aç`, true).click()
    await page.getByRole('heading', { level: 1 }).waitFor()
  }
  const question = page.getByRole('dialog', { name: 'Eski paylaşımları da indirelim mi?' })
  const quiet = async (what) => {
    const before = await page.evaluate(async () => (await window.api.state()).runs.length)
    for (let i = 0; i < 8; i++) {
      assert.equal((await page.evaluate(() => window.api.state())).activity, null, `${what} iş başlatmamalı`)
      await page.waitForTimeout(100)
    }
    assert.equal(await page.evaluate(async () => (await window.api.state()).runs.length), before)
  }
  await aside.getByText('Elle tarama').waitFor()
  await aside.getByText('Son tarama az önce').waitFor()
  assert.equal(await button('Duraklat').count(), 0, 'elle taramada boştayken duraklatılacak bir şey yok')
  const late = page.locator('.card').filter({ hasText: 'ipek.yildiz18' }).first()
  await late.locator('.pick').click()
  await late.getByText('Bekliyor').waitFor()
  await quiet('kişi eklemek')
  assert.equal(existsSync(join(archive, 'ipek.yildiz18')), false)
  await shot('20-elle-kisi')
  await button('Şimdi tara').click()
  await late.locator('.archive').waitFor()
  await settled()
  await late.locator('.pick').click()
  await visit('ipek.yildiz18')
  await question.getByText('eskiden yaptığı paylaşımları da arşivine ekleyebilirsin').waitFor()
  await quiet('profil açmak')
  await shot('21-elle-soru')
  await page.keyboard.press('Escape')
  await question.waitFor({ state: 'detached' })
  await app.evaluate(() => void (process.env.FAKE_DELAY = '350'))
  await button('Şimdi tara').click()
  await until('elle tarama', async () => (await window.api.state()).activity?.task === 'stories')
  await shot('22-elle-suruyor')
  await button('Durdur').click()
  await aside.getByText('Elle tarama').waitFor()
  await app.evaluate(() => void delete process.env.FAKE_DELAY)
  await quiet('durdurmak')
  assert.equal(await button('Devam et').count(), 0)
  await page.getByRole('navigation').getByRole('button', { name: 'Ayarlar' }).click()
  const every = page.getByRole('group', { name: 'Tarama sıklığı' })
  assert.equal(await every.getByRole('button', { name: 'Elle' }).getAttribute('aria-pressed'), 'true')
  await shot('23-elle-ayarlar')

  // Aralık seçilince kendiliğinden taramaya döner; testin kalanı böyle sürer.
  await every.getByRole('button', { name: '8 saatte bir' }).click()
  await aside.getByText(/^Sonraki tarama/).waitFor()
  await settled()
  await page.getByRole('navigation').getByRole('button', { name: /Kişiler/ }).click()
  await button('ayse.yildiz arşivi, 6 dosya').click()
  await page.getByText('Hikâyeleri indir', { exact: true }).waitFor()

  // Eski paylaşımlar: profil ilk açıldığında sorulur, seçilene kadar hiçbiri inmez.
  const old = (who) => (existsSync(join(archive, who, 'paylasimlar')) ? readdirSync(join(archive, who, 'paylasimlar')) : []).filter((n) => n.startsWith('E')).sort()
  await question.getByText('hesabında 40 paylaşım var, 3 tanesi arşivinde').waitFor()
  await shot('16-soru')
  await question.getByRole('button', { name: /^Seçerek indir/ }).click()
  const picks = page.locator('.picks li > button')
  await page.waitForFunction(() => document.querySelectorAll('.picks li > button img').length > 20)
  assert.equal(await picks.count(), 24, 'liste parça parça gelmeli')
  assert.ok(await page.locator('.picker footer .primary').isDisabled())
  await picks.nth(0).click()
  await picks.nth(1).click()
  await picks.nth(4).click()
  await picks.nth(2).click()
  await picks.nth(2).click()
  await page.getByText('3 paylaşım seçildi').waitFor()
  await page.getByText('12 fotoğraf ve video inecek').waitFor()
  await shot('17-secim-penceresi')
  await page.locator('.picker .scroll').evaluate((m) => m.scrollTo(0, m.scrollHeight))
  await page.waitForFunction(() => document.querySelectorAll('.picks li > button').length === 40)
  await page.getByText('40 paylaşım gösteriliyor. Hepsi bu kadar.').waitFor()
  assert.deepEqual(old('ayse.yildiz'), [], 'seçim onaylanmadan hiçbiri inmemeli')
  await button('3 paylaşımı indir').click()
  await page.locator('.picker').waitFor({ state: 'detached' })
  await settled()
  assert.deepEqual(old('ayse.yildiz'), ['E0', 'E1', 'E4'], 'yalnızca seçilenler inmeli')
  assert.equal(readdirSync(join(archive, 'ayse.yildiz', 'paylasimlar', 'E4')).length, 7, 'çoklu paylaşımın bütün öğeleri inmeli')
  await shot('10-kisi')
  const panel = page.getByRole('region', { name: 'Eski paylaşımlar' })
  await panel.getByRole('button', { name: 'Seçerek indir' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.picks b[data-state=saved]').length === 3)
  assert.ok(await picks.nth(0).isDisabled(), 'arşivdeki paylaşım yeniden seçilememeli')
  await button('Gösterilenlerin hepsini seç').click()
  await page.getByText('37 paylaşım seçildi').waitFor()
  await shot('17b-arsivdekiler')
  await page.keyboard.press('Escape')
  await page.locator('.picker').waitFor({ state: 'detached' })
  await settled()
  assert.equal(old('ayse.yildiz').length, 3, 'pencereyi kapatmak indirme başlatmamalı')

  // Dosyası ve seçimi olmayan kişinin profili de açılır; "hepsi" seçimini değiştirmeden iner, durdurulur, sürer.
  await app.evaluate(() => void (process.env.FAKE_DELAY = '500'))
  await visit('ipek.yildiz')
  await question.getByRole('button', { name: /^Hepsini indir/ }).click()
  await panel.getByText('Eski paylaşımların hepsi iniyor').waitFor()
  await panel.getByText(/^\d+ \/ 40 paylaşım arşivde\.$/).waitFor()
  await shot('18-hepsi')
  await panel.getByRole('button', { name: 'Durdur' }).click()
  await panel.getByRole('button', { name: 'Hepsini indir' }).waitFor()
  await settled()
  const part = old('ipek.yildiz').length
  assert.ok(part > 0 && part < 40, `durdurulunca kesilmeli (${part})`)
  await app.evaluate(() => void delete process.env.FAKE_DELAY)
  await panel.getByRole('button', { name: 'Hepsini indir' }).click()
  await panel.getByText('Eski paylaşımların hepsi indi').waitFor()
  assert.equal(old('ipek.yildiz').length, 40)
  assert.equal((await page.evaluate(() => window.api.people())).find((p) => p.username === 'ipek.yildiz').posts, false, 'otomatik indirme kendiliğinden açılmamalı')
  await visit('ipek.yildiz')
  await page.waitForTimeout(300)
  assert.equal(await question.count(), 0, 'soru yinelenmemeli')
  await visit('elif.kaya')
  await question.waitFor()
  await page.keyboard.press('Escape')
  await question.waitFor({ state: 'detached' })
  await settled()
  assert.deepEqual(old('elif.kaya'), [])
  assert.ok(await panel.isVisible())
  await page.getByRole('navigation').getByRole('button', { name: 'Ayarlar' }).click()
  await page.getByText('Son taramalar').waitFor()
  await shot('11-ayarlar')
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  await page.getByRole('heading', { name: `Ayarlar Sürüm ${version}` }).waitFor()
  await page.getByText(`StoryBox ${version}`, { exact: true }).scrollIntoViewIfNeeded()
  assert.equal(await page.getByRole('link', { name: 'GitHub’da aç' }).getAttribute('href'), 'https://github.com/cmrnrbs/storybox')
  await shot('11b-surum')

  // Tarama sürerken eklenen kişi öne geçer, çıkarılan kişi hemen bırakılır.
  await app.evaluate(() => void (process.env.FAKE_DELAY = '350'))
  await button('Şimdi tara').click()
  await page.getByRole('navigation').getByRole('button', { name: /Kişiler/ }).click()
  await until('hikâye taraması', async () => (await window.api.state()).activity?.task === 'stories')
  const card = page.locator('.card').filter({ hasText: 'can.kaya' }).first()
  await card.locator('.pick').click()
  await card.getByText('Sırada').waitFor()
  await shot('13-sirada')
  await card.locator('.archive').waitFor({ timeout: 4000 })
  const midway = (await page.evaluate(() => window.api.state())).activity
  assert.ok(midway && midway.done < midway.total, 'eklenen kişi diğerlerini beklememeli')
  await card.locator('.pick').click()
  await page.waitForFunction(() => ![...document.querySelectorAll('.card[data-on]')].some((c) => c.textContent.includes('can.kaya')))
  await button('Duraklat').click()
  await button('Devam et').click()
  await app.evaluate(() => void delete process.env.FAKE_DELAY)
  await settled()

  // Klasörden silinen dosya, pencereye dönünce galeriden kalkar.
  await page.getByRole('navigation').getByRole('button', { name: 'Bugün' }).click()
  const gone = page.getByRole('button', { name: /^ayse\.yildiz, 1 hikâye/ })
  await gone.waitFor()
  rmSync(join(archive, 'ayse.yildiz', 'hikayeler'), { recursive: true })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit('focus'))
  await gone.waitFor({ state: 'detached' })
  assert.equal(await page.locator('.gone').count(), 0)
  const history = (await page.evaluate(() => window.api.state())).runs
  assert.ok(history.some((r) => r.result === 'cancelled' && r.files > 0), 'yarıda kesilen tarama geçmişte olmalı')
  await page.getByRole('navigation').getByRole('button', { name: 'Ayarlar' }).click()
  await page.getByText(/^Yarıda kesildi, \d+ yeni dosya$/).first().scrollIntoViewIfNeeded()
  await shot('14-gecmis')

  // Instagram sınırlayınca durur, kendiliğinden denemez; yalnızca kullanıcı devam ettirir.
  await app.evaluate(() => void (process.env.FAKE_STOP = 'tray'))
  await button('Şimdi tara').click()
  await page.getByRole('alert').getByText('Instagram istekleri sınırladı').waitFor()
  await shot('12-sinir')
  assert.equal(await button('Şimdi tara').count(), 0)
  assert.equal((await page.evaluate(() => window.api.state())).halt.reason, 'limit')
  await app.evaluate(() => void delete process.env.FAKE_STOP)
  await page.getByRole('alert').getByRole('button', { name: 'Devam et' }).click()
  await page.getByRole('alert').waitFor({ state: 'detached' })
  await settled()

  // Listede bir kez atlanan kişi taranmayı sürdürür; ikinci kez yoksa düşer ve uygulama bunu söyler.
  const refresh = async () => {
    await page.getByRole('navigation').getByRole('button', { name: 'Ayarlar' }).click()
    const at = await page.evaluate(async () => (await window.api.state()).runs[0].at)
    await page.waitForTimeout(Math.max(0, (at + 1) * 1000 - Date.now()))
    await button('Şimdi yenile').click()
    await until('liste yenilemesi', async (t) => { const s = await window.api.state(); return !s.activity && s.runs.some((r) => r.task === 'people' && r.at > t) }, at)
  }
  const all = await chosen()
  await app.evaluate(() => void (process.env.FAKE_MISSING = 'mehmet.yildiz'))
  await refresh()
  assert.equal(await chosen(), all, 'bir kez atlanan kişi düşmemeli')
  assert.equal(await page.locator('.notice').count(), 0)
  await refresh()
  const notice = page.getByRole('status').filter({ hasText: 'mehmet.yildiz takip listende yok' })
  await notice.waitFor()
  assert.equal(await chosen(), all - 1)
  await shot('15-dusen')
  await notice.getByRole('button', { name: 'Tamam' }).click()
  await notice.waitFor({ state: 'detached' })
  await app.evaluate(() => void delete process.env.FAKE_MISSING)
  await refresh()
  assert.equal(await chosen(), all, 'listeye dönen kişinin seçimi sürmeli')

  // Duraklatma ve yatay taşma. Duraklatılmışken açılan seçim penceresi nedenini söyler ve oradan sürdürülür.
  await button('Duraklat').click()
  await page.getByText('Duraklatıldı').waitFor()
  await visit('elif.kaya')
  await panel.getByRole('button', { name: 'Seçerek indir' }).click()
  await page.locator('.picker').getByText('İndirme duraklatıldı').waitFor()
  await shot('19-duraklatilmis')
  assert.equal(await picks.count(), 0)
  await page.locator('.picker').getByRole('button', { name: 'Devam et' }).click()
  await picks.first().waitFor()
  await page.keyboard.press('Escape')
  await settled()
  await button('Duraklat').click()
  await page.getByText('Duraklatıldı').waitFor()
  for (const width of [860, 1500]) {
    await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 780), width)
    await visit('ayse.yildiz')
    await page.waitForTimeout(120)
    const wide = await page.locator('main').evaluate((m) => m.scrollWidth - m.clientWidth)
    assert.ok(wide <= 0, `Kişi sayfası ${width}px: ${wide}px yatay taşma`)
    if (width === 860) await shot('dar-kisi')
    await panel.getByRole('button', { name: 'Seçerek indir' }).click()
    await page.locator('.picks li').first().waitFor()
    const pickers = await page.locator('.picker .scroll').evaluate((m) => m.scrollWidth - m.clientWidth)
    assert.ok(pickers <= 0, `Seçim penceresi ${width}px: ${pickers}px yatay taşma`)
    if (width === 860) await shot('dar-secim')
    await page.keyboard.press('Escape')
    for (const name of ['Bugün', 'Anılar', 'Kişiler', 'Ayarlar']) {
      await page.getByRole('navigation').getByRole('button', { name: new RegExp(name) }).click()
      await page.waitForTimeout(120)
      const over = await page.locator('main').evaluate((m) => m.scrollWidth - m.clientWidth)
      assert.ok(over <= 0, `${name} ${width}px: ${over}px yatay taşma`)
      if (width === 860) await shot(`dar-${name}`)
    }
  }
  // Duraklatılmış uygulama elle taramaya geçince "Devam et"e takılıp kalmaz.
  await every.getByRole('button', { name: 'Elle' }).click()
  await aside.getByText('Elle tarama').waitFor()
  assert.equal(await button('Devam et').count(), 0)
  await quiet('elle taramaya geçmek')
  assert.deepEqual(errors, [])
  console.log(`uygulama testi geçti (${theme})`)
} catch (error) {
  if (shots) await (await app.firstWindow()).screenshot({ path: join(shots, `${theme}-hata.png`) }).catch(() => {})
  throw error
} finally {
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
  await app.close().catch(() => {})
  rmSync(data, { recursive: true, force: true })
}
