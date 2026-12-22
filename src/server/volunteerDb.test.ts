import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createUserAccount,
  initializeDatabaseSchema,
  setDbForTests,
} from './db.ts';
import {
  createOpportunity,
  createParticipation,
  createPermitCancellationRequest,
  executePermitCancellationRequest,
  findVolunteerByIdNumber,
  getParticipationById,
  importApplicantsForOpportunity,
  listBlacklistEntries,
  listVolunteerAuditLogs,
  listVolunteers,
  updateParticipation,
} from './volunteerDb.ts';
import {
  MAX_VOLUNTEER_LOOKUPS_PER_MINUTE,
  UserLookupRateLimiter,
} from './loginSecurity.ts';
import type { AuthUser, OpportunityFormInput, ParticipationFormInput } from '../lib/types.ts';

function makeOppInput(overrides: Partial<OpportunityFormInput> = {}): OpportunityFormInput {
  return {
    requestDate: '2026-11-16',
    publishDate: '2026-11-18',
    startDate: '2026-11-21',
    endDate: '2026-11-26',
    title: 'تنظيم وإرشاد المصلين',
    description: 'تنظيم مسارات الدخول والخروج',
    field: 'إرشاد وتوجيه',
    city: 'مكة المكرمة',
    mosque: 'المسجد الحرام',
    exactLocation: 'صحن المطاف',
    shiftTimes: 'الفترة المسائية (04:00 م - 08:00 م)',
    shiftStartTime: '16:00',
    shiftEndTime: '20:00',
    volunteerTasks: 'إرشاد الزوار',
    volunteersNeeded: 10,
    genderRequirement: 'ذكور',
    ageGroup: '18 - 34 سنة',
    qualification: 'الثانوية العامة فأعلى',
    requiredSkills: '',
    requiresInterviews: false,
    agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
    targetEntities: '',
    liaisonName: 'خالد الحربي',
    liaisonPhone: '0551234567',
    liaisonEmail: 'khalid@prh.gov.sa',
    approverName: '',
    approverSignature: '',
    ...overrides,
  };
}

function makeParticipationInput(
  opportunityId: number,
  overrides: Partial<ParticipationFormInput> = {}
): ParticipationFormInput {
  return {
    opportunityId,
    volunteerName: 'سعد بن محمد العتيبي',
    idNumber: '1098234511',
    volunteeringField: 'إرشاد وتوجيه',
    ageGroup: '25 - 34 سنة',
    gender: 'ذكر',
    tasks: 'توجيه الزوار في الممرات',
    startDate: '2026-11-21',
    endDate: '2026-11-24',
    hoursCount: 8,
    notes: 'التزام تام',
    nationality: 'سعودي',
    phone: '0551234567',
    ...overrides,
  };
}

function makeActor(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 1,
    username: 'actor',
    fullName: 'مستخدم اختبار',
    role: 'supervisor',
    mosqueScope: 'المسجد الحرام',
    agencyName: '',
    delegatedPermissions: [],
    status: 'active',
    ...overrides,
  };
}

