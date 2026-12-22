import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import dotenv from 'dotenv';
import helmet from 'helmet';
import {
  authenticateUser,
  changeUserPassword,
  closeDb,
  createUserAccount,
  deleteExpiredSessions,
  deleteSession,
  deleteUserAccount,
  getDb,
  getUserBySessionToken,
  listUsersForAdmin,
  recordAuthAuditEvent,
  resolveDataDir,
  updateUserAccount,
} from './src/server/db.ts';
import { resolveBackupConfig, startBackupScheduler } from './src/server/backup.ts';
import { detectMissingTrustProxy, isSameOriginRequest } from './src/server/originCheck.ts';
import {
  LoginSecurityTracker,
  UserLookupRateLimiter,
  parseAllowedOrigins,
  parseTrustProxyEnv,
} from './src/server/loginSecurity.ts';
import { createRequestLoggerMiddleware } from './src/server/requestLogger.ts';
import {
  adminUpdateBlacklistEntry,
  bulkUpdateApplicantStatus,
  cancelOpportunity,
  createOpportunity,
  createParticipation,
  createPermitCancellationRequest,
  deleteOpportunityById,
  deleteParticipation,
  executePermitCancellationRequest,
  finalizeOpportunityScreening,
  findVolunteerByIdNumber,
  getApplicantById,
  getClosingReportByOpportunityId,
  getOpportunityById,
  getParticipationById,
  getPermitCancellationById,
  importApplicantsForOpportunity,
  listApplicantsByOpportunity,
  listBlacklistEntries,
  listClosingReports,
  listOpportunities,
  listParticipations,
  listPermitCancellations,
  listVolunteerAuditLogs,
  listVolunteers,
  resubmitPermitCancellationRequest,
  returnPermitCancellationRequest,
  reviewOpportunity,
  updateApplicantScreeningStatus,
  updateOpportunity,
  updateParticipation,
  upsertClosingReport,
} from './src/server/volunteerDb.ts';
import {
  buildSampleTemplateWorkbook,
  buildTawakkalnaWorkbook,
} from './src/server/excelWorkbooks.ts';
import {
  MAX_XLSX_UPLOAD_COLUMNS,
  MAX_XLSX_UPLOAD_ROWS,
  buildTawakkalnaExportRows,
  canUserAccessMosque,
  canUserAccessOpportunity,
  canUserCancelOpportunity,
  canUserDeleteOpportunity,
  canUserEditOpportunity,
  canUserExecutePermitCancellation,
  canUserImportOrScreenApplicants,
  canUserManageBlacklist,
  canUserManageHoursAndReports,
  canUserResubmitPermitCancellation,
  canUserReviewOpportunity,
  canUserScreenApplicants,
  canUserSubmitPermitCancellation,
  canUserViewAuditLogs,
  parseDelegatedPermissions,
  parseVolunteeringPlatformRows,
  sanitizeCellText,
  tawakkalnaRowsToCsv,
} from './src/lib/screening.ts';
import {
  computeVolunteerDashboardStats,
  filterOpportunities,
  filterParticipations,
  participationsToN2Csv,
  validateAdminReviewInput,
  validateClosingReportInput,
  validateOpportunityCancellationReason,
  validateOpportunityInput,
  validateParticipationInput,
  validatePermitCancellationInput,
  validatePermitCancellationReturnNotes,
} from './src/lib/volunteer.ts';
import type {
  ApplicantStatus,
  AuthUser,
  BlacklistStatus,
  MosqueScope,
  MosqueType,
  OpportunityStatus,
  UserRole,
  VolunteerGender,
} from './src/lib/types.ts';

dotenv.config({ quiet: true });

interface AuthedRequest extends Request {
  user?: AuthUser;
  sessionToken?: string;
}

function extractBearerToken(req: Request): string {
  const header = req.headers.authorization ?? '';
  if (header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return '';
}

const PASSWORD_CHANGE_ALLOWED_PATHS = new Set([
  '/api/auth/me',
  '/api/auth/logout',
  '/api/auth/change-password',
]);

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const user = getUserBySessionToken(token);
  if (!user) {
    res.status(401).json({ error: 'المصادقة مطلوبة. يرجى تسجيل الدخول.' });
    return;
  }
  if (user.mustChangePassword && !PASSWORD_CHANGE_ALLOWED_PATHS.has(req.path)) {
    res.status(403).json({
      code: 'PASSWORD_CHANGE_REQUIRED',
      error: 'يجب تغيير كلمة المرور قبل متابعة استخدام النظام.',
    });
    return;
  }
  req.user = user;
  req.sessionToken = token;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'المصادقة مطلوبة.' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'صلاحيات الأدمن العام مطلوبة للوصول إلى هذا القسم.' });
    return;
  }
  next();
}

function requireSupervisorOrAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'المصادقة مطلوبة.' });
    return;
  }
  if (!canUserViewAuditLogs(req.user)) {
    res.status(403).json({ error: 'صلاحيات الإشراف أو الإدارة العامة مطلوبة.' });
    return;
  }
  next();
}

