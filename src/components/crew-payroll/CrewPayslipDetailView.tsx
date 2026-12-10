import { Fragment, useEffect, useState, type ReactNode } from 'react';
import type { CrewPayslipWithDetails, CrewPayslipItem } from '@/types/crew-payroll';
import { getSalaryComponents } from '@/lib/salary-store';
import { allowanceService } from '@/services/allowance.service';
import { exchangeRateService, crewPayrollExchangeRateService } from '@/services/exchange-rate.service';
import { sickPayService, getMonthlyProrationInfo } from '@/services/sick-pay.service';

const fmt = (n: number) => n.toLocaleString('en-US');
const ITEM_COLS = 4;

function chunkPad<T>(arr: T[], size: number): (T | null)[][] {
  const rows: (T | null)[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    const slice: (T | null)[] = arr.slice(i, i + size);
    while (slice.length < size) slice.push(null);
    rows.push(slice);
  }
  return rows;
}

// CrewPayslipItem 전체가 아니라 그리드 표시에 필요한 필드만 받는다 — Sick Pay처럼 실제
// crew_payslip_items 레코드가 아닌 합성 항목도 같은 그리드에 섞어 보여줄 수 있게 한다
// (사용자 요청, 2026-12-10 — Allowance/Sick Pay를 Earnings/Deductions와 같은 가로 그리드
// 형식으로 나란히 보여달라는 요청).
// calcNote는 standard_amount × 일수 공식이 맞지 않는 합성 항목(Sick Pay 등)을 위한 자유
// 텍스트 계산 근거 — 있으면 표준 공식 대신 이걸 보여준다(사용자 요청, 2026-12-10 — "sick
// pay도 계산식을 보여줘라").
interface GridItem { id: string; name: string; amount: number; standard_amount: number; payment_method?: 'ship_direct' | 'owner_billed' | null; calcNote?: string }
// negative는 그룹별로 따로 둔다 — REGULAR PAY처럼 Base Pay(양수)와 Deduction(음수) 그룹을
// 한 표에 같이 보여줄 때 그룹마다 부호 표시가 달라야 하기 때문(사용자 지시, 2026-12-10 —
// "EARNING과 DEDUCTION이 별도 테이블로 구분되어서 나오는데 이걸 REGULAR PAY로 묶어서").
interface GridGroup { key: string; label: string; items: GridItem[]; negative?: boolean }

// Same fixed table format as the shore-staff payslip (EmployeePayslipDetailView) — a header
// row listing item names next to a group label (Base Pay/Allowance/Deduction), amounts below,
// laid out as a fixed 4-column grid.
function PayGridTable({ groups, totalLabel, totalValue, currency, daysServed, daysInMonth }: { groups: GridGroup[]; totalLabel: string; totalValue: number; currency: string; daysServed: number; daysInMonth: number }) {
  return (
    <table className="paygrid">
      <tbody>
        {groups.flatMap(group => {
          const rows = chunkPad(group.items, ITEM_COLS);
          return rows.map((row, i) => (
            <Fragment key={`${group.key}-${i}`}>
              <tr>
                {i === 0 && <th className="group-label" rowSpan={rows.length * 2}>{group.label}</th>}
                {row.map((item, j) => item ? <th key={item.id}>{item.name}</th> : <th key={j} className="empty" />)}
              </tr>
              <tr>
                {row.map((item, j) => item ? (
                  <td key={item.id} className={group.negative ? 'neg' : ''}>
                    <div>{item.amount === 0 ? '0' : `${group.negative ? '-' : ''}${fmt(item.amount)}`}</div>
                    {item.standard_amount > 0 ? (
                      <div className="calc-note">{fmt(item.standard_amount)} &times; {daysServed}/{daysInMonth}</div>
                    ) : item.calcNote ? (
                      <div className="calc-note">{item.calcNote}</div>
                    ) : null}
                  </td>
                ) : <td key={j} className="empty" />)}
              </tr>
            </Fragment>
          ));
        })}
        <tr className="total-row">
          <td colSpan={ITEM_COLS + 1}>
            <div className="total-line"><span>{totalLabel}</span><span>{fmt(totalValue)} {currency}</span></div>
          </td>
        </tr>
      </tbody>
    </table>
  );
}

function BorderedTable({ children }: { children: ReactNode }) {
  return <div style={{ border: '1px solid #999' }}>{children}</div>;
}

interface Props {
  payslip: CrewPayslipWithDetails;
  shipName?: string;
  showTitle?: boolean;
}

