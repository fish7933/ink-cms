-- 로그인 화면/헤더에 표시되는 프로그램 제목(기본값 "INK 업무 관리 시스템")을
-- 설정 화면(회사 정보 관리)에서 직접 수정할 수 있게 한다.
ALTER TABLE company_info ADD COLUMN IF NOT EXISTS app_title text;
