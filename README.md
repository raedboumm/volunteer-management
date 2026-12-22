# منصة إدارة المتطوعين والفرص التطوعية
# Volunteer Management Platform

بوابة إدارة المتطوعين والفرص التطوعية ورصد الساعات الميدانية واعتماد تقارير الإغلاق بالمسجد الحرام والمسجد النبوي.

---

## المتطلبات (Prerequisites)

- **Node.js**: الإصدار **26.14.0 أو أحدث** (إصدار LTS) (مثبّت في `.nvmrc`؛ يستخدم المشروع وحدة `node:sqlite` المدمجة وتشغيل ملفات TypeScript مباشرة).
- **npm**: يأتي مدمجاً مع Node.js.

## متغيرات البيئة (Environment Variables)

انسخ ملف `.env.example` إلى `.env` وعدّل القيم قبل التشغيل:

| المتغير | الوصف (AR) | Description (EN) |
| --- | --- | --- |
| `BOOTSTRAP_ADMIN_USERNAME` | اسم مستخدم الأدمن الأول (مطلوب عند أول تشغيل إذا كانت قاعدة البيانات فارغة؛ يرفض الخادم القيمة `CHANGE_ME…`) | Initial admin username (required on first boot when `users` table is empty; the `CHANGE_ME…` placeholder is rejected) |
| `BOOTSTRAP_ADMIN_PASSWORD` | كلمة مرور الأدمن الأول (12 خانة فأكثر مع حرف كبير وصغير ورقم ورمز؛ يُطلب تغييرها عند أول دخول؛ يرفض الخادم القيمة `CHANGE_ME…`) | Initial admin password (full password policy: 12+ chars with upper/lower case, digit and symbol; must be changed on first login; the `CHANGE_ME…` placeholder is rejected) |
| `SEED_DEMO_DATA` | القيمة `false` تمنع إدخال بيانات تجريبية (فرص ومتطوعين وتقارير وهمية) عند أول تشغيل على قاعدة فارغة. **اضبطها على `false` في الإنتاج قبل أول تشغيل**؛ البيانات التجريبية التي أُدخلت مسبقاً لا تُحذف تلقائياً | `false` skips inserting demo data (fake opportunities, volunteers, hours, closing reports) when the database is empty. **Set it to `false` in production before the first start**; demo data already inserted is not removed. When unset, demo data is seeded (development and tests) |
| `DATA_DIR` | مسار مجلد قاعدة البيانات (الافتراضي: `./data`) | Directory storing SQLite database files (default: `./data`) |
| `PORT` | منفذ الخادم (الافتراضي: `3000`) | HTTP listening port (default: `3000`) |
| `TRUST_PROXY` | إعداد الوكيل العكسي (`1` أو `true` أو `false`). **إلزامي خلف وكيل عكسي**، وإلا يُحسب كل المستخدمين كعنوان IP واحد في حد محاولات الدخول | Express `trust proxy` setting (`1`, `true`, `loopback`, or `false`). **Required behind a reverse proxy**, otherwise all users share the proxy IP for login rate limiting |
| `ALLOWED_ORIGIN` | نطاقات CORS الإضافية المسموحة (مفصولة بفاصلة؛ فارغ = نفس النطاق فقط) | Comma-separated allowed CORS origins (empty = same-origin only) |
| `BACKUP_INTERVAL_HOURS` | عدد الساعات بين النسخ الاحتياطية التلقائية (الافتراضي: `24`، و`0` للتعطيل) | Hours between automatic SQLite backups (default `24`, `0` disables) |
| `BACKUP_RETENTION_COUNT` | عدد النسخ الاحتياطية المحتفظ بها (الافتراضي: `14`) | Number of backups to keep (default `14`) |
| `BACKUP_DIR` | مجلد النسخ الاحتياطية (الافتراضي: `${DATA_DIR}/backups`) | Backup directory (default `${DATA_DIR}/backups`) |

## التثبيت والبناء والتشغيل (Install, Build & Run)

```bash
# 1. Install dependencies / تثبيت الحزم
npm install

# 2. Build frontend assets for production / بناء واجهة الإنتاج
npm run build

# 3. Start production server / تشغيل خادم الإنتاج
npm start
```

للتطوير المحلي (Development mode):

```bash
npm run dev
```

للنشر على خادم (Docker وCaddy وHTTPS والنسخ الاحتياطي) راجع [docs/DEPLOY.md](docs/DEPLOY.md). / For a server deployment (Docker, Caddy, HTTPS, backups) see [docs/DEPLOY.md](docs/DEPLOY.md).

## النشر خلف وكيل عكسي (Deploying behind a reverse proxy)

عند إنهاء TLS في وكيل عكسي (nginx، Caddy، موازن حمل سحابي…):

1. اضبط `TRUST_PROXY=1` (أو عدد الوكلاء الفعلي أمام التطبيق).
2. مرّر ترويسة `Host` الأصلية (في nginx: `proxy_set_header Host $host;`) وترويسات `X-Forwarded-For` و`X-Forwarded-Proto`.
3. إذا كان الوكيل يغيّر `Host`، أضف النطاق العام إلى `ALLOWED_ORIGIN` (مثل `https://volunteers.example.sa`).
4. يسجّل الخادم تحذيراً `[config] Proxy headers … TRUST_PROXY is not set` في الإنتاج إذا وصلته ترويسات الوكيل دون ضبط `TRUST_PROXY`.

