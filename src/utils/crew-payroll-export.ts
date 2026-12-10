import * as XLSX from 'xlsx-js-style';
import JSZip from 'jszip';
import type { CrewPayrollLedgerData, CrewPayslipWithDetails, CrewPayslipItem } from '@/types/crew-payroll';
import type { TemplateMatrix } from '@/lib/salary-template-matrix';
import { exchangeRateService, crewPayrollExchangeRateService } from '@/services/exchange-rate.service';
import { sickPayService } from '@/services/sick-pay.service';

// 직원 급여대장(employee-payroll-ledger-export.ts)과 같은 톤 — 옅은 회색 배경 + 공제 항목만
// 빨간 글자로 구분.
export const HEADER = { bg: 'F5F5F5', fg: '333333' };
export const DEDUCTION_HEADER = { bg: 'F5F5F5', fg: 'A33333' };
export const ALLOWANCE_HEADER = { bg: 'EAF1FB', fg: '1D4ED8' }; // 급여표(template)와 구분되는 계약별 수당(contract) 열
export const RESULT_HEADER = { bg: 'EFEFEF', fg: '222222' };
export const TOTAL_ROW_BG = 'F7F7F7';
const THIN = 'CCCCCC';
const THICK = '888888';
export const BASE_SZ = 9;

export const border = (opts: { thickTop?: boolean; thickBottom?: boolean } = {}) => ({
  top: { style: opts.thickTop ? 'medium' : 'thin', color: { rgb: opts.thickTop ? THICK : THIN } },
  bottom: { style: opts.thickBottom ? 'medium' : 'thin', color: { rgb: opts.thickBottom ? THICK : THIN } },
  left: { style: 'thin', color: { rgb: THIN } },
  right: { style: 'thin', color: { rgb: THIN } },
});

export function cell(v: string | number, style: Record<string, unknown>) {
  return { v, t: typeof v === 'number' ? 'n' : 's', s: style };
}

export const fmtMD = (d: string) => d?.slice(5).replace('-', '/') || '';

// 각 열의 실제 내용(헤더+값) 길이에 맞춰 너비를 계산 — 고정폭이면 이름/항목명이 길 때
// 잘려 보이는 문제가 있어, 시트를 만들 때마다 데이터에서 직접 폭을 뽑아 쓴다.
export function autoColWidths(aoa: ReturnType<typeof cell>[][], count: number, opts: { min?: number; max?: number; startRow?: number } = {}): { wch: number }[] {
  const min = opts.min ?? 8;
  const max = opts.max ?? 26;
  const startRow = opts.startRow ?? 0;
  const widths = Array.from({ length: count }, () => min);
  for (let r = startRow; r < aoa.length; r++) {
    const row = aoa[r];
    for (let i = 0; i < count && i < row.length; i++) {
      const raw = row[i]?.v;
      const text = typeof raw === 'number' ? raw.toLocaleString('en-US') : String(raw ?? '');
      widths[i] = Math.min(max, Math.max(widths[i], text.length + 2));
    }
  }
  return widths.map(w => ({ wch: w }));
}

// xlsx-js-style(SheetJS 커뮤니티 빌드)은 인쇄 배율(fitToWidth/fitToHeight, 용지 방향) 쓰기를
// 지원하지 않아 워크북 생성 API만으로는 "한 페이지에 맞춤"을 걸 수 없다 — 만들어진 xlsx는
// zip이므로, 시트별 XML에 표준 OOXML 순서(mergeCells → pageMargins → pageSetup → ignoredErrors)를
// 지켜 pageSetup을 직접 끼워 넣는다. 급여대장(1번 시트)은 가로로 넓어 폭만 한 페이지에 맞추고
// (세로는 인원 수만큼 여러 페이지 허용), 개인 급여명세서(2번 시트부터)는 서명란까지 포함해
// 통째로 한 페이지에 들어가야 하므로 세로도 한 페이지로 맞춘다.
export async function applyPrintFit(buffer: ArrayBuffer, sheetCount: number, wideSheetIndices: number[] = [1]): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(buffer);
  const wideSheets = new Set(wideSheetIndices);
  for (let i = 1; i <= sheetCount; i++) {
    const path = `xl/worksheets/sheet${i}.xml`;
    const file = zip.file(path);
    if (!file) continue;
    let xml = await file.async('string');
    const isWide = wideSheets.has(i);
    const orientation = isWide ? 'landscape' : 'portrait';
    const fitToHeight = isWide ? 0 : 1;
    if (!xml.includes('<sheetPr')) {
      xml = xml.replace(/(<worksheet[^>]*>)/, `$1<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>`);
    }
    const pageSetupTag = `<pageSetup paperSize="9" orientation="${orientation}" fitToWidth="1" fitToHeight="${fitToHeight}"/>`;
    if (xml.includes('<pageMargins')) {
      xml = xml.replace(/(<pageMargins[^/]*\/>)/, `$1${pageSetupTag}`);
    } else {
      const defaultMargins = `<pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/>`;
      xml = xml.includes('<ignoredErrors')
        ? xml.replace('<ignoredErrors', `${defaultMargins}${pageSetupTag}<ignoredErrors`)
        : xml.replace('</worksheet>', `${defaultMargins}${pageSetupTag}</worksheet>`);
    }
    zip.file(path, xml);
  }
  return zip.generateAsync({ type: 'uint8array' });
}

