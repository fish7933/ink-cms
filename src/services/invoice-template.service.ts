import { supabase } from '@/lib/supabase';
import { getCurrentUser } from '@/lib/store';
import { validateFormula, FormulaError } from '@/services/invoice-fields/formula';
import type {
  InvoiceDocumentTemplate,
  InvoiceDocumentSection,
  InvoiceDocumentField,
  InvoiceDocumentTemplateWithSections,
} from '@/services/invoice-fields/types';

export type SectionInput = Omit<InvoiceDocumentSection, 'id' | 'template_id'> & {
  fields: Omit<InvoiceDocumentField, 'id' | 'section_id'>[];
};

export { FormulaError };

// 섹션 하나의 필드 목록을 저장 전 검증 — formula가 있는 필드는 같은 섹션 내 자기보다 낮은
// display_order의 field_key만 참조해야 한다(순환/전방참조 차단, formula.ts의 validateFormula 재사용).
function validateSectionFields(fields: SectionInput['fields']): void {
  const sorted = [...fields].sort((a, b) => a.display_order - b.display_order);
  const seenKeys: string[] = [];
  for (const field of sorted) {
    if (!field.field_ref && !field.formula) {
      throw new FormulaError(`"${field.column_label}" 필드는 field_ref 또는 formula 중 하나가 있어야 합니다.`);
    }
    if (field.formula) {
      validateFormula(field.formula, seenKeys);
    }
    seenKeys.push(field.field_key);
  }
}

export const invoiceTemplateService = {
  async listTemplates(ownerId?: string | null): Promise<InvoiceDocumentTemplate[]> {
    let query = supabase.from('invoice_document_templates').select('*').order('created_at', { ascending: false });
    if (ownerId !== undefined) query = ownerId === null ? query.is('owner_id', null) : query.eq('owner_id', ownerId);
    const { data, error } = await query;
    if (error) { console.error('Error listing invoice document templates:', error); return []; }
    return data || [];
  },

  async getTemplateById(id: string): Promise<InvoiceDocumentTemplateWithSections | null> {
    const { data: template, error } = await supabase.from('invoice_document_templates').select('*').eq('id', id).maybeSingle();
    if (error || !template) return null;
    const { data: sections } = await supabase.from('invoice_document_sections').select('*').eq('template_id', id).order('display_order');
    const sectionIds = (sections || []).map(s => s.id);
    const { data: fields } = sectionIds.length > 0
      ? await supabase.from('invoice_document_fields').select('*').in('section_id', sectionIds).order('display_order')
      : { data: [] as InvoiceDocumentField[] };
    return {
      ...template,
      sections: (sections || []).map(s => ({ ...s, fields: (fields || []).filter(f => f.section_id === s.id) })),
    };
  },

  // 선주에게 배정된 발행본(published) 템플릿 — 렌더러가 청구서를 그릴 때 이걸 쓴다.
  async getPublishedTemplateForOwner(ownerId: string): Promise<InvoiceDocumentTemplateWithSections | null> {
    const { data } = await supabase.from('invoice_document_templates').select('id').eq('owner_id', ownerId).eq('status', 'published').maybeSingle();
    if (!data) return null;
    return this.getTemplateById(data.id);
  },

  async createTemplate(input: { owner_id?: string | null; name: string; source?: 'manual' | 'ai_draft'; notes?: string | null }): Promise<InvoiceDocumentTemplate | null> {
    const currentUser = await getCurrentUser();
    const { data, error } = await supabase
      .from('invoice_document_templates')
      .insert([{ owner_id: input.owner_id ?? null, name: input.name, source: input.source || 'manual', notes: input.notes ?? null, status: 'draft', created_by: currentUser?.id }])
      .select()
      .single();
    if (error) { console.error('Error creating invoice document template:', error); return null; }
    return data;
  },

  async updateTemplateMeta(id: string, updates: { name?: string; owner_id?: string | null; notes?: string | null }): Promise<boolean> {
    const { error } = await supabase.from('invoice_document_templates').update(updates).eq('id', id);
    if (error) { console.error('Error updating invoice document template:', error); return false; }
    return true;
  },

  // 발행 — 같은 선주의 기존 발행본이 있으면 먼저 초안으로 되돌린다(선주당 발행본 1개 제약,
  // UNIQUE INDEX ... WHERE status='published').
  async publishTemplate(id: string): Promise<boolean> {
    const { data: template } = await supabase.from('invoice_document_templates').select('owner_id').eq('id', id).single();
    if (!template?.owner_id) { console.error('Cannot publish a template with no owner_id'); return false; }
    await supabase.from('invoice_document_templates').update({ status: 'draft' }).eq('owner_id', template.owner_id).eq('status', 'published');
    const { error } = await supabase.from('invoice_document_templates').update({ status: 'published' }).eq('id', id);
    if (error) { console.error('Error publishing invoice document template:', error); return false; }
    return true;
  },

  async unpublishTemplate(id: string): Promise<boolean> {
    const { error } = await supabase.from('invoice_document_templates').update({ status: 'draft' }).eq('id', id);
    if (error) { console.error('Error unpublishing invoice document template:', error); return false; }
    return true;
  },

  async deleteTemplate(id: string): Promise<boolean> {
    const { error } = await supabase.from('invoice_document_templates').delete().eq('id', id);
    if (error) { console.error('Error deleting invoice document template:', error); return false; }
    return true;
  },

  // 템플릿의 섹션/필드 구조 전체를 통째로 교체한다(에디터가 전체 트리를 넘김 — 기존 섹션
  // 삭제는 FK CASCADE로 필드까지 같이 지워진다). 저장 전 섹션별로 formula를 검증한다.
  async saveTemplateStructure(templateId: string, sections: SectionInput[]): Promise<boolean> {
    for (const section of sections) validateSectionFields(section.fields);

    const { error: deleteError } = await supabase.from('invoice_document_sections').delete().eq('template_id', templateId);
    if (deleteError) { console.error('Error clearing invoice document sections:', deleteError); return false; }

    for (const section of sections) {
      const { fields, ...sectionRow } = section;
      const { data: insertedSection, error: sectionError } = await supabase
        .from('invoice_document_sections')
        .insert([{ ...sectionRow, template_id: templateId }])
        .select('id')
        .single();
      if (sectionError || !insertedSection) { console.error('Error inserting invoice document section:', sectionError); return false; }
      if (fields.length === 0) continue;
      const { error: fieldsError } = await supabase
        .from('invoice_document_fields')
        .insert(fields.map(f => ({ ...f, section_id: insertedSection.id })));
      if (fieldsError) { console.error('Error inserting invoice document fields:', fieldsError); return false; }
    }
    return true;
  },
};
