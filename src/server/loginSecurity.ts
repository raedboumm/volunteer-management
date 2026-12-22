export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;
export const MAX_IP_LOGIN_ATTEMPTS = 10;
export const MAX_USERNAME_CONSECUTIVE_FAILURES = 5;

export interface LoginSecurityOptions {
  windowMs?: number;
  lockoutMs?: number;
  maxIpAttempts?: number;
  maxConsecutiveFailures?: number;
}

export type LoginCheckResult =
  | { allowed: true }
  | {
      allowed: false;
      reason: 'ip_rate_limit' | 'username_lockout';
      retryAfterSeconds: number;
      message: string;
    };

interface UserFailureState {
  consecutiveFailures: number;
  lockedUntil: number;
}

export class LoginSecurityTracker {
  private readonly windowMs: number;
  private readonly lockoutMs: number;
  private readonly maxIpAttempts: number;
  private readonly maxConsecutiveFailures: number;
  private readonly ipAttempts = new Map<string, number[]>();
  private readonly userFailures = new Map<string, UserFailureState>();

  constructor(options: LoginSecurityOptions = {}) {
    this.windowMs = options.windowMs ?? LOGIN_WINDOW_MS;
    this.lockoutMs = options.lockoutMs ?? LOGIN_LOCKOUT_MS;
    this.maxIpAttempts = options.maxIpAttempts ?? MAX_IP_LOGIN_ATTEMPTS;
    this.maxConsecutiveFailures =
      options.maxConsecutiveFailures ?? MAX_USERNAME_CONSECUTIVE_FAILURES;
  }

  checkAttempt(
    ip: string,
    username: string,
    nowMs: number = Date.now()
  ): LoginCheckResult {
    const ipKey = ip.trim() || 'unknown';
    const userKey = username.trim().toLowerCase();

    const cutoff = nowMs - this.windowMs;
    const recent = (this.ipAttempts.get(ipKey) ?? []).filter((ts) => ts > cutoff);
    if (recent.length > 0) {
      this.ipAttempts.set(ipKey, recent);
    } else {
      this.ipAttempts.delete(ipKey);
    }

    if (recent.length >= this.maxIpAttempts) {
      const oldest = recent[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      return {
        allowed: false,
        reason: 'ip_rate_limit',
        retryAfterSeconds,
        message:
          'تم تجاوز الحد الأقصى لمحاولات تسجيل الدخول من هذا العنوان (10 محاولات خلال 15 دقيقة). يرجى المحاولة لاحقاً.',
      };
    }

    if (userKey) {
      const state = this.userFailures.get(userKey);
      if (state && state.lockedUntil > nowMs) {
        const retryAfterSeconds = Math.max(1, Math.ceil((state.lockedUntil - nowMs) / 1000));
        return {
          allowed: false,
          reason: 'username_lockout',
          retryAfterSeconds,
          message:
            'تم قفل تسجيل الدخول لهذا الحساب لمدة 15 دقيقة بسبب تكرار المحاولات الفاشلة. يرجى المحاولة لاحقاً.',
        };
      }
      if (state && state.lockedUntil > 0 && state.lockedUntil <= nowMs) {
        this.userFailures.delete(userKey);
      }
    }

    recent.push(nowMs);
    this.ipAttempts.set(ipKey, recent);
    this.pruneIfNeeded(nowMs);
    return { allowed: true };
  }

  recordFailure(
    username: string,
    nowMs: number = Date.now()
  ): { lockedOutNow: boolean; consecutiveFailures: number } {
    const userKey = username.trim().toLowerCase();
    if (!userKey) {
      return { lockedOutNow: false, consecutiveFailures: 0 };
    }

    const existing = this.userFailures.get(userKey);
    const state: UserFailureState =
      existing && (existing.lockedUntil === 0 || existing.lockedUntil > nowMs)
        ? { ...existing }
        : { consecutiveFailures: 0, lockedUntil: 0 };

    state.consecutiveFailures += 1;
    if (state.consecutiveFailures >= this.maxConsecutiveFailures) {
      state.lockedUntil = nowMs + this.lockoutMs;
      state.consecutiveFailures = 0;
      this.userFailures.set(userKey, state);
      return { lockedOutNow: true, consecutiveFailures: this.maxConsecutiveFailures };
    }

    this.userFailures.set(userKey, state);
    return { lockedOutNow: false, consecutiveFailures: state.consecutiveFailures };
  }

  recordSuccess(username: string): void {
    const userKey = username.trim().toLowerCase();
    if (!userKey) return;
    this.userFailures.delete(userKey);
  }

  resetAll(): void {
    this.ipAttempts.clear();
    this.userFailures.clear();
  }

  private pruneIfNeeded(nowMs: number): void {
    if (this.ipAttempts.size > 1000) {
      const cutoff = nowMs - this.windowMs;
      for (const [key, timestamps] of this.ipAttempts.entries()) {
        const active = timestamps.filter((ts) => ts > cutoff);
        if (active.length === 0) {
          this.ipAttempts.delete(key);
        } else {
          this.ipAttempts.set(key, active);
        }
      }
    }
    if (this.userFailures.size > 1000) {
      for (const [key, state] of this.userFailures.entries()) {
        if (state.lockedUntil > 0 && state.lockedUntil <= nowMs) {
          this.userFailures.delete(key);
        }
      }
    }
  }
}

export function parseTrustProxyEnv(raw: string | undefined): boolean | number | string {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed === 'false' || trimmed === '0') {
    return false;
  }
  if (trimmed === 'true') {
    return true;
  }
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed);
  }
  return trimmed;
}