export default function CrewPayslipDetailView({ payslip, shipName, showTitle = true }: Props) {
  // 항목 설명은 명세서 생성 시점 스냅샷(item.description)이 기본이지만, 급여 구성항목/수당유형
  // 설명은 사후에 바뀔 수 있고 각주는 금액과 달리 과거 시점을 보존해야 하는 값이 아니므로
  // 최신 설명이 있으면 그걸 우선해서 보여준다(이름으로 매칭 — 스냅샷엔 component_id가 없음).
  const [liveDescriptions, setLiveDescriptions] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [components, allowanceItems] = await Promise.all([getSalaryComponents(), allowanceService.getItems(true)]);
      if (cancelled) return;
      const map = new Map<string, string>();
      for (const c of components) if (c.description) map.set(c.name, c.description);
      for (const t of allowanceItems) if (t.description) map.set(t.name, t.description);
      setLiveDescriptions(map);
    })();
    return () => { cancelled = true; };
  }, []);

  // 실제 지급액 — 선원 급여는 USD 기준으로 계산되지만 실제 지급/송금은 선원 "자국 화폐"
  // (선주 청구에 쓰는 원/달러가 아니라 그 선원 국적의 통화 — 예: 인도네시아는 루피아, 미얀마는
  // 짜트)로 이루어진다(사용자 확인, 2026-12-09 — "원달러 환율이 아니다"). 환율 관리 메뉴에
  // 등록된 비고(그 환율이 어떤 기준인지)도 같이 보여준다.
  const [payoutRate, setPayoutRate] = useState<{ currencyCode: string; rate: number; note: string | null } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const ym = payslip.period_year_month || payslip.period_start_date.slice(0, 7);
    (async () => {
      if (!payslip.nationality) return;
      const currency = await exchangeRateService.getCurrencyForNationality(payslip.nationality);
      if (!currency || cancelled) return;
      const result = await crewPayrollExchangeRateService.getLatestRateWithNote(currency.currency_code, ym);
      if (!cancelled && result) setPayoutRate({ currencyCode: currency.currency_code, rate: result.rate_to_usd, note: result.rate_basis_note });
    })();
    return () => { cancelled = true; };
  }, [payslip.period_year_month, payslip.created_at, payslip.nationality]);

  const baseItems = payslip.items.filter(i => i.source === 'template' && i.category === 'earning' && i.payment_type !== 'deferred_accrual' && i.payment_type !== 'deferred_payout');
  const allowanceItems = payslip.items.filter(i => i.source === 'contract' && i.category === 'earning');
  const deductionItems = payslip.items.filter(i => i.category === 'deduction');
  // 하선월의 (Lump Sum)도 여기 함께 보여준다 — Total Earnings/Net Pay 계산에서는 빠지고
  // (급여와는 별도로 정산되므로), 참고용으로 이번달 적립분과 함께 안내만 한다.
  const deferredItems = payslip.items.filter(i => i.payment_type === 'deferred_accrual' || i.payment_type === 'deferred_payout');
  // 하선월에는 같은 항목이 "(Accrued)"와 "(Lump Sum)" 두 레코드로 나뉘어 있지만, 둘 다
  // Total Accrued to Date가 같은 값이라 두 줄로 보여주면 중복이다 — Paid Out This Month
  // 칸이 이미 있으니 이름(접미사 뗀 기본명)별로 한 줄에 합친다(사용자 지시, 2026-12-10 —
  // "DEFERRED PAY는 중복이 아닌지... Paid Out This Month가 있어서 해결이 되는게 아닌지").
  const deferredRows = (() => {
    const byName = new Map<string, { name: string; accrualAmount: number; accruedToDate: number; payoutAmount: number }>();
    for (const item of deferredItems) {
      const baseName = item.name.replace(/\s*\([^)]*\)\s*$/, '');
      const row = byName.get(baseName) || { name: baseName, accrualAmount: 0, accruedToDate: 0, payoutAmount: 0 };
      if (item.payment_type === 'deferred_accrual') {
        row.accrualAmount = item.amount;
        row.accruedToDate = item.accrued_to_date ?? item.amount;
      } else if (item.payment_type === 'deferred_payout') {
        row.payoutAmount = item.amount;
        row.accruedToDate = item.accrued_to_date ?? item.amount;
      }
      byName.set(baseName, row);
    }
    return [...byName.values()];
  })();
  // Earning/Deduction만으로 계산한 Net Pay를 별도 섹션으로 두고, 수당/후불성급여/상병급여는
  // 각각의 섹션으로 따로 계산해서 마지막에 전부 합산한 "송금 총액"을 보여준다(사용자 지시,
  // 2026-12-10 — "Earning과 deduction에 의한 Net Pay... 수당... 후불성 급여 총액... 상병
  // 급여... 가 별도의 섹션으로 계산되서 송금 총액/환율 적용 자국화 송금액으로 구성").
  // Earning과 Deduction을 별도 표로 나누지 않고 "REGULAR PAY" 한 표에 그룹으로만 구분해서
  // 보여준다(사용자 지시, 2026-12-10 — "EARNING과 DEDUCTION이 별도 테이블로 구분되어서
  // 나오는데 이걸 REGULAR PAY로 묶어서").
  const regularPayGroups: GridGroup[] = [
    ...(baseItems.length > 0 ? [{ key: 'base', label: 'Base Pay', items: baseItems }] : []),
    ...(deductionItems.length > 0 ? [{ key: 'deduction', label: 'Deduction', items: deductionItems, negative: true }] : []),
  ];
  const ratio = payslip.days_in_month > 0 ? Math.round((payslip.days_served / payslip.days_in_month) * 1000) / 10 : 0;

  const basePayNet = payslip.base_amount - payslip.total_deduction;
  // Owner Billed 수당(재고용수당 등)도 회사가 선원에게 먼저 지급하고 선주에게 나중에
  // 청구하는 것이라 수당 섹션 총액에 포함한다.
  const allowanceTotal = payslip.total_allowance + payslip.total_owner_billed;
  // 계약 기반 후불성(disembark_settlement)은 이미 allowanceItems/allowanceTotal에 포함되어
  // 있으므로 중복 합산하지 않도록 급여표(template) 소스만 "후불성 급여 총액" 섹션으로 더한다.
  const deferredPayoutTotal = payslip.items.filter(i => i.source === 'template' && i.payment_type === 'deferred_payout').reduce((s, i) => s + i.amount, 0);

  // 하선월처럼 같은 달에 상병급여도 같이 지급되는 경우를 놓치지 않도록, 이 선원의 그 달
  // 상병급여 지급액을 별도 섹션으로 조회해 합산한다(사용자 요청 2026-12-09/10).
  const [sickPayAmount, setSickPayAmount] = useState(0);
  const [sickPayNote, setSickPayNote] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const ym = payslip.period_year_month || payslip.period_start_date.slice(0, 7);
    (async () => {
      const history = await sickPayService.getCrewSickPayHistory(payslip.crew_member_id);
      if (cancelled) return;
      const monthRows = history.filter(h => h.year_month === ym);
      setSickPayAmount(monthRows.reduce((s, h) => s + h.amount, 0));
      // 다른 항목들의 "{standard_amount} × 일수" 계산식과 같은 자리에, 상병급여는 그 사건의
      // 월 기준액을 근거로 보여준다(사용자 요청, 2026-12-10 — "sick pay도 계산식을 보여줘라").
      if (monthRows.length > 0) {
        const record = await sickPayService.getRecordById(monthRows[0].record_id);
        if (!cancelled && record) {
          const { daysServed, daysInMonth } = getMonthlyProrationInfo(record, ym);
          setSickPayNote(`${fmt(record.monthly_amount)} × ${daysServed}/${daysInMonth}`);
        } else if (!cancelled) {
          setSickPayNote(null);
        }
      } else if (!cancelled) {
        setSickPayNote(null);
      }
    })();
    return () => { cancelled = true; };
  }, [payslip.crew_member_id, payslip.period_year_month, payslip.period_start_date]);

  const totalRemittance = basePayNet + allowanceTotal + deferredPayoutTotal + sickPayAmount;

  // 급여 구성항목/수당유형 약어(BW/OT/OA/LP 등) 설명을 한 줄짜리 각주로 — 최대한 자리를
  // 안 차지하게, (Accrued)/(Lump Sum) 같은 접미사는 뭉쳐서 항목당 한 번만 보여준다. 각주는
  // 그 항목이 실제로 보이는 섹션 밑에 달아야 한다 — 전부 한 데 모아 WAGE 밑에 두면 OTHER
  // PAY 섹션에 있는 Rehire Allowance 같은 항목의 각주가 WAGE 밑에 뜨는 것처럼 보여 혼란을
  // 준다(사용자 지시, 2026-12-10 — "Rehire Allowance... 가 Wage 밑에 왜 나오냐").
  const buildLegend = (items: CrewPayslipItem[]): [string, string][] => {
    const entries: [string, string][] = [];
    const seen = new Set<string>();
    for (const item of items) {
      const baseName = item.name.replace(/\s*\([^)]*\)\s*$/, '');
      const description = liveDescriptions.get(baseName) ?? item.description;
      if (!description || seen.has(baseName)) continue;
      seen.add(baseName);
      entries.push([baseName, description]);
    }
    return entries;
  };
  // 후불성 급여(LP/CCB 등)의 약어는 WAGE 섹션의 같은 이름 항목(정상 earning 쪽)에서 이미
  // 설명되므로 DEFERRED PAY 밑에 따로 또 보여주지 않는다(사용자 지시, 2026-12-10 — "CCB/LP
  // 등의 설명은 필요없다. Wage에서 다 설명된 약어들이다").
  const wageLegend = buildLegend([...baseItems, ...deductionItems]);
  const allowanceLegend = buildLegend(allowanceItems);

  return (
    <div style={{ fontFamily: "Pretendard, 'Segoe UI', sans-serif", color: '#222' }}>
      <style>{`
        table.paygrid { border-collapse: collapse; width: 100%; table-layout: fixed; }
        table.paygrid th, table.paygrid td { border: 1px solid #000; padding: 3px 4px; font-size: 10px; line-height: 1.3; text-align: center; }
        table.paygrid th { font-weight: 600; color: #000; background: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        table.paygrid th.group-label { width: 66px; color: #000; font-weight: 700; background: #e8e8e8; white-space: nowrap; overflow: visible; text-overflow: unset; }
        table.paygrid td { font-variant-numeric: tabular-nums; color: #000; }
        table.paygrid td.neg { color: #000; }
        table.paygrid th.empty, table.paygrid td.empty { background: #fff; border-color: #000; }
        table.paygrid tr.total-row td { background: #e8e8e8; border-color: #000; border-top: 2px solid #000; padding: 0; }
        table.paygrid .total-line { display: flex; justify-content: space-between; padding: 4px 12px; font-weight: 700; font-size: 10.5px; }
        table.paygrid .calc-note { font-size: 7px; font-weight: 400; color: #333; margin-top: 1px; }
      `}</style>

      <div style={{ padding: '14px 16px' }}>
        {showTitle && (
          <div style={{ textAlign: 'center', borderBottom: '2px solid #000', paddingBottom: 10, marginBottom: 10 }}>
            <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: 4 }}>CREW PAYSLIP</div>
            <div style={{ fontSize: 10, color: '#000', marginTop: 3, letterSpacing: 1 }}>
              OFFICIAL STATEMENT OF WAGES &nbsp;·&nbsp; {payslip.period_year_month || payslip.period_start_date.slice(0, 7)}
            </div>
          </div>
        )}

        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, marginBottom: 10 }}>
          <tbody>
            {[
              ['Rank', `${payslip.rank_code || payslip.rank_name}${payslip.rank_grade ? `(${payslip.rank_grade})` : ''}`, 'Name', payslip.crew_name],
              ['Vessel', shipName || '-', 'Nationality', payslip.nationality || '-'],
              ['Pay Period', `${payslip.period_start_date} ~ ${payslip.period_end_date}`, 'Days Served', `${payslip.days_served} / ${payslip.days_in_month} days (${ratio}%)`],
            ].map((row, i) => (
              <tr key={i}>
                <td style={{ border: '1px solid #000', background: '#e8e8e8', padding: '3px 8px', fontWeight: 600, width: '15%' }}>{row[0]}</td>
                <td style={{ border: '1px solid #000', padding: '3px 8px', fontWeight: 700, width: '35%' }}>{row[1]}</td>
                <td style={{ border: '1px solid #000', background: '#e8e8e8', padding: '3px 8px', fontWeight: 600, width: '15%' }}>{row[2]}</td>
                <td style={{ border: '1px solid #000', padding: '3px 8px', fontWeight: 700, width: '35%' }}>{row[3]}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Earning과 Deduction을 WAGE 한 표로 묶는다 — 그룹 라벨(Base Pay/Deduction)로
            구분은 유지하되 표/합계는 하나로(사용자 지시, 2026-12-10 — "EARNING과 DEDUCTION이
            별도 테이블로 구분되어서 나오는데 이걸 REGULAR PAY로 묶어서", 이후 "REGULAR PAY를
            WAGE로, REGULAR PAY TOTAL = NET PAY로"). */}
        <div style={{ marginTop: 8 }}>
          <div style={{ fontSize: 11, fontWeight: 700, margin: '0 0 4px', color: '#000', letterSpacing: 0.5 }}>WAGE</div>
          {regularPayGroups.length === 0 ? (
            <p style={{ fontSize: 10.5, color: '#000', textAlign: 'center', padding: '4px 0', border: '1px solid #000' }}>No earning or deduction items.</p>
          ) : (
            <BorderedTable><PayGridTable groups={regularPayGroups} totalLabel="NET PAY" totalValue={basePayNet} currency={payslip.currency} daysServed={payslip.days_served} daysInMonth={payslip.days_in_month} /></BorderedTable>
          )}

          {wageLegend.length > 0 && (
            <div style={{ marginTop: 4, fontSize: 8.5, color: '#333', lineHeight: 1.4 }}>
              {wageLegend.map(([name, desc]) => `${name}: ${desc}`).join('  ·  ')}
            </div>
          )}
        </div>

        {/* 급여대장 화면(CrewPayrollManagementPage)의 섹션 순서(WAGE → Allowance → Deferred
            Pay → Sick Pay)와 동일하게 맞춘다(사용자 지시, 2026-12-10 — "급여 대장 화면의
            구조를 보면 WAGE와 DEFERRED PAY 다음에 SICK PAY가 나오는데... 명세서 구조도
            동일하게"). */}
        {allowanceItems.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: 11, fontWeight: 700, margin: '0 0 4px', color: '#000', letterSpacing: 0.5 }}>ALLOWANCE</div>
            <BorderedTable>
              <PayGridTable
                groups={[{ key: 'allowance', label: 'Allowance', items: allowanceItems }]}
                totalLabel="ALLOWANCE TOTAL"
                totalValue={allowanceTotal}
                currency={payslip.currency}
                daysServed={payslip.days_served}
                daysInMonth={payslip.days_in_month}
              />
            </BorderedTable>
            {allowanceLegend.length > 0 && (
              <div style={{ marginTop: 4, fontSize: 8.5, color: '#333', lineHeight: 1.4 }}>
                {allowanceLegend.map(([name, desc]) => `${name}: ${desc}`).join('  ·  ')}
              </div>
            )}
          </div>
        )}

        {deferredItems.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: 11, fontWeight: 700, margin: '0 0 4px', color: '#000', letterSpacing: 0.5 }}>DEFERRED PAY</div>
            <div style={{ border: '1px solid #000' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10 }}>
                <thead>
                  <tr style={{ background: '#e8e8e8' }}>
                    <th style={{ textAlign: 'center', padding: '3px 8px', fontWeight: 700, color: '#000', border: '1px solid #000' }}>Item</th>
                    <th style={{ textAlign: 'center', padding: '3px 8px', fontWeight: 700, color: '#000', border: '1px solid #000' }}>Accrued This Month</th>
                    <th style={{ textAlign: 'center', padding: '3px 8px', fontWeight: 700, color: '#000', border: '1px solid #000' }}>Total Accrued to Date</th>
                    <th style={{ textAlign: 'center', padding: '3px 8px', fontWeight: 700, color: '#000', border: '1px solid #000' }}>Paid Out This Month</th>
                  </tr>
                </thead>
                <tbody>
                  {deferredRows.map(row => (
                    <tr key={row.name}>
                      <td style={{ padding: '3px 8px', border: '1px solid #000' }}>{row.name}</td>
                      <td style={{ padding: '3px 8px', textAlign: 'right', border: '1px solid #000', fontVariantNumeric: 'tabular-nums' }}>{fmt(row.accrualAmount)}</td>
                      <td style={{ padding: '3px 8px', textAlign: 'right', border: '1px solid #000', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmt(row.accruedToDate)}</td>
                      <td style={{ padding: '3px 8px', textAlign: 'right', border: '1px solid #000', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{row.payoutAmount > 0 ? fmt(row.payoutAmount) : '-'}</td>
                    </tr>
                  ))}
                  {deferredPayoutTotal > 0 && (
                    <tr>
                      <td colSpan={4} style={{ padding: 0, background: '#e8e8e8', borderTop: '2px solid #000' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 12px', fontWeight: 700, fontSize: 10.5 }}>
                          <span>DEFERRED PAY TOTAL</span>
                          <span style={{ fontVariantNumeric: 'tabular-nums' }}>{fmt(deferredPayoutTotal)} {payslip.currency}</span>
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {sickPayAmount > 0 && (
          <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: 11, fontWeight: 700, margin: '0 0 4px', color: '#000', letterSpacing: 0.5 }}>SICK PAY</div>
            <BorderedTable>
              <PayGridTable
                groups={[{ key: 'sick-pay', label: 'Sick Pay', items: [{ id: 'sick-pay', name: 'Sick Pay', amount: sickPayAmount, standard_amount: 0, calcNote: sickPayNote || undefined }] }]}
                totalLabel="SICK PAY TOTAL"
                totalValue={sickPayAmount}
                currency={payslip.currency}
                daysServed={payslip.days_served}
                daysInMonth={payslip.days_in_month}
              />
            </BorderedTable>
          </div>
        )}

        <div style={{ marginTop: 10, border: '2px solid #000', background: '#e8e8e8', padding: '8px 12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 700, fontSize: 12, letterSpacing: 0.5 }}>TOTAL REMITTANCE</span>
            <span style={{ fontWeight: 700, fontSize: 14, fontVariantNumeric: 'tabular-nums' }}>{fmt(totalRemittance)} {payslip.currency}</span>
          </div>
          {payslip.currency === 'USD' && payoutRate && (
            <div style={{ marginTop: 3, paddingTop: 3, borderTop: '1px solid #000' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 700, fontSize: 12, letterSpacing: 0.5 }}>Actual Payout ({payoutRate.currencyCode}) @ {fmt(payoutRate.rate)} {payoutRate.currencyCode}/USD</span>
                <span style={{ fontWeight: 700, fontSize: 14, fontVariantNumeric: 'tabular-nums' }}>{fmt(Math.round(totalRemittance * payoutRate.rate))} {payoutRate.currencyCode}</span>
              </div>
              {payoutRate.note && <div style={{ fontSize: 9, color: '#333', marginTop: 1 }}>Rate basis: {payoutRate.note}</div>}
            </div>
          )}
        </div>

        <div style={{ marginTop: 10, fontSize: 9.5, color: '#000', lineHeight: 1.55, border: '1px solid #000', padding: '6px 12px' }}>
          <div style={{ fontWeight: 700, color: '#000', marginBottom: 1 }}>Calculation Notes</div>
          <div>Base pay and deductions are pro-rated based on the vessel&apos;s salary template, for the actual period served this month ({payslip.period_start_date} ~ {payslip.period_end_date}, {payslip.days_served}/{payslip.days_in_month} days). Net Pay above (Wage) reflects only these two.</div>
          <div>Allowance is set per the crew member&apos;s contract, separate from the salary template (some items are advanced to the crew member by the company and billed separately to the shipowner afterward).</div>
          {deferredItems.length > 0 && (
            <div>Deferred (leave-type) pay items accrue monthly and are withheld from Net Pay every month (see &quot;Deferred Pay&quot; above). The accumulated balance is paid out in a lump sum in the sign-off month, shown above as Deferred Pay Total.</div>
          )}
          {sickPayAmount > 0 && (
            <div>Sick pay is claimed separately at the case&apos;s monthly basis rate; see the sick pay statement for its own breakdown.</div>
          )}
          <div>Total Remittance combines Net Pay, Allowance, any Deferred Pay Total, and any Sick Pay into the single amount actually paid/remitted to the crew member this month.</div>
        </div>

        {payslip.memo && (
          <div style={{ marginTop: 8, fontSize: 10.5, color: '#000' }}><span style={{ fontWeight: 600 }}>Remarks</span>&nbsp;&nbsp;{payslip.memo}</div>
        )}

        <div style={{ marginTop: 28, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', fontSize: 10.5 }}>
          <div style={{ textAlign: 'center', border: '1px solid #000', width: 88, height: 70, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#333', fontSize: 9 }}>
            Company Seal
          </div>
          <div style={{ display: 'flex', gap: 32 }}>
            <div style={{ textAlign: 'center' }}>
              <div style={{ borderBottom: '1px solid #000', width: 160, height: 22 }} />
              <div style={{ color: '#000', marginTop: 3 }}>Crew Signature</div>
            </div>
            <div style={{ textAlign: 'center' }}>
              <div style={{ borderBottom: '1px solid #000', width: 100, height: 22 }} />
              <div style={{ color: '#000', marginTop: 3 }}>Date</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
