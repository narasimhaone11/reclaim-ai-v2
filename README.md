# Reclaim AI

Lost-and-found desks often receive descriptions and photos that never make it into the same searchable system. Reclaim AI brings those reports together, ranks possible matches, and keeps ownership clues private while the owner and finder coordinate handover.

```mermaid
flowchart LR
  Browser["React browser and Firebase Auth"] --> API["Express API"]
  API --> F["Cloud Firestore"]
  API --> E["Evidence and matching"]
  E --> G["Gemini"]
  E --> I["Investigation and notifications"]
  I --> F
  API --> V["Ownership review and handover"]
  V --> F
```

- React, TypeScript and Vite provide the responsive web app. Express serves the app and validates same-origin API requests.
- The evidence agent combines user input and optional Gemini extraction. The matching agent retrieves active opposite-type profiles and ranks available semantic, visual, spatial, temporal and distinctive evidence. Coverage is tracked separately. Scores are ranking signals.
- The investigation agent records supporting and contradictory evidence. The notification agent alerts the relevant party. The verification agent prepares advisory ownership assessments. An authorized reviewer approves handover and the recovery agent checks the code and physical confirmations.
- Firebase authenticates users. Firestore stores reports, restricted evidence, investigation state and matches. The deployment target is Vercel Hobby. See [deployment](docs/DEPLOYMENT.md) and the [engineering evaluation](docs/EVALUATION.md).

## Run locally

Use Node.js 24 and Bun. The project pins its dependencies in `bun.lock`.

```sh
bun install --frozen-lockfile
cp .env.example .env.local
# Set VITE_FIREBASE_API_KEY in .env.local to the Firebase web app key.
bun run dev
```

Open `http://localhost:3000`. Express serves both the frontend and the same-origin `/api/v1` endpoints. In development it mounts Vite as middleware. Use `bun run dev` for both services.

```sh
bun run lint
bun run lint:rules
bun run test
bun run build
bun run start
```

`bun run preview` also serves the production bundle through Express. The server binds to `0.0.0.0` and uses `PORT`, defaulting to 3000. `GET /api/v1/health` reports the presence of configuration.

## Firebase

The existing `firebase-applet-config.json` selects the Firebase project and named Firestore database. Enable Google Sign-In and authorize the frontend hostname in the existing project's Firebase Authentication settings. Add `localhost` if needed for local sign-in. Use an authorized account with a verified email.

The backend verifies Firebase ID tokens against Google’s signing keys. Ordinary reads and writes use the caller’s token. For trusted match, notification, claim and recovery writes, Vercel uses a dedicated service account through server-only environment variables. See the [deployment guide](docs/DEPLOYMENT.md) for the exact variable names. The emulator test injects a local test identity. Private media uses owner-scoped Firestore documents. The app resizes uploads and caps newly stored photos at 192 KiB decoded. Existing media remains readable. Object storage is a future production migration.

Roll out the service-identity-enabled server, reviewed rules and indexes together on the existing named database. Allow the indexes to finish building before switching traffic. The private-evidence creation rule checks report ownership with `getAfter`, allowing the report and evidence to be committed together. Test the rules in an isolated emulator or authorized staging environment first.

## Gemini and Vercel

- Set `GEMINI_API_KEY` in the ignored `.env.local` for local testing or as a server-only Vercel variable. The default `GEMINI_MODEL` is `gemini-3.1-flash-lite`.
- Preserve the existing `VERIFICATION_SEAL_SECRET` across deployments, including deployments that previously used the Gemini key as sealing material.
- Vercel serves `dist` with the Vite preset and sends same-origin API requests to a Node.js function. Set the Firebase web app key as `VITE_FIREBASE_API_KEY` at build time. Set Firebase authorized domains after the deployment hostname is known.
- The server saves each report before awaiting its investigation in the same request. Firestore retains the job and report if an instance is interrupted. My Reports can restart an unscheduled search or retry a failed or stale job. The current setup has no durable queue.

The browser sends a per-form `Idempotency-Key` for report creation. Reusing the same key as the same user returns the stored report and avoids a duplicate write. Use a new key for a new report. Retries of the same draft should keep the same key. Manual reporting works without Gemini. Photo analysis can be retried from either report form.

## Isolated verification

With the Firebase CLI installed, start the two local emulators:

```sh
firebase emulators:start --project demo-reclaim --config firebase.emulator.json --only auth,firestore
RECLAIM_FIREBASE_EMULATOR_TEST=1 bun run test
```

The demo project is isolated from live Firebase. To exercise a real multimodal request with your configured key:

```sh
RECLAIM_LIVE_GEMINI_TEST=1 node --env-file-if-exists=.env.local --test tests/firebase-emulator.test.ts
```

## Accessibility and efficiency

The interface uses labeled forms, keyboard focus indicators, a skip link, responsive navigation and reduced-motion styles. It lazy-loads major route panels, resizes photos before upload and reuses stored extraction and match evidence where possible. Large candidate and inbox queries are capped. See the evaluation for measured coverage and remaining limitations.
