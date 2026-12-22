import { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { FileSpreadsheet, FileText, Calculator, Sparkles, Plus, Link2 } from 'lucide-react';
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

// 청구서 목록에서 청구서를 클릭하면 오는 화면 — 선주에게 발행된(published) 청구서 템플릿으로
// 렌더링한다(KSS Line 전용 하드코딩 화면은 모든 선주가 템플릿을 거치는 표준 흐름으로 전환하며
// 삭제함, 사용자 요청 2026-12-22). 선주에게 아직 템플릿이 없으면 만들러 가는 안내만 보여준다.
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
          invoiceTemplateService.getAssignedTemplateForOwner(ownerId),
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
    if (!data || !settings || !template) return;
    if (!data.krw_rate_to_usd) { toast({ title: t('환율 관리에서 이 달의 KRW 환율을 먼저 입력하세요.'), variant: 'destructive' }); return; }
    setExporting(true);
    try {
      const usdAccount = bankAccounts.find(a => a.id === settings.usd_bank_account_id) || null;
      const krwAccount = bankAccounts.find(a => a.id === settings.krw_bank_account_id) || null;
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
          {template && (
            <Button size="sm" className="gap-1.5 h-8" onClick={handleExport} disabled={exporting || !data.krw_rate_to_usd}>
              <FileSpreadsheet className="h-4 w-4" />{exporting ? t('생성 중...') : t('엑셀 다운로드')}
            </Button>
          )}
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
        <NoTemplateEmptyState ownerId={ownerId} ownerName={data.owner_name} />
      )}
    </div>
  );
}

// 이 선주에게 배정된 청구서 템플릿이 아직 없을 때 — 조용히 엉뚱한 양식을 보여주는 대신, 바로
// 배정하거나 만들러 갈 수 있게 안내한다(사용자 요청 2026-12-22, "템플릿 엔진을 모든 선주의
// 표준 흐름에 통합" — 선주마다 청구서 구조가 완전히 다르므로 템플릿 없이 보여줄 "기본값"은
// 없다). 템플릿이 선주에 묶이지 않는 재사용 가능한 양식으로 바뀌었으므로(같은 날 추가 요청
// — "하나마린 청구서라 하더라도 KSS 템플릿으로 만들 수 있도록"), 이미 있는 템플릿을 배정하는
// 것이 우선 동선이고 새로 만드는 건 보조 동선이다.
function NoTemplateEmptyState({ ownerId, ownerName }: { ownerId: string; ownerName: string }) {
  const { t } = useTranslation('ManagementFeeInvoiceViewPage');
  const { openNewTab } = useTabContext();
  return (
    <div className="bg-white border border-dashed rounded-md p-10 text-center space-y-3">
      <FileText className="w-8 h-8 text-gray-300 mx-auto" />
      <p className="text-sm text-gray-600">{t('{{owner}}에게 배정된 청구서 템플릿이 아직 없습니다.', { owner: ownerName })}</p>
      <p className="text-xs text-gray-400">{t('기존 템플릿을 배정하거나 새로 만들어야 이 청구서를 선주 양식대로 볼 수 있습니다.')}</p>
      <div className="flex items-center justify-center gap-2 pt-2">
        <Button size="sm" className="gap-1.5" onClick={() => openNewTab(`/invoice-document-templates?tab=assign&owner=${ownerId}`, t('청구서 템플릿 관리'))}>
          <Link2 className="h-4 w-4" />{t('템플릿 배정하기')}
        </Button>
        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => openNewTab(`/invoice-document-templates/ai-draft`, t('청구서 양식 AI 초안'))}>
          <Sparkles className="h-4 w-4" />{t('AI로 초안 만들기')}
        </Button>
        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => openNewTab(`/invoice-document-templates/new`, t('청구서 템플릿 만들기'))}>
          <Plus className="h-4 w-4" />{t('직접 만들기')}
        </Button>
      </div>
    </div>
  );
}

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
              rows={renderRowTableSection(sortFieldsByDisplayOrder(section.fields), data.ships, 'ship_summary', data.year_month)}
              shipCount={data.ships.length}
            />
          ) : section.row_context === 'crew_salary_row' ? (
            <InvoiceTemplateRendererSection
              section={section}
              contexts={salaryContexts}
              groupKeyOf={(r: ManagementFeeInvoiceCrewSalaryRow) => r.ship_name}
              emptyLabel="급여 내역이 없습니다."
              periodLabel={data.year_month}
            />
          ) : section.row_context === 'ship_totals' ? (
            <InvoiceTemplateRendererSection
              section={section}
              contexts={data.ships}
              columnLabelOf={s => s.ship_name}
              emptyLabel="데이터가 없습니다."
              periodLabel={data.year_month}
            />
          ) : section.row_context === 'actual_cost_entry' ? (
            <InvoiceTemplateRendererSection section={section} contexts={actualCostContexts} emptyLabel="실비 기록이 없습니다." periodLabel={data.year_month} />
          ) : section.row_context === 'fleet_group' ? (
            <InvoiceTemplateRendererSection section={section} contexts={fleetGroupContexts} emptyLabel="선박이 없습니다." periodLabel={data.year_month} />
          ) : (
            <InvoiceTemplateRendererSection section={section} contexts={data.ships} emptyLabel="데이터가 없습니다." periodLabel={data.year_month} />
          )}
        </TabsContent>
      ))}
    </Tabs>
  );
}
