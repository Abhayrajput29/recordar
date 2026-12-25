import { FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../shared/errors';
import { logger } from '../config/logger';

export function globalErrorHandler(
  error: Error,
  request: FastifyRequest,
  reply: FastifyReply
): void {
  if (error instanceof AppError) {
    logger.warn(
      {
        code: error.code,
        statusCode: error.statusCode,
        path: request.url,
        method: request.method,
      },
      error.message
    );
    void reply.code(error.statusCode).send({
      error: {
        code: error.code,
        message: error.message,
      },
    });
    return;
  }

  const fastifyErr = error as { statusCode?: number };
  if (fastifyErr.statusCode && fastifyErr.statusCode >= 400 && fastifyErr.statusCode < 500) {
    void reply.code(fastifyErr.statusCode).send({
      error: {
        code: 'BAD_REQUEST',
        message: error.message,
      },
    });
    return;
  }

  logger.error(
    { err: error, path: request.url, method: request.method },
    'Unhandled server error'
  );
  void reply.code(500).send({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred.',
    },
  });
}
