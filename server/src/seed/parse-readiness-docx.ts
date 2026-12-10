import { readFile } from 'node:fs/promises';
import AdmZip from 'adm-zip';
import promptsArData from './data/readiness-prompts-ar.json' with { type: 'json' };
import { XMLParser } from 'fast-xml-parser';
import {
  READINESS_SUB_TABLE_CODES,
  READINESS_SUB_TABLE_INDEX,
  type ReadinessLiveMetricKey,
  type ReadinessResponse,
  type ReadinessSubTableCode,
} from 'shared';
import type { UniversityInfo } from '../models/readiness-assessment.model.js';

// MOHESR Digital Readiness V2 docx parser (research §4.6). Walks the document
// body in order (preserveOrder) so sections and sub-tables bind to the items
// that follow them; the 20 storage sub-tables are assigned in canonical
// sequence and 2.C + 2.D merge into '2.C_D' by construction of the source
// layout (one combined "Power & DataCenter" table).

export interface ParsedReadinessItem {
  code: string;
  sectionNumber: 1 | 2 | 3 | 4 | 5 | 6;
  sectionTitleEn: string;
  sectionTitleAr: string;
  subTableIndex: number;
  subTableCode: ReadinessSubTableCode;
  subTableTitle: string;
  sortOrder: number;
  promptEn: string;
  promptAr: string;
  referenceBenchmarkEn: string;
  referenceBenchmarkAr: string;
  response: ReadinessResponse;
  observedValueText: string;
  liveMetricKey?: ReadinessLiveMetricKey;
  notes: string;
}

export interface ParsedReadinessResult {
  universityInfo: UniversityInfo;
  generalNotes: {
    strengths: string[];
    gapsRisks: string[];
    priorityActions: string[];
    additionalComments: string[];
  };
  signOff: { assessedByName?: string; assessedDate?: string };
  items: ParsedReadinessItem[];
  warnings: string[];
}

const SECTION_TITLES_AR: Record<number, string> = {
  1: 'مركز البيانات — الأعمال المدنية والكابلات وغرفة التحكم NOC/SOC',
  2: 'البنية التحتية لتكنولوجيا المعلومات والاتصالات',
  3: 'توفر الأنظمة الأساسية وبنية الذكاء الاصطناعي',
  4: 'نضج الأمن السيبراني',
  5: 'جاهزية البيانات والتكامل',
  6: 'الحوكمة والامتثال وكوادر تكنولوجيا المعلومات',
};

// Canonical English section titles. In the source DOCX the SECTION 5 heading
// sits inside the last table of section 4 (a cell that is not the table's
// first cell), so heading-based detection alone stamps 5.A/5.B as section 4.
// The storage sub-table code is authoritative: its leading digit is the
// section number. Keep the titles here so the English title cannot drift
// from the item's actual section either.
const SECTION_TITLES_EN: Record<number, string> = {
  1: 'DATACENTER CIVIL WORKS, CABLING & NOC/SOC',
  2: 'ICT INFRASTRUCTURE',
  3: 'CORE SYSTEMS AVAILABILITY & AI INFRASTRUCTURE',
  4: 'CYBERSECURITY MATURITY',
  5: 'DATA & INTEGRATION READINESS',
  6: 'GOVERNANCE, COMPLIANCE & IT STAFFING',
};

// The verified 153-item partition of the source document. A parse that does
// not reproduce it exactly means the document layout changed under the parser
// and must fail loudly instead of silently mis-seeding the readiness screen.
const EXPECTED_SECTION_DISTRIBUTION: Record<number, number> = {
  1: 35,
  2: 63,
  3: 8,
  4: 18,
  5: 7,
  6: 22,
};

// Deterministic live-metric bindings for items whose prompt asks for a count
// the platform itself tracks (data-model.md §2.10 liveMetricKey).
const LIVE_METRIC_KEY_BY_CODE: Record<string, ReadinessLiveMetricKey> = {
  'N-00a': 'campus_buildings_count',
  'I-03': 'lab_pcs_count',
  'I-07': 'smart_classrooms_count',
  'N-15': 'access_switches_count',
  'N-16': 'core_switches_count',
  'N-19': 'wifi_aps_count',
  'SR-01': 'physical_servers_count',
  'PS-03': 'ip_cameras_count',
};

const UNIVERSITY_INFO_KEYS: readonly (keyof UniversityInfo)[] = [
  'universityName',
  'universityType',
  'assessmentDate',
  'assessorNameTitle',
  'facultiesOnCampus',
  'facultiesOffCampus',
  'totalDepartmentsUnits',
  'buildingsMainCampus',
  'buildingsOffCampus',
  'enrolledStudents',
  'academicStaffCount',
  'administrativeStaffCount',
  'itContactNameTitle',
  'itContactPhone',
  'itContactEmail',
];

type OrderedNode = Record<string, unknown>;

function tagOf(node: OrderedNode): string {
  return Object.keys(node).find((key) => key !== ':@') ?? '';
}

