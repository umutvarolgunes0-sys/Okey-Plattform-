# Okey & 101 Canlı Salon, Masa, Sohbet & Yetki Platformu (Socket.IO + Neon SQL + Java)

GitHub üzerinden **Render** (`onrender.com`) üzerinde yayınlanmak üzere tasarlanmış; **Socket.IO**, **Neon PostgreSQL** ve **Java 101/Okey Kurallar & Taş Motoru** destekli tam kapsamlı salon ve masa oyun platformudur.

## Yetki Hiyerarşisi (En Yetkiliden En Düşüğe)

1. `developer` — **Geliştirici / Yazılımcı** (Seviye 100 — En Yetkili)
2. `webmaster` — **Webmaster** (Seviye 95 — En Yetkili)
3. `site_yetkilisi` — **Site Yetkilisi** (Seviye 80)
4. `koordinator` — **Koordinatör** (Seviye 65)
5. `denetmen` — **Denetmen** (Seviye 50)
6. `op` — **Op** (Seviye 35)
7. `admin` — **Admin** (Seviye 25)
8. `gold` — **Gold Üye** (Seviye 15)
9. `uye` — **Üye** (Seviye 10)
10. `misafir` — **Misafir** (Seviye 0)

## Ortam Değişkenleri (.env / Render)

```env
PORT=3000
NODE_ENV=production
DATABASE_URL=postgresql://KULLANICI:SIFRE@HOST/VERITABANI?sslmode=require
```

## Çalıştırma

```bash
npm install
npm start
```

İsteğe bağlı Java motorunu derlemek için:

```bash
javac -d java-engine/build java-engine/src/Okey101Engine.java
java -cp java-engine/build Okey101Engine
```
