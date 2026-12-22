import { useState } from 'react';
import { MOSQUE_SCOPE_LABELS } from '../lib/screening';
import { AdminAuditView } from './AdminAuditView';
import { AdminUsersView } from './AdminUsersView';
import type { AuthUser } from '../lib/types';

interface AdminGovernanceViewProps {
  currentUser: AuthUser;
}

export function AdminGovernanceView({ currentUser }: AdminGovernanceViewProps) {
  const [subTab, setSubTab] = useState<'audit' | 'users'>('audit');
  const isGlobalAdmin = currentUser.role === 'admin';
  const canManageUsers = currentUser.role === 'admin' || currentUser.role === 'supervisor';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {isGlobalAdmin
              ? 'الحوكمة والتدقيق وإدارة الحسابات'
              : `التدقيق وفريق النطاق وتفويض المهام (${currentUser.mosqueScope})`}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {isGlobalAdmin
              ? `متابعة سجل التدقيق الشامل وإدارة حسابات الأدمن والمشرفين والوكالات والموظفين المفوضين · ${MOSQUE_SCOPE_LABELS[currentUser.mosqueScope]}.`
              : `سجل تدقيق العمليات الميدانية وإدارة وتفويض الموظفين التابعين لخدمة الوكالات في ${MOSQUE_SCOPE_LABELS[currentUser.mosqueScope]}.`}
          </p>
        </div>

        <div
          role="tablist"
          aria-label="أقسام الإدارة والحوكمة"
          className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start sm:self-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'audit'}
            onClick={() => setSubTab('audit')}
            className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'audit'
                ? 'bg-white text-[#006C35] shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            سجل التدقيق والرقابة
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'users'}
            onClick={() => setSubTab('users')}
            className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'users'
                ? 'bg-white text-[#006C35] shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {isGlobalAdmin ? 'إدارة المستخدمين' : 'فريق النطاق وتفويض المهام'}
          </button>
        </div>
      </div>

      {subTab === 'audit' ? (
        <AdminAuditView currentUser={currentUser} />
      ) : (
        <AdminUsersView currentUser={currentUser} readOnly={!canManageUsers} />
      )}
    </div>
  );
}
