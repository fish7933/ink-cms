import { useState, useEffect, useRef, Fragment } from 'react';
import { useParams } from 'react-router-dom';
import { FileSpreadsheet, FileText, Calculator } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useToast } from '@/hooks/use-toast';
import { useTabContext } from '@/contexts/TabContext';
import { getCompanyInfo } from '@/services/company-info.service';
import { getBankAccounts } from '@/services/accounting-bank-account.service';
import { managementFeeInvoiceService, type ManagementFeeInvoiceData, type ManagementFeeInvoiceSettings, type ManagementFeeInvoiceCrewSalaryRow } from '@/services/management-fee-invoice.service';
import type { ManagementFeeLedgerActualCostEntry } from '@/services/management-fee-calc.service';
import { exportManagementFeeInvoiceToExcel, DETAIL_GROUPS } from '@/utils/management-fee-invoice-export';
import { exportTemplatedInvoiceToExcel } from '@/utils/invoice-template-export';
import { buildActualCostEntriesByShip } from '@/pages/ManagementFeeInvoicePage';
import { invoiceTemplateService } from '@/services/invoice-template.service';
import { sortFieldsByDisplayOrder, renderRowTableSection } from '@/services/invoice-fields/render-section';
import { InvoiceTemplateRendererSection } from '@/components/invoice-template/InvoiceTemplateRenderer';
import { CoverSummarySectionView } from '@/components/invoice-template/CoverSummarySectionView';
import type { InvoiceDocumentTemplateWithSections, ActualCostEntryContext, FleetGroupContext } from '@/services/invoice-fields/types';
import type { BankAccountWithBalance } from '@/types/accounting';
import type { CompanyInfo } from '@/services/company-info.service';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import en from '@/i18n/locales/pages/ManagementFeeInvoiceViewPage/en.json';
i18n.addResourceBundle('en', 'ManagementFeeInvoiceViewPage', en, true, true);

