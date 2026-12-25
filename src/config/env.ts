import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const booleanFromEnv = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  APP_BASE_URL: z.string().url().optional().or(z.literal('')),

  DEFAULT_TIMEZONE: z.string().default('Asia/Kolkata'),
  DEFAULT_LANGUAGE: z.enum(['en', 'hi', 'hinglish']).default('en'),

  DATABASE_URL: z.string().min(1).optional(),
  DATABASE_SSL: booleanFromEnv.default('false'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),

  WHATSAPP_API_VERSION: z.string().default('v22.0'),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  WHATSAPP_VERIFY_TOKEN: z.string().optional(),
  WHATSAPP_APP_SECRET: z.string().optional(),
  WHATSAPP_REMINDER_TEMPLATE_NAME: z.string().default('recordar_reminder_alert'),
  WHATSAPP_REMINDER_TEMPLATE_LANGUAGE: z.string().default('en_US'),
  WHATSAPP_SUMMARY_TEMPLATE_NAME: z.string().default('recordar_daily_summary'),
  WHATSAPP_ALLOWED_SENDERS: z.string().optional().default(''),

  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().url().optional().or(z.literal('')),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  OPENAI_TRANSCRIPTION_MODEL: z.string().default('whisper-1'),
  TRANSCRIPTION_API_KEY: z.string().optional(),
  TRANSCRIPTION_BASE_URL: z.string().url().optional().or(z.literal('')),
  OPENAI_VISION_MODEL: z.string().default('gpt-4o-mini'),
  OPENAI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
  AI_MIN_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.7),

  WHATSAPP_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(15000),

  MAX_MEDIA_SIZE_BYTES: z.coerce.number().int().min(1024).default(16 * 1024 * 1024),
  MAX_WEBHOOK_BODY_BYTES: z.coerce.number().int().min(1024).default(2 * 1024 * 1024),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(120),
  RATE_LIMIT_WINDOW: z.string().default('1 minute'),
  TEMP_MEDIA_DIR: z.string().default('./tmp/media'),
  DELETE_TEMP_MEDIA_AFTER_PROCESSING: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => v !== 'false' && v !== '0'),

  ADMIN_API_KEY: z.string().optional(),
});

export type AppConfig = z.infer<typeof envSchema> & {
  allowedSenders: Set<string>;
  isWhatsAppConfigured: boolean;
  isOpenAIConfigured: boolean;
  isDatabaseConfigured: boolean;
};

let cachedConfig: AppConfig | null = null;

export function loadConfig(override?: Record<string, string | undefined>): AppConfig {
  if (cachedConfig && !override) {
    return cachedConfig;
  }

  const parsed = envSchema.parse(override ?? process.env);
  const allowedSenders = new Set(
    parsed.WHATSAPP_ALLOWED_SENDERS.split(',')
      .map((s) => s.trim().replace(/^\+/, ''))
      .filter(Boolean)
  );

  const config: AppConfig = {
    ...parsed,
    allowedSenders,
    isWhatsAppConfigured: Boolean(
      parsed.WHATSAPP_PHONE_NUMBER_ID &&
        parsed.WHATSAPP_ACCESS_TOKEN &&
        parsed.WHATSAPP_VERIFY_TOKEN
    ),
    isOpenAIConfigured: Boolean(parsed.OPENAI_API_KEY),
    isDatabaseConfigured: Boolean(parsed.DATABASE_URL),
  };

  if (!override) {
    cachedConfig = config;
  }

  return config;
}

export function resetConfigCache(): void {
  cachedConfig = null;
}

export function getMissingIntegrationWarnings(config: AppConfig): string[] {
  const warnings: string[] = [];
  if (!config.isDatabaseConfigured) {
    warnings.push('DATABASE_URL is not set — PostgreSQL persistence is unavailable.');
  }
  if (!config.isWhatsAppConfigured) {
    warnings.push(
      'Meta WhatsApp Cloud API credentials (WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_ACCESS_TOKEN, WHATSAPP_VERIFY_TOKEN) are incomplete.'
    );
  }
  if (!config.WHATSAPP_APP_SECRET) {
    warnings.push(
      'WHATSAPP_APP_SECRET is not set — webhook HMAC-SHA256 signature verification must be configured before production.'
    );
  }
  if (!config.isOpenAIConfigured) {
    warnings.push('OPENAI_API_KEY is not set — AI intent extraction and voice transcription are unavailable.');
  }
  if (!config.ADMIN_API_KEY) {
    warnings.push('ADMIN_API_KEY is not set — admin endpoints will be disabled.');
  }
  return warnings;
}
