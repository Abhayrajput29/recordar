import pino from 'pino';
import { loadConfig } from './env';

const config = loadConfig();

const redactPaths = [
  'req.headers.authorization',
  'req.headers["x-admin-key"]',
  'req.headers["x-hub-signature-256"]',
  'accessToken',
  'apiKey',
  'token',
  'password',
  '*.accessToken',
  '*.apiKey',
  '*.OPENAI_API_KEY',
  '*.WHATSAPP_ACCESS_TOKEN',
  '*.WHATSAPP_APP_SECRET',
  '*.DATABASE_URL',
];

export const logger = pino({
  level: config.NODE_ENV === 'test' ? 'silent' : config.LOG_LEVEL,
  redact: {
    paths: redactPaths,
    censor: '[REDACTED]',
  },
  ...(config.NODE_ENV === 'development'
    ? {
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:standard',
            ignore: 'pid,hostname',
          },
        },
      }
    : {}),
});

export type Logger = typeof logger;