async function startServer(): Promise<void> {
  const db = getDb();

  const app = express();
  app.disable('x-powered-by');
  app.use(createRequestLoggerMiddleware());

  const isProduction = process.env.NODE_ENV === 'production';
  const trustProxySetting = parseTrustProxyEnv(process.env.TRUST_PROXY);
  app.set('trust proxy', trustProxySetting);

  if (isProduction && trustProxySetting === false) {
    let warnedMissingTrustProxy = false;
    app.use((req, _res, next) => {
      if (!warnedMissingTrustProxy) {
        const warning = detectMissingTrustProxy(req.headers, trustProxySetting);
        if (warning) {
          warnedMissingTrustProxy = true;
          console.warn(warning);
        }
      }
      next();
    });
  }

  const allowedOrigins = parseAllowedOrigins(process.env.ALLOWED_ORIGIN);
  const connectSources = ["'self'", ...Array.from(allowedOrigins)];
  if (!isProduction) {
    connectSources.push('ws:', 'wss:');
  }

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          baseUri: ["'self'"],
          objectSrc: ["'none'"],
          scriptSrc: isProduction ? ["'self'"] : ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          fontSrc: ["'self'", 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: connectSources,
          formAction: ["'self'"],
          ...(isProduction ? { frameAncestors: ["'self'"] } : { frameAncestors: null }),
          upgradeInsecureRequests: null,
        },
      },
      strictTransportSecurity: isProduction
        ? {
            maxAge: 15552000,
            includeSubDomains: true,
          }
        : false,
      xFrameOptions: isProduction ? { action: 'sameorigin' } : false,
      crossOriginOpenerPolicy: isProduction ? { policy: 'same-origin' } : false,
    })
  );

  app.use((req, res, next) => {
    const requestOrigin = req.headers.origin;
    if (!requestOrigin) {
      next();
      return;
    }

    // Compare host only (not scheme): behind a TLS-terminating proxy Express sees
    // "http" while browsers send "https://..." as the Origin of same-origin writes.
    const isSameOrigin = isSameOriginRequest(requestOrigin, req.get('host'));
    const isConfiguredOrigin = allowedOrigins.has(requestOrigin);

    res.setHeader('Vary', 'Origin');
    if (isSameOrigin || isConfiguredOrigin) {
      res.setHeader('Access-Control-Allow-Origin', requestOrigin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      next();
      return;
    }

    if (req.method === 'OPTIONS' || req.path.startsWith('/api')) {
      res.status(403).json({ error: 'مصدر الطلب (Origin) غير مصرح به.' });
      return;
    }
    next();
  });

  const defaultJsonParser = express.json({ limit: '1mb' });
  const applicantsImportJsonParser = express.json({ limit: '10mb' });
  // Closing reports carry up to 4 base64 field photos (each capped by
  // MAX_CLOSING_PHOTO_DATA_URL_LENGTH in validateClosingReportInput).
  const closingReportJsonParser = express.json({ limit: '9mb' });
  app.use((req, res, next) => {
    if (
      req.method === 'POST' &&
      /^\/api\/opportunities\/[^/]+\/applicants\/import\/?$/.test(req.path)
    ) {
      applicantsImportJsonParser(req, res, next);
      return;
    }
    if (req.method === 'POST' && /^\/api\/closing-reports\/?$/.test(req.path)) {
      closingReportJsonParser(req, res, next);
      return;
    }
    defaultJsonParser(req, res, next);
  });

  // Express 5 leaves req.body undefined when a request has no JSON body;
  // handlers and validators expect an object (Express 4 behaviour).
  app.use((req, _res, next) => {
    if (req.body === undefined) req.body = {};
    next();
  });

  // Body-parser errors (oversized or malformed JSON) are answered as JSON so the
  // client shows the real reason instead of a generic "server unreachable" message.
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const status =
      typeof err === 'object' && err !== null && 'status' in err
        ? Number((err as { status: unknown }).status)
        : 0;
    const type =
      typeof err === 'object' && err !== null && 'type' in err
        ? String((err as { type: unknown }).type)
        : '';
    if (status === 413 || type === 'entity.too.large') {
      res.status(413).json({
        error: 'حجم البيانات المرسلة أكبر من الحد المسموح. يرجى تقليل عدد الصور أو حجمها ثم المحاولة مجدداً.',
      });
      return;
    }
    if (type === 'entity.parse.failed') {
      res.status(400).json({ error: 'صيغة البيانات المرسلة غير صالحة.' });
      return;
    }
    next(err);
  });

  const loginTracker = new LoginSecurityTracker();
  const volunteerLookupLimiter = new UserLookupRateLimiter();

  // Health check
  app.get('/api/health', (_req, res) => {
    try {
      const row = db.prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
      if (!row || row.ok !== 1) {
        res.status(503).json({ ok: false, error: 'Database health check failed.' });
        return;
      }
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false, error: 'Database unavailable.' });
    }
  });

  // Authentication endpoints
  app.post('/api/auth/login', (req, res) => {
    const username = typeof req.body?.username === 'string' ? req.body.username : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';

    const securityCheck = loginTracker.checkAttempt(clientIp, username);
    if (!securityCheck.allowed) {
      res.setHeader('Retry-After', String(securityCheck.retryAfterSeconds));
      res.status(429).json({ error: securityCheck.message });
      return;
    }

    if (!username.trim() || !password) {
      res.status(400).json({ error: 'اسم المستخدم وكلمة المرور مطلوبان.' });
      return;
    }

    const result = authenticateUser(username, password);
    if ('error' in result) {
      const failure = loginTracker.recordFailure(username);
      recordAuthAuditEvent(
        'login_failed',
        username,
        clientIp,
        result.status === 403 ? 'حساب معطل' : 'بيانات دخول غير صحيحة'
      );
      if (failure.lockedOutNow) {
        recordAuthAuditEvent('lockout', username, clientIp);
      }
      res.status(result.status).json({ error: result.error });
      return;
    }

    loginTracker.recordSuccess(username);
    recordAuthAuditEvent('login_success', result.user.username, clientIp);
    res.json(result);
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.user });
  });

  app.post('/api/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (!currentPassword || !newPassword) {
      res.status(400).json({ error: 'كلمة المرور الحالية والجديدة مطلوبتان.' });
      return;
    }

    const result = changeUserPassword(
      req.user!.id,
      currentPassword,
      newPassword,
      req.sessionToken
    );
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ user: result.user });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    if (req.sessionToken) {
      deleteSession(req.sessionToken);
    }
    res.json({ ok: true });
  });

  // Volunteer & Opportunities Dashboard (strictly scoped by user.mosqueScope)
  app.get('/api/dashboard', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const opportunities = listOpportunities(db, actor);
    const participations = listParticipations(db, undefined, actor);
    const volunteers = listVolunteers(db, actor);
    const closingReports = listClosingReports(db, actor);
    const permitCancellations = listPermitCancellations(db, actor);
    const blacklistEntries = listBlacklistEntries(db, undefined, actor);
    const stats = computeVolunteerDashboardStats(
      opportunities,
      participations,
      volunteers,
      closingReports,
      undefined,
      { permitCancellations, blacklistEntries }
    );
    const recentAuditLogs = canUserViewAuditLogs(actor)
      ? listVolunteerAuditLogs(db, actor).slice(0, 12)
      : [];
    const usersCount =
      actor.role === 'admin' && actor.mosqueScope === 'all'
        ? listUsersForAdmin().length
        : actor.role === 'supervisor'
          ? listUsersForAdmin(actor.mosqueScope).length
          : actor.role === 'operator'
            ? listUsersForAdmin(actor.mosqueScope).filter((u) => u.role === 'operator').length
            : 1;

    res.json({
      stats,
      recentAuditLogs,
      usersCount,
    });
  });

  // Opportunities (ن-1) — strictly scoped by user.mosqueScope
  app.get('/api/opportunities', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const all = listOpportunities(db, actor);
    const rawMosque = typeof req.query.mosque === 'string' ? req.query.mosque : 'all';
    const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'all';
    const validStatuses: Array<'all' | OpportunityStatus> = [
      'all',
      'pending',
      'completed',
      'returned',
      'published',
      'closed',
      'cancelled',
    ];
    const mosque: 'all' | MosqueType =
      actor.mosqueScope !== 'all'
        ? actor.mosqueScope
        : rawMosque === 'المسجد الحرام' || rawMosque === 'المسجد النبوي'
          ? rawMosque
          : 'all';
    const status = validStatuses.includes(rawStatus as 'all' | OpportunityStatus)
      ? (rawStatus as 'all' | OpportunityStatus)
      : 'all';

    const filtered = filterOpportunities(all, {
      search: typeof req.query.search === 'string' ? req.query.search : '',
      mosque,
      status,
      field: typeof req.query.field === 'string' ? req.query.field : '',
    });

    res.json({ opportunities: filtered, totalCount: all.length });
  });

  app.post('/api/opportunities', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const rawBody =
      actor.role === 'agency' && actor.agencyName
        ? { ...req.body, agencyName: actor.agencyName }
        : req.body;
    const validation = validateOpportunityInput(rawBody);
    if (!validation.valid || !validation.normalized) {
      res.status(400).json({
        error: 'فشل التحقق من بيانات طلب الفرصة (ن-1). يرجى تصحيح الحقول المحددة.',
        errors: validation.errors,
      });
      return;
    }

    if (!canUserAccessMosque(actor, validation.normalized.mosque)) {
      res.status(403).json({
        error: `غير مصرح لك بطرح فرص خارج نطاق (${actor.mosqueScope}).`,
      });
      return;
    }

    if (actor.role === 'agency' && actor.agencyName) {
      validation.normalized.agencyName = actor.agencyName;
    }

    const created = createOpportunity(db, validation.normalized, actor);
    res.status(201).json({ opportunity: created });
  });

  app.put('/api/opportunities/:id', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرف الفرصة غير صالح.' });
      return;
    }

    const existing = getOpportunityById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'الفرصة التطوعية غير موجودة.' });
      return;
    }

    if (!canUserAccessOpportunity(actor, existing)) {
      res.status(403).json({ error: 'غير مصرح لك بالوصول إلى فرص جهة أو نطاق آخر.' });
      return;
    }

    if (!canUserEditOpportunity(actor, existing)) {
      res.status(403).json({
        error: 'لا يمكن تعديل طلب معتمد أو منشور إلا من خلال المشرف أو الموظف المفوض أو الأدمن العام.',
      });
      return;
    }

    const rawBody =
      actor.role === 'agency' && actor.agencyName
        ? { ...req.body, agencyName: actor.agencyName }
        : req.body;
    const validation = validateOpportunityInput(rawBody);
    if (!validation.valid || !validation.normalized) {
      res.status(400).json({
        error: 'فشل التحقق من بيانات طلب الفرصة (ن-1). يرجى تصحيح الحقول المحددة.',
        errors: validation.errors,
      });
      return;
    }

    if (!canUserAccessMosque(actor, validation.normalized.mosque)) {
      res.status(403).json({
        error: `غير مصرح لك بتحويل الفرصة خارج نطاق (${actor.mosqueScope}).`,
      });
      return;
    }

    if (actor.role === 'agency' && actor.agencyName) {
      validation.normalized.agencyName = actor.agencyName;
    }

    const updated = updateOpportunity(db, id, validation.normalized, actor);
    res.json({ opportunity: updated });
  });

  app.patch('/api/opportunities/:id/review', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرف الفرصة غير صالح.' });
      return;
    }

    const existing = getOpportunityById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'الفرصة التطوعية غير موجودة.' });
      return;
    }

    if (!canUserReviewOpportunity(actor, existing.mosque)) {
      res.status(403).json({
        error: `غير مصرح لك بمراجعة أو إطلاق فرص (${existing.mosque}).`,
      });
      return;
    }

    const validation = validateAdminReviewInput(req.body);
    if (!validation.valid || !validation.normalized) {
      res.status(400).json({
        error: 'فشل التحقق من بيانات اعتماد الإدارة العامة.',
        errors: validation.errors,
      });
      return;
    }

    const updated = reviewOpportunity(db, id, validation.normalized, actor);
    res.json({ opportunity: updated });
  });

  app.patch('/api/opportunities/:id/cancel', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرف الفرصة غير صالح.' });
      return;
    }

    const existing = getOpportunityById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'الفرصة التطوعية غير موجودة.' });
      return;
    }

    if (!canUserCancelOpportunity(actor, existing)) {
      res.status(403).json({ error: 'غير مصرح لك بإلغاء طلب هذه الفرصة.' });
      return;
    }

    const reasonCheck = validateOpportunityCancellationReason(req.body?.reason);
    if (!reasonCheck.valid || !reasonCheck.normalized) {
      res.status(400).json({ error: reasonCheck.error ?? 'يرجى إدخال سبب الإلغاء.' });
      return;
    }

    const result = cancelOpportunity(db, id, reasonCheck.normalized, actor);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ opportunity: result });
  });

  app.delete(
    '/api/opportunities/:id',
    requireAuth,
    requireSupervisorOrAdmin,
    (req: AuthedRequest, res) => {
      const actor = req.user!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'معرف الفرصة غير صالح.' });
        return;
      }

      const existing = getOpportunityById(db, id);
      if (!existing) {
        res.status(404).json({ error: 'الفرصة التطوعية غير موجودة.' });
        return;
      }

      if (!canUserDeleteOpportunity(actor, existing.mosque)) {
        res.status(403).json({
          error: `غير مصرح لك بحذف فرص (${existing.mosque}).`,
        });
        return;
      }

      deleteOpportunityById(db, id, actor);
      res.json({ ok: true });
    }
  );

  // ==========================================================================
  // Applicant Screening, Excel Import & Tawakkalna Export (Stage 2)
  // ==========================================================================
  app.get('/api/screening/sample-template', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const actor = req.user!;
      const requestedMosque = req.query.mosque === 'المسجد النبوي' ? 'المسجد النبوي' : 'المسجد الحرام';
      const mosque: MosqueType =
        actor.mosqueScope === 'all' ? requestedMosque : (actor.mosqueScope as MosqueType);
      const workbook = buildSampleTemplateWorkbook(mosque);
      const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="volunteering-platform-template.xlsx"`
      );
      res.send(buffer);
    } catch {
      res.status(500).json({ error: 'تعذر إنشاء نموذج Excel التجريبي حالياً.' });
    }
  });

  app.get('/api/opportunities/:id/applicants', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرف الفرصة غير صالح.' });
      return;
    }
    const opportunity = getOpportunityById(db, id);
    if (!opportunity) {
      res.status(404).json({ error: 'الفرصة التطوعية غير موجودة.' });
      return;
    }
    if (!canUserAccessOpportunity(actor, opportunity)) {
      res.status(403).json({ error: 'غير مصرح لك بالاطلاع على متقدمي فرصة جهة أو نطاق آخر.' });
      return;
    }
    const applicants = listApplicantsByOpportunity(db, id);
    res.json({ opportunity, applicants });
  });

  app.post('/api/opportunities/:id/applicants/import', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرف الفرصة غير صالح.' });
      return;
    }
    const opportunity = getOpportunityById(db, id);
    if (!opportunity) {
      res.status(404).json({ error: 'الفرصة التطوعية غير موجودة.' });
      return;
    }
    if (!canUserImportOrScreenApplicants(actor, opportunity.mosque)) {
      res.status(403).json({
        error: 'رفع قوائم المتقدمين من منصة العمل التطوعي مقتصر على مشرف الحرم أو الموظف المفوض.',
      });
      return;
    }

    const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : null;
    if (!rawRows || rawRows.length === 0) {
      res.status(400).json({ error: 'لم يتم إرسال أي صفوف للاستيراد.' });
      return;
    }
    if (rawRows.length > MAX_XLSX_UPLOAD_ROWS) {
      res.status(400).json({
        error: 'تم تجاوز الحد الأقصى لعدد الصفوف المسموح به في ملف Excel (5,000 صف كحد أقصى).',
      });
      return;
    }
    if (
      (rawRows as unknown[]).some(
        (r: unknown) =>
          r !== null &&
          typeof r === 'object' &&
          !Array.isArray(r) &&
          Object.keys(r as Record<string, unknown>).length > MAX_XLSX_UPLOAD_COLUMNS
      )
    ) {
      res.status(400).json({
        error: 'تم تجاوز الحد الأقصى لعدد الأعمدة المسموح به في ملف Excel (20 عموداً كحد أقصى).',
      });
      return;
    }

    const parsed = parseVolunteeringPlatformRows(rawRows);
    if (parsed.rows.length === 0) {
      res.status(400).json({
        error: 'لم يتم العثور على صفوف صالحة تحتوي على الاسم ورقم الهوية في الملف.',
        skipped: parsed.skipped,
      });
      return;
    }

    const result = importApplicantsForOpportunity(db, id, parsed.rows, actor);
    if (result.insertedCount === 0 && result.updatedCount === 0 && result.blockedHits.length > 0) {
      res.status(409).json({
        error: result.blockedHits[0].message,
        blockedHits: result.blockedHits,
      });
      return;
    }

    res.status(201).json({
      insertedCount: result.insertedCount,
      updatedCount: result.updatedCount,
      duplicateCount: parsed.duplicateCount,
      skipped: parsed.skipped,
      blockedHits: result.blockedHits,
      applicants: result.applicants,
      opportunity: getOpportunityById(db, id),
    });
  });

  app.patch('/api/applicants/:applicantId/status', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const applicantId = Number(req.params.applicantId);
    if (!Number.isInteger(applicantId) || applicantId <= 0) {
      res.status(400).json({ error: 'معرف المتقدم غير صالح.' });
      return;
    }
    const existing = getApplicantById(db, applicantId);
    if (!existing) {
      res.status(404).json({ error: 'سجل المتقدم غير موجود.' });
      return;
    }
    if (!canUserScreenApplicants(actor, existing)) {
      res.status(403).json({
        error: 'غير مصرح لك بفرز متقدمي هذه الفرصة (مقتصر على الوكالة المالكة للفرصة أو مشرف الحرم أو الموظف المفوض).',
      });
      return;
    }

    const status = req.body?.status as ApplicantStatus;
    if (!['pending', 'accepted', 'rejected'].includes(status)) {
      res.status(400).json({ error: 'حالة الفرز المحددة غير صالحة (قبول أو رفض فقط).' });
      return;
    }
    const screeningNotes = sanitizeCellText(req.body?.screeningNotes ?? '').slice(0, 300);

    const updated = updateApplicantScreeningStatus(db, applicantId, status, screeningNotes, actor);
    if (updated && 'error' in updated) {
      res.status(updated.status).json({ error: updated.error });
      return;
    }
    res.json({
      applicant: updated,
      opportunity: getOpportunityById(db, existing.opportunityId),
    });
  });

  app.post(
    '/api/opportunities/:id/applicants/bulk-status',
    requireAuth,
    (req: AuthedRequest, res) => {
      const actor = req.user!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'معرف الفرصة غير صالح.' });
        return;
      }
      const opportunity = getOpportunityById(db, id);
      if (!opportunity) {
        res.status(404).json({ error: 'الفرصة التطوعية غير موجودة.' });
        return;
      }
      if (!canUserScreenApplicants(actor, opportunity)) {
        res.status(403).json({
          error: 'غير مصرح لك بفرز متقدمي هذه الفرصة (مقتصر على الوكالة المالكة للفرصة أو مشرف الحرم أو الموظف المفوض).',
        });
        return;
      }

      const applicantIds = Array.isArray(req.body?.applicantIds)
        ? (req.body.applicantIds as unknown[])
            .map((v) => Number(v))
            .filter((n) => Number.isInteger(n) && n > 0)
        : [];
      const status = req.body?.status as ApplicantStatus;
      if (applicantIds.length === 0) {
        res.status(400).json({ error: 'يرجى تحديد متقدم واحد على الأقل.' });
        return;
      }
      if (!['pending', 'accepted', 'rejected'].includes(status)) {
        res.status(400).json({ error: 'حالة الفرز المحددة غير صالحة (قبول أو رفض فقط).' });
        return;
      }
      const screeningNotes = sanitizeCellText(req.body?.screeningNotes ?? '').slice(0, 300);

      const result = bulkUpdateApplicantStatus(
        db,
        id,
        applicantIds,
        status,
        screeningNotes,
        actor
      );
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({
        updatedCount: result.updatedCount,
        applicants: result.applicants,
        opportunity: getOpportunityById(db, id),
      });
    }
  );

  app.post('/api/opportunities/:id/applicants/finalize', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرف الفرصة غير صالح.' });
      return;
    }
    const opportunity = getOpportunityById(db, id);
    if (!opportunity) {
      res.status(404).json({ error: 'الفرصة التطوعية غير موجودة.' });
      return;
    }
    if (!canUserImportOrScreenApplicants(actor, opportunity.mosque)) {
      res.status(403).json({
        error: 'اعتماد القائمة النهائية مقتصر على مشرف الحرم أو الموظف المفوض.',
      });
      return;
    }

    const applicants = listApplicantsByOpportunity(db, id);
    const acceptedCount = applicants.filter((a) => a.screeningStatus === 'accepted').length;
    if (acceptedCount === 0) {
      res.status(400).json({
        error: 'يجب قبول متطوع واحد على الأقل قبل اعتماد القائمة النهائية والتصدير لمنصة توكلنا.',
      });
      return;
    }

    const syncToN2 = Boolean(req.body?.syncToN2);
    const result = finalizeOpportunityScreening(db, id, syncToN2, actor);
    res.json(result);
  });

  app.get(
    '/api/opportunities/:id/applicants/tawakkalna-export',
    requireAuth,
    async (req: AuthedRequest, res) => {
      try {
        const actor = req.user!;
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
          res.status(400).json({ error: 'معرف الفرصة غير صالح.' });
          return;
        }
        const opportunity = getOpportunityById(db, id);
        if (!opportunity) {
          res.status(404).json({ error: 'الفرصة التطوعية غير موجودة.' });
          return;
        }
        if (!canUserImportOrScreenApplicants(actor, opportunity.mosque)) {
          res.status(403).json({
            error: 'تصدير قائمة توكلنا مقتصر على مشرف الحرم أو الموظف المفوض.',
          });
          return;
        }

        const applicants = listApplicantsByOpportunity(db, id);
        const exportRows = buildTawakkalnaExportRows(applicants, opportunity);
        if (exportRows.length === 0) {
          res.status(400).json({
            error: 'لا يوجد متطوعون مقبولون للتصدير إلى منصة توكلنا في هذه الفرصة.',
          });
          return;
        }

        const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
        const dateStamp = new Date().toISOString().slice(0, 10);

        if (format === 'csv') {
          const csv = tawakkalnaRowsToCsv(exportRows);
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="tawakkalna-volunteers-opp-${id}-${dateStamp}.csv"`
          );
          res.send(csv);
          return;
        }

        const workbook = buildTawakkalnaWorkbook(exportRows);
        const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="tawakkalna-volunteers-opp-${id}-${dateStamp}.xlsx"`
        );
        res.send(buffer);
      } catch {
        res.status(500).json({ error: 'تعذر تجهيز ملف تصدير توكلنا حالياً.' });
      }
    }
  );

  // Volunteers directory & ID lookup (strictly scoped)
  app.get('/api/volunteers/check/:idNumber', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const rateCheck = volunteerLookupLimiter.checkLimit(actor.id);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
      res.status(429).json({ error: rateCheck.message });
      return;
    }
    const raw = typeof req.params.idNumber === 'string' ? req.params.idNumber : '';
    res.json(findVolunteerByIdNumber(db, raw, actor));
  });

  app.get('/api/volunteers', requireAuth, (req: AuthedRequest, res) => {
    res.json({ volunteers: listVolunteers(db, req.user!) });
  });

  // Hours Ledger & Participations (ن-2) — strictly scoped
  app.get('/api/participations', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const rawOppId = typeof req.query.opportunityId === 'string' ? req.query.opportunityId : 'all';
    const opportunityId =
      rawOppId !== 'all' && Number.isInteger(Number(rawOppId)) && Number(rawOppId) > 0
        ? Number(rawOppId)
        : 'all';

    if (opportunityId !== 'all') {
      const opp = getOpportunityById(db, opportunityId);
      if (opp && !canUserAccessOpportunity(actor, opp)) {
        res.status(403).json({ error: 'غير مصرح لك بالوصول إلى بيانات جهة أو نطاق آخر.' });
        return;
      }
    }

    const gender: 'all' | VolunteerGender =
      req.query.gender === 'ذكر' || req.query.gender === 'أنثى' ? req.query.gender : 'all';

    const all = listParticipations(
      db,
      opportunityId === 'all' ? undefined : opportunityId,
      actor
    );
    const filtered = filterParticipations(all, {
      opportunityId,
      search: typeof req.query.search === 'string' ? req.query.search : '',
      field: typeof req.query.field === 'string' ? req.query.field : '',
      gender,
    });

    res.json({ participations: filtered, totalCount: all.length });
  });

  app.post('/api/participations', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const validation = validateParticipationInput(req.body);
    if (!validation.valid || !validation.normalized) {
      res.status(400).json({
        error: 'فشل التحقق من بيانات رصد الساعات (ن-2). يرجى تصحيح الحقول المحددة.',
        errors: validation.errors,
      });
      return;
    }

    const opp = getOpportunityById(db, validation.normalized.opportunityId);
    if (!opp) {
      res.status(404).json({ error: 'الفرصة التطوعية المحددة غير موجودة.' });
      return;
    }
    if (
      !canUserAccessOpportunity(actor, opp) ||
      !canUserManageHoursAndReports(actor, opp.mosque)
    ) {
      res.status(403).json({ error: 'رصد وتعديل الساعات مقتصر على مشرف الحرم أو الموظف المفوض.' });
      return;
    }

    const result = createParticipation(db, validation.normalized, actor);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json({ participation: result });
  });

  app.put('/api/participations/:id', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرف القيد غير صالح.' });
      return;
    }

    const existing = getParticipationById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'سجل رصد الساعات غير موجود.' });
      return;
    }

    const currentOpp = getOpportunityById(db, existing.opportunityId);
    if (!currentOpp) {
      res.status(404).json({ error: 'الفرصة التطوعية الحالية للسجل غير موجودة.' });
      return;
    }
    if (
      !canUserAccessOpportunity(actor, currentOpp) ||
      !canUserManageHoursAndReports(actor, currentOpp.mosque)
    ) {
      res.status(403).json({ error: 'تعديل قيود الساعات مقتصر على مشرف الحرم أو الموظف المفوض.' });
      return;
    }

    const validation = validateParticipationInput(req.body);
    if (!validation.valid || !validation.normalized) {
      res.status(400).json({
        error: 'فشل التحقق من بيانات رصد الساعات (ن-2). يرجى تصحيح الحقول المحددة.',
        errors: validation.errors,
      });
      return;
    }

    const newOpp = getOpportunityById(db, validation.normalized.opportunityId);
    if (!newOpp) {
      res.status(404).json({ error: 'الفرصة التطوعية المحددة غير موجودة.' });
      return;
    }
    if (
      !canUserAccessOpportunity(actor, newOpp) ||
      !canUserManageHoursAndReports(actor, newOpp.mosque)
    ) {
      res.status(403).json({ error: 'تعديل قيود الساعات مقتصر على مشرف الحرم أو الموظف المفوض.' });
      return;
    }

    const result = updateParticipation(db, id, validation.normalized, actor);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ participation: result });
  });

  app.delete('/api/participations/:id', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرف القيد غير صالح.' });
      return;
    }
    const existingRow = listParticipations(db, undefined, actor).find((p) => p.id === id);
    if (!existingRow) {
      const existsAtAll = listParticipations(db).some((p) => p.id === id);
      res
        .status(existsAtAll ? 403 : 404)
        .json({
          error: existsAtAll
            ? 'غير مصرح لك بحذف قيود النطاق الآخر.'
            : 'سجل رصد الساعات غير موجود.',
        });
      return;
    }
    if (!canUserManageHoursAndReports(actor, existingRow.mosque)) {
      res.status(403).json({ error: 'حذف قيود الساعات مقتصر على مشرف الحرم أو الموظف المفوض.' });
      return;
    }

    deleteParticipation(db, id, actor);
    res.json({ ok: true });
  });

  app.get('/api/participations/export', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const format = req.query.format === 'json' ? 'json' : 'csv';
    const rawOppId = typeof req.query.opportunityId === 'string' ? req.query.opportunityId : 'all';
    const opportunityId =
      rawOppId !== 'all' && Number.isInteger(Number(rawOppId)) && Number(rawOppId) > 0
        ? Number(rawOppId)
        : 'all';

    if (opportunityId !== 'all') {
      const oppCheck = getOpportunityById(db, opportunityId);
      if (oppCheck && !canUserAccessOpportunity(actor, oppCheck)) {
        res.status(403).json({ error: 'غير مصرح لك بتصدير بيانات جهة أو نطاق آخر.' });
        return;
      }
    }

    const gender: 'all' | VolunteerGender =
      req.query.gender === 'ذكر' || req.query.gender === 'أنثى' ? req.query.gender : 'all';

    const all = listParticipations(
      db,
      opportunityId === 'all' ? undefined : opportunityId,
      actor
    );
    const filtered = filterParticipations(all, {
      opportunityId,
      search: typeof req.query.search === 'string' ? req.query.search : '',
      field: typeof req.query.field === 'string' ? req.query.field : '',
      gender,
    });
    const opp = opportunityId === 'all' ? null : getOpportunityById(db, opportunityId);
    const dateStamp = new Date().toISOString().slice(0, 10);

    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="volunteer-hours-n2-${dateStamp}.json"`
      );
      res.send(JSON.stringify({ opportunity: opp, participations: filtered }, null, 2));
      return;
    }

    const csv = participationsToN2Csv(filtered, opp);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="volunteer-hours-n2-${dateStamp}.csv"`
    );
    res.send(csv);
  });

  // Closing Reports (ن-3) — strictly scoped
  app.get('/api/closing-reports', requireAuth, (req: AuthedRequest, res) => {
    res.json({ reports: listClosingReports(db, req.user!) });
  });

  app.get(
    '/api/closing-reports/opportunity/:opportunityId',
    requireAuth,
    (req: AuthedRequest, res) => {
      const actor = req.user!;
      const oppId = Number(req.params.opportunityId);
      if (!Number.isInteger(oppId) || oppId <= 0) {
        res.status(400).json({ error: 'معرف الفرصة غير صالح.' });
        return;
      }
      const opportunity = getOpportunityById(db, oppId);
      if (!opportunity) {
        res.status(404).json({ error: 'الفرصة التطوعية غير موجودة.' });
        return;
      }
      if (!canUserAccessOpportunity(actor, opportunity)) {
        res.status(403).json({ error: 'غير مصرح لك بالوصول إلى تقارير جهة أو نطاق آخر.' });
        return;
      }
      const report = getClosingReportByOpportunityId(db, oppId);
      const participations = listParticipations(db, oppId, actor);
      res.json({
        opportunity,
        report,
        n2Summary: {
          volunteersCount: opportunity.registeredVolunteersCount,
          totalHours: opportunity.totalRecordedHours,
          rowsCount: participations.length,
        },
      });
    }
  );

  app.post('/api/closing-reports', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const validation = validateClosingReportInput(req.body);
    if (!validation.valid || !validation.normalized) {
      res.status(400).json({
        error: 'فشل التحقق من بيانات تقرير الإغلاق (ن-3). يرجى تصحيح الحقول المحددة.',
        errors: validation.errors,
      });
      return;
    }

    const opp = getOpportunityById(db, validation.normalized.opportunityId);
    if (!opp) {
      res.status(404).json({ error: 'الفرصة التطوعية المحددة غير موجودة.' });
      return;
    }
    if (!canUserManageHoursAndReports(actor, opp.mosque)) {
      res.status(403).json({
        error: 'إعداد واعتماد تقرير الإغلاق (ن-3) مقتصر على مشرف الحرم أو الموظف المفوض.',
      });
      return;
    }

    const result = upsertClosingReport(db, validation.normalized, actor);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ report: result });
  });

  // ==========================================================================
  // Volunteer Permit Cancellations & Blacklist Governance
  // ==========================================================================
  app.get('/api/permit-cancellations', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const requests = listPermitCancellations(db, actor);
    res.json({ requests });
  });

  app.post('/api/permit-cancellations', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const rawBody =
      actor.role === 'agency' && (actor.agencyName ?? '').trim()
        ? { ...req.body, agencyName: (actor.agencyName ?? '').trim() }
        : req.body;

    const validation = validatePermitCancellationInput(rawBody);
    if (!validation.valid || !validation.normalized) {
      res.status(400).json({
        error: validation.error || 'فشل التحقق من بيانات طلب إلغاء التصريح.',
      });
      return;
    }

    const norm = validation.normalized;
    const requestedMosque =
      norm.mosque ??
      (actor.mosqueScope !== 'all' ? (actor.mosqueScope as MosqueType) : 'المسجد الحرام');
    if (!canUserSubmitPermitCancellation(actor, requestedMosque)) {
      res.status(403).json({
        error: `غير مصرح لك بتقديم طلبات إلغاء التصاريح خارج نطاق (${actor.mosqueScope}).`,
      });
      return;
    }

    if (norm.opportunityId) {
      const opp = getOpportunityById(db, norm.opportunityId);
      if (!opp) {
        res.status(404).json({ error: 'الفرصة التطوعية المحددة غير موجودة.' });
        return;
      }
      if (!canUserAccessOpportunity(actor, opp)) {
        res.status(403).json({ error: 'غير مصرح لك بتقديم طلب على فرصة جهة أو نطاق آخر.' });
        return;
      }
    } else if (norm.mosque && !canUserAccessMosque(actor, norm.mosque)) {
      res.status(403).json({ error: `غير مصرح لك بتقديم طلب خارج نطاق (${actor.mosqueScope}).` });
      return;
    }

    const created = createPermitCancellationRequest(db, norm, actor);
    if ('error' in created) {
      res.status(created.status).json({ error: created.error });
      return;
    }
    res.status(201).json({ request: created });
  });

  app.patch('/api/permit-cancellations/:id/execute', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرف طلب إلغاء التصريح غير صالح.' });
      return;
    }

    const existing = getPermitCancellationById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'طلب إلغاء التصريح غير موجود.' });
      return;
    }

    if (!canUserExecutePermitCancellation(actor, existing.mosque)) {
      res.status(403).json({
        error: `التنفيذ الفوري لإلغاء التصاريح مقتصر على مشرف (${existing.mosque}) أو الموظف المفوض أو الأدمن العام.`,
      });
      return;
    }

    const executionNotes =
      typeof req.body?.executionNotes === 'string' ? req.body.executionNotes.slice(0, 400) : '';
    const addToBlacklist = req.body?.addToBlacklist !== false;
    const result = executePermitCancellationRequest(
      db,
      id,
      { executionNotes, addToBlacklist },
      actor
    );
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.patch('/api/permit-cancellations/:id/return', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرف طلب إلغاء التصريح غير صالح.' });
      return;
    }

    const existing = getPermitCancellationById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'طلب إلغاء التصريح غير موجود.' });
      return;
    }

    if (!canUserExecutePermitCancellation(actor, existing.mosque)) {
      res.status(403).json({
        error: `إعادة طلبات إلغاء التصاريح للوكالة مقتصر على مشرف (${existing.mosque}) أو الموظف المفوض أو الأدمن العام.`,
      });
      return;
    }

    const noteValidation = validatePermitCancellationReturnNotes(req.body?.returnNotes);
    if (!noteValidation.valid || !noteValidation.normalized) {
      res.status(400).json({
        error: noteValidation.error || 'يرجى كتابة ملاحظات إعادة الطلب للوكالة.',
      });
      return;
    }

    const result = returnPermitCancellationRequest(db, id, noteValidation.normalized, actor);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ request: result });
  });

  app.put('/api/permit-cancellations/:id', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرف طلب إلغاء التصريح غير صالح.' });
      return;
    }

    const existing = getPermitCancellationById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'طلب إلغاء التصريح غير موجود.' });
      return;
    }

    if (!canUserResubmitPermitCancellation(actor, existing)) {
      res.status(403).json({
        error: 'غير مصرح لك بتعديل أو إعادة إرسال طلب إلغاء التصريح هذا.',
      });
      return;
    }

    const rawBody =
      actor.role === 'agency' && (actor.agencyName ?? '').trim()
        ? { ...req.body, agencyName: (actor.agencyName ?? '').trim() }
        : req.body;

    const validation = validatePermitCancellationInput(rawBody);
    if (!validation.valid || !validation.normalized) {
      res.status(400).json({
        error: validation.error || 'فشل التحقق من بيانات طلب إلغاء التصريح.',
      });
      return;
    }

    const norm = validation.normalized;
    if (norm.opportunityId) {
      const opp = getOpportunityById(db, norm.opportunityId);
      if (!opp) {
        res.status(404).json({ error: 'الفرصة التطوعية المحددة غير موجودة.' });
        return;
      }
      if (!canUserAccessOpportunity(actor, opp)) {
        res.status(403).json({ error: 'غير مصرح لك بربط الطلب بفرصة جهة أو نطاق آخر.' });
        return;
      }
    } else if (norm.mosque && !canUserAccessMosque(actor, norm.mosque)) {
      res.status(403).json({ error: `غير مصرح لك بتعديل طلب خارج نطاق (${actor.mosqueScope}).` });
      return;
    }

    const updated = resubmitPermitCancellationRequest(db, id, norm, actor);
    if ('error' in updated) {
      res.status(updated.status).json({ error: updated.error });
      return;
    }
    res.json({ request: updated });
  });

  app.get('/api/blacklist', requireAuth, (req: AuthedRequest, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'all';
    const status: 'all' | BlacklistStatus =
      rawStatus === 'blocked' || rawStatus === 'unblocked' ? rawStatus : 'all';
    const entries = listBlacklistEntries(db, { search, status }, req.user!);
    res.json({ entries });
  });

  app.patch('/api/blacklist/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const actor = req.user!;
    if (!canUserManageBlacklist(actor)) {
      res.status(403).json({ error: 'صلاحيات الأدمن العام مطلوبة حصرياً لإدارة سجل المحظورين.' });
      return;
    }

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرف سجل الحظر غير صالح.' });
      return;
    }

    const action = req.body?.action;
    if (action !== 'unblock' && action !== 'keep' && action !== 'edit') {
      res.status(400).json({ error: 'الإجراء المحدد على سجل الحظر غير صالح.' });
      return;
    }

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : undefined;
    if (reason !== undefined && reason.length < 3) {
      res.status(400).json({ error: 'يجب ألا يقل سبب الحظر عن 3 أحرف.' });
      return;
    }

    const result = adminUpdateBlacklistEntry(
      db,
      id,
      {
        action,
        reason,
        adminNotes:
          typeof req.body?.adminNotes === 'string' ? req.body.adminNotes.slice(0, 400) : undefined,
        opportunityOrEntityName:
          typeof req.body?.opportunityOrEntityName === 'string'
            ? req.body.opportunityOrEntityName.slice(0, 160)
            : undefined,
        agencyName:
          typeof req.body?.agencyName === 'string' ? req.body.agencyName.slice(0, 160) : undefined,
      },
      actor
    );
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ entry: result });
  });

  // Audit Logs (Admin sees all; Supervisor sees strictly their Haram)
  app.get(
    '/api/admin/audit-logs',
    requireAuth,
    requireSupervisorOrAdmin,
    (req: AuthedRequest, res) => {
      const actorUser = req.user!;
      const search =
        typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      const entityType =
        typeof req.query.entityType === 'string' ? req.query.entityType : 'all';
      const actor = typeof req.query.actor === 'string' ? req.query.actor.trim().toLowerCase() : '';

      const allLogs = listVolunteerAuditLogs(db, actorUser);
      const filtered = allLogs.filter((entry) => {
        if (entityType !== 'all' && entry.entityType !== entityType) return false;
        if (actor && entry.performedByUsername.toLowerCase() !== actor) return false;
        if (search) {
          const text =
            `${entry.referenceCode} ${entry.performedByUsername} ${entry.summary}`.toLowerCase();
          if (!text.includes(search)) return false;
        }
        return true;
      });

      res.json({ entries: filtered, totalCount: allLogs.length });
    }
  );

  // Users list (Admin sees all; Supervisor sees scoped users for audit filter)
  app.get(
    '/api/admin/users',
    requireAuth,
    requireSupervisorOrAdmin,
    (req: AuthedRequest, res) => {
      const actor = req.user!;
      const users =
        actor.role === 'admin' && actor.mosqueScope === 'all'
          ? listUsersForAdmin()
          : listUsersForAdmin(actor.mosqueScope);
      res.json({ users });
    }
  );

  app.post('/api/admin/users', requireAuth, requireSupervisorOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const username = typeof req.body?.username === 'string' ? req.body.username : '';
    const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const rawRole = req.body?.role;
    const role: UserRole =
      rawRole === 'admin' ||
      rawRole === 'supervisor' ||
      rawRole === 'operator' ||
      rawRole === 'agency'
        ? rawRole
        : 'operator';
    const mosqueScope: MosqueScope | undefined =
      req.body?.mosqueScope === 'all' ||
      req.body?.mosqueScope === 'المسجد الحرام' ||
      req.body?.mosqueScope === 'المسجد النبوي'
        ? req.body.mosqueScope
        : undefined;
    const agencyName = typeof req.body?.agencyName === 'string' ? req.body.agencyName.trim() : '';
    const delegatedPermissions = Array.isArray(req.body?.delegatedPermissions)
      ? parseDelegatedPermissions(req.body.delegatedPermissions)
      : undefined;

    const result = createUserAccount(
      {
        username,
        fullName,
        password,
        role,
        mosqueScope,
        agencyName,
        delegatedPermissions,
      },
      actor
    );
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json({ user: result.user });
  });

  app.patch('/api/admin/users/:id', requireAuth, requireSupervisorOrAdmin, (req: AuthedRequest, res) => {
    const actor = req.user!;
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      res.status(400).json({ error: 'معرف المستخدم غير صالح.' });
      return;
    }

    const result = updateUserAccount(
      targetId,
      actor.id,
      {
        fullName: typeof req.body?.fullName === 'string' ? req.body.fullName : undefined,
        role:
          req.body?.role === 'admin' ||
          req.body?.role === 'supervisor' ||
          req.body?.role === 'operator' ||
          req.body?.role === 'agency'
            ? req.body.role
            : undefined,
        mosqueScope:
          req.body?.mosqueScope === 'all' ||
          req.body?.mosqueScope === 'المسجد الحرام' ||
          req.body?.mosqueScope === 'المسجد النبوي'
            ? req.body.mosqueScope
            : undefined,
        agencyName: typeof req.body?.agencyName === 'string' ? req.body.agencyName : undefined,
        delegatedPermissions: Array.isArray(req.body?.delegatedPermissions)
          ? parseDelegatedPermissions(req.body.delegatedPermissions)
          : undefined,
        status:
          req.body?.status === 'active' || req.body?.status === 'disabled'
            ? req.body.status
            : undefined,
        newPassword: typeof req.body?.newPassword === 'string' ? req.body.newPassword : undefined,
      },
      actor
    );

    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ user: result.user });
  });

  app.delete('/api/admin/users/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      res.status(400).json({ error: 'معرف المستخدم غير صالح.' });
      return;
    }

    const result = deleteUserAccount(targetId, req.user!.id);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'مسار الواجهة البرمجية غير موجود.' });
  });

  let viteServer: { close: () => Promise<void> } | null = null;
  const nodeEnv = process.env.NODE_ENV;

  if (nodeEnv === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    const distIndexPath = path.join(distDir, 'index.html');
    if (!fs.existsSync(distIndexPath)) {
      console.error(
        `Production build missing: ${distIndexPath} does not exist. Run "npm run build" before starting in production.`
      );
      closeDb();
      process.exit(1);
    }
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(distIndexPath);
    });
  } else if (nodeEnv === 'development') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
      },
      appType: 'spa',
    });
    viteServer = vite;
    app.use(vite.middlewares);
  } else {
    console.error(
      `Refusing to start server with NODE_ENV="${nodeEnv ?? ''}". Set NODE_ENV=production or NODE_ENV=development.`
    );
    closeDb();
    process.exit(1);
  }

  const port = Number(process.env.PORT ?? 3000);
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Volunteer Management Platform listening on http://localhost:${port}`);
  });

  const sessionCleanupTimer = setInterval(() => {
    try {
      deleteExpiredSessions(db);
    } catch (err) {
      console.error('Error cleaning up expired sessions:', err);
    }
  }, 60 * 60 * 1000);
  sessionCleanupTimer.unref();

  // Automatic SQLite backups (see BACKUP_* variables in .env.example).
  const stopBackupScheduler = startBackupScheduler(
    db,
    resolveBackupConfig(process.env, resolveDataDir())
  );

  let shuttingDown = false;
  const handleShutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(sessionCleanupTimer);
    stopBackupScheduler();
    console.log(`Received ${signal}. Stopping server and closing SQLite database...`);

    const forceTimer = setTimeout(() => {
      console.error('Forced shutdown after timeout.');
      closeDb();
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    if (viteServer) {
      void viteServer.close().catch(() => {});
    }

    server.close((err) => {
      clearTimeout(forceTimer);
      try {
        closeDb();
      } catch (dbErr) {
        console.error('Error closing SQLite database during shutdown:', dbErr);
      }
      if (err) {
        console.error('Error stopping HTTP server:', err);
        process.exit(1);
      }
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  process.on('SIGINT', () => handleShutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  closeDb();
  process.exit(1);
});
