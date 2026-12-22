import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NATIONALITY_CHART_COLORS,
  OTHER_NATIONALITIES_COLOR,
  prepareNationalityChartData,
  prepareTrendChartData,
  summarizeTrends,
} from './dashboardCharts';
import type { DailyActivityItem, NationalityBreakdownItem } from './types';

test('prepareNationalityChartData preserves all entries when within maxItems', () => {
  const input: NationalityBreakdownItem[] = [
    { nationality: 'سعودي', count: 5, percentage: 50 },
    { nationality: 'ألماني', count: 3, percentage: 30 },
    { nationality: 'كندي', count: 2, percentage: 20 },
  ];

  const result = prepareNationalityChartData(input, 7);
  assert.equal(result.length, 3);
  assert.equal(result[0].nationality, 'سعودي');
  assert.equal(result[0].color, NATIONALITY_CHART_COLORS[0]);
  assert.equal(result[0].isOther, false);
  assert.equal(result[2].nationality, 'كندي');
});

test('prepareNationalityChartData aggregates tail nationalities into جنسيات أخرى', () => {
  const input: NationalityBreakdownItem[] = [
    { nationality: 'سعودي', count: 4, percentage: 40 },
    { nationality: 'ألماني', count: 1, percentage: 10 },
    { nationality: 'كندي', count: 1, percentage: 10 },
    { nationality: 'بريطاني', count: 1, percentage: 10 },
    { nationality: 'فرنسي', count: 1, percentage: 10 },
    { nationality: 'إماراتي', count: 1, percentage: 10 },
    { nationality: 'ياباني', count: 1, percentage: 10 },
  ];

  const result = prepareNationalityChartData(input, 5);
  assert.equal(result.length, 5);
  assert.equal(result[3].nationality, 'بريطاني');
  assert.equal(result[4].nationality, 'جنسيات أخرى');
  assert.equal(result[4].count, 3);
  assert.equal(result[4].percentage, 30);
  assert.equal(result[4].color, OTHER_NATIONALITIES_COLOR);
  assert.equal(result[4].isOther, true);
});

test('prepareNationalityChartData returns empty array for empty input', () => {
  assert.deepEqual(prepareNationalityChartData([]), []);
});

test('prepareTrendChartData fills calendar gaps and computes cumulative creations', () => {
  const activity: DailyActivityItem[] = [
    { date: '2026-11-01', created: 2, updated: 0 },
    { date: '2026-11-03', created: 1, updated: 2 },
    { date: '2026-11-05', created: 3, updated: 1 },
  ];

  const allPoints = prepareTrendChartData(activity, 'all');
  assert.equal(allPoints.length, 5);
  assert.deepEqual(
    allPoints.map((p) => p.date),
    ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05']
  );
  assert.equal(allPoints[1].created, 0);
  assert.equal(allPoints[1].updated, 0);
  assert.equal(allPoints[1].cumulativeCreated, 2);
  assert.equal(allPoints[2].totalActions, 3);
  assert.equal(allPoints[4].cumulativeCreated, 6);
});

test('prepareTrendChartData slices 7d window while keeping prior cumulative total accurate', () => {
  const activity: DailyActivityItem[] = [
    { date: '2026-11-01', created: 4, updated: 0 },
    { date: '2026-11-08', created: 1, updated: 1 },
    { date: '2026-11-12', created: 2, updated: 0 },
  ];

  const sevenDays = prepareTrendChartData(activity, '7d');
  assert.equal(sevenDays.length, 7);
  assert.equal(sevenDays[0].date, '2026-11-06');
  assert.equal(sevenDays[0].cumulativeCreated, 4);
  assert.equal(sevenDays[sevenDays.length - 1].date, '2026-11-12');
  assert.equal(sevenDays[sevenDays.length - 1].cumulativeCreated, 7);
});

test('summarizeTrends computes totals, average, and peak creation day', () => {
  const points = prepareTrendChartData(
    [
      { date: '2026-11-10', created: 1, updated: 2 },
      { date: '2026-11-11', created: 4, updated: 0 },
      { date: '2026-11-12', created: 1, updated: 1 },
    ],
    'all'
  );

  const summary = summarizeTrends(points);
  assert.equal(summary.totalCreated, 6);
  assert.equal(summary.totalUpdated, 3);
  assert.equal(summary.averageCreatedPerDay, 2);
  assert.equal(summary.peakDay?.date, '2026-11-11');
  assert.equal(summary.peakDay?.created, 4);

  assert.deepEqual(summarizeTrends([]), {
    totalCreated: 0,
    totalUpdated: 0,
    averageCreatedPerDay: 0,
    peakDay: null,
  });
});
