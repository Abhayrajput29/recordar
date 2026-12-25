# Testing & Deployment

## Automated Tests

```bash
npm test            # Run all unit, integration & E2E tests
npm run typecheck   # Verify strict TypeScript types
npm run build       # Production compilation check
```

Tests are isolated and do not require live OpenAI, Meta, PostgreSQL, or Redis credentials. Live end-to-end verification requires real credentials configured in `.env`.
