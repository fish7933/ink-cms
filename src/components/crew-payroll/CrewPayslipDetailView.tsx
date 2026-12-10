import { Fragment, useEffect, useState, type ReactNode } from 'react';
import type { CrewPayslipWithDetails, CrewPayslipItem } from '@/types/crew-payroll';
import { getSalaryComponents } from '@/lib/salary-store';
import { allowanceService } from '@/services/allowance.service';
import { exchangeRateService, crewPayrollExchangeRateService } from '@/services/exchange-rate.service';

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

interface GridGroup { key: string; label: string; items: CrewPayslipItem[] }

// Same fixed table format as the shore-staff payslip (EmployeePayslipDetailView) — a header
// row listing item names next to a group label (Base Pay/Allowance/Deduction), amounts below,
// laid out as a fixed 4-column grid.
function PayGridTable({ groups, negative, totalLabel, totalValue, daysServed, daysInMonth }: { groups: GridGroup[]; negative?: boolean; totalLabel: string; totalValue: number; daysServed: number; daysInMonth: number }) {
  return (
    <table className="paygrid">
      <tbody>
        {groups.flatMap(group => {
          const rows = chunkPad(group.items, ITEM_COLS);
          return rows.map((row, i) => (
            <Fragment key={`${group.key}-${i}`}>
              <tr>
                {i === 0 && <th className="group-label" rowSpan={rows.length * 2}>{group.label}</th>}
                {row.map((item, j) => item ? <th key={item.id}>{item.name}{item.payment_method === 'owner_billed' ? ' (Owner Billed)' : ''}</th> : <th key={j} className="empty" />)}
              </tr>
              <tr>
                {row.map((item, j) => item ? (
                  <td key={item.id} className={negative ? 'neg' : ''}>
                    <div>{item.amount === 0 ? '0' : `${negative ? '-' : ''}${fmt(item.amount)}`}</div>
                    {item.standard_amount > 0 && (
                      <div className="calc-note">{fmt(item.standard_amount)} &times; {daysServed}/{daysInMonth}</div>
                    )}
                  </td>
                ) : <td key={j} className="empty" />)}
              </tr>
            </Fragment>
          ));
        })}
        <tr className="total-row">
          <td colSpan={ITEM_COLS + 1}>
            <div className="total-line"><span>{totalLabel}</span><span>{negative ? '-' : ''}{fmt(totalValue)}</span></div>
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
    const ym = payslip.period_year_month || payslip.created_at.slice(0, 7);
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
  const paymentGroups: GridGroup[] = [
    ...(baseItems.length > 0 ? [{ key: 'base', label: 'Base Pay', items: baseItems }] : []),
    ...(allowanceItems.length > 0 ? [{ key: 'allowance', label: 'Allowance', items: allowanceItems }] : []),
  ];
  const ratio = payslip.days_in_month > 0 ? Math.round((payslip.days_served / payslip.days_in_month) * 1000) / 10 : 0;

  // 이 선원이 이번 달에 실제로 손에 받는 전체 금액 — Net Pay(템플릿 급여) 외에, 선주에게
  // 별도 청구되지만 회사가 선원에게 먼저 지급하는 Owner Billed 수당(재고용수당 등)과, 급여표
  // 후불성 항목의 하선월 일괄지급(Lump Sum, LP/CCB 등 — net_amount 계산에서는 제외됨)까지
  // 합산해서 보여준다(사용자 요청, 2026-12-10 — "레귤러 급여, 후불성 급여, 재고용 수당 등을
  // 모두 합산한 금액이 명세서에 다 있어야 한다"). 계약 기반 후불성(disembark_settlement)은
  // 이미 net_amount/owner_billed에 포함되어 있으므로 중복 합산하지 않도록 템플릿 소스만 더한다.
  const templateLumpSum = payslip.items.filter(i => i.source === 'template' && i.payment_type === 'deferred_payout').reduce((s, i) => s + i.amount, 0);
  const totalPaidThisMonth = payslip.net_amount + payslip.total_owner_billed + templateLumpSum;
  const hasExtraPayout = payslip.total_owner_billed > 0 || templateLumpSum > 0;

  // 급여 구성항목/수당유형 약어(BW/OT/OA/LP 등) 설명을 한 줄짜리 각주로 — 최대한 자리를
  // 안 차지하게, (Accrued)/(Lump Sum) 같은 접미사는 뭉쳐서 항목당 한 번만 보여준다.
  // payslip.items 원본 순서(display_order)로 그냥 훑으면 급여/공제 항목이 뒤섞여 나올 수
  // 있다 — salary_components의 display_order가 급여/공제 탭마다 따로 1부터 시작해서 겹치기
  // 때문. 실제 표에 보이는 순서(어닝 → 공제 → 후불성)를 그대로 따라가도록 이미 분류해둔
  // 배열을 순서대로 합쳐서 쓴다.
  const legendEntries: [string, string][] = [];
  const seenLegend = new Set<string>();
  for (const item of [...baseItems, ...allowanceItems, ...deductionItems, ...deferredItems]) {
    const baseName = item.name.replace(/\s*\([^)]*\)\s*$/, '');
    const description = liveDescriptions.get(baseName) ?? item.description;
    if (!description) continue;
    if (seenLegend.has(baseName)) continue;
    seenLegend.add(baseName);
    legendEntries.push([baseName, description]);
  }

  return (
    <div style={{ fontFamily: "Pretendard, 'Segoe UI', sans-serif", color: '#222' }}>
      <style>{`
        table.paygrid { border-collapse: collapse; width: 100%; table-layout: fixed; }
        table.paygrid th, table.paygrid td { border: 1px solid #000; padding: 3px 4px; font-size: 10px; line-height: 1.3; text-align: center; }
        table.paygrid th { font-weight: 600; color: #000; background: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        table.paygrid th.group-label { width: 50px; color: #000; font-weight: 700; background: #e8e8e8; }
        table.paygrid td { font-variant-numeric: tabular-nums; color: #000; }
        table.paygrid td.neg { color: #000; }
        table.paygrid th.empty, table.paygrid td.empty { background: #fff; border-color: #000; }
        table.paygrid tr.total-row td { background: #e8e8e8; border-color: #000; border-top: 2px solid #000; padding: 0; }
        table.paygrid .total-line { display: flex; justify-content: space-between; padding: 4px 12px; font-weight: 700; font-size: 10.5px; }
        table.paygrid .calc-note { font-size: 7px; font-weight: 400; color: #333; margin-top: 1px; }
      `}</style>

      <div style={{ border: '3px double #000', padding: '14px 16px' }}>
        {showTitle && (
          <div style={{ textAlign: 'center', borderBottom: '2px solid #000', paddingBottom: 10, marginBottom: 10 }}>
            <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: 4 }}>C R E W   P A Y S L I P</div>
            <div style={{ fontSize: 10, color: '#000', marginTop: 3, letterSpacing: 1 }}>
              OFFICIAL STATEMENT OF WAGES &nbsp;·&nbsp; {payslip.period_year_month || payslip.created_at.slice(0, 7)}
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

        <div style={{ fontSize: 11, fontWeight: 700, margin: '0 0 4px', color: '#000', letterSpacing: 0.5 }}>EARNINGS</div>
        {paymentGroups.length === 0 ? (
          <p style={{ fontSize: 10.5, color: '#000', textAlign: 'center', padding: '4px 0', border: '1px solid #000' }}>No earning items.</p>
        ) : (
          <BorderedTable><PayGridTable groups={paymentGroups} totalLabel="Total Earnings" totalValue={payslip.base_amount + payslip.total_allowance} daysServed={payslip.days_served} daysInMonth={payslip.days_in_month} /></BorderedTable>
        )}

        <div style={{ fontSize: 11, fontWeight: 700, margin: '10px 0 4px', color: '#000', letterSpacing: 0.5 }}>DEDUCTIONS</div>
        {deductionItems.length === 0 ? (
          <p style={{ fontSize: 10.5, color: '#000', textAlign: 'center', padding: '4px 0', border: '1px solid #000' }}>No deduction items.</p>
        ) : (
          <BorderedTable><PayGridTable groups={[{ key: 'deduction', label: 'Deduction', items: deductionItems }]} negative totalLabel="Total Deductions" totalValue={payslip.total_deduction} daysServed={payslip.days_served} daysInMonth={payslip.days_in_month} /></BorderedTable>
        )}

        {legendEntries.length > 0 && (
          <div style={{ marginTop: 4, fontSize: 8.5, color: '#333', lineHeight: 1.4 }}>
            {legendEntries.map(([name, desc]) => `${name}: ${desc}`).join('  ·  ')}
          </div>
        )}

        <div style={{ marginTop: 8, border: '2px solid #000', background: '#e8e8e8', padding: '8px 12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 700, fontSize: 12, letterSpacing: 0.5 }}>NET PAY</span>
            <span style={{ fontWeight: 700, fontSize: 14, fontVariantNumeric: 'tabular-nums' }}>{fmt(payslip.net_amount)} {payslip.currency}</span>
          </div>
          {!hasExtraPayout && payslip.currency === 'USD' && payoutRate && (
            <div style={{ marginTop: 3, paddingTop: 3, borderTop: '1px solid #000', fontSize: 10.5 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>Actual Payout ({payoutRate.currencyCode}) @ {fmt(payoutRate.rate)} {payoutRate.currencyCode}/USD</span>
                <span style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmt(Math.round(payslip.net_amount * payoutRate.rate))} {payoutRate.currencyCode}</span>
              </div>
              {payoutRate.note && <div style={{ fontSize: 9, color: '#333', marginTop: 1 }}>Rate basis: {payoutRate.note}</div>}
            </div>
          )}
        </div>

        {deferredItems.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: 11, fontWeight: 700, margin: '0 0 4px', color: '#000' }}>Deferred Pay</div>
            <div style={{ border: '1px solid #000' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10 }}>
                <thead>
                  <tr style={{ background: '#e8e8e8' }}>
                    <th style={{ textAlign: 'left', padding: '3px 8px', fontWeight: 700, color: '#000', border: '1px solid #000' }}>Item</th>
                    <th style={{ textAlign: 'right', padding: '3px 8px', fontWeight: 700, color: '#000', border: '1px solid #000' }}>Accrued This Month</th>
                    <th style={{ textAlign: 'right', padding: '3px 8px', fontWeight: 700, color: '#000', border: '1px solid #000' }}>Total Accrued to Date</th>
                    <th style={{ textAlign: 'right', padding: '3px 8px', fontWeight: 700, color: '#000', border: '1px solid #000' }}>Paid Out This Month</th>
                  </tr>
                </thead>
                <tbody>
                  {deferredItems.map(item => (
                    <tr key={item.id}>
                      <td style={{ padding: '3px 8px', border: '1px solid #000' }}>{item.name}</td>
                      <td style={{ padding: '3px 8px', textAlign: 'right', border: '1px solid #000', fontVariantNumeric: 'tabular-nums' }}>{item.payment_type === 'deferred_payout' ? '-' : fmt(item.amount)}</td>
                      <td style={{ padding: '3px 8px', textAlign: 'right', border: '1px solid #000', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmt(item.accrued_to_date ?? item.amount)}</td>
                      <td style={{ padding: '3px 8px', textAlign: 'right', border: '1px solid #000', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{item.payment_type === 'deferred_payout' ? fmt(item.amount) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {hasExtraPayout && (
          <div style={{ marginTop: 10, border: '2px solid #000', background: '#e8e8e8', padding: '8px 12px' }}>
            <div style={{ fontSize: 10, color: '#333', marginBottom: 4 }}>
              Net Pay {fmt(payslip.net_amount)}
              {payslip.total_owner_billed > 0 && <> + Owner Billed Allowance {fmt(payslip.total_owner_billed)}</>}
              {templateLumpSum > 0 && <> + Deferred Pay Lump Sum {fmt(templateLumpSum)}</>}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 700, fontSize: 12, letterSpacing: 0.5 }}>TOTAL PAID THIS MONTH</span>
              <span style={{ fontWeight: 700, fontSize: 14, fontVariantNumeric: 'tabular-nums' }}>{fmt(totalPaidThisMonth)} {payslip.currency}</span>
            </div>
            {payslip.currency === 'USD' && payoutRate && (
              <div style={{ marginTop: 3, paddingTop: 3, borderTop: '1px solid #000', fontSize: 10.5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Actual Payout ({payoutRate.currencyCode}) @ {fmt(payoutRate.rate)} {payoutRate.currencyCode}/USD</span>
                  <span style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmt(Math.round(totalPaidThisMonth * payoutRate.rate))} {payoutRate.currencyCode}</span>
                </div>
                {payoutRate.note && <div style={{ fontSize: 9, color: '#333', marginTop: 1 }}>Rate basis: {payoutRate.note}</div>}
              </div>
            )}
          </div>
        )}

        <div style={{ marginTop: 10, fontSize: 9.5, color: '#000', lineHeight: 1.55, border: '1px solid #000', padding: '6px 12px' }}>
          <div style={{ fontWeight: 700, color: '#000', marginBottom: 1 }}>Calculation Notes</div>
          <div>Base pay, allowances and deductions are pro-rated based on the vessel&apos;s salary template and the crew member&apos;s contract terms, for the actual period served this month ({payslip.period_start_date} ~ {payslip.period_end_date}, {payslip.days_served}/{payslip.days_in_month} days).</div>
          <div>Allowances marked &quot;(Owner Billed)&quot; are advanced to the crew member by the company and billed separately to the shipowner afterward, so they are excluded from Net Pay but included in Total Paid This Month below.</div>
          {deferredItems.length > 0 && (
            <div>Deferred (leave-type) pay items accrue monthly and are withheld from Net Pay every month (see &quot;Deferred Pay&quot; above). The accumulated balance is paid out in a lump sum in the sign-off month ({hasExtraPayout && templateLumpSum > 0 ? 'included in Total Paid This Month below' : 'see the crew member’s deferred pay payout statement'}).</div>
          )}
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
