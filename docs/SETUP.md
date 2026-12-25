# Setup Guide

## Required External Accounts

1. **Supabase PostgreSQL** (or any PostgreSQL 15+ instance)
2. **Redis** (required by BullMQ persistent queues)
3. **Meta Developer Account** with WhatsApp Business Cloud API enabled
4. **OpenAI API Account** with access to the configured chat, transcription, and vision models

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in your real credentials.
3. Run database migrations:
   ```bash
   npm run migrate
   ```
4. Start Redis (e.g., locally via `brew services start redis` or Docker `docker run -p 6379:6379 redis:7-alpine`).
5. Start Recordar:
   ```bash
   npm run dev
   ```
6. Verify health endpoint:
   ```bash
   curl http://localhost:3000/health
   ```