// 적용된 급여 템플릿의 직급/등급별 전체 항목(SalaryTemplateMatrixTable과 같은 데이터)을
// 급여대장 아래에 참고표로 붙인다 — 급여명/청구서 엑셀 양쪽에서 재사용.
export function appendTemplateMatrixRows(aoa: ReturnType<typeof cell>[][], templateName: string | undefined, matrix: TemplateMatrix | undefined) {
  if (!templateName) return;
  aoa.push([cell('', {})]);
  aoa.push([cell(`Salary Template Applied: ${templateName}`, { font: { bold: true, sz: BASE_SZ, color: { rgb: '555555' } } })]);
  if (!matrix || matrix.rows.length === 0) return;

  aoa.push([
    cell('Rank', { font: { bold: true, sz: BASE_SZ, color: { rgb: HEADER.fg } }, fill: { fgColor: { rgb: HEADER.bg } }, border: border({ thickTop: true, thickBottom: true }) }),
    ...matrix.columns.map(c => cell(c.name, {
      font: { bold: true, sz: BASE_SZ, color: { rgb: c.is_deduction ? DEDUCTION_HEADER.fg : HEADER.fg } },
      fill: { fgColor: { rgb: c.is_deduction ? DEDUCTION_HEADER.bg : HEADER.bg } },
      alignment: { horizontal: 'right' },
      border: border({ thickTop: true, thickBottom: true }),
    })),
    cell('Total (TW)', { font: { bold: true, sz: BASE_SZ, color: { rgb: RESULT_HEADER.fg } }, fill: { fgColor: { rgb: RESULT_HEADER.bg } }, alignment: { horizontal: 'right' }, border: border({ thickTop: true, thickBottom: true }) }),
    cell('Net (AW)', { font: { bold: true, sz: BASE_SZ, color: { rgb: RESULT_HEADER.fg } }, fill: { fgColor: { rgb: RESULT_HEADER.bg } }, alignment: { horizontal: 'right' }, border: border({ thickTop: true, thickBottom: true }) }),
  ]);
  matrix.rows.forEach(r => {
    aoa.push([
      cell(r.grade ? `${r.rank_code} (${r.grade})` : r.rank_code, { font: { sz: BASE_SZ, bold: true }, border: border() }),
      ...r.amounts.map(a => cell(a ?? '-', { numFmt: '#,##0', alignment: { horizontal: 'right' }, font: { sz: BASE_SZ }, border: border() })),
      cell(r.total_earning, { numFmt: '#,##0', alignment: { horizontal: 'right' }, font: { sz: BASE_SZ, bold: true }, fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border() }),
      cell(r.net_earning, { numFmt: '#,##0', alignment: { horizontal: 'right' }, font: { sz: BASE_SZ, bold: true }, fill: { fgColor: { rgb: RESULT_HEADER.bg } }, border: border() }),
    ]);
  });
}

