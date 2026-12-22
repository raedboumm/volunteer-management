import ExcelJS from 'exceljs';
import {
  TAWAKKALNA_EXPORT_HEADERS,
  generateVolunteeringPlatformSampleRows,
  neutralizeFormulaInjection,
  type TawakkalnaExportRow,
} from '../lib/screening.ts';
import type { MosqueType } from '../lib/types.ts';

export function buildTawakkalnaWorkbook(rows: readonly TawakkalnaExportRow[]): ExcelJS.Workbook {
  const headers = TAWAKKALNA_EXPORT_HEADERS;
  const widths = [16, 16, 22, 18, 28];
  const textHeaders = new Set([
    'DocumentNo',
    'ReferenceNo',
    'ExpirationDate',
    'CA.VolunteerNumber',
  ]);

  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('قائمة توكلنا المعتمدة', {
    views: [{ rightToLeft: false }],
  });

  worksheet.columns = headers.map((header, idx) => ({
    header,
    key: header,
    width: widths[idx] ?? 18,
  }));

  for (const row of rows) {
    const addedRow = worksheet.addRow(
      headers.map((header) => neutralizeFormulaInjection(row[header]))
    );
    headers.forEach((header, idx) => {
      if (textHeaders.has(header)) {
        const cell = addedRow.getCell(idx + 1);
        cell.value = String(cell.value ?? '');
        cell.numFmt = '@';
      }
    });
  }

  return workbook;
}

export function buildSampleTemplateWorkbook(mosque: MosqueType): ExcelJS.Workbook {
  const sampleRows = generateVolunteeringPlatformSampleRows(mosque);
  const headers = Object.keys(sampleRows[0] ?? {});
  const widths = [28, 16, 15, 24, 10, 16, 16, 22, 28, 14, 24];
  const textHeaders = new Set(['رقم الهوية', 'رقم الجوال']);

  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('متقدمو المنصة', {
    views: [{ rightToLeft: true }],
  });

  worksheet.columns = headers.map((header, idx) => ({
    header,
    key: header,
    width: widths[idx] ?? 18,
  }));

  for (const row of sampleRows) {
    const addedRow = worksheet.addRow(
      headers.map((header) => {
        const val = row[header];
        return typeof val === 'number' ? val : neutralizeFormulaInjection(val);
      })
    );
    headers.forEach((header, idx) => {
      if (textHeaders.has(header)) {
        const cell = addedRow.getCell(idx + 1);
        cell.value = String(cell.value ?? '');
        cell.numFmt = '@';
      }
    });
  }

  return workbook;
}