When TLS is terminated by a reverse proxy: set `TRUST_PROXY` to the number of proxies in front of the app, forward the original `Host` header plus `X-Forwarded-For`/`X-Forwarded-Proto`, and add the public origin to `ALLOWED_ORIGIN` if the proxy rewrites `Host`. In production the server logs a one-time `[config]` warning when it receives forwarding headers while `TRUST_PROXY` is unset.

## الاعتماديات وتحذيرات `npm audit` (Dependencies & audit notes)

- اعتماديات التشغيل في الإنتاج أربع فقط: `express` و`helmet` و`dotenv` و`exceljs`؛ أما React وVite وTailwind والخطوط فهي اعتماديات بناء (`devDependencies`) تُضمَّن في حزمة الواجهة.
- الخطوط (IBM Plex Sans Arabic وIBM Plex Mono) مضمّنة في التطبيق عبر حزم `@fontsource`، ولا يتصل المتصفح بأي خادم خارجي.
- `exceljs` 4.4.0 هو أحدث إصدار، وتُرفع اعتمادياته `uuid` و`unzipper` و`glob` إلى إصدارات مصححة عبر `overrides` في `package.json`؛ نتيجة `npm audit` صفر ثغرات. عند تحديث `exceljs` مستقبلاً راجع هل ما زالت هذه الـ`overrides` لازمة.

Production runtime dependencies are only `express`, `helmet`, `dotenv` and `exceljs`; the frontend stack and fonts are build-time `devDependencies`. Fonts are self-hosted via `@fontsource` (no third-party requests). `exceljs` 4.4.0 is the latest release; `overrides` pin patched `uuid`, `unzipper` and `glob` under it, and `npm audit` reports 0 vulnerabilities. Re-check whether the overrides are still needed when `exceljs` is upgraded.

## الفحص والاختبارات (Type-Check & Tests)

```bash
# Full check as run in CI: type-check, production build, then tests
# (the HTTP tests start the production server, so the build must exist first)
npm run verify

# Type-check only / فحص الأنواع فقط
npm run lint
```

## موقع قاعدة البيانات والنسخ الاحتياطي (Database & Backups)

- **الموقع / Location**: تُحفظ قاعدة بيانات SQLite في الملف `${DATA_DIR}/registry.db` (الافتراضي `./data/registry.db`) إلى جانب ملفات سجل WAL (`registry.db-wal` و`registry.db-shm`). يجب أن يكون `DATA_DIR` على وحدة تخزين دائمة (في Docker: `-v volunteers-data:/app/data`). جميع البيانات (بما فيها صور تقارير الإغلاق) مخزّنة داخل هذه القاعدة ولا يُكتب شيء آخر على القرص.
- **النسخ التلقائي / Automatic backups**: يأخذ الخادم نسخة متسقة (`VACUUM INTO`) عند التشغيل إذا كانت أحدث نسخة أقدم من `BACKUP_INTERVAL_HOURS` (الافتراضي 24 ساعة)، ثم يتحقق كل ساعة. تُحفظ في `${DATA_DIR}/backups/registry-<timestamp>.db` بصلاحيات `0600`، ويُحتفظ بآخر `BACKUP_RETENTION_COUNT` نسخة (الافتراضي 14). **هذه النسخ على نفس القرص**، فهي تحمي من الحذف أو التلف لكنها لا تحمي من فقدان الخادم أو القرص؛ انسخ مجلد النسخ بانتظام إلى مكان خارجي (تخزين سحابي أو جهاز آخر) وشفّره لأنه يحتوي بيانات شخصية.
  Automatic backups protect against corruption and mistakes but live on the same volume: copy `${DATA_DIR}/backups` to off-server storage on a schedule and encrypt it, since it contains personal data. All application data (including closing-report photos) lives in this one database; nothing else is written to disk.
- **النسخ اليدوي / Manual backup**:
  - **أثناء التشغيل (Online Backup)**: استخدم أداة `sqlite3` لضمان نسخة متسقة مع WAL:
    ```bash
    sqlite3 ./data/registry.db ".backup './backups/registry-$(date +%F).db'"
    ```
  - **بعد إيقاف الخادم (Offline Backup)**: أوقف الخادم (`SIGTERM` حتى يُغلق الاتصال نظيفاً)، ثم انسخ `registry.db` وملفات `-wal` و`-shm` إن وُجدت إلى وحدة تخزين آمنة.
- **الاستعادة / Restore** (جرّبها على بيئة اختبار قبل الإنتاج / rehearse on a test environment first):
  1. أوقف الخادم (`SIGTERM`).
  2. احتفظ بنسخة من الملفات الحالية، ثم احذف `registry.db` و`registry.db-wal` و`registry.db-shm` من `${DATA_DIR}`.
  3. انسخ النسخة المطلوبة إلى `${DATA_DIR}/registry.db`.
  4. شغّل الخادم وتحقق من `/api/health` ومن تسجيل الدخول والبيانات.