// 급여대장 — 선박에 승선한 선원 전원을 한 표에 모으되, 급여 구성항목(BW/OT/OA/LP 등)과
// 계약별 수당을 "기본급" 한 칸으로 뭉치지 않고 항목명별 열로 모두 펼쳐 보여준다.
function buildLedgerWorksheet(ledger: CrewPayrollLedgerData): XLSX.WorkSheet {
  const { period, ship_name, owner_name, fleet_name, template_name, template_columns, contract_allowance_columns, deduction_columns, rows } = ledger;
  // GROSS는 급여표(template) 합만 뜻한다 — 계약별 수당(contract)은 급여표에 없는 개념이라
  // 상병수당처럼 급여(Gross)와 분리해 Total Allowance로 따로 닫는다(사용자 요청 2026-12-08).
  const headerLabels = ['Rank', 'Grade', 'Name', 'Pay Period', 'Days', ...template_columns, 'GROSS', ...contract_allowance_columns, 'Total Allowance', ...deduction_columns, 'DEDUCT', 'Net Pay'];
  const colCount = headerLabels.length;
  const grossCol = 5 + template_columns.length; // 0-indexed position
  const totalAllowanceCol = grossCol + 1 + contract_allowance_columns.length;
  const rowAllowanceTotal = (r: CrewPayrollLedgerData['rows'][number]) => contract_allowance_columns.reduce((s, name) => s + (r.allowance_by_name[name] || 0), 0);

  const aoa: ReturnType<typeof cell>[][] = [];

  const titleParts = [owner_name, fleet_name, ship_name].filter(Boolean).join(' > ');
  aoa.push([
    cell(`${titleParts}  ${period.year_month} Payroll Ledger`, { font: { bold: true, sz: 12 }, alignment: { horizontal: 'center' } }),
    ...Array.from({ length: colCount - 1 }, () => cell('', {})),
  ]);
  aoa.push(Array.from({ length: colCount }, () => cell('', {})));

  aoa.push(headerLabels.map((label, i) => {
    const isAllowance = i > grossCol && i < totalAllowanceCol;
    const isDeduction = i > totalAllowanceCol && label !== 'DEDUCT' && label !== 'Net Pay';
    const isResult = label === 'DEDUCT' || label === 'Net Pay' || label === 'GROSS';
    const colors = isResult ? RESULT_HEADER : isAllowance || label === 'Total Allowance' ? ALLOWANCE_HEADER : isDeduction ? DEDUCTION_HEADER : HEADER;
    return cell(label, {
      font: { bold: true, sz: BASE_SZ, color: { rgb: colors.fg } },
      fill: { fgColor: { rgb: colors.bg } },
      alignment: { horizontal: 'center', vertical: 'center' },
      border: border({ thickTop: true, thickBottom: true }),
    });
  }));

  rows.forEach((r, idx) => {
    aoa.push([
      cell(r.rank_code || '-', { alignment: { horizontal: 'center' }, font: { sz: BASE_SZ }, border: border() }),
      cell(r.rank_grade || '-', { alignment: { horizontal: 'center' }, font: { sz: BASE_SZ }, border: border() }),
      cell(r.crew_name, { alignment: { horizontal: 'center' }, font: { sz: BASE_SZ, bold: true }, border: border() }),
      cell(`${fmtMD(r.period_start_date)}~${fmtMD(r.period_end_date)}`, { alignment: { horizontal: 'center' }, font: { sz: BASE_SZ }, border: border() }),
      cell(`${r.days_served}/${r.days_in_month}`, { alignment: { horizontal: 'center' }, font: { sz: BASE_SZ }, border: border() }),
      ...template_columns.map(name => cell(r.allowance_by_name[name] || 0, { numFmt: '#,##0', alignment: { horizontal: 'right' }, font: { sz: BASE_SZ }, border: border() })),
      cell(r.base_amount, { numFmt: '#,##0', alignment: { horizontal: 'right' }, font: { sz: BASE_SZ, bold: true }, fill: { fgColor: { rgb: RESULT_HEADER.bg } }, border: border() }),
      ...contract_allowance_columns.map(name => cell(r.allowance_by_name[name] || 0, { numFmt: '#,##0', alignment: { horizontal: 'right' }, font: { sz: BASE_SZ, color: { rgb: ALLOWANCE_HEADER.fg } }, border: border() })),
      cell(rowAllowanceTotal(r), { numFmt: '#,##0', alignment: { horizontal: 'right' }, font: { sz: BASE_SZ, bold: true, color: { rgb: ALLOWANCE_HEADER.fg } }, fill: { fgColor: { rgb: ALLOWANCE_HEADER.bg } }, border: border() }),
      ...deduction_columns.map(name => cell(r.deduction_by_name[name] || 0, { numFmt: '#,##0', alignment: { horizontal: 'right' }, font: { sz: BASE_SZ, color: { rgb: DEDUCTION_HEADER.fg } }, border: border() })),
      cell(r.total_deduction, { numFmt: '#,##0', alignment: { horizontal: 'right' }, font: { sz: BASE_SZ, bold: true, color: { rgb: DEDUCTION_HEADER.fg } }, fill: { fgColor: { rgb: RESULT_HEADER.bg } }, border: border() }),
      cell(r.net_amount, { numFmt: '#,##0', alignment: { horizontal: 'right' }, font: { sz: BASE_SZ, bold: true }, fill: { fgColor: { rgb: RESULT_HEADER.bg } }, border: border({ thickBottom: idx === rows.length - 1 }) }),
    ]);
  });

  const sum = (f: (r: CrewPayrollLedgerData['rows'][number]) => number) => rows.reduce((s, r) => s + f(r), 0);
  aoa.push([
    cell(`Total (${rows.length} crew)`, { font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) }),
    cell('', { fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) }),
    cell('', { fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) }),
    cell('', { fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) }),
    cell('', { fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) }),
    ...template_columns.map(name => cell(sum(r => r.allowance_by_name[name] || 0), { numFmt: '#,##0', alignment: { horizontal: 'right' }, font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) })),
    cell(sum(r => r.base_amount), { numFmt: '#,##0', alignment: { horizontal: 'right' }, font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) }),
    ...contract_allowance_columns.map(name => cell(sum(r => r.allowance_by_name[name] || 0), { numFmt: '#,##0', alignment: { horizontal: 'right' }, font: { bold: true, sz: BASE_SZ, color: { rgb: ALLOWANCE_HEADER.fg } }, fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) })),
    cell(sum(rowAllowanceTotal), { numFmt: '#,##0', alignment: { horizontal: 'right' }, font: { bold: true, sz: BASE_SZ, color: { rgb: ALLOWANCE_HEADER.fg } }, fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) }),
    ...deduction_columns.map(name => cell(sum(r => r.deduction_by_name[name] || 0), { numFmt: '#,##0', alignment: { horizontal: 'right' }, font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) })),
    cell(sum(r => r.total_deduction), { numFmt: '#,##0', alignment: { horizontal: 'right' }, font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) }),
    cell(sum(r => r.net_amount), { numFmt: '#,##0', alignment: { horizontal: 'right' }, font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: TOTAL_ROW_BG } }, border: border({ thickTop: true }) }),
  ]);

  // 열 너비는 급여대장 표 부분(제목/템플릿 참고표 제외)의 실제 내용 길이로 계산한다.
  const dataRowCount = aoa.length;
  appendTemplateMatrixRows(aoa, template_name, ledger.template_matrix);

  const worksheet = XLSX.utils.aoa_to_sheet(aoa);
  worksheet['!cols'] = autoColWidths(aoa.slice(0, dataRowCount), colCount, { min: 8, max: 22, startRow: 2 });
  worksheet['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: colCount - 1 } }];
  worksheet['!margins'] = { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 };
  return worksheet;
}

