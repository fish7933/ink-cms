import { supabase } from '@/lib/supabase';
import { getCurrentUser } from '@/lib/store';
import { validateFormula, FormulaError } from '@/services/invoice-fields/formula';
import type {
  InvoiceDocumentTemplate,
  InvoiceDocumentSection,
  InvoiceDocumentField,
  InvoiceDocumentTemplateWithSections,
  InvoiceDocumentTemplateAssignment,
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
  async listTemplates(): Promise<InvoiceDocumentTemplate[]> {
    const { data, error } = await supabase.from('invoice_document_templates').select('*').order('created_at', { ascending: false });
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

  // 이 선주에게 지금 배정되어 있는 템플릿 — 렌더러가 청구서를 그릴 때 이걸 쓴다. 배정은
  // 재배정 전까지 계속 유지되는 단일 포인터이며(invoice_document_template_assignments,
  // UNIQUE(owner_id)), 안전을 위해 배정된 템플릿이 아직 draft면 "없음"과 동일하게 취급한다
  // (완성 전 템플릿이 실제 청구서에 실수로 쓰이지 않도록).
  async getAssignedTemplateForOwner(ownerId: string): Promise<InvoiceDocumentTemplateWithSections | null> {
    const { data: assignment } = await supabase.from('invoice_document_template_assignments').select('template_id').eq('owner_id', ownerId).maybeSingle();
    if (!assignment) return null;
    const template = await this.getTemplateById(assignment.template_id);
    if (!template || template.status !== 'published') return null;
    return template;
  },

  async getAssignmentForOwner(ownerId: string): Promise<InvoiceDocumentTemplateAssignment | null> {
    const { data, error } = await supabase.from('invoice_document_template_assignments').select('*').eq('owner_id', ownerId).maybeSingle();
    if (error || !data) return null;
    return data;
  },

  async listAssignments(): Promise<InvoiceDocumentTemplateAssignment[]> {
    const { data, error } = await supabase.from('invoice_document_template_assignments').select('*');
    if (error) { console.error('Error listing invoice document template assignments:', error); return []; }
    return data || [];
  },

  // 선주 1명당 정확히 1개만 유지되는 배정을 설정/교체한다 — "지속적으로 해당 템플릿으로
  // 지정"(재배정 전까지 유지)을 UNIQUE(owner_id) + upsert로 구현.
  async assignTemplateToOwner(ownerId: string, templateId: string): Promise<boolean> {
    const currentUser = await getCurrentUser();
    const { error } = await supabase
      .from('invoice_document_template_assignments')
      .upsert([{ owner_id: ownerId, template_id: templateId, assigned_by: currentUser?.id, updated_at: new Date().toISOString() }], { onConflict: 'owner_id' });
    if (error) { console.error('Error assigning invoice document template to owner:', error); return false; }
    return true;
  },

  async unassignOwner(ownerId: string): Promise<boolean> {
    const { error } = await supabase.from('invoice_document_template_assignments').delete().eq('owner_id', ownerId);
    if (error) { console.error('Error unassigning invoice document template from owner:', error); return false; }
    return true;
  },

  async createTemplate(input: { name: string; source?: 'manual' | 'ai_draft'; notes?: string | null }): Promise<InvoiceDocumentTemplate | null> {
    const currentUser = await getCurrentUser();
    const { data, error } = await supabase
      .from('invoice_document_templates')
      .insert([{ name: input.name, source: input.source || 'manual', notes: input.notes ?? null, status: 'draft', created_by: currentUser?.id }])
      .select()
      .single();
    if (error) { console.error('Error creating invoice document template:', error); return null; }
    return data;
  },

  async updateTemplateMeta(id: string, updates: { name?: string; notes?: string | null }): Promise<boolean> {
    const { error } = await supabase.from('invoice_document_templates').update(updates).eq('id', id);
    if (error) { console.error('Error updating invoice document template:', error); return false; }
    return true;
  },

  // 템플릿은 이제 특정 선주에 묶이지 않으므로, 여러 템플릿이 동시에 published 상태로
  // 공존할 수 있다(배정 가능한 "라이브러리"). 발행 = "이 템플릿은 완성되어 배정 가능하다".
  async publishTemplate(id: string): Promise<boolean> {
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
