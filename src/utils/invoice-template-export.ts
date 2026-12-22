// 범용 청구서 템플릿의 엑셀 내보내기 — section_type별로 시트 하나씩 만든다. 웹 뷰
// (InvoiceTemplateRenderer)와 똑같이 render-section.ts의 renderRowTableSection/
// renderMatrixTableSection을 그대로 써서, 화면과 엑셀이 다른 값을 보여줄 위험을 없앤다.
import * as XLSX from 'xlsx-js-style';
import { cell, border, HEADER, RESULT_HEADER, TOTAL_ROW_BG, BASE_SZ, autoColWidths, applyPrintFit } from '@/utils/crew-payroll-export';
import { renderRowTableSection, renderMatrixTableSection, sortFieldsByDisplayOrder, computeRowTableTotals } from '@/services/invoice-fields/render-section';
import type { ManagementFeeInvoiceData, ManagementFeeInvoiceCrewSalaryRow } from '@/services/management-fee-invoice.service';
import type { ManagementFeeLedgerActualCostEntry } from '@/services/management-fee-calc.service';
import type { InvoiceDocumentTemplateWithSections, ActualCostEntryContext, FleetGroupContext, InvoiceDocumentField } from '@/services/invoice-fields/types';

export interface BankAccountInfo {
  bank_name: string;
  account_number: string;
  account_holder: string;
}

export interface CompanyLetterhead {
  name: string;
  address?: string;
  phone?: string;
  fax?: string;
  email?: string;
}

export interface TemplatedInvoiceExportInput {
  data: ManagementFeeInvoiceData;
  template: InvoiceDocumentTemplateWithSections;
  docNumber: string;
  exchangeRate: number;
  usdBankAccount?: BankAccountInfo | null;
  krwBankAccount?: BankAccountInfo | null;
  companyInfo: CompanyLetterhead;
  actualCostEntriesByShip: Record<string, ManagementFeeLedgerActualCostEntry[]>;
}

const fmt = (n: number) => n.toLocaleString('en-US');

function numFmtForFormat(format: string | null): string {
  return format === 'integer' ? '#,##0' : '#,##0.00';
}
function numFmtFor(field: { number_format: string | null }): string {
  return numFmtForFormat(field.number_format);
}

