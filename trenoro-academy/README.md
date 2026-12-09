# TRENORO Academy — integration branch

This folder contains the restricted tutor gateway and a reproducible import of the audited TradeFlow archive. The original AnythingLLM fork stays intact. The academy calls only the gateway; the AnythingLLM server and its admin/API must stay on a private network. Do not deploy the original AnythingLLM UI to students. The mobile bundle must never contain the AnythingLLM API key, registry or lesson vectors.

## Import the existing academy
From this folder, run:
```sh
python3 import_tradeflow.py "/path/to/tradeflow---cursos-de-trading (4).zip"
cd app
npm install
npm run build
```
The importer verifies the exact original ZIP hash, copies the original components, replaces the Gemini service, disables the ungrounded simulator, removes the Gemini dependency and import map, redirects support to trenorosoporte@gmail.com, and prevents mock signup/payment by default. The original screens remain for local design preview with VITE_ACADEMY_DEMO=true only; never enable demo on production. The app folder is not generated in GitHub until the original archive is imported; commit app/ after reviewing it. Frontend VITE_ACADEMY_API_URL is the public gateway URL, not AnythingLLM. No secrets in VITE variables.

## Server setup
Use Node 22+. Configure a private AnythingLLM Docker instance with persistent storage, an embedding model suitable for Spanish, and a developer API key. Use an isolated instance or dedicated workspaces not reachable by students. Keep telemetry, agents, web/URL ingestion, external tools and direct UI access disabled; the tutor calls only vector-search. The gateway returns approved verbatim excerpts, not an LLM-generated answer, so no pretrained facts can be added. It is deliberately conservative; relevance and Spanish retrieval need calibration with real lessons. It does not support file attachments, commands, chat history or external search. No Gemini required.

Copy backend/.env.example to a private env file and configure the actual values. Run:
```sh
node --env-file=.env backend/knowledge.mjs bootstrap
node --env-file=.env backend/knowledge.mjs publish /private/approved-segments.json
node --env-file=.env backend/tutor.mjs
node --test backend/tutor.test.mjs
```
The private registry path must use a persistent volume accessible to both gateway and publishing CLI, with restrictive permissions and backups. Never commit it or the transcripts. Run only one publisher at a time. If a publication fails, the registry does not authorize that segment. Use revoke MARKER to deny access and remove its vectors; verify removal and storage retention before reclassifying content. Re-publish corrected content as a new segment after revocation. Workspace names must be distinct. Configure the same environment for publisher and gateway.

## Knowledge input
First transcribe your own video, annotate any chart context and review the text. Store the following JSON only in private storage (example uses placeholder text, not trading advice):
```json
[
  {"lesson":"Clase 1","level":1,"startSeconds":0,"text":"Texto de la explicación original del profesor, revisado y aprobado.","approved":true}
]
```
Each approved segment is 25–2500 characters. Level 1 indexes into all three spaces; level 2 into Pro and Institutional; level 3 only Institutional. The registry independently checks approval, minimum tier and exact excerpts before returning any result. If AnythingLLM changes metadata, score or chunk conventions, publishing/retrieval fails closed. No automatic video transcription or visual analysis is included yet.

## Real membership integration (required)
Implement a private POST endpoint in the existing identity/membership service and set MEMBERSHIP_VERIFY_URL. It must validate the user's bearer token or signed session cookie and the X-TRENORO-Service-Key header, query authoritative academy entitlement (not the signals plan and never the client-supplied tier), and respond only for a valid account:
```json
{"userId":"server-generated-user-id","academyPlan":"basic","active":true}
```
Allowed academyPlan values: basic, pro, elite. Return 401/403 on invalid session or entitlement, active:false for inactive access. The gateway rechecks every query and does not trust planId from the frontend. Configure ACADEMY_ORIGIN for browser requests; native app uses its real session access token (tutorService accepts an accessToken), secure token storage and HTTPS. Authentication, StoreKit purchase verification, and the native iOS shell are not implemented in this branch. The app's demo screens are not authentication. In production add distributed rate limits, abuse monitoring, server-side course/video access, and test real Apple transactions. Do not ship a mock payment flow.

## Before release
Test AnythingLLM with the actual fork/container, embedding and video material, including deliberate misindexing, downgrade, revocation, prompt injection, external questions and unauthorized users. Evaluate retrieval relevance and refusals. StoreKit and App Store setup are separate tasks. The original fork has full agents and external capabilities; they are not invoked by this gateway and must not be accessible to students. No public deployment, new infrastructure purchase or App Store submission has been performed.