test('updateParticipation defense-in-depth blocks cross-scope edits, cross-scope moves, and agency edits', () => {
  const db = new DatabaseSync(':memory:');
  setDbForTests(db);
  try {
    initializeDatabaseSchema(db, {
      BOOTSTRAP_ADMIN_USERNAME: 'root.admin',
      BOOTSTRAP_ADMIN_PASSWORD: 'BootstrapTemp#99',
    });

    const adminRow = db.prepare("SELECT id, username, full_name FROM users WHERE role = 'admin'").get() as {
      id: number;
      username: string;
      full_name: string;
    };
    const admin = makeActor({
      id: adminRow.id,
      username: adminRow.username,
      fullName: adminRow.full_name,
      role: 'admin',
      mosqueScope: 'all',
    });

    const makkahSupRes = createUserAccount(
      {
        username: 'makkah.sup',
        fullName: 'مشرف مكة',
        password: 'MakkahStrong#2026!',
        role: 'supervisor',
        mosqueScope: 'المسجد الحرام',
      },
      admin
    );
    const madinahSupRes = createUserAccount(
      {
        username: 'madinah.sup',
        fullName: 'مشرف المدينة',
        password: 'MadinahStrong#2026!',
        role: 'supervisor',
        mosqueScope: 'المسجد النبوي',
      },
      admin
    );
    const agencyARes = createUserAccount(
      {
        username: 'agency.a',
        fullName: 'وكالة أ',
        password: 'AgencyAStrong#2026!',
        role: 'agency',
        mosqueScope: 'المسجد الحرام',
        agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
      },
      admin
    );
    const agencyBRes = createUserAccount(
      {
        username: 'agency.b',
        fullName: 'وكالة ب',
        password: 'AgencyBStrong#2026!',
        role: 'agency',
        mosqueScope: 'المسجد الحرام',
        agencyName: 'وكالة اللغات والترجمة',
      },
      admin
    );

    assert.ok('user' in makkahSupRes && 'user' in madinahSupRes && 'user' in agencyARes && 'user' in agencyBRes);

    const makkahSup = makeActor({
      id: makkahSupRes.user.id,
      username: makkahSupRes.user.username,
      fullName: makkahSupRes.user.fullName,
      role: 'supervisor',
      mosqueScope: 'المسجد الحرام',
    });
    const madinahSup = makeActor({
      id: madinahSupRes.user.id,
      username: madinahSupRes.user.username,
      fullName: madinahSupRes.user.fullName,
      role: 'supervisor',
      mosqueScope: 'المسجد النبوي',
    });
    const agencyA = makeActor({
      id: agencyARes.user.id,
      username: agencyARes.user.username,
      fullName: agencyARes.user.fullName,
      role: 'agency',
      mosqueScope: 'المسجد الحرام',
      agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
    });
    const agencyB = makeActor({
      id: agencyBRes.user.id,
      username: agencyBRes.user.username,
      fullName: agencyBRes.user.fullName,
      role: 'agency',
      mosqueScope: 'المسجد الحرام',
      agencyName: 'وكالة اللغات والترجمة',
    });

    const makkahOpp1 = createOpportunity(db, makeOppInput({ title: 'فرصة مكة 1' }), makkahSup);
    const makkahOpp2 = createOpportunity(db, makeOppInput({ title: 'فرصة مكة 2' }), makkahSup);
    const madinahOpp = createOpportunity(
      db,
      makeOppInput({
        title: 'فرصة المدينة',
        city: 'المدينة المنورة',
        mosque: 'المسجد النبوي',
        exactLocation: 'الساحات الشمالية',
        agencyName: 'وكالة الشؤون التوجيهية والإرشادية بالمسجد النبوي',
      }),
      madinahSup
    );

    const madinahPart = createParticipation(
      db,
      makeParticipationInput(madinahOpp.id, { idNumber: '1011223344', hoursCount: 6 }),
      madinahSup
    );
    assert.ok(!('error' in madinahPart));

    const makkahPart = createParticipation(
      db,
      makeParticipationInput(makkahOpp1.id, { idNumber: '1022334455', hoursCount: 4 }),
      makkahSup
    );
    assert.ok(!('error' in makkahPart));

    // Makkah supervisor tries to edit Madinah participation by passing a Makkah opportunityId
    const hijackAttempt = updateParticipation(
      db,
      madinahPart.id,
      makeParticipationInput(makkahOpp1.id, { idNumber: '1011223344', hoursCount: 12 }),
      makkahSup
    );
    assert.deepEqual('error' in hijackAttempt && hijackAttempt.status, 403);
    assert.equal(getParticipationById(db, madinahPart.id)?.opportunityId, madinahOpp.id);
    assert.equal(getParticipationById(db, madinahPart.id)?.mosque, 'المسجد النبوي');

    // Makkah supervisor tries to move a Makkah participation to Madinah
    const moveOutAttempt = updateParticipation(
      db,
      makkahPart.id,
      makeParticipationInput(madinahOpp.id, { idNumber: '1022334455', hoursCount: 10 }),
      makkahSup
    );
    assert.deepEqual('error' in moveOutAttempt && moveOutAttempt.status, 403);
    assert.equal(getParticipationById(db, makkahPart.id)?.opportunityId, makkahOpp1.id);

    // Agency user cannot edit participations (own or other agency)
    const agencyAEdit = updateParticipation(
      db,
      makkahPart.id,
      makeParticipationInput(makkahOpp1.id, { idNumber: '1022334455', hoursCount: 9 }),
      agencyA
    );
    assert.deepEqual('error' in agencyAEdit && agencyAEdit.status, 403);

    const agencyBEdit = updateParticipation(
      db,
      makkahPart.id,
      makeParticipationInput(makkahOpp1.id, { idNumber: '1022334455', hoursCount: 9 }),
      agencyB
    );
    assert.deepEqual('error' in agencyBEdit && agencyBEdit.status, 403);

    // Valid same-scope update by Makkah supervisor succeeds
    const validUpdate = updateParticipation(
      db,
      makkahPart.id,
      makeParticipationInput(makkahOpp2.id, {
        idNumber: '1022334455',
        hoursCount: 11,
        notes: 'تحديث ضمن نفس النطاق',
      }),
      makkahSup
    );
    assert.ok(!('error' in validUpdate));
    assert.equal(validUpdate.opportunityId, makkahOpp2.id);
    assert.equal(validUpdate.hoursCount, 11);
    assert.equal(validUpdate.mosque, 'المسجد الحرام');
  } finally {
    setDbForTests(null);
    db.close();
  }
});

