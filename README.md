# Sameeksha — Patient App

**Expo / React Native frontend for [Sameeksha](https://github.com/builtbyMani/sameeksha),
the delta-first medication reconciliation platform.**

> Medscape checks one prescription. Sameeksha catches what happens when
> three Indian doctors don't talk.

This app is the patient-facing surface: scan a medicine strip, check it
against your regular medicines, hear the answer in English or Telugu, and
save a summary PDF for your doctor or pharmacist. All clinical evaluation
happens in the deterministic backend engine — the app never invents a
clinical answer.

**Team Shouryanga — Manikanta Srigade & Manasa Patra**
Avishkaar Season 4, Physical Track finals build. Synthetic demo patient
only; not for clinical use. (Internal codename: Sanjeevani — Expo slug and
bundle IDs still carry it; display branding is Sameeksha.)

---

## Patient UI rule

The patient layer is a traffic light with one plain line. Nothing else.

| Signal | Meaning |
| --- | --- |
| 🔴 Dangerous | Ask your doctor first |
| 🟡 Check with doctor | A possible problem needs review |
| ⚪ Could not check | Ask a pharmacist — never shown as safe |
| 🟢 No problem found | In the pairs we could check — never worded as "safe" |

All technical detail — pair names, severity, mechanisms, coverage counts —
lives only in the expandable **Doctor & pharmacist details** layer. Unknown
severity can never render green. The home screen shows one calm status
card, not a wall of warnings. The app never tells a patient to start or
stop a medicine.

## Features

- **Home** — scan a medicine strip (camera or photo library via
  `expo-image-picker`), search Indian brands and salts (fuzzy, with
  "did you mean" suggestions — never a blank result for a common drug),
  toggle common medicines, and see one calm status card.
- **Confirm-before-evaluate scan** — lookalike brands (Zerodol-P vs
  Zerodol-SP, Telma vs Telma-H) force a confirm tap. Nothing is evaluated
  until the exact strip is confirmed. Images are resized to ≤1600 px
  before upload.
- **Compare** — check 2–5 medicines together, with a client-side privacy
  guard that blocks names, phone numbers and IDs from being sent.
- **Medicines (Care Link)** — regular daily medicines, kidney function
  (eGFR) adjustment with threshold haptics, and **Save summary as PDF**:
  bounded generation, verified file, share sheet with print-dialog
  fallback, and a loud readable error if export fails — never a dead
  button. Degraded/offline results are stamped as such in the PDF.
- **Voice assistant** — push-to-talk in English (`en-IN`) and Telugu
  (`te-IN`), 6 quick-ask chips, deterministic backend intents, PHI-free
  payloads, strict confirm gating. Server speech races native device
  speech so an answer is never spoken twice and never hangs.
- **Honest degraded states** — if the backend is unreachable or its
  database is not loaded, results are labelled degraded + `UNASSESSED`.
  A green card appears only for a complete live-engine check. Offline
  fallback uses a small built-in rule set and says so.

## Setup

Requires Node.js and the Sameeksha backend running (see the
[backend README](https://github.com/builtbyMani/sameeksha) — Python 3.12,
`uvicorn backend.main:app --host 0.0.0.0 --port 8000`, started at least
one minute before presenting for OCR pre-warm).

```bash
git clone https://github.com/builtbyMani/sameeksha-frontend.git
cd sameeksha-frontend
git checkout fork/overnight-2026-12-25
npm install
cp .env.example .env        # Windows PowerShell: Copy-Item .env.example .env
npx expo start -c
```

Then scan the QR code with Expo Go, or press `a` / `i` for an emulator.

## Backend URL configuration

Set `EXPO_PUBLIC_API_URL` in `.env`, or tap the Settings icon in-app
(persisted on-device):

| Target | URL |
| --- | --- |
| iOS simulator | `http://localhost:8000` |
| Android emulator | `http://10.0.2.2:8000` |
| Physical phone | `http://<YOUR-LAN-IP>:8000` |

The phone and backend laptop must be on the same Wi-Fi, and the backend
must bind `0.0.0.0`, not `127.0.0.1`. Settings "Check again" tests a draft
address without saving it; the health dot reflects only the saved address
and is marked stale if older than 90 seconds. "Ready" means the engine and
DDInter database are loaded; strip scanning is claimed ready only when OCR
and the lexicon are loaded too.

No API keys belong in this app. `SARVAM_API_KEY` and `GROQ_API_KEY` stay on
the backend server only.

**Cleartext HTTP:** the demo backend runs on a trusted LAN over plain HTTP
(Android `usesCleartextTraffic`, iOS local-networking exception). The app
warns on plain-HTTP addresses and requires a second-tap confirmation for
public hosts. Use HTTPS for any server outside a trusted LAN; never use
plain HTTP on public Wi-Fi.

## Backend endpoints used

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/health` | Engine readiness |
| `POST` | `/api/v1/demo/evaluate` | Delta reconciliation |
| `GET` | `/api/v1/demo/scan-health` | OCR readiness |
| `POST` | `/api/v1/demo/scan-strip` | Strip OCR + confirm tiers |
| `GET` | `/api/v1/demo/voice-health` | Speech provider status |
| `POST` | `/api/v1/demo/voice-prewarm` | Chip answer pre-generation |
| `POST` | `/api/v1/demo/voice-query` | Voice intent router |
| `POST` | `/api/v1/demo/voice-stt` | Speech-to-text |
| `POST` | `/api/v1/demo/voice-tts` | Text-to-speech |

## Checks

```bash
npm run typecheck   # tsc --noEmit, strict
npm test            # core + flows suites (Node test runner)
npx expo config --type public
```

Typecheck clean and **88 tests passing** (1 todo) on this branch, verified
25 Dec 2026 — including PDF export regression tests, PHI guard, search,
voice logic and degraded-state handling.

## Project structure

```text
app/(tabs)/index.tsx      Home — scan, search, status card
app/(tabs)/sandbox.tsx    Compare 2–5 medicines
app/(tabs)/care-link.tsx  Medicines, eGFR, PDF summary
src/components/           Voice bar, scan modal, confirm sheet, cards
src/lib/                  API client/adapter, PDF export, PHI guard,
                          fuzzy search, patient view model, voice logic
src/data/                 Top Indian brands and demo seed data
src/state/ src/theme/     App state and design tokens
tests/                    Core and flow test suites
```

## Status and caveats

- Synthetic demo patient (Ramesh Rao) — not a real person, not real data.
- Decision support only. Always confirm medicine changes with a doctor or
  pharmacist. `UNASSESSED` means could not check, not safe.
- CDSCO: intended/likely Class B, subject to classification, not yet
  licensed. Supports NABH MOM.4.e documentation — not NABH-compliant.
- Real foil-strip OCR accuracy and clinical accuracy are unmeasured; no
  accuracy figure should be quoted.
- Backend: [builtbyMani/sameeksha](https://github.com/builtbyMani/sameeksha)
  (demo branch `demo/peak-2026-12-25`).
