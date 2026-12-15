# POTLOKI Mobile (Expo React Native)

Versi mobile React Native untuk **POTLOKI - Potluck With Loki**, menggunakan `react-native-safe-area-context` (`SafeAreaProvider` & `SafeAreaView`) dan terhubung langsung ke database **Supabase** yang sama dengan versi web Vercel.

## Cara Menjalankan

```bash
cd mobile
npm install
npx expo start
```

Scan QR code dengan aplikasi **Expo Go** di Android atau iOS.

## Konfigurasi

Ubah konstanta berikut di bagian atas `App.js` sesuai acara kamu:
- `VALID_PIN` (default: `123457`)
- `WA_GROUP_URL` (link undangan grup WhatsApp tim)
- `STORY_URL` (default: `https://potluck-anggiandriansyah.vercel.app/story.html?embed=1`)
