import { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import en from '@/i18n/locales/components/CrewDetailPanel/en.json';
import { Save, Upload, User, X, Plus, Trash2, FileText, FileSpreadsheet, Edit2, Star, Stethoscope, Sparkles, Loader2, Printer, FileDown, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Pagination, PaginationContent, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from '@/components/ui/pagination';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogCancel } from '@/components/ui/alert-dialog';
import { supabase } from '@/lib/supabase';
import { getFileUrl } from '@/lib/upload';
import { crewService } from '@/services/crew.service';
import { getCurrentUser } from '@/lib/store';
import { sortRanksByDisplayOrder } from '@/lib/rank-order';
import { crewDisplayName } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import { useTabContext } from '@/contexts/TabContext';
import { rotationService, type CrewReservation } from '@/services/rotation.service';
import { getNationalities } from '@/services/nationality.service';
import { getCertificateTypes, getAllNationalityValidityOverrides } from '@/services/certificate-type.service';
import { getCertificateCategories } from '@/services/certificate-category.service';
import type { Nationality } from '@/types/nationality';
import type { CertificateType, CertificateNationalityValidity } from '@/types/certificate-type';
import type { CertificateCategory } from '@/types/certificate-category';
import SeaServiceDialog from '@/components/crew/SeaServiceDialog';
import SeaServiceEvaluationDialog from '@/components/crew/SeaServiceEvaluationDialog';
import SeaServiceMedicalDialog from '@/components/crew/SeaServiceMedicalDialog';
import EvaluationDialog from '@/components/crew/EvaluationDialog';
import { getEvaluations, deleteEvaluation } from '@/services/evaluation.service';
import type { CrewEvaluationWithDetails } from '@/types/evaluation';
import TrainingRecordDialog from '@/components/crew/TrainingRecordDialog';
import MedicalRecordDialog from '@/components/crew/MedicalRecordDialog';
import SalaryRecordDialog from '@/components/crew/SalaryRecordDialog';
import CrewInterviewDialog from '@/components/crew/CrewInterviewDialog';
import CrewResumeDialog from '@/components/crew/CrewResumeDialog';
import { exportCrewResumeToExcel } from '@/utils/crew-resume-export';
import {
  getSeaServiceRecords, deleteSeaServiceRecord, addSeaServiceRecord, updateSeaServiceRecord,
  getTrainingRecords, deleteTrainingRecord,
  getMedicalRecords, deleteMedicalRecord,
  getCrewSalaryRecords, deleteCrewSalaryRecord,
  getCrewInterviewLogs, deleteCrewInterviewLog,
} from '@/services/crew-extended.service';
import { consumeAiCrewPrefill, notesForCategory, type AiCrewPrefillPayload, type PendingSeaServiceRecord, type ReviewerNote } from '@/lib/ai-crew-prefill';
import { getSignOffReasons } from '@/services/sign-off-reason.service';
import { getShips } from '@/services/ship.service';
import { getCompanies } from '@/services/company.service';
import { getFleets } from '@/services/fleet.service';
import { getCompanyInfo } from '@/services/company-info.service';
import type { Ship, Company, Fleet } from '@/types/models';
import type { SignOffReason } from '@/types/sign-off-reason';
import type { SeaServiceRecord, TrainingRecord, MedicalRecord, CrewSalaryRecord, CrewInterviewLog, CrewInterviewLogWithDetails } from '@/types/crew-extended';
import { crewPayrollService } from '@/services/crew-payroll.service';
import type { CrewPayrollHistoryRow, CrewPayslipWithDetails } from '@/types/crew-payroll';
import CrewPayslipDetailView from '@/components/crew-payroll/CrewPayslipDetailView';
import { sickPayService } from '@/services/sick-pay.service';
import type { CrewSickPayHistoryRow } from '@/types/sick-pay';
import { getCrewAiEvaluations, getCrewAiEvaluationResult, saveCrewAiEvaluation, type CrewAiEvaluationLog, type CrewFitEvaluation } from '@/services/crew-ai-evaluation.service';
import { getContracts } from '@/services/contract.service';
import type { CrewContractWithDetails } from '@/types/contract';
import { generateAiCrewEvaluationDocx, aiCrewEvaluationDocxFileName } from '@/lib/ai-crew-evaluation-docx';
import { downloadBlob } from '@/lib/download-blob';

i18n.addResourceBundle('en', 'CrewDetailPanel', en, true, true);

const REC_LABELS: Record<string, string> = { highly_recommend: '강력 추천', recommend: '추천', neutral: '보통', not_recommend: '비추천' };
// AI 선원 평가(overall_recommendation)용 — 고과(REC_LABELS)와 값 체계가 달라(caution 포함) 별도로 둔다.
const AI_REC_LABELS: Record<string, { label: string; color: string }> = {
  highly_recommend: { label: '강력 추천', color: 'bg-green-100 text-green-700' },
  recommend: { label: '추천', color: 'bg-blue-100 text-blue-700' },
  neutral: { label: '보통', color: 'bg-gray-100 text-gray-700' },
  caution: { label: '신중 검토 필요', color: 'bg-amber-100 text-amber-700' },
};
const HEALTH_RISK_LABELS: Record<string, { label: string; color: string }> = {
  low: { label: '낮음', color: 'bg-green-100 text-green-700' },
  medium: { label: '보통', color: 'bg-amber-100 text-amber-700' },
  high: { label: '높음', color: 'bg-red-100 text-red-700' },
};
const CERT_STATUS_LABELS: Record<string, { label: string; color: string }> = {
  valid: { label: '유효', color: 'bg-green-100 text-green-700' },
  expiring_soon: { label: '만료 임박', color: 'bg-amber-100 text-amber-700' },
  expired: { label: '만료', color: 'bg-red-100 text-red-700' },
  unknown: { label: '확인 필요', color: 'bg-gray-100 text-gray-700' },
};

// 계약 탭(사용자 요청 2026-12-04) — ContractManagementPage.tsx의 TYPE_LABELS와 동일한 값.
const CONTRACT_TYPE_LABELS: Record<string, string> = { initial: '최초', renewal: '연장', extension: '연장', transfer: '이적' };
const CONTRACT_STATUS_LABELS: Record<string, { label: string; color: string }> = {
  draft: { label: '결재대기', color: 'bg-amber-100 text-amber-700' },
  active: { label: '승인됨', color: 'bg-green-100 text-green-700' },
  completed: { label: '완료', color: 'bg-gray-100 text-gray-600' },
  terminated: { label: '해지', color: 'bg-red-100 text-red-700' },
  renewed: { label: '갱신됨', color: 'bg-blue-100 text-blue-700' },
};

// AI 평가 문구 안의 마크다운 굵게(**텍스트**) 표시를 하이라이트로 렌더링(사용자 요청,
// 2026-12-03) — 빠르게 훑어봐도 핵심 위험신호/결론이 눈에 띄도록.
function Highlighted({ text }: { text: string }) {
  if (!text) return null;
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith('**') && part.endsWith('**') ? (
          <mark key={i} className="bg-yellow-100 text-amber-900 font-semibold px-0.5 rounded-sm">{part.slice(2, -2)}</mark>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </>
  );
}

interface EmergencyContact {
  name: string;
  relationship: string;
  phone: string;
  note?: string;
}

interface Certificate {
  name: string;
  number?: string;
  issued_date?: string;
  expiry_date?: string;
  issuing_authority?: string;
  no_expiry?: boolean;
  file_path?: string;
  file_name?: string;
}

interface Rank {
  id: string;
  name: string;
  rank_code: string;
  rank_category: 'officer' | 'rating';
}

interface CrewDetailPanelProps {
  id?: string;
  onBack: () => void;
  // viaAi: true면 이력서 AI 추출로 등록한 신규 선원 — CrewDetailPage가 선원 상세 화면 대신
  // 선원 목록의 "등록" 탭으로 보내서 방금 등록된 선원을 목록에서 바로 확인할 수 있게 한다.
  onSaved: (id: string, opts?: { viaAi?: boolean }) => void;
  embedded?: boolean;
}

const RELATIONSHIPS = ['배우자', '부', '모', '자', '녀', '형', '제', '자매', '친구', '기타'];
const BLOOD_TYPES = ['A+','A-','B+','B-','AB+','AB-','O+','O-'];
// 이력서 AI 추출 결과의 비상연락처 관계는 영문 자유 텍스트(Wife, Father 등)라 RELATIONSHIPS의
// 고정 Select 값과 안 맞는다 — 흔한 영문 표현만 매핑하고 나머지는 "기타"로, 원문은 비고에 남긴다.
const RELATIONSHIP_ALIASES: Record<string, string> = {
  wife: '배우자', husband: '배우자', spouse: '배우자',
  father: '부', mother: '모', son: '자', daughter: '녀',
  brother: '형', sister: '자매', friend: '친구',
};
function mapAiRelationship(raw: string): string {
  if (!raw) return '';
  if (RELATIONSHIPS.includes(raw)) return raw;
  return RELATIONSHIP_ALIASES[raw.trim().toLowerCase()] || '기타';
}
const SHOE_SIZES = ['235','240','245','250','255','260','265','270','275','280','285','290','295','300'];
const COVERALL_SIZES = ['XS','S','M','L','XL','XXL','XXXL'];
const RELIGIONS = ['기독교', '천주교', '불교', '이슬람', '힌두교', '무교', '기타'];
const MARITAL_STATUSES = [
  { value: 'single', label: '미혼' },
  { value: 'married', label: '기혼' },
  { value: 'divorced', label: '이혼' },
  { value: 'widowed', label: '사별' },
];
const ENGLISH_LEVELS = [
  { value: 'beginner', label: '초급' },
  { value: 'intermediate', label: '중급' },
  { value: 'advanced', label: '고급' },
  { value: 'excellent', label: '유창' },
];

const EMPTY_FORM = {
  name: '', name_english: '', name_chinese: '',
  rank_id: '', nationality: '', date_of_birth: '', desired_embark_date: '',
  contact_phone: '', contact_email: '', photo_url: '',
  height: '', weight: '', blood_type: 'none',
  shoe_size: '', coverall_size: '', clothing_size: '',
  eye_color: '', place_of_birth: '', religion: '', education: '',
  smoking: 'none', drinking: 'none',
  marital_status: 'none', children_sons: '', children_daughters: '',
  english_read_write: 'none', english_speak_listen: 'none',
  other_languages: '', job_ability: '', motivation: '',
  previous_illness: '',
  drug_test_date: '', drug_test_result: 'none',
  physical_exam_date: '', physical_exam_result: 'none',
  yellow_fever_vaccination: 'none', yellow_fever_date: '',
  passport_number: '', passport_expiry: '',
  seaman_book_number: '', seaman_book_expiry: '',
  seaman_book_flag_number: '', seaman_book_flag_expiry: '',
  sid: '', owner_employee_number: '',
};

function calculateAge(dateOfBirth: string): number {
  const today = new Date();
  const birthDate = new Date(dateOfBirth);
  let age = today.getFullYear() - birthDate.getFullYear();
  const m = today.getMonth() - birthDate.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) age--;
  return age;
}

// 체질량지수(BMI) = 몸무게(kg) / 키(m)^2 — 키/몸무게 입력에서 자동 계산되는 참고용 수치.
function calculateBMI(heightCm: string, weightKg: string): string | null {
  const h = parseFloat(heightCm);
  const w = parseFloat(weightKg);
  if (!h || !w) return null;
  const heightM = h / 100;
  return (w / (heightM * heightM)).toFixed(1);
}

// 기본정보 탭의 라벨+입력란을 한 줄로 붙여서 줄 수를 줄인다 — 예전엔 라벨이 입력란 위에 쌓여
// 필드 하나당 두 줄을 차지했다.
function FieldRow({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <Label className="text-xs shrink-0 whitespace-nowrap w-32 text-right">{label}</Label>
      {children}
    </div>
  );
}

// 증서 탭의 카테고리 구분(뱃지 + 가로선)과 같은 모양 — 기본정보 탭의 섹션 구분에도 동일하게 쓴다.
function SectionDivider({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 pt-1">
      <Badge variant="outline" className="text-xs font-semibold">{children}</Badge>
      <div className="flex-1 border-t border-gray-200" />
    </div>
  );
}