function childrenOf(node: OrderedNode): OrderedNode[] {
  const tag = tagOf(node);
  const children = node[tag];
  return Array.isArray(children) ? (children as OrderedNode[]) : [];
}

function textOf(node: OrderedNode): string {
  let text = '';
  const walk = (current: unknown): void => {
    if (Array.isArray(current)) {
      current.forEach(walk);
      return;
    }
    if (current == null || typeof current !== 'object') return;
    const record = current as Record<string, unknown>;
    if ('#text' in record) {
      text += String(record['#text']);
      return;
    }
    childrenOf(record as OrderedNode).forEach(walk);
  };
  walk(node);
  return text.replace(/\s+/g, ' ').trim();
}

function tableRows(tableNode: OrderedNode): string[][] {
  return childrenOf(tableNode)
    .filter((child) => tagOf(child) === 'tr')
    .map((row) =>
      childrenOf(row)
        .filter((cell) => tagOf(cell) === 'tc')
        .map((cell) => textOf(cell)),
    );
}

// research §4.6 single-Response-column split rule.
export function splitReadinessResponse(rawResponse: string): {
  response: ReadinessResponse;
  observedValueText: string;
} {
  const value = rawResponse.trim();
  const lowered = value.toLowerCase();
  if (value === '' || /^_+$/.test(value)) return { response: 'unanswered', observedValueText: '' };
  if (lowered === 'pending') return { response: 'unanswered', observedValueText: 'pending' };
  if (lowered === 'yes' || value === 'نعم') return { response: 'yes', observedValueText: '' };
  if (lowered === 'partially' || value === 'جزئياً') {
    return { response: 'partially', observedValueText: '' };
  }
  if (lowered === 'no' || lowered === 'none' || value === 'لا' || value === 'لا يوجد') {
    return { response: 'no', observedValueText: '' };
  }
  if (lowered === 'n/a' || value === 'لا ينطبق') return { response: 'na', observedValueText: '' };
  return { response: 'unanswered', observedValueText: value };
}

// The benchmark column mixes the English standard and its Arabic translation
// in one cell; split at the first Arabic character.
export function splitBenchmark(rawBenchmark: string): {
  referenceBenchmarkEn: string;
  referenceBenchmarkAr: string;
} {
  const value = rawBenchmark.trim();
  const firstArabicIndex = value.search(/[\u0600-\u06FF]/);
  if (firstArabicIndex === -1) return { referenceBenchmarkEn: value, referenceBenchmarkAr: '' };
  if (firstArabicIndex === 0) return { referenceBenchmarkEn: '', referenceBenchmarkAr: value };
  return {
    referenceBenchmarkEn: value.slice(0, firstArabicIndex).trim(),
    referenceBenchmarkAr: value.slice(firstArabicIndex).trim(),
  };
}

async function loadArabicPrompts(): Promise<Record<string, string>> {
  return promptsArData as Record<string, string>;
}

const GENERAL_NOTES_HEADINGS: Record<string, keyof ParsedReadinessResult['generalNotes']> = {
  'Key Strengths Observed:': 'strengths',
  'Key Gaps / Risks Identified:': 'gapsRisks',
  'Recommended Priority Actions:': 'priorityActions',
  'Additional Comments:': 'additionalComments',
};

