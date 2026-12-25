# Sanjeevani — Expo Mobile Frontend

Mobile app (Expo, React Native, TypeScript, Expo Router) for checking medicine interactions alongside regular daily prescriptions, connected to the [sameeksha](https://github.com/builtbyMani/sameeksha) backend.

## Features

- **Home (`app/(tabs)/index.tsx`)** — Scan a medicine strip (`expo-image-picker` camera/photo library — `expo-camera` is not used), search by brand or salt, toggle common medicines, review one calm status-summary card (details expandable; unknown-severity stays UNASSESSED and never renders green), search top Indian brands locally, and ask questions by voice (`en-IN` / `te-IN`).
- **Compare (`app/(tabs)/sandbox.tsx`)** — Compare 2 to 5 medicines together with client-side privacy guard against names, phone numbers, and IDs.
- **Medicines (`app/(tabs)/care-link.tsx`)** — View regular daily medicines, adjust kidney test reading (`eGFR`) with threshold haptics, inspect the kidney reading chart (`react-native-svg`; single today point only — no prior readings are recorded, so no trend is drawn), and export a printable PDF summary (`expo-print` + `expo-sharing`).
- **Confirm-before-evaluate strip scan** — Resizes captured images to `<= 1600px` and re-POSTs confirmed brands to the stateless `/api/v1/demo/scan-strip` endpoint (30 s timeout, `OCR_TIMEOUT_MS`).
- **Voice assistant (`src/components/VoiceAssistantBar.tsx`)** — Push-to-talk recording (`expo-audio`, max 25 s / 2 MiB), 6 English & Telugu quick-ask chips plus rotating examples (backend recognises 34 deterministic question forms — see backend `docs/voice-grammar.md`), 4.5 s server TTS vs native `expo-speech` race (`VOICE_TTS_RACE_MS`), PHI-free payloads, and strict on-screen confirmation gating.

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

```powershell
npm install
Copy-Item .env.example .env   # Windows PowerShell; macOS/Linux: cp .env.example .env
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

- Offline fallback evaluates a small built-in rule set and does not replace live backend database checks. Normalization fails closed: a missing/unrecognised `source`, `ddinter_available !== true`, or a missing/unrecognised/degraded `evidence_status` forces the result degraded + `UNASSESSED` (never assessed-clear); only a legit `backend_engine` + DDInter-available + `evidence_status=FULL` result keeps its status/counts. Degraded/offline/unassessed results are labelled as such in-app and in the shared PDF (one shared completeness helper drives the cards, Medicines tab and PDF stamps); a green "no new conflicts" card only appears for a complete live-engine check (`NO_NEW_ALERTS_ASSESSED`, not degraded, nothing unassessed, no missing labs, and no skin-applied/topical items — topical items are UNASSESSED for systemic interactions and suppress/reword the green card and PDF line).
- The patient shown is a synthetic demo patient (Ramesh Rao), not a real person.
- Server address and language are persisted on-device (`expo-file-system` `File` in `Paths.document`). Settings "Check again" tests the draft address locally and shows the result in the modal only — it never changes the saved address or the global health dot; an invalid draft shows an inline error instead of silently testing/saving the default. Global health (saved address only) refreshes on focus, on save, and every 30 s, and is marked stale/unknown if it is older than 90 s. "Ready" means the medicine-check engine + DDInter are loaded; strip scanning is claimed ready only when OCR is ready/available and the lexicon is loaded, otherwise the Settings copy says so separately.
- Cleartext HTTP: the demo backend runs on a trusted LAN over `http://<LAN-IP>:8000`, so Android sets `usesCleartextTraffic: true` in `app.json`. That Android flag is **global** (all hosts) — Expo config cannot scope it to private/LAN hosts without a native network-security config — while iOS is scoped via `NSAllowsLocalNetworking`. To compensate, Settings warns on any plain-HTTP address, and a non-private (public) `http://` host requires an explicit second-tap "Save anyway" confirmation; use `https://` for any server outside a trusted home/hospital LAN and never use plain HTTP on public Wi-Fi.
- Clinical guidance only — always confirm medicine changes with a doctor or pharmacist.
- CDSCO: intended/likely Class B, not yet licensed. Supports NABH MOM.4.e documentation — not NABH-compliant.
