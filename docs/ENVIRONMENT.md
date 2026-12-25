# Environment Variables

See `.env.example` for the full list of variables and defaults.

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string (Supabase) |
| `REDIS_URL` | Yes | Redis connection URL for BullMQ |
| `WHATSAPP_PHONE_NUMBER_ID` | Yes | Meta WhatsApp Phone Number ID |
| `WHATSAPP_ACCESS_TOKEN` | Yes | Permanent Meta System User token |
| `WHATSAPP_VERIFY_TOKEN` | Yes | Custom webhook verification token |
| `WHATSAPP_APP_SECRET` | Yes (prod) | Meta App Secret for `X-Hub-Signature-256` |
| `OPENAI_API_KEY` | Yes | OpenAI API key |
| `OPENAI_MODEL` | No | Chat/intent model (default `gpt-4o-mini`) |
| `OPENAI_TRANSCRIPTION_MODEL` | No | Voice STT model (default `whisper-1`) |
| `OPENAI_VISION_MODEL` | No | OCR model (default `gpt-4o-mini`) |
| `ADMIN_API_KEY` | Yes (prod) | Protects `/api/admin/*` endpoints |
| `WHATSAPP_ALLOWED_SENDERS` | No | Optional comma-separated E.164 allowlist |