function buildCoverSheet(input: TemplatedInvoiceExportInput, fields: InvoiceDocumentField[]): XLSX.WorkSheet {
  const { data, docNumber, exchangeRate, usdBankAccount, krwBankAccount, companyInfo } = input;
  const COLS = 7;
  const aoa: ReturnType<typeof cell>[][] = [];
  const blank = () => Array.from({ length: COLS }, () => cell('', {}));
  const titleCell = { font: { bold: true, sz: 14 }, alignment: { horizontal: 'center' as const } };
  const subCell = { font: { sz: 9, color: { rgb: '666666' } }, alignment: { horizontal: 'center' as const } };
  const labelCell = { font: { sz: BASE_SZ, color: { rgb: '777777' } } };
  const valueCell = { font: { sz: BASE_SZ, bold: true } };

  aoa.push([cell(companyInfo.name, titleCell), ...Array.from({ length: COLS - 1 }, () => cell('', {}))]);
  aoa.push([cell(companyInfo.address || '', subCell), ...Array.from({ length: COLS - 1 }, () => cell('', {}))]);
  aoa.push([cell(
    [companyInfo.phone && `Tel: ${companyInfo.phone}`, companyInfo.fax && `Fax: ${companyInfo.fax}`, companyInfo.email && `E-mail: ${companyInfo.email}`].filter(Boolean).join('   '),
    subCell,
  ), ...Array.from({ length: COLS - 1 }, () => cell('', {}))]);
  aoa.push(blank());

  aoa.push([cell('문서번호 :', labelCell), cell(docNumber || '-', valueCell), ...Array.from({ length: COLS - 2 }, () => cell('', {}))]);
  aoa.push([cell('수      신 :', labelCell), cell(data.owner_name, valueCell), ...Array.from({ length: COLS - 2 }, () => cell('', {}))]);
  aoa.push([cell('발      신 :', labelCell), cell(companyInfo.name, valueCell), ...Array.from({ length: COLS - 2 }, () => cell('', {}))]);
  aoa.push([cell('제      목 :', labelCell), cell(`${data.year_month} 선원 관리비 및 기타 발생 경비 청구`, valueCell), ...Array.from({ length: COLS - 2 }, () => cell('', {}))]);
  aoa.push(blank());
  aoa.push([cell('1. 귀사의 일익 번창하심을 기원합니다.', { font: { sz: BASE_SZ } }), ...Array.from({ length: COLS - 1 }, () => cell('', {}))]);
  aoa.push(blank());
  aoa.push([cell(`2. ${data.year_month} 관리비 청구서를 제출하오니 아래의 계좌로 송금해 주시면 감사하겠습니다.`, { font: { sz: BASE_SZ } }), ...Array.from({ length: COLS - 1 }, () => cell('', {}))]);
  aoa.push(blank());

  const numericFields = fields.filter(f => f.value_type === 'number');
  const tableHeaderRow = aoa.length;
  aoa.push(['MONTH', 'VESSEL', '', '', '', ...numericFields.map(f => f.column_label)].map(label => cell(label, {
    font: { bold: true, sz: BASE_SZ, color: { rgb: HEADER.fg } },
    fill: { fgColor: { rgb: HEADER.bg } },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: border({ thickTop: true, thickBottom: true }),
  })));

  const rows = renderRowTableSection(fields, data.ships, 'ship_summary', data.year_month);
  data.ships.forEach((s, idx) => {
    aoa.push([
      cell(idx === 0 ? data.year_month : '', { alignment: { horizontal: 'center' }, font: { sz: BASE_SZ }, border: border() }),
      cell(s.ship_name, { font: { sz: BASE_SZ, bold: true }, border: border() }),
      cell('', { border: border() }),
      cell('', { border: border() }),
      cell('', { border: border() }),
      ...numericFields.map(f => {
        const v = rows[idx].find(c => c.fieldKey === f.field_key)?.value ?? 0;
        return cell(typeof v === 'number' ? v : 0, { numFmt: numFmtFor(f), alignment: { horizontal: 'right' }, font: { sz: BASE_SZ }, border: border({ thickBottom: idx === data.ships.length - 1 }) });
      }),
    ]);
  });

  const totals = computeRowTableTotals(rows);
  aoa.push([
    cell('', { fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) }),
    cell(`TOTAL AMOUNT (${data.ships.length} vessels)`, { font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) }),
    cell('', { fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) }),
    cell('', { fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) }),
    cell('', { fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) }),
    ...numericFields.map(f => cell(totals[f.field_key] || 0, { numFmt: numFmtFor(f), alignment: { horizontal: 'right' }, font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) })),
  ]);
  aoa.push(blank());
  aoa.push([cell(`적용 환율: 1 USD = ${fmt(exchangeRate)} KRW`, { font: { sz: 8, color: { rgb: '999999' } } }), ...Array.from({ length: COLS - 1 }, () => cell('', {}))]);
  aoa.push(blank());

  aoa.push([
    cell('< 외화계좌 >', { font: { bold: true, sz: BASE_SZ } }), cell('', {}), cell('', {}), cell('', {}), cell('', {}),
    cell('< 원화계좌 >', { font: { bold: true, sz: BASE_SZ } }), cell('', {}),
  ]);
  const accountLine = (acc: BankAccountInfo | null | undefined) => acc
    ? [`예금주: ${acc.account_holder}`, `은행명: ${acc.bank_name}`, `계좌번호: ${acc.account_number}`]
    : ['등록된 계좌 없음'];
  const usdLines = accountLine(usdBankAccount);
  const krwLines = accountLine(krwBankAccount);
  const maxLines = Math.max(usdLines.length, krwLines.length);
  for (let i = 0; i < maxLines; i++) {
    aoa.push([
      cell(usdLines[i] || '', { font: { sz: BASE_SZ } }), cell('', {}), cell('', {}), cell('', {}), cell('', {}),
      cell(krwLines[i] || '', { font: { sz: BASE_SZ } }), cell('', {}),
    ]);
  }
  aoa.push(blank());
  aoa.push(blank());
  aoa.push([cell('', {}), cell('', {}), cell('', {}), cell('', {}), cell('', {}), cell('Very truly yours,', { font: { sz: BASE_SZ } }), cell('', {})]);
  aoa.push([cell('', {}), cell('', {}), cell('', {}), cell('', {}), cell('', {}), cell(companyInfo.name, { font: { sz: BASE_SZ, bold: true } }), cell('', {})]);

  const worksheet = XLSX.utils.aoa_to_sheet(aoa);
  worksheet['!cols'] = [{ wch: 10 }, { wch: 22 }, { wch: 6 }, { wch: 6 }, { wch: 6 }, ...numericFields.map(() => ({ wch: 18 }))];
  worksheet['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: COLS - 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: COLS - 1 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: COLS - 1 } },
    { s: { r: tableHeaderRow, c: 1 }, e: { r: tableHeaderRow, c: 4 } },
    ...data.ships.map((_, idx) => ({ s: { r: tableHeaderRow + 1 + idx, c: 1 }, e: { r: tableHeaderRow + 1 + idx, c: 4 } })),
  ];
  return worksheet;
}

