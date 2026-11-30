import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import en from '@/i18n/locales/pages/ShipAiRegisterPage/en.json';
import { ArrowLeft, Search, Ship as ShipIcon, Sparkles, AlertTriangle, Loader2, FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useTabContext } from '@/contexts/TabContext';
import { usePermissions } from '@/hooks/usePermissions';
import { supabase } from '@/lib/supabase';
import { getShipTypes } from '@/services/ship-classification.service';
import { getActiveShipFlags } from '@/services/ship-flag.service';
import type { ShipType } from '@/types/ship-classification';
import type { ShipFlag } from '@/types/ship-flag';
import { saveAiShipPrefill, type AiShipSearchCandidate, type AiShipDetail, type AiShipPrefillPayload } from '@/lib/ai-ship-prefill';

i18n.addResourceBundle('en', 'ShipAiRegisterPage', en, true, true);

type Step = 'search' | 'candidates' | 'review';

// 선종/선적국 매칭 Select에서 "카탈로그로 바꾸지 않고 검색된 원문 그대로 유지" 선택지.
const KEEP_RAW_SHIP_TYPE = '__keep_raw_ship_type__';
const KEEP_RAW_FLAG = '__keep_raw_flag__';

function Field({ label, value }: { label: string; value: string | number }) {
  const empty = value === '' || value === 0;
  return (
    <div className="flex items-center gap-2 py-1">
      <span className="text-xs text-gray-500 w-32 shrink-0">{label}</span>
      <span className={`text-sm ${empty ? 'text-amber-600' : 'text-gray-900 font-medium'}`}>
        {empty ? '(미확인)' : value}
      </span>
    </div>
  );
}