// 개인 급여명세서는 공식 문서 느낌(흑백, 굵은 테두리)으로 — 인쇄 화면(CrewPayslipDetailView)과
// 동일한 디자인을 쓴다(사용자 요청 2026-12-09, "정부 기관 문서 같은 느낌으로 딱딱하게").
const FORMAL_FILL = 'E8E8E8';
const formalBorder = (opts: { thickTop?: boolean; thickBottom?: boolean } = {}) => ({
  top: { style: opts.thickTop ? 'medium' : 'thin', color: { rgb: '000000' } },
  bottom: { style: opts.thickBottom ? 'medium' : 'thin', color: { rgb: '000000' } },
  left: { style: 'thin', color: { rgb: '000000' } },
  right: { style: 'thin', color: { rgb: '000000' } },
});

// 각 급여 항목이 어떻게 그 금액으로 계산됐는지(일할계산 근거) — 화면(CrewPayslipDetailView)과
// 동일하게 "기준액 × 승선일수/월일수" 형태로 보여준다(사용자 요청 2026-12-09).
function itemBasisSuffix(item: CrewPayslipItem, daysServed: number, daysInMonth: number): string {
  if (!item.standard_amount || item.standard_amount <= 0) return '';
  return ` [${item.standard_amount.toLocaleString('en-US')} x ${daysServed}/${daysInMonth}]`;
}

// 선원 개인 급여명세서 — 프린트용 CrewPayslipDetailView와 동일한 구성(항목 순서/후불성
// 적립 표/설명 각주/계산 안내문/서명란)을 그대로 시트로 옮긴다.
export interface PayoutRateInfo { currencyCode: string; rate: number; note: string | null }