function buildRowTableSheet<T>(title: string, fields: InvoiceDocumentField[], contexts: T[], rowContext: Parameters<typeof renderRowTableSection>[2], showTotalsRow: boolean, frozenCount: number, periodLabel: string): XLSX.WorkSheet {
  const rows = renderRowTableSection(fields, contexts, rowContext, periodLabel);
  const colCount = fields.length;
  const aoa: ReturnType<typeof cell>[][] = [];

  aoa.push([cell(title, { font: { bold: true, sz: 12 }, alignment: { horizontal: 'center' } }), ...Array.from({ length: colCount - 1 }, () => cell('', {}))]);
  aoa.push(fields.map(f => cell(f.column_label, {
    font: { bold: true, sz: BASE_SZ, color: { rgb: HEADER.fg } },
    fill: { fgColor: { rgb: HEADER.bg } },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: border({ thickTop: true, thickBottom: true }),
  })));

  for (const row of rows) {
    aoa.push(fields.map(f => {
      const resolvedCell = row.find(c => c.fieldKey === f.field_key);
      const v = resolvedCell?.value ?? '';
      const isNumber = typeof v === 'number';
      return cell(v, {
        font: { sz: BASE_SZ, bold: resolvedCell?.isBold },
        alignment: { horizontal: isNumber ? 'right' as const : (f.value_type === 'date' ? 'center' as const : 'left' as const) },
        numFmt: isNumber ? numFmtFor(f) : undefined,
        fill: resolvedCell?.isTotalHighlight ? { fgColor: { rgb: TOTAL_ROW_BG } } : undefined,
        border: border(),
      });
    }));
  }

  if (showTotalsRow) {
    const totals = computeRowTableTotals(rows);
    aoa.push(fields.map((f, i) => {
      if (i === 0) return cell('전체 합계', { font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) });
      if (f.value_type === 'number' && totals[f.field_key] != null) {
        return cell(totals[f.field_key], { numFmt: numFmtFor(f), alignment: { horizontal: 'right' }, font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) });
      }
      return cell('', { fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) });
    }));
  }

  const worksheet = XLSX.utils.aoa_to_sheet(aoa);
  worksheet['!cols'] = autoColWidths(aoa, colCount, { min: 6, max: 20, startRow: 1 });
  worksheet['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: colCount - 1 } }];
  if (frozenCount > 0) worksheet['!freeze'] = { xSplit: frozenCount, ySplit: 2 };
  return worksheet;
}

