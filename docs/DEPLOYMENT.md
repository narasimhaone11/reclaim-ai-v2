# Deploy Reclaim AI on Vercel Hobby

Vercel serves the Vite output from `dist` and routes `/api/*` to the Express Node.js function in `api/[...path].ts`. The API uses the same routes and authentication as the local server. Add the existing repository to Vercel only when ready to deploy.

## Vercel project settings

| Setting | Value |
| --- | --- |
| Framework preset | Vite |
| Root directory | Repository root |
| Node.js version | 24.x |
| Install command | `bun install --frozen-lockfile` |
| Build command | `bun run build` |
| Output directory | `dist` |
| Fluid Compute | Enabled |
| API function duration | 300 seconds, set by `vercel.json` |

Production deploys from `main`. Use Hobby only for an eligible personal, non-commercial project. Vercel usage, Google Gemini quotas, and Firebase quotas are separate. Do not enable billing or change plans to proceed.

## Environment variables

Add the following variables in **Vercel → Project → Settings → Environment Variables**. Select Production and any Preview environment where they are needed. Use a separate Firebase and Gemini test configuration if preview builds require isolation.

| Variable | Scope and value |
| --- | --- |
| `VITE_FIREBASE_API_KEY` | Required at build time. The existing Firebase web application's API key from Project settings → Your apps → SDK setup and configuration. This is the only key intended to reach the browser. |
| `GEMINI_API_KEY` | Server only, required for live photo analysis. Use an authorized Gemini Developer API key. |
| `VERIFICATION_SEAL_SECRET` | Server only, required for stable recovery across instances and deploys. Preserve the existing sealing material if prior records use it, including installations that previously fell back to the Gemini key. |
| `FIRESTORE_TRUSTED_WRITES` | Set to `service-account` for Vercel. |
| `FIRESTORE_SERVICE_ACCOUNT_EMAIL` | Server only. Email of a dedicated Google service account with the necessary Firestore data permissions. |
| `FIRESTORE_SERVICE_ACCOUNT_PRIVATE_KEY` | Server only. The service account's PKCS#8 PEM private key. Paste it into Vercel as a sensitive variable. The server accepts actual newlines or literal backslash-n escapes. |
| `GEMINI_MODEL` | Optional server setting. Defaults to `gemini-3.1-flash-lite`. |

The function exchanges a signed assertion for a short-lived Google OAuth token. It does not need a credential file. Leave `NODE_ENV` and `PORT` to the platform. Do not prefix any server secret with `VITE_`. Only create a service account key if your Google administrator authorizes it. If policy prohibits keys, obtain an approved credential strategy before enabling trusted writes. A missing trusted-write credential fails protected operations without falling back to the caller's credentials.

## Firebase rollout

The project and named Firestore database are in `firebase-applet-config.json`. Use those existing resources. Confirm Google Sign-In is enabled and add the exact deployed hostname in **Firebase Authentication → Settings → Authorized domains**. Add each preview hostname you use and `localhost` for local sign-in.

Grant the dedicated service account only the needed Firestore data access for the intended database. An IAM administrator can assign `roles/datastore.user`, scoped to the intended database where supported. The app verifies Firebase user tokens and checks authorization before using this service identity for trusted writes. Ordinary Firestore access continues to use the caller's token.

When authorized, review and roll out `firestore.rules` and `firestore.indexes.json` to the existing named database. Coordinate the server and rules rollout, save copies of the active rules and index settings, and verify index readiness before switching traffic. The deployment updates rules and index configuration without editing stored documents. Compare the checked-in indexes with the live set and retain any extra live indexes needed by other clients.

```sh
jq -n --arg db "$(jq -r .firestoreDatabaseId firebase-applet-config.json)" \
  '{firestore:[{database:$db,rules:"firestore.rules",indexes:"firestore.indexes.json"}]}' \
  > firebase.deploy.json
firebase deploy --project "$(jq -r .projectId firebase-applet-config.json)" \
  --config firebase.deploy.json --only firestore
```

## After deploying

Check `GET /api/v1/health`, a frontend deep link, and JSON responses for unknown API paths. Sign in with two authorized test accounts, verify a real Gemini photo response, submit paired reports, and complete the match, notification, claim, and handover flow.

The function saves each report before awaiting investigation. Vercel stops requests that exceed the function duration. Persisted jobs can be retried from My Reports after an interruption. In-memory rate limiting is per function instance.

## Local runtime

Run `bun install --frozen-lockfile`, configure `VITE_FIREBASE_API_KEY` in the ignored `.env.local`, and use `bun run dev`. The existing standalone Express server and Dockerfile remain available. For Docker, supply the public Firebase web key at build time through the `VITE_FIREBASE_API_KEY` build argument and inject server secrets at runtime. Cloud Run's optional metadata mode remains supported by the standalone server.
