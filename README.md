<p align="center"><img src="docs/simge.png" width="128" alt="StoryBox simgesi"></p>
<h1 align="center">StoryBox</h1>
<p align="center">Takip ettiğin kişilerin Instagram hikâye ve paylaşımlarını bilgisayarında saklayan Mac ve Windows uygulaması.</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/bugun-koyu.png">
  <img src="docs/bugun-acik.png" alt="Bugün sayfası: yeni hikâyeler ve paylaşımlar">
</picture>

Hikâyeler 24 saatte silinir. StoryBox, seçtiğin kişilerin hikâyelerini ve yeni paylaşımlarını sen “Şimdi tara” deyince ya da istersen belirli aralıklarla kendiliğinden indirir. Çoklu paylaşımların bütün fotoğraf ve videoları alınır. Arşiv yalnızca senin bilgisayarında durur ve internetsiz açılır.

*StoryBox is a desktop app that archives Instagram stories and posts from people you follow. The interface is in Turkish.*

## İndir

Son sürüm **[Releases](https://github.com/cmrnrbs/storybox/releases/latest)** sayfasında:

- **Mac** (Apple işlemcili): `StoryBox-…-mac.dmg`
- **Windows** (10 veya 11, 64 bit): `StoryBox-…-windows-kurulum.exe`

Uygulamada ücretli geliştirici sertifikası olmadığı için iki sistem de ilk açılışta uyarı verir. Ne yapacağın [kurulum rehberinde](KURULUM.md) yazıyor.

## Neler yapar

- **Kişileri sen seçersin.** Takip listen gelir; kişisel hesaplar önerilir, işletmeler kapalı başlar. Sen onaylayana kadar hiçbir şey inmez.
- **Ne zaman bakacağını sen belirlersin.** Başlangıçta yalnızca “Şimdi tara” deyince indirir. İstersen Ayarlar'dan 4, 8 ya da 12 saatte bir kendiliğinden bakmasını seçebilirsin.
- **Eski paylaşımları da alır.** Bir kişinin bütün paylaşımlarını indirebilir ya da pencereden tek tek seçebilirsin.
- **Arşivini gezdirir.** Tam ekran hikâye oynatıcı, çoklu paylaşım görüntüleyici, takvim ve "geçen yıllarda bugün" sayfası var.
- **Dosyaların senindir.** Fotoğraf ve videolar kişi ve tarih klasörlerinde, sıradan dosyalar olarak durur.

<table>
  <tr>
    <td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/kisiler-koyu.png"><img src="docs/kisiler-acik.png" alt="Kişiler sayfası"></picture></td>
    <td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/secim-koyu.png"><img src="docs/secim-acik.png" alt="Eski paylaşımlardan seçim penceresi"></picture></td>
  </tr>
</table>

Ekran görüntülerindeki kişiler ve içerikler uydurmadır.

## Kullanmadan önce bil

- **Hesap riski var.** Otomatik indirme Instagram'ın kurallarına aykırıdır. Hesabın uyarı alabilir, kısıtlanabilir ya da kapatılabilir. Uygulama istekler arasında yaklaşık 10 saniye bekler; elle tarama da istek sayısını düşürür. Bunlar riski azaltabilir ama sıfırlamaz; elle başlatılan tarama da otomatik indirme sayılır.
- **Engel aşmaz.** Instagram doğrulama ister ya da istekleri sınırlarsa durur ve sana haber verir.
- **İçerik başkalarınındır.** İndirdiklerin sahiplerine aittir. İzinsiz paylaşma, yeniden yayınlama; yaşadığın yerin telif ve kişisel veri kurallarına uymak sana düşer.
- **Instagram ile bağlantısı yoktur.** StoryBox bağımsız bir projedir, Instagram ya da Meta tarafından yapılmamış ve onaylanmamıştır. Instagram, Meta'nın markasıdır.

## Gizlilik

Şifreni Instagram'ın kendi giriş sayfasına yazarsın; uygulama onu okumaz ve kaydetmez. Oturum bilgisi, kişi listesi ve arşiv yalnızca bilgisayarında durur. Uygulama kullanım verisi toplamaz. Yalnızca Instagram'a ve sen istediğinde indirme motorunu güncellemek için PyPI'ye bağlanır.

## Geliştirme

Node.js 24 gerekir.

```bash
npm install
npm run engine      # taşınabilir Python ve gallery-dl'i indirir, SHA-256 ile doğrular
npm run dev
```

| Komut | Ne yapar |
|---|---|
| `npm run typecheck` | Türleri denetler |
| `npm test` | Birim testleri |
| `npm run test:app` | Uygulamayı sahte bir motorla uçtan uca dener, Instagram'a bağlanmaz |
| `npm run package:mac` | Mac paketi üretir |
| `npm run package:win` | Windows paketi üretir |

Arayüz Electron ve React ile yazıldı. İndirmeyi [gallery-dl](https://github.com/mikf/gallery-dl) yapar; [`engine/run.py`](engine/run.py) onu ayrı bir süreçte çalıştırır.

## Lisans

[GPL-2.0](LICENSE). Copyright © 2026 cmrnrbs. İndirme motoru gallery-dl de aynı lisansı kullandığı için proje bu lisansla yayınlanır.

Pakete giren diğer parçalar kendi lisanslarındadır: Electron ve React (MIT), Lucide (ISC), Onest yazı tipi (OFL-1.1), Python (PSF) ve gallery-dl'in kitaplıkları. Metinleri uygulamanın `licenses` ve `engine` klasörlerindedir.