function buildPayslipWorksheet(payslip: CrewPayslipWithDetails, shipName: string, payoutRate: PayoutRateInfo | null, sickPayAmount = 0): XLSX.WorkSheet {
  const baseItems = payslip.items.filter(i => i.source === 'template' && i.category === 'earning' && i.payment_type !== 'deferred_accrual' && i.payment_type !== 'deferred_payout');
  const allowanceItems = payslip.items.filter(i => i.source === 'contract' && i.category === 'earning');
  const deductionItems = payslip.items.filter(i => i.category === 'deduction');
  // 하선월의 (Lump Sum)도 여기 함께 보여준다 — Total Earnings/Net Pay 계산에서는 빠지고
  // (급여와는 별도로 정산되므로), 참고용으로 이번달 적립분과 함께 안내만 한다.
  const deferredItems = payslip.items.filter(i => i.payment_type === 'deferred_accrual' || i.payment_type === 'deferred_payout');
  const deferredAccrualItems = deferredItems.filter(i => i.payment_type === 'deferred_accrual');
  const deferredPayoutItems = deferredItems.filter(i => i.payment_type === 'deferred_payout');
  const ratio = payslip.days_in_month > 0 ? Math.round((payslip.days_served / payslip.days_in_month) * 1000) / 10 : 0;
  const COLS = 4;

  // Earning/Deduction에 의한 Net Pay, 수당, 후불성 급여 총액, 상병급여를 각각 별도 섹션으로
  // 계산해서 마지막에 전부 합산한 "송금 총액"을 보여준다(웹 뷰 CrewPayslipDetailView와 동일
  // 구조, 사용자 지시 2026-12-10). 계약 기반 후불성(disembark_settlement)은 이미
  // allowanceTotal에 포함되어 있으므로 중복 합산하지 않도록 템플릿 소스(LP/CCB 등)만 더한다.
  const basePayNet = payslip.base_amount - payslip.total_deduction;
  const allowanceTotal = payslip.total_allowance + payslip.total_owner_billed;
  const deferredPayoutTotal = payslip.items.filter(i => i.source === 'template' && i.payment_type === 'deferred_payout').reduce((s, i) => s + i.amount, 0);
  const totalRemittance = basePayNet + allowanceTotal + deferredPayoutTotal + sickPayAmount;

  // payslip.items 원본 순서(display_order)로 훑으면 급여/공제 항목이 뒤섞여 나올 수 있다 —
  // salary_components의 display_order가 급여/공제 탭마다 따로 1부터 시작해서 겹치기 때문.
  // 실제 표에 보이는 순서(어닝 → 공제 → 후불성)를 그대로 따라가도록 이미 분류해둔 배열을 순서대로 합친다.
  const legendEntries: [string, string][] = [];
  const seenLegend = new Set<string>();
  for (const item of [...baseItems, ...allowanceItems, ...deductionItems, ...deferredItems]) {
    if (!item.description) continue;
    const baseName = item.name.replace(/\s*\([^)]*\)\s*$/, '');
    if (seenLegend.has(baseName)) continue;
    seenLegend.add(baseName);
    legendEntries.push([baseName, item.description]);
  }

  const aoa: ReturnType<typeof cell>[][] = [];
  const titleStyle = { font: { bold: true, sz: 14 }, alignment: { horizontal: 'center' as const } };
  const labelStyle = { font: { sz: BASE_SZ, bold: true }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder() };
  const valueStyle = { font: { sz: BASE_SZ, bold: true }, border: formalBorder() };
  const blankRow = () => [cell('', {}), cell('', {}), cell('', {}), cell('', {})];

  aoa.push([cell('CREW PAYSLIP', titleStyle), cell('', {}), cell('', {}), cell('', {})]);
  aoa.push([cell('OFFICIAL STATEMENT OF WAGES  ·  ' + (payslip.period_year_month || payslip.period_start_date.slice(0, 7)), { alignment: { horizontal: 'center' }, font: { sz: BASE_SZ }, border: formalBorder({ thickBottom: true }) }), cell('', { border: formalBorder({ thickBottom: true }) }), cell('', { border: formalBorder({ thickBottom: true }) }), cell('', { border: formalBorder({ thickBottom: true }) })]);
  aoa.push(blankRow());

  aoa.push([cell('Rank', labelStyle), cell(`${payslip.rank_code || payslip.rank_name}${payslip.rank_grade ? `(${payslip.rank_grade})` : ''}`, valueStyle), cell('Name', labelStyle), cell(payslip.crew_name, valueStyle)]);
  aoa.push([cell('Vessel', labelStyle), cell(shipName || '-', valueStyle), cell('Nationality', labelStyle), cell(payslip.nationality || '-', valueStyle)]);
  aoa.push([cell('Pay Period', labelStyle), cell(`${payslip.period_start_date} ~ ${payslip.period_end_date}`, valueStyle), cell('Days Served', labelStyle), cell(`${payslip.days_served} / ${payslip.days_in_month} days (${ratio}%)`, valueStyle)]);
  aoa.push(blankRow());

  const sectionHeader = (label: string) => [
    cell(label, { font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true, thickBottom: true }) }),
    cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true, thickBottom: true }) }),
    cell('Type', { font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: FORMAL_FILL } }, alignment: { horizontal: 'center' }, border: formalBorder({ thickTop: true, thickBottom: true }) }),
    cell('Amount', { font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: FORMAL_FILL } }, alignment: { horizontal: 'right' }, border: formalBorder({ thickTop: true, thickBottom: true }) }),
  ];

  // Earning/Deduction/Net Pay는 하나로 묶인 계산 단위라 섹션 헤더 없이 연속으로 두고(웹 뷰와
  // 동일, 사용자 지시 2026-12-10 — "Earning Deduction해서 Net pay까지가 한 덩어리로 묶여야
  // 되는데 분리된 느낌임"), Allowance/Deferred Pay/Sick Pay는 각각 별개 섹션으로 분리한다.
  aoa.push(sectionHeader('EARNINGS'));
  if (baseItems.length === 0) {
    aoa.push([cell('No earning items.', { font: { sz: BASE_SZ }, border: formalBorder() }), cell('', { border: formalBorder() }), cell('', { border: formalBorder() }), cell('', { border: formalBorder() })]);
  }
  baseItems.forEach(item => {
    aoa.push([
      cell(item.name + itemBasisSuffix(item, payslip.days_served, payslip.days_in_month), { font: { sz: BASE_SZ }, border: formalBorder() }),
      cell('', { border: formalBorder() }),
      cell('Base Pay', { font: { sz: BASE_SZ }, alignment: { horizontal: 'center' }, border: formalBorder() }),
      cell(item.amount, { numFmt: '#,##0', font: { sz: BASE_SZ }, alignment: { horizontal: 'right' }, border: formalBorder() }),
    ]);
  });
  aoa.push([
    cell('EARNINGS TOTAL', { font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true }) }),
    cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true }) }),
    cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true }) }),
    cell(payslip.base_amount, { numFmt: '#,##0', font: { bold: true, sz: BASE_SZ }, alignment: { horizontal: 'right' }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true }) }),
  ]);
  aoa.push([cell('', {}), cell('', {}), cell('', {}), cell('', {})]);

  aoa.push(sectionHeader('DEDUCTIONS'));
  if (deductionItems.length === 0) {
    aoa.push([cell('No deduction items.', { font: { sz: BASE_SZ }, border: formalBorder() }), cell('', { border: formalBorder() }), cell('', { border: formalBorder() }), cell('', { border: formalBorder() })]);
  } else {
    deductionItems.forEach(item => {
      aoa.push([
        cell(item.name + itemBasisSuffix(item, payslip.days_served, payslip.days_in_month), { font: { sz: BASE_SZ }, border: formalBorder() }),
        cell('', { border: formalBorder() }),
        cell('Deduction', { font: { sz: BASE_SZ }, alignment: { horizontal: 'center' }, border: formalBorder() }),
        cell(item.amount, { numFmt: '#,##0', font: { sz: BASE_SZ }, alignment: { horizontal: 'right' }, border: formalBorder() }),
      ]);
    });
  }
  aoa.push([
    cell('DEDUCTIONS TOTAL', { font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true }) }),
    cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true }) }),
    cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true }) }),
    cell(payslip.total_deduction, { numFmt: '#,##0', font: { bold: true, sz: BASE_SZ }, alignment: { horizontal: 'right' }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true }) }),
  ]);
  aoa.push([cell('', {}), cell('', {}), cell('', {}), cell('', {})]);

  aoa.push([
    cell('NET PAY (Earnings − Deductions)', { font: { bold: true, sz: 12 }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true, thickBottom: true }) }),
    cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true, thickBottom: true }) }),
    cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true, thickBottom: true }) }),
    cell(`${basePayNet.toLocaleString('en-US')} ${payslip.currency}`, { font: { bold: true, sz: 12 }, alignment: { horizontal: 'right' }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true, thickBottom: true }) }),
  ]);

  // Allowance/상병급여는 "Net Pay 외에 추가로 지급되는 돈"이라는 공통점이 있어 하나의
  // OTHER PAY 블록으로 묶는다(사용자 지시, 2026-12-10 — "Other Pay로 해서 Allowance나 Sick
  // pay 같은걸 다 넣자"). 후불성 급여는 적립/누적 현황표가 따로 필요한 완전히 다른 성격이라
  // 별도 섹션으로 유지한다(사용자 지시 — "후불성 급여는 별도고!!!").
  if (allowanceItems.length > 0 || sickPayAmount > 0) {
    aoa.push(blankRow());
    aoa.push(sectionHeader('OTHER PAY'));
  }

  if (allowanceItems.length > 0) {
    aoa.push([cell('Allowance', { font: { bold: true, sz: BASE_SZ } }), cell('', {}), cell('', {}), cell('', {})]);
    allowanceItems.forEach(item => {
      aoa.push([
        cell(item.name + (item.payment_method === 'owner_billed' ? ' (Owner Billed)' : ''), { font: { sz: BASE_SZ }, border: formalBorder() }),
        cell('', { border: formalBorder() }),
        cell('Allowance', { font: { sz: BASE_SZ }, alignment: { horizontal: 'center' }, border: formalBorder() }),
        cell(item.amount, { numFmt: '#,##0', font: { sz: BASE_SZ }, alignment: { horizontal: 'right' }, border: formalBorder() }),
      ]);
    });
    aoa.push([
      cell('ALLOWANCE TOTAL', { font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true }) }),
      cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true }) }),
      cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true }) }),
      cell(allowanceTotal, { numFmt: '#,##0', font: { bold: true, sz: BASE_SZ }, alignment: { horizontal: 'right' }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true }) }),
    ]);
  }

  if (sickPayAmount > 0) {
    if (allowanceItems.length > 0) aoa.push(blankRow());
    aoa.push([cell('Sick Pay', { font: { bold: true, sz: BASE_SZ } }), cell('', {}), cell('', {}), cell('', {})]);
    aoa.push([
      cell('Sick pay for this month (see sick pay statement for details)', { font: { sz: BASE_SZ }, border: formalBorder() }),
      cell('', { border: formalBorder() }),
      cell('', { border: formalBorder() }),
      cell(sickPayAmount, { numFmt: '#,##0', font: { sz: BASE_SZ, bold: true }, alignment: { horizontal: 'right' }, border: formalBorder() }),
    ]);
  }

  if (deferredAccrualItems.length > 0) {
    aoa.push(blankRow());
    aoa.push(sectionHeader('DEFERRED PAY — Accrual Status'));
    aoa.push([
      cell('Item', { font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true, thickBottom: true }) }),
      cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true, thickBottom: true }) }),
      cell('Accrued This Month', { font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: FORMAL_FILL } }, alignment: { horizontal: 'right' }, border: formalBorder({ thickTop: true, thickBottom: true }) }),
      cell('Total Accrued to Date', { font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: FORMAL_FILL } }, alignment: { horizontal: 'right' }, border: formalBorder({ thickTop: true, thickBottom: true }) }),
    ]);
    deferredAccrualItems.forEach(item => {
      aoa.push([
        cell(item.name, { font: { sz: BASE_SZ }, border: formalBorder() }),
        cell('', { border: formalBorder() }),
        cell(item.amount, { numFmt: '#,##0', font: { sz: BASE_SZ }, alignment: { horizontal: 'right' }, border: formalBorder() }),
        cell(item.accrued_to_date ?? item.amount, { numFmt: '#,##0', font: { sz: BASE_SZ, bold: true }, alignment: { horizontal: 'right' }, border: formalBorder() }),
      ]);
    });
  }

  if (deferredPayoutItems.length > 0) {
    aoa.push(blankRow());
    if (deferredAccrualItems.length === 0) aoa.push(sectionHeader('DEFERRED PAY'));
    else aoa.push([cell('Deferred Pay — Lump Sum Paid Out This Month', { font: { bold: true, sz: BASE_SZ } }), cell('', {}), cell('', {}), cell('', {})]);
    aoa.push([
      cell('Item', { font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true, thickBottom: true }) }),
      cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true, thickBottom: true }) }),
      cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true, thickBottom: true }) }),
      cell('Amount', { font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: FORMAL_FILL } }, alignment: { horizontal: 'right' }, border: formalBorder({ thickTop: true, thickBottom: true }) }),
    ]);
    deferredPayoutItems.forEach(item => {
      aoa.push([
        cell(item.name, { font: { sz: BASE_SZ }, border: formalBorder() }),
        cell('', { border: formalBorder() }),
        cell('', { border: formalBorder() }),
        cell(item.amount, { numFmt: '#,##0', font: { sz: BASE_SZ, bold: true }, alignment: { horizontal: 'right' }, border: formalBorder() }),
      ]);
    });
    aoa.push([
      cell('DEFERRED PAY TOTAL', { font: { bold: true, sz: BASE_SZ }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true }) }),
      cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true }) }),
      cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true }) }),
      cell(deferredPayoutTotal, { numFmt: '#,##0', font: { bold: true, sz: BASE_SZ }, alignment: { horizontal: 'right' }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true }) }),
    ]);
  }

  aoa.push(blankRow());
  {
    const notes: string[] = [`Net Pay ${basePayNet.toLocaleString('en-US')}`];
    if (allowanceTotal > 0) notes.push(`Allowance ${allowanceTotal.toLocaleString('en-US')}`);
    if (deferredPayoutTotal > 0) notes.push(`Deferred Pay ${deferredPayoutTotal.toLocaleString('en-US')}`);
    if (sickPayAmount > 0) notes.push(`Sick Pay ${sickPayAmount.toLocaleString('en-US')}`);
    aoa.push([cell(notes.join(' + '), { font: { sz: 8 } }), cell('', {}), cell('', {}), cell('', {})]);
  }
  const showTotalPayout = payslip.currency === 'USD' && !!payoutRate;
  aoa.push([
    cell('TOTAL REMITTANCE', { font: { bold: true, sz: 12 }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true, thickBottom: !showTotalPayout }) }),
    cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true, thickBottom: !showTotalPayout }) }),
    cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true, thickBottom: !showTotalPayout }) }),
    cell(`${totalRemittance.toLocaleString('en-US')} ${payslip.currency}`, { font: { bold: true, sz: 12 }, alignment: { horizontal: 'right' }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickTop: true, thickBottom: !showTotalPayout }) }),
  ]);
  if (showTotalPayout && payoutRate) {
    aoa.push([
      cell(`Actual Payout (${payoutRate.currencyCode}) @ ${payoutRate.rate.toLocaleString('en-US')} ${payoutRate.currencyCode}/USD`, { font: { sz: BASE_SZ }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickBottom: !payoutRate.note }) }),
      cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickBottom: !payoutRate.note }) }),
      cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickBottom: !payoutRate.note }) }),
      cell(`${Math.round(totalRemittance * payoutRate.rate).toLocaleString('en-US')} ${payoutRate.currencyCode}`, { font: { bold: true, sz: BASE_SZ }, alignment: { horizontal: 'right' }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickBottom: !payoutRate.note }) }),
    ]);
    if (payoutRate.note) {
      aoa.push([
        cell(`Rate basis: ${payoutRate.note}`, { font: { sz: 8 }, fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickBottom: true }) }),
        cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickBottom: true }) }),
        cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickBottom: true }) }),
        cell('', { fill: { fgColor: { rgb: FORMAL_FILL } }, border: formalBorder({ thickBottom: true }) }),
      ]);
    }
  }

  if (legendEntries.length > 0) {
    aoa.push(blankRow());
    const legendText = legendEntries.map(([name, desc]) => `${name}: ${desc}`).join('  ·  ');
    aoa.push([cell(legendText, { font: { sz: 8 } }), cell('', {}), cell('', {}), cell('', {})]);
  }

  aoa.push(blankRow());
  aoa.push([cell('Calculation Notes', { font: { bold: true, sz: BASE_SZ } }), cell('', {}), cell('', {}), cell('', {})]);
  aoa.push([cell(
    `Base pay and deductions are pro-rated based on the vessel's salary template, for the actual period served this month (${payslip.period_start_date} ~ ${payslip.period_end_date}, ${payslip.days_served}/${payslip.days_in_month} days). Net Pay above reflects only these two.`,
    { font: { sz: 8 } }
  ), cell('', {}), cell('', {}), cell('', {})]);
  aoa.push([cell(
    'Allowance is set per the crew member\'s contract, separate from the salary template. Items marked "(Owner Billed)" are advanced to the crew member by the company and billed separately to the shipowner afterward.',
    { font: { sz: 8 } }
  ), cell('', {}), cell('', {}), cell('', {})]);
  if (deferredItems.length > 0) {
    aoa.push([cell(
      'Deferred (leave-type) pay items accrue monthly and are withheld from Net Pay every month. The accumulated balance is paid out in a lump sum in the sign-off month, shown above as Deferred Pay Total.',
      { font: { sz: 8 } }
    ), cell('', {}), cell('', {}), cell('', {})]);
  }
  if (sickPayAmount > 0) {
    aoa.push([cell(
      'Sick pay is claimed separately at the case\'s monthly basis rate; see the sick pay statement for its own breakdown.',
      { font: { sz: 8 } }
    ), cell('', {}), cell('', {}), cell('', {})]);
  }
  aoa.push([cell(
    'Total Remittance combines all of the above into the single amount actually paid/remitted to the crew member this month.',
    { font: { sz: 8 } }
  ), cell('', {}), cell('', {}), cell('', {})]);

  if (payslip.memo) {
    aoa.push([cell('', {}), cell('', {}), cell('', {}), cell('', {})]);
    aoa.push([cell(`Remarks: ${payslip.memo}`, { font: { sz: BASE_SZ } }), cell('', {}), cell('', {}), cell('', {})]);
  }

  aoa.push([cell('', {}), cell('', {}), cell('', {}), cell('', {})]);
  aoa.push([cell('', {}), cell('', {}), cell('', {}), cell('', {})]);
  aoa.push([
    cell('Crew Signature: _______________________', { font: { sz: BASE_SZ } }),
    cell('', {}),
    cell('Date: _______________', { font: { sz: BASE_SZ } }),
    cell('', {}),
  ]);

  const worksheet = XLSX.utils.aoa_to_sheet(aoa);
  worksheet['!cols'] = autoColWidths(aoa, COLS, { min: 12, max: 24, startRow: 2 });
  worksheet['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: COLS - 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: COLS - 1 } },
  ];
  worksheet['!margins'] = { left: 0.35, right: 0.35, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 };
  return worksheet;
}

