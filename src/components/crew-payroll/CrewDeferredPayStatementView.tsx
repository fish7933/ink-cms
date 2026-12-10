import type { CrewPayslipWithDetails } from '@/types/crew-payroll';

const fmt = (n: number) => n.toLocaleString('en-US');

interface Props {
  payslip: CrewPayslipWithDetails;
  shipName?: string;
  payoutRate: { currencyCode: string; rate: number; note: string | null } | null;
}

// 하선 선원의 후불성 급여(LP/CCB 등) 일괄 지급 내역서 — 급여명세서/상병급여 내역서와 같은
// 공식 문서 톤(흑백, 굵은 테두리)을 쓴다. 승선 기간 내내 매달 공제로 유보됐다가 하선월에
// 한 번에 지급되는 금액의 근거를 선원에게 보여준다(사용자 요청, 2026-12-10).
export default function CrewDeferredPayStatementView({ payslip, shipName, payoutRate }: Props) {
  const yearMonth = payslip.period_year_month || payslip.period_start_date.slice(0, 7);
  const payoutItems = payslip.items.filter(i => i.payment_type === 'deferred_payout');
  const total = payoutItems.reduce((s, i) => s + i.amount, 0);

  return (
    <div style={{ fontFamily: "Pretendard, 'Segoe UI', sans-serif", color: '#000' }}>
      <div style={{ border: '3px double #000', padding: '14px 16px' }}>
        <div style={{ textAlign: 'center', borderBottom: '2px solid #000', paddingBottom: 10, marginBottom: 10 }}>
          <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: 2 }}>DEFERRED PAY PAYOUT STATEMENT</div>
          <div style={{ fontSize: 10, color: '#000', marginTop: 3, letterSpacing: 1 }}>
            OFFICIAL STATEMENT OF WAGES &nbsp;·&nbsp; {yearMonth}
          </div>
        </div>

        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, marginBottom: 10 }}>
          <tbody>
            {[
              ['Rank', `${payslip.rank_code || payslip.rank_name}${payslip.rank_grade ? `(${payslip.rank_grade})` : ''}`, 'Name', payslip.crew_name],
              ['Vessel', shipName || '-', 'Nationality', payslip.nationality || '-'],
              ['Sign-Off Period', `${payslip.period_start_date} ~ ${payslip.period_end_date}`, 'Days Served This Month', `${payslip.days_served} / ${payslip.days_in_month} days`],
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

        <div style={{ fontSize: 11, fontWeight: 700, margin: '0 0 4px', color: '#000', letterSpacing: 0.5 }}>LUMP SUM PAYOUT BREAKDOWN</div>
        {payoutItems.length === 0 ? (
          <p style={{ fontSize: 10.5, color: '#000', textAlign: 'center', padding: '4px 0', border: '1px solid #000' }}>No deferred pay payout this month.</p>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10.5 }}>
            <thead>
              <tr style={{ background: '#e8e8e8' }}>
                <th style={{ textAlign: 'left', padding: '3px 8px', fontWeight: 700, border: '1px solid #000' }}>Item</th>
                <th style={{ textAlign: 'right', padding: '3px 8px', fontWeight: 700, border: '1px solid #000' }}>Amount (USD)</th>
              </tr>
            </thead>
            <tbody>
              {payoutItems.map(item => (
                <tr key={item.id}>
                  <td style={{ padding: '3px 8px', border: '1px solid #000' }}>{item.name}</td>
                  <td style={{ padding: '3px 8px', border: '1px solid #000', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmt(item.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <div style={{ marginTop: 8, border: '2px solid #000', background: '#e8e8e8', padding: '8px 12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 700, fontSize: 12, letterSpacing: 0.5 }}>TOTAL DEFERRED PAY PAID OUT</span>
            <span style={{ fontWeight: 700, fontSize: 14, fontVariantNumeric: 'tabular-nums' }}>{fmt(total)} USD</span>
          </div>
          {payoutRate && (
            <div style={{ marginTop: 3, paddingTop: 3, borderTop: '1px solid #000' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 700, fontSize: 12, letterSpacing: 0.5 }}>Actual Payout ({payoutRate.currencyCode}) @ {fmt(payoutRate.rate)} {payoutRate.currencyCode}/USD</span>
                <span style={{ fontWeight: 700, fontSize: 14, fontVariantNumeric: 'tabular-nums' }}>{fmt(Math.round(total * payoutRate.rate))} {payoutRate.currencyCode}</span>
              </div>
              {payoutRate.note && <div style={{ fontSize: 9, color: '#333', marginTop: 1 }}>Rate basis: {payoutRate.note}</div>}
            </div>
          )}
        </div>

        <div style={{ marginTop: 10, fontSize: 9.5, color: '#000', lineHeight: 1.55, border: '1px solid #000', padding: '6px 12px' }}>
          <div style={{ fontWeight: 700, color: '#000', marginBottom: 1 }}>Calculation Notes</div>
          <div>Each item above accrues monthly from the embarkation date and is withheld from Net Pay every month throughout the contract. The full accumulated balance is settled in a single lump sum in the sign-off month, separate from this month&apos;s regular wages (see the regular payslip for this month for Net Pay).</div>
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