export default function ShipAiRegisterPage() {
  const { t } = useTranslation('ShipAiRegisterPage');
  const { toast } = useToast();
  const navigate = useNavigate();
  const { activeTabId, closeTab, openNewTab } = useTabContext();
  const permissions = usePermissions('ships');

  const [step, setStep] = useState<Step>('search');
  const [shipName, setShipName] = useState('');
  const [searching, setSearching] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<AiShipSearchCandidate[]>([]);
  const [detail, setDetail] = useState<AiShipDetail | null>(null);

  const [shipTypes, setShipTypes] = useState<ShipType[]>([]);
  const [shipFlags, setShipFlags] = useState<ShipFlag[]>([]);
  const [shipTypeChoice, setShipTypeChoice] = useState('');
  const [flagChoice, setFlagChoice] = useState('');

  const finish = () => {
    if (activeTabId) closeTab(activeTabId);
    else navigate('/ships');
  };

  if (!permissions.loading && !permissions.canCreate) {
    navigate('/ships');
    return null;
  }

  const handleSearch = async () => {
    if (!shipName.trim()) return;
    setSearching(true);
    setError(null);
    try {
      const { data: res, error: fnError } = await supabase.functions.invoke('search-ship-info', {
        body: { action: 'search', shipName: shipName.trim() },
      });
      if (fnError) throw fnError;
      if (res?.error) throw new Error(res.error);
      const result = res?.data as { candidates: AiShipSearchCandidate[] };
      if (!result.candidates || result.candidates.length === 0) {
        setError(t('검색 결과가 없습니다. 선박명을 다시 확인해보세요.'));
        return;
      }
      setCandidates(result.candidates);
      setStep('candidates');
    } catch (e) {
      console.error(e);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSearching(false);
    }
  };

  const handleSelectCandidate = async (candidate: AiShipSearchCandidate) => {
    setLoadingDetail(true);
    setError(null);
    try {
      const [types, flags] = await Promise.all([getShipTypes(), getActiveShipFlags()]);
      setShipTypes(types);
      setShipFlags(flags);
      const { data: res, error: fnError } = await supabase.functions.invoke('search-ship-info', {
        body: {
          action: 'detail',
          shipName: candidate.name,
          imoNumber: candidate.imo_number,
          shipTypeCatalog: types.map(st => st.name),
          shipFlagCatalog: flags.map(f => ({ code: f.code, name: f.name_en })),
        },
      });
      if (fnError) throw fnError;
      if (res?.error) throw new Error(res.error);
      const result = res?.data as AiShipDetail;
      setDetail(result);
      const typeNames = new Set(types.map(st => st.name));
      setShipTypeChoice(result.matched_ship_type && typeNames.has(result.matched_ship_type) ? result.matched_ship_type : KEEP_RAW_SHIP_TYPE);
      const flagCodes = new Set(flags.map(f => f.code));
      setFlagChoice(result.matched_flag_code && flagCodes.has(result.matched_flag_code) ? result.matched_flag_code : KEEP_RAW_FLAG);
      setStep('review');
    } catch (e) {
      console.error(e);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleApprove = () => {
    if (!detail) return;
    const num = (n: number) => (n ? String(n) : '');
    const payload: AiShipPrefillPayload = {
      name: detail.name,
      imo_number: detail.imo_number,
      call_sign: detail.call_sign,
      mmsi: detail.mmsi,
      flag: flagChoice === KEEP_RAW_FLAG ? '' : flagChoice,
      ship_type: shipTypeChoice === KEEP_RAW_SHIP_TYPE ? '' : shipTypeChoice,
      gross_tonnage: num(detail.gross_tonnage),
      dwt: num(detail.dwt),
      gt: num(detail.gross_tonnage),
      built_year: num(detail.built_year),
      builder: detail.builder,
      shipyard: detail.shipyard,
      classification_society: detail.classification_society,
      port_of_registry: detail.port_of_registry,
      engine_type: detail.engine_type,
      engine_power: num(detail.engine_power),
      speed_max: num(detail.speed_max),
      speed_service: num(detail.speed_service),
      length_overall: num(detail.length_overall),
      breadth: num(detail.breadth),
      depth: num(detail.depth),
      draft: num(detail.draft),
      crew_capacity: num(detail.crew_capacity),
      real_world_owner_or_manager: detail.real_world_owner_or_manager,
      notes_for_reviewer: detail.notes_for_reviewer,
    };
    saveAiShipPrefill(payload);
    toast({ title: t('선박 등록 화면으로 이동합니다'), description: t('검색된 내용이 채워진 상태로 열립니다. 저장 전 다시 한 번 확인하세요.') });
    openNewTab('/ships?mode=new', t('선박 등록'), true);
  };

  return (
    <div className="max-w-3xl mx-auto px-4 py-6">
      <div className="mb-6 flex items-center gap-3">
        <Button variant="ghost" size="icon" onClick={finish}><ArrowLeft className="w-5 h-5" /></Button>
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2"><Sparkles className="w-5 h-5 text-blue-600" />{t('AI로 선박 등록')}</h1>
          <p className="text-sm text-muted-foreground">{t('선박명으로 공개 선박정보를 검색해 등록 기초자료를 미리 채워줍니다.')}</p>
        </div>
      </div>

      {step === 'search' && (
        <Card>
          <CardHeader><CardTitle className="text-base">{t('선박명 검색')}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="flex gap-2">
              <Input
                value={shipName}
                onChange={e => { setShipName(e.target.value); setError(null); }}
                placeholder={t('예: SILVER HANA')}
                disabled={searching}
                onKeyDown={e => { if (e.key === 'Enter') handleSearch(); }}
              />
              <Button onClick={handleSearch} disabled={!shipName.trim() || searching} className="gap-2 shrink-0">
                {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                {searching ? t('검색 중... (1~2분 정도 걸릴 수 있습니다)') : t('검색')}
              </Button>
            </div>
            {error && (
              <div className="flex items-start gap-2 text-sm text-red-600 bg-red-50 border border-red-200 rounded-md p-3">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {step === 'candidates' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm text-gray-600">{t('"{{name}}" 검색 결과 — 실제 등록하려는 선박을 선택하세요.', { name: shipName })}</p>
            <Button variant="outline" size="sm" onClick={() => { setStep('search'); setCandidates([]); }}>{t('다시 검색')}</Button>
          </div>
          {error && (
            <div className="flex items-start gap-2 text-sm text-red-600 bg-red-50 border border-red-200 rounded-md p-3">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {candidates.map((c, i) => (
            <Card key={i} className="hover:border-blue-300 transition-colors">
              <CardContent className="py-4 flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="font-semibold text-gray-900 flex items-center gap-2">
                    <ShipIcon className="w-4 h-4 text-gray-400" />{c.name}
                    {c.imo_number && <span className="text-xs text-gray-400 font-normal">IMO {c.imo_number}</span>}
                  </div>
                  <div className="text-xs text-gray-500">
                    {[c.ship_type, c.flag, c.built_year ? `${c.built_year}${t('년 건조')}` : '', c.gross_tonnage ? `${c.gross_tonnage.toLocaleString()} GT` : '', c.dwt ? `${c.dwt.toLocaleString()} DWT` : ''].filter(Boolean).join(' · ')}
                  </div>
                  {c.owner_or_manager && <div className="text-xs text-gray-400">{t('선주/관리사')}: {c.owner_or_manager}</div>}
                  <div className="text-[11px] text-gray-300">{c.source_note}</div>
                </div>
                <Button size="sm" onClick={() => handleSelectCandidate(c)} disabled={loadingDetail} className="shrink-0 gap-1.5">
                  {loadingDetail ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                  {t('이 선박 선택')}
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {step === 'review' && detail && (
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-3 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-3">
            <span>{t('AI가 공개 정보로 조사한 내용입니다. 출처마다 값이 다를 수 있으니 등록 전 꼭 확인하세요.')}</span>
            <Button variant="outline" size="sm" className="h-7 text-xs shrink-0 bg-white" onClick={() => { setStep('candidates'); setDetail(null); }}>
              {t('목록으로')}
            </Button>
          </div>

          <Card>
            <CardHeader><CardTitle className="text-sm">{t('기본 정보')}</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-2 gap-x-6">
              <Field label={t('선박명')} value={detail.name} />
              <Field label="IMO" value={detail.imo_number} />
              <Field label={t('호출부호')} value={detail.call_sign} />
              <Field label="MMSI" value={detail.mmsi} />
              <Field label={t('건조년도')} value={detail.built_year} />
              <Field label={t('선적항')} value={detail.port_of_registry} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-sm">{t('선종 / 선적국')}</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <p className="text-xs text-gray-500">{t('검색된 선종 원문')}: {detail.ship_type || '-'}</p>
                <Select value={shipTypeChoice} onValueChange={setShipTypeChoice}>
                  <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={KEEP_RAW_SHIP_TYPE} className="text-sm">{t('카탈로그에 없음(등록 화면에서 직접 선택)')}</SelectItem>
                    {shipTypes.map(st => <SelectItem key={st.id} value={st.name} className="text-sm">{st.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                {shipTypeChoice === KEEP_RAW_SHIP_TYPE && detail.ship_type && (
                  <p className="text-[11px] text-amber-600">{t('선종이 카탈로그에 없습니다. 기존 선종으로 고르거나, 등록 화면에서 직접 선택하세요.')}</p>
                )}
              </div>
              <div className="space-y-1.5">
                <p className="text-xs text-gray-500">{t('검색된 선적국 원문')}: {detail.flag || '-'}</p>
                <Select value={flagChoice} onValueChange={setFlagChoice}>
                  <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={KEEP_RAW_FLAG} className="text-sm">{t('카탈로그에 없음(등록 화면에서 직접 선택)')}</SelectItem>
                    {shipFlags.map(f => <SelectItem key={f.id} value={f.code} className="text-sm">{f.name_ko} ({f.code})</SelectItem>)}
                  </SelectContent>
                </Select>
                {flagChoice === KEEP_RAW_FLAG && detail.flag && (
                  <p className="text-[11px] text-amber-600">{t('선적국이 카탈로그에 없습니다. 기존 선적국으로 고르거나, 등록 화면에서 직접 선택하세요.')}</p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-sm">{t('톤수 / 건조')}</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-2 gap-x-6">
              <Field label={t('총톤수(GT)')} value={detail.gross_tonnage} />
              <Field label="DWT" value={detail.dwt} />
              <Field label={t('건조사')} value={detail.builder} />
              <Field label={t('조선소')} value={detail.shipyard} />
              <Field label={t('선급')} value={detail.classification_society} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-sm">{t('엔진 / 제원')}</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-2 gap-x-6">
              <Field label={t('엔진 종류')} value={detail.engine_type} />
              <Field label={t('엔진 출력(kW)')} value={detail.engine_power} />
              <Field label={t('최대 속력(kn)')} value={detail.speed_max} />
              <Field label={t('항해 속력(kn)')} value={detail.speed_service} />
              <Field label={t('전장(m)')} value={detail.length_overall} />
              <Field label={t('선폭(m)')} value={detail.breadth} />
              <Field label={t('형심(m)')} value={detail.depth} />
              <Field label={t('흘수(m)')} value={detail.draft} />
              <Field label={t('선원 정원')} value={detail.crew_capacity} />
            </CardContent>
          </Card>

          {detail.real_world_owner_or_manager && (
            <div className="flex items-start gap-2 text-xs text-blue-700 bg-blue-50 border border-blue-200 rounded-md p-3">
              <FileText className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span>{t('공개 정보상 실제 선주사/선박관리사')}: {detail.real_world_owner_or_manager} — {t('우리 시스템의 선주사와 자동으로 연결되지 않으니, 등록 화면에서 선주사를 직접 선택하세요.')}</span>
            </div>
          )}

          {detail.notes_for_reviewer.length > 0 && (
            <Card className="border-amber-300 overflow-hidden">
              <CardHeader className="bg-amber-50/60">
                <CardTitle className="text-sm flex items-center gap-1.5 text-amber-700"><FileText className="w-4 h-4" />{t('비고 (AI가 남긴 검토 참고사항)')}</CardTitle>
              </CardHeader>
              <CardContent className="pt-4">
                <ul className="space-y-2">
                  {detail.notes_for_reviewer.map((item, i) => (
                    <li key={i} className="flex gap-3 text-sm text-amber-900">
                      <span className="shrink-0 mt-0.5 w-5 h-5 rounded-full bg-amber-100 text-amber-700 text-[11px] font-bold flex items-center justify-center">{i + 1}</span>
                      <span className="leading-relaxed pt-px">{item}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => { setStep('search'); setDetail(null); setCandidates([]); setShipName(''); }}>{t('처음부터 다시')}</Button>
            <Button onClick={handleApprove} className="gap-2"><Sparkles className="w-4 h-4" />{t('승인 — 선박 등록 화면으로 진행')}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