// 워크북 생성만 담당 — 파일 저장(다운로드 버튼)과 결재 첨부 업로드(지출결의서 상신) 양쪽에서 재사용.
export function buildCrewPayrollLedgerWorkbook(ledger: CrewPayrollLedgerData): XLSX.WorkBook {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, buildLedgerWorksheet(ledger), `${ledger.period.year_month} Ledger`.slice(0, 31));
  return workbook;
}

// 선박 단위 다운로드용 — 첫 시트는 급여대장, 이어서 승선 중인 선원 각자의 급여명세서를 시트로 추가한다.
// payoutRateByPayslipId는 호출부에서 선원 국적별 환율 관리 값을 미리 조회해 넘긴다(이 함수는
// 순수 함수로 유지 — 선원마다 국적이 달라 실제 지급 통화가 다를 수 있음, 2026-12-09).
export function buildCrewPayrollFullWorkbook(ledger: CrewPayrollLedgerData, payslips: CrewPayslipWithDetails[], payoutRateByPayslipId: Map<string, PayoutRateInfo | null> = new Map(), sickPayByPayslipId: Map<string, number> = new Map()): XLSX.WorkBook {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, buildLedgerWorksheet(ledger), `${ledger.period.year_month} Ledger`.slice(0, 31));
  payslips.forEach((p, idx) => {
    const sheetName = `${idx + 1}_${p.crew_name || 'Crew'}`.replace(/[[\]*/\\?:]/g, '').slice(0, 31);
    XLSX.utils.book_append_sheet(workbook, buildPayslipWorksheet(p, ledger.ship_name, payoutRateByPayslipId.get(p.id) || null, sickPayByPayslipId.get(p.id) || 0), sheetName);
  });
  return workbook;
}

