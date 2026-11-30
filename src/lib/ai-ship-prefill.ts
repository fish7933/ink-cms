// 선박 AI 등록(search-ship-info Edge Function) 결과를 선박 등록 화면(ShipManagementPage,
// 신규 등록 모드)에 넘겨주기 위한 임시 저장소 — ai-crew-prefill.ts와 동일한 패턴(탭 시스템은
// 경로 문자열만으로 화면을 열기 때문에 router state로 직접 못 넘김)
const STORAGE_KEY = 'aiShipPrefill';

export interface AiShipSearchCandidate {
  name: string;
  imo_number: string;
  flag: string;
  ship_type: string;
  built_year: number;
  gross_tonnage: number;
  dwt: number;
  owner_or_manager: string;
  source_note: string;
}

// search-ship-info(action: 'detail')가 그대로 돌려주는 원본 조회 결과(1:1 대응).
export interface AiShipDetail {
  name: string;
  imo_number: string;
  call_sign: string;
  mmsi: string;
  flag: string;
  matched_flag_code: string;
  ship_type: string;
  matched_ship_type: string;
  gross_tonnage: number;
  dwt: number;
  built_year: number;
  builder: string;
  shipyard: string;
  classification_society: string;
  port_of_registry: string;
  engine_type: string;
  engine_power: number;
  speed_max: number;
  speed_service: number;
  length_overall: number;
  breadth: number;
  depth: number;
  draft: number;
  crew_capacity: number;
  real_world_owner_or_manager: string;
  notes_for_reviewer: string[];
}

// 중간 점검 화면에서 사람이 선종/선적국 매칭을 확정한 뒤 선박 등록 화면으로 넘기는 최종 결과 —
// ShipManagementPage의 formData 모양에 맞춘 문자열(입력칸이 전부 text/number 인풋이라 그대로
// 꽂아 넣을 수 있게 숫자도 문자열로 넘긴다).
export interface AiShipPrefillPayload {
  name: string;
  imo_number: string;
  call_sign: string;
  mmsi: string;
  flag: string;
  ship_type: string;
  gross_tonnage: string;
  dwt: string;
  gt: string;
  built_year: string;
  builder: string;
  shipyard: string;
  classification_society: string;
  port_of_registry: string;
  engine_type: string;
  engine_power: string;
  speed_max: string;
  speed_service: string;
  length_overall: string;
  breadth: string;
  depth: string;
  draft: string;
  crew_capacity: string;
  // 실제 선주사/선박관리사 이름(참고용 — 우리 시스템 선주사 목록과 자동 매칭하지 않음, 화면에서
  // 안내 문구로만 보여주고 사람이 직접 선주사를 선택하게 한다).
  real_world_owner_or_manager: string;
  notes_for_reviewer: string[];
}

export function saveAiShipPrefill(data: AiShipPrefillPayload): void {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

// 한 번 읽으면 바로 지운다(다음 '새 선박 등록'에 잘못 재사용되지 않도록).
export function consumeAiShipPrefill(): AiShipPrefillPayload | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(STORAGE_KEY);
    return JSON.parse(raw) as AiShipPrefillPayload;
  } catch {
    sessionStorage.removeItem(STORAGE_KEY);
    return null;
  }
}
