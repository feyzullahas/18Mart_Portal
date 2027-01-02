"""
ÖSEM (ÇOMÜ) Yemek Menüsü - Doğrulanmış Anlık Veri
https://yemek.comu.edu.tr/ sayfasındaki <script type="application/json" id="foods-data">
içeriğinden çıkarılmıştır (Aralık 2026 - Ocak 2027).
"""
from typing import Dict, List

OSEM_SNAPSHOT_ENTRIES: List[Dict[str, object]] = [
    {"startDate": "2026-12-01 11:30:00", "foodName": ["Ezogelin Çorba (230)", "Tavuk Baget (386) Elma Dilim Patates (152)", "Kısır (283)", "Yoğurt (124)"]},
    {"startDate": "2026-12-02 11:30:00", "foodName": ["Yayla Çorba (239)", "Hünkarbeğendi (446)", "Erişte Kavurma (235)", "Mandalina (69)"]},
    {"startDate": "2026-12-03 11:30:00", "foodName": ["Mercimek Çorba (233)", "Barb.Soslu Tavuk (313)", "Fırın Makarna (447)", "Havuç Tarator (127)"]},
    {"startDate": "2026-12-04 11:30:00", "foodName": ["Tavuksuyu Çorba (198)", "İzmir Köfte (442)", "Peynirli Kuskus (343)", "Sütlaç (213)"]},
    {"startDate": "2026-12-07 11:30:00", "foodName": ["Ezogelin Çorba (230)", "Et Döner (318) Lavaş (227)", "Arpa Şehriye Pilavı (360)", "Ayran (74)"]},
    {"startDate": "2026-12-08 11:30:00", "foodName": ["Anadolu Çorba (96)", "Tavuk Kanat (386) Közl.Domates Biber (12)", "Dom.Sos.Spagetti (315)", "Mısırlı Kıvırcık Salata (78)"]},
    {"startDate": "2026-12-09 11:30:00", "foodName": ["Tel Şehriye Çorba (124)", "Patlıcan Musakka (439)", "Cevizli Baklava (482)", "Melek Pilavı (354)"]},
    {"startDate": "2026-12-10 11:30:00", "foodName": ["Kre.Mantar Çorba (121)", "Çıtır Tavuk (314) Küp Patates (152)", "Karışık Börek (345)", "Yoğurt (124)"]},
    {"startDate": "2026-12-11 11:30:00", "foodName": ["Mercimek Çorba (233)", "Tas Kebabı (374)", "Tel Şeh.Bulgur Pilavı (305)", "Çikolatalı Puding (306)"]},
    {"startDate": "2026-12-14 11:30:00", "foodName": ["Domates Çorba (153)", "Kadınbudu Köfte (477) Yoğurtlu Pancar (65)", "Makarna Kavurma (310)", "Meyve Suyu (100"]},
    {"startDate": "2026-12-15 11:30:00", "foodName": ["Düğün Çorba (174)", "Tavuk Sote (328)", "Yoğurtlu Mantı (381)", "Trileçe (285)"]},
    {"startDate": "2026-12-16 11:30:00", "foodName": ["Ezogelin Çorba (230)", "Püreli Misket Köfte (488)", "Şehriyeli Kuskus (353)", "Kazandibi (177)"]},
    {"startDate": "2026-12-17 11:30:00", "foodName": ["Buğday Çorba (164)", "Tavuk Döner (287) Havuç Turp Salatası (42)", "Tel Şeh.Pirinç Pilavı (345)", "Ayran (100)"]},
    {"startDate": "2026-12-18 11:30:00", "foodName": ["Sebze Çorba (144)", "Buğu Kebabı (453)", "Sade Bulgur Pilavı (271)", "Portakal (138)"]},
    {"startDate": "2026-12-21 11:30:00", "foodName": ["Tavuksuyu Çorba (198)", "Etli Nohut (392)", "Sade Pirinç Pilavı (306)", "Cacık (118)"]},
    {"startDate": "2026-12-22 11:30:00", "foodName": ["Ezogelin Çorba (230)", "Fırın Tavuk But (395) Küp Patates (152)", "Peynirli Erişte (264)", "Ballı Balım (380)"]},
    {"startDate": "2026-12-23 11:30:00", "foodName": ["Mercimek Çorba (233)", "Çoban Kavurma (363) Lavaş (227)", "Arpa Şehriye Pilavı (360)", "Yoğurt (124)"]},
    {"startDate": "2026-12-24 11:30:00", "foodName": ["Köylü Çorba (176)", "Tavuk Şinitzel (414) Coleslaw Salata (62)", "Karışık Börek (345)", "Karışık Turşu (38)"]},
    {"startDate": "2026-12-25 11:30:00", "foodName": ["Tarhana Çorba (194)", "Izgara Köfte (275) Fasulye Piyazı (124)", "Salçalı Makarna (321)", "Fıstıklı İrmik Helvası (480)"]},
    {"startDate": "2026-12-28 11:30:00", "foodName": ["Lebeniye Çorba (151)", "Et Döner (318) Elma Dilim Patates (152)", "Sebzeli Bulgur Pilavı (288)", "Ayran (74)"]},
    {"startDate": "2026-12-29 11:30:00", "foodName": ["Domates Çorba (153)", "Tavuk Külbastı (275) Rus Salatası (85)", "Mısırlı Kuskus (85)", "Kadayıf (380)"]},
    {"startDate": "2026-12-30 11:30:00", "foodName": ["Mercimek Çorba (233)", "Ali Nazik (359)", "Nohutlu Pirinç Pilavı (342)", "Karışık Salata (70)"]},
    {"startDate": "2026-12-31 11:30:00", "foodName": ["Düğün Çorba (174)", "Tavuk Pirzola (388) Sebze Söğüş (12)", "Peynirli Makarna (341)", "Islak Kek (301)"]},
    {"startDate": "2027-01-04 11:30:00", "foodName": ["Tavuksuyu Çorba (198)", "Etli Kuru Fasulye (382)", "Arpa Şeh.Pirinç Pilavı (345)", "Kemalpaşa Tatlısı (209)"]},
    {"startDate": "2027-01-05 11:30:00", "foodName": ["Domates Çorba (153)", "Tavuk Pane (413) Haydari (55)", "Kısır (283)", "Mandalina (69)"]},
    {"startDate": "2027-01-06 11:30:00", "foodName": ["Tarhana Çorba (194)", "Patlıcan Musakka (439)", "Nohutlu Bulgur Pilavı (314)", "Yoğurt (124)"]},
    {"startDate": "2027-01-07 11:30:00", "foodName": ["Ezogelin Çorba (230)", "Fırın Tavuk But (395) Közl.Domates Biber (12)", "Makarna Kavurma (310)", "Bademli Keşkül (247)"]},
    {"startDate": "2027-01-08 11:30:00", "foodName": ["Mercimek Çorba (233)", "Fırın Köfte (444) Fasulye Piyazı (124)", "Arpa Şehriye Pilavı (360)", "Yoğurtlu Pancar (132)"]},
    {"startDate": "2027-01-11 11:30:00", "foodName": ["Tel Şehriye Çorba (124)", "Et Döner (318) Lavaş (227)", "Sade Bulgur Pilavı (271)", "Ayran (74)"]},
    {"startDate": "2027-01-12 11:30:00", "foodName": ["Ezogelin Çorba (230)", "Tavuk Kavurma (317)", "Karışık Börek (345)", "Akdeniz Salatası (130)"]},
    {"startDate": "2027-01-13 11:30:00", "foodName": ["Köylü Çorba (176)", "Sebzeli Et Sote (369)", "Mısırlı Pirinç Pilavı (315)", "Fındıklı Muhallebi (343)"]},
    {"startDate": "2027-01-14 11:30:00", "foodName": ["Düğün Çorba (174)", "Tav. Hünkarbeğendi (440)", "Cevizli Erişte (300)", "Yoğurt (124)"]},
    {"startDate": "2027-01-15 11:30:00", "foodName": ["Buğday Çorba (164)", "Püreli Kilis Tava (346)", "Salçalı Spagetti (321)", "Tulumba Tatlısı (495)"]},
    {"startDate": "2027-01-18 11:30:00", "foodName": ["Ezogelin Çorba (230)", "Etli Nohut (392)", "Arpa Şehriye Pilavı (360)", "Lahana Turşusu (38)"]},
    {"startDate": "2027-01-19 11:30:00", "foodName": ["Mercimek Çorba (233)", "Tavuk Pirzola (388) Karışık Salata (35)", "Yoğurtlu Mantı (381)", "Meyve Suyu (100)"]},
    {"startDate": "2027-01-20 11:30:00", "foodName": ["Tavuksuyu Çorba (198)", "Ankara Tava (511)", "Karışık Kızartma (335)", "Yoğurt (124)"]},
    {"startDate": "2027-01-21 11:30:00", "foodName": ["Kremalı Mantar Çorba (121)", "Tavuk Şinitzel (413) Coleslaw Salata (62)", "Şehriyeli Kuskus (353)", "Çikolatalı Puding (306)"]},
    {"startDate": "2027-01-22 11:30:00", "foodName": ["Anadolu Çorba (96)", "Ekşili Köfte (467)", "Tel Şeh.Pirinç Pilavı (345)", "Cevizli Baklava (482)"]},
    {"startDate": "2027-01-25 11:30:00", "foodName": ["Düğün Çorba (174)", "Tavuk Döner (287) Küp Patates (152)", "Garn. Pirinç Pilavı (137)", "Ayran (74)"]},
    {"startDate": "2027-01-26 11:30:00", "foodName": ["Tarhana Çorba (194)", "İnegöl Köfte (388) Közl.Domates Biber (12)", "Makarna Kavurma (310)", "Yoğurt (124)"]},
    {"startDate": "2027-01-27 11:30:00", "foodName": ["Yayla Çorba (239)", "Çökertme Kebabı (388)", "Körili Bulgur Pilavı (286)", "Peynir Tatlısı (254)"]},
    {"startDate": "2027-01-28 11:30:00", "foodName": ["Ezogelin Çorba (230)", "Köri Soslu Tavuk (329)", "Karışık Börek (345)", "Elma (116)"]},
    {"startDate": "2027-01-29 11:30:00", "foodName": ["Mercimek Çorba (233)", "Patates Oturtma (415)", "Peynirli Erişte (264)", "Fıstıklı İrmik Helvası (124)"]},
]


def get_osem_snapshot_entries() -> List[Dict[str, object]]:
    """Doğrulanmış ÖSEM anlık yemek listesinin kopyasını döndürür."""
    return [dict(entry) for entry in OSEM_SNAPSHOT_ENTRIES]