test('HTTP PUT /api/participations/:id enforces scope on both existing and target records and agency isolation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prh-auth-test-'));
  const port = 3196;
  const baseUrl = `http://127.0.0.1:${port}`;
  const proc = spawn('node', ['server.ts'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      DATA_DIR: tmpDir,
      BOOTSTRAP_ADMIN_USERNAME: 'root.admin',
      BOOTSTRAP_ADMIN_PASSWORD: 'BootstrapTemp#99',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const stderrChunks: string[] = [];
  proc.stderr.on('data', (d) => stderrChunks.push(d.toString()));

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Server failed to start: ${stderrChunks.join('')}`));
      }, 8000);
      proc.stdout.on('data', (d) => {
        if (d.toString().includes('listening on')) {
          clearTimeout(timer);
          resolve();
        }
      });
      proc.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Server exited early (${code}): ${stderrChunks.join('')}`));
      });
    });

    async function apiJson<T>(
      method: string,
      urlPath: string,
      token?: string,
      body?: unknown
    ): Promise<{ status: number; data: T }> {
      const res = await fetch(`${baseUrl}${urlPath}`, {
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const data = (await res.json()) as T;
      return { status: res.status, data };
    }

    async function loginAndUnlock(username: string, initialPassword: string, nextPassword: string): Promise<string> {
      const loginRes = await apiJson<{ token: string; mustChangePassword?: boolean }>(
        'POST',
        '/api/auth/login',
        undefined,
        { username, password: initialPassword }
      );
      assert.equal(loginRes.status, 200);
      if (loginRes.data.mustChangePassword) {
        const ch = await apiJson('POST', '/api/auth/change-password', loginRes.data.token, {
          currentPassword: initialPassword,
          newPassword: nextPassword,
        });
        assert.equal(ch.status, 200);
      }
      return loginRes.data.token;
    }

    const adminToken = await loginAndUnlock('root.admin', 'BootstrapTemp#99', 'AdminStrong#2026!');

    for (const userPayload of [
      {
        username: 'makkah.sup',
        fullName: 'مشرف مكة',
        password: 'MakkahInit#2026!',
        role: 'supervisor',
        mosqueScope: 'المسجد الحرام',
      },
      {
        username: 'madinah.sup',
        fullName: 'مشرف المدينة',
        password: 'MadinahInit#2026!',
        role: 'supervisor',
        mosqueScope: 'المسجد النبوي',
      },
      {
        username: 'agency.tawjih',
        fullName: 'وكالة التوجيه',
        password: 'AgencyAInit#2026!',
        role: 'agency',
        mosqueScope: 'المسجد الحرام',
        agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
      },
      {
        username: 'agency.lughat',
        fullName: 'وكالة اللغات',
        password: 'AgencyBInit#2026!',
        role: 'agency',
        mosqueScope: 'المسجد الحرام',
        agencyName: 'وكالة اللغات والترجمة',
      },
    ]) {
      const created = await apiJson('POST', '/api/admin/users', adminToken, userPayload);
      assert.equal(created.status, 201);
    }

    const makkahToken = await loginAndUnlock('makkah.sup', 'MakkahInit#2026!', 'MakkahFinal#2026!');
    const madinahToken = await loginAndUnlock('madinah.sup', 'MadinahInit#2026!', 'MadinahFinal#2026!');
    const agencyAToken = await loginAndUnlock('agency.tawjih', 'AgencyAInit#2026!', 'AgencyAFinal#2026!');
    const agencyBToken = await loginAndUnlock('agency.lughat', 'AgencyBInit#2026!', 'AgencyBFinal#2026!');

    const oppMakkah1Res = await apiJson<{ opportunity: { id: number } }>(
      'POST',
      '/api/opportunities',
      agencyAToken,
      makeOppInput({ title: 'فرصة وكالة التوجيه مكة 1' })
    );
    assert.equal(oppMakkah1Res.status, 201);
    const oppMakkah1Id = oppMakkah1Res.data.opportunity.id;

    const oppMakkah2Res = await apiJson<{ opportunity: { id: number } }>(
      'POST',
      '/api/opportunities',
      makkahToken,
      makeOppInput({ title: 'فرصة مكة 2', agencyName: 'وكالة اللغات والترجمة' })
    );
    assert.equal(oppMakkah2Res.status, 201);
    const oppMakkah2Id = oppMakkah2Res.data.opportunity.id;

    const oppMadinahRes = await apiJson<{ opportunity: { id: number } }>(
      'POST',
      '/api/opportunities',
      madinahToken,
      makeOppInput({
        title: 'فرصة المدينة',
        city: 'المدينة المنورة',
        mosque: 'المسجد النبوي',
        exactLocation: 'الساحات الشمالية',
        agencyName: 'وكالة الشؤون التوجيهية والإرشادية بالمسجد النبوي',
      })
    );
    assert.equal(oppMadinahRes.status, 201);
    const oppMadinahId = oppMadinahRes.data.opportunity.id;

    const madinahPartRes = await apiJson<{ participation: { id: number } }>(
      'POST',
      '/api/participations',
      madinahToken,
      makeParticipationInput(oppMadinahId, { idNumber: '1033445566', hoursCount: 5 })
    );
    assert.equal(madinahPartRes.status, 201);
    const madinahPartId = madinahPartRes.data.participation.id;

    const makkahPartRes = await apiJson<{ participation: { id: number } }>(
      'POST',
      '/api/participations',
      makkahToken,
      makeParticipationInput(oppMakkah1Id, { idNumber: '1044556677', hoursCount: 7 })
    );
    assert.equal(makkahPartRes.status, 201);
    const makkahPartId = makkahPartRes.data.participation.id;

    // 1. Non-existent participation returns 404
    const notFound = await apiJson(
      'PUT',
      '/api/participations/999999',
      makkahToken,
      makeParticipationInput(oppMakkah1Id)
    );
    assert.equal(notFound.status, 404);

    // 2. Makkah supervisor CANNOT edit Madinah participation even when supplying Makkah opportunityId
    const crossEdit = await apiJson(
      'PUT',
      `/api/participations/${madinahPartId}`,
      makkahToken,
      makeParticipationInput(oppMakkah1Id, { idNumber: '1033445566', hoursCount: 20 })
    );
    assert.equal(crossEdit.status, 403);

    // 3. Makkah supervisor CANNOT move Makkah participation to Madinah opportunityId
    const crossMove = await apiJson(
      'PUT',
      `/api/participations/${makkahPartId}`,
      makkahToken,
      makeParticipationInput(oppMadinahId, { idNumber: '1044556677', hoursCount: 20 })
    );
    assert.equal(crossMove.status, 403);

    // 4. Agency user CANNOT touch another agency's opportunity or any participation record
    const agencyBOppEdit = await apiJson(
      'PUT',
      `/api/opportunities/${oppMakkah1Id}`,
      agencyBToken,
      makeOppInput({ title: 'محاولة تعديل وكالة أخرى' })
    );
    assert.equal(agencyBOppEdit.status, 403);

    const agencyBApplicants = await apiJson(
      'GET',
      `/api/opportunities/${oppMakkah1Id}/applicants`,
      agencyBToken
    );
    assert.equal(agencyBApplicants.status, 403);

    const agencyBPartEdit = await apiJson(
      'PUT',
      `/api/participations/${makkahPartId}`,
      agencyBToken,
      makeParticipationInput(oppMakkah2Id, { idNumber: '1044556677', hoursCount: 15 })
    );
    assert.equal(agencyBPartEdit.status, 403);

    const agencyAPartEdit = await apiJson(
      'PUT',
      `/api/participations/${makkahPartId}`,
      agencyAToken,
      makeParticipationInput(oppMakkah1Id, { idNumber: '1044556677', hoursCount: 15 })
    );
    assert.equal(agencyAPartEdit.status, 403);

    // 5. Valid same-scope update by Makkah supervisor works
    const validPut = await apiJson<{ participation: { id: number; opportunityId: number; hoursCount: number; mosque: string } }>(
      'PUT',
      `/api/participations/${makkahPartId}`,
      makkahToken,
      makeParticipationInput(oppMakkah2Id, { idNumber: '1044556677', hoursCount: 14, notes: 'محدث' })
    );
    assert.equal(validPut.status, 200);
    assert.equal(validPut.data.participation.opportunityId, oppMakkah2Id);
    assert.equal(validPut.data.participation.hoursCount, 14);
    assert.equal(validPut.data.participation.mosque, 'المسجد الحرام');
  } finally {
    const exitPromise = new Promise<void>((resolve) => proc.on('exit', () => resolve()));
    proc.kill('SIGTERM');
    await Promise.race([
      exitPromise,
      new Promise<void>((resolve) => setTimeout(() => {
        proc.kill('SIGKILL');
        resolve();
      }, 3000)),
    ]);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('findVolunteerByIdNumber and listVolunteers enforce scope isolation, redact phone/qualification for agencies, and log lookups', () => {
  const db = new DatabaseSync(':memory:');
  setDbForTests(db);
  try {
    initializeDatabaseSchema(db, {
      BOOTSTRAP_ADMIN_USERNAME: 'root.admin',
      BOOTSTRAP_ADMIN_PASSWORD: 'BootstrapTemp#99',
    });

    const adminRow = db.prepare("SELECT id, username, full_name FROM users WHERE role = 'admin'").get() as {
      id: number;
      username: string;
      full_name: string;
    };
    const admin = makeActor({
      id: adminRow.id,
      username: adminRow.username,
      fullName: adminRow.full_name,
      role: 'admin',
      mosqueScope: 'all',
    });

    const makkahSupRes = createUserAccount(
      {
        username: 'makkah.sup',
        fullName: 'مشرف مكة',
        password: 'MakkahStrong#2026!',
        role: 'supervisor',
        mosqueScope: 'المسجد الحرام',
      },
      admin
    );
    const madinahSupRes = createUserAccount(
      {
        username: 'madinah.sup',
        fullName: 'مشرف المدينة',
        password: 'MadinahStrong#2026!',
        role: 'supervisor',
        mosqueScope: 'المسجد النبوي',
      },
      admin
    );
    const agencyARes = createUserAccount(
      {
        username: 'agency.tawjih',
        fullName: 'وكالة التوجيه',
        password: 'AgencyAStrong#2026!',
        role: 'agency',
        mosqueScope: 'المسجد الحرام',
        agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
      },
      admin
    );
    const agencyBRes = createUserAccount(
      {
        username: 'agency.lughat',
        fullName: 'وكالة اللغات',
        password: 'AgencyBStrong#2026!',
        role: 'agency',
        mosqueScope: 'المسجد الحرام',
        agencyName: 'وكالة اللغات والترجمة',
      },
      admin
    );

    assert.ok('user' in makkahSupRes && 'user' in madinahSupRes && 'user' in agencyARes && 'user' in agencyBRes);

    const makkahSup = makeActor({ ...makkahSupRes.user });
    const madinahSup = makeActor({ ...madinahSupRes.user });
    const agencyA = makeActor({ ...agencyARes.user });
    const agencyB = makeActor({ ...agencyBRes.user });

    const makkahAgencyAOpp = createOpportunity(db, makeOppInput({ title: 'فرصة مكة توجيه' }), agencyA);
    const madinahOpp = createOpportunity(
      db,
      makeOppInput({
        title: 'فرصة المدينة',
        city: 'المدينة المنورة',
        mosque: 'المسجد النبوي',
        exactLocation: 'الساحات الشمالية',
        agencyName: 'وكالة الشؤون التوجيهية والإرشادية بالمسجد النبوي',
      }),
      madinahSup
    );

    // Volunteer registered in Makkah Agency A (both participation + applicant)
    const volPart = createParticipation(
      db,
      makeParticipationInput(makkahAgencyAOpp.id, {
        idNumber: '1055667788',
        volunteerName: 'فهد بن صالح الغامدي',
        phone: '0559988776',
        hoursCount: 9,
      }),
      makkahSup
    );
    assert.ok(!('error' in volPart));

    // Also give same volunteer a Madinah participation so we verify scoped hour aggregation
    const volMadinahPart = createParticipation(
      db,
      makeParticipationInput(madinahOpp.id, {
        idNumber: '1055667788',
        volunteerName: 'فهد بن صالح الغامدي',
        phone: '0559988776',
        hoursCount: 15,
      }),
      madinahSup
    );
    assert.ok(!('error' in volMadinahPart));

    // Volunteer only in Makkah Agency A
    const makkahOnlyPart = createParticipation(
      db,
      makeParticipationInput(makkahAgencyAOpp.id, {
        idNumber: '1066778899',
        volunteerName: 'ناصر بن علي القحطاني',
        phone: '0551122334',
        hoursCount: 6,
      }),
      makkahSup
    );
    assert.ok(!('error' in makkahOnlyPart));

    // Applicant-only volunteer in Madinah
    const importRes = importApplicantsForOpportunity(
      db,
      madinahOpp.id,
      [
        {
          idNumber: '1077889900',
          fullName: 'متقدمة في المدينة',
          phone: '0504455667',
          email: '',
          qualification: 'بكالوريوس',
          city: 'المدينة المنورة',
          gender: 'أنثى',
          ageGroup: '18 - 34 سنة',
          skills: '',
          previousHours: 0,
        },
      ],
      madinahSup
    );
    assert.ok(!('error' in importRes));

    // Create and execute a permit cancellation in Makkah Agency A -> adds 1066778899 to blacklist
    const reqCancel = createPermitCancellationRequest(
      db,
      {
        mosque: 'المسجد الحرام',
        agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
        opportunityId: makkahAgencyAOpp.id,
        opportunityOrEntityName: makkahAgencyAOpp.title,
        volunteers: [{ volunteerName: 'ناصر بن علي القحطاني', idNumber: '1066778899' }],
        reason: 'تغيب عن النوبة',
      },
      agencyA
    );
    assert.ok(!('error' in reqCancel));
    const execCancel = executePermitCancellationRequest(
      db,
      reqCancel.id,
      { executionNotes: 'تم التنفيذ', addToBlacklist: true },
      admin
    );
    assert.ok(!('error' in execCancel));

    // 1. Same-scope supervisor receives full profile + scoped hours only (9h for Makkah, not 24h)
    const makkahLookup = findVolunteerByIdNumber(db, '1055667788', makkahSup);
    assert.equal(makkahLookup.exists, true);
    assert.equal(makkahLookup.blacklisted, false);
    assert.ok(makkahLookup.volunteer);
    assert.equal(makkahLookup.volunteer.fullName, 'فهد بن صالح الغامدي');
    assert.equal(makkahLookup.volunteer.phone, '0559988776');
    assert.equal(makkahLookup.volunteer.totalHours, 9);

    // 2. Other-scope supervisor looking up Makkah-only blacklisted volunteer receives ONLY { exists, blacklisted, blacklistMessage }
    const crossScopeLookup = findVolunteerByIdNumber(db, '1066778899', madinahSup);
    assert.equal(crossScopeLookup.exists, true);
    assert.equal(crossScopeLookup.blacklisted, true);
    assert.ok(crossScopeLookup.blacklistMessage);
    assert.equal('volunteer' in crossScopeLookup, false);
    assert.equal('blacklistEntry' in crossScopeLookup, false);
    assert.equal('normalizedIdNumber' in crossScopeLookup, false);
    const serializedCross = JSON.stringify(crossScopeLookup);
    assert.equal(serializedCross.includes('ناصر'), false);
    assert.equal(serializedCross.includes('0551122334'), false);

    // 3. Makkah supervisor looking up Madinah applicant-only volunteer receives ONLY { exists: true, blacklisted: false }
    const crossApplicantLookup = findVolunteerByIdNumber(db, '1077889900', makkahSup);
    assert.deepEqual(crossApplicantLookup, { exists: true, blacklisted: false });

    // 4. Other agency in same mosque looking up Agency A volunteer gets only existence + blacklist info
    const crossAgencyLookup = findVolunteerByIdNumber(db, '1066778899', agencyB);
    assert.equal(crossAgencyLookup.exists, true);
    assert.equal(crossAgencyLookup.blacklisted, true);
    assert.ok(crossAgencyLookup.blacklistMessage);
    assert.equal('volunteer' in crossAgencyLookup, false);
    assert.equal('blacklistEntry' in crossAgencyLookup, false);

    // 5. Own agency looking up in-scope volunteer gets profile WITHOUT phone or qualification keys
    const sameAgencyLookup = findVolunteerByIdNumber(db, '1055667788', agencyA);
    assert.equal(sameAgencyLookup.exists, true);
    assert.ok(sameAgencyLookup.volunteer);
    assert.equal(sameAgencyLookup.volunteer.fullName, 'فهد بن صالح الغامدي');
    assert.equal('phone' in sameAgencyLookup.volunteer, false);
    assert.equal('qualification' in sameAgencyLookup.volunteer, false);

    // 6. listVolunteers scopes rows and redacts phone/qualification for agency accounts
    const agencyAVols = listVolunteers(db, agencyA);
    assert.ok(agencyAVols.some((v) => v.idNumber === '1055667788'));
    assert.ok(agencyAVols.some((v) => v.idNumber === '1066778899'));
    for (const v of agencyAVols) {
      assert.equal('phone' in v, false);
      assert.equal('qualification' in v, false);
    }
    const agencyBVols = listVolunteers(db, agencyB);
    assert.equal(agencyBVols.some((v) => v.idNumber === '1055667788' || v.idNumber === '1066778899'), false);
    const madinahVols = listVolunteers(db, madinahSup);
    assert.equal(madinahVols.some((v) => v.idNumber === '1066778899'), false);

    // 7. listBlacklistEntries enforces mosque & agency scopes
    assert.equal(listBlacklistEntries(db, undefined, admin).length, 1);
    assert.equal(listBlacklistEntries(db, undefined, makkahSup).length, 1);
    assert.equal(listBlacklistEntries(db, undefined, agencyA).length, 1);
    assert.equal(listBlacklistEntries(db, undefined, madinahSup).length, 0);
    assert.equal(listBlacklistEntries(db, undefined, agencyB).length, 0);

    // 8. Every lookup writes an audit log entry with entityType 'volunteer' & action 'lookup'
    const adminAudits = listVolunteerAuditLogs(db, admin).filter(
      (entry) => entry.entityType === 'volunteer' && entry.action === 'lookup'
    );
    assert.equal(adminAudits.length, 5);
  } finally {
    setDbForTests(null);
    db.close();
  }
});

test('UserLookupRateLimiter enforces 30 lookups per minute per user cleanly', () => {
  const limiter = new UserLookupRateLimiter();
  const baseTime = 1_700_000_000_000;

  for (let i = 0; i < MAX_VOLUNTEER_LOOKUPS_PER_MINUTE; i++) {
    assert.equal(limiter.checkLimit(101, baseTime + i * 500).allowed, true);
  }

  const blocked = limiter.checkLimit(101, baseTime + 20_000);
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) {
    assert.ok(blocked.retryAfterSeconds > 0);
    assert.ok(blocked.message.includes('30'));
  }

  // Another user is unaffected
  assert.equal(limiter.checkLimit(202, baseTime + 20_000).allowed, true);

  // Recovers after 1 minute passes
  assert.equal(limiter.checkLimit(101, baseTime + 60_001).allowed, true);
});

test('HTTP /api/volunteers/check/:idNumber, /api/volunteers, /api/dashboard, and /api/blacklist enforce scope, redaction, rate limit, and audit logging', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prh-vol-check-test-'));
  const port = 3198;
  const baseUrl = `http://127.0.0.1:${port}`;
  const proc = spawn('node', ['server.ts'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      DATA_DIR: tmpDir,
      BOOTSTRAP_ADMIN_USERNAME: 'root.admin',
      BOOTSTRAP_ADMIN_PASSWORD: 'BootstrapTemp#99',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const stderrChunks: string[] = [];
  proc.stderr.on('data', (d) => stderrChunks.push(d.toString()));

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Server failed to start: ${stderrChunks.join('')}`));
      }, 8000);
      proc.stdout.on('data', (d) => {
        if (d.toString().includes('listening on')) {
          clearTimeout(timer);
          resolve();
        }
      });
      proc.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Server exited early (${code}): ${stderrChunks.join('')}`));
      });
    });

    async function apiJson<T>(
      method: string,
      urlPath: string,
      token?: string,
      body?: unknown
    ): Promise<{ status: number; data: T; headers: Headers }> {
      const res = await fetch(`${baseUrl}${urlPath}`, {
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const data = (await res.json()) as T;
      return { status: res.status, data, headers: res.headers };
    }

    async function loginAndUnlock(username: string, initialPassword: string, nextPassword: string): Promise<string> {
      const loginRes = await apiJson<{ token: string; mustChangePassword?: boolean }>(
        'POST',
        '/api/auth/login',
        undefined,
        { username, password: initialPassword }
      );
      assert.equal(loginRes.status, 200);
      if (loginRes.data.mustChangePassword) {
        const ch = await apiJson('POST', '/api/auth/change-password', loginRes.data.token, {
          currentPassword: initialPassword,
          newPassword: nextPassword,
        });
        assert.equal(ch.status, 200);
      }
      return loginRes.data.token;
    }

    const adminToken = await loginAndUnlock('root.admin', 'BootstrapTemp#99', 'AdminStrong#2026!');

    for (const userPayload of [
      {
        username: 'makkah.sup',
        fullName: 'مشرف مكة',
        password: 'MakkahInit#2026!',
        role: 'supervisor',
        mosqueScope: 'المسجد الحرام',
      },
      {
        username: 'madinah.sup',
        fullName: 'مشرف المدينة',
        password: 'MadinahInit#2026!',
        role: 'supervisor',
        mosqueScope: 'المسجد النبوي',
      },
      {
        username: 'agency.tawjih',
        fullName: 'وكالة التوجيه',
        password: 'AgencyAInit#2026!',
        role: 'agency',
        mosqueScope: 'المسجد الحرام',
        agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
      },
      {
        username: 'agency.lughat',
        fullName: 'وكالة اللغات',
        password: 'AgencyBInit#2026!',
        role: 'agency',
        mosqueScope: 'المسجد الحرام',
        agencyName: 'وكالة اللغات والترجمة',
      },
    ]) {
      const created = await apiJson('POST', '/api/admin/users', adminToken, userPayload);
      assert.equal(created.status, 201);
    }

    const makkahToken = await loginAndUnlock('makkah.sup', 'MakkahInit#2026!', 'MakkahFinal#2026!');
    const madinahToken = await loginAndUnlock('madinah.sup', 'MadinahInit#2026!', 'MadinahFinal#2026!');
    const agencyAToken = await loginAndUnlock('agency.tawjih', 'AgencyAInit#2026!', 'AgencyAFinal#2026!');
    const agencyBToken = await loginAndUnlock('agency.lughat', 'AgencyBInit#2026!', 'AgencyBFinal#2026!');

    const oppMakkahRes = await apiJson<{ opportunity: { id: number } }>(
      'POST',
      '/api/opportunities',
      agencyAToken,
      makeOppInput({ title: 'فرصة مكة وكالة التوجيه' })
    );
    assert.equal(oppMakkahRes.status, 201);
    const oppMakkahId = oppMakkahRes.data.opportunity.id;

    const partRes = await apiJson<{ participation: { id: number } }>(
      'POST',
      '/api/participations',
      makkahToken,
      makeParticipationInput(oppMakkahId, {
        idNumber: '1088990011',
        volunteerName: 'سلمان بن فهد الدوسري',
        phone: '0557766554',
        hoursCount: 12,
      })
    );
    assert.equal(partRes.status, 201);

    // Blacklist this volunteer in Makkah Agency A
    const cancelReq = await apiJson<{ request: { id: number } }>(
      'POST',
      '/api/permit-cancellations',
      agencyAToken,
      {
        mosque: 'المسجد الحرام',
        agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
        opportunityId: oppMakkahId,
        opportunityOrEntityName: 'فرصة مكة وكالة التوجيه',
        volunteers: [{ volunteerName: 'سلمان بن فهد الدوسري', idNumber: '1088990011' }],
        reason: 'عدم الحضور للنوبة',
      }
    );
    assert.equal(cancelReq.status, 201);
    const cancelExec = await apiJson(
      'PATCH',
      `/api/permit-cancellations/${cancelReq.data.request.id}/execute`,
      adminToken,
      { executionNotes: 'حظر منتهي', addToBlacklist: true }
    );
    assert.equal(cancelExec.status, 200);

    // Same-scope Makkah supervisor receives full profile + blacklistEntry
    const makkahCheck = await apiJson<{
      exists: boolean;
      blacklisted: boolean;
      blacklistMessage?: string;
      volunteer?: Record<string, unknown>;
      blacklistEntry?: Record<string, unknown> | null;
    }>('GET', '/api/volunteers/check/1088990011', makkahToken);
    assert.equal(makkahCheck.status, 200);
    assert.equal(makkahCheck.data.exists, true);
    assert.equal(makkahCheck.data.blacklisted, true);
    assert.equal(makkahCheck.data.volunteer?.fullName, 'سلمان بن فهد الدوسري');
    assert.equal(makkahCheck.data.volunteer?.phone, '0557766554');
    assert.ok(makkahCheck.data.blacklistEntry);

    // Madinah supervisor (other scope) receives ONLY exists, blacklisted, blacklistMessage
    const madinahCheck = await apiJson<Record<string, unknown>>(
      'GET',
      '/api/volunteers/check/1088990011',
      madinahToken
    );
    assert.equal(madinahCheck.status, 200);
    assert.equal(madinahCheck.data.exists, true);
    assert.equal(madinahCheck.data.blacklisted, true);
    assert.ok(typeof madinahCheck.data.blacklistMessage === 'string');
    assert.equal('volunteer' in madinahCheck.data, false);
    assert.equal('blacklistEntry' in madinahCheck.data, false);
    assert.equal('normalizedIdNumber' in madinahCheck.data, false);
    assert.equal(JSON.stringify(madinahCheck.data).includes('سلمان'), false);
    assert.equal(JSON.stringify(madinahCheck.data).includes('0557766554'), false);

    // Agency A (same agency) receives profile WITHOUT phone or qualification
    const agencyACheck = await apiJson<{
      exists: boolean;
      blacklisted: boolean;
      volunteer?: Record<string, unknown>;
    }>('GET', '/api/volunteers/check/1088990011', agencyAToken);
    assert.equal(agencyACheck.status, 200);
    assert.equal(agencyACheck.data.exists, true);
    assert.equal(agencyACheck.data.volunteer?.fullName, 'سلمان بن فهد الدوسري');
    assert.equal('phone' in (agencyACheck.data.volunteer ?? {}), false);
    assert.equal('qualification' in (agencyACheck.data.volunteer ?? {}), false);

    // GET /api/volunteers redacts phone & qualification for agency accounts and isolates other agencies/mosques
    const agencyAVolsRes = await apiJson<{ volunteers: Array<Record<string, unknown>> }>(
      'GET',
      '/api/volunteers',
      agencyAToken
    );
    assert.equal(agencyAVolsRes.status, 200);
    assert.ok(agencyAVolsRes.data.volunteers.some((v) => v.idNumber === '1088990011'));
    for (const v of agencyAVolsRes.data.volunteers) {
      assert.equal('phone' in v, false);
      assert.equal('qualification' in v, false);
    }

    const madinahVolsRes = await apiJson<{ volunteers: Array<Record<string, unknown>> }>(
      'GET',
      '/api/volunteers',
      madinahToken
    );
    assert.equal(madinahVolsRes.status, 200);
    assert.equal(madinahVolsRes.data.volunteers.some((v) => v.idNumber === '1088990011'), false);

    // GET /api/dashboard & GET /api/blacklist only expose scoped blacklist entries
    const makkahDash = await apiJson<{ stats: { activeBlacklistCount: number } }>('GET', '/api/dashboard', makkahToken);
    const madinahDash = await apiJson<{ stats: { activeBlacklistCount: number } }>('GET', '/api/dashboard', madinahToken);
    const agencyBDash = await apiJson<{ stats: { activeBlacklistCount: number } }>('GET', '/api/dashboard', agencyBToken);
    assert.equal(makkahDash.data.stats.activeBlacklistCount, 1);
    assert.equal(madinahDash.data.stats.activeBlacklistCount, 0);
    assert.equal(agencyBDash.data.stats.activeBlacklistCount, 0);

    const makkahBl = await apiJson<{ entries: unknown[] }>('GET', '/api/blacklist', makkahToken);
    const madinahBl = await apiJson<{ entries: unknown[] }>('GET', '/api/blacklist', madinahToken);
    const agencyBBl = await apiJson<{ entries: unknown[] }>('GET', '/api/blacklist', agencyBToken);
    assert.equal(makkahBl.data.entries.length, 1);
    assert.equal(madinahBl.data.entries.length, 0);
    assert.equal(agencyBBl.data.entries.length, 0);

    // Rate limit on /api/volunteers/check/:idNumber: 30 lookups allowed per minute per user, 31st returns 429
    // Note: madinahToken already did 1 lookup above, so 29 more succeed and the 30th call here hits 429.
    for (let i = 0; i < 29; i++) {
      const ok = await apiJson('GET', '/api/volunteers/check/1099001122', madinahToken);
      assert.equal(ok.status, 200, `Expected 200 on request #${i + 2} for madinahToken`);
    }
    const rateLimited = await apiJson<{ error: string }>(
      'GET',
      '/api/volunteers/check/1099001122',
      madinahToken
    );
    assert.equal(rateLimited.status, 429);
    assert.ok(Number(rateLimited.headers.get('retry-after')) > 0);
    assert.ok(rateLimited.data.error.includes('30'));

    // Audit log recorded lookup actions
    const auditRes = await apiJson<{ entries: Array<{ entityType: string; action: string }> }>(
      'GET',
      '/api/admin/audit-logs?entityType=volunteer',
      adminToken
    );
    assert.equal(auditRes.status, 200);
    assert.ok(auditRes.data.entries.some((e) => e.entityType === 'volunteer' && e.action === 'lookup'));
  } finally {
    const exitPromise = new Promise<void>((resolve) => proc.on('exit', () => resolve()));
    proc.kill('SIGTERM');
    await Promise.race([
      exitPromise,
      new Promise<void>((resolve) => setTimeout(() => {
        proc.kill('SIGKILL');
        resolve();
      }, 3000)),
    ]);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