// 그 탭(섹션)에 해당하는 AI 비고만 탭 맨 아래에 붙여서 보여준다 — 탭을 옮기면 그 탭에 맞는
// 비고로 바뀐다(전체 탭에 똑같은 비고가 따라다니지 않도록).
function TabNotesList({ items }: { items: string[] }) {
  const { t } = useTranslation('CrewDetailPanel');
  if (items.length === 0) return null;
  return (
    <div className="mt-3 bg-amber-50 border border-amber-200 rounded-md px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 mb-1.5">
        <FileText className="w-3.5 h-3.5" />{t('AI 비고')}
      </div>
      <ul className="space-y-1.5">
        {items.map((item, i) => (
          <li key={i} className="flex gap-2 text-xs text-amber-900">
            <span className="shrink-0 mt-0.5 w-4 h-4 rounded-full bg-amber-100 text-amber-700 text-[10px] font-bold flex items-center justify-center">{i + 1}</span>
            <span className="leading-relaxed">{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// 인덱스카드의 종이 탭처럼 보이도록 — 선택된 탭은 아래 카드 본문과 같은 흰색이라 경계선이
// 사라져 하나로 이어진 것처럼 보이고, 나머지는 회색으로 뒤에 접혀 있는 것처럼 보인다.
const CARD_TAB_CLASS =
  'text-xs px-2.5 rounded-t-md rounded-b-none border border-gray-300 border-b-gray-300 bg-gray-100 text-gray-500 -mb-px ' +
  'hover:bg-gray-50 hover:text-gray-700 ' +
  'data-[state=active]:bg-white data-[state=active]:text-gray-900 data-[state=active]:border-b-white data-[state=active]:shadow-[0_-1px_3px_rgba(0,0,0,0.06)] data-[state=active]:z-10';

export function CrewDetailPanel({ id, onBack, onSaved, embedded = false }: CrewDetailPanelProps) {
  const { t, i18n } = useTranslation('CrewDetailPanel');
  const { toast } = useToast();
  const { activeTabId, updateTab, tabs, openNewTab } = useTabContext();
  const panelRef = useRef<HTMLDivElement>(null);

  const scrollToTop = useCallback(() => {
    if (!panelRef.current) return;
    let el: Element | null = panelRef.current.parentElement;
    while (el) {
      const s = window.getComputedStyle(el);
      if (s.overflowY === 'auto' || s.overflowY === 'scroll') {
        (el as HTMLElement).scrollTop = 0;
        break;
      }
      el = el.parentElement;
    }
  }, []);

  useEffect(() => { scrollToTop(); }, [scrollToTop]);

  const isNew = !id;
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [ranks, setRanks] = useState<Rank[]>([]);
  const [nationalities, setNationalities] = useState<Nationality[]>([]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [photoModalOpen, setPhotoModalOpen] = useState(false);
  const [resumeDialogOpen, setResumeDialogOpen] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [certificateTypes, setCertificateTypes] = useState<CertificateType[]>([]);
  const [certificateCategories, setCertificateCategories] = useState<CertificateCategory[]>([]);
  const [signOffReasons, setSignOffReasons] = useState<SignOffReason[]>([]);
  // 이력서 승선 경력의 선박명이 우리가 관리하는 선박과 일치하면, 그 선박의 선주/플릿을
  // 역추적해 "당사 승선 경력(company_assignment)으로 등록할지" 사람이 고를 수 있게 한다.
  const [allShips, setAllShips] = useState<Ship[]>([]);
  const [allCompanies, setAllCompanies] = useState<Company[]>([]);
  const [allFleets, setAllFleets] = useState<Fleet[]>([]);
  // "선박관리사" 표기를 전부 영문(INK Co., Ltd.)으로 통일하기 위한 당사 영문 상호(사용자 요청,
  // 2026-11-27) — 플릿명(한글일 수 있음)으로 채우던 것을 이걸로 대체한다.
  const [companyManagerNameEn, setCompanyManagerNameEn] = useState('');
  const [nationalityValidityOverrides, setNationalityValidityOverrides] = useState<CertificateNationalityValidity[]>([]);
  const [certificates, setCertificates] = useState<Certificate[]>([]);
  const [certFiles, setCertFiles] = useState<Record<number, File>>({});
  const [emergencyContacts, setEmergencyContacts] = useState<EmergencyContact[]>([]);
  // 이 선원이 현재 배정되어 있는 활성(임시저장/결재중/승인) 교대계획 — 승선 예정/하선 예정 모두 포함
  const [crewReservations, setCrewReservations] = useState<CrewReservation[]>([]);
  const [formData, setFormData] = useState(EMPTY_FORM);
  // 등급(A/B/C 등)은 직급 자체의 속성이 아니라 "현재 배당된 선박"의 급여표에 물려있는 값이라
  // (crew.service.ts의 getAllWithDetails와 동일한 기준) 활성 승선(발령) 기록의 rank_grade를
  // 우선 쓰고, 없으면 crew_members.current_grade로 대체한다. 폼에서 직접 입력하는 값이 아니라
  // 읽기 전용으로만 보여준다.
  const [currentGrade, setCurrentGrade] = useState<string | null>(null);
  // 선주>플릿>선박 — 채용추천/대기/승선/하선 등 상태와 무관하게 이 선원이 현재 물고 있는 배
  // (crew.service.ts의 getCrewShipContext 참고). 선원을 선박 지정 없이 직접 등록한 경우만 null.
  const [shipContext, setShipContext] = useState<{ ownerName?: string; fleetName?: string; shipName?: string } | null>(null);
  // 현재 상태(registered/standby/onboard 등) — AI 선원 평가에서 "이미 승선 중인 선원을 다른
  // 선박에 즉시 배치하도록 추천"하는 문제를 막기 위해 AI에게 같이 넘긴다(사용자 피드백
  // 2026-12-03). RotationPlanFormPage의 getCrewStatus와 같은 fallback 순서(current_status || status).
  const [crewStatus, setCrewStatus] = useState('');
  // 대기/승선/하선 단계로 넘어간 선원은 이름/직급/국적/생년월일이 이미 승선경력·증서·계약 등에
  // 물려 쓰이고 있어 자유롭게 고치면 안 되므로 잠근다. 등록됨 계열(등록/검토중/선주송부/승인/거절)
  // 상태일 때만 계속 수정 가능.
  const [identityFieldsLocked, setIdentityFieldsLocked] = useState(false);
  // 어떤 경로로 등록된 선원인지 — 'ai_resume'면 이력서 AI 추출로 등록된 선원이라는 뱃지를 보여준다.
  const [registrationSource, setRegistrationSource] = useState<string | null>(null);

  // 동일 선원 중복 등록 방지 — 이름(영문)+생년월일 또는 여권/선원수첩 번호가 같은 선원이 이미
  // 있으면 저장 전에 확인창을 띄운다(AI 등록/수동 등록 공통).
  interface DuplicateCandidate {
    id: string; name: string; name_english: string; date_of_birth: string;
    passport_number: string; seaman_book_number: string;
  }
  const [duplicateCandidates, setDuplicateCandidates] = useState<DuplicateCandidate[]>([]);
  const [duplicateDialogOpen, setDuplicateDialogOpen] = useState(false);
  // 사용자가 "그래도 새로 등록" 또는 "삭제 후 새로 등록"을 한 번 선택하면, 같은 내용으로
  // handleSave를 다시 불러도 또 걸리지 않도록 이번 저장에 한해 검사를 건너뛴다.
  const [duplicateCheckBypassed, setDuplicateCheckBypassed] = useState(false);
  const [resolvingDuplicate, setResolvingDuplicate] = useState(false);

  // 이력서 AI 추출(중간 점검 화면에서 승인된 내용) — 신규 등록(isNew)일 때만, 마운트 시 한 번만 적용.
  // aiPrefillRef에 원본을 계속 들고 있어야 "AI 추출값으로 되돌리기" 버튼이 언제든 다시 적용할 수 있다.
  const aiPrefillRef = useRef<AiCrewPrefillPayload | null>(null);
  const [aiPrefillApplied, setAiPrefillApplied] = useState(false);
  // AI가 중간 점검 단계에서 남긴 비고 — 기본정보/증서/비상연락망/승선경력 등 어느 탭으로
  // 이동해도 계속 보이도록 탭 바로 아래(탭 내용과 별개로) 고정해서 보여준다.
  const [aiReviewNotes, setAiReviewNotes] = useState<ReviewerNote[]>([]);
  // applyAiPrefill을 호출할 때마다(마운트 1회 + "되돌리기" 때마다) 올라가는 카운터 — 아래 국적
  // 매칭 effect가 formData.nationality 변화와 무관하게 그때마다 다시 실행되도록 의존성에 둔다.
  const [prefillVersion, setPrefillVersion] = useState(0);
  // 승선 경력은 이 폼에 입력란이 없고(신규 등록 중엔 선원 id가 없어 저장 불가) 저장 성공 후에만
  // addSeaServiceRecord로 만들 수 있으므로, 승인 전까지 따로 들고 있다가 handleSave에서 한꺼번에 생성.
  const [pendingSeaServiceRecords, setPendingSeaServiceRecords] = useState<AiCrewPrefillPayload['sea_service_records']>([]);

  const [seaServiceRecords, setSeaServiceRecords] = useState<SeaServiceRecord[]>([]);
  // 선원 카드에서 바로 이 선원의 계약을 보고, 새 계약 작성은 전체 계약관리 화면을
  // ?crew=<id>로 딥링크해서 선원을 다시 찾지 않게 한다(사용자 요청 2026-12-04).
  const [contracts, setContracts] = useState<CrewContractWithDetails[]>([]);
  const [evaluations, setEvaluations] = useState<CrewEvaluationWithDetails[]>([]);
  const [evaluationCounts, setEvaluationCounts] = useState<Record<string, number>>({});
  const [trainingRecords, setTrainingRecords] = useState<TrainingRecord[]>([]);
  const [medicalRecords, setMedicalRecords] = useState<MedicalRecord[]>([]);
  const [medicalCounts, setMedicalCounts] = useState<Record<string, number>>({});
  const [salaryRecords, setSalaryRecords] = useState<CrewSalaryRecord[]>([]);
  const [payrollHistory, setPayrollHistory] = useState<CrewPayrollHistoryRow[]>([]);
  const [payrollShipFilter, setPayrollShipFilter] = useState('all');
  const [payrollYearFilter, setPayrollYearFilter] = useState('all');
  const [payrollPage, setPayrollPage] = useState(1);
  const [payrollSubTab, setPayrollSubTab] = useState<'onboard' | 'sick'>('onboard');
  // 지급된 급여명세 행 클릭 시 새 탭 대신 모달로 상세를 보여준다.
  const [payslipModalOpen, setPayslipModalOpen] = useState(false);
  const [viewingPayslip, setViewingPayslip] = useState<(CrewPayslipWithDetails & { ship_name: string }) | null>(null);
  const [viewingPayslipLoading, setViewingPayslipLoading] = useState(false);
  const [sickPayHistory, setSickPayHistory] = useState<CrewSickPayHistoryRow[]>([]);
  const [sickPayHistoryShipFilter, setSickPayHistoryShipFilter] = useState('all');
  const [sickPayHistoryYearFilter, setSickPayHistoryYearFilter] = useState('all');
  const [sickPayHistoryPage, setSickPayHistoryPage] = useState(1);
  // 상병급여 이력 행 클릭 시 그 케이스의 월별 내역을 모달로 보여준다 — 이미 불러온
  // sickPayHistory에서 같은 record_id끼리 걸러내면 되므로 별도 조회가 필요 없다.
  const [viewingSickPayRecordId, setViewingSickPayRecordId] = useState<string | null>(null);
  const [seaServiceDialogOpen, setSeaServiceDialogOpen] = useState(false);
  const [evaluationDialogOpen, setEvaluationDialogOpen] = useState(false);
  const [evaluationDialogRecord, setEvaluationDialogRecord] = useState<SeaServiceRecord | null>(null);
  const [seaServiceMedicalDialogOpen, setSeaServiceMedicalDialogOpen] = useState(false);
  const [seaServiceMedicalDialogRecord, setSeaServiceMedicalDialogRecord] = useState<SeaServiceRecord | null>(null);
  const [crewEvaluationDialogOpen, setCrewEvaluationDialogOpen] = useState(false);
  const [editingCrewEvaluation, setEditingCrewEvaluation] = useState<CrewEvaluationWithDetails | undefined>();
  const [trainingDialogOpen, setTrainingDialogOpen] = useState(false);
  const [medicalDialogOpen, setMedicalDialogOpen] = useState(false);
  const [salaryDialogOpen, setSalaryDialogOpen] = useState(false);
  const [editingSeaService, setEditingSeaService] = useState<SeaServiceRecord | undefined>();
  // 승선 경력 일괄 수정(사용자 요청, 2026-11-30) — 입사 전(pre_company) 경력은 외부 회사
  // 정보라 건건이 다이얼로그를 열지 않고 표에서 바로 하선사유 등을 한 번에 고칠 수 있게 한다.
  // 당사 배치(company_assignment)는 결재된 계약/발령에 연동돼 있어 일괄수정 대상에서 제외.
  const [seaServiceBulkEditMode, setSeaServiceBulkEditMode] = useState(false);
  const [seaServiceBulkEdits, setSeaServiceBulkEdits] = useState<Record<string, Partial<SeaServiceRecord>>>({});
  const [seaServiceBulkSaving, setSeaServiceBulkSaving] = useState(false);
  const [editingTraining, setEditingTraining] = useState<TrainingRecord | undefined>();
  const [editingMedical, setEditingMedical] = useState<MedicalRecord | undefined>();
  const [editingSalary, setEditingSalary] = useState<CrewSalaryRecord | undefined>();
  const [interviewLogs, setInterviewLogs] = useState<CrewInterviewLogWithDetails[]>([]);
  const [interviewDialogOpen, setInterviewDialogOpen] = useState(false);
  const [editingInterview, setEditingInterview] = useState<CrewInterviewLog | undefined>();
  // AI 선원 평가 (사용자 요청, 2026-12-03) — 기본정보/증서/승선경력/고과/상병기록을 종합해 선원을
  // 평가하고 배치 적합 선박을 추천한다. 실행할 때마다 결과를 crew_ai_evaluations에 저장해
  // 리스트로 관리하고, 과거 기록을 클릭하면 재호출 없이 그대로 불러온다(중복 AI 호출 비용 방지).
  const [aiEvalLoading, setAiEvalLoading] = useState(false);
  const [aiEvalError, setAiEvalError] = useState<string | null>(null);
  const [aiEvalResult, setAiEvalResult] = useState<CrewFitEvaluation | null>(null);
  const [aiEvalLogs, setAiEvalLogs] = useState<CrewAiEvaluationLog[]>([]);
  const [viewingAiEvalLogId, setViewingAiEvalLogId] = useState<string | null>(null);
  const [viewingAiEvalLogLoading, setViewingAiEvalLogLoading] = useState(false);
  // 지금 화면에 표시된 aiEvalResult가 어느 기록(crew_ai_evaluations.id)에 저장돼 있는지 —
  // "과거 기록을 보는 중"인지와 무관하게(방금 실행한 결과도 저장되면 바로 값이 채워짐),
  // PDF 출력/Word 다운로드 버튼이 어떤 기록을 내보낼지 알기 위해 둔다(사용자 요청 2026-12-03).
  const [aiEvalLogId, setAiEvalLogId] = useState<string | null>(null);
  const [downloadingAiEvalDocx, setDownloadingAiEvalDocx] = useState(false);

  useEffect(() => {
    supabase.from('ranks').select('*').then(({ data }) => { if (data) setRanks(sortRanksByDisplayOrder(data)); });
    getNationalities(true).then(setNationalities).catch(console.error);
    getCertificateTypes(true).then(setCertificateTypes).catch(console.error);
    getCertificateCategories(true).then(setCertificateCategories).catch(console.error);
    getSignOffReasons().then(setSignOffReasons).catch(console.error);
    getShips().then(setAllShips).catch(console.error);
    getCompanies().then(setAllCompanies).catch(console.error);
    getFleets().then(setAllFleets).catch(console.error);
    getCompanyInfo().then(info => setCompanyManagerNameEn(info?.name_en || info?.name || '')).catch(console.error);
    getAllNationalityValidityOverrides().then(setNationalityValidityOverrides).catch(console.error);
    if (!isNew) loadCrew(id!);
    else {
      setLoading(false);
      setPreviewUrl('');
      setShipContext(null);
      setIdentityFieldsLocked(false);
      setDuplicateCheckBypassed(false);
      setDuplicateCandidates([]);

      const prefill = aiPrefillRef.current ?? consumeAiCrewPrefill();
      aiPrefillRef.current = prefill;
      if (prefill) {
        applyAiPrefill(prefill);
        setAiPrefillApplied(true);
      } else {
        setFormData(EMPTY_FORM);
        setCertificates([]);
        setEmergencyContacts([]);
        setPendingSeaServiceRecords([]);
        setAiReviewNotes([]);
      }
    }
  }, [id]);

  // 승인된 AI 추출 내용을 폼에 채운다 — 마운트 시 한 번, 그리고 "AI 추출값으로 되돌리기"
  // 버튼을 눌렀을 때 다시. 직급(rank_id)은 중간 점검 화면에서 사람이 이미 확정한 값이라
  // 국적처럼 별도 매칭 없이 그대로 쓴다.
  const applyAiPrefill = (prefill: AiCrewPrefillPayload) => {
    setFormData({
      ...EMPTY_FORM,
      name: prefill.name || '',
      name_english: prefill.name_english || '',
      date_of_birth: prefill.date_of_birth || '',
      height: prefill.height_cm ? String(prefill.height_cm) : '',
      weight: prefill.weight_kg ? String(prefill.weight_kg) : '',
      blood_type: BLOOD_TYPES.includes(prefill.blood_type) ? prefill.blood_type : 'none',
      contact_phone: prefill.contact_phone || '',
      contact_email: prefill.contact_email || '',
      passport_number: prefill.passport_number || '',
      passport_expiry: prefill.passport_expiry || '',
      seaman_book_number: prefill.seaman_book_number || '',
      seaman_book_expiry: prefill.seaman_book_expiry || '',
      rank_id: prefill.resolved_rank_id || '',
    });
    setCertificates(prefill.certificates.filter(c => c.name.trim()).map(c => ({
      name: c.name, number: c.number, issued_date: c.issued_date, expiry_date: c.expiry_date,
      issuing_authority: c.issuing_authority, no_expiry: !c.expiry_date,
    })));
    setEmergencyContacts(prefill.emergency_contacts.filter(c => c.name.trim()).map(c => ({
      name: c.name, relationship: mapAiRelationship(c.relationship), phone: c.phone,
      note: c.relationship && !RELATIONSHIPS.includes(c.relationship) ? `(원문: ${c.relationship})` : '',
    })));
    setPendingSeaServiceRecords(prefill.sea_service_records.filter(r => r.ship_name.trim() && r.sign_on_date.trim()));
    setRegistrationSource('ai_resume');
    setAiReviewNotes(prefill.notes_for_reviewer || []);

    // 이력서에서 찾아낸 증명사진이 있으면 File로 바꿔서 기존 "사진 업로드" state에 그대로
    // 꽂아준다 — uploadPhoto()가 저장 시 자동으로 업로드하므로 별도 업로드 코드가 필요 없다.
    if (prefill.photo_base64 && prefill.photo_mime) {
      try {
        const byteChars = atob(prefill.photo_base64);
        const byteNumbers = new Array(byteChars.length);
        for (let i = 0; i < byteChars.length; i++) byteNumbers[i] = byteChars.charCodeAt(i);
        const ext = prefill.photo_mime.split('/')[1] || 'jpg';
        const file = new File([new Uint8Array(byteNumbers)], `resume-photo.${ext}`, { type: prefill.photo_mime });
        setSelectedFile(file);
        setPreviewUrl(`data:${prefill.photo_mime};base64,${prefill.photo_base64}`);
      } catch (e) {
        console.error('이력서 사진 적용 실패:', e);
      }
    } else {
      setSelectedFile(null);
      setPreviewUrl('');
    }

    // 국적은 위 setFormData에서 이미 EMPTY_FORM 기본값('')으로 비워졌다 — prefillVersion을
    // 올려서 아래 국적 매칭 effect가 되돌리기 때도 다시 실행되게 한다.
    setPrefillVersion(v => v + 1);
  };

  // 국적은 AI가 원문 그대로("Indonesia")로 뽑아오므로, 국적 목록이 로드된 뒤 코드로 매칭을
  // 시도한다 — 여기서 이미 값을 채워버리면 매칭을 다시 시도하지 않도록(사용자가 직접 고른
  // 값을 덮어쓰지 않도록) formData.nationality가 비어있을 때만 적용한다. prefillVersion을
  // 의존성에 둬서 "AI 추출값으로 되돌리기"(국적을 다시 ''로 비움) 때마다도 재시도한다.
  useEffect(() => {
    if (!isNew || !aiPrefillApplied || nationalities.length === 0 || formData.nationality) return;
    const rawNationality = aiPrefillRef.current?.nationality?.trim();
    if (!rawNationality) return;
    const rawLower = rawNationality.toLowerCase();
    let matched = nationalities.find(n =>
      n.country_code.toLowerCase() === rawLower ||
      n.country_name_en.toLowerCase() === rawLower ||
      n.country_name_ko === rawNationality
    );
    // 정확히 안 맞으면(예: AI가 "Indonesia" 대신 "Indonesian"처럼 사람을 가리키는 형용사형으로
    // 쓴 경우) 포함 관계로 한 번 더 시도 — 너무 짧은 문자열(국가명이 짧은 "Chad", "Laos" 등과
    // 섞여 엉뚱하게 걸리는 것 방지용으로 4자 이상일 때만).
    if (!matched && rawLower.length >= 4) {
      matched = nationalities.find(n => {
        const en = n.country_name_en.toLowerCase();
        return en.length >= 4 && (rawLower.includes(en) || en.includes(rawLower));
      });
    }
    if (matched) setFormData(p => ({ ...p, nationality: matched.country_code }));
  }, [nationalities, isNew, aiPrefillApplied, prefillVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const REGISTERED_STATUSES = new Set(['registered', 'under_review', 'sent_to_owner', 'owner_approved', 'owner_rejected']);

  const loadCrew = async (crewId: string) => {
    try {
      setLoading(true);
      const { data, error } = await supabase.from('crew_members').select('*').eq('id', crewId).single();
      if (error) throw error;
      if (!data) { toast({ title: t('선원을 찾을 수 없습니다.'), variant: 'destructive' }); onBack(); return; }

      setIdentityFieldsLocked(!REGISTERED_STATUSES.has(data.current_status || data.status || 'registered'));
      setCrewStatus(data.current_status || data.status || '');
      setRegistrationSource(data.registration_source || null);
      rotationService.getCrewReservationsByIds([crewId]).then(map => setCrewReservations(map.get(crewId) || []));
      supabase.from('crew_embarkation_records').select('rank_grade').eq('crew_member_id', crewId).eq('status', 'active').maybeSingle()
        .then(({ data: activeEmbark }) => setCurrentGrade(activeEmbark?.rank_grade || data.current_grade || null));
      crewService.getCrewShipContext(crewId).then(setShipContext).catch(() => setShipContext(null));
      setFormData({
        name: data.name || '',
        name_english: data.name_english || '',
        name_chinese: data.name_chinese || '',
        rank_id: data.rank_id || '',
        nationality: data.nationality || '',
        date_of_birth: data.date_of_birth || '',
        desired_embark_date: data.desired_embark_date || '',
        contact_phone: data.phone || '',
        contact_email: data.email || '',
        photo_url: data.photo_url || '',
        height: data.height?.toString() || '',
        weight: data.weight?.toString() || '',
        blood_type: data.blood_type || 'none',
        shoe_size: data.shoe_size || '',
        coverall_size: data.coverall_size || '',
        clothing_size: data.clothing_size || '',
        eye_color: data.eye_color || '',
        place_of_birth: data.place_of_birth || '',
        religion: data.religion || '',
        education: data.education || '',
        smoking: data.smoking === true ? 'yes' : data.smoking === false ? 'no' : 'none',
        drinking: data.drinking === true ? 'yes' : data.drinking === false ? 'no' : 'none',
        marital_status: data.marital_status || 'none',
        children_sons: data.children_sons?.toString() || '',
        children_daughters: data.children_daughters?.toString() || '',
        english_read_write: data.english_read_write || 'none',
        english_speak_listen: data.english_speak_listen || 'none',
        other_languages: data.other_languages || '',
        job_ability: data.job_ability || '',
        motivation: data.motivation || '',
        previous_illness: data.previous_illness || '',
        drug_test_date: data.drug_test_date || '',
        drug_test_result: data.drug_test_result || 'none',
        physical_exam_date: data.physical_exam_date || '',
        physical_exam_result: data.physical_exam_result || 'none',
        yellow_fever_vaccination: data.yellow_fever_vaccination === true ? 'yes' : data.yellow_fever_vaccination === false ? 'no' : 'none',
        yellow_fever_date: data.yellow_fever_date || '',
        passport_number: data.passport_number || '',
        passport_expiry: data.passport_expiry || '',
        seaman_book_number: data.seaman_book_number || '',
        seaman_book_expiry: data.seaman_book_expiry || '',
        seaman_book_flag_number: data.seaman_book_flag_number || '',
        seaman_book_flag_expiry: data.seaman_book_flag_expiry || '',
        sid: data.sid || '',
        owner_employee_number: data.owner_employee_number || '',
      });
      setPreviewUrl(data.photo_url || '');

      try {
        const certs = typeof data.certificates === 'string' ? JSON.parse(data.certificates) : (data.certificates || []);
        setCertificates(Array.isArray(certs) ? certs : []);
      } catch { setCertificates([]); }

      try {
        const contacts = typeof data.emergency_contacts === 'string' ? JSON.parse(data.emergency_contacts) : (data.emergency_contacts || []);
        setEmergencyContacts(Array.isArray(contacts) ? contacts : []);
      } catch { setEmergencyContacts([]); }

      loadExtendedRecords(crewId);
    } catch (e) {
      console.error(e);
      toast({ title: t('데이터 로드 실패'), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const loadExtendedRecords = async (crewId: string) => {
    try {
      const [sea, train, med, sal, evals, payroll, sickPay, interviews, aiLogs, contracts] = await Promise.all([
        getSeaServiceRecords(crewId),
        getTrainingRecords(crewId),
        getMedicalRecords(crewId),
        getCrewSalaryRecords(crewId),
        getEvaluations(crewId),
        crewPayrollService.getCrewPayrollHistory(crewId),
        sickPayService.getCrewSickPayHistory(crewId),
        getCrewInterviewLogs(crewId),
        getCrewAiEvaluations(crewId),
        getContracts(crewId),
      ]);
      setSeaServiceRecords(sea);
      setTrainingRecords(train);
      setMedicalRecords(med);
      setSalaryRecords(sal);
      setEvaluations(evals);
      setPayrollHistory(payroll);
      setSickPayHistory(sickPay);
      setInterviewLogs(interviews);
      setAiEvalLogs(aiLogs);
      setContracts(contracts);
      const counts: Record<string, number> = {};
      evals.forEach(e => { if (e.sea_service_record_id) counts[e.sea_service_record_id] = (counts[e.sea_service_record_id] || 0) + 1; });
      setEvaluationCounts(counts);
      const medCounts: Record<string, number> = {};
      med.forEach(m => { if (m.sea_service_record_id) medCounts[m.sea_service_record_id] = (medCounts[m.sea_service_record_id] || 0) + 1; });
      setMedicalCounts(medCounts);
    } catch (e) {
      console.error('Extended records load error:', e);
    }
  };

  const startSeaServiceBulkEdit = () => {
    const edits: Record<string, Partial<SeaServiceRecord>> = {};
    for (const r of seaServiceRecords) {
      if (r.record_type !== 'pre_company') continue;
      edits[r.id] = {
        ship_name: r.ship_name, rank: r.rank, rank_grade: r.rank_grade || '',
        sign_on_date: r.sign_on_date, sign_off_date: r.sign_off_date || '',
        sign_off_reason_id: r.sign_off_reason_id || '',
        owner_company_name: r.owner_company_name || '', ship_manager_name: r.ship_manager_name || '', manning_agency_name: r.manning_agency_name || '',
      };
    }
    setSeaServiceBulkEdits(edits);
    setSeaServiceBulkEditMode(true);
  };

  const updateSeaServiceBulkEditField = (recordId: string, field: keyof SeaServiceRecord, value: string) =>
    setSeaServiceBulkEdits(prev => ({ ...prev, [recordId]: { ...prev[recordId], [field]: value } }));

  const cancelSeaServiceBulkEdit = () => { setSeaServiceBulkEditMode(false); setSeaServiceBulkEdits({}); };

  // 입력칸은 controlled Input이라 빈 값도 ''(빈 문자열)로 들고 있어야 하지만, DB 컬럼
  // 중 rank_grade(체크 제약: 특정 값 또는 NULL만 허용, ''은 위반)·sign_off_date(date
  // 타입이라 ''은 "invalid input syntax" 오류)·sign_off_reason_id(uuid 타입, 마찬가지)는
  // 비어 있으면 반드시 null로 보내야 한다 — 그대로 보내 저장이 실패하던 버그 수정.
  const sanitizeSeaServiceEdit = (edits: Partial<SeaServiceRecord>): Partial<SeaServiceRecord> => ({
    ...edits,
    rank_grade: edits.rank_grade || null,
    sign_off_date: edits.sign_off_date || null,
    sign_off_reason_id: edits.sign_off_reason_id || null,
  });

  const saveSeaServiceBulkEdit = async () => {
    setSeaServiceBulkSaving(true);
    try {
      await Promise.all(Object.entries(seaServiceBulkEdits).map(([recordId, edits]) => updateSeaServiceRecord(recordId, sanitizeSeaServiceEdit(edits))));
      toast({ title: t('승선 경력 일괄 수정 완료') });
      setSeaServiceBulkEditMode(false);
      setSeaServiceBulkEdits({});
      await loadExtendedRecords(id!);
    } catch (e) {
      console.error(e);
      const description = e instanceof Error ? e.message : undefined;
      toast({ title: t('일괄 수정 실패'), description, variant: 'destructive' });
    } finally {
      setSeaServiceBulkSaving(false);
    }
  };

  const handleDeleteSeaService = async (recordId: string) => {
    if (!confirm(t('이 승선 기록을 삭제하시겠습니까?'))) return;
    try { await deleteSeaServiceRecord(recordId); loadExtendedRecords(id!); toast({ title: t('삭제 완료') }); } catch { toast({ title: t('삭제 실패'), variant: 'destructive' }); }
  };
  const handleDeleteTraining = async (recordId: string) => {
    if (!confirm(t('이 교육 기록을 삭제하시겠습니까?'))) return;
    try { await deleteTrainingRecord(recordId); loadExtendedRecords(id!); toast({ title: t('삭제 완료') }); } catch { toast({ title: t('삭제 실패'), variant: 'destructive' }); }
  };
  const handleDeleteMedical = async (recordId: string) => {
    if (!confirm(t('이 상병 기록을 삭제하시겠습니까?'))) return;
    try { await deleteMedicalRecord(recordId); loadExtendedRecords(id!); toast({ title: t('삭제 완료') }); } catch { toast({ title: t('삭제 실패'), variant: 'destructive' }); }
  };
  const handleDeleteEvaluation = async (recordId: string) => {
    if (!confirm(t('이 고과 기록을 삭제하시겠습니까?'))) return;
    try { await deleteEvaluation(recordId); loadExtendedRecords(id!); toast({ title: t('삭제 완료') }); } catch { toast({ title: t('삭제 실패'), variant: 'destructive' }); }
  };
  const handleDeleteInterview = async (recordId: string) => {
    if (!confirm(t('이 면담 일지를 삭제하시겠습니까?'))) return;
    try { await deleteCrewInterviewLog(recordId); loadExtendedRecords(id!); loadCrew(id!); toast({ title: t('삭제 완료') }); } catch { toast({ title: t('삭제 실패'), variant: 'destructive' }); }
  };
  const handleDeleteSalary = async (recordId: string) => {
    if (!confirm(t('이 급여 기록을 삭제하시겠습니까?'))) return;
    try { await deleteCrewSalaryRecord(recordId); loadExtendedRecords(id!); toast({ title: t('삭제 완료') }); } catch { toast({ title: t('삭제 실패'), variant: 'destructive' }); }
  };

  // AI 선원 평가 실행 — 기본정보/증서/승선경력/고과/상병기록 + 등록된 선박 목록을 보내
  // 종합 평가와 배치 추천 선박을 받는다. 저장하지 않으므로 탭을 벗어나면 결과가 사라진다.
  const handleRunAiEvaluation = async () => {
    setAiEvalLoading(true);
    setAiEvalError(null);
    setViewingAiEvalLogId(null);
    setAiEvalLogId(null);
    try {
      const currentRank = ranks.find(r => r.id === formData.rank_id);
      // 나이·BMI는 LLM이 암산하면 틀릴 수 있어 기존 계산 함수로 미리 정확히 계산해 숫자로
      // 넘긴다(사용자 요청, 2026-12-03) — AI는 "그 수치를 어떻게 해석할지"만 판단한다.
      const age = formData.date_of_birth ? calculateAge(formData.date_of_birth) : 0;
      const bmiStr = calculateBMI(formData.height, formData.weight);
      const { data: res, error: fnError } = await supabase.functions.invoke('evaluate-crew-fit', {
        body: {
          crewInfo: {
            name: formData.name, name_english: formData.name_english, nationality: formData.nationality,
            date_of_birth: formData.date_of_birth, age,
            height_cm: formData.height || '', weight_kg: formData.weight || '', bmi: bmiStr ? Number(bmiStr) : 0,
            current_rank: currentRank ? `${currentRank.rank_code} (${currentRank.name})` : '',
            english_read_write: formData.english_read_write, english_speak_listen: formData.english_speak_listen,
            job_ability: formData.job_ability, motivation: formData.motivation,
            previous_illness: formData.previous_illness, smoking: formData.smoking, drinking: formData.drinking,
            // 이미 승선 중인 선원을 다른 선박에 즉시 배치하도록 추천하면 안 되므로(사용자 피드백
            // 2026-12-03), 현재 상태와(승선 중이면) 현재 선박명을 같이 넘긴다.
            current_status: crewStatus,
            current_ship_name: crewStatus === 'onboard' ? (shipContext?.shipName || '') : '',
          },
          certificates: certificates.map(c => ({
            name: c.name, number: c.number || '', issued_date: c.issued_date || '', expiry_date: c.expiry_date || '', no_expiry: !!c.no_expiry,
          })),
          seaServiceRecords: seaServiceRecords.map(r => ({
            ship_name: r.ship_name, ship_type: r.ship_type || '', rank: r.rank, rank_grade: r.rank_grade || '',
            sign_on_date: r.sign_on_date, sign_off_date: r.sign_off_date || '', sign_off_reason: r.sign_off_reason_name || r.sign_off_reason || '',
            record_type: r.record_type, owner_company_name: r.owner_company_name || '',
          })),
          evaluations: evaluations.map(e => ({
            period: `${e.evaluation_period_start} ~ ${e.evaluation_period_end}`,
            overall_rating: e.overall_rating ?? '', professional_knowledge: e.professional_knowledge ?? '',
            work_performance: e.work_performance ?? '', safety_awareness: e.safety_awareness ?? '',
            teamwork: e.teamwork ?? '', leadership: e.leadership ?? '', communication: e.communication ?? '',
            discipline: e.discipline ?? '', reliability: e.reliability ?? '',
            recommendation: e.recommendation || '', strengths: e.strengths || '',
            areas_for_improvement: e.areas_for_improvement || '', comments: e.comments || '',
          })),
          medicalRecords: medicalRecords.map(m => ({
            record_date: m.record_date, record_type: m.record_type, diagnosis: m.diagnosis,
            fitness_status: m.fitness_status || '', days_off_duty: m.days_off_duty ?? '',
            follow_up_required: !!m.follow_up_required,
          })),
          availableShips: allShips.filter(s => s.is_active !== false).map(s => ({
            name: s.name, ship_type: s.ship_type || '', flag: s.flag || '', gross_tonnage: s.gross_tonnage ?? '', dwt: s.dwt ?? '', built_year: s.built_year ?? '',
          })),
          // 화면 언어 토글에 맞춰 AI가 쓰는 문장 자체도 그 언어로 나오게 한다(사용자 요청,
          // 2026-12-03) — 라벨만 번역되고 AI 코멘트는 항상 한국어면 외국인 사용자가 못 알아봄.
          outputLanguage: i18n.language === 'en' ? 'en' : 'ko',
        },
      });
      if (fnError) throw fnError;
      if (res?.error) throw new Error(res.error);
      const result = res?.data as CrewFitEvaluation;
      setAiEvalResult(result);
      const outputLanguage = i18n.language === 'en' ? 'en' : 'ko';
      try {
        const me = await getCurrentUser();
        const newLogId = await saveCrewAiEvaluation(id!, me?.id || null, outputLanguage, result);
        setAiEvalLogId(newLogId);
        setAiEvalLogs(await getCrewAiEvaluations(id!));
      } catch (saveErr) {
        // 평가 결과 자체는 이미 화면에 떴으므로, 기록 저장 실패는 별도 토스트로만 알림(결과를 못 쓰게 막지 않음).
        console.error('AI 평가 기록 저장 실패:', saveErr);
        toast({ title: t('평가 기록 저장 실패'), description: t('이번 평가 결과는 화면에 표시되지만 목록에는 남지 않았습니다.'), variant: 'destructive' });
      }
    } catch (e) {
      console.error(e);
      setAiEvalError(e instanceof Error ? e.message : String(e));
    } finally {
      setAiEvalLoading(false);
    }
  };

  // 과거 평가 기록 클릭 — 재호출 없이 저장된 결과를 그대로 불러온다(사용자 요청 — 중복 AI 호출 비용 방지).
  const handleViewAiEvalLog = async (logId: string) => {
    setViewingAiEvalLogLoading(true);
    setAiEvalError(null);
    try {
      const result = await getCrewAiEvaluationResult(logId);
      if (!result) { setAiEvalError(t('저장된 평가 결과를 찾을 수 없습니다.')); return; }
      setAiEvalResult(result as CrewFitEvaluation);
      setViewingAiEvalLogId(logId);
      setAiEvalLogId(logId);
    } finally {
      setViewingAiEvalLogLoading(false);
    }
  };

  // PDF 출력 — 사이드바/탭 없는 독립 인쇄 페이지를 새 탭으로 연다(이 코드베이스의 다른 인쇄
  // 버튼들과 동일한 패턴: window.open(`/print/.../:id`)).
  const handlePrintAiEval = () => {
    if (!aiEvalLogId) return;
    window.open(`/print/crew-ai-evaluations/${aiEvalLogId}`, '_blank');
  };

  // Word로 다운로드 — 서버 왕복 없이 화면에 이미 있는 결과로 바로 .docx를 만들어 받는다.
  const handleDownloadAiEvalDocx = async () => {
    if (!aiEvalResult || !aiEvalLogId) return;
    setDownloadingAiEvalDocx(true);
    try {
      const log = aiEvalLogs.find(l => l.id === aiEvalLogId);
      const outputLanguage = log?.output_language === 'en' ? 'en' : 'ko';
      const evaluatedAt = log?.created_at || new Date().toISOString();
      const blob = await generateAiCrewEvaluationDocx({
        crewName: formData.name,
        crewNameEnglish: formData.name_english,
        evaluatedAt,
        evaluatedByName: log?.created_by_name,
        outputLanguage,
        result: aiEvalResult,
      });
      downloadBlob(blob, aiCrewEvaluationDocxFileName(formData.name, evaluatedAt));
    } finally {
      setDownloadingAiEvalDocx(false);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.[0]) {
      const file = e.target.files[0];
      if (!['image/jpeg','image/jpg','image/png','image/webp'].includes(file.type)) { alert(t('JPG, PNG, WEBP 형식만 가능합니다.')); return; }
      if (file.size > 5 * 1024 * 1024) { alert(t('5MB 이하만 가능합니다.')); return; }
      setSelectedFile(file);
      const reader = new FileReader();
      reader.onloadend = () => setPreviewUrl(reader.result as string);
      reader.readAsDataURL(file);
    }
  };

  const uploadPhoto = async (): Promise<string | null> => {
    if (!selectedFile) return formData.photo_url || null;
    try {
      const ext = selectedFile.name.split('.').pop();
      const path = `crew-photos/${Date.now()}_${Math.random().toString(36).substring(7)}.${ext}`;
      const { error } = await supabase.storage.from('crew-documents').upload(path, selectedFile);
      if (error) throw error;
      const { data: { publicUrl } } = supabase.storage.from('crew-documents').getPublicUrl(path);
      return publicUrl;
    } catch (e) { console.error(e); return null; }
  };

  // 같은 증서 유형이라도 선원 국적(자국 증서 발급 기준)에 따라 유효기간이 다른 경우가 있어,
  // 국적별 예외가 있으면 그걸 우선하고 없으면 증서유형의 기본 유효기간을 따른다.
  const hasExpiryForNationality = (ct: CertificateType): boolean => {
    const override = nationalityValidityOverrides.find(o => o.certificate_type_id === ct.id && o.nationality_code === formData.nationality);
    if (override) return override.validity_period_months != null;
    return !!ct.validity_period_months;
  };

  const addCert = (name?: string) => setCertificates(prev => [...prev, { name: name || '', number: '', issued_date: '', expiry_date: '', issuing_authority: '', no_expiry: false }]);
  const updateCert = (idx: number, field: keyof Certificate, value: string | boolean) => setCertificates(prev => prev.map((c, i) => i === idx ? { ...c, [field]: value } : c));
  const removeCert = (idx: number) => setCertificates(prev => prev.filter((_, i) => i !== idx));
  const handleIssuedDate = (idx: number, value: string) => {
    setCertificates(prev => prev.map((c, i) => {
      if (i !== idx) return c;
      let expiry = c.expiry_date;
      if (value && !c.no_expiry) { const d = new Date(value); d.setFullYear(d.getFullYear() + 5); expiry = d.toISOString().split('T')[0]; }
      return { ...c, issued_date: value, expiry_date: expiry };
    }));
  };
  const handleNoExpiry = (idx: number, checked: boolean) => setCertificates(prev => prev.map((c, i) => i === idx ? { ...c, no_expiry: checked, expiry_date: checked ? '' : c.expiry_date } : c));
  const addContact = () => setEmergencyContacts(prev => [...prev, { name: '', relationship: '', phone: '', note: '' }]);
  const updateContact = (idx: number, field: keyof EmergencyContact, value: string) => setEmergencyContacts(prev => prev.map((c, i) => i === idx ? { ...c, [field]: value } : c));
  const removeContact = (idx: number) => setEmergencyContacts(prev => prev.filter((_, i) => i !== idx));
  const f = (field: string, value: string) => setFormData(p => ({ ...p, [field]: value }));

  // 신규 등록(저장 전) 단계의 승선 경력 — AI가 채워준 값은 물론, 사람이 직접 행을 추가/삭제/
  // 수정할 수도 있다(선원 id가 아직 없어 이 단계에선 addSeaServiceRecord를 바로 못 부르고,
  // 저장 성공 직후 handleSave에서 한꺼번에 생성한다).
  const addPendingSeaRecord = () => setPendingSeaServiceRecords(prev => [...prev, {
    ship_name: '', ship_type: '', rank: '', sign_on_date: '', sign_off_date: '',
    owner_company_name: '', ship_manager_name: '', manning_agency_name: '', sign_off_reason: '', sign_off_reason_id: '',
  }]);
  const updatePendingSeaRecord = (idx: number, field: keyof PendingSeaServiceRecord, value: string | boolean) =>
    setPendingSeaServiceRecords(prev => prev.map((r, i) => i === idx ? { ...r, [field]: value } : r));
  const removePendingSeaRecord = (idx: number) => setPendingSeaServiceRecords(prev => prev.filter((_, i) => i !== idx));

  // 승선 경력의 선박명이 우리 ships 목록과 (공백 정리 후) 대소문자 무시하고 정확히 일치하면
  // 그 선박을 "당사 관리 선박"으로 본다 — 선주/플릿은 이 선박의 owner_id/fleet_id로 역추적.
  const matchManagedShip = (shipName: string): Ship | undefined => {
    const norm = shipName.trim().toLowerCase();
    if (!norm) return undefined;
    return allShips.find(s => s.name.trim().toLowerCase() === norm);
  };

  // AI 추천 배치 선박에서 바로 교대 계획을 작성 — 선박명이 우리 선박 목록과 매칭되면 선박까지
  // 미리 채운 작성 화면을 새 탭으로 연다(사용자 요청 2026-12-03). 같은 선박으로 이미
  // 임시저장/결재중인 계획이 있으면 그 작성 화면에서 포함/신규 여부를 물어본다.
  const handleCreateRotationPlanForShip = (shipName: string) => {
    if (!id) return;
    const ship = matchManagedShip(shipName);
    if (!ship) {
      toast({ title: t('선박을 자동으로 찾지 못했습니다'), description: t('교대 계획 작성 화면에서 선박을 직접 선택하세요.') });
    }
    const qs = ship ? `boarding=${id}&ship=${ship.id}` : `boarding=${id}`;
    openNewTab(`/crew-rotation/new?${qs}`, t('교대계획 작성'), true);
  };

  const parseBool = (val: string): boolean | null => val === 'yes' ? true : val === 'no' ? false : null;
  const parseOptional = (val: string): string | null => (val && val !== 'none') ? val : null;

  // 이름(영문)+생년월일 또는 여권/선원수첩 번호가 같은(soft-delete 안 된) 선원을 찾는다.
  // 각 조건을 따로 조회해 합치는 방식 — supabase .or()에 값을 직접 넣으면 특수문자(쉼표 등)
  // 이스케이프 문제가 생길 수 있어 피한다.
  const checkDuplicateCrew = async (): Promise<DuplicateCandidate[]> => {
    const cols = 'id,name,name_english,date_of_birth,passport_number,seaman_book_number';
    const found = new Map<string, DuplicateCandidate>();
    const addAll = (rows: DuplicateCandidate[] | null) => rows?.forEach(r => found.set(r.id, r));

    if (formData.name_english.trim() && formData.date_of_birth) {
      const { data } = await supabase.from('crew_members').select(cols)
        .is('deleted_at', null)
        .ilike('name_english', formData.name_english.trim())
        .eq('date_of_birth', formData.date_of_birth);
      addAll(data);
    }
    if (formData.passport_number.trim()) {
      const { data } = await supabase.from('crew_members').select(cols)
        .is('deleted_at', null).eq('passport_number', formData.passport_number.trim());
      addAll(data);
    }
    if (formData.seaman_book_number.trim()) {
      const { data } = await supabase.from('crew_members').select(cols)
        .is('deleted_at', null).eq('seaman_book_number', formData.seaman_book_number.trim());
      addAll(data);
    }
    return [...found.values()];
  };

  // 중복 확인 다이얼로그에서 "기존 선원 정보로 이동"을 고른 경우 — 실제로는 아무것도 저장하지
  // 않고 onSaved(기존 id)를 그대로 호출해 "저장 완료 후 이동" 로직을 재사용한다.
  const handleUseExistingCrew = (existingId: string) => {
    setDuplicateDialogOpen(false);
    onSaved(existingId);
  };

  const handleDeleteDuplicatesAndReregister = async () => {
    setResolvingDuplicate(true);
    try {
      const me = await getCurrentUser();
      if (!me) return;
      const { error } = await crewService.softDelete(duplicateCandidates.map(d => d.id), me.id);
      if (error) { toast({ title: t('기존 선원 삭제 실패'), description: error, variant: 'destructive' }); return; }
      setDuplicateDialogOpen(false);
      setDuplicateCheckBypassed(true);
      await handleSave(true);
    } finally {
      setResolvingDuplicate(false);
    }
  };

  const handleRegisterAsDifferentPerson = () => {
    setDuplicateDialogOpen(false);
    setDuplicateCheckBypassed(true);
    handleSave(true);
  };

  // skipDuplicateCheck: 중복 확인 다이얼로그의 선택지에서 바로 다시 호출할 때 쓴다.
  // setDuplicateCheckBypassed(true) 직후 곧바로 handleSave()를 부르면, 아직 리렌더 전이라
  // 이 함수 클로저 안의 duplicateCheckBypassed는 여전히 이전 값(false)이라 검사를 또 통과
  // 못하고 다이얼로그가 다시 떠버린다(상태 업데이트는 비동기) — 그래서 파라미터로 직접 넘긴다.
  const handleSave = async (skipDuplicateCheck = false) => {
    if (!formData.name_english || !formData.rank_id) {
      toast({ title: t('필수 항목 누락'), description: t('이름(영문)과 직급은 필수입니다.'), variant: 'destructive' });
      return;
    }
    if (isNew && !duplicateCheckBypassed && !skipDuplicateCheck) {
      const dups = await checkDuplicateCrew();
      if (dups.length > 0) {
        setDuplicateCandidates(dups);
        setDuplicateDialogOpen(true);
        return;
      }
    }
    try {
      setSaving(true);
      let photoUrl = formData.photo_url;
      if (selectedFile) { const u = await uploadPhoto(); if (u) photoUrl = u; }

      const certsWithFiles = await Promise.all(
        certificates.filter(c => c.name.trim()).map(async (cert, idx) => {
          const file = certFiles[idx];
          if (file) {
            const ext = file.name.split('.').pop();
            const path = `crew-certificates/${Date.now()}_${Math.random().toString(36).substring(7)}.${ext}`;
            const { error } = await supabase.storage.from('documents').upload(path, file);
            if (!error) return { ...cert, file_path: path, file_name: file.name };
          }
          return cert;
        })
      );

      let rankName = '';
      if (formData.rank_id) {
        const { data: rd } = await supabase.from('ranks').select('name').eq('id', formData.rank_id).single();
        if (rd) rankName = rd.name;
      }

      const updateData: Record<string, unknown> = {
        name: formData.name,
        name_english: formData.name_english || null,
        name_chinese: formData.name_chinese || null,
        rank_id: formData.rank_id,
        rank: rankName,
        nationality: formData.nationality || null,
        date_of_birth: formData.date_of_birth || null,
        desired_embark_date: formData.desired_embark_date || null,
        phone: formData.contact_phone || null,
        email: formData.contact_email || null,
        photo_url: photoUrl || null,
        height: formData.height ? parseFloat(formData.height) : null,
        weight: formData.weight ? parseFloat(formData.weight) : null,
        blood_type: parseOptional(formData.blood_type),
        shoe_size: formData.shoe_size || null,
        coverall_size: formData.coverall_size || null,
        clothing_size: formData.clothing_size || null,
        eye_color: formData.eye_color || null,
        place_of_birth: formData.place_of_birth || null,
        religion: formData.religion || null,
        education: formData.education || null,
        smoking: parseBool(formData.smoking),
        drinking: parseBool(formData.drinking),
        marital_status: parseOptional(formData.marital_status),
        children_sons: formData.children_sons ? parseInt(formData.children_sons) : null,
        children_daughters: formData.children_daughters ? parseInt(formData.children_daughters) : null,
        english_read_write: parseOptional(formData.english_read_write),
        english_speak_listen: parseOptional(formData.english_speak_listen),
        other_languages: formData.other_languages || null,
        job_ability: formData.job_ability || null,
        motivation: formData.motivation || null,
        previous_illness: formData.previous_illness || null,
        drug_test_date: formData.drug_test_date || null,
        drug_test_result: parseOptional(formData.drug_test_result),
        physical_exam_date: formData.physical_exam_date || null,
        physical_exam_result: parseOptional(formData.physical_exam_result),
        yellow_fever_vaccination: parseBool(formData.yellow_fever_vaccination),
        yellow_fever_date: formData.yellow_fever_date || null,
        passport_number: formData.passport_number || null,
        passport_expiry: formData.passport_expiry || null,
        seaman_book_number: formData.seaman_book_number || null,
        seaman_book_expiry: formData.seaman_book_expiry || null,
        seaman_book_flag_number: formData.seaman_book_flag_number || null,
        seaman_book_flag_expiry: formData.seaman_book_flag_expiry || null,
        sid: formData.sid || null,
        owner_employee_number: formData.owner_employee_number || null,
        emergency_contacts: emergencyContacts.filter(c => c.name || c.phone),
        certificates: certsWithFiles,
        updated_at: new Date().toISOString(),
      };

      if (isNew) {
        const { data: newCrew, error } = await supabase
          .from('crew_members')
          .insert({
            ...updateData,
            current_status: 'registered',
            status: 'registered',
            created_at: new Date().toISOString(),
            registration_source: aiPrefillApplied ? 'ai_resume' : null,
          })
          .select().single();
        if (error) throw new Error(error.message);

        // 승선 경력(입사 전) — "승선 경력" 탭에서 확정한 행들을 저장 성공 직후 별도 테이블에 생성.
        // 필수(선박명/승선일)가 비어있는 빈 행은 건너뛴다(사용자가 "추가"만 하고 안 채운 경우).
        let seaServiceAdded = 0;
        for (const rec of pendingSeaServiceRecords.filter(r => r.ship_name.trim() && r.sign_on_date.trim())) {
          // "당사 승선 경력으로 등록"을 고른 행은 company_assignment로 — 수당 등 경력 계산에서
          // 당사 재직 기간으로 집계되려면 이 구분이 실제로 중요하다(사용자 요청).
          const matchedShip = rec.treat_as_company_assignment ? matchManagedShip(rec.ship_name) : undefined;
          try {
            await addSeaServiceRecord({
              crew_member_id: newCrew.id,
              record_type: matchedShip ? 'company_assignment' : 'pre_company',
              ship_id: matchedShip?.id || undefined,
              ship_name: rec.ship_name,
              ship_type: rec.ship_type || undefined,
              rank: rec.rank || '-',
              sign_on_date: rec.sign_on_date,
              sign_off_date: rec.sign_off_date || undefined,
              owner_company_name: rec.owner_company_name || undefined,
              ship_manager_name: rec.ship_manager_name || undefined,
              manning_agency_name: rec.manning_agency_name || undefined,
              sign_off_reason_id: rec.sign_off_reason_id || undefined,
            });
            seaServiceAdded++;
          } catch (e) {
            console.error('승선경력 등록 실패:', e);
          }
        }

        toast({
          title: t('등록 완료'),
          description: seaServiceAdded > 0
            ? t('선원이 등록되었습니다. 승선 경력 {{count}}건도 함께 등록되었습니다.', { count: seaServiceAdded })
            : t('선원이 등록되었습니다.'),
        });
        onSaved(newCrew.id, { viaAi: aiPrefillApplied });
      } else {
        const { error } = await supabase.from('crew_members').update(updateData).eq('id', id!);
        if (error) throw new Error(error.message);
        await loadCrew(id!);
        setSelectedFile(null);
        setCertFiles({});
        toast({ title: t('저장 완료'), description: t('선원 정보가 수정되었습니다.') });
        onSaved(id!);
      }
    } catch (error) {
      console.error(error);
      toast({ title: t('저장 실패'), description: String(error instanceof Error ? error.message : error), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const openCertFile = (path: string) => {
    window.open(getFileUrl('documents', path), '_blank');
  };

  const selectedRank = ranks.find(r => r.id === formData.rank_id);
  const shipContextParts = shipContext
    ? [shipContext.ownerName, shipContext.fleetName, shipContext.shipName].filter(Boolean)
    : [];
  const rankGradeLabel = selectedRank
    ? `${selectedRank.rank_code}${currentGrade ? `(${currentGrade})` : ''}`
    : '';

  // 탭 제목을 이름만이 아니라 "직급 이름"으로 유지 — 목록에서 열 때 붙는 제목은 그 시점의
  // 직급코드로 고정되므로, 직급/이름을 이 화면에서 고쳤을 때도 탭 제목이 따라가도록 갱신한다.
  // 탭은 비활성 상태에서도(display:none) 컴포넌트가 계속 마운트돼 있으므로, activeTabId가
  // "지금 화면에 보이는 다른 탭"으로 바뀌어도 이 effect는 여전히 실행된다 — activeTabId를
  // 무조건 내 탭이라고 믿으면 그 다른 탭의 제목을 이 선원 이름으로 덮어써 버리게 된다.
  // 실제로 활성화된 탭의 경로가 이 선원의 상세 경로일 때만(=이 패널이 진짜 보이고 있을 때만) 갱신한다.
  useEffect(() => {
    if (!activeTabId || isNew || !id) return;
    const activeTab = tabs.find(t => t.id === activeTabId);
    if (!activeTab || activeTab.path !== `/crew/${id}`) return;
    const label = [selectedRank?.rank_code, crewDisplayName(formData)].filter(Boolean).join(' ');
    // updateTab은 값이 같아도 항상 tabs 배열을 새로 만들어 리렌더를 일으킨다 — tabs가 이 effect의
    // 의존성이므로, 제목이 이미 같은데도 매번 updateTab을 부르면 리렌더→effect 재실행→updateTab→
    // 리렌더…로 무한루프에 빠진다(실제로 선원카드가 빈 화면이 되는 원인이었음). 이미 같으면 건너뛴다.
    if (label && activeTab.title !== label) updateTab(activeTabId, { title: label });
  }, [activeTabId, tabs, isNew, id, selectedRank?.rank_code, formData.name, formData.name_english, updateTab]);

  useEffect(() => { setPayrollPage(1); }, [payrollShipFilter, payrollYearFilter]);
  useEffect(() => { setSickPayHistoryPage(1); }, [sickPayHistoryShipFilter, sickPayHistoryYearFilter]);

  const openPayslipModal = async (payslipId: string) => {
    setPayslipModalOpen(true);
    setViewingPayslip(null);
    setViewingPayslipLoading(true);
    try {
      const data = await crewPayrollService.getPayslipById(payslipId);
      setViewingPayslip(data);
    } finally {
      setViewingPayslipLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-32">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  const PAYROLL_PAGE_SIZE = 10;
  const payrollYearOptions = [...new Set(payrollHistory.map(r => r.year_month.slice(0, 4)))].sort().reverse();
  const payrollShipOptions = [...new Set(payrollHistory.map(r => r.ship_name).filter(Boolean))].sort();
  const filteredPayrollHistory = payrollHistory.filter(r =>
    (payrollYearFilter === 'all' || r.year_month.startsWith(payrollYearFilter)) &&
    (payrollShipFilter === 'all' || r.ship_name === payrollShipFilter)
  );
  const payrollTotalPages = Math.max(1, Math.ceil(filteredPayrollHistory.length / PAYROLL_PAGE_SIZE));
  const pagedPayrollHistory = filteredPayrollHistory.slice((payrollPage - 1) * PAYROLL_PAGE_SIZE, payrollPage * PAYROLL_PAGE_SIZE);

  // 상병급여 이력도 지급된 급여명세와 완전히 동일한 필터/페이징 로직을 쓴다.
  const SICK_PAY_PAGE_SIZE = 10;
  const sickPayHistoryYearOptions = [...new Set(sickPayHistory.map(r => r.year_month.slice(0, 4)))].sort().reverse();
  const sickPayHistoryShipOptions = [...new Set(sickPayHistory.map(r => r.ship_name).filter(Boolean))].sort();
  const filteredSickPayHistory = sickPayHistory.filter(r =>
    (sickPayHistoryYearFilter === 'all' || r.year_month.startsWith(sickPayHistoryYearFilter)) &&
    (sickPayHistoryShipFilter === 'all' || r.ship_name === sickPayHistoryShipFilter)
  );
  const sickPayHistoryTotalPages = Math.max(1, Math.ceil(filteredSickPayHistory.length / SICK_PAY_PAGE_SIZE));
  const pagedSickPayHistory = filteredSickPayHistory.slice((sickPayHistoryPage - 1) * SICK_PAY_PAGE_SIZE, sickPayHistoryPage * SICK_PAY_PAGE_SIZE);
  const viewingSickPayEntries = sickPayHistory.filter(r => r.record_id === viewingSickPayRecordId);

  const formBody = (
    <>
      {isNew && aiPrefillApplied && (
        <div className="flex items-center justify-between gap-3 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-3">
          <span>{t('AI가 이력서에서 추출한 내용이 채워져 있습니다. 저장 전 각 항목을 꼭 확인/수정하세요.')}</span>
          <Button
            type="button" variant="outline" size="sm" className="h-7 text-xs gap-1 shrink-0 bg-white"
            onClick={() => { if (aiPrefillRef.current) applyAiPrefill(aiPrefillRef.current); }}
          >
            {t('AI 추출값으로 되돌리기')}
          </Button>
        </div>
      )}
      {/* 사진 + 선주/플릿/선박·직급/이름(국적) — 어느 탭에서든 항상 보이도록 탭 밖에 배치 */}
      <div className="flex items-center gap-4 p-4 bg-gray-50 rounded-lg">
        <div className="flex flex-col items-center gap-1.5 shrink-0">
          {previewUrl ? (
            <div className="relative">
              <img
                src={previewUrl}
                alt=""
                className="w-20 h-20 rounded-full object-cover border-2 border-gray-200 cursor-pointer hover:opacity-80"
                onClick={() => setPhotoModalOpen(true)}
              />
              <button type="button" onClick={() => { setSelectedFile(null); setPreviewUrl(''); f('photo_url', ''); }} className="absolute -top-1 -right-1 bg-red-500 text-white rounded-full p-0.5">
                <X className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <div className="w-20 h-20 rounded-full bg-gray-200 flex items-center justify-center border-2 border-gray-200">
              <User className="w-10 h-10 text-gray-400" />
            </div>
          )}
          <Label htmlFor="photo-input" className="cursor-pointer">
            <div className="inline-flex items-center gap-1 px-2 py-1 bg-white border rounded-md hover:bg-gray-50 text-[11px]">
              <Upload className="w-3 h-3" />{t('사진 업로드')}
            </div>
          </Label>
          <Input id="photo-input" type="file" accept="image/jpeg,image/jpg,image/png,image/webp" onChange={handleFileSelect} className="hidden" />
        </div>
        <div>
          {shipContextParts.length > 0 && (
            <div className="flex items-center gap-1.5 text-sm text-gray-500 mb-0.5">
              {shipContextParts.map((part, i) => (
                <span key={i} className="flex items-center gap-1.5">
                  {i > 0 && <span className="text-gray-300">|</span>}
                  {part}
                </span>
              ))}
            </div>
          )}
          <div className="text-xl font-bold text-gray-900 flex items-center flex-wrap gap-1.5">
            {rankGradeLabel && <span className="text-blue-700 mr-0.5">{rankGradeLabel}</span>}
            {crewDisplayName(formData) || (isNew ? t('새 선원 등록') : t('선원 정보 수정'))}
            {formData.nationality && <span className="text-gray-400 font-normal">({formData.nationality})</span>}
            {registrationSource === 'ai_resume' && (
              <Badge variant="outline" className="text-[11px] font-normal gap-1 border-blue-300 text-blue-600 bg-blue-50 align-middle">
                <Sparkles className="w-3 h-3" />{t('AI 이력서 등록')}
              </Badge>
            )}
          </div>
        </div>
      </div>

      <Dialog open={photoModalOpen} onOpenChange={setPhotoModalOpen}>
        <DialogContent className="max-w-2xl p-2 bg-transparent border-none shadow-none">
          <DialogTitle className="sr-only">{t('선원 사진')}</DialogTitle>
          <img src={previewUrl} alt="" className="w-full h-auto rounded-lg" />
        </DialogContent>
      </Dialog>

      {!isNew && <CrewResumeDialog open={resumeDialogOpen} onOpenChange={setResumeDialogOpen} crewId={id!} />}

      <AlertDialog open={duplicateDialogOpen} onOpenChange={setDuplicateDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('이미 등록된 선원과 일치하는 것 같습니다')}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-gray-700">
                <p>{t('이름(영문)+생년월일 또는 여권·선원수첩 번호가 같은 선원이 이미 있습니다:')}</p>
                <ul className="list-disc pl-4 space-y-0.5">
                  {duplicateCandidates.map(d => (
                    <li key={d.id}>
                      {d.name_english || d.name}
                      {d.date_of_birth && ` (${d.date_of_birth})`}
                      {d.passport_number && ` · ${t('여권')} ${d.passport_number}`}
                    </li>
                  ))}
                </ul>
                <p>{t('동일 인물이 시스템에 중복 등록되지 않도록, 아래 중 하나를 선택하세요.')}</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col sm:flex-col gap-2">
            <Button variant="outline" className="w-full justify-start" onClick={() => handleUseExistingCrew(duplicateCandidates[0].id)}>
              {t('기존 선원 정보로 이동 — 거기에 계속 입력')}
            </Button>
            <Button variant="destructive" className="w-full justify-start" onClick={handleDeleteDuplicatesAndReregister} disabled={resolvingDuplicate}>
              {t('기존 데이터 삭제 후 새로 등록')}
            </Button>
            <Button variant="secondary" className="w-full justify-start" onClick={handleRegisterAsDifferentPerson}>
              {t('다른 사람입니다 — 그래도 새 선원으로 등록')}
            </Button>
            <AlertDialogCancel className="w-full mt-0">{t('닫기(아무것도 하지 않음)')}</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 탭 — 실제 인덱스카드를 뽑아 본 것처럼, 선택된 탭이 카드 본문과 이어지는 하나의
          종이처럼 보이도록 테두리가 맞물리게 만든다. */}
      <Tabs defaultValue="basic" onValueChange={scrollToTop}>
        <TabsList className="inline-flex w-full h-9 items-stretch justify-start gap-1 bg-transparent p-0 rounded-none border-b border-gray-300">
          <TabsTrigger value="basic" className={CARD_TAB_CLASS}>{t('기본정보')}</TabsTrigger>
          <TabsTrigger value="certificates" className={CARD_TAB_CLASS}>
            {t('증서')}{certificates.length > 0 && <span className="ml-1 bg-blue-100 text-blue-700 rounded-full px-1.5">{certificates.length}</span>}
          </TabsTrigger>
          <TabsTrigger value="emergency" className={CARD_TAB_CLASS}>{t('비상연락망')}</TabsTrigger>
          {isNew && (
            <TabsTrigger value="pending_sea_service" className={CARD_TAB_CLASS}>
              {t('승선 경력')}{pendingSeaServiceRecords.length > 0 && <span className="ml-1 bg-green-100 text-green-700 rounded-full px-1.5">{pendingSeaServiceRecords.length}</span>}
            </TabsTrigger>
          )}
          {!isNew && (
            <>
              <TabsTrigger value="sea_service" className={CARD_TAB_CLASS}>
                {t('승선경력')}{seaServiceRecords.length > 0 && <span className="ml-1 bg-green-100 text-green-700 rounded-full px-1.5">{seaServiceRecords.length}</span>}
              </TabsTrigger>
              <TabsTrigger value="contracts" className={CARD_TAB_CLASS}>
                {t('계약')}{contracts.length > 0 && <span className="ml-1 bg-teal-100 text-teal-700 rounded-full px-1.5">{contracts.length}</span>}
              </TabsTrigger>
              <TabsTrigger value="training" className={CARD_TAB_CLASS}>
                {t('교육이력')}{trainingRecords.length > 0 && <span className="ml-1 bg-purple-100 text-purple-700 rounded-full px-1.5">{trainingRecords.length}</span>}
              </TabsTrigger>
              <TabsTrigger value="evaluations" className={CARD_TAB_CLASS}>
                {t('고과')}{evaluations.length > 0 && <span className="ml-1 bg-yellow-100 text-yellow-700 rounded-full px-1.5">{evaluations.length}</span>}
              </TabsTrigger>
              <TabsTrigger value="medical" className={CARD_TAB_CLASS}>
                {t('상병기록')}{medicalRecords.length > 0 && <span className="ml-1 bg-orange-100 text-orange-700 rounded-full px-1.5">{medicalRecords.length}</span>}
              </TabsTrigger>
              <TabsTrigger value="salary_records" className={CARD_TAB_CLASS}>
                {t('급여이력')}{(payrollHistory.length + salaryRecords.length + sickPayHistory.length) > 0 && <span className="ml-1 bg-yellow-100 text-yellow-700 rounded-full px-1.5">{payrollHistory.length + salaryRecords.length + sickPayHistory.length}</span>}
              </TabsTrigger>
              <TabsTrigger value="interviews" className={CARD_TAB_CLASS}>
                {t('면담일지')}{interviewLogs.length > 0 && <span className="ml-1 bg-teal-100 text-teal-700 rounded-full px-1.5">{interviewLogs.length}</span>}
              </TabsTrigger>
              <TabsTrigger value="ai_evaluation" className={CARD_TAB_CLASS}>
                <Sparkles className="h-3 w-3 mr-1 text-blue-600" />{t('AI 선원 평가')}
                {aiEvalLogs.length > 0 && <span className="ml-1 bg-blue-100 text-blue-700 rounded-full px-1.5">{aiEvalLogs.length}</span>}
              </TabsTrigger>
            </>
          )}
        </TabsList>
        <div className="bg-white border border-gray-300 rounded-b-lg shadow-sm -mt-px p-4">

        {/* 기본 정보 */}
        <TabsContent value="basic" className="space-y-3 mt-3 data-[state=inactive]:hidden">
          {identityFieldsLocked && (
            <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded px-2 py-1.5">
              {t('대기/승선/하선 단계로 넘어간 선원은 이름·직급·국적·생년월일을 수정할 수 없습니다.')}
            </p>
          )}
          <SectionDivider>{t('필수정보')}</SectionDivider>
          <div className="grid grid-cols-2 gap-3">
            <FieldRow label={t('이름 (영문) *')}><Input value={formData.name_english} onChange={e => f('name_english', e.target.value)} className="h-9 flex-1" placeholder="HONG GIL DONG" disabled={identityFieldsLocked} /></FieldRow>
            <div className="flex items-center gap-3">
              <FieldRow label={t('직급 *')}>
                {/* 직급은 선원 발령(승진/강등 발령)으로만 바꿀 수 있다 — 신규 등록 시에만 여기서 지정한다. */}
                <Select value={formData.rank_id} onValueChange={v => f('rank_id', v)} disabled={!isNew}>
                  <SelectTrigger className="h-9 flex-1 disabled:bg-gray-50" title={!isNew ? t('직급은 선원 발령(승진/강등 발령)에서만 변경할 수 있습니다.') : undefined}>
                    <SelectValue placeholder={t('직급 선택')} />
                  </SelectTrigger>
                  <SelectContent>{ranks.map(r => <SelectItem key={r.id} value={r.id}>{r.rank_code}</SelectItem>)}</SelectContent>
                </Select>
              </FieldRow>
              <FieldRow label={t('등급')}>
                <Input value={currentGrade || ''} className="h-9 flex-1 bg-gray-50" disabled placeholder={t('배정된 선박의 급여표 기준')} title={t('등급은 선원 발령(배승)에서만 변경할 수 있습니다.')} />
              </FieldRow>
            </div>
          </div>

          {formData.nationality === 'KR' && (
            <div className="grid grid-cols-2 gap-3">
              <FieldRow label={t('이름 (한국어)')}><Input value={formData.name} onChange={e => f('name', e.target.value)} className="h-9 flex-1" placeholder="홍길동" disabled={identityFieldsLocked} /></FieldRow>
              <FieldRow label={t('이름 (한자)')}><Input value={formData.name_chinese} onChange={e => f('name_chinese', e.target.value)} className="h-9 flex-1" placeholder="洪吉童" disabled={identityFieldsLocked} /></FieldRow>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <FieldRow label={t('국적')}>
              <Select value={formData.nationality} onValueChange={v => f('nationality', v)} disabled={identityFieldsLocked}>
                <SelectTrigger className="h-9 flex-1"><SelectValue placeholder={t('국적 선택')} /></SelectTrigger>
                <SelectContent>{nationalities.map(n => <SelectItem key={n.id} value={n.country_code}>{i18n.language === 'en' ? n.country_name_en : n.country_name_ko} ({n.country_code})</SelectItem>)}</SelectContent>
              </Select>
            </FieldRow>
            <FieldRow label={t('출생지')}><Input value={formData.place_of_birth} onChange={e => f('place_of_birth', e.target.value)} className="h-9 flex-1" placeholder="예: Jakarta, Indonesia" /></FieldRow>
            <FieldRow label={t('생년월일')}>
              <Input type="date" value={formData.date_of_birth} onChange={e => f('date_of_birth', e.target.value)} className="h-9 flex-1" disabled={identityFieldsLocked} />
            </FieldRow>
            <FieldRow label={t('나이')}>
              <Input value={formData.date_of_birth ? t('{{age}}세', { age: calculateAge(formData.date_of_birth) }) : ''} className="h-9 flex-1 bg-gray-50" disabled />
            </FieldRow>
            <FieldRow label={t('연락처')}><Input value={formData.contact_phone} onChange={e => f('contact_phone', e.target.value)} className="h-9 flex-1" /></FieldRow>
            <FieldRow label={t('이메일')}><Input type="email" value={formData.contact_email} onChange={e => f('contact_email', e.target.value)} className="h-9 flex-1" /></FieldRow>
            {/* 선주가 부여한 사번 — 있으면 입력(관리비 청구서의 "급여&수당" 탭 "사번" 열에
                자동으로 들어간다. 사용자 요청 2026-12-04). */}
            <FieldRow label={t('선주 사번')}><Input value={formData.owner_employee_number} onChange={e => f('owner_employee_number', e.target.value)} className="h-9 flex-1" placeholder={t('선주가 부여한 사번이 있는 경우만 입력')} /></FieldRow>
          </div>

          <div className="border-t pt-3 space-y-3">
          <SectionDivider>{t('신체 정보')}</SectionDivider>
          <div className="grid grid-cols-2 gap-3">
            <FieldRow label={t('키 (cm)')}><Input type="number" value={formData.height} onChange={e => f('height', e.target.value)} className="h-9 flex-1" placeholder="170" /></FieldRow>
            <FieldRow label={t('몸무게 (kg)')}><Input type="number" value={formData.weight} onChange={e => f('weight', e.target.value)} className="h-9 flex-1" placeholder="70" /></FieldRow>
            <FieldRow label="BMI">
              <Input value={calculateBMI(formData.height, formData.weight) || ''} className="h-9 flex-1 bg-gray-50" disabled placeholder={t('키·몸무게 입력 시 자동 계산')} />
            </FieldRow>
            <FieldRow label={t('혈액형')}>
              <Select value={formData.blood_type} onValueChange={v => f('blood_type', v)}>
                <SelectTrigger className="h-9 flex-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t('선택 안함')}</SelectItem>
                  {BLOOD_TYPES.map(bt => <SelectItem key={bt} value={bt}>{bt}</SelectItem>)}
                </SelectContent>
              </Select>
            </FieldRow>
            <FieldRow label={t('신발 사이즈 (mm)')}>
              <Select value={formData.shoe_size} onValueChange={v => f('shoe_size', v)}>
                <SelectTrigger className="h-9 flex-1"><SelectValue placeholder={t('신발 사이즈')} /></SelectTrigger>
                <SelectContent>{SHOE_SIZES.map(s => <SelectItem key={s} value={s}>{s} mm</SelectItem>)}</SelectContent>
              </Select>
            </FieldRow>
            <FieldRow label={t('작업복 사이즈')}>
              <Select value={formData.coverall_size} onValueChange={v => f('coverall_size', v)}>
                <SelectTrigger className="h-9 flex-1"><SelectValue placeholder={t('작업복 사이즈')} /></SelectTrigger>
                <SelectContent>{COVERALL_SIZES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
              </Select>
            </FieldRow>
          </div>

          <div className="border-t pt-3 space-y-3">
            <SectionDivider>{t('인적사항')}</SectionDivider>
            <div className="grid grid-cols-2 gap-3">
              <FieldRow label={t('종교')}>
                <Select value={formData.religion || '_none'} onValueChange={v => f('religion', v === '_none' ? '' : v)}>
                  <SelectTrigger className="h-9 flex-1"><SelectValue placeholder={t('종교 선택')} /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="_none">{t('선택 안함')}</SelectItem>
                    {RELIGIONS.map(r => <SelectItem key={r} value={r}>{t(r)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FieldRow>
              <FieldRow label={t('결혼 여부')}>
                <Select value={formData.marital_status} onValueChange={v => f('marital_status', v)}>
                  <SelectTrigger className="h-9 flex-1"><SelectValue placeholder={t('선택')} /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t('선택 안함')}</SelectItem>
                    {MARITAL_STATUSES.map(m => <SelectItem key={m.value} value={m.value}>{t(m.label)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FieldRow>
              <FieldRow label={t('자녀')}>
                <div className="flex items-center gap-1.5 flex-1">
                  <Input type="number" min="0" value={formData.children_sons} onChange={e => f('children_sons', e.target.value)} className="h-9 flex-1" placeholder="0" />
                  <span className="text-xs text-gray-500 shrink-0">{t('남')}</span>
                  <Input type="number" min="0" value={formData.children_daughters} onChange={e => f('children_daughters', e.target.value)} className="h-9 flex-1" placeholder="0" />
                  <span className="text-xs text-gray-500 shrink-0">{t('녀')}</span>
                </div>
              </FieldRow>
              <FieldRow label={t('학력')}><Input value={formData.education} onChange={e => f('education', e.target.value)} className="h-9 flex-1" placeholder={t('예: 고등학교 졸업')} /></FieldRow>
              <FieldRow label={t('흡연')}>
                <Select value={formData.smoking} onValueChange={v => f('smoking', v)}>
                  <SelectTrigger className="h-9 flex-1"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t('선택 안함')}</SelectItem>
                    <SelectItem value="yes">{t('흡연')}</SelectItem>
                    <SelectItem value="no">{t('비흡연')}</SelectItem>
                  </SelectContent>
                </Select>
              </FieldRow>
              <FieldRow label={t('음주')}>
                <Select value={formData.drinking} onValueChange={v => f('drinking', v)}>
                  <SelectTrigger className="h-9 flex-1"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t('선택 안함')}</SelectItem>
                    <SelectItem value="yes">{t('음주')}</SelectItem>
                    <SelectItem value="no">{t('비음주')}</SelectItem>
                  </SelectContent>
                </Select>
              </FieldRow>
            </div>
          </div>
        </div>
        {isNew && <TabNotesList items={notesForCategory(aiReviewNotes, 'basic_info')} />}
        </TabsContent>

        {/* 연락처 */}
        <TabsContent value="emergency" className="mt-3 data-[state=inactive]:hidden">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">{t('비상 연락처 및 가족 연락처')}</span>
              <Button type="button" variant="outline" size="sm" onClick={addContact} className="h-7 text-xs gap-1">
                <Plus className="h-3 w-3" />{t('추가')}
              </Button>
            </div>
            {emergencyContacts.length === 0 ? (
              <div className="text-center py-6 text-sm text-gray-400 border-2 border-dashed rounded-md">{t('연락처를 추가하세요.')}</div>
            ) : emergencyContacts.map((contact, idx) => (
              <div key={idx} className="p-3 border rounded-md bg-gray-50">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-gray-600">{t('연락처 {{n}}', { n: idx + 1 })}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => removeContact(idx)} className="h-6 w-6 p-0 text-red-500"><Trash2 className="h-3.5 w-3.5" /></Button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div><Label className="text-xs text-gray-500">{t('이름')}</Label><Input value={contact.name} onChange={e => updateContact(idx, 'name', e.target.value)} className="h-8 text-xs mt-0.5" /></div>
                  <div>
                    <Label className="text-xs text-gray-500">{t('관계')}</Label>
                    <Select value={contact.relationship} onValueChange={v => updateContact(idx, 'relationship', v)}>
                      <SelectTrigger className="h-8 text-xs mt-0.5"><SelectValue placeholder={t('관계 선택')} /></SelectTrigger>
                      <SelectContent>{RELATIONSHIPS.map(r => <SelectItem key={r} value={r} className="text-xs">{t(r)}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div><Label className="text-xs text-gray-500">{t('연락처')}</Label><Input value={contact.phone} onChange={e => updateContact(idx, 'phone', e.target.value)} className="h-8 text-xs mt-0.5" /></div>
                  <div><Label className="text-xs text-gray-500">{t('비고')}</Label><Input value={contact.note || ''} onChange={e => updateContact(idx, 'note', e.target.value)} className="h-8 text-xs mt-0.5" /></div>
                </div>
              </div>
            ))}
          </div>
          {isNew && <TabNotesList items={notesForCategory(aiReviewNotes, 'emergency_contacts')} />}
        </TabsContent>

        {/* 승선 경력(신규 등록, 저장 전) — AI가 채워준 값(있다면) + 직접 추가/수정. 저장 성공
            직후 handleSave에서 한꺼번에 sea_service_records 테이블에 생성된다. */}
        {isNew && (
          <TabsContent value="pending_sea_service" className="mt-3 data-[state=inactive]:hidden">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">{t('승선 경력 (입사 전)')}</span>
                <Button type="button" variant="outline" size="sm" onClick={addPendingSeaRecord} className="h-7 text-xs gap-1">
                  <Plus className="h-3 w-3" />{t('추가')}
                </Button>
              </div>
              {pendingSeaServiceRecords.length === 0 ? (
                <div className="text-center py-6 text-sm text-gray-400 border-2 border-dashed rounded-md">{t('승선 경력을 추가하세요.')}</div>
              ) : (
                <div className="overflow-x-auto no-scrollbar">
                  <table className="w-full text-xs">
                    <thead><tr className="border-b bg-gray-50/50">
                      <th className="text-left p-1.5 w-[160px]">{t('선박명')} *</th>
                      <th className="text-left p-1.5 w-[170px]">{t('당사 관리 선박')}</th>
                      <th className="text-left p-1.5 w-[110px]">{t('선종')}</th>
                      <th className="text-left p-1.5 w-[90px]">{t('직급')}</th>
                      <th className="text-left p-1.5 w-[130px]">{t('승선일')} *</th>
                      <th className="text-left p-1.5 w-[130px]">{t('하선일')}</th>
                      <th className="text-left p-1.5 w-[140px]">{t('선주사')}</th>
                      <th className="text-left p-1.5 w-[140px]">{t('선박관리사')}</th>
                      <th className="text-left p-1.5 w-[140px]">{t('매닝사')}</th>
                      <th className="text-left p-1.5 w-[150px]">{t('하선사유')}</th>
                      <th className="text-center p-1.5 w-[36px]"></th>
                    </tr></thead>
                    <tbody>
                      {pendingSeaServiceRecords.map((rec, idx) => {
                        const matchedShip = matchManagedShip(rec.ship_name);
                        const matchedOwnerName = matchedShip ? allCompanies.find(c => c.id === matchedShip.owner_id)?.name : undefined;
                        const matchedFleetName = matchedShip?.fleet_id ? allFleets.find(f => f.id === matchedShip.fleet_id)?.name : undefined;
                        return (
                        <tr key={idx} className={`border-b hover:bg-gray-50/50 ${rec.treat_as_company_assignment ? 'bg-emerald-50/60' : ''}`}>
                          <td className="p-1"><Input value={rec.ship_name} onChange={e => updatePendingSeaRecord(idx, 'ship_name', e.target.value)} className="h-7 text-xs" /></td>
                          <td className="p-1">
                            {matchedShip ? (
                              <label className="flex items-start gap-1.5 cursor-pointer">
                                <Checkbox
                                  checked={!!rec.treat_as_company_assignment}
                                  onCheckedChange={checked => {
                                    updatePendingSeaRecord(idx, 'treat_as_company_assignment', !!checked);
                                    // 당사 선박으로 확정하면 선주사/선박관리사/선박명/선종은 이력서 원문이
                                    // 아니라 우리 시스템에 등록된 값으로 덮어쓴다 — 당사 기록이 기준.
                                    if (checked && matchedShip) {
                                      updatePendingSeaRecord(idx, 'ship_name', matchedShip.name);
                                      if (matchedShip.ship_type) updatePendingSeaRecord(idx, 'ship_type', matchedShip.ship_type);
                                      updatePendingSeaRecord(idx, 'owner_company_name', matchedOwnerName || '');
                                      updatePendingSeaRecord(idx, 'ship_manager_name', companyManagerNameEn);
                                    }
                                  }}
                                  className="mt-0.5 shrink-0"
                                />
                                <span className="text-[11px] text-emerald-700 leading-tight">
                                  {t('당사 승선 경력으로 등록')}
                                  <br />
                                  <span className="text-gray-500">{[matchedOwnerName, matchedFleetName].filter(Boolean).join(' / ') || t('(당사 관리 선박)')}</span>
                                </span>
                              </label>
                            ) : (
                              <span className="text-gray-300 text-[11px]">-</span>
                            )}
                          </td>
                          <td className="p-1"><Input value={rec.ship_type} onChange={e => updatePendingSeaRecord(idx, 'ship_type', e.target.value)} className="h-7 text-xs" /></td>
                          <td className="p-1"><Input value={rec.rank} onChange={e => updatePendingSeaRecord(idx, 'rank', e.target.value)} className="h-7 text-xs" /></td>
                          <td className="p-1"><Input type="date" value={rec.sign_on_date} onChange={e => updatePendingSeaRecord(idx, 'sign_on_date', e.target.value)} className="h-7 text-xs" /></td>
                          <td className="p-1"><Input type="date" value={rec.sign_off_date} onChange={e => updatePendingSeaRecord(idx, 'sign_off_date', e.target.value)} className="h-7 text-xs" /></td>
                          <td className="p-1"><Input value={rec.owner_company_name} onChange={e => updatePendingSeaRecord(idx, 'owner_company_name', e.target.value)} className="h-7 text-xs" /></td>
                          <td className="p-1"><Input value={rec.ship_manager_name} onChange={e => updatePendingSeaRecord(idx, 'ship_manager_name', e.target.value)} className="h-7 text-xs" /></td>
                          <td className="p-1"><Input value={rec.manning_agency_name} onChange={e => updatePendingSeaRecord(idx, 'manning_agency_name', e.target.value)} className="h-7 text-xs" /></td>
                          <td className="p-1">
                            <Select value={rec.sign_off_reason_id || '_none'} onValueChange={v => updatePendingSeaRecord(idx, 'sign_off_reason_id', v === '_none' ? '' : v)}>
                              <SelectTrigger className="h-7 text-xs"><SelectValue placeholder={t('하선 사유 선택')} /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="_none" className="text-xs">{t('선택 안함')}</SelectItem>
                                {signOffReasons.map(r => <SelectItem key={r.id} value={r.id} className="text-xs">{r.name}</SelectItem>)}
                              </SelectContent>
                            </Select>
                            {rec.sign_off_reason && !rec.sign_off_reason_id && (
                              <p className="text-[10px] text-amber-600 mt-0.5 truncate" title={rec.sign_off_reason}>{t('이력서 원문')}: {rec.sign_off_reason}</p>
                            )}
                          </td>
                          <td className="p-1 text-center">
                            <Button type="button" variant="ghost" size="sm" onClick={() => removePendingSeaRecord(idx)} className="h-6 w-6 p-0 text-red-400 hover:text-red-600"><Trash2 className="h-3 w-3" /></Button>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="text-xs text-gray-400">{t('선박명과 승선일이 있는 행만 저장 시 승선 경력(입사 전)으로 함께 등록됩니다.')}</p>
              <TabNotesList items={notesForCategory(aiReviewNotes, 'sea_service')} />
            </div>
          </TabsContent>
        )}

        {/* 증서 */}
        <TabsContent value="certificates" className="mt-3 data-[state=inactive]:hidden">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">
                {t('보유 증서 ({{filled}}건 입력됨 / {{total}}건)', { filled: certificates.filter(c => c.number || c.issued_date || c.expiry_date).length, total: certificates.length })}
              </span>
              <div className="flex gap-2">
                {certificateTypes.length > 0 && certificates.length === 0 && (
                  <Button type="button" variant="default" size="sm" onClick={() => {
                    const newCerts = certificateTypes.map(ct => ({
                      name: `${ct.type_name_en}`,
                      number: '', issued_date: '', expiry_date: '', issuing_authority: '', no_expiry: !hasExpiryForNationality(ct),
                    }));
                    setCertificates(newCerts);
                  }} className="h-8 text-xs gap-1"><Plus className="h-3 w-3" />{t('전체 증서 불러오기')}</Button>
                )}
                {certificateTypes.length > 0 && certificates.length > 0 && (
                  <Button type="button" variant="outline" size="sm" onClick={() => {
                    const existingNames = new Set(certificates.map(c => c.name));
                    const newCerts = certificateTypes
                      .filter(ct => !existingNames.has(`${ct.type_name_en}`))
                      .map(ct => ({ name: `${ct.type_name_en}`, number: '', issued_date: '', expiry_date: '', issuing_authority: '', no_expiry: !hasExpiryForNationality(ct) }));
                    if (newCerts.length > 0) setCertificates(prev => [...prev, ...newCerts]);
                    else toast({ title: t('모든 증서 유형이 이미 추가되어 있습니다.') });
                  }} className="h-8 text-xs gap-1"><Plus className="h-3 w-3" />{t('누락 증서 추가')}</Button>
                )}
                <Button type="button" variant="outline" size="sm" onClick={() => addCert()} className="h-8 text-xs gap-1"><Plus className="h-3 w-3" />{t('직접 입력')}</Button>
              </div>
            </div>

            {certificates.length === 0 ? (
              <div className="text-center py-8 border-2 border-dashed rounded-md">
                <p className="text-sm text-gray-400 mb-2">{t('증서를 추가하세요.')}</p>
                {certificateTypes.length > 0 && (
                  <Button type="button" variant="outline" size="sm" onClick={() => {
                    setCertificates(certificateTypes.map(ct => ({
                      name: `${ct.type_name_en}`,
                      number: '', issued_date: '', expiry_date: '', issuing_authority: '', no_expiry: !hasExpiryForNationality(ct),
                    })));
                  }} className="text-xs gap-1"><Plus className="h-3 w-3" />{t('등록된 증서 유형 전체 불러오기 ({{count}}건)', { count: certificateTypes.length })}</Button>
                )}
              </div>
            ) : (
              <>
                {/* 카테고리별 그룹핑 */}
                {(() => {
                  const grouped: Record<string, { cert: Certificate; idx: number }[]> = {};
                  certificates.forEach((cert, idx) => {
                    const matchedType = certificateTypes.find(ct => cert.name === `${ct.type_name_en}`);
                    const category = matchedType?.category || 'custom';
                    if (!grouped[category]) grouped[category] = [];
                    grouped[category].push({ cert, idx });
                  });
                  const categoryOrder = [...certificateCategories.map(c => c.code), 'custom'];
                  return categoryOrder.filter(cat => grouped[cat]?.length > 0).map(category => (
                    <div key={category} className="space-y-1.5">
                      <div className="flex items-center gap-2 pt-2">
                        <Badge variant="outline" className="text-xs font-semibold">
                          {category === 'custom' ? t('직접 입력') : certificateCategories.find(c => c.code === category)?.name || category}
                        </Badge>
                        <div className="flex-1 border-t border-gray-200" />
                      </div>
                      <div className="overflow-x-auto no-scrollbar">
                        <table className="w-full text-xs table-fixed">
                          <thead><tr className="border-b bg-gray-50/50">
                            <th className="text-left p-1.5 w-[200px]">{t('증서명')}</th>
                            <th className="text-left p-1.5 w-[120px]">{t('증서번호')}</th>
                            <th className="text-left p-1.5 w-[110px]">{t('발급일')}</th>
                            <th className="text-left p-1.5 w-[110px]">{t('만료일')}</th>
                            <th className="text-left p-1.5 w-[120px]">{t('발급기관')}</th>
                            <th className="text-left p-1.5 w-[100px]">{t('파일')}</th>
                            <th className="text-center p-1.5 w-[36px]"></th>
                          </tr></thead>
                          <tbody>
                            {grouped[category].map(({ cert, idx }) => {
                              const hasData = !!(cert.number || cert.issued_date || cert.expiry_date);
                              return (
                                <tr key={idx} className={`border-b ${hasData ? 'bg-blue-50/30' : 'hover:bg-gray-50/50'}`}>
                                  <td className="p-1">
                                    {category === 'custom' ? (
                                      <Input value={cert.name} onChange={e => updateCert(idx, 'name', e.target.value)} className="h-7 text-xs" placeholder={t('증서명')} />
                                    ) : (
                                      <span className="text-xs px-1 truncate block" title={cert.name}>{cert.name}</span>
                                    )}
                                  </td>
                                  <td className="p-1"><Input value={cert.number || ''} onChange={e => updateCert(idx, 'number', e.target.value)} className="h-7 text-xs" placeholder={t('번호')} /></td>
                                  <td className="p-1"><Input type="date" value={cert.issued_date || ''} onChange={e => handleIssuedDate(idx, e.target.value)} className="h-7 text-xs" /></td>
                                  <td className="p-1">
                                    {cert.no_expiry ? (
                                      <span className="text-xs text-gray-400 px-1 cursor-pointer" onClick={() => handleNoExpiry(idx, false)}>{t('무기한')}</span>
                                    ) : (
                                      <Input type="date" value={cert.expiry_date || ''} onChange={e => updateCert(idx, 'expiry_date', e.target.value)} className="h-7 text-xs" />
                                    )}
                                  </td>
                                  <td className="p-1"><Input value={cert.issuing_authority || ''} onChange={e => updateCert(idx, 'issuing_authority', e.target.value)} className="h-7 text-xs" placeholder={t('기관')} /></td>
                                  <td className="p-1">
                                    {cert.file_name ? (
                                      <div className="flex items-center gap-1 text-xs text-blue-600">
                                        <span className="truncate cursor-pointer" onClick={() => cert.file_path && openCertFile(cert.file_path)}>{cert.file_name.slice(0, 8)}...</span>
                                        <button type="button" onClick={() => { updateCert(idx, 'file_path', ''); updateCert(idx, 'file_name', ''); }} className="text-red-400 shrink-0"><X className="h-3 w-3" /></button>
                                      </div>
                                    ) : certFiles[idx] ? (
                                      <div className="flex items-center gap-1 text-xs text-green-600">
                                        <span className="truncate">{certFiles[idx].name.slice(0, 8)}...</span>
                                        <button type="button" onClick={() => setCertFiles(prev => { const n = { ...prev }; delete n[idx]; return n; })} className="text-red-400 shrink-0"><X className="h-3 w-3" /></button>
                                      </div>
                                    ) : (
                                      <label className="flex items-center gap-1 text-xs text-gray-400 cursor-pointer hover:text-gray-600">
                                        <Upload className="h-3 w-3 shrink-0" /><span>{t('파일')}</span>
                                        <input type="file" accept=".pdf,.jpg,.jpeg,.png" className="hidden" onChange={e => { const file = e.target.files?.[0]; if (file) { if (file.size > 10 * 1024 * 1024) { alert(t('10MB 초과')); return; } setCertFiles(prev => ({ ...prev, [idx]: file })); } }} />
                                      </label>
                                    )}
                                  </td>
                                  <td className="p-1 text-center">
                                    <Button type="button" variant="ghost" size="sm" onClick={() => removeCert(idx)} className="h-6 w-6 p-0 text-red-400 hover:text-red-600"><Trash2 className="h-3 w-3" /></Button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ));
                })()}
              </>
            )}
          </div>
          {isNew && <TabNotesList items={notesForCategory(aiReviewNotes, 'certificates')} />}
        </TabsContent>
        {/* 승선경력 */}
        {!isNew && (
          <TabsContent value="sea_service" className="mt-3 data-[state=inactive]:hidden">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">{t('승선 경력 ({{count}}건)', { count: seaServiceRecords.length })}</span>
                {seaServiceBulkEditMode ? (
                  <div className="flex gap-1.5">
                    <Button type="button" variant="outline" size="sm" onClick={cancelSeaServiceBulkEdit} disabled={seaServiceBulkSaving} className="h-7 text-xs">{t('수정 취소')}</Button>
                    <Button type="button" size="sm" onClick={saveSeaServiceBulkEdit} disabled={seaServiceBulkSaving} className="h-7 text-xs gap-1">
                      {seaServiceBulkSaving ? <Loader2 className="h-3 w-3 animate-spin" /> : null}{t('일괄 저장')}
                    </Button>
                  </div>
                ) : (
                  <div className="flex gap-1.5">
                    {seaServiceRecords.some(r => r.record_type === 'pre_company') && (
                      <Button type="button" variant="outline" size="sm" onClick={startSeaServiceBulkEdit} className="h-7 text-xs gap-1"><Edit2 className="h-3 w-3" />{t('승선경력 일괄 수정')}</Button>
                    )}
                    <Button type="button" variant="outline" size="sm" onClick={() => { setEditingSeaService(undefined); setSeaServiceDialogOpen(true); }} className="h-7 text-xs gap-1"><Plus className="h-3 w-3" />{t('추가')}</Button>
                  </div>
                )}
              </div>
              {seaServiceBulkEditMode && (
                <p className="text-xs text-amber-600 -mt-1">{t('입사 전(외부) 경력만 일괄 수정할 수 있습니다. 당사 배치 기록은 계약/발령에 연동되어 있어 제외됩니다.')}</p>
              )}
              {seaServiceRecords.length === 0 ? (
                <div className="text-center py-6 text-sm text-gray-400 border-2 border-dashed rounded-md">{t('승선 경력을 추가하세요.')}</div>
              ) : (
                <div className="overflow-x-auto no-scrollbar">
                  <table className="w-full text-xs">
                    <thead><tr className="border-b bg-gray-50">
                      <th className="text-left p-2">{t('선주사')}</th><th className="text-left p-2">{t('선박관리사')}</th><th className="text-left p-2">{t('매닝사')}</th><th className="text-left p-2">{t('선박명')}</th><th className="text-left p-2">{t('직급')}</th><th className="text-left p-2">{t('승선일')}</th><th className="text-left p-2">{t('하선일')}</th><th className="text-left p-2">{t('하선사유')}</th><th className="text-left p-2">{t('유형')}</th><th className="text-center p-2">{t('고과')}</th><th className="text-center p-2">{t('상병기록')}</th><th className="text-center p-2">{t('작업')}</th>
                    </tr></thead>
                    <tbody>
                      {seaServiceRecords.map(r => {
                        const editable = seaServiceBulkEditMode && r.record_type === 'pre_company';
                        const edits = seaServiceBulkEdits[r.id];
                        if (editable && edits) {
                          return (
                            <tr key={r.id} className="border-b bg-emerald-50/30">
                              <td className="p-1"><Input value={edits.owner_company_name || ''} onChange={e => updateSeaServiceBulkEditField(r.id, 'owner_company_name', e.target.value)} className="h-7 text-xs" /></td>
                              <td className="p-1"><Input value={edits.ship_manager_name || ''} onChange={e => updateSeaServiceBulkEditField(r.id, 'ship_manager_name', e.target.value)} className="h-7 text-xs" /></td>
                              <td className="p-1"><Input value={edits.manning_agency_name || ''} onChange={e => updateSeaServiceBulkEditField(r.id, 'manning_agency_name', e.target.value)} className="h-7 text-xs" /></td>
                              <td className="p-1"><Input value={edits.ship_name || ''} onChange={e => updateSeaServiceBulkEditField(r.id, 'ship_name', e.target.value)} className="h-7 text-xs" /></td>
                              <td className="p-1 flex gap-1">
                                <Input value={edits.rank || ''} onChange={e => updateSeaServiceBulkEditField(r.id, 'rank', e.target.value)} className="h-7 text-xs w-20" />
                                <Input value={edits.rank_grade || ''} onChange={e => updateSeaServiceBulkEditField(r.id, 'rank_grade', e.target.value)} placeholder={t('등급')} className="h-7 text-xs w-14" />
                              </td>
                              <td className="p-1"><Input type="date" value={edits.sign_on_date || ''} onChange={e => updateSeaServiceBulkEditField(r.id, 'sign_on_date', e.target.value)} className="h-7 text-xs" /></td>
                              <td className="p-1"><Input type="date" value={edits.sign_off_date || ''} onChange={e => updateSeaServiceBulkEditField(r.id, 'sign_off_date', e.target.value)} className="h-7 text-xs" /></td>
                              <td className="p-1">
                                <Select value={edits.sign_off_reason_id || '_none'} onValueChange={v => updateSeaServiceBulkEditField(r.id, 'sign_off_reason_id', v === '_none' ? '' : v)}>
                                  <SelectTrigger className="h-7 text-xs"><SelectValue placeholder={t('하선 사유 선택')} /></SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="_none" className="text-xs">{t('선택 안함')}</SelectItem>
                                    {signOffReasons.map(sr => <SelectItem key={sr.id} value={sr.id} className="text-xs">{sr.name}</SelectItem>)}
                                  </SelectContent>
                                </Select>
                              </td>
                              <td className="p-2"><Badge variant="outline" className="text-xs">{t('입사 전')}</Badge></td>
                              <td className="p-2 text-center text-gray-300">-</td>
                              <td className="p-2 text-center text-gray-300">-</td>
                              <td className="p-2 text-center">
                                <Button type="button" variant="ghost" size="sm" className="h-6 w-6 p-0 text-red-500" onClick={() => handleDeleteSeaService(r.id)}><Trash2 className="h-3 w-3" /></Button>
                              </td>
                            </tr>
                          );
                        }
                        return (
                        <tr
                          key={r.id}
                          className={`border-b ${seaServiceBulkEditMode ? 'opacity-50' : 'hover:bg-gray-50 cursor-pointer'}`}
                          onClick={seaServiceBulkEditMode ? undefined : () => { setEditingSeaService(r); setSeaServiceDialogOpen(true); }}
                        >
                          <td className="p-2 text-gray-600">{r.owner_company_name || '-'}</td>
                          <td className="p-2 text-gray-600">{r.ship_manager_name || '-'}</td>
                          <td className="p-2 text-gray-600">{r.manning_agency_name || '-'}</td>
                          <td className="p-2 font-medium">{r.ship_name}</td>
                          <td className="p-2">{r.rank}{r.rank_grade ? `(${r.rank_grade})` : ''}</td>
                          <td className="p-2">{r.sign_on_date}</td>
                          <td className="p-2">{r.sign_off_date || '-'}</td>
                          <td className="p-2">{r.sign_off_reason_name || r.sign_off_reason || '-'}</td>
                          <td className="p-2"><Badge variant="outline" className="text-xs">{r.record_type === 'pre_company' ? t('입사 전') : t('회사 배치')}</Badge></td>
                          <td className="p-2 text-center" onClick={e => e.stopPropagation()}>
                            {evaluationCounts[r.id] ? (
                              <Button variant="ghost" size="sm" className="h-6 px-2 text-xs gap-1 text-yellow-700 bg-yellow-50 hover:bg-yellow-100" onClick={() => { setEvaluationDialogRecord(r); setEvaluationDialogOpen(true); }} disabled={seaServiceBulkEditMode}>
                                <Star className="h-3 w-3 fill-yellow-500 text-yellow-500" />{t('고과 {{count}}건', { count: evaluationCounts[r.id] })}
                              </Button>
                            ) : (
                              <Button variant="ghost" size="sm" className="h-6 px-2 text-xs gap-1 text-gray-400" onClick={() => { setEvaluationDialogRecord(r); setEvaluationDialogOpen(true); }} disabled={seaServiceBulkEditMode}>
                                <Star className="h-3 w-3" />{t('고과')}
                              </Button>
                            )}
                          </td>
                          <td className="p-2 text-center" onClick={e => e.stopPropagation()}>
                            {medicalCounts[r.id] ? (
                              <Button variant="ghost" size="sm" className="h-6 px-2 text-xs gap-1 text-orange-700 bg-orange-50 hover:bg-orange-100" onClick={() => { setSeaServiceMedicalDialogRecord(r); setSeaServiceMedicalDialogOpen(true); }} disabled={seaServiceBulkEditMode}>
                                <Stethoscope className="h-3 w-3" />{t('상병기록 {{count}}건', { count: medicalCounts[r.id] })}
                              </Button>
                            ) : (
                              <Button variant="ghost" size="sm" className="h-6 px-2 text-xs gap-1 text-gray-400" onClick={() => { setSeaServiceMedicalDialogRecord(r); setSeaServiceMedicalDialogOpen(true); }} disabled={seaServiceBulkEditMode}>
                                <Stethoscope className="h-3 w-3" />{t('상병기록')}
                              </Button>
                            )}
                          </td>
                          <td className="p-2 text-center" onClick={e => e.stopPropagation()}>
                            <Button variant="ghost" size="sm" className="h-6 w-6 p-0 text-red-500" onClick={() => handleDeleteSeaService(r.id)} disabled={seaServiceBulkEditMode}><Trash2 className="h-3 w-3" /></Button>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <SeaServiceDialog open={seaServiceDialogOpen} onOpenChange={setSeaServiceDialogOpen} crewId={id!} record={editingSeaService} onSuccess={() => loadExtendedRecords(id!)} />
            <SeaServiceEvaluationDialog open={evaluationDialogOpen} onOpenChange={setEvaluationDialogOpen} crewId={id!} record={evaluationDialogRecord} onChanged={() => loadExtendedRecords(id!)} />
            <SeaServiceMedicalDialog open={seaServiceMedicalDialogOpen} onOpenChange={setSeaServiceMedicalDialogOpen} crewId={id!} record={seaServiceMedicalDialogRecord} onChanged={() => loadExtendedRecords(id!)} />
          </TabsContent>
        )}

        {/* 계약 — 전체 계약관리 화면(결재선/수당편집기/갱신 체인까지 있는 복잡한 화면)을 선원
            카드 안에 다시 만들지 않고, ?crew=<id>로 딥링크해서 그 화면을 그 선원이 이미 선택된
            채로 연다(사용자 요청 2026-12-04 — "전체 선원에서 다시 찾는 이상한 상황" 방지). */}
        {!isNew && (
          <TabsContent value="contracts" className="mt-3 data-[state=inactive]:hidden">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs text-gray-500">
                  {shipContext?.shipName
                    ? t('현재 승선 선박: {{ship}}', { ship: [shipContext.shipName, shipContext.ownerName, shipContext.fleetName].filter(Boolean).join(' / ') })
                    : t('현재 승선 중인 선박 없음')}
                </div>
                <Button
                  type="button" size="sm" variant="outline" className="h-7 text-xs gap-1.5"
                  disabled={crewStatus !== 'onboard'}
                  title={crewStatus !== 'onboard' ? t('계약은 승선 중인 선원의 급여 지급을 전제로 하므로, 승선 중이 아니면 새 계약을 작성할 수 없습니다.') : undefined}
                  onClick={() => openNewTab(`/contract-management?crew=${id}`, t('계약관리'))}
                >
                  <Plus className="h-3 w-3" />{t('새 계약 작성')}
                </Button>
              </div>

              {contracts.length === 0 ? (
                <div className="text-center py-10 text-sm text-gray-400 border-2 border-dashed rounded-md">{t('등록된 계약이 없습니다.')}</div>
              ) : (
                <div className="space-y-2">
                  {contracts.map(c => (
                    <Card key={c.id}>
                      <CardContent className="p-3 flex items-center justify-between gap-3">
                        <div className="text-sm space-y-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-gray-800">{t(CONTRACT_TYPE_LABELS[c.contract_type] || c.contract_type)}</span>
                            <Badge className={`text-[11px] font-normal ${CONTRACT_STATUS_LABELS[c.status]?.color || 'bg-gray-100 text-gray-600'}`}>
                              {t(CONTRACT_STATUS_LABELS[c.status]?.label || c.status)}
                            </Badge>
                            {c.payroll_basis === 'contract_start_date' && (
                              <Badge className="text-[11px] font-normal bg-amber-100 text-amber-700">{t('급여: 계약시작일 기준')}</Badge>
                            )}
                          </div>
                          <div className="text-xs text-gray-500">
                            {c.start_date} ~ {c.end_date} · {c.rank}
                            {c.salary_amount != null && ` · ${c.salary_amount.toLocaleString()} ${c.salary_currency || 'USD'}`}
                          </div>
                        </div>
                        <Button type="button" size="sm" variant="outline" className="h-7 text-xs shrink-0" onClick={() => openNewTab(`/contract-management?crew=${id}&contractId=${c.id}`, t('계약관리'))}>
                          {t('자세히/수정')}
                        </Button>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </div>
          </TabsContent>
        )}

        {/* 교육이력 */}
        {!isNew && (
          <TabsContent value="training" className="mt-3 data-[state=inactive]:hidden">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">{t('교육 이력 ({{count}}건)', { count: trainingRecords.length })}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => { setEditingTraining(undefined); setTrainingDialogOpen(true); }} className="h-7 text-xs gap-1"><Plus className="h-3 w-3" />{t('추가')}</Button>
              </div>
              {trainingRecords.length === 0 ? (
                <div className="text-center py-6 text-sm text-gray-400 border-2 border-dashed rounded-md">{t('교육 이력을 추가하세요.')}</div>
              ) : (
                <div className="overflow-x-auto no-scrollbar">
                  <table className="w-full text-xs">
                    <thead><tr className="border-b bg-gray-50">
                      <th className="text-left p-2">{t('교육명')}</th><th className="text-left p-2">{t('유형')}</th><th className="text-left p-2">{t('시작일')}</th><th className="text-left p-2">{t('종료일')}</th><th className="text-left p-2">{t('결과')}</th><th className="text-center p-2">{t('작업')}</th>
                    </tr></thead>
                    <tbody>
                      {trainingRecords.map(r => (
                        <tr key={r.id} className="border-b hover:bg-gray-50">
                          <td className="p-2 font-medium">{r.training_name}</td>
                          <td className="p-2">{r.training_type === 'safety' ? t('안전') : r.training_type === 'technical' ? t('기술') : r.training_type === 'management' ? t('관리') : r.training_type === 'certification' ? t('자격증') : r.training_type || '-'}</td>
                          <td className="p-2">{r.start_date}</td>
                          <td className="p-2">{r.end_date || '-'}</td>
                          <td className="p-2">
                            {r.result === 'passed' ? <Badge className="bg-green-100 text-green-700 text-xs">{t('합격')}</Badge>
                              : r.result === 'failed' ? <Badge className="bg-red-100 text-red-700 text-xs">{t('불합격')}</Badge>
                              : r.result === 'in_progress' ? <Badge className="bg-blue-100 text-blue-700 text-xs">{t('진행 중')}</Badge>
                              : '-'}
                          </td>
                          <td className="p-2 text-center">
                            <div className="flex justify-center gap-1">
                              <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => { setEditingTraining(r); setTrainingDialogOpen(true); }}><Edit2 className="h-3 w-3" /></Button>
                              <Button variant="ghost" size="sm" className="h-6 w-6 p-0 text-red-500" onClick={() => handleDeleteTraining(r.id)}><Trash2 className="h-3 w-3" /></Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <TrainingRecordDialog open={trainingDialogOpen} onOpenChange={setTrainingDialogOpen} crewId={id!} record={editingTraining} onSuccess={() => loadExtendedRecords(id!)} />
          </TabsContent>
        )}

        {/* 고과 — 승선경력 탭에서 승선 건별로 작성한 것 포함, 이 선원의 모든 고과를 모아 보여준다 */}
        {!isNew && (
          <TabsContent value="evaluations" className="mt-3 data-[state=inactive]:hidden">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">{t('고과 ({{count}}건)', { count: evaluations.length })}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => { setEditingCrewEvaluation(undefined); setCrewEvaluationDialogOpen(true); }} className="h-7 text-xs gap-1"><Plus className="h-3 w-3" />{t('추가')}</Button>
              </div>
              {evaluations.length === 0 ? (
                <div className="text-center py-6 text-sm text-gray-400 border-2 border-dashed rounded-md">{t('등록된 고과가 없습니다.')}</div>
              ) : (
                <div className="overflow-x-auto no-scrollbar">
                  <table className="w-full text-xs">
                    <thead><tr className="border-b bg-gray-50">
                      <th className="text-left p-2">{t('평가 기간')}</th><th className="text-left p-2">{t('선박')}</th><th className="text-center p-2">{t('평균점수')}</th><th className="text-center p-2">{t('추천')}</th><th className="text-left p-2">{t('평가자')}</th><th className="text-center p-2">{t('작업')}</th>
                    </tr></thead>
                    <tbody>
                      {evaluations.map(e => (
                        <tr key={e.id} className="border-b hover:bg-gray-50 cursor-pointer" onClick={() => { setEditingCrewEvaluation(e); setCrewEvaluationDialogOpen(true); }}>
                          <td className="p-2">{e.evaluation_period_start} ~ {e.evaluation_period_end}</td>
                          <td className="p-2">{e.ship_name || '-'}</td>
                          <td className="p-2 text-center">{e.overall_rating ? <span className="inline-flex items-center gap-0.5 font-semibold"><Star className="w-3 h-3 text-yellow-500 fill-yellow-500" />{e.overall_rating}</span> : '-'}</td>
                          <td className="p-2 text-center">{e.recommendation ? <Badge className="text-xs">{t(REC_LABELS[e.recommendation] || e.recommendation)}</Badge> : '-'}</td>
                          <td className="p-2 text-gray-500">{e.evaluator_rank ? `${e.evaluator_rank} ` : ''}{e.evaluator_name || '-'}</td>
                          <td className="p-2 text-center" onClick={ev => ev.stopPropagation()}>
                            <div className="flex justify-center gap-1">
                              <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => { setEditingCrewEvaluation(e); setCrewEvaluationDialogOpen(true); }}><Edit2 className="h-3 w-3" /></Button>
                              <Button variant="ghost" size="sm" className="h-6 w-6 p-0 text-red-500" onClick={() => handleDeleteEvaluation(e.id)}><Trash2 className="h-3 w-3" /></Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <EvaluationDialog
              open={crewEvaluationDialogOpen} onOpenChange={setCrewEvaluationDialogOpen} record={editingCrewEvaluation}
              lockedCrewId={id} lockedCrewName={crewDisplayName(formData)}
              onSuccess={() => loadExtendedRecords(id!)}
            />
          </TabsContent>
        )}

        {/* 상병(부상/질병) — 승선경력 탭에서 승선 건별로 등록한 것 포함, 이 선원의 모든 상병 기록을 모아 보여준다 */}
        {!isNew && (
          <TabsContent value="medical" className="mt-3 data-[state=inactive]:hidden">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">{t('상병 기록 ({{count}}건)', { count: medicalRecords.length })}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => { setEditingMedical(undefined); setMedicalDialogOpen(true); }} className="h-7 text-xs gap-1"><Plus className="h-3 w-3" />{t('추가')}</Button>
              </div>
              {medicalRecords.length === 0 ? (
                <div className="text-center py-6 text-sm text-gray-400 border-2 border-dashed rounded-md">{t('등록된 상병 기록이 없습니다.')}</div>
              ) : (
                <div className="overflow-x-auto no-scrollbar">
                  <table className="w-full text-xs">
                    <thead><tr className="border-b bg-gray-50">
                      <th className="text-left p-2">{t('일자')}</th><th className="text-left p-2">{t('유형')}</th><th className="text-left p-2">{t('선박')}</th><th className="text-left p-2">{t('진단')}</th><th className="text-left p-2">{t('적합성')}</th><th className="text-left p-2">{t('추적')}</th><th className="text-center p-2">{t('작업')}</th>
                    </tr></thead>
                    <tbody>
                      {medicalRecords.map(r => (
                        <tr key={r.id} className="border-b hover:bg-gray-50 cursor-pointer" onClick={() => { setEditingMedical(r); setMedicalDialogOpen(true); }}>
                          <td className="p-2">{r.record_date}</td>
                          <td className="p-2">{r.record_type === 'illness' ? t('질병') : t('부상')}</td>
                          <td className="p-2">{r.ship_name || '-'}</td>
                          <td className="p-2 font-medium max-w-[200px] truncate">{r.diagnosis}</td>
                          <td className="p-2">
                            {r.fitness_status === 'fit' ? <Badge className="bg-green-100 text-green-700 text-xs">{t('적합')}</Badge>
                              : r.fitness_status === 'fit_with_restrictions' ? <Badge className="bg-yellow-100 text-yellow-700 text-xs">{t('조건부')}</Badge>
                              : r.fitness_status === 'unfit' ? <Badge className="bg-red-100 text-red-700 text-xs">{t('부적합')}</Badge>
                              : r.fitness_status === 'pending' ? <Badge className="bg-gray-100 text-gray-700 text-xs">{t('대기')}</Badge>
                              : '-'}
                          </td>
                          <td className="p-2">{r.follow_up_required ? <Badge className="bg-orange-100 text-orange-700 text-xs">{t('필요')}</Badge> : '-'}</td>
                          <td className="p-2 text-center" onClick={ev => ev.stopPropagation()}>
                            <div className="flex justify-center gap-1">
                              <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => { setEditingMedical(r); setMedicalDialogOpen(true); }}><Edit2 className="h-3 w-3" /></Button>
                              <Button variant="ghost" size="sm" className="h-6 w-6 p-0 text-red-500" onClick={() => handleDeleteMedical(r.id)}><Trash2 className="h-3 w-3" /></Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <MedicalRecordDialog open={medicalDialogOpen} onOpenChange={setMedicalDialogOpen} crewId={id!} record={editingMedical} onSuccess={() => loadExtendedRecords(id!)} seaServiceRecords={seaServiceRecords} />
          </TabsContent>
        )}

        {/* 급여이력 */}
        {!isNew && (
          <TabsContent value="salary_records" className="mt-3 data-[state=inactive]:hidden">
            <Tabs value={payrollSubTab} onValueChange={v => setPayrollSubTab(v as 'onboard' | 'sick')}>
              <TabsList className="h-8">
                <TabsTrigger value="onboard" className="text-xs">
                  {t('승선중 급여')}{(payrollHistory.length + salaryRecords.length) > 0 && <span className="ml-1 bg-yellow-100 text-yellow-700 rounded-full px-1.5">{payrollHistory.length + salaryRecords.length}</span>}
                </TabsTrigger>
                <TabsTrigger value="sick" className="text-xs">
                  {t('상병 급여')}{sickPayHistory.length > 0 && <span className="ml-1 bg-orange-100 text-orange-700 rounded-full px-1.5">{sickPayHistory.length}</span>}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="onboard" className="mt-3 data-[state=inactive]:hidden">
                <div className="space-y-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="text-sm font-semibold">{t('지급된 급여명세 ({{count}}건)', { count: payrollHistory.length })} <span className="text-xs text-gray-400 font-normal">— {t('선원 급여명세 메뉴에서 생성된 실제 급여명세, 행을 클릭하면 명세서를 볼 수 있습니다')}</span></span>
                      {payrollHistory.length > 0 && (
                        <div className="flex items-center gap-1.5">
                          <Select value={payrollYearFilter} onValueChange={setPayrollYearFilter}>
                            <SelectTrigger className="h-7 text-xs w-24"><SelectValue placeholder={t('연도')} /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="all" className="text-xs">{t('전체 연도')}</SelectItem>
                              {payrollYearOptions.map(y => <SelectItem key={y} value={y} className="text-xs">{y}</SelectItem>)}
                            </SelectContent>
                          </Select>
                          <Select value={payrollShipFilter} onValueChange={setPayrollShipFilter}>
                            <SelectTrigger className="h-7 text-xs w-32"><SelectValue placeholder={t('선박')} /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="all" className="text-xs">{t('전체 선박')}</SelectItem>
                              {payrollShipOptions.map(s => <SelectItem key={s} value={s} className="text-xs">{s}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                      )}
                    </div>
                    {payrollHistory.length === 0 ? (
                      <div className="text-center py-6 text-sm text-gray-400 border-2 border-dashed rounded-md">{t('생성된 급여명세가 없습니다.')}</div>
                    ) : filteredPayrollHistory.length === 0 ? (
                      <div className="text-center py-6 text-sm text-gray-400 border-2 border-dashed rounded-md">{t('조건에 맞는 급여명세가 없습니다.')}</div>
                    ) : (
                      <>
                        <div className="overflow-x-auto no-scrollbar">
                          <table className="w-full text-xs">
                            <thead><tr className="border-b bg-gray-50">
                              <th className="text-left p-2">{t('회차')}</th><th className="text-left p-2">{t('선박')}</th><th className="text-left p-2">{t('기간')}</th><th className="text-right p-2">{t('근무일수')}</th><th className="text-right p-2">{t('실지급액')}</th><th className="text-left p-2">{t('상태')}</th>
                            </tr></thead>
                            <tbody>
                              {pagedPayrollHistory.map(r => (
                                <tr key={r.payslip_id} className="border-b hover:bg-gray-50 cursor-pointer" onClick={() => openPayslipModal(r.payslip_id)}>
                                  <td className="p-2">{r.year_month}</td>
                                  <td className="p-2">{r.ship_name}</td>
                                  <td className="p-2">{r.period_start_date} ~ {r.period_end_date}</td>
                                  <td className="p-2 text-right">{t('{{a}}/{{b}}일', { a: r.days_served, b: r.days_in_month })}</td>
                                  <td className="p-2 text-right font-mono font-semibold">{r.net_amount.toLocaleString()}</td>
                                  <td className="p-2">
                                    {r.status === 'confirmed' ? <Badge className="bg-green-100 text-green-700 text-xs">{t('확정')}</Badge>
                                      : r.status === 'pending_approval' ? <Badge className="bg-yellow-100 text-yellow-700 text-xs">{t('상신중')}</Badge>
                                      : <Badge className="bg-gray-100 text-gray-600 text-xs">{t('작성중')}</Badge>}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {payrollTotalPages > 1 && (
                          <div className="flex items-center justify-between">
                            <p className="text-xs text-gray-400">
                              {t('총 {{total}}건 중 {{start}}-{{end}}건 표시', { total: filteredPayrollHistory.length, start: (payrollPage - 1) * PAYROLL_PAGE_SIZE + 1, end: Math.min(payrollPage * PAYROLL_PAGE_SIZE, filteredPayrollHistory.length) })}
                            </p>
                            <Pagination className="mx-0 w-auto">
                              <PaginationContent>
                                <PaginationItem><PaginationPrevious onClick={() => payrollPage > 1 && setPayrollPage(payrollPage - 1)} className={payrollPage === 1 ? 'pointer-events-none opacity-50' : 'cursor-pointer'} /></PaginationItem>
                                {Array.from({ length: payrollTotalPages }, (_, i) => i + 1).map(p => {
                                  if (p === 1 || p === payrollTotalPages || (p >= payrollPage - 1 && p <= payrollPage + 1)) {
                                    return <PaginationItem key={p}><PaginationLink onClick={() => setPayrollPage(p)} isActive={payrollPage === p} className="cursor-pointer">{p}</PaginationLink></PaginationItem>;
                                  } else if (p === payrollPage - 2 || p === payrollPage + 2) {
                                    return <PaginationItem key={p}><span className="px-4">...</span></PaginationItem>;
                                  }
                                  return null;
                                })}
                                <PaginationItem><PaginationNext onClick={() => payrollPage < payrollTotalPages && setPayrollPage(payrollPage + 1)} className={payrollPage === payrollTotalPages ? 'pointer-events-none opacity-50' : 'cursor-pointer'} /></PaginationItem>
                              </PaginationContent>
                            </Pagination>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                  <div className="flex items-center justify-between border-t pt-3">
                    <span className="text-sm font-semibold">{t('수동 등록 급여 이력 ({{count}}건)', { count: salaryRecords.length })} <span className="text-xs text-gray-400 font-normal">— {t('직접 입력한 기록')}</span></span>
                    <Button type="button" variant="outline" size="sm" onClick={() => { setEditingSalary(undefined); setSalaryDialogOpen(true); }} className="h-7 text-xs gap-1"><Plus className="h-3 w-3" />{t('추가')}</Button>
                  </div>
                  {salaryRecords.length === 0 ? (
                    <div className="text-center py-6 text-sm text-gray-400 border-2 border-dashed rounded-md">{t('급여 이력을 추가하세요.')}</div>
                  ) : (
                    <div className="overflow-x-auto no-scrollbar">
                      <table className="w-full text-xs">
                        <thead><tr className="border-b bg-gray-50">
                          <th className="text-left p-2">{t('기간')}</th><th className="text-right p-2">{t('기본급')}</th><th className="text-right p-2">{t('순수령')}</th><th className="text-left p-2">{t('통화')}</th><th className="text-left p-2">{t('상태')}</th><th className="text-center p-2">{t('작업')}</th>
                        </tr></thead>
                        <tbody>
                          {salaryRecords.map(r => (
                            <tr key={r.id} className="border-b hover:bg-gray-50">
                              <td className="p-2">{r.payment_period_start} ~ {r.payment_period_end}</td>
                              <td className="p-2 text-right font-mono">{r.basic_salary.toLocaleString()}</td>
                              <td className="p-2 text-right font-mono font-semibold">{r.net_salary.toLocaleString()}</td>
                              <td className="p-2">{r.currency}</td>
                              <td className="p-2">
                                {r.payment_status === 'paid' ? <Badge className="bg-green-100 text-green-700 text-xs">{t('지급완료')}</Badge>
                                  : r.payment_status === 'pending' ? <Badge className="bg-yellow-100 text-yellow-700 text-xs">{t('대기')}</Badge>
                                  : <Badge className="bg-red-100 text-red-700 text-xs">{t('취소')}</Badge>}
                              </td>
                              <td className="p-2 text-center">
                                <div className="flex justify-center gap-1">
                                  <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => { setEditingSalary(r); setSalaryDialogOpen(true); }}><Edit2 className="h-3 w-3" /></Button>
                                  <Button variant="ghost" size="sm" className="h-6 w-6 p-0 text-red-500" onClick={() => handleDeleteSalary(r.id)}><Trash2 className="h-3 w-3" /></Button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
                <SalaryRecordDialog open={salaryDialogOpen} onOpenChange={setSalaryDialogOpen} crewId={id!} record={editingSalary} onSuccess={() => loadExtendedRecords(id!)} />
              </TabsContent>

              <TabsContent value="sick" className="mt-3 data-[state=inactive]:hidden">
                <div className="space-y-2">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="text-sm font-semibold">{t('상병급여 이력 ({{count}}건)', { count: sickPayHistory.length })} <span className="text-xs text-gray-400 font-normal">— {t('지급된 급여명세와 동일한 방식, 행을 클릭하면 월별 내역을 볼 수 있습니다')}</span></span>
                    {sickPayHistory.length > 0 && (
                      <div className="flex items-center gap-1.5">
                        <Select value={sickPayHistoryYearFilter} onValueChange={setSickPayHistoryYearFilter}>
                          <SelectTrigger className="h-7 text-xs w-24"><SelectValue placeholder={t('연도')} /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all" className="text-xs">{t('전체 연도')}</SelectItem>
                            {sickPayHistoryYearOptions.map(y => <SelectItem key={y} value={y} className="text-xs">{y}</SelectItem>)}
                          </SelectContent>
                        </Select>
                        <Select value={sickPayHistoryShipFilter} onValueChange={setSickPayHistoryShipFilter}>
                          <SelectTrigger className="h-7 text-xs w-32"><SelectValue placeholder={t('선박')} /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all" className="text-xs">{t('전체 선박')}</SelectItem>
                            {sickPayHistoryShipOptions.map(s => <SelectItem key={s} value={s} className="text-xs">{s}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>
                  {sickPayHistory.length === 0 ? (
                    <div className="text-center py-6 text-sm text-gray-400 border-2 border-dashed rounded-md">{t('상병급여 이력이 없습니다.')}</div>
                  ) : filteredSickPayHistory.length === 0 ? (
                    <div className="text-center py-6 text-sm text-gray-400 border-2 border-dashed rounded-md">{t('조건에 맞는 상병급여 이력이 없습니다.')}</div>
                  ) : (
                    <>
                      <div className="overflow-x-auto no-scrollbar">
                        <table className="w-full text-xs">
                          <thead><tr className="border-b bg-gray-50">
                            <th className="text-left p-2">{t('회차')}</th><th className="text-left p-2">{t('선박')}</th><th className="text-left p-2">{t('직급')}</th><th className="text-right p-2">{t('금액')}</th><th className="text-left p-2">{t('상태')}</th>
                          </tr></thead>
                          <tbody>
                            {pagedSickPayHistory.map(r => (
                              <tr key={`${r.record_id}:${r.year_month}`} className="border-b hover:bg-gray-50 cursor-pointer" onClick={() => setViewingSickPayRecordId(r.record_id)}>
                                <td className="p-2">{r.year_month}</td>
                                <td className="p-2">{r.ship_name}</td>
                                <td className="p-2">{r.rank_code}</td>
                                <td className="p-2 text-right font-mono font-semibold">{r.amount.toLocaleString()} {r.currency}</td>
                                <td className="p-2">
                                  {r.status === 'closed'
                                    ? <Badge className="bg-green-100 text-green-700 text-xs">{t('종결')}</Badge>
                                    : <Badge className="bg-blue-100 text-blue-700 text-xs">{t('진행중')}</Badge>}
                                  {!r.confirmed && <Badge variant="outline" className="text-[10px] ml-1 text-gray-400 border-gray-300">{t('미확정')}</Badge>}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {sickPayHistoryTotalPages > 1 && (
                        <div className="flex items-center justify-between">
                          <p className="text-xs text-gray-400">
                            {t('총 {{total}}건 중 {{start}}-{{end}}건 표시', { total: filteredSickPayHistory.length, start: (sickPayHistoryPage - 1) * SICK_PAY_PAGE_SIZE + 1, end: Math.min(sickPayHistoryPage * SICK_PAY_PAGE_SIZE, filteredSickPayHistory.length) })}
                          </p>
                          <Pagination className="mx-0 w-auto">
                            <PaginationContent>
                              <PaginationItem><PaginationPrevious onClick={() => sickPayHistoryPage > 1 && setSickPayHistoryPage(sickPayHistoryPage - 1)} className={sickPayHistoryPage === 1 ? 'pointer-events-none opacity-50' : 'cursor-pointer'} /></PaginationItem>
                              {Array.from({ length: sickPayHistoryTotalPages }, (_, i) => i + 1).map(p => {
                                if (p === 1 || p === sickPayHistoryTotalPages || (p >= sickPayHistoryPage - 1 && p <= sickPayHistoryPage + 1)) {
                                  return <PaginationItem key={p}><PaginationLink onClick={() => setSickPayHistoryPage(p)} isActive={sickPayHistoryPage === p} className="cursor-pointer">{p}</PaginationLink></PaginationItem>;
                                } else if (p === sickPayHistoryPage - 2 || p === sickPayHistoryPage + 2) {
                                  return <PaginationItem key={p}><span className="px-4">...</span></PaginationItem>;
                                }
                                return null;
                              })}
                              <PaginationItem><PaginationNext onClick={() => sickPayHistoryPage < sickPayHistoryTotalPages && setSickPayHistoryPage(sickPayHistoryPage + 1)} className={sickPayHistoryPage === sickPayHistoryTotalPages ? 'pointer-events-none opacity-50' : 'cursor-pointer'} /></PaginationItem>
                            </PaginationContent>
                          </Pagination>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </TabsContent>
            </Tabs>
          </TabsContent>
        )}

        {!isNew && (
          <>
          <TabsContent value="interviews" className="mt-3 data-[state=inactive]:hidden">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">{t('면담 일지 ({{count}}건)', { count: interviewLogs.length })}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => { setEditingInterview(undefined); setInterviewDialogOpen(true); }} className="h-7 text-xs gap-1"><Plus className="h-3 w-3" />{t('추가')}</Button>
              </div>
              {interviewLogs.length === 0 ? (
                <div className="text-center py-6 text-sm text-gray-400 border-2 border-dashed rounded-md">{t('등록된 면담 일지가 없습니다.')}</div>
              ) : (
                <div className="overflow-x-auto no-scrollbar">
                  <table className="w-full text-xs">
                    <thead><tr className="border-b bg-gray-50">
                      <th className="text-left p-2">{t('면담일')}</th><th className="text-left p-2">{t('면담자')}</th><th className="text-left p-2">{t('승선 희망 선주/플릿/선박')}</th><th className="text-left p-2">{t('승선 희망일')}</th><th className="text-center p-2">{t('작업')}</th>
                    </tr></thead>
                    <tbody>
                      {interviewLogs.map(log => (
                        <tr key={log.id} className="border-b hover:bg-gray-50 cursor-pointer" onClick={() => { setEditingInterview(log); setInterviewDialogOpen(true); }}>
                          <td className="p-2">{log.interview_date}</td>
                          <td className="p-2">{log.interviewer_name}</td>
                          <td className="p-2 text-gray-500">
                            {[log.desired_owner_name, log.desired_fleet_name, log.desired_ship_name].filter(Boolean).join(' > ') || '-'}
                          </td>
                          <td className="p-2">{log.desired_embark_date || '-'}</td>
                          <td className="p-2 text-center" onClick={ev => ev.stopPropagation()}>
                            <div className="flex justify-center gap-1">
                              <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => { setEditingInterview(log); setInterviewDialogOpen(true); }}><Edit2 className="h-3 w-3" /></Button>
                              <Button variant="ghost" size="sm" className="h-6 w-6 p-0 text-red-500" onClick={() => handleDeleteInterview(log.id)}><Trash2 className="h-3 w-3" /></Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <CrewInterviewDialog
              open={interviewDialogOpen} onOpenChange={setInterviewDialogOpen} record={editingInterview}
              crewId={id!}
              onSuccess={() => { loadExtendedRecords(id!); loadCrew(id!); }}
            />
          </TabsContent>

          <TabsContent value="ai_evaluation" className="mt-3 data-[state=inactive]:hidden">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold flex items-center gap-1.5"><Sparkles className="h-4 w-4 text-blue-600" />{t('AI 선원 평가')}</span>
                <Button type="button" size="sm" onClick={handleRunAiEvaluation} disabled={aiEvalLoading} className="h-7 text-xs gap-1.5">
                  {aiEvalLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                  {aiEvalLoading ? t('분석 중... (1~2분 정도 걸릴 수 있습니다)') : aiEvalResult ? t('다시 평가') : t('AI 평가 실행')}
                </Button>
              </div>
              <p className="text-xs text-gray-400">{t('기본정보·증서·승선경력·고과·상병기록을 종합해 선원을 평가하고, 등록된 선박 중 배치하기 적합한 곳을 추천합니다. 실행할 때마다 결과가 아래 기록에 저장됩니다 — 중복 비용을 막으려면 과거 기록을 먼저 확인하세요.')}</p>

              {aiEvalLogs.length > 0 && (
                <Card>
                  <CardHeader className="pb-2"><CardTitle className="text-xs text-gray-600">{t('평가 기록 ({{count}}건)', { count: aiEvalLogs.length })}</CardTitle></CardHeader>
                  <CardContent className="p-0">
                    <div className="overflow-x-auto no-scrollbar">
                      <table className="w-full text-xs">
                        <thead><tr className="border-b bg-gray-50">
                          <th className="text-left p-2">{t('평가일시')}</th><th className="text-left p-2">{t('평가자')}</th>
                        </tr></thead>
                        <tbody>
                          {aiEvalLogs.map(log => (
                            <tr
                              key={log.id}
                              className={`border-b cursor-pointer hover:bg-gray-50 ${viewingAiEvalLogId === log.id ? 'bg-blue-50' : ''}`}
                              onClick={() => handleViewAiEvalLog(log.id)}
                            >
                              <td className="p-2">{new Date(log.created_at).toLocaleString('ko-KR')}</td>
                              <td className="p-2">{log.created_by_name}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>
              )}

              {viewingAiEvalLogId && aiEvalResult && !aiEvalLoading && (() => {
                const log = aiEvalLogs.find(l => l.id === viewingAiEvalLogId);
                return (
                  <div className="flex items-center gap-2 text-xs text-blue-700 bg-blue-50 border border-blue-200 rounded-md p-2.5">
                    <Sparkles className="h-3.5 w-3.5 shrink-0" />
                    <span>{t('{{date}}에 {{name}}님이 실행한 평가 기록입니다.', { date: log ? new Date(log.created_at).toLocaleString('ko-KR') : '', name: log?.created_by_name || '' })}</span>
                  </div>
                );
              })()}

              {aiEvalError && (
                <div className="flex items-start gap-2 text-sm text-red-600 bg-red-50 border border-red-200 rounded-md p-3">
                  <span>{t('평가 실패')}: {aiEvalError}</span>
                </div>
              )}

              {viewingAiEvalLogLoading && (
                <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
              )}

              {!aiEvalResult && !aiEvalLoading && !aiEvalError && !viewingAiEvalLogLoading && (
                <div className="text-center py-10 text-sm text-gray-400 border-2 border-dashed rounded-md">
                  {t(aiEvalLogs.length > 0 ? '위 기록을 클릭해 과거 평가를 보거나, "AI 평가 실행" 버튼을 눌러 새로 분석하세요.' : '"AI 평가 실행" 버튼을 눌러 분석을 시작하세요.')}
                </div>
              )}

              {aiEvalResult && !viewingAiEvalLogLoading && (
                <div className="space-y-3">
                  {/* PDF 출력/Word 다운로드(사용자 요청 2026-12-03) — aiEvalLogId가 없으면(기록
                      저장 실패) 내보낼 대상이 없으므로 버튼을 비활성화한다. */}
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" size="sm" className="h-7 text-xs gap-1.5" disabled={!aiEvalLogId} onClick={handlePrintAiEval}>
                      <Printer className="h-3 w-3" />{t('PDF로 출력')}
                    </Button>
                    <Button type="button" variant="outline" size="sm" className="h-7 text-xs gap-1.5" disabled={!aiEvalLogId || downloadingAiEvalDocx} onClick={handleDownloadAiEvalDocx}>
                      {downloadingAiEvalDocx ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileDown className="h-3 w-3" />}
                      {t('Word로 다운로드')}
                    </Button>
                  </div>
                  {/* 배치 가능 여부(사용자 피드백 2026-12-03) — 이미 승선 중인 선원을 다른 선박에
                      즉시 배치 가능한 것처럼 보이면 안 되므로, 종합평가보다도 눈에 잘 띄게 맨 위에 둔다. */}
                  {aiEvalResult.availability_status === 'onboard' && (
                    <div className="flex items-start gap-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-md p-3">
                      <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-amber-600" />
                      <div>
                        <div className="font-semibold">{t('현재 승선 중 — 즉시 배치 불가')}</div>
                        <div className="text-amber-700 mt-0.5"><Highlighted text={aiEvalResult.availability_note} /></div>
                      </div>
                    </div>
                  )}
                  {/* 1. 신체/건강 조건 — 사용자가 가장 중요하다고 명시한 항목을 맨 먼저 보여준다. */}
                  <Card>
                    <CardHeader className="pb-2">
                      <div className="flex items-center justify-between">
                        <CardTitle className="text-sm">{t('신체/건강 조건')}</CardTitle>
                        {aiEvalResult.health_risk_level && HEALTH_RISK_LABELS[aiEvalResult.health_risk_level] && (
                          <Badge className={`text-xs font-normal ${HEALTH_RISK_LABELS[aiEvalResult.health_risk_level].color}`}>
                            {t('건강 리스크')}: {t(HEALTH_RISK_LABELS[aiEvalResult.health_risk_level].label)}
                          </Badge>
                        )}
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-2.5">
                      <div>
                        <p className="text-xs font-medium text-gray-500 mb-0.5">{t('나이·체형(BMI)')}</p>
                        <p className="text-xs text-gray-700 leading-relaxed"><Highlighted text={aiEvalResult.bmi_assessment} /></p>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-gray-500 mb-0.5">{t('흡연·음주')}</p>
                        <p className="text-xs text-gray-700 leading-relaxed"><Highlighted text={aiEvalResult.smoking_drinking_assessment} /></p>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-gray-500 mb-0.5">{t('상병(부상/질병) 이력')}</p>
                        <p className="text-xs text-gray-700 leading-relaxed"><Highlighted text={aiEvalResult.health_history_assessment} /></p>
                      </div>
                      <div className="pt-2 border-t">
                        <p className="text-xs text-gray-700 leading-relaxed"><Highlighted text={aiEvalResult.physical_fitness_summary} /></p>
                      </div>
                    </CardContent>
                  </Card>

                  {/* 2. 자격증 상태 — 그리드 형식(사용자 요청). */}
                  <Card>
                    <CardHeader className="pb-2"><CardTitle className="text-sm">{t('자격증 상태')}</CardTitle></CardHeader>
                    <CardContent>
                      <p className="text-xs text-gray-600 mb-2"><Highlighted text={aiEvalResult.certificate_overview} /></p>
                      {aiEvalResult.certificate_items.length === 0 ? (
                        <p className="text-xs text-gray-400">{t('없음')}</p>
                      ) : (
                        <div className="overflow-x-auto no-scrollbar">
                          <table className="w-full text-xs">
                            <thead><tr className="border-b bg-gray-50">
                              <th className="text-left p-1.5">{t('증서명')}</th>
                              <th className="text-left p-1.5 w-20">{t('상태')}</th>
                              <th className="text-left p-1.5">{t('비고')}</th>
                            </tr></thead>
                            <tbody>
                              {aiEvalResult.certificate_items.map((item, i) => (
                                <tr key={i} className="border-b">
                                  <td className="p-1.5 font-medium text-gray-800">{item.name}</td>
                                  <td className="p-1.5">
                                    {CERT_STATUS_LABELS[item.status] ? (
                                      <Badge className={`text-[11px] font-normal ${CERT_STATUS_LABELS[item.status].color}`}>{t(CERT_STATUS_LABELS[item.status].label)}</Badge>
                                    ) : item.status}
                                  </td>
                                  <td className="p-1.5 text-gray-500"><Highlighted text={item.note} /></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  {/* 3. 경력 평가 */}
                  <Card>
                    <CardHeader className="pb-2"><CardTitle className="text-sm">{t('승선경력 평가')}</CardTitle></CardHeader>
                    <CardContent>
                      <p className="text-xs text-gray-700 leading-relaxed"><Highlighted text={aiEvalResult.career_assessment} /></p>
                    </CardContent>
                  </Card>

                  {/* 4. 고과 기반 평가 */}
                  <Card>
                    <CardHeader className="pb-2"><CardTitle className="text-sm">{t('고과 기반 평가')}</CardTitle></CardHeader>
                    <CardContent>
                      <p className="text-xs text-gray-700 leading-relaxed"><Highlighted text={aiEvalResult.performance_assessment} /></p>
                    </CardContent>
                  </Card>

                  {/* 5. 강점 / 우려사항 */}
                  <div className="grid grid-cols-2 gap-3">
                    <Card>
                      <CardHeader className="pb-2"><CardTitle className="text-xs text-emerald-700">{t('강점')}</CardTitle></CardHeader>
                      <CardContent>
                        {aiEvalResult.strengths.length === 0 ? (
                          <p className="text-xs text-gray-400">{t('없음')}</p>
                        ) : (
                          <ul className="space-y-1">
                            {aiEvalResult.strengths.map((s, i) => (
                              <li key={i} className="text-xs text-gray-700 flex gap-1.5"><span className="text-emerald-500">•</span><span><Highlighted text={s} /></span></li>
                            ))}
                          </ul>
                        )}
                      </CardContent>
                    </Card>
                    <Card>
                      <CardHeader className="pb-2"><CardTitle className="text-xs text-amber-700">{t('우려 사항')}</CardTitle></CardHeader>
                      <CardContent>
                        {aiEvalResult.concerns.length === 0 ? (
                          <p className="text-xs text-gray-400">{t('없음')}</p>
                        ) : (
                          <ul className="space-y-1">
                            {aiEvalResult.concerns.map((s, i) => (
                              <li key={i} className="text-xs text-gray-700 flex gap-1.5"><span className="text-amber-500">•</span><span><Highlighted text={s} /></span></li>
                            ))}
                          </ul>
                        )}
                      </CardContent>
                    </Card>
                  </div>

                  {/* 6. 종합 평가 — 위 항목들을 다 본 뒤 마지막 결론(사용자 요청). */}
                  <Card className="border-blue-200">
                    <CardHeader className="pb-2 bg-blue-50/60">
                      <div className="flex items-center justify-between">
                        <CardTitle className="text-sm">{t('종합 평가')}</CardTitle>
                        {aiEvalResult.overall_recommendation && AI_REC_LABELS[aiEvalResult.overall_recommendation] && (
                          <Badge className={`text-xs font-normal ${AI_REC_LABELS[aiEvalResult.overall_recommendation].color}`}>
                            {t(AI_REC_LABELS[aiEvalResult.overall_recommendation].label)}
                          </Badge>
                        )}
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-2.5 pt-3">
                      <p className="text-sm text-gray-700 leading-relaxed"><Highlighted text={aiEvalResult.summary} /></p>
                      {aiEvalResult.recommended_rank && (
                        <div className="p-2.5 bg-blue-50 rounded-md border border-blue-100">
                          <p className="text-xs font-medium text-blue-900">{t('추천 직급')}: {aiEvalResult.recommended_rank}</p>
                          {aiEvalResult.recommended_rank_reason && <p className="text-xs text-blue-700 mt-0.5"><Highlighted text={aiEvalResult.recommended_rank_reason} /></p>}
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  {/* 7. 추천 배치 선박 — 종합 판단에 따른 실행 결과이므로 가장 마지막. */}
                  <Card>
                    <CardHeader className="pb-2"><CardTitle className="text-sm">{t('추천 배치 선박')}</CardTitle></CardHeader>
                    <CardContent>
                      {aiEvalResult.ship_recommendations.length === 0 ? (
                        <p className="text-xs text-gray-400">{t('추천할 만한 선박이 없습니다.')}</p>
                      ) : (
                        <div className="space-y-2">
                          {aiEvalResult.ship_recommendations
                            .slice()
                            .sort((a, b) => b.fit_score - a.fit_score)
                            .map((rec, i) => (
                              <div key={i} className="p-2.5 rounded-md border border-gray-100 flex items-start gap-3">
                                <div className="shrink-0 w-12 text-center">
                                  <div className="text-base font-bold text-blue-700">{rec.fit_score}</div>
                                  <div className="text-[10px] text-gray-400">{t('적합도')}</div>
                                </div>
                                <div className="flex-1">
                                  <div className="text-sm font-medium text-gray-800">{rec.ship_name}</div>
                                  <div className="text-xs text-gray-500 mt-0.5"><Highlighted text={rec.reason} /></div>
                                </div>
                                {crewStatus === 'onboard' ? (
                                  <span className="text-[11px] text-amber-600 shrink-0 w-28 text-right leading-tight">{t('현재 승선 중 — 하선 후 배치 가능')}</span>
                                ) : (
                                  <Button type="button" variant="outline" size="sm" className="h-7 text-xs gap-1.5 shrink-0" onClick={() => handleCreateRotationPlanForShip(rec.ship_name)}>
                                    {t('교대 계획 작성')}
                                  </Button>
                                )}
                              </div>
                            ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </div>
              )}
            </div>
          </TabsContent>
          </>
        )}
        </div>
      </Tabs>

      {/* 지급된 급여명세 상세 — 새 탭 대신 모달로 보여준다. */}
      <Dialog open={payslipModalOpen} onOpenChange={o => { setPayslipModalOpen(o); if (!o) setViewingPayslip(null); }}>
        <DialogContent className="sm:max-w-[720px] max-h-[90vh] overflow-y-auto">
          <DialogTitle className="sr-only">{t('급여명세서')}</DialogTitle>
          {viewingPayslipLoading ? (
            <div className="flex items-center justify-center h-32 text-sm text-gray-400">{t('불러오는 중...')}</div>
          ) : viewingPayslip ? (
            <CrewPayslipDetailView payslip={viewingPayslip} shipName={viewingPayslip.ship_name} />
          ) : (
            <div className="flex items-center justify-center h-32 text-sm text-gray-400">{t('명세서를 찾을 수 없습니다.')}</div>
          )}
        </DialogContent>
      </Dialog>

      {/* 상병급여 케이스 월별 내역 — 이미 불러온 sickPayHistory에서 같은 케이스만 걸러서 보여준다. */}
      <Dialog open={!!viewingSickPayRecordId} onOpenChange={o => !o && setViewingSickPayRecordId(null)}>
        <DialogContent className="max-w-md max-h-[80vh] overflow-y-auto">
          <DialogTitle className="text-base flex items-center gap-1.5"><Stethoscope className="w-4 h-4 text-muted-foreground" />{t('상병급여 월별 내역')}</DialogTitle>
          <div className="overflow-x-auto no-scrollbar">
            <table className="w-full text-xs">
              <thead><tr className="border-b bg-gray-50">
                <th className="text-left p-2">{t('회차')}</th><th className="text-right p-2">{t('금액')}</th><th className="text-left p-2">{t('상태')}</th>
              </tr></thead>
              <tbody>
                {viewingSickPayEntries.map(e => (
                  <tr key={e.year_month} className="border-b">
                    <td className="p-2">{e.year_month}</td>
                    <td className="p-2 text-right font-mono">{e.amount.toLocaleString()} {e.currency}</td>
                    <td className="p-2">
                      {e.confirmed
                        ? <Badge className="bg-green-100 text-green-700 text-xs">{t('확정')}</Badge>
                        : <Badge variant="outline" className="text-xs text-gray-400 border-gray-300">{t('미확정(계산값)')}</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );

  const reservationBanner = crewReservations.length > 0 && (
    <div className="rounded-md border border-violet-200 bg-violet-50 px-3 py-2 space-y-1">
      {crewReservations.map((r, i) => (
        <div key={i} className="flex items-center justify-between text-xs gap-2">
          <span className="text-violet-700">
            <span className="font-medium">{r.role === 'on' ? t('승선 예정') : t('하선 예정')}</span>
            {' — '}{r.planName} ({r.status === 'draft' ? t('임시저장') : r.status === 'pending_approval' ? t('결재중') : t('승인됨')})
            {r.shipName ? ` · ${r.shipName}` : ''}
          </span>
          {r.role === 'on' && r.salaryAmount != null && (
            <span className="text-violet-600 font-mono shrink-0">{r.salaryCurrency} {r.salaryAmount.toLocaleString()}</span>
          )}
        </div>
      ))}
    </div>
  );

  if (embedded) {
    return (
      <div ref={panelRef} className="space-y-4 pt-3 border-t">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium text-gray-500">
            {isNew ? t('새 선원 등록') : crewDisplayName(formData) || t('선원 정보 수정')}
          </span>
          <Button onClick={() => handleSave()} disabled={saving} size="sm" className="gap-1.5 h-8">
            <Save className="w-4 h-4" />
            {saving ? t('저장 중...') : isNew ? t('등록') : t('저장')}
          </Button>
        </div>
        {reservationBanner}
        {formBody}
      </div>
    );
  }

  return (
    <div ref={panelRef} className="max-w-[1600px] mx-auto px-3 sm:px-4 lg:px-6 py-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-3">
              <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onBack}>
                <X className="w-4 h-4" />
              </Button>
              <div>
                <CardTitle className="text-base">
                  {isNew ? t('선원 등록') : t('선원 카드')}
                </CardTitle>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {!isNew && (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5 h-8 text-blue-700 border-blue-300 hover:bg-blue-50"
                  onClick={() => setResumeDialogOpen(true)}
                >
                  <FileText className="w-4 h-4" />
                  {t('이력서 출력')}
                </Button>
              )}
              {!isNew && (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5 h-8 text-emerald-700 border-emerald-300 hover:bg-emerald-50"
                  disabled={exportingExcel}
                  onClick={async () => {
                    setExportingExcel(true);
                    try {
                      await exportCrewResumeToExcel(id!);
                    } catch (e) {
                      console.error(e);
                      toast({ title: t('엑셀 저장 실패'), description: t('선원 정보를 엑셀로 저장하는 중 오류가 발생했습니다.'), variant: 'destructive' });
                    } finally {
                      setExportingExcel(false);
                    }
                  }}
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  {exportingExcel ? t('저장 중...') : t('엑셀로 저장')}
                </Button>
              )}
              <Button onClick={() => handleSave()} disabled={saving} size="sm" className="gap-1.5 h-8">
                <Save className="w-4 h-4" />
                {saving ? t('저장 중...') : isNew ? t('등록') : t('저장')}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-0 space-y-3">
          {reservationBanner}
          {formBody}
        </CardContent>
      </Card>
    </div>
  );
}
