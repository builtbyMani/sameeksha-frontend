# Sanjeevani — Expo Mobile Frontend

Mobile app (Expo, React Native, TypeScript, Expo Router) for checking medicine interactions alongside regular daily prescriptions, connected to the [sameeksha](https://github.com/builtbyMani/sameeksha) backend.

## Features

- **Home (`app/(tabs)/index.tsx`)** — Scan a medicine strip (`expo-camera` / `expo-image-picker`), search by brand or salt, toggle common medicines, review plain-English warnings with collapsible doctor/pharmacist details, and ask questions by voice (`en-IN` / `te-IN`).
- **Compare (`app/(tabs)/sandbox.tsx`)** — Compare 2 to 5 medicines together with client-side privacy guard against names, phone numbers, and IDs.
- **Medicines (`app/(tabs)/care-link.tsx`)** — View regular daily medicines, adjust kidney test reading (`eGFR`) with threshold haptics, inspect kidney trend chart (`react-native-svg`), and export a printable PDF summary (`expo-print` + `expo-sharing`).
- **Confirm-before-evaluate strip scan** — Resizes captured images to `<= 1600px` and re-POSTs confirmed brands to the stateless `/api/v1/demo/scan-strip` endpoint (30 s timeout).
- **Voice assistant (`src/components/VoiceAssistantBar.tsx`)** — Push-to-talk recording (`expo-audio`, max 25 s / 2 MiB), locked English & Telugu quick-ask chips, 6 s server TTS vs native `expo-speech` race, PHI-free payloads, and strict on-screen confirmation gating.

## Backend Endpoints Used

Expects the `sameeksha` FastAPI server (`uvicorn backend.main:app --host 0.0.0.0 --port 8000`):

- `GET /api/v1/health`
- `POST /api/v1/demo/evaluate`
- `GET /api/v1/demo/scan-health`
- `POST /api/v1/demo/scan-strip`
- `GET /api/v1/demo/voice-health`
- `POST /api/v1/demo/voice-prewarm`
- `POST /api/v1/demo/voice-query`
- `POST /api/v1/demo/voice-stt`
- `POST /api/v1/demo/voice-tts`

No API keys (`SARVAM_API_KEY`, `GROQ_API_KEY`, etc.) belong in this frontend app — they stay strictly on the backend server.

## Local Setup

```bash
npm install
cp .env.example .env
# Edit EXPO_PUBLIC_API_URL in .env (or tap the Settings icon in-app):
#   iOS simulator:    http://localhost:8000
#   Android emulator: http://10.0.2.2:8000
#   Physical phone:   http://<YOUR-LAN-IP>:8000

npx expo start -c
```

## Checks

```bash
npm run typecheck   # tsc --noEmit
npm test            # Node built-in test runner (unit tests for adapter, PHI guard, search, voice)
npx expo config --type public
```

## Notes

- **HTTPS for standalone Android builds:** Android 9+ release/dev-client builds block cleartext `http://` traffic by default. Serve the backend over HTTPS using Cloudflare Quick Tunnel (`cloudflared tunnel --url http://127.0.0.1:8000`) or Hugging Face Spaces Docker (16 GB RAM).
- **Repository separation:** Keep the Python backend (`sameeksha-main/`) ignored in `.gitignore` and separate from Metro/EAS bundles so Python files and large SQLite databases are never packaged into mobile builds.
- Offline fallback evaluates a small built-in rule set and does not replace live backend database checks.
- Clinical guidance only — always confirm medicine changes with a doctor or pharmacist.
