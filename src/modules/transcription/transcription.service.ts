import fs from 'fs';
import path from 'path';
import OpenAI from 'openai';
import { loadConfig } from '../../config/env';
import { logger } from '../../config/logger';
import { ConfigurationError, ExternalServiceError, ValidationError } from '../../shared/errors';
import { sanitizeFilename } from '../../utils/sanitization';

const SUPPORTED_AUDIO_MIMES = new Map<string, string>([
  ['audio/ogg', 'ogg'],
  ['audio/ogg; codecs=opus', 'ogg'],
  ['audio/mpeg', 'mp3'],
  ['audio/mp3', 'mp3'],
  ['audio/mp4', 'm4a'],
  ['audio/m4a', 'm4a'],
  ['audio/aac', 'm4a'],
  ['audio/wav', 'wav'],
  ['audio/x-wav', 'wav'],
  ['audio/webm', 'webm'],
]);

export interface TranscriptionResult {
  text: string;
  language: string | null;
  lowConfidence: boolean;
}

export class TranscriptionService {
  private readonly client: OpenAI | null;
  private readonly model: string;
  private readonly tempDir: string;
  private readonly deleteAfterProcessing: boolean;

  constructor(options?: {
    apiKey?: string;
    baseURL?: string;
    model?: string;
    tempDir?: string;
    deleteAfterProcessing?: boolean;
  }) {
    const config = loadConfig();
    const apiKey =
      options?.apiKey ??
      (config.TRANSCRIPTION_API_KEY || config.OPENAI_API_KEY);
    const baseURL =
      options?.baseURL ??
      (config.TRANSCRIPTION_API_KEY
        ? config.TRANSCRIPTION_BASE_URL || undefined
        : config.OPENAI_BASE_URL || undefined);
    this.model = options?.model ?? config.OPENAI_TRANSCRIPTION_MODEL;
    this.tempDir = path.resolve(options?.tempDir ?? config.TEMP_MEDIA_DIR);
    this.deleteAfterProcessing =
      options?.deleteAfterProcessing ?? config.DELETE_TEMP_MEDIA_AFTER_PROCESSING;
    this.client = apiKey
      ? new OpenAI({
          apiKey,
          ...(baseURL ? { baseURL } : {}),
          timeout: config.OPENAI_TIMEOUT_MS,
          maxRetries: 2,
        })
      : null;
  }

  static isSupportedAudioMime(mimeType: string): boolean {
    const base = mimeType.split(';')[0].trim().toLowerCase();
    return SUPPORTED_AUDIO_MIMES.has(mimeType.toLowerCase()) || SUPPORTED_AUDIO_MIMES.has(base);
  }

  static extensionForMime(mimeType: string): string {
    const lower = mimeType.toLowerCase().trim();
    const base = lower.split(';')[0].trim();
    return SUPPORTED_AUDIO_MIMES.get(lower) ?? SUPPORTED_AUDIO_MIMES.get(base) ?? 'ogg';
  }

  async transcribeBuffer(
    buffer: Buffer,
    mimeType: string,
    hintName = 'voice-note'
  ): Promise<TranscriptionResult> {
    if (!this.client) {
      throw new ConfigurationError('OPENAI_API_KEY is required for voice transcription.');
    }

    if (!buffer || buffer.byteLength === 0) {
      throw new ValidationError('Audio buffer is empty.');
    }

    const maxBytes = loadConfig().MAX_MEDIA_SIZE_BYTES;
    if (buffer.byteLength > maxBytes) {
      throw new ValidationError(
        `Audio file exceeds maximum allowed size (${buffer.byteLength} > ${maxBytes} bytes).`
      );
    }

    if (!TranscriptionService.isSupportedAudioMime(mimeType)) {
      throw new ValidationError(`Unsupported audio format: ${mimeType}`);
    }

    fs.mkdirSync(this.tempDir, { recursive: true });
    const ext = TranscriptionService.extensionForMime(mimeType);
    const filePath = path.join(
      this.tempDir,
      `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${sanitizeFilename(hintName)}.${ext}`
    );

    try {
      await fs.promises.writeFile(filePath, buffer);

      const response = await this.client.audio.transcriptions.create({
        file: fs.createReadStream(filePath),
        model: this.model,
        response_format: 'verbose_json',
        prompt:
          'Multilingual voice note in English, Hindi, or Hinglish about reminders, tasks, deadlines, calls, meetings, or personal notes.',
      });

      const text = (response.text ?? '').trim();
      const segments = (response as { segments?: Array<{ no_speech_prob?: number; avg_logprob?: number }> }).segments;

      // Conservative confidence heuristic: empty, extremely short, or high no_speech_prob / very low avg_logprob
      let lowConfidence = text.length < 3;
      if (segments && segments.length > 0) {
        const avgNoSpeech =
          segments.reduce((acc, s) => acc + (s.no_speech_prob ?? 0), 0) / segments.length;
        const avgLogProb =
          segments.reduce((acc, s) => acc + (s.avg_logprob ?? 0), 0) / segments.length;
        if (avgNoSpeech > 0.65 || avgLogProb < -1.2) {
          lowConfidence = true;
        }
      }

      return {
        text,
        language: (response as { language?: string }).language ?? null,
        lowConfidence,
      };
    } catch (err) {
      if (err instanceof ValidationError || err instanceof ConfigurationError) {
        throw err;
      }
      logger.error({ err, mimeType }, 'Audio transcription failed');
      throw new ExternalServiceError('Transcription', 'Failed to transcribe voice note');
    } finally {
      if (this.deleteAfterProcessing && fs.existsSync(filePath)) {
        await fs.promises.unlink(filePath).catch((unlinkErr) => {
          logger.warn({ err: unlinkErr, filePath }, 'Failed to delete temporary audio file');
        });
      }
    }
  }
}
