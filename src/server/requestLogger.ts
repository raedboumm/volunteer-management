import type { NextFunction, Request, Response } from 'express';

export interface StructuredRequestLogEntry {
  timestamp: string;
  level: 'info';
  method: string;
  path: string;
  status: number;
  durationMs: number;
  userId: number | null;
}

export interface LoggableRequest {
  method: string;
  path?: string;
  baseUrl?: string;
  route?: { path?: unknown };
  user?: { id?: number };
}

/**
 * Normalizes a request path for structured logging without exposing query parameters
 * or sensitive identifiers (such as 10-digit national/iqama IDs).
 */
export function sanitizeRequestPathForLog(req: LoggableRequest): string {
  const routePath =
    req.route && typeof req.route.path === 'string' ? req.route.path : undefined;

  let normalizedPath: string;
  if (routePath) {
    const base = typeof req.baseUrl === 'string' ? req.baseUrl : '';
    normalizedPath = `${base}${routePath}` || '/';
  } else {
    const rawPath = typeof req.path === 'string' ? req.path : '/';
    normalizedPath = rawPath.split('?')[0] || '/';
  }

  return normalizedPath.replace(/\d{9,}/g, '[REDACTED]');
}

export function buildStructuredRequestLogEntry(params: {
  method: string;
  path: string;
  status: number;
  durationMs: number;
  userId: number | null;
  timestamp?: string;
}): StructuredRequestLogEntry {
  return {
    timestamp: params.timestamp ?? new Date().toISOString(),
    level: 'info',
    method: params.method,
    path: params.path,
    status: params.status,
    durationMs: Math.max(0, Math.round(params.durationMs * 100) / 100),
    userId: params.userId,
  };
}

export function createRequestLoggerMiddleware(
  logWriter: (line: string) => void = (line) => console.log(line)
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const startNs = process.hrtime.bigint();

    res.on('finish', () => {
      const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      const authedReq = req as LoggableRequest;
      const userId =
        typeof authedReq.user?.id === 'number' && Number.isInteger(authedReq.user.id)
          ? authedReq.user.id
          : null;

      const entry = buildStructuredRequestLogEntry({
        method: req.method,
        path: sanitizeRequestPathForLog(authedReq),
        status: res.statusCode,
        durationMs: elapsedMs,
        userId,
      });

      logWriter(JSON.stringify(entry));
    });

    next();
  };
}
