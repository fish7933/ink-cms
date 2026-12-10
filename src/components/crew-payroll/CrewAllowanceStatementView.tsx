import type { CrewPayslipWithDetails } from '@/types/crew-payroll';

const fmt = (n: number) => n.toLocaleString('en-US');

interface Props {
  payslip: CrewPayslipWithDetails;
  shipName?: string;
  payoutRate: { currencyCode: string; rate: number; note: string | null } | null;
}

// 선원 수당(계약 기반, 재고용수당 등) 내역서 — 급여명세서/상병급여/후불성 급여 내역서와 같은
// 공식 문서 톤(흑백, 굵은 테두리)을 쓴다. 급여표(template) 기본급과는 별도로, 계약에 딸린
// 수당(crew_contract_allowances)만 따로 근거를 보여준다(사용자 요청, 2026-12-10 —
// "Allowance도 statement가 있어야 되지 않겠어???"). Owner Billed 항목도 회사가 선원에게 먼저
// 지급하고 선주에게 나중에 청구하는 것이라 총액에 포함한다.
export default function CrewAllowanceStatementView({ payslip, shipName, payoutRate }: Props) {
  const yearMonth = payslip.period_year_month || payslip.period_start_date.slice(0, 7);
  const allowanceItems = payslip.items.filter(i => i.source === 'contract' && i.category === 'earning');
  const total = allowanceItems.reduce((s, i) => s + i.amount, 0);

  return (
    <div style={{ fontFamily: "Pretendard, 'Segoe UI', sans-serif", color: '#000' }}>
      <div style={{ border: '3px double #000', padding: '14px 16px' }}>
        <div style={{ textAlign: 'center', borderBottom: '2px solid #000', paddingBottom: 10, marginBottom: 10 }}>
          <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: 2 }}>ALLOWANCE STATEMENT</div>
          <div style={{ fontSize: 10, color: '#000', marginTop: 3, letterSpacing: 1 }}>
            OFFICIAL STATEMENT OF WAGES &nbsp;·&nbsp; {yearMonth}
          </div>
        </div>

        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, marginBottom: 10 }}>
          <tbody>
            {[
              ['Rank', `${payslip.rank_code || payslip.rank_name}${payslip.rank_grade ? `(${payslip.rank_grade})` : ''}`, 'Name', payslip.crew_name],
              ['Vessel', shipName || '-', 'Nationality', payslip.nationality || '-'],
              ['Pay Period', `${payslip.period_start_date} ~ ${payslip.period_end_date}`, 'Days Served', `${payslip.days_served} / ${payslip.days_in_month} days`],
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

        <div style={{ fontSize: 11, fontWeight: 700, margin: '0 0 4px', color: '#000', letterSpacing: 0.5 }}>ALLOWANCE BREAKDOWN</div>
        {allowanceItems.length === 0 ? (
          <p style={{ fontSize: 10.5, color: '#000', textAlign: 'center', padding: '4px 0', border: '1px solid #000' }}>No allowance items this month.</p>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10.5 }}>
            <thead>
              <tr style={{ background: '#e8e8e8' }}>
                <th style={{ textAlign: 'left', padding: '3px 8px', fontWeight: 700, border: '1px solid #000' }}>Item</th>
                <th style={{ textAlign: 'left', padding: '3px 8px', fontWeight: 700, border: '1px solid #000' }}>Paid By</th>
                <th style={{ textAlign: 'right', padding: '3px 8px', fontWeight: 700, border: '1px solid #000' }}>Amount (USD)</th>
              </tr>
            </thead>
            <tbody>
              {allowanceItems.map(item => (
                <tr key={item.id}>
                  <td style={{ padding: '3px 8px', border: '1px solid #000' }}>{item.name}</td>
                  <td style={{ padding: '3px 8px', border: '1px solid #000', fontSize: 9.5 }}>{item.payment_method === 'owner_billed' ? 'Company (billed to shipowner)' : 'Company'}</td>
                  <td style={{ padding: '3px 8px', border: '1px solid #000', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmt(item.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <div style={{ marginTop: 8, border: '2px solid #000', background: '#e8e8e8', padding: '8px 12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 700, fontSize: 12, letterSpacing: 0.5 }}>TOTAL ALLOWANCE</span>
            <span style={{ fontWeight: 700, fontSize: 14, fontVariantNumeric: 'tabular-nums' }}>{fmt(total)} USD</span>
          </div>
          {payoutRate && (
            <div style={{ marginTop: 3, paddingTop: 3, borderTop: '1px solid #000', fontSize: 10.5 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>Actual Payout ({payoutRate.currencyCode}) @ {fmt(payoutRate.rate)} {payoutRate.currencyCode}/USD</span>
                <span style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmt(Math.round(total * payoutRate.rate))} {payoutRate.currencyCode}</span>
              </div>
              {payoutRate.note && <div style={{ fontSize: 9, color: '#333', marginTop: 1 }}>Rate basis: {payoutRate.note}</div>}
            </div>
          )}
        </div>

        <div style={{ marginTop: 10, fontSize: 9.5, color: '#000', lineHeight: 1.55, border: '1px solid #000', padding: '6px 12px' }}>
          <div style={{ fontWeight: 700, color: '#000', marginBottom: 1 }}>Calculation Notes</div>
          <div>These allowances are set per the crew member&apos;s contract, separate from the vessel&apos;s salary template. Items marked &quot;billed to shipowner&quot; are advanced to the crew member by the company and reclaimed from the shipowner afterward. This amount is separate from Net Pay on the regular payslip for this month.</div>
        </div>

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
