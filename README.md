# NBA ARENA

Koyu temalı, responsive NBA takip platformu. Yerel geliştirme için Express + SQLite + Vanilla JS kullanır.

## Gereksinimler
- Node.js 20 veya üzeri
- npm

## Kurulum
1. ZIP dosyasını çıkar.
2. Proje klasöründe terminal aç.
3. `npm install` komutunu çalıştır.
4. `.env.example` dosyasını `.env` olarak kopyala. `JWT_SECRET` değerini değiştir.
5. `npm start` komutunu çalıştır.
6. Tarayıcıda `http://localhost:3000` adresini aç.

## Özellikler
- NBA maç skorları ve maç takvimi: ESPN'in herkese açık skor servisi
- 30 NBA takımı listesi ve konferans filtresi
- Doğu/Batı puan durumu (sağlayıcı yanıtına bağlı)
- Oyuncu listesi, arama ve karşılaştırma arayüzü
- SQLite veritabanında kullanıcı hesapları ve favoriler
- Responsive koyu tema

## Önemli veri notu
Maç ve puan durumu verileri ESPN'in herkese açık web servisinden alınır; bu servis resmi, garantili bir geliştirici API'si değildir ve zaman zaman değişebilir veya erişilemeyebilir. Oyuncu kartlarındaki sayı/ribaund/asist değerleri şu an arayüz prototipi için örnek değerlerdir; gerçek oyuncu istatistikleri olarak kullanılmamalıdır. Canlı oyuncu istatistikleri ve daha kapsamlı oyuncu profilleri için sonraki aşamada lisanslı/kararlı bir NBA veri API'si bağlanmalıdır.

## Güvenlik / yayın
Bu sürüm yerel geliştirme başlangıç paketidir. İnternete yayınlamadan önce güçlü `JWT_SECRET`, HTTPS, rate limiting, input validation, güvenli CORS ve üretim veritabanı yedeklemesi eklenmelidir.
