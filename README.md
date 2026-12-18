# Decay

![Model Decay](preview-model.png)

Game FPS survival zombie untuk Android. Kamu terjebak di jalanan kota mati
saat senja berkabut — gelombang zombie datang tanpa henti, dan satu-satunya
jalan keluar adalah bertahan selama mungkin.

Dibuat oleh **VyokerDEV**. Versi **v0.1.0**.

## Fitur

- FPS sungguhan di Android native (Kotlin) dengan mesin 3D Three.js
  yang berjalan offline di dalam APK — tidak butuh internet saat main.
- Gerakan kamera hidup ala bodycam: head-bob saat berjalan, weapon sway
  mengikuti arah pandang, recoil yang pulih halus, bidik ADS, miring
  (roll) saat strafing, FOV melebar saat sprint, dan hentakan kamera
  saat mendarat dari lompatan. Semua pergerakan memakai peredaman
  eksponensial yang tidak tergantung frame rate, jadi terasa mulus.
- Zombie bermodel 3D (GLB) dengan animasi prosedural: lengan terangkat,
  kaki melangkah bergantian, badan dan kepala bergoyang. Mereka mengejar,
  saling menghindar, dan menyerang dari jarak dekat.
- Headshot memberi damage 2,5x dan bonus skor. Ada hitmarker, tracer,
  muzzle flash, dan crosshair yang menyebar saat menembak/bergerak.
- Sistem gelombang: tiap gelombang zombie bertambah banyak, lebih kuat,
  dan lebih cepat. Zombie bisa menjatuhkan amunisi dan kotak P3K.
- Kota mati berkabut: jalan aspal bermarka, deretan bangunan berjendela
  menyala redup, lampu jalan, mobil rongsok, peti, tong, pohon mati,
  barikade, bulan, dan debu melayang.
- Audio prosedural (tanpa file suara): tembakan, isi ulang, erangan
  zombie berdasarkan jarak, angin, dan bunyi kena serangan.
- Skor tertinggi tersimpan di perangkat. Getaran saat kena serangan.
- Bila model GLB gagal dimuat, game otomatis memakai model cadangan
  sederhana — tidak pernah layar hitam.

## Kontrol

Layar sentuh (landscape):

| Kontrol | Fungsi |
| --- | --- |
| Joystick kiri (muncul di titik sentuh) | Bergerak; dorong penuh ke depan untuk sprint |
| Geser sisi kanan layar | Melihat sekeliling |
| Tombol TEMBAK (tahan) | Menembak otomatis |
| Tombol BIDIK | Bidik ADS (senapan ke tengah, lebih akurat) |
| Tombol ISI ULANG | Isi ulang peluru |
| Tombol LOMPAT | Melompat |
| Tombol SPRINT (tahan) | Berlari |
| Tombol NGESOT | Meluncur rendah ala Blood Strike (saat sprint/berlari kencang); tetap bisa menembak, lompat saat ngesot mempertahankan momentum |
| Tombol PERIKSA | Animasi periksa senjata gaya review: senapan diputar, tangan mengelus handguard dan menepuk magazen |
| Tombol jeda / suara di atas | Pause dan bisu |

Keyboard + mouse (untuk tes di desktop): WASD bergerak, seret mouse untuk
melihat, klik tahan untuk menembak, klik kanan atau tombol BIDIK untuk ADS,
R isi ulang, Shift sprint, Space lompat, C ngesot, I periksa senjata, Esc/P pause.

## Cara build APK

APK dibangun otomatis oleh GitHub Actions setiap push ke branch `main`:

1. Push repo ini ke GitHub.
2. Buka tab **Actions**, tunggu workflow **Build APK** selesai hijau.
3. Unduh artefak **Decay-apk**, isinya `Decay-v0.1.0.apk`.
4. Instal APK di HP Android (izinkan instal dari sumber tidak dikenal).

Signing: bila secret `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`,
dan `KEY_PASSWORD` terisi keystore yang valid, APK ditandatangani keystore
permanen itu. Bila tidak, workflow membuat keystore debug sementara dan
build tetap berhasil (update berikutnya mungkin perlu uninstall dulu).

Build lokal (opsional, butuh JDK 17 + Android SDK 35 + Gradle 8.7):

```bash
gradle assembleRelease
# hasil: app/build/outputs/apk/release/app-release.apk
```

## Struktur proyek

```text
decay/
├── .github/workflows/build-apk.yml   # CI: build APK + artefak
├── app/
│   ├── build.gradle.kts              # package com.decay.fps
│   └── src/main/
│       ├── AndroidManifest.xml       # landscape, hardware accelerated
│       ├── java/com/decay/fps/MainActivity.kt
│       │                             # host native: WebView immersive,
│       │                             # bridge simpan/getar/keluar
│       ├── res/                      # ikon launcher, tema, nama aplikasi
│       └── assets/
│           ├── index.html            # HUD, menu, tombol sentuh
│           ├── style.css             # gaya gelap coklat-emas-merah
│           ├── game.js               # seluruh gameplay FPS
│           ├── three.min.js          # Three.js r128 (offline)
│           ├── GLTFLoader.js         # pemuat model GLB r128
│           └── models/               # zombie.glb, senapan.glb, peti.glb,
│                                     # tong.glb, pohon-mati.glb,
│                                     # mobil-rongsok.glb
├── build.gradle.kts                  # AGP 8.5.2, Kotlin 1.9.24
└── settings.gradle.kts
```

## Kredit dan lisensi

- Game: VyokerDEV.
- Mesin 3D: [Three.js](https://threejs.org) r128, lisensi MIT:

```text
The MIT License (MIT)

Copyright © 2010-2021 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