function buildMatrixTableSheet(title: string, fields: InvoiceDocumentField[], ships: ManagementFeeInvoiceData['ships'], periodLabel: string): XLSX.WorkSheet {
  const matrixRows = renderMatrixTableSection(fields, ships, 'ship_totals', periodLabel);
  const colCount = 2 + ships.length + 1;
  const aoa: ReturnType<typeof cell>[][] = [];

  aoa.push([cell(title, { font: { bold: true, sz: 12 }, alignment: { horizontal: 'center' } }), ...Array.from({ length: colCount - 1 }, () => cell('', {}))]);
  aoa.push([
    cell('', {}), cell('', {}),
    ...ships.map(s => cell(s.ship_name, {
      font: { bold: true, sz: BASE_SZ, color: { rgb: HEADER.fg } },
      fill: { fgColor: { rgb: HEADER.bg } },
      alignment: { horizontal: 'center', vertical: 'center' },
      border: border({ thickTop: true, thickBottom: true }),
    })),
    cell('TOTAL', {
      font: { bold: true, sz: BASE_SZ, color: { rgb: RESULT_HEADER.fg } },
      fill: { fgColor: { rgb: RESULT_HEADER.bg } },
      alignment: { horizontal: 'center', vertical: 'center' },
      border: border({ thickTop: true, thickBottom: true }),
    }),
  ]);

  let lastGroupLabel: string | null = '__none__';
  for (const row of matrixRows) {
    const showGroupLabel = row.groupLabel !== lastGroupLabel;
    lastGroupLabel = row.groupLabel;
    const rowStyle = row.isTotalHighlight ? { fgColor: { rgb: RESULT_HEADER.bg } } : undefined;
    aoa.push([
      cell(showGroupLabel ? (row.groupLabel ?? '') : '', { font: { bold: true, sz: BASE_SZ }, fill: rowStyle, border: border() }),
      cell(row.columnLabel, { font: { sz: BASE_SZ, bold: row.isBold }, fill: rowStyle, border: border() }),
      ...row.values.map(v => cell(typeof v === 'number' ? v : 0, { numFmt: numFmtForFormat(row.numberFormat), alignment: { horizontal: 'right' }, font: { sz: BASE_SZ }, fill: rowStyle, border: border() })),
      cell(row.total, { numFmt: numFmtForFormat(row.numberFormat), alignment: { horizontal: 'right' }, font: { sz: BASE_SZ, bold: true }, fill: { fgColor: { rgb: rowStyle ? RESULT_HEADER.bg : TOTAL_ROW_BG } }, border: border() }),
    ]);
  }

  const worksheet = XLSX.utils.aoa_to_sheet(aoa);
  worksheet['!cols'] = [{ wch: 12 }, { wch: 26 }, ...ships.map(() => ({ wch: 13 })), { wch: 14 }];
  worksheet['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: colCount - 1 } }];
  return worksheet;
}

export function buildTemplatedInvoiceWorkbook(input: TemplatedInvoiceExportInput): XLSX.WorkBook {
  const { data, template, actualCostEntriesByShip } = input;
  const workbook = XLSX.utils.book_new();
  const shipsWithCrew = data.ships.filter(s => s.crew_salary_rows.length > 0);
  const salaryContexts: ManagementFeeInvoiceCrewSalaryRow[] = shipsWithCrew.flatMap(s => s.crew_salary_rows);
  const actualCostContexts: ActualCostEntryContext[] = data.ships.flatMap(ship => (actualCostEntriesByShip[ship.ship_id] || []).map(e => ({ ...e, ship_name: ship.ship_name })));
  const fleetGroupContexts: FleetGroupContext[] = data.ships.map(s => ({ ship_name: s.ship_name, fleet_group: s.fleet_group }));

  const sections = [...template.sections].filter(s => s.is_active).sort((a, b) => a.display_order - b.display_order);
  for (const section of sections) {
    const fields = sortFieldsByDisplayOrder(section.fields.filter(f => !f.is_hidden));
    const config = section.config as { show_totals_row?: boolean };
    const frozenCount = fields.filter(f => f.is_frozen).length;

    let worksheet: XLSX.WorkSheet;
    if (section.section_type === 'cover_summary') {
      worksheet = buildCoverSheet(input, fields);
    } else if (section.section_type === 'matrix_table') {
      worksheet = buildMatrixTableSheet(section.title, sortFieldsByDisplayOrder(section.fields), data.ships, data.year_month);
    } else if (section.row_context === 'crew_salary_row') {
      worksheet = buildRowTableSheet(section.title, fields, salaryContexts, 'crew_salary_row', !!config.show_totals_row, frozenCount, data.year_month);
    } else if (section.row_context === 'actual_cost_entry') {
      worksheet = buildRowTableSheet(section.title, fields, actualCostContexts, 'actual_cost_entry', !!config.show_totals_row, frozenCount, data.year_month);
    } else if (section.row_context === 'fleet_group') {
      worksheet = buildRowTableSheet(section.title, fields, fleetGroupContexts, 'fleet_group', !!config.show_totals_row, frozenCount, data.year_month);
    } else {
      worksheet = buildRowTableSheet(section.title, fields, data.ships, 'ship_summary', !!config.show_totals_row, frozenCount, data.year_month);
    }
    XLSX.utils.book_append_sheet(workbook, worksheet, section.title.slice(0, 31));
  }
  return workbook;
}

export async function exportTemplatedInvoiceToExcel(input: TemplatedInvoiceExportInput): Promise<void> {
  const workbook = buildTemplatedInvoiceWorkbook(input);
  const rawBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const wideSheetIndices = input.template.sections
    .filter(s => s.is_active)
    .sort((a, b) => a.display_order - b.display_order)
    .map((s, i) => (s.section_type === 'cover_summary' || (s.section_type === 'row_table' && s.fields.some(f => f.is_frozen)) ? i : -1))
    .filter(i => i >= 0);
  const buffer = await applyPrintFit(rawBuffer, workbook.SheetNames.length, wideSheetIndices.length > 0 ? wideSheetIndices : [0]);
  const blob = new Blob([buffer as unknown as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${input.data.owner_name}_${input.data.year_month}_관리비청구서.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
