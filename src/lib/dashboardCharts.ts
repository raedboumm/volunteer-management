import { diffDaysIso } from './registry.ts';
import type { DailyActivityItem, NationalityBreakdownItem } from './types.ts';

export const NATIONALITY_CHART_COLORS = [
  '#006C35', // Saudi National Green (primary)
  '#0D9488', // Deep Teal
  '#0284C7', // Institutional Sky Blue
  '#B45309', // Warm Ochre
  '#334155', // Slate 700
  '#15803D', // Emerald 700
  '#0369A1', // Ocean Blue
] as const;

export const OTHER_NATIONALITIES_COLOR = '#94A3B8';

export interface NationalityChartDatum {
  nationality: string;
  count: number;
  percentage: number;
  color: string;
  isOther: boolean;
}

export type TrendRangeOption = '7d' | '14d' | 'all';

export interface TrendChartPoint {
  date: string;
  shortDate: string;
  displayDateAr: string;
  created: number;
  updated: number;
  totalActions: number;
  cumulativeCreated: number;
}

export interface TrendSummary {
  totalCreated: number;
  totalUpdated: number;
  averageCreatedPerDay: number;
  peakDay: { date: string; displayDateAr: string; created: number } | null;
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const year = utc.getUTCFullYear();
  const month = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const day = String(utc.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatShortArabicDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) {
    return isoDate;
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('ar-SA-u-nu-latn', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function prepareNationalityChartData(
  breakdown: readonly NationalityBreakdownItem[],
  maxItems: number = 7
): NationalityChartDatum[] {
  if (breakdown.length === 0) return [];

  const safeMax = Math.max(2, maxItems);
  if (breakdown.length <= safeMax) {
    return breakdown.map((item, idx) => ({
      nationality: item.nationality,
      count: item.count,
      percentage: item.percentage,
      color: NATIONALITY_CHART_COLORS[idx % NATIONALITY_CHART_COLORS.length],
      isOther: false,
    }));
  }

  const headCount = safeMax - 1;
  const head = breakdown.slice(0, headCount);
  const tail = breakdown.slice(headCount);

  const totalRecords = breakdown.reduce((sum, item) => sum + item.count, 0);
  const otherCount = tail.reduce((sum, item) => sum + item.count, 0);
  const otherPercentage =
    totalRecords > 0 ? Math.round((otherCount / totalRecords) * 1000) / 10 : 0;

  return [
    ...head.map((item, idx) => ({
      nationality: item.nationality,
      count: item.count,
      percentage: item.percentage,
      color: NATIONALITY_CHART_COLORS[idx % NATIONALITY_CHART_COLORS.length],
      isOther: false,
    })),
    {
      nationality: 'جنسيات أخرى',
      count: otherCount,
      percentage: otherPercentage,
      color: OTHER_NATIONALITIES_COLOR,
      isOther: true,
    },
  ];
}

export function prepareTrendChartData(
  dailyActivity: readonly DailyActivityItem[],
  range: TrendRangeOption = 'all'
): TrendChartPoint[] {
  if (dailyActivity.length === 0) return [];

  const sorted = [...dailyActivity].sort((a, b) => a.date.localeCompare(b.date));
  const byDate = new Map<string, { created: number; updated: number }>();
  for (const item of sorted) {
    const prev = byDate.get(item.date) ?? { created: 0, updated: 0 };
    byDate.set(item.date, {
      created: prev.created + item.created,
      updated: prev.updated + item.updated,
    });
  }

  const firstDate = sorted[0].date;
  const lastDate = sorted[sorted.length - 1].date;

  let windowStart = firstDate;
  if (range === '7d') {
    const candidate = addDaysIso(lastDate, -6);
    windowStart = candidate > firstDate ? candidate : firstDate;
  } else if (range === '14d') {
    const candidate = addDaysIso(lastDate, -13);
    windowStart = candidate > firstDate ? candidate : firstDate;
  }

  // Cap continuous span to 60 days so sparse historical records don't create excessive empty ticks
  const spanDays = diffDaysIso(windowStart, lastDate);
  if (spanDays > 59) {
    windowStart = addDaysIso(lastDate, -59);
  }

  // Seed cumulative total with any records strictly prior to windowStart
  let cumulativeCreated = 0;
  for (const [date, counts] of byDate.entries()) {
    if (date < windowStart) {
      cumulativeCreated += counts.created;
    }
  }

  const totalDays = Math.max(0, diffDaysIso(windowStart, lastDate));
  const points: TrendChartPoint[] = [];

  for (let offset = 0; offset <= totalDays; offset += 1) {
    const currentDate = addDaysIso(windowStart, offset);
    const entry = byDate.get(currentDate) ?? { created: 0, updated: 0 };
    cumulativeCreated += entry.created;
    points.push({
      date: currentDate,
      shortDate: currentDate.slice(5),
      displayDateAr: formatShortArabicDate(currentDate),
      created: entry.created,
      updated: entry.updated,
      totalActions: entry.created + entry.updated,
      cumulativeCreated,
    });
  }

  return points;
}

export function summarizeTrends(points: readonly TrendChartPoint[]): TrendSummary {
  if (points.length === 0) {
    return {
      totalCreated: 0,
      totalUpdated: 0,
      averageCreatedPerDay: 0,
      peakDay: null,
    };
  }

  let totalCreated = 0;
  let totalUpdated = 0;
  let peak: TrendChartPoint | null = null;

  for (const point of points) {
    totalCreated += point.created;
    totalUpdated += point.updated;
    if (!peak || point.created > peak.created) {
      peak = point;
    }
  }

  return {
    totalCreated,
    totalUpdated,
    averageCreatedPerDay: Math.round((totalCreated / points.length) * 10) / 10,
    peakDay:
      peak && peak.created > 0
        ? {
            date: peak.date,
            displayDateAr: peak.displayDateAr,
            created: peak.created,
          }
        : null,
  };
}
