# TRENORO local staging — no production deployment

Use a local Docker installation and reviewed image versions. The stack publishes only loopback ports. Never expose AnythingLLM directly to students.

1. Copy backend/.env.example to backend/.env.staging. Create backend/.env.identity.staging and backend/.env.academy.staging from the respective examples in config/. Use the same randomly generated MEMBERSHIP_SERVICE_KEY across all three files. Keep secrets outside Git. Set ACADEMY_ORIGIN to the exact local frontend origin.
2. Set ANYTHINGLLM_IMAGE, OLLAMA_IMAGE and RAG_JWT_SECRET in a private .env file at this directory. Choose reviewed image tags/digests; no automatic latest tag.
3. Run docker compose -f compose.staging.yml config --quiet, then docker compose -f compose.staging.yml up -d --build. This downloads images and may use substantial local disk/RAM. No cloud resources are provisioned.
4. Run docker compose -f compose.staging.yml exec ollama ollama pull bge-m3. Configure AnythingLLM at http://127.0.0.1:3001 with local embeddings, LanceDB, private administrator account and developer API key. Verify provider settings in the instance; environment defaults may not override existing settings. Never enable cloud LLM credentials.
5. Set ANYTHINGLLM_API_KEY in backend/.env.staging and recreate tutor. Run docker compose -f compose.staging.yml exec tutor node backend/knowledge.mjs bootstrap.
6. Enable accounts only after configuring a verified Resend sender. The identity service otherwise exposes only private verification. Do not enable registration using real students until rate limiting, privacy and TLS are reviewed.
7. The academy media volume is read-only from the service. A trusted operator must populate it privately, using MP4 files with safe names and matching catalog entries. Never put videos in the repository.
8. Run regression suite and smoke checks. Real vector-search calibration, upload metadata compatibility and real Whisper processing must also pass. This document is an installation procedure, not evidence of a successful deployment.

Local endpoints: tutor 8080, account API 8082 (when enabled), education 8083, AnythingLLM admin 3001. Private verification 8081 is not published. Production needs HTTPS, an API proxy, persistent backups and deployment-specific security controls.

The frontend adapter supports bearer tokens and range request headers. Original TradeFlow UI and native playback integration are still separate work. Do not use a token in a video URL.