export async function parseReadinessDocx(docxPath: string): Promise<ParsedReadinessResult> {
  const warnings: string[] = [];
  const zip = new AdmZip(await readFile(docxPath));
  const documentXml = zip.getEntry('word/document.xml')?.getData().toString('utf8');
  if (documentXml == null) {
    throw new Error('ملف قائمة الجاهزية لا يحتوي على word/document.xml');
  }
  const parser = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, preserveOrder: true });
  const parsed = parser.parse(documentXml) as OrderedNode[];
  const documentNode = parsed.find((node) => tagOf(node) === 'document');
  const bodyNode = documentNode
    ? childrenOf(documentNode).find((node) => tagOf(node) === 'body')
    : undefined;
  if (bodyNode == null) throw new Error('تعذر قراءة متن مستند قائمة الجاهزية');

  const arabicPrompts = await loadArabicPrompts();
  const universityInfo = Object.fromEntries(
    UNIVERSITY_INFO_KEYS.map((key) => [key, '']),
  ) as unknown as UniversityInfo;
  const generalNotes: ParsedReadinessResult['generalNotes'] = {
    strengths: [],
    gapsRisks: [],
    priorityActions: [],
    additionalComments: [],
  };
  const signOff: ParsedReadinessResult['signOff'] = {};
  const items: ParsedReadinessItem[] = [];

  let currentSection: { number: 1 | 2 | 3 | 4 | 5 | 6; titleEn: string } | null = null;
  let subTableSequence = 0;
  let currentNotesList: keyof ParsedReadinessResult['generalNotes'] | null = null;
  let inGeneralNotes = false;

  for (const child of childrenOf(bodyNode)) {
    const tag = tagOf(child);
    if (tag === 'p') {
      const text = textOf(child);
      if (inGeneralNotes && text !== '') {
        const heading = GENERAL_NOTES_HEADINGS[text];
        if (heading) {
          currentNotesList = heading;
        } else if (currentNotesList != null) {
          generalNotes[currentNotesList].push(text.replace(/^-\s*/, ''));
        }
      }
      continue;
    }
    if (tag !== 'tbl') continue;
    const rows = tableRows(child);
    const firstCellText = rows[0]?.[0] ?? '';

    if (/^UNIVERSITY INFORMATION/i.test(firstCellText)) continue;
    if (/^GENERAL NOTES/i.test(firstCellText)) {
      inGeneralNotes = true;
      continue;
    }
    const sectionMatch = firstCellText.match(/^SECTION\s+(\d)\s*-\s*(.+)$/i);
    if (sectionMatch) {
      currentSection = {
        number: Number(sectionMatch[1]) as 1 | 2 | 3 | 4 | 5 | 6,
        titleEn: sectionMatch[2].trim(),
      };
      continue;
    }
    if (rows.length === 15 && rows.every((row) => row.length === 2) && rows[0]?.[0] === 'University Name') {
      rows.forEach((row, index) => {
        const key = UNIVERSITY_INFO_KEYS[index];
        if (key) universityInfo[key] = row[1] ?? '';
      });
      continue;
    }
    if (firstCellText.startsWith('Assessed By')) {
      const cleanSignOffValue = (raw: string): string =>
        raw.replace(/^[^:]*:/, '').replace(/_+/g, '').trim();
      signOff.assessedByName = cleanSignOffValue(rows[0]?.[0] ?? '');
      signOff.assessedDate = cleanSignOffValue(rows[0]?.[1] ?? '');
      continue;
    }
    // Item sub-table: a title row, a "Code" header row, then 5-cell items.
    const hasItemRows = rows.some(
      (row) => row.length === 5 && /^[A-Z]{1,3}-\S+$/.test(row[0] ?? '') && row[0] !== 'Code',
    );
    if (!hasItemRows) continue;
    if (currentSection == null) {
      warnings.push('وجد جدول بنود قبل أي عنوان قسم — تم تخطيه');
      continue;
    }
    const subTableCode = READINESS_SUB_TABLE_CODES[subTableSequence];
    if (subTableCode == null) {
      warnings.push('عدد الجداول الفرعية تجاوز العشرين جدولاً متوقعاً');
      continue;
    }
    subTableSequence += 1;
    const subTableTitle = rows[0]?.length === 1 ? (rows[0][0] ?? '') : '';
    for (const row of rows) {
      if (row.length !== 5) continue;
      const [code, promptEn, rawResponse, notes, rawBenchmark] = row as [
        string,
        string,
        string,
        string,
        string,
      ];
      if (!/^[A-Z]{1,3}-\S+$/.test(code) || code === 'Code') continue;
      const promptAr = arabicPrompts[code];
      if (promptAr == null) {
        throw new Error(`لا توجد ترجمة عربية معتمدة للبند ${code} في readiness-prompts-ar.json`);
      }
      const { response, observedValueText } = splitReadinessResponse(rawResponse);
      // The leading digit of the canonical storage code is the section the
      // item belongs to; the heading walk can miss headings nested in a
      // table cell (the source's SECTION 5 heading is one such case).
      const sectionNumber = Number(subTableCode[0]) as 1 | 2 | 3 | 4 | 5 | 6;
      items.push({
        code,
        sectionNumber,
        sectionTitleEn: SECTION_TITLES_EN[sectionNumber],
        sectionTitleAr: SECTION_TITLES_AR[sectionNumber] ?? '',
        subTableIndex: READINESS_SUB_TABLE_INDEX[subTableCode],
        subTableCode,
        subTableTitle,
        sortOrder: items.length + 1,
        promptEn,
        promptAr,
        ...splitBenchmark(rawBenchmark),
        response,
        observedValueText,
        liveMetricKey: LIVE_METRIC_KEY_BY_CODE[code],
        notes,
      });
    }
  }

  if (items.length !== 153) {
    warnings.push(`عدد بنود الجاهزية المستخرجة ${items.length} بدلاً من 153 المتوقعة`);
  }

  // Post-parse integrity gate: every item's section must agree with its
  // storage sub-table code, and the per-section counts must match the
  // verified source partition (35/63/8/18/7/22 = 153).
  for (const item of items) {
    if (item.sectionNumber !== Number(item.subTableCode[0])) {
      throw new Error(
        `القسم ${item.sectionNumber} للبند ${item.code} لا يطابق رمز الجدول ${item.subTableCode}`,
      );
    }
  }
  for (const [section, expected] of Object.entries(EXPECTED_SECTION_DISTRIBUTION)) {
    const actual = items.filter((item) => item.sectionNumber === Number(section)).length;
    if (actual !== expected) {
      throw new Error(
        `توزيع بنود القسم ${section} هو ${actual} بدلاً من ${expected} المتوقعة`,
      );
    }
  }

  return { universityInfo, generalNotes, signOff, items, warnings };
}