const fmt = (n: number) => n.toLocaleString('en-US');
const fmt2 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// 청구서 목록에서 청구서를 클릭하면 오는 화면 — 실제 발행되는 엑셀 청구서(표지/비용상세내역/
// 승하선 비용상세 3개 시트)와 최대한 동일한 내용을 앱 안에서 바로 확인할 수 있게 한다.
// 저장·인쇄가 필요하면 "엑셀 다운로드" 버튼으로 실제 엑셀 파일을 받는다.
export default function ManagementFeeInvoiceViewPage() {
  const { t } = useTranslation('ManagementFeeInvoiceViewPage');
  const { ownerId, yearMonth } = useParams<{ ownerId: string; yearMonth: string }>();
  const { toast } = useToast();
  const { openNewTab } = useTabContext();

  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<ManagementFeeInvoiceSettings | null>(null);
  const [data, setData] = useState<ManagementFeeInvoiceData | null>(null);
  const [companyInfo, setCompanyInfo] = useState<CompanyInfo | null>(null);
  const [bankAccounts, setBankAccounts] = useState<BankAccountWithBalance[]>([]);
  const [actualCostEntriesByShip, setActualCostEntriesByShip] = useState<Record<string, ManagementFeeLedgerActualCostEntry[]>>({});
  const [template, setTemplate] = useState<InvoiceDocumentTemplateWithSections | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (!ownerId || !yearMonth) return;
    (async () => {
      setLoading(true);
      try {
        const [s, d, info, accounts, tpl] = await Promise.all([
          managementFeeInvoiceService.getInvoiceSettings(ownerId, yearMonth),
          managementFeeInvoiceService.getInvoiceData(ownerId, yearMonth),
          getCompanyInfo(),
          getBankAccounts(),
          invoiceTemplateService.getPublishedTemplateForOwner(ownerId),
        ]);
        setSettings(s);
        setData(d);
        setCompanyInfo(info);
        setBankAccounts(accounts);
        setTemplate(tpl);
        if (d) setActualCostEntriesByShip(await buildActualCostEntriesByShip(d));
      } finally {
        setLoading(false);
      }
    })();
  }, [ownerId, yearMonth]);

  const handleExport = async () => {
    if (!data || !settings) return;
    if (!data.krw_rate_to_usd) { toast({ title: t('환율 관리에서 이 달의 KRW 환율을 먼저 입력하세요.'), variant: 'destructive' }); return; }
    setExporting(true);
    try {
      const usdAccount = bankAccounts.find(a => a.id === settings.usd_bank_account_id) || null;
      const krwAccount = bankAccounts.find(a => a.id === settings.krw_bank_account_id) || null;
      if (template) {
        await exportTemplatedInvoiceToExcel({
          data,
          template,
          docNumber: settings.doc_number,
          exchangeRate: data.krw_rate_to_usd,
          usdBankAccount: usdAccount,
          krwBankAccount: krwAccount,
          companyInfo: companyInfo || { name: '' },
          actualCostEntriesByShip,
        });
      } else {
        await exportManagementFeeInvoiceToExcel({
          data,
          docNumber: settings.doc_number,
          exchangeRate: data.krw_rate_to_usd,
          usdBankAccount: usdAccount,
          krwBankAccount: krwAccount,
          companyInfo: companyInfo || { name: '' },
          actualCostEntriesByShip,
        });
      }
      await managementFeeInvoiceService.markIssued(settings.id, data.krw_rate_to_usd);
      const refreshed = await managementFeeInvoiceService.getInvoiceSettings(ownerId!, yearMonth!);
      setSettings(refreshed);
      toast({ title: t('엑셀 다운로드 완료') });
    } finally {
      setExporting(false);
    }
  };

  if (loading) {
    return <div className="flex items-center justify-center h-64"><p className="text-sm text-gray-500">{t('불러오는 중...')}</p></div>;
  }

  if (!data || !ownerId || !yearMonth) {
    return <div className="max-w-4xl mx-auto px-4 py-8"><p className="text-sm text-gray-500 text-center">{t('청구서를 찾을 수 없습니다.')}</p></div>;
  }

  const usdAccount = bankAccounts.find(a => a.id === settings?.usd_bank_account_id) || null;
  const krwAccount = bankAccounts.find(a => a.id === settings?.krw_bank_account_id) || null;

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-4 lg:px-6 py-4 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <FileText className="w-5 h-5 text-muted-foreground" />
            {data.owner_name} — {t('{{yearMonth}} 관리비 청구서', { yearMonth: data.year_month })}
          </h1>
          <div className="flex items-center gap-2 mt-1">
            {settings && (
              <>
                <span className="text-xs text-gray-500 font-mono">{settings.doc_number}</span>
                <Badge variant={settings.status === 'issued' ? 'default' : 'secondary'} className="text-xs">
                  {settings.status === 'issued' ? t('발행됨') : t('임시저장')}
                </Badge>
              </>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm" variant="outline" className="gap-1.5 h-8"
            onClick={() => openNewTab(`/management-fee-calculation?owner=${ownerId}&month=${yearMonth}`, t('관리비 계산: {{owner}} {{month}}', { owner: data.owner_name, month: yearMonth }), true)}
          >
            <Calculator className="h-4 w-4" />{t('관리비 계산 보기')}
          </Button>
          <Button size="sm" className="gap-1.5 h-8" onClick={handleExport} disabled={exporting || !data.krw_rate_to_usd}>
            <FileSpreadsheet className="h-4 w-4" />{exporting ? t('생성 중...') : t('엑셀 다운로드')}
          </Button>
        </div>
      </div>

      {!data.krw_rate_to_usd && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">{t('이 달의 KRW 환율이 환율 관리에 등록되어 있지 않아 엑셀 다운로드를 할 수 없습니다.')}</AlertDescription>
        </Alert>
      )}
      {data.ships_missing_calc.length > 0 && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">
            {t('아직 관리비 계산이 안 된 선박 {{count}}척은 0원으로 표시됩니다: {{ships}}', { count: data.ships_missing_calc.length, ships: data.ships_missing_calc.map(s => s.ship_name).join(', ') })}
          </AlertDescription>
        </Alert>
      )}

      {template ? (
        <TemplatedInvoiceView
          data={data}
          template={template}
          docNumber={settings?.doc_number || '-'}
          companyInfo={companyInfo}
          usdAccount={usdAccount}
          krwAccount={krwAccount}
          actualCostEntriesByShip={actualCostEntriesByShip}
        />
      ) : (
        <Tabs defaultValue="cover">
          <TabsList className="h-9">
            <TabsTrigger value="cover" className="text-xs">{t('표지')}</TabsTrigger>
            <TabsTrigger value="salary" className="text-xs">{t('급여&수당')}</TabsTrigger>
            <TabsTrigger value="detail" className="text-xs">{t('비용상세내역')}</TabsTrigger>
            <TabsTrigger value="actualcost" className="text-xs">{t('승하선 비용상세')}</TabsTrigger>
          </TabsList>

          <TabsContent value="cover" className="mt-3">
            <CoverSheetView data={data} docNumber={settings?.doc_number || '-'} companyInfo={companyInfo} usdAccount={usdAccount} krwAccount={krwAccount} />
          </TabsContent>
          <TabsContent value="salary" className="mt-3">
            <CrewSalaryDetailSheetView data={data} />
          </TabsContent>
          <TabsContent value="detail" className="mt-3">
            <DetailSheetView data={data} />
          </TabsContent>
          <TabsContent value="actualcost" className="mt-3">
            <ActualCostSheetView data={data} actualCostEntriesByShip={actualCostEntriesByShip} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}

// 선주에게 발행된(published) 문서 템플릿이 있으면 하드코딩 탭 대신 이걸로 렌더링한다 —
// 템플릿이 없는 선주는 기존 하드코딩 경로(위)를 그대로 쓴다(한 번의 월마감 주기 동안
// 공존시키기로 한 전환 방식, 계획서 §4.4).
function TemplatedInvoiceView({
  data, template, docNumber, companyInfo, usdAccount, krwAccount, actualCostEntriesByShip,
}: {
  data: ManagementFeeInvoiceData;
  template: InvoiceDocumentTemplateWithSections;
  docNumber: string;
  companyInfo: CompanyInfo | null;
  usdAccount: BankAccountWithBalance | null;
  krwAccount: BankAccountWithBalance | null;
  actualCostEntriesByShip: Record<string, ManagementFeeLedgerActualCostEntry[]>;
}) {
  const sections = [...template.sections].filter(s => s.is_active).sort((a, b) => a.display_order - b.display_order);
  const shipsWithCrew = data.ships.filter(s => s.crew_salary_rows.length > 0);
  const salaryContexts: ManagementFeeInvoiceCrewSalaryRow[] = shipsWithCrew.flatMap(s => s.crew_salary_rows);
  const actualCostContexts: ActualCostEntryContext[] = data.ships.flatMap(ship => (actualCostEntriesByShip[ship.ship_id] || []).map(e => ({ ...e, ship_name: ship.ship_name })));
  const fleetGroupContexts: FleetGroupContext[] = data.ships.map(s => ({ ship_name: s.ship_name, fleet_group: s.fleet_group }));
  const defaultTab = sections[0]?.section_key;

  return (
    <Tabs defaultValue={defaultTab}>
      <TabsList className="h-9">
        {sections.map(s => <TabsTrigger key={s.section_key} value={s.section_key} className="text-xs">{s.title}</TabsTrigger>)}
      </TabsList>
      {sections.map(section => (
        <TabsContent key={section.section_key} value={section.section_key} className="mt-3">
          {section.section_type === 'cover_summary' ? (
            <CoverSummarySectionView
              ownerName={data.owner_name}
              yearMonth={data.year_month}
              docNumber={docNumber}
              companyInfo={companyInfo}
              usdAccount={usdAccount}
              krwAccount={krwAccount}
              krwRateToUsd={data.krw_rate_to_usd}
              fields={sortFieldsByDisplayOrder(section.fields)}
              rows={renderRowTableSection(sortFieldsByDisplayOrder(section.fields), data.ships, 'ship_summary')}
              shipCount={data.ships.length}
            />
          ) : section.row_context === 'crew_salary_row' ? (
            <InvoiceTemplateRendererSection
              section={section}
              contexts={salaryContexts}
              groupKeyOf={(r: ManagementFeeInvoiceCrewSalaryRow) => r.ship_name}
              emptyLabel="급여 내역이 없습니다."
            />
          ) : section.row_context === 'ship_totals' ? (
            <InvoiceTemplateRendererSection
              section={section}
              contexts={data.ships}
              columnLabelOf={s => s.ship_name}
              emptyLabel="데이터가 없습니다."
            />
          ) : section.row_context === 'actual_cost_entry' ? (
            <InvoiceTemplateRendererSection section={section} contexts={actualCostContexts} emptyLabel="실비 기록이 없습니다." />
          ) : section.row_context === 'fleet_group' ? (
            <InvoiceTemplateRendererSection section={section} contexts={fleetGroupContexts} emptyLabel="선박이 없습니다." />
          ) : (
            <InvoiceTemplateRendererSection section={section} contexts={data.ships} emptyLabel="데이터가 없습니다." />
          )}
        </TabsContent>
      ))}
    </Tabs>
  );
}

const th = 'text-xs font-semibold text-gray-700 bg-gray-100 border border-gray-200 px-2 py-1.5 text-center';
const td = 'text-xs border border-gray-200 px-2 py-1.5';
const tdRight = `${td} text-right font-mono`;
const totalRow = 'bg-gray-50 font-semibold';

function CoverSheetView({
  data, docNumber, companyInfo, usdAccount, krwAccount,
}: {
  data: ManagementFeeInvoiceData;
  docNumber: string;
  companyInfo: CompanyInfo | null;
  usdAccount: BankAccountWithBalance | null;
  krwAccount: BankAccountWithBalance | null;
}) {
  const { t } = useTranslation('ManagementFeeInvoiceViewPage');
  return (
    <div className="bg-white border rounded-md p-6 space-y-4 text-sm">
      <div className="text-center space-y-0.5">
        <div className="text-lg font-bold">{companyInfo?.name || ''}</div>
        <div className="text-xs text-gray-500">{companyInfo?.address || ''}</div>
        <div className="text-xs text-gray-500">
          {[companyInfo?.phone && `Tel: ${companyInfo.phone}`, companyInfo?.fax && `Fax: ${companyInfo.fax}`, companyInfo?.email && `E-mail: ${companyInfo.email}`].filter(Boolean).join('   ')}
        </div>
      </div>

      <div className="space-y-1 text-xs">
        <div><span className="text-gray-500 inline-block w-20">{t('문서번호 :')}</span><span className="font-semibold">{docNumber}</span></div>
        <div><span className="text-gray-500 inline-block w-20">{t('수      신 :')}</span><span className="font-semibold">{data.owner_name}</span></div>
        <div><span className="text-gray-500 inline-block w-20">{t('발      신 :')}</span><span className="font-semibold">{companyInfo?.name || ''}</span></div>
        <div><span className="text-gray-500 inline-block w-20">{t('제      목 :')}</span><span className="font-semibold">{t('{{yearMonth}} 선원 관리비 및 기타 발생 경비 청구', { yearMonth: data.year_month })}</span></div>
      </div>

      <div className="text-xs space-y-1.5">
        <p>{t('1. 귀사의 일익 번창하심을 기원합니다.')}</p>
        <p>{t('2. {{yearMonth}} 관리비 청구서를 제출하오니 아래의 계좌로 송금해 주시면 감사하겠습니다.', { yearMonth: data.year_month })}</p>
      </div>

      <div className="overflow-x-auto no-scrollbar">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>MONTH</th>
              <th className={`${th} text-left`} colSpan={4}>VESSEL</th>
              <th className={th}>{t('외화청구 상세내역')}</th>
              <th className={th}>{t('원화청구 상세내역')}</th>
            </tr>
          </thead>
          <tbody>
            {data.ships.map((s, idx) => (
              <tr key={s.ship_id}>
                <td className={`${td} text-center`}>{idx === 0 ? data.year_month : ''}</td>
                <td className={`${td} font-semibold`} colSpan={4}>{s.ship_name}</td>
                <td className={tdRight}>{fmt2(s.usd_total)}</td>
                <td className={tdRight}>{fmt(s.krw_total)}</td>
              </tr>
            ))}
            <tr className={totalRow}>
              <td className={td}></td>
              <td className={`${td} font-semibold`} colSpan={4}>{`TOTAL AMOUNT (${data.ships.length} vessels)`}</td>
              <td className={tdRight}>{fmt2(data.grand_total_usd)}</td>
              <td className={tdRight}>{fmt(data.grand_total_krw)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {data.krw_rate_to_usd && (
        <p className="text-[11px] text-gray-400">{t('적용 환율: 1 USD = {{rate}} KRW', { rate: fmt(data.krw_rate_to_usd) })}</p>
      )}

      <div className="grid grid-cols-2 gap-6 pt-2">
        <div>
          <div className="text-xs font-semibold mb-1">{t('< 외화계좌 >')}</div>
          {usdAccount ? (
            <div className="text-xs text-gray-600 space-y-0.5">
              <div>{t('예금주:')} {usdAccount.account_holder}</div>
              <div>{t('은행명:')} {usdAccount.bank_name}</div>
              <div>{t('계좌번호:')} {usdAccount.account_number}</div>
            </div>
          ) : <div className="text-xs text-gray-400">{t('등록된 계좌 없음')}</div>}
        </div>
        <div>
          <div className="text-xs font-semibold mb-1">{t('< 원화계좌 >')}</div>
          {krwAccount ? (
            <div className="text-xs text-gray-600 space-y-0.5">
              <div>{t('예금주:')} {krwAccount.account_holder}</div>
              <div>{t('은행명:')} {krwAccount.bank_name}</div>
              <div>{t('계좌번호:')} {krwAccount.account_number}</div>
            </div>
          ) : <div className="text-xs text-gray-400">{t('등록된 계좌 없음')}</div>}
        </div>
      </div>

      <div className="text-right text-xs pt-4 space-y-0.5">
        <div>Very truly yours,</div>
        <div className="font-semibold">{companyInfo?.name || ''}</div>
      </div>
    </div>
  );
}

// 식별 열(No.~승/하선, 9열) — 엑셀처럼 이 열들은 고정하고 그 뒤(급여일수~상병수당)만 가로
// 스크롤되게 한다. 폭을 픽셀로 고정해야 sticky left 오프셋을 미리 계산할 수 있다.
const FROZEN_COL_WIDTHS = [36, 88, 76, 88, 64, 104, 76, 76, 56];
const FROZEN_COL_LEFTS = FROZEN_COL_WIDTHS.reduce<number[]>((acc, w, i) => {
  acc.push(i === 0 ? 0 : acc[i - 1] + FROZEN_COL_WIDTHS[i - 1]);
  return acc;
}, []);
const FROZEN_TOTAL_WIDTH = FROZEN_COL_WIDTHS.reduce((s, w) => s + w, 0);
const frozenStyle = (i: number) => ({ position: 'sticky' as const, left: FROZEN_COL_LEFTS[i], width: FROZEN_COL_WIDTHS[i], minWidth: FROZEN_COL_WIDTHS[i], zIndex: 10 });
const frozenEdge = 'shadow-[2px_0_3px_-1px_rgba(0,0,0,0.2)]';

// "급여&수당" 탭(사용자 요청 2026-12-07) — KSS Line 실제 발행 청구서 엑셀의 "급여&수당" 시트를
// 그대로 재현한다. 선원(승선기록) 1건당 1행(승진 발령이 있으면 2행)으로, 엑셀과 동일한 열
// 순서를 쓴다. 열이 많아 폭이 넓으므로 가로 스크롤이 필요하다(스크롤바는 숨김 — no-scrollbar).
// 엑셀처럼 식별 열(선명~승/하선)은 고정해, 숫자 열을 옆으로 넘기면서 봐도 그 선원이 누군지
// 계속 보이게 한다(사용자 요청 2026-12-07).
function CrewSalaryDetailSheetView({ data }: { data: ManagementFeeInvoiceData }) {
  const { t } = useTranslation('ManagementFeeInvoiceViewPage');
  const shipsWithCrew = data.ships.filter(s => s.crew_salary_rows.length > 0);
  let rowNo = 0;

  // 스크롤바를 숨겨둔 테이블이라(no-scrollbar) 일반 마우스 휠로는 가로로 넘길 방법이 없다 —
  // 세로 휠 입력을 가로 스크롤로 바꿔줘서 휠만으로도 좌우로 넘길 수 있게 한다.
  const scrollRef = useRef<HTMLDivElement>(null);
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY;
      e.preventDefault();
    }
  };

  const grand = shipsWithCrew.flatMap(s => s.crew_salary_rows).reduce((acc, r) => ({
    bw: acc.bw + r.bw, ot: acc.ot + r.ot, oa: acc.oa + r.oa, fsa: acc.fsa + r.fsa, lp: acc.lp + r.lp,
    sa: acc.sa + r.sa, ccb: acc.ccb + r.ccb, fksu: acc.fksu + r.fksu, total_wage: acc.total_wage + r.total_wage,
    obp: acc.obp + r.obp, reemployment: acc.reemployment + r.reemployment, agency_fee: acc.agency_fee + r.agency_fee,
    kpi: acc.kpi + r.kpi, sd_fee: acc.sd_fee + r.sd_fee, dispatch_fee: acc.dispatch_fee + r.dispatch_fee,
    comms_fee: acc.comms_fee + r.comms_fee, sick_pay: acc.sick_pay + r.sick_pay,
  }), { bw: 0, ot: 0, oa: 0, fsa: 0, lp: 0, sa: 0, ccb: 0, fksu: 0, total_wage: 0, obp: 0, reemployment: 0, agency_fee: 0, kpi: 0, sd_fee: 0, dispatch_fee: 0, comms_fee: 0, sick_pay: 0 });

  return (
    <div className="bg-white border rounded-md p-4">
      <div className="text-center font-bold text-sm mb-3">{t('급여&수당 내역서')}</div>
      {shipsWithCrew.length === 0 ? (
        <div className="text-center py-6 text-sm text-gray-400">{t('급여 내역이 없습니다.')}</div>
      ) : (
        <div ref={scrollRef} onWheel={handleWheel} className="overflow-x-auto no-scrollbar">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={th} style={frozenStyle(0)}>No.</th>
                <th className={th} style={frozenStyle(1)}>{t('선명')}</th>
                <th className={th} style={frozenStyle(2)}>{t('사번')}</th>
                <th className={th} style={frozenStyle(3)}>{t('여권')}</th>
                <th className={th} style={frozenStyle(4)}>{t('직책')}</th>
                <th className={th} style={frozenStyle(5)}>{t('성명')}</th>
                <th className={th} style={frozenStyle(6)}>{t('승선일')}</th>
                <th className={th} style={frozenStyle(7)}>{t('하선일')}</th>
                <th className={`${th} ${frozenEdge}`} style={frozenStyle(8)}>{t('승/하선')}</th>
                <th className={th}>{t('급여일수')}</th>
                <th className={th}>{t('대리점비 계산일수')}</th>
                <th className={th}>B/W</th>
                <th className={th}>O/T</th>
                <th className={th}>O/A</th>
                <th className={th}>F/S/A</th>
                <th className={th}>L/P</th>
                <th className={th}>S/A</th>
                <th className={th}>C/C/B</th>
                <th className={th}>FKSU</th>
                <th className={`${th} bg-gray-200`}>{t('월급여')}</th>
                <th className={th}>OBP</th>
                <th className={th}>{t('재고용수당')}</th>
                <th className={th}>{t('대리점비')}</th>
                <th className={th}>KPI</th>
                <th className={th}>SD Fee</th>
                <th className={th}>{t('선발비')}</th>
                <th className={th}>{t('통신비')}</th>
                <th className={th}>{t('비고')}</th>
                <th className={th}>{t('선대')}</th>
                <th className={th}>{t('국적')}</th>
                <th className={th}>{t('상병수당')}</th>
              </tr>
            </thead>
            <tbody>
              {shipsWithCrew.map(ship => (
                <Fragment key={ship.ship_id}>
                  {ship.crew_salary_rows.map((r, i) => {
                    rowNo += 1;
                    return (
                      <tr key={`${ship.ship_id}::${r.crew_member_id}::${i}`}>
                        <td className={`${td} text-center bg-white`} style={frozenStyle(0)}>{rowNo}</td>
                        <td className={`${td} bg-white`} style={frozenStyle(1)}>{r.ship_name}</td>
                        <td className={`${td} bg-white`} style={frozenStyle(2)}>{r.owner_employee_number}</td>
                        <td className={`${td} bg-white`} style={frozenStyle(3)}>{r.passport_number}</td>
                        <td className={`${td} bg-white`} style={frozenStyle(4)}>{r.rank_label}</td>
                        <td className={`${td} bg-white`} style={frozenStyle(5)}>{r.crew_name}</td>
                        <td className={`${td} text-center bg-white`} style={frozenStyle(6)}>{r.embark_date}</td>
                        <td className={`${td} text-center bg-white`} style={frozenStyle(7)}>{r.disembark_date}</td>
                        <td className={`${td} text-center bg-white ${frozenEdge}`} style={frozenStyle(8)}>{r.on_off_flag}</td>
                        <td className={`${td} text-center`}>{r.salary_days || ''}</td>
                        <td className={`${td} text-center`}>{r.agency_calc_days || ''}</td>
                        <td className={tdRight}>{fmt2(r.bw)}</td>
                        <td className={tdRight}>{fmt2(r.ot)}</td>
                        <td className={tdRight}>{fmt2(r.oa)}</td>
                        <td className={tdRight}>{fmt2(r.fsa)}</td>
                        <td className={tdRight}>{fmt2(r.lp)}</td>
                        <td className={tdRight}>{fmt2(r.sa)}</td>
                        <td className={tdRight}>{fmt2(r.ccb)}</td>
                        <td className={tdRight}>{fmt2(r.fksu)}</td>
                        <td className={`${tdRight} font-semibold bg-gray-50`}>{fmt2(r.total_wage)}</td>
                        <td className={tdRight}>{fmt2(r.obp)}</td>
                        <td className={tdRight}>{fmt2(r.reemployment)}</td>
                        <td className={tdRight}>{fmt2(r.agency_fee)}</td>
                        <td className={tdRight}>{fmt2(r.kpi)}</td>
                        <td className={tdRight}>{fmt2(r.sd_fee)}</td>
                        <td className={tdRight}>{fmt2(r.dispatch_fee)}</td>
                        <td className={tdRight}>{fmt2(r.comms_fee)}</td>
                        <td className={td}>{r.remark}</td>
                        <td className={td}>{r.fleet_group}</td>
                        <td className={`${td} text-center`}>{r.nationality}</td>
                        <td className={tdRight}>{fmt2(r.sick_pay)}</td>
                      </tr>
                    );
                  })}
                </Fragment>
              ))}
              <tr className={totalRow}>
                <td className={`${td} bg-gray-50`} colSpan={9} style={{ position: 'sticky', left: 0, width: FROZEN_TOTAL_WIDTH, minWidth: FROZEN_TOTAL_WIDTH, zIndex: 10 }}>{t('전체 합계')}</td>
                <td className={td}></td>
                <td className={td}></td>
                <td className={tdRight}>{fmt2(grand.bw)}</td>
                <td className={tdRight}>{fmt2(grand.ot)}</td>
                <td className={tdRight}>{fmt2(grand.oa)}</td>
                <td className={tdRight}>{fmt2(grand.fsa)}</td>
                <td className={tdRight}>{fmt2(grand.lp)}</td>
                <td className={tdRight}>{fmt2(grand.sa)}</td>
                <td className={tdRight}>{fmt2(grand.ccb)}</td>
                <td className={tdRight}>{fmt2(grand.fksu)}</td>
                <td className={tdRight}>{fmt2(grand.total_wage)}</td>
                <td className={tdRight}>{fmt2(grand.obp)}</td>
                <td className={tdRight}>{fmt2(grand.reemployment)}</td>
                <td className={tdRight}>{fmt2(grand.agency_fee)}</td>
                <td className={tdRight}>{fmt2(grand.kpi)}</td>
                <td className={tdRight}>{fmt2(grand.sd_fee)}</td>
                <td className={tdRight}>{fmt2(grand.dispatch_fee)}</td>
                <td className={tdRight}>{fmt2(grand.comms_fee)}</td>
                <td className={td}></td>
                <td className={td}></td>
                <td className={td}></td>
                <td className={tdRight}>{fmt2(grand.sick_pay)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function DetailSheetView({ data }: { data: ManagementFeeInvoiceData }) {
  const { t } = useTranslation('ManagementFeeInvoiceViewPage');
  return (
    <div className="bg-white border rounded-md p-4">
      <div className="text-center font-bold text-sm mb-3">{t('비용 상세 내역서')}</div>
      <div className="overflow-x-auto no-scrollbar">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={th}></th>
              <th className={th}></th>
              {data.ships.map(s => <th key={s.ship_id} className={th}>{s.ship_name}</th>)}
              <th className={`${th} bg-gray-200`}>TOTAL</th>
            </tr>
          </thead>
          <tbody>
            {DETAIL_GROUPS.map(group => group.rows.map((row, ri) => {
              const values = data.ships.map(s => row.getValue(s));
              const total = values.reduce((s, v) => s + v, 0);
              return (
                <tr key={`${group.label}::${row.label}`}>
                  <td className={`${td} font-semibold`}>{ri === 0 ? group.label : ''}</td>
                  <td className={td}>{row.label}</td>
                  {values.map((v, i) => <td key={i} className={tdRight}>{fmt2(v)}</td>)}
                  <td className={`${tdRight} ${totalRow}`}>{fmt2(total)}</td>
                </tr>
              );
            }))}
            <tr className={totalRow}>
              <td className={td} colSpan={2}>{t('외화 총액')}</td>
              {data.ships.map(s => <td key={s.ship_id} className={tdRight}>{fmt2(s.usd_total)}</td>)}
              <td className={tdRight}>{fmt2(data.grand_total_usd)}</td>
            </tr>
            <tr className={totalRow}>
              <td className={td} colSpan={2}>{t('원화 총액')}</td>
              {data.ships.map(s => <td key={s.ship_id} className={tdRight}>{fmt(s.krw_total)}</td>)}
              <td className={tdRight}>{fmt(data.grand_total_krw)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ActualCostSheetView({
  data, actualCostEntriesByShip,
}: {
  data: ManagementFeeInvoiceData;
  actualCostEntriesByShip: Record<string, ManagementFeeLedgerActualCostEntry[]>;
}) {
  const { t } = useTranslation('ManagementFeeInvoiceViewPage');
  const headerLabels = [t('선박'), t('비용'), t('화폐단위'), t('개별 금액'), t('개수/인원'), t('금액(USD)'), t('비고')];
  const rows = data.ships.flatMap(ship => (actualCostEntriesByShip[ship.ship_id] || []).map(e => ({ ship, e })));

  return (
    <div className="bg-white border rounded-md p-4">
      <div className="text-center font-bold text-sm mb-3">{t('승/하선 비용내역서')}</div>
      {rows.length === 0 ? (
        <div className="text-center py-6 text-sm text-gray-400">{t('실비 기록이 없습니다.')}</div>
      ) : (
        <div className="overflow-x-auto no-scrollbar">
          <table className="w-full border-collapse">
            <thead>
              <tr>{headerLabels.map(label => <th key={label} className={th}>{label}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map(({ ship, e }, idx) => (
                <tr key={`${ship.ship_id}::${idx}`}>
                  <td className={td}>{ship.ship_name}</td>
                  <td className={td}>{e.fee_item_name}</td>
                  <td className={`${td} text-center`}>{e.currency}</td>
                  <td className={tdRight}>{e.unit_price != null ? fmt(e.unit_price) : ''}</td>
                  <td className={`${td} text-center`}>{e.quantity ?? ''}</td>
                  <td className={`${tdRight} font-semibold`}>{fmt2(e.amount_usd)}</td>
                  <td className={td}>{e.remark || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
