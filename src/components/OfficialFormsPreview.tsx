import { useEffect } from 'react';
import { Printer, X } from 'lucide-react';
import type {
  ClosingReport,
  VolunteerOpportunity,
  VolunteerParticipation,
} from '../lib/types';

function useEscapeClose(onClose: () => void) {
  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);
}

interface OfficialN1ModalProps {
  opportunity: VolunteerOpportunity;
  onClose: () => void;
}

export function OfficialN1PrintModal({ opportunity, onClose }: OfficialN1ModalProps) {
  useEscapeClose(onClose);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="n1-preview-title"
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden print-surface">
        <div className="no-print px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 id="n1-preview-title" className="text-base font-semibold text-slate-900">
            معاينة النموذج الرسمي — طلب فرصة تطوعية (ن-1)
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#006C35] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#00552A] cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>طباعة النموذج</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق معاينة نموذج ن-1"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 sm:p-8 overflow-y-auto space-y-6 text-xs text-slate-900">
          <div className="border-b-2 border-[#006C35] pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="font-bold text-sm text-[#003B1D]">
                رئاسة الشؤون الدينية بالمسجد الحرام والمسجد النبوي
              </p>
              <p className="text-slate-600">الإدارة العامة للعمل التطوعي والمسؤولية المجتمعية</p>
            </div>
            <div className="text-left">
              <span className="inline-block bg-[#003B1D] text-white px-3 py-1 rounded font-bold">
                نموذج طلب فرصة تطوعية (ن-1)
              </span>
            </div>
          </div>

          {opportunity.status === 'cancelled' ? (
            <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-red-900">
              <p className="font-bold">تم إلغاء طلب هذه الفرصة التطوعية</p>
              <p className="mt-1">
                السبب: {opportunity.cancellationReason || '—'}
                {opportunity.cancelledAt ? ` · تاريخ الإلغاء: ${opportunity.cancelledAt.slice(0, 10)}` : ''}
              </p>
            </div>
          ) : null}

          <section>
            <h3 className="font-bold text-sm text-[#003B1D] mb-2">أولاً: بيانات الفرصة</h3>
            <table className="w-full border-collapse border border-slate-300">
              <tbody>
                <tr>
                  <th className="w-44 bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    مسمى الفرصة
                  </th>
                  <td className="border border-slate-300 p-2 font-medium">{opportunity.title}</td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    وصف الفرصة
                  </th>
                  <td className="border border-slate-300 p-2 leading-relaxed">
                    {opportunity.description}
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    مجال الفرصة
                  </th>
                  <td className="border border-slate-300 p-2">{opportunity.field}</td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    المدينة والحرم
                  </th>
                  <td className="border border-slate-300 p-2">
                    {opportunity.city} — {opportunity.mosque}
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    موقع العمل تحديداً
                  </th>
                  <td className="border border-slate-300 p-2">{opportunity.exactLocation}</td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    تاريخ ظهور الفرصة بالمنصة
                  </th>
                  <td className="border border-slate-300 p-2 font-mono">{opportunity.publishDate}</td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    الفترة الزمنية
                  </th>
                  <td className="border border-slate-300 p-2 font-mono">
                    من {opportunity.startDate} إلى {opportunity.endDate}
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    أوقات العمل أو المناوبات
                  </th>
                  <td className="border border-slate-300 p-2">{opportunity.shiftTimes}</td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    مهام المتطوع
                  </th>
                  <td className="border border-slate-300 p-2">{opportunity.volunteerTasks}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section>
            <h3 className="font-bold text-sm text-[#003B1D] mb-2">ثانياً: المتطوعون المطلوبون</h3>
            <table className="w-full border-collapse border border-slate-300">
              <tbody>
                <tr>
                  <th className="w-44 bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    عدد المتطوعين
                  </th>
                  <td className="border border-slate-300 p-2 font-mono">
                    {opportunity.volunteersNeeded}
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    الجنس والفئة العمرية
                  </th>
                  <td className="border border-slate-300 p-2">
                    {opportunity.genderRequirement} · {opportunity.ageGroup}
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    المؤهل العلمي والمهارات
                  </th>
                  <td className="border border-slate-300 p-2">
                    {opportunity.qualification || '—'} · {opportunity.requiredSkills || 'لا يشترط مهارات محددة'}
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    تتطلب الفرصة مقابلات
                  </th>
                  <td className="border border-slate-300 p-2">
                    {opportunity.requiresInterviews ? 'نعم' : 'لا'}
                  </td>
                </tr>
                {opportunity.targetEntities ? (
                  <tr>
                    <th className="bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                      الجهات أو الفرق المشاركة
                    </th>
                    <td className="border border-slate-300 p-2 font-medium text-[#003B1D]">
                      {opportunity.targetEntities}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </section>

          <section>
            <h3 className="font-bold text-sm text-[#003B1D] mb-2">
              ثالثاً: بيانات الوكالة وضابط الاتصال
            </h3>
            <table className="w-full border-collapse border border-slate-300">
              <tbody>
                <tr>
                  <th className="w-44 bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    الوكالة أو الإدارة
                  </th>
                  <td className="border border-slate-300 p-2">{opportunity.agencyName}</td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    ضابط الاتصال
                  </th>
                  <td className="border border-slate-300 p-2">
                    {opportunity.liaisonName} · جوال:{' '}
                    <span dir="ltr" className="font-mono">
                      {opportunity.liaisonPhone}
                    </span>{' '}
                    · بريد:{' '}
                    <span dir="ltr" className="font-mono">
                      {opportunity.liaisonEmail}
                    </span>
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    آلية الإرسال والتاريخ
                  </th>
                  <td className="border border-slate-300 p-2">
                    {opportunity.approverName
                      ? `${opportunity.approverName}${opportunity.approverSignature ? ` (${opportunity.approverSignature})` : ''} · `
                      : 'رفع مباشر من حساب الوكالة المستقل · '}
                    تاريخ الإرسال: <span className="font-mono">{opportunity.requestDate}</span>
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-slate-600 leading-relaxed">
              يتحمل ضابط الاتصال مسؤولية رصد الحضور والساعات يومياً، ورفع نموذج طلب إغلاق الفرصة
              ورصد الساعات (ن-2) وتقرير الإغلاق (ن-3) خلال 3 أيام عمل من انتهاء الفرصة.
            </p>
          </section>

          <section>
            <h3 className="font-bold text-sm text-[#003B1D] mb-2">
              رابعاً: يُعبأ من الإدارة العامة
            </h3>
            <table className="w-full border-collapse border border-slate-300">
              <tbody>
                <tr>
                  <th className="w-44 bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    تاريخ استلام الطلب مكتملاً
                  </th>
                  <td className="border border-slate-300 p-2 font-mono">
                    {opportunity.adminReceivedAt || '—'}
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    حالة الطلب
                  </th>
                  <td className="border border-slate-300 p-2">
                    {opportunity.status === 'cancelled'
                      ? `ملغاة (${opportunity.cancellationReason || 'تم إلغاء الطلب'})`
                      : opportunity.status === 'returned'
                        ? `أُعيد للنواقص: ${opportunity.deficiencyNotes}`
                        : opportunity.status === 'pending'
                          ? 'قيد المراجعة'
                          : 'مكتمل ومعتمد'}
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    تاريخ إطلاق الفرصة على المنصة
                  </th>
                  <td className="border border-slate-300 p-2 font-mono">
                    {opportunity.platformLaunchDate || '—'}
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right font-semibold">
                    منسق الإدارة
                  </th>
                  <td className="border border-slate-300 p-2">
                    {opportunity.adminCoordinator || '—'}
                  </td>
                </tr>
              </tbody>
            </table>
          </section>
        </div>
      </div>
    </div>
  );
}

interface OfficialN2PrintModalProps {
  opportunity: VolunteerOpportunity | null;
  participations: VolunteerParticipation[];
  onClose: () => void;
}

export function OfficialN2PrintModal({
  opportunity,
  participations,
  onClose,
}: OfficialN2PrintModalProps) {
  useEscapeClose(onClose);
  const totalHours = participations.reduce((sum, p) => sum + p.hoursCount, 0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="n2-preview-title"
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-6xl max-h-[90vh] flex flex-col overflow-hidden print-surface">
        <div className="no-print px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 id="n2-preview-title" className="text-base font-semibold text-slate-900">
            معاينة كشف رصد الساعات الرسمي — نموذج (ن-2)
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#006C35] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#00552A] cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>طباعة الكشف</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق معاينة نموذج ن-2"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto space-y-4 text-xs text-slate-900">
          <div className="bg-[#006C35] text-white px-4 py-2.5 rounded-t-lg font-bold text-center">
            نموذج طلب إغلاق الفرصة ورصد الساعات (ن-2){' '}
            {opportunity
              ? `للفترة (من ${opportunity.startDate} إلى ${opportunity.endDate}) — الوكالة المستفيدة (${opportunity.agencyName})`
              : ''}
          </div>

          {opportunity ? (
            <table className="w-full border-collapse border border-slate-400">
              <tbody>
                <tr>
                  <th className="w-36 bg-emerald-50 border border-slate-400 p-2 text-right font-semibold">
                    مسمى الفرصة
                  </th>
                  <td className="border border-slate-400 p-2 font-semibold">{opportunity.title}</td>
                </tr>
                <tr>
                  <th className="bg-emerald-50 border border-slate-400 p-2 text-right font-semibold">
                    وصف الفرصة
                  </th>
                  <td className="border border-slate-400 p-2">{opportunity.description}</td>
                </tr>
              </tbody>
            </table>
          ) : null}

          <div className="overflow-x-auto">
            <table className="w-full border-collapse border border-slate-400 text-right">
              <thead>
                <tr className="bg-emerald-100/80 text-slate-900">
                  <th className="border border-slate-400 p-2 font-bold">م</th>
                  <th className="border border-slate-400 p-2 font-bold">اسم المتطوع</th>
                  <th className="border border-slate-400 p-2 font-bold">رقم الهوية</th>
                  <th className="border border-slate-400 p-2 font-bold">مجال التطوع</th>
                  <th className="border border-slate-400 p-2 font-bold">الفئة العمرية</th>
                  <th className="border border-slate-400 p-2 font-bold">الجنس</th>
                  <th className="border border-slate-400 p-2 font-bold">مهام المتطوع</th>
                  <th className="border border-slate-400 p-2 font-bold">
                    تاريخ بداية ونهاية الفرصة
                  </th>
                  <th className="border border-slate-400 p-2 font-bold">عدد الساعات</th>
                  <th className="border border-slate-400 p-2 font-bold">ملاحظات</th>
                </tr>
              </thead>
              <tbody>
                {participations.map((row, idx) => (
                  <tr key={row.id}>
                    <td className="border border-slate-300 p-2 font-mono">{idx + 1}</td>
                    <td className="border border-slate-300 p-2 font-medium">{row.volunteerName}</td>
                    <td className="border border-slate-300 p-2 font-mono" dir="ltr">
                      {row.idNumber}
                    </td>
                    <td className="border border-slate-300 p-2">{row.volunteeringField}</td>
                    <td className="border border-slate-300 p-2">{row.ageGroup}</td>
                    <td className="border border-slate-300 p-2">{row.gender}</td>
                    <td className="border border-slate-300 p-2">{row.tasks}</td>
                    <td className="border border-slate-300 p-2 font-mono whitespace-nowrap">
                      {row.startDate} / {row.endDate}
                    </td>
                    <td className="border border-slate-300 p-2 font-mono font-bold text-center">
                      {row.hoursCount}
                    </td>
                    <td className="border border-slate-300 p-2">{row.notes || '—'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 font-bold">
                  <td colSpan={8} className="border border-slate-400 p-2 text-left">
                    الإجمالي ({participations.length} مشاركة)
                  </td>
                  <td className="border border-slate-400 p-2 font-mono text-center text-[#006C35]">
                    {Math.round(totalHours * 10) / 10} ساعة
                  </td>
                  <td className="border border-slate-400 p-2" />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

interface OfficialN3PrintModalProps {
  report: ClosingReport;
  onClose: () => void;
}

export function OfficialN3PrintModal({ report, onClose }: OfficialN3PrintModalProps) {
  useEscapeClose(onClose);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="n3-preview-title"
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden print-surface">
        <div className="no-print px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 id="n3-preview-title" className="text-base font-semibold text-slate-900">
            معاينة تقرير إغلاق الفرصة التطوعية — نموذج (ن-3)
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#006C35] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#00552A] cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>طباعة التقرير</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق معاينة نموذج ن-3"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 sm:p-8 overflow-y-auto space-y-6 text-xs text-slate-900">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <p className="font-bold text-sm text-[#003B1D]">
                رئاسة الشؤون الدينية بالمسجد الحرام والمسجد النبوي
              </p>
              <p className="text-slate-600">الإدارة العامة للعمل التطوعي والمسؤولية المجتمعية</p>
            </div>
            <div className="space-y-1 text-slate-700 font-mono">
              <div>الرقم: {report.referenceNumber || '—'}</div>
              <div>التاريخ: {report.reportDate}</div>
              <div>المرفقات: {report.attachmentsNote || '—'}</div>
            </div>
          </div>

          <div className="text-center">
            <span className="inline-block bg-[#003B1D] text-white px-3 py-1 rounded text-xs font-bold mb-2">
              نموذج (ن-3)
            </span>
            <h3 className="text-lg font-bold text-[#003B1D]">تقرير إغلاق الفرصة التطوعية</h3>
          </div>

          <section>
            <div className="bg-[#003B1D] text-white px-4 py-2 rounded-t font-bold">
              أولاً: بيانات الفرصة
            </div>
            <table className="w-full border-collapse border border-slate-300">
              <tbody>
                <tr>
                  <th className="w-40 bg-slate-50 border border-slate-300 p-2 text-right">
                    الوكالة المستفيدة
                  </th>
                  <td className="border border-slate-300 p-2">{report.agencyName}</td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right">مسمى الفرصة</th>
                  <td className="border border-slate-300 p-2 font-semibold">
                    {report.opportunityTitle}
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right">
                    الحرم والموقع
                  </th>
                  <td className="border border-slate-300 p-2">
                    {report.mosque} — {report.exactLocation}
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right">الفترة</th>
                  <td className="border border-slate-300 p-2 font-mono">
                    من {report.startDate} إلى {report.endDate}
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right">
                    ضابط الاتصال
                  </th>
                  <td className="border border-slate-300 p-2">{report.liaisonName}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section>
            <div className="bg-[#003B1D] text-white px-4 py-2 rounded font-bold mb-3">
              ثانياً: الإنجازات
            </div>
            <div className="grid grid-cols-3 gap-3 text-center mb-4">
              <div className="border border-slate-300 rounded-lg p-3">
                <div className="text-xl font-bold font-mono text-[#003B1D]">
                  {report.participatingVolunteersCount}
                </div>
                <div className="mt-1 text-slate-600 font-medium">عدد المتطوعين المشاركين</div>
              </div>
              <div className="border border-slate-300 rounded-lg p-3">
                <div className="text-xl font-bold font-mono text-[#003B1D]">
                  {report.totalVolunteerHours}
                </div>
                <div className="mt-1 text-slate-600 font-medium">إجمالي الساعات التطوعية</div>
              </div>
              <div className="border border-slate-300 rounded-lg p-3">
                <div className="text-xl font-bold font-mono text-[#003B1D]">
                  {report.beneficiariesCount ?? '—'}
                </div>
                <div className="mt-1 text-slate-600 font-medium">عدد المستفيدين</div>
              </div>
            </div>

            <p className="font-bold text-slate-800 mb-1.5">أبرز الأعمال المنجزة:</p>
            <table className="w-full border-collapse border border-slate-300">
              <tbody>
                {[report.achievement1, report.achievement2, report.achievement3].map((item, idx) => (
                  <tr key={idx}>
                    <th className="w-10 bg-slate-50 border border-slate-300 p-2 text-center font-mono">
                      {idx + 1}
                    </th>
                    <td className="border border-slate-300 p-2">{item || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section>
            <div className="bg-[#003B1D] text-white px-4 py-2 rounded-t font-bold">
              ثالثاً: تقييم الأداء والتحديات
            </div>
            <table className="w-full border-collapse border border-slate-300">
              <tbody>
                <tr>
                  <th className="w-44 bg-slate-50 border border-slate-300 p-2 text-right">
                    التقييم العام لأداء المتطوعين
                  </th>
                  <td className="border border-slate-300 p-2 font-bold text-[#006C35]">
                    {report.overallRating}
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right">
                    متطوعون متميزون
                  </th>
                  <td className="border border-slate-300 p-2">
                    {report.distinguishedVolunteers || '—'}
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right">
                    التحديات والملاحظات
                  </th>
                  <td className="border border-slate-300 p-2">{report.challenges || '—'}</td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right">
                    مقترحات للفرص القادمة
                  </th>
                  <td className="border border-slate-300 p-2">{report.suggestions || '—'}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section>
            <div className="bg-[#003B1D] text-white px-4 py-2 rounded font-bold mb-3">
              رابعاً: الصور الميدانية
            </div>
            {report.fieldPhotos.length === 0 ? (
              <p className="text-slate-500 text-center py-4 border border-dashed border-slate-300 rounded">
                لم تُرفق صور ميدانية في هذا التقرير.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {report.fieldPhotos.map((photo) => (
                  <figure key={photo.id} className="border border-slate-200 rounded-lg overflow-hidden">
                    <img
                      src={photo.dataUrl}
                      alt={photo.caption || 'صورة ميدانية للفرصة التطوعية'}
                      className="w-full h-44 object-cover"
                    />
                    {photo.caption ? (
                      <figcaption className="p-2 text-center text-slate-700 bg-slate-50">
                        {photo.caption}
                      </figcaption>
                    ) : null}
                  </figure>
                ))}
              </div>
            )}
          </section>

          <section>
            <div className="bg-[#003B1D] text-white px-4 py-2 rounded-t font-bold">
              اعتماد الوكالة المستفيدة
            </div>
            <table className="w-full border-collapse border border-slate-300">
              <tbody>
                <tr>
                  <th className="w-32 bg-slate-50 border border-slate-300 p-2 text-right">
                    اسم المسؤول
                  </th>
                  <td className="border border-slate-300 p-2">{report.endorserName}</td>
                  <th className="w-24 bg-slate-50 border border-slate-300 p-2 text-right">الصفة</th>
                  <td className="border border-slate-300 p-2">{report.endorserTitle}</td>
                </tr>
                <tr>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right">التوقيع</th>
                  <td className="border border-slate-300 p-2">{report.endorserSignature}</td>
                  <th className="bg-slate-50 border border-slate-300 p-2 text-right">التاريخ</th>
                  <td className="border border-slate-300 p-2 font-mono">{report.endorserDate}</td>
                </tr>
              </tbody>
            </table>
          </section>
        </div>
      </div>
    </div>
  );
}