export function parseAllowedOrigins(raw: string | undefined): Set<string> {
  const result = new Set<string>();
  if (!raw) return result;
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      result.add(parsed.origin);
    } catch {
      result.add(trimmed.replace(/\/+$/, ''));
    }
  }
  return result;
}

export const VOLUNTEER_LOOKUP_WINDOW_MS = 60 * 1000;
export const MAX_VOLUNTEER_LOOKUPS_PER_MINUTE = 30;

export class UserLookupRateLimiter {
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly hitsByUser = new Map<number, number[]>();

  constructor(options: { windowMs?: number; maxRequests?: number } = {}) {
    this.windowMs = options.windowMs ?? VOLUNTEER_LOOKUP_WINDOW_MS;
    this.maxRequests = options.maxRequests ?? MAX_VOLUNTEER_LOOKUPS_PER_MINUTE;
  }

  checkLimit(
    userId: number,
    nowMs: number = Date.now()
  ): { allowed: true } | { allowed: false; retryAfterSeconds: number; message: string } {
    const cutoff = nowMs - this.windowMs;
    const recent = (this.hitsByUser.get(userId) ?? []).filter((ts) => ts > cutoff);
    if (recent.length > 0) {
      this.hitsByUser.set(userId, recent);
    } else {
      this.hitsByUser.delete(userId);
    }

    if (recent.length >= this.maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((recent[0] + this.windowMs - nowMs) / 1000));
      return {
        allowed: false,
        retryAfterSeconds,
        message:
          'تم تجاوز الحد الأقصى للاستعلام عن أرقام الهويات (30 استعلاماً في الدقيقة). يرجى الانتظار والمحاولة لاحقاً.',
      };
    }

    recent.push(nowMs);
    this.hitsByUser.set(userId, recent);
    if (this.hitsByUser.size > 1000) {
      for (const [id, timestamps] of this.hitsByUser.entries()) {
        const active = timestamps.filter((ts) => ts > cutoff);
        if (active.length === 0) {
          this.hitsByUser.delete(id);
        } else {
          this.hitsByUser.set(id, active);
        }
      }
    }

    return { allowed: true };
  }
}

