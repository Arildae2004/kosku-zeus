# Cara Online-kan Kosku & Zeus Water (gratis)

Railway trial sudah habis → semua deployment di-pause. Aktif lagi = paket Hobby $5/bln.
Di folder ini sudah disiapkan semua file supaya bisa pindah ke hosting gratis.

```
deploy/
├─ render.yaml          → blueprint: 2 service sekaligus (Kosku + Zeus)
├─ kosku/               → website statis (index.html + 404 + header)
└─ zeus-water/          → Node.js + SQLite (+ Dockerfile untuk Hugging Face)
```

---

## Opsi A — Render.com (paling rapi, 1 akun, 2 situs)

Gratis, tanpa kartu. Kosku selalu online; Zeus tidur setelah 15 menit idle
(request pertama setelah tidur butuh ±30–60 detik).

1. Buat repo GitHub baru (kosong), mis. `kosku-zeus`.
2. Di folder `deploy` ini:
   ```powershell
   git init
   git add .
   git commit -m "deploy kosku + zeus water"
   git branch -M main
   git remote add origin https://github.com/USERNAME/kosku-zeus.git
   git push -u origin main
   ```
3. Buka https://dashboard.render.com → **New** → **Blueprint** → pilih repo tadi.
4. Render membaca `render.yaml` dan membuat 2 service: `kosku` + `zeus-water`.
   Saat diminta env var, boleh dikosongkan (Zeus jalan di mode demo).
5. Setelah selesai, URL-nya:
   - `https://kosku.onrender.com`
   - `https://zeus-water.onrender.com`
6. Update `PUBLIC_BASE_URL` di service Zeus = `https://zeus-water.onrender.com`,
   lalu **Manual Deploy → Deploy latest commit**.

Catatan: SQLite Zeus disimpan di `/tmp` (ephemeral). Data pesanan reset saat
redeploy/restart. Untuk demo kelas ini cukup; kalau butuh permanen, lihat Opsi C.

---

## Opsi B — Tanpa GitHub

### Kosku → Netlify Drop (30 detik)
1. Buka https://app.netlify.com/drop
2. Drag folder `deploy/kosku` ke halaman itu.
3. Selesai — dapat URL `https://xxxx.netlify.app`. Login (email/Google) untuk menyimpan permanen.

Alternatif: Cloudflare Pages → **Create project → Direct Upload** → upload zip folder `kosku`.

### Zeus Water → Hugging Face Spaces (Docker, gratis)
1. Buat akun di https://huggingface.co (email, gratis).
2. **New Space** → nama `zeus-water` → SDK **Docker** → visibility **Public**.
3. Upload semua isi folder `deploy/zeus-water` (drag & drop; `README.md` sudah berisi
   metadata `app_port: 7860`).
4. Space build otomatis, URL: `https://USERNAME-zeus-water.hf.space`
   (tidur setelah 48 jam tanpa kunjungan, bangun otomatis saat dibuka).

---

## Opsi C — Tetap Railway (bayar)

Klik **Upgrade to Hobby** ($5/bln) di dashboard Railway → **Resume** kedua service.
Semua env var + volume `/data` (SQLite permanen) masih tersimpan, jadi langsung jalan.
Ini satu-satunya cara mempertahankan data lama tanpa migrasi.

---

## Setelah online

Ganti URL lama di dokumen:
- `Panduan_Penggunaan_Kosku_Kelompok8.docx` (baris "Alamat website")
- `BACA INI - Panduan.txt` (bagian HOSTING ONLINE)
- Laporan proyek (status prototipe → "Selesai" + link)