interface SaveFilePickerWindow extends Window {
  showSaveFilePicker?: (options: {
    suggestedName?: string;
    types?: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<{
    createWritable: () => Promise<{ write: (data: BlobPart) => Promise<void>; close: () => Promise<void> }>;
  }>;
}

async function writeWorkbookToFile(workbook: XLSX.WorkBook, fileName: string): Promise<void> {
  const rawBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const buffer = await applyPrintFit(rawBuffer, workbook.SheetNames.length);

  const picker = (window as SaveFilePickerWindow).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker({
        suggestedName: fileName,
        types: [{ description: 'Excel Workbook', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(buffer as unknown as BlobPart);
      await writable.close();
      return;
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return;
    }
  }
  const blob = new Blob([buffer as unknown as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// 선원 국적별 실제 지급 통화 환율(+비고)을 한 번에 조회 — 같은 국적이 여러 명이어도 국적별로
// 한 번만 조회한다. 선주 청구용 원/달러가 아니라 선원 자국 화폐 기준이다(사용자 확인, 2026-12-09).
export async function resolvePayoutRatesForPayslips(payslips: CrewPayslipWithDetails[], yearMonth: string): Promise<Map<string, PayoutRateInfo | null>> {
  const result = new Map<string, PayoutRateInfo | null>();
  const nationalities = [...new Set(payslips.map(p => p.nationality).filter((v): v is string => !!v))];
  const rateByNationality = new Map<string, PayoutRateInfo | null>();
  await Promise.all(nationalities.map(async nat => {
    const currency = await exchangeRateService.getCurrencyForNationality(nat);
    if (!currency) { rateByNationality.set(nat, null); return; }
    const rateInfo = await crewPayrollExchangeRateService.getLatestRateWithNote(currency.currency_code, yearMonth);
    rateByNationality.set(nat, rateInfo ? { currencyCode: currency.currency_code, rate: rateInfo.rate_to_usd, note: rateInfo.rate_basis_note } : null);
  }));
  for (const p of payslips) result.set(p.id, p.nationality ? (rateByNationality.get(p.nationality) ?? null) : null);
  return result;
}

// 선원별 그 달 상병급여 지급액(있으면)을 한 번에 조회 — 같은 선원이 여러 명세서를 가질 수
// 없으므로 선원 단위로 한 번만 조회한다(웹 뷰 CrewPayslipDetailView와 동일 로직).
export async function resolveSickPayForPayslips(payslips: CrewPayslipWithDetails[], yearMonth: string): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  const crewMemberIds = [...new Set(payslips.map(p => p.crew_member_id))];
  const amountByCrewMemberId = new Map<string, number>();
  await Promise.all(crewMemberIds.map(async id => {
    const history = await sickPayService.getCrewSickPayHistory(id);
    amountByCrewMemberId.set(id, history.filter(h => h.year_month === yearMonth).reduce((s, h) => s + h.amount, 0));
  }));
  for (const p of payslips) result.set(p.id, amountByCrewMemberId.get(p.crew_member_id) ?? 0);
  return result;
}

// 급여대장 시트 + 선원별 급여명세서 시트를 하나의 엑셀로 내려받는다.
export async function exportCrewPayrollLedgerToExcel(ledger: CrewPayrollLedgerData, payslips: CrewPayslipWithDetails[]): Promise<void> {
  const [payoutRateByPayslipId, sickPayByPayslipId] = await Promise.all([
    resolvePayoutRatesForPayslips(payslips, ledger.period.year_month),
    resolveSickPayForPayslips(payslips, ledger.period.year_month),
  ]);
  const workbook = buildCrewPayrollFullWorkbook(ledger, payslips, payoutRateByPayslipId, sickPayByPayslipId);
  const fileName = `${ledger.ship_name}_${ledger.period.year_month}_Payroll.xlsx`;
  await writeWorkbookToFile(workbook, fileName);
}
