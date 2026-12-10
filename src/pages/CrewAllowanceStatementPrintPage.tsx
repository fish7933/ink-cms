import { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { getCurrentUser } from '@/lib/store';
import { crewPayrollService } from '@/services/crew-payroll.service';
import { exchangeRateService, crewPayrollExchangeRateService } from '@/services/exchange-rate.service';
import { getCompanyInfo, type CompanyInfo } from '@/services/company-info.service';
import CrewAllowanceStatementView from '@/components/crew-payroll/CrewAllowanceStatementView';
import type { CrewPayslipWithDetails } from '@/types/crew-payroll';

// 선원 수당(계약 기반) 내역서 인쇄 페이지 — 사이드바/헤더 없이 순수 문서만 렌더링(App.tsx
// 최상위 라우트, Layout 우회). 해당 선원의 그 달 급여명세서 안에 이미 들어있는 계약 수당
// 항목(source='contract')을 그대로 사용한다(crewPayrollService.getPayslipById 재사용).
export default function CrewAllowanceStatementPrintPage() {
  const { payslipId } = useParams<{ payslipId: string }>();
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const [payslip, setPayslip] = useState<(CrewPayslipWithDetails & { ship_name: string }) | null>(null);
  const [payoutRate, setPayoutRate] = useState<{ currencyCode: string; rate: number; note: string | null } | null>(null);
  const [company, setCompany] = useState<CompanyInfo | null>(null);

  useEffect(() => {
    const load = async () => {
      if (!payslipId) return;
      const user = await getCurrentUser();
      if (!user) { setUnauthorized(true); setLoading(false); return; }

      const [detail, companyInfo] = await Promise.all([
        crewPayrollService.getPayslipById(payslipId),
        getCompanyInfo().catch(() => null),
      ]);
      if (!detail) { setLoading(false); return; }

      const yearMonth = detail.period_year_month || detail.period_start_date.slice(0, 7);
      if (detail.nationality) {
        const currency = await exchangeRateService.getCurrencyForNationality(detail.nationality);
        if (currency) {
          const rateInfo = await crewPayrollExchangeRateService.getLatestRateWithNote(currency.currency_code, yearMonth);
          if (rateInfo) setPayoutRate({ currencyCode: currency.currency_code, rate: rateInfo.rate_to_usd, note: rateInfo.rate_basis_note });
        }
      }

      setPayslip(detail);
      setCompany(companyInfo);
      setLoading(false);
      document.title = `${detail.crew_name}_Allowance_${yearMonth}`;
    };
    load();
  }, [payslipId]);

  if (loading) return <div style={{ padding: 40, fontSize: 14, color: '#666' }}>Loading...</div>;
  if (unauthorized) return <div style={{ padding: 40, fontSize: 14, color: '#666' }}>Login required.</div>;
  if (!payslip) return <div style={{ padding: 40, fontSize: 14, color: '#666' }}>Payslip not found.</div>;

  return (
    <div className="print-page-wrapper" style={{ padding: '28px 36px 48px' }}>
      <style>{`
        @media print {
          .print-actions { display: none !important; }
          .print-page-wrapper { padding: 0 !important; }
          body { margin: 0; }
          @page { size: A4 portrait; margin: 9mm 11mm; }
          * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>

      <div className="print-actions" style={{ marginBottom: 20, display: 'flex', justifyContent: 'flex-end' }}>
        <button
          onClick={() => window.print()}
          style={{ padding: '7px 14px', background: '#fff', color: '#333', border: '1px solid #999', borderRadius: 4, fontSize: 12.5, cursor: 'pointer' }}
        >
          Print / Save PDF
        </button>
      </div>

      <div style={{ maxWidth: 700, margin: '0 auto', fontFamily: "Pretendard, 'Segoe UI', sans-serif", color: '#000' }}>
        {company && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
            {company.logo_url && <img src={company.logo_url} alt="" style={{ height: 28 }} />}
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: '#000' }}>{company.name}</div>
              <div style={{ fontSize: 9.5, color: '#000', marginTop: 1 }}>
                {[company.address, company.phone && `Tel. ${company.phone}`].filter(Boolean).join('  ·  ')}
              </div>
            </div>
          </div>
        )}

        <CrewAllowanceStatementView payslip={payslip} shipName={payslip.ship_name} payoutRate={payoutRate} />

        <div style={{ textAlign: 'center', marginTop: 14, fontSize: 10, color: '#000' }}>
          {company?.name || ''}
        </div>
      </div>
    </div>
  );
}
