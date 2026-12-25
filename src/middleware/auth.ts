import { FastifyReply, FastifyRequest } from 'fastify';
import { loadConfig } from '../config/env';
import { timingSafeEqualSecret } from '../utils/sanitization';

export async function requireAdminApiKey(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  const config = loadConfig();
  if (!config.ADMIN_API_KEY) {
    await reply.code(503).send({
      error: {
        code: 'ADMIN_DISABLED',
        message: 'ADMIN_API_KEY is not configured.',
      },
    });
    return;
  }

  const provided = request.headers['x-admin-key'];
  if (typeof provided !== 'string' || !timingSafeEqualSecret(provided, config.ADMIN_API_KEY)) {
    await reply.code(401).send({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Invalid admin API key.',
      },
    });
  }
}
