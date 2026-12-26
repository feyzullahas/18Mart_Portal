# Faz 1 performans ölçümleri

Yerel Chrome, Vite üretim çıktısı ve örnek API ile ölçüldü. Her satır bir önceki adımın üzerine kurulur.
Süreler 390 × 844 boyutundaki üç temiz oturumun medyanıdır. Ölçüm navigasyon başlangıcından son belgedeki ana başlığın DOM’a eklenmesine kadardır. Bu bir LCP veya tüm verilerin hazır olma ölçümü değildir.

| Adım | Normal (ms) | Yemek gecikmeli (ms) | Belge yükleme | Açılış API istekleri | Çevrimdışı ana sayfa |
| --- | ---: | ---: | ---: | ---: | --- |
| Başlangıç | 413 | 2768 | 2 | 12 | Başarısız |
| PWA | 296 | 2663 | 1 | 7 | Geçti |
| Açılış ve önbellek | 115 | 110 | 1 | 5 | Geçti |
| Görseller | 164 | 154 | 1 | 5 | Geçti |
| Kod bölme | 155 | 138 | 1 | 5 | Geçti |

Normal API yanıtı 100 ms, gecikmeli yemek yanıtı 4000 ms. Harici HTTPS kaynakları engellenir ve analiz betiği yerel boş yanıtla karşılanır. API sayısı ilk ekran gözlem aralığında sunucuya ulaşan isteklerdir. Küçük süre farklarında yerel sistem yükü ve ölçüm oynaklığını dikkate alın.

Üretim giriş JS paketi gzip ile 102,57 KB'tan 90,41 KB'a indi. CSS çıktısının dosya adı ve özeti değişmedi. Ayrılan JS dosyaları kurulumda çevrimdışı kullanım için yine indirilir. Kullanılmayan iki görselin üretim çıktısından kaldırılması 630.495 bayt, bunlardan logonun kurulum listesinden çıkarılması 368.717 bayt kazandırdı.

## Tekrar çalıştırma

Kurulu Google Chrome ve Node 22.12+ ile frontend dizininde çalıştırın. Test kendi derlemesini .perf/site altında oluşturur. Normal dist dizinine dokunmaz.

1. Temiz bir çalışma dizininde test/performance-baseline branch'inde `npm ci` ve `npm run perf -- base` çalıştırın.
2. Aynı dizinde perf/assets-and-bundle branch'ine geçin ve `npm run perf -- current base` çalıştırın.
3. Sonuçlar ve ekran görüntüleri .perf/base ve .perf/current altındadır. Görsel karşılaştırma için aynı makine, Chrome sürümü ve günü kullanın. Tarih ve saat değişimleri ekran içeriğini etkileyebilir.

Son sürümde referans verilirse tek belge yükleme, en fazla beş açılış isteği, gecikmeli medyanın 2 saniyeden kısa olması, çevrimdışı açılış ve görsel eşleşme kontrol edilir. Ana sayfa karşılaştırması 320, 390, 768 ve 1440 px genişliklerde pixelmatch eşiği 0,1 ile yapılır. Son turda dört boyutta da sıfır farklı piksel raporlandı.

Testler sekmelerin açılmasını, örnek yerel oturumla ders programı ve profili, 320 px'te çevrimdışı yeniden yükleme sonrası yemek, otobüs ve takvim bileşenlerini kapsar. Takvim örnek yanıtı son turda servis şemasına uygun hale getirildi. Önceki turlar çevrimdışı sekmeleri kontrol etmedi.

Yayın öncesinde gerçek API, gerçek hesapla kayıt düzenleme, eski PWA sürümünden yükseltme ve fiziksel Android/iOS cihaz testleri ayrıca yapılmalı. Yeni service worker eski sekmeler kapandıktan sonra devreye girer.
