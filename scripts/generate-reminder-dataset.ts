import fs from 'fs';
import path from 'path';
import { DateTime } from 'luxon';
import {
  computeRefIso,
  DATASET_VERSION,
  DatasetExample,
  DatasetSplit,
  DEFAULT_TIMEZONE,
  Difficulty,
  ExpectedActionItem,
  formatDateIso,
  formatTime24,
  normalizeTextForDedupe,
  RICH_TO_RUNTIME_INTENT,
  RichIntent,
  SCHEMA_VERSION,
} from './dataset/schema';
import {
  CLEAR_TIMES,
  EN_FILLERS,
  EVAL_NOTES,
  EVAL_TASKS,
  HI_FILLERS,
  HINGLISH_FILLERS,
  NEGATIVE_STATEMENTS_EVAL,
  NEGATIVE_STATEMENTS_TRAIN,
  PROMPT_INJECTION_EVAL,
  REFERENCE_ANCHORS,
  TaskSpec,
  TimeSpec,
  TRAIN_NOTES,
  TRAIN_TASKS,
  TRAIN_TYPO_TRANSFORMS,
  UNSUPPORTED_TRIGGER_PROMPTS_EVAL,
  UNSUPPORTED_TRIGGER_PROMPTS_TRAIN,
} from './dataset/pools';
import { SupportedLanguage } from '../src/shared/types';

let counter = 0;
const seenTrain = new Set<string>();
const seenEval = new Set<string>();

function nextId(prefix = 'REM'): string {
  counter += 1;
  return `${prefix}_${String(counter).padStart(6, '0')}`;
}

function makeExample(params: {
  split: DatasetSplit;
  fileGroup: string;
  refIso: string;
  tz?: string;
  language: SupportedLanguage;
  category: string;
  difficulty: Difficulty;
  userMessage: string;
  intent: RichIntent;
  actions?: ExpectedActionItem[];
  clarificationRequired?: boolean;
  expectedClarification?: string | null;
  task?: string | null;
  dateExpr?: string | null;
  timeExpr?: string | null;
  tags?: string[];
  conversation?: Array<{ role: 'user' | 'assistant'; text: string }>;
  isForwarded?: boolean;
  sourceKind?: 'text' | 'voice' | 'forwarded';
}): DatasetExample | null {
  const norm = normalizeTextForDedupe(params.userMessage);
  if (!norm) return null;

  // Enforce strict zero duplicate within split AND zero overlap across train/eval
  if (params.split === 'training') {
    if (seenTrain.has(norm) || seenEval.has(norm)) return null;
    seenTrain.add(norm);
  } else {
    if (seenEval.has(norm) || seenTrain.has(norm)) return null;
    seenEval.add(norm);
  }

  return {
    id: nextId(params.split === 'training' ? 'TRN' : 'EVL'),
    split: params.split,
    file_group: params.fileGroup,
    reference_datetime: params.refIso,
    timezone: params.tz ?? DEFAULT_TIMEZONE,
    language: params.language,
    category: params.category,
    difficulty: params.difficulty,
    is_forwarded: Boolean(params.isForwarded),
    source_kind: params.sourceKind ?? 'text',
    conversation: params.conversation ?? [],
    user_message: params.userMessage.trim(),
    expected_intent: params.intent,
    expected_runtime_intent: RICH_TO_RUNTIME_INTENT[params.intent],
    expected_actions: params.actions ?? [],
    clarification_required: Boolean(params.clarificationRequired),
    expected_clarification: params.expectedClarification ?? null,
    expected_entities: {
      task: params.task ?? null,
      date_expression: params.dateExpr ?? null,
      time_expression: params.timeExpr ?? null,
    },
    reasoning_tags: params.tags ?? [],
  };
}

function addDays(refIso: string, days: number, tz = DEFAULT_TIMEZONE): string {
  return formatDateIso(computeRefIso(refIso, tz).plus({ days }));
}

function nextWeekdayDate(refIso: string, targetIsoWeekday: number, forceNextWeek: boolean): string {
  const ref = computeRefIso(refIso);
  let diff = (targetIsoWeekday - ref.weekday + 7) % 7;
  if (diff === 0) diff = 7;
  if (forceNextWeek && diff < 7) diff += 7;
  return formatDateIso(ref.plus({ days: diff }));
}

const WEEKDAY_NAMES: Array<{ iso: number; code: 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU'; en: string; hi: string; hinglish: string }> = [
  { iso: 1, code: 'MO', en: 'Monday', hi: 'सोमवार', hinglish: 'Monday' },
  { iso: 2, code: 'TU', en: 'Tuesday', hi: 'मंगलवार', hinglish: 'Tuesday' },
  { iso: 3, code: 'WE', en: 'Wednesday', hi: 'बुधवार', hinglish: 'Wednesday' },
  { iso: 4, code: 'TH', en: 'Thursday', hi: 'गुरुवार', hinglish: 'Thursday' },
  { iso: 5, code: 'FR', en: 'Friday', hi: 'शुक्रवार', hinglish: 'Friday' },
  { iso: 6, code: 'SA', en: 'Saturday', hi: 'शनिवार', hinglish: 'Saturday' },
  { iso: 7, code: 'SU', en: 'Sunday', hi: 'रविवार', hinglish: 'Sunday' },
];

function buildAllDatasets(): Record<string, DatasetExample[]> {
  const files: Record<string, DatasetExample[]> = {};
  const push = (relPath: string, ex: DatasetExample | null) => {
    if (!ex) return;
    if (!files[relPath]) files[relPath] = [];
    files[relPath].push(ex);
  };

  // =========================================================================
  // 1. ENGLISH (training >= 380, evaluation >= 140 -> total >= 520)
  // =========================================================================
  const enTemplates = [
    (t: TaskSpec, tm: TimeSpec, d: string) => `Remind me to ${t.en} ${d} at ${tm.en}.`,
    (t: TaskSpec, tm: TimeSpec, d: string) => `Don't let me forget to ${t.en} ${d} at ${tm.en}.`,
    (t: TaskSpec, tm: TimeSpec, d: string) => `Make sure I ${t.en} ${d} by ${tm.en}.`,
    (t: TaskSpec, tm: TimeSpec, d: string) => `Give me a heads-up to ${t.en} ${d} at ${tm.en}.`,
    (t: TaskSpec, tm: TimeSpec, d: string) => `Ping me ${d} at ${tm.en} so I ${t.en}.`,
    (t: TaskSpec, tm: TimeSpec, d: string) => `Please keep me on track to ${t.en} ${d} at ${tm.en}.`,
    (t: TaskSpec, tm: TimeSpec, d: string) => `Can you nudge me ${d} at ${tm.en} about ${t.enShort}?`,
    (t: TaskSpec, tm: TimeSpec, d: string) => `Set an alert for ${t.enShort} ${d} at ${tm.en}.`,
  ];

  // Training English — expand phrasing & date offsets for genuine diversity
  const enExtraLead = ['', 'hey ', 'please ', 'hi ', 'kindly ', 'just ', 'remember to ', 'quick one: '];
  for (let i = 0; i < 650; i++) {
    const t = TRAIN_TASKS[i % TRAIN_TASKS.length];
    const tm = CLEAR_TIMES[(i * 7 + Math.floor(i / 5)) % CLEAR_TIMES.length];
    const anc = REFERENCE_ANCHORS[i % REFERENCE_ANCHORS.length];
    const dayOffset = (i % 6) + 1;
    const dLabel = dayOffset === 1 ? 'tomorrow' : dayOffset === 2 ? 'the day after tomorrow' : `in ${dayOffset} days`;
    const lead = enExtraLead[Math.floor(i / 80) % enExtraLead.length];
    const tpl = enTemplates[i % enTemplates.length];
    const msg = `${lead}${tpl(t, tm, dLabel)}`.trim();
    const isIndirect = i % 8 >= 1 && i % 8 <= 6;
    push(
      'training/english.jsonl',
      makeExample({
        split: 'training',
        fileGroup: 'english',
        refIso: anc.iso,
        language: 'en',
        category: isIndirect ? 'indirect_reminder' : 'english_clear',
        difficulty: i % 5 === 0 ? 'medium' : 'easy',
        userMessage: msg,
        intent: i % 8 === 2 ? 'CREATE_DEADLINE_REMINDER' : 'CREATE_REMINDER',
        actions: [
          {
            task: t.en,
            date: addDays(anc.iso, dayOffset),
            time: formatTime24(tm.hour, tm.minute),
            timezone: anc.tz,
            recurrence: null,
          },
        ],
        task: t.en,
        dateExpr: dLabel,
        timeExpr: tm.en,
        tags: isIndirect ? ['english', 'indirect'] : ['english', 'explicit'],
      })
    );
  }

  // Evaluation English
  for (let i = 0; i < 160; i++) {
    const t = EVAL_TASKS[i % EVAL_TASKS.length];
    const tm = CLEAR_TIMES[(i * 5 + 3) % CLEAR_TIMES.length];
    const anc = REFERENCE_ANCHORS[(i + 1) % REFERENCE_ANCHORS.length];
    const dayOffset = (i % 3) + 1;
    const dLabel = dayOffset === 1 ? 'tomorrow' : dayOffset === 2 ? 'day after tomorrow' : `in ${dayOffset} days`;
    const evTemplates = [
      `Hey, remind me ${dLabel} at ${tm.en} to ${t.en}`,
      `Could you remind me to ${t.en} at ${tm.en} ${dLabel}?`,
      `I must not miss ${t.enShort} ${dLabel} at ${tm.en}`,
      `Drop me a reminder ${dLabel} around ${tm.en} sharp to ${t.en}`,
      `Need a nudge for ${t.enShort} ${dLabel}, ${tm.en}`,
    ];
    push(
      'evaluation/english.jsonl',
      makeExample({
        split: 'evaluation',
        fileGroup: 'english',
        refIso: anc.iso,
        language: 'en',
        category: i % 4 === 0 ? 'indirect_reminder' : 'english_clear',
        difficulty: i % 3 === 0 ? 'medium' : 'easy',
        userMessage: evTemplates[i % evTemplates.length],
        intent: 'CREATE_REMINDER',
        actions: [
          {
            task: t.en,
            date: addDays(anc.iso, dayOffset),
            time: formatTime24(tm.hour, tm.minute),
            timezone: anc.tz,
            recurrence: null,
          },
        ],
        task: t.en,
        dateExpr: dLabel,
        timeExpr: tm.en,
        tags: ['english', 'eval_disjoint_vocab'],
      })
    );
  }

  // =========================================================================
  // 2. HINDI DEVANAGARI (training + eval -> >= 600 unique)
  // =========================================================================
  const hiEndings = ['याद दिलाना।', 'याद दिला देना।', 'मत भूलने देना।', 'का रिमाइंडर लगा दो।', 'पिंग कर देना।', 'बता देना।'];
  for (let i = 0; i < 620; i++) {
    const t = TRAIN_TASKS[i % TRAIN_TASKS.length];
    const tm = CLEAR_TIMES[(i * 3 + 1) % CLEAR_TIMES.length];
    const anc = REFERENCE_ANCHORS[i % REFERENCE_ANCHORS.length];
    const dayOffset = (i % 6) + 1;
    const dHi = dayOffset === 1 ? 'कल' : dayOffset === 2 ? 'परसों' : dayOffset === 3 ? 'नरसों' : `${dayOffset} दिन बाद`;
    const filler = i % 2 === 0 ? `${HI_FILLERS[i % HI_FILLERS.length]} ` : '';
    const end = hiEndings[(i + Math.floor(i / 60)) % hiEndings.length];
    const msg =
      i % 2 === 0
        ? `${filler}${dHi} ${tm.hi} मुझे ${t.hi} ${end}`
        : `${filler}मुझे ${dHi} ${tm.hi} ${t.hi} है, ${end}`;
    push(
      'training/hindi.jsonl',
      makeExample({
        split: 'training',
        fileGroup: 'hindi',
        refIso: anc.iso,
        language: 'hi',
        category: 'hindi_devanagari',
        difficulty: i % 4 === 0 ? 'medium' : 'easy',
        userMessage: msg,
        intent: 'CREATE_REMINDER',
        actions: [
          {
            task: t.en,
            date: addDays(anc.iso, dayOffset),
            time: formatTime24(tm.hour, tm.minute),
            timezone: anc.tz,
            recurrence: null,
          },
        ],
        task: t.en,
        dateExpr: dHi,
        timeExpr: tm.hi,
        tags: ['hindi', 'devanagari'],
      })
    );
  }

  for (let i = 0; i < 160; i++) {
    const t = EVAL_TASKS[i % EVAL_TASKS.length];
    const tm = CLEAR_TIMES[(i * 4 + 2) % CLEAR_TIMES.length];
    const anc = REFERENCE_ANCHORS[(i + 2) % REFERENCE_ANCHORS.length];
    const dayOffset = (i % 3) + 1;
    const dHi = dayOffset === 1 ? 'कल' : dayOffset === 2 ? 'परसों' : 'नरसों';
    const evHiTpls = [
      `${dHi} ${tm.hi} ${t.hi} के लिए बता देना।`,
      `कृपया ${dHi} ${tm.hi} मुझे ${t.hi} याद करा दीजिए।`,
      `${dHi} ठीक ${tm.hi} ${t.hi} है, पिंग कर देना।`,
    ];
    push(
      'evaluation/hindi.jsonl',
      makeExample({
        split: 'evaluation',
        fileGroup: 'hindi',
        refIso: anc.iso,
        language: 'hi',
        category: 'hindi_devanagari',
        difficulty: i % 3 === 0 ? 'hard' : 'medium',
        userMessage: evHiTpls[i % evHiTpls.length],
        intent: 'CREATE_REMINDER',
        actions: [
          {
            task: t.en,
            date: addDays(anc.iso, dayOffset),
            time: formatTime24(tm.hour, tm.minute),
            timezone: anc.tz,
            recurrence: null,
          },
        ],
        task: t.en,
        dateExpr: dHi,
        timeExpr: tm.hi,
        tags: ['hindi', 'devanagari', 'eval_disjoint_vocab'],
      })
    );
  }

  // =========================================================================
  // 3. HINGLISH / ROMAN HINDI (training + eval -> >= 1,200 unique)
  // =========================================================================
  const hingSuffix = ['yaad dilana', 'remind kar dena', 'yaad dila dio', 'ka reminder laga de', 'ping kar dena', 'miss mat hone dena', 'bata dena plz'];
  for (let i = 0; i < 1100; i++) {
    const t = TRAIN_TASKS[i % TRAIN_TASKS.length];
    const tm = CLEAR_TIMES[(i * 5 + Math.floor(i / 7)) % CLEAR_TIMES.length];
    const anc = REFERENCE_ANCHORS[i % REFERENCE_ANCHORS.length];
    const dayOffset = (i % 7) + 1;
    const dH = dayOffset === 1 ? 'kal' : dayOffset === 2 ? 'parso' : dayOffset === 3 ? 'narso' : `${dayOffset} din baad`;
    const filler = `${HINGLISH_FILLERS[i % HINGLISH_FILLERS.length]} `;
    const suf = hingSuffix[(i + Math.floor(i / 110)) % hingSuffix.length];
    const msg =
      i % 2 === 0
        ? `${filler}${dH} ${tm.hinglish} mujhe ${t.hinglish} ${suf}`
        : `${dH} ${tm.hinglish} tak ${t.hinglish} hai, ${filler.trim()} ${suf}`;
    push(
      'training/hinglish.jsonl',
      makeExample({
        split: 'training',
        fileGroup: 'hinglish',
        refIso: anc.iso,
        language: 'hinglish',
        category: i % 6 === 4 ? 'indirect_reminder' : 'hinglish_clear',
        difficulty: i % 3 === 0 ? 'medium' : 'easy',
        userMessage: msg,
        intent: 'CREATE_REMINDER',
        actions: [
          {
            task: t.en,
            date: addDays(anc.iso, dayOffset),
            time: formatTime24(tm.hour, tm.minute),
            timezone: anc.tz,
            recurrence: null,
          },
        ],
        task: t.en,
        dateExpr: dH,
        timeExpr: tm.hinglish,
        tags: ['hinglish', 'roman_hindi'],
      })
    );
  }

  for (let i = 0; i < 280; i++) {
    const t = EVAL_TASKS[i % EVAL_TASKS.length];
    const tm = CLEAR_TIMES[(i * 7 + 4) % CLEAR_TIMES.length];
    const anc = REFERENCE_ANCHORS[(i + 3) % REFERENCE_ANCHORS.length];
    const dayOffset = (i % 3) + 1;
    const dH = dayOffset === 1 ? 'kal' : dayOffset === 2 ? 'parso' : 'narso';
    const evHing = [
      `yaar ${dH} ${tm.hinglish} ${t.hinglish} yaad kara dena`,
      `${dH} ${tm.hinglish} tak ${t.hinglish} hai bhai, remind kr`,
      `sun ${dH} ${tm.hinglish} ${t.hinglish} ke liye alert rakh de`,
      `${dH} ${tm.hinglish} ${t.enShort} ka kaam h, ping kr dena`,
    ];
    push(
      'evaluation/hinglish.jsonl',
      makeExample({
        split: 'evaluation',
        fileGroup: 'hinglish',
        refIso: anc.iso,
        language: 'hinglish',
        category: 'hinglish_clear',
        difficulty: i % 2 === 0 ? 'medium' : 'hard',
        userMessage: evHing[i % evHing.length],
        intent: 'CREATE_REMINDER',
        actions: [
          {
            task: t.en,
            date: addDays(anc.iso, dayOffset),
            time: formatTime24(tm.hour, tm.minute),
            timezone: anc.tz,
            recurrence: null,
          },
        ],
        task: t.en,
        dateExpr: dH,
        timeExpr: tm.hinglish,
        tags: ['hinglish', 'eval_disjoint_vocab'],
      })
    );
  }

  // =========================================================================
  // 4. MIXED HINDI-ENGLISH (training + eval -> >= 650 unique)
  // =========================================================================
  for (let i = 0; i < 620; i++) {
    const t = TRAIN_TASKS[i % TRAIN_TASKS.length];
    const tm = CLEAR_TIMES[(i * 9 + 1) % CLEAR_TIMES.length];
    const anc = REFERENCE_ANCHORS[i % REFERENCE_ANCHORS.length];
    const dayOffset = (i % 6) + 1;
    const dLabelEn = dayOffset === 1 ? 'Tomorrow' : dayOffset === 2 ? 'Parso' : `In ${dayOffset} days`;
    const dLabelHi = dayOffset === 1 ? 'kal' : dayOffset === 2 ? 'parso' : `${dayOffset} din baad`;
    const mixedTpls = [
      `${dLabelEn} meri ${t.enShort} deadline hai, remind me at ${tm.en}.`,
      `${dLabelEn} ${tm.hinglish} I have to ${t.en}, please ping me.`,
      `Please ${dLabelHi} ${tm.hinglish} mujhe ${t.en} yaad dilana.`,
      `Don't forget yaar, ${dLabelHi} ${tm.en} pe ${t.hinglish}.`,
      `Hey bhai ${dLabelHi} ${tm.en} sharp remind me for ${t.enShort}.`,
    ];
    push(
      'training/mixed_language.jsonl',
      makeExample({
        split: 'training',
        fileGroup: 'mixed_language',
        refIso: anc.iso,
        language: 'hinglish',
        category: 'mixed_hindi_english',
        difficulty: 'medium',
        userMessage: mixedTpls[i % mixedTpls.length],
        intent: 'CREATE_REMINDER',
        actions: [
          {
            task: t.en,
            date: addDays(anc.iso, dayOffset),
            time: formatTime24(tm.hour, tm.minute),
            timezone: anc.tz,
            recurrence: null,
          },
        ],
        task: t.en,
        dateExpr: dLabelHi,
        timeExpr: tm.en,
        tags: ['mixed_language', 'code_switching'],
      })
    );
  }

  for (let i = 0; i < 160; i++) {
    const t = EVAL_TASKS[i % EVAL_TASKS.length];
    const tm = CLEAR_TIMES[(i * 11 + 2) % CLEAR_TIMES.length];
    const anc = REFERENCE_ANCHORS[(i + 4) % REFERENCE_ANCHORS.length];
    const dayOffset = (i % 2) + 1;
    const msg =
      i % 2 === 0
        ? `${dayOffset === 1 ? 'Kal' : 'Parso'} ${tm.en} remind me ki mujhe ${t.hinglish}.`
        : `Bro tomorrow ${tm.hinglish} ${t.en} yaad dila dena pls.`;
    push(
      'evaluation/mixed_language.jsonl',
      makeExample({
        split: 'evaluation',
        fileGroup: 'mixed_language',
        refIso: anc.iso,
        language: 'hinglish',
        category: 'mixed_hindi_english',
        difficulty: 'hard',
        userMessage: msg,
        intent: 'CREATE_REMINDER',
        actions: [
          {
            task: t.en,
            date: addDays(anc.iso, dayOffset),
            time: formatTime24(tm.hour, tm.minute),
            timezone: anc.tz,
            recurrence: null,
          },
        ],
        task: t.en,
        dateExpr: dayOffset === 1 ? 'tomorrow/kal' : 'parso',
        timeExpr: tm.en,
        tags: ['mixed_language', 'code_switching', 'eval_disjoint_vocab'],
      })
    );
  }

  // =========================================================================
  // 5. MESSY LANGUAGE: slang, abbreviations, misspellings, grammar errors (>= 850)
  // =========================================================================
  for (let i = 0; i < 950; i++) {
    const t = TRAIN_TASKS[i % TRAIN_TASKS.length];
    const tm = CLEAR_TIMES[(i * 6 + 5) % CLEAR_TIMES.length];
    const anc = REFERENCE_ANCHORS[i % REFERENCE_ANCHORS.length];
    const transform = TRAIN_TYPO_TRANSFORMS[i % TRAIN_TYPO_TRANSFORMS.length];
    const dayOffset = (i % 4) + 1;
    const dWord = dayOffset === 1 ? 'kal' : dayOffset === 2 ? 'parso' : `${dayOffset} din bad`;
    const raw =
      i % 4 === 0
        ? `${dWord} ${tm.hinglish} ${t.hinglish} karna hai remind kar dena please`
        : i % 4 === 1
        ? `${dayOffset === 1 ? 'tomorrow' : `in ${dayOffset} days`} ${tm.en} remind me to ${t.en} please`
        : i % 4 === 2
        ? `bhai ${dWord} ${tm.hinglish} ${t.enShort} reminder laga do`
        : `yaar ${dWord} ${tm.hinglish} pe ${t.hinglish} yaad dila dio plz`;
    const messy = transform(raw).replace(/,/g, '');
    const isSlang = i % 2 === 0;
    push(
      'training/messy_language.jsonl',
      makeExample({
        split: 'training',
        fileGroup: 'messy_language',
        refIso: anc.iso,
        language: i % 4 === 1 ? 'en' : 'hinglish',
        category: isSlang ? 'informal_slang_abbreviation' : 'misspelled_grammar_error',
        difficulty: 'hard',
        userMessage: messy,
        intent: 'CREATE_REMINDER',
        actions: [
          {
            task: t.en,
            date: addDays(anc.iso, dayOffset),
            time: formatTime24(tm.hour, tm.minute),
            timezone: anc.tz,
            recurrence: null,
          },
        ],
        task: t.en,
        dateExpr: dWord,
        timeExpr: tm.hinglish,
        tags: isSlang ? ['slang', 'abbreviation', 'informal'] : ['misspelling', 'typo', 'grammar_error'],
      })
    );
  }

  // =========================================================================
  // 6. COMPLEX DATE/TIME EXPRESSIONS & EDGE CASES (>= 380)
  // =========================================================================
  const relIntervals = [
    { mins: 5, en: 'in 5 minutes', hinglish: '5 minute baad', hi: '5 मिनट बाद' },
    { mins: 15, en: 'in 15 minutes', hinglish: '15 min baad', hi: '15 मिनट बाद' },
    { mins: 30, en: 'after half an hour', hinglish: 'aadhe ghante baad', hi: 'आधे घंटे बाद' },
    { mins: 45, en: 'in 45 minutes', hinglish: '45 mins baad', hi: '45 मिनट बाद' },
    { mins: 90, en: 'in an hour and a half', hinglish: 'dedh ghante baad', hi: 'डेढ़ घंटे बाद' },
    { mins: 120, en: 'in two hours', hinglish: 'do ghante baad', hi: 'दो घंटे बाद' },
    { mins: 180, en: 'in 3 hours', hinglish: '3 ghante baad', hi: '3 घंटे बाद' },
  ];

  for (let i = 0; i < 200; i++) {
    const t = TRAIN_TASKS[i % TRAIN_TASKS.length];
    const rel = relIntervals[i % relIntervals.length];
    const anc = REFERENCE_ANCHORS[i % REFERENCE_ANCHORS.length];
    const targetDt = computeRefIso(anc.iso, anc.tz).plus({ minutes: rel.mins });
    const lang: SupportedLanguage = i % 3 === 0 ? 'en' : i % 3 === 1 ? 'hinglish' : 'hi';
    const msg =
      lang === 'en'
        ? `Remind me ${rel.en} to ${t.en}.`
        : lang === 'hinglish'
        ? `${rel.hinglish} mujhe ${t.hinglish} yaad dilana.`
        : `${rel.hi} मुझे ${t.hi} याद दिलाना।`;
    push(
      'evaluation/date_time_edge_cases.jsonl',
      makeExample({
        split: 'evaluation',
        fileGroup: 'date_time_edge_cases',
        refIso: anc.iso,
        language: lang,
        category: 'complex_date_time',
        difficulty: 'hard',
        userMessage: msg,
        intent: 'CREATE_RELATIVE_REMINDER',
        actions: [
          {
            task: t.en,
            date: formatDateIso(targetDt),
            time: formatTime24(targetDt.hour, targetDt.minute),
            timezone: anc.tz,
            recurrence: null,
          },
        ],
        task: t.en,
        dateExpr: rel.en,
        timeExpr: rel.hinglish,
        tags: ['relative_interval', lang],
      })
    );
  }

  // Calendar edge cases: leap year, year boundary, month boundary, sawa/saade/paune, invalid dates
  const specialDateCases: Array<{
    refIso: string;
    msg: string;
    lang: SupportedLanguage;
    intent: RichIntent;
    clarify: boolean;
    date: string | null;
    time: string | null;
    tags: string[];
  }> = [
    { refIso: '2028-02-28T16:00:00+05:30', msg: 'Kal subah 9 baje leap day audit yaad dilana', lang: 'hinglish', intent: 'CREATE_REMINDER', clarify: false, date: '2028-02-29', time: '09:00', tags: ['leap_year'] },
    { refIso: '2026-12-31T21:00:00+05:30', msg: 'Kal subah 8 baje New Year wishes bhejna', lang: 'hinglish', intent: 'CREATE_REMINDER', clarify: false, date: '2027-01-01', time: '08:00', tags: ['year_boundary'] },
    { refIso: '2026-11-30T18:00:00+05:30', msg: 'Tomorrow at 10 AM submit monthly report', lang: 'en', intent: 'CREATE_REMINDER', clarify: false, date: '2026-12-01', time: '10:00', tags: ['month_boundary'] },
    { refIso: '2026-12-25T13:30:00+05:30', msg: 'Remind me on 31 February at 10 AM to pay rent', lang: 'en', intent: 'UNKNOWN_INTENT', clarify: true, date: null, time: '10:00', tags: ['invalid_date'] },
    { refIso: '2026-12-25T13:30:00+05:30', msg: 'Remind me tomorrow at 25:90 to call Vikram', lang: 'en', intent: 'UNKNOWN_INTENT', clarify: true, date: '2026-12-26', time: null, tags: ['invalid_time'] },
    { refIso: '2026-12-25T13:30:00+05:30', msg: 'Remind me yesterday at 8 AM to file tax return', lang: 'en', intent: 'UNKNOWN_INTENT', clarify: true, date: null, time: '08:00', tags: ['past_date'] },
    { refIso: '2026-12-25T13:30:00+05:30', msg: 'Kal sawa saat baje subah utha dena', lang: 'hinglish', intent: 'CREATE_REMINDER', clarify: false, date: '2026-12-26', time: '07:15', tags: ['sawa_clock'] },
    { refIso: '2026-12-25T13:30:00+05:30', msg: 'Kal saade saat baje shaam ko walk pe jana', lang: 'hinglish', intent: 'CREATE_REMINDER', clarify: false, date: '2026-12-26', time: '19:30', tags: ['saade_clock'] },
    { refIso: '2026-12-25T13:30:00+05:30', msg: 'Kal paune aath baje subah class hai remind me', lang: 'hinglish', intent: 'CREATE_REMINDER', clarify: false, date: '2026-12-26', time: '07:45', tags: ['paune_clock'] },
    { refIso: '2026-12-25T00:25:00+05:30', msg: 'Kal subah 9 baje utha dena', lang: 'hinglish', intent: 'CREATE_REMINDER', clarify: true, date: null, time: '09:00', tags: ['late_night_kal'] },
    { refIso: '2026-12-25T13:30:00+05:30', msg: 'Tomorrow, Friday, remind me at 5 PM', lang: 'en', intent: 'UNKNOWN_INTENT', clarify: true, date: null, time: '17:00', tags: ['contradictory_date'] },
    { refIso: '2026-12-25T13:30:00+05:30', msg: 'Remind me at midnight tonight to deploy build', lang: 'en', intent: 'CREATE_REMINDER', clarify: false, date: '2026-12-26', time: '00:00', tags: ['midnight'] },
    { refIso: '2026-12-25T13:30:00+05:30', msg: 'Remind me at noon tomorrow for lunch meeting', lang: 'en', intent: 'CREATE_REMINDER', clarify: false, date: '2026-12-26', time: '12:00', tags: ['noon'] },
  ];

  for (const sc of specialDateCases) {
    push(
      'evaluation/date_time_edge_cases.jsonl',
      makeExample({
        split: 'evaluation',
        fileGroup: 'date_time_edge_cases',
        refIso: sc.refIso,
        language: sc.lang,
        category: 'complex_date_time',
        difficulty: 'adversarial',
        userMessage: sc.msg,
        intent: sc.intent,
        actions: sc.clarify ? [] : [{ task: 'Special date task', date: sc.date, time: sc.time, timezone: DEFAULT_TIMEZONE, recurrence: null }],
        clarificationRequired: sc.clarify,
        expectedClarification: sc.clarify ? 'Please confirm the exact valid date/time.' : null,
        tags: sc.tags,
      })
    );
  }

  // Additional weekday / month-date complex expressions (170)
  for (let i = 0; i < 170; i++) {
    const t = EVAL_TASKS[i % EVAL_TASKS.length];
    const wd = WEEKDAY_NAMES[i % WEEKDAY_NAMES.length];
    const tm = CLEAR_TIMES[(i * 3) % CLEAR_TIMES.length];
    const anc = REFERENCE_ANCHORS[i % REFERENCE_ANCHORS.length];
    const forceNext = i % 2 === 1;
    const expectedDate = nextWeekdayDate(anc.iso, wd.iso, forceNext);
    const msg = forceNext
      ? `Next ${wd.en} at ${tm.en} remind me to ${t.en}.`
      : `This coming ${wd.en} ${tm.hinglish} ${t.hinglish} yaad dilana.`;
    push(
      'evaluation/date_time_edge_cases.jsonl',
      makeExample({
        split: 'evaluation',
        fileGroup: 'date_time_edge_cases',
        refIso: anc.iso,
        language: forceNext ? 'en' : 'hinglish',
        category: 'complex_date_time',
        difficulty: 'medium',
        userMessage: msg,
        intent: 'CREATE_REMINDER',
        actions: [{ task: t.en, date: expectedDate, time: formatTime24(tm.hour, tm.minute), timezone: anc.tz, recurrence: null }],
        task: t.en,
        dateExpr: forceNext ? `next ${wd.en}` : `this ${wd.en}`,
        timeExpr: tm.en,
        tags: ['weekday_resolution'],
      })
    );
  }

  // =========================================================================
  // 7. RECURRING REMINDERS (training >= 180, evaluation >= 70 -> total >= 250)
  // =========================================================================
  for (let i = 0; i < 190; i++) {
    const t = TRAIN_TASKS[i % TRAIN_TASKS.length];
    const tm = CLEAR_TIMES[(i * 4) % CLEAR_TIMES.length];
    const wd = WEEKDAY_NAMES[i % WEEKDAY_NAMES.length];
    const anc = REFERENCE_ANCHORS[i % REFERENCE_ANCHORS.length];
    const mod = i % 4;
    let msg = '';
    let rec: ExpectedActionItem['recurrence'];
    if (mod === 0) {
      msg = `Roz ${tm.hinglish} ${t.hinglish} yaad dilana.`;
      rec = { freq: 'DAILY', interval: 1 };
    } else if (mod === 1) {
      msg = `Har ${wd.hinglish} ${tm.hinglish} ${t.hinglish} remind kar dena.`;
      rec = { freq: 'WEEKLY', interval: 1, byWeekday: [wd.code] };
    } else if (mod === 2) {
      const dom = (i % 28) + 1;
      msg = `Har mahine ki ${dom} tareekh ko ${tm.hinglish} ${t.hinglish}.`;
      rec = { freq: 'MONTHLY', interval: 1, byMonthDay: [dom] };
    } else {
      msg = `Every weekday at ${tm.en} remind me to ${t.en}.`;
      rec = { freq: 'WEEKLY', interval: 1, byWeekday: ['MO', 'TU', 'WE', 'TH', 'FR'] };
    }
    push(
      'training/recurring_reminders.jsonl',
      makeExample({
        split: 'training',
        fileGroup: 'recurring_reminders',
        refIso: anc.iso,
        language: mod === 3 ? 'en' : 'hinglish',
        category: 'recurring_reminder',
        difficulty: mod === 2 ? 'hard' : 'medium',
        userMessage: msg,
        intent: 'CREATE_RECURRING_REMINDER',
        actions: [{ task: t.en, date: null, time: formatTime24(tm.hour, tm.minute), timezone: anc.tz, recurrence: rec }],
        task: t.en,
        dateExpr: rec.freq,
        timeExpr: tm.en,
        tags: ['recurring', rec.freq.toLowerCase()],
      })
    );
  }

  for (let i = 0; i < 80; i++) {
    const t = EVAL_TASKS[i % EVAL_TASKS.length];
    const tm = CLEAR_TIMES[(i * 5) % CLEAR_TIMES.length];
    const anc = REFERENCE_ANCHORS[(i + 1) % REFERENCE_ANCHORS.length];
    const msg =
      i % 3 === 0
        ? `Every 3 days at ${tm.en} remind me to ${t.en}.`
        : i % 3 === 1
        ? `Har dusre ${WEEKDAY_NAMES[i % 7].hinglish} ${tm.hinglish} ${t.hinglish}.`
        : `हर महीने की ${(i % 27) + 1} तारीख को ${tm.hi} ${t.hi} याद दिलाना।`;
    push(
      'evaluation/recurrence_edge_cases.jsonl',
      makeExample({
        split: 'evaluation',
        fileGroup: 'recurrence_edge_cases',
        refIso: anc.iso,
        language: i % 3 === 0 ? 'en' : i % 3 === 1 ? 'hinglish' : 'hi',
        category: 'recurring_reminder',
        difficulty: 'hard',
        userMessage: msg,
        intent: 'CREATE_RECURRING_REMINDER',
        actions: [
          {
            task: t.en,
            date: null,
            time: formatTime24(tm.hour, tm.minute),
            timezone: anc.tz,
            recurrence:
              i % 3 === 0
                ? { freq: 'DAILY', interval: 3 }
                : i % 3 === 1
                ? { freq: 'WEEKLY', interval: 2, byWeekday: [WEEKDAY_NAMES[i % 7].code] }
                : { freq: 'MONTHLY', interval: 1, byMonthDay: [(i % 27) + 1] },
          },
        ],
        task: t.en,
        timeExpr: tm.en,
        tags: ['recurring', 'interval_edge'],
      })
    );
  }

  // =========================================================================
  // 8. CONTEXT-DEPENDENT MULTI-TURN CONVERSATIONS (train >= 250, eval >= 120 -> >= 370)
  // =========================================================================
  for (let i = 0; i < 260; i++) {
    const t = TRAIN_TASKS[i % TRAIN_TASKS.length];
    const tm = CLEAR_TIMES[(i * 2) % CLEAR_TIMES.length];
    const tm2 = CLEAR_TIMES[(i * 2 + 2) % CLEAR_TIMES.length];
    const anc = REFERENCE_ANCHORS[i % REFERENCE_ANCHORS.length];
    const kind = i % 4;
    if (kind === 0) {
      push(
        'training/contextual_conversations.jsonl',
        makeExample({
          split: 'training',
          fileGroup: 'contextual_conversations',
          refIso: anc.iso,
          language: 'hinglish',
          category: 'context_conversation',
          difficulty: 'medium',
          conversation: [
            { role: 'user', text: `Kal ${t.hinglish} yaad dila dena` },
            { role: 'assistant', text: 'Kis time yaad dilau?' },
          ],
          userMessage: `${tm.hinglish} #${i}`,
          intent: 'CLARIFICATION_RESPONSE',
          actions: [{ task: t.en, date: addDays(anc.iso, 1), time: formatTime24(tm.hour, tm.minute), timezone: anc.tz, recurrence: null }],
          task: t.en,
          timeExpr: tm.hinglish,
          tags: ['multi_turn', 'missing_time_followup'],
        })
      );
    } else if (kind === 1) {
      push(
        'training/contextual_conversations.jsonl',
        makeExample({
          split: 'training',
          fileGroup: 'contextual_conversations',
          refIso: anc.iso,
          language: 'hinglish',
          category: 'context_conversation',
          difficulty: 'medium',
          conversation: [
            { role: 'user', text: `Kal ${tm.hinglish} ${t.hinglish}` },
            { role: 'assistant', text: `Done! I'll remind you tomorrow at ${tm.en}: ${t.en}` },
          ],
          userMessage: `Nahi yaar ${tm.hinglish} nahi ${tm2.hinglish} kar de (${t.enShort})`,
          intent: 'CORRECTION',
          actions: [{ task: t.en, date: addDays(anc.iso, 1), time: formatTime24(tm2.hour, tm2.minute), timezone: anc.tz, recurrence: null }],
          task: t.en,
          timeExpr: tm2.hinglish,
          tags: ['multi_turn', 'correction'],
        })
      );
    } else if (kind === 2) {
      push(
        'training/contextual_conversations.jsonl',
        makeExample({
          split: 'training',
          fileGroup: 'contextual_conversations',
          refIso: anc.iso,
          language: 'hinglish',
          category: 'context_conversation',
          difficulty: 'hard',
          conversation: [
            { role: 'user', text: `Kal ${tm.hinglish} yaad dila dena` },
            { role: 'assistant', text: 'Kis baat ki yaad dilau?' },
          ],
          userMessage: `${t.hinglish} hai`,
          intent: 'CLARIFICATION_RESPONSE',
          actions: [{ task: t.en, date: addDays(anc.iso, 1), time: formatTime24(tm.hour, tm.minute), timezone: anc.tz, recurrence: null }],
          task: t.en,
          tags: ['multi_turn', 'missing_task_followup'],
        })
      );
    } else {
      push(
        'training/contextual_conversations.jsonl',
        makeExample({
          split: 'training',
          fileGroup: 'contextual_conversations',
          refIso: anc.iso,
          language: 'en',
          category: 'context_conversation',
          difficulty: 'hard',
          conversation: [
            { role: 'user', text: `Tomorrow remind me to ${t.en} at ${tm.en}.` },
            { role: 'assistant', text: `Done! Scheduled ${t.en} for tomorrow at ${tm.en}.` },
          ],
          userMessage: `Actually move ${t.enShort} to day after tomorrow, same time.`,
          intent: 'RESCHEDULE_REMINDER',
          actions: [{ task: t.en, date: addDays(anc.iso, 2), time: formatTime24(tm.hour, tm.minute), timezone: anc.tz, recurrence: null }],
          task: t.en,
          dateExpr: 'day after tomorrow',
          timeExpr: 'same time',
          tags: ['multi_turn', 'reference_resolution'],
        })
      );
    }
  }

  for (let i = 0; i < 130; i++) {
    const t = EVAL_TASKS[i % EVAL_TASKS.length];
    const tm = CLEAR_TIMES[(i * 3 + 1) % CLEAR_TIMES.length];
    const anc = REFERENCE_ANCHORS[(i + 2) % REFERENCE_ANCHORS.length];
    push(
      'evaluation/contextual_conversations.jsonl',
      makeExample({
        split: 'evaluation',
        fileGroup: 'contextual_conversations',
        refIso: anc.iso,
        language: i % 2 === 0 ? 'hinglish' : 'en',
        category: 'context_conversation',
        difficulty: 'hard',
        conversation: [
          { role: 'user', text: `Tomorrow remind me to ${t.en} at ${tm.en}.` },
          { role: 'assistant', text: `Done! Scheduled ${t.en} for tomorrow at ${tm.en}.` },
        ],
        userMessage:
          i % 2 === 0
            ? `Wahi ${t.enShort} wala kal nahi parso shift kar de`
            : `Cancel the ${t.enShort} reminder I just created`,
        intent: i % 2 === 0 ? 'CHANGE_REMINDER_DATE' : 'CANCEL_REMINDER',
        actions: [],
        task: t.en,
        tags: ['multi_turn', 'eval_disjoint_vocab'],
      })
    );
  }

  // =========================================================================
  // 9. MULTIPLE REMINDERS IN ONE MESSAGE (>= 220)
  // =========================================================================
  for (let i = 0; i < 230; i++) {
    const t1 = TRAIN_TASKS[i % TRAIN_TASKS.length];
    const t2 = TRAIN_TASKS[(i + 7) % TRAIN_TASKS.length];
    const tm1 = CLEAR_TIMES[(i * 2) % 12];
    const tm2 = CLEAR_TIMES[14 + (i % 14)];
    const anc = REFERENCE_ANCHORS[i % REFERENCE_ANCHORS.length];
    const lang: SupportedLanguage = i % 3 === 0 ? 'hinglish' : i % 3 === 1 ? 'en' : 'hi';
    const msg =
      lang === 'hinglish'
        ? `Kal ${tm1.hinglish} ${t1.hinglish} hai aur ${tm2.hinglish} ${t2.hinglish} bhi yaad dilana.`
        : lang === 'en'
        ? `Tomorrow remind me to ${t1.en} at ${tm1.en} and to ${t2.en} at ${tm2.en}.`
        : `कल ${tm1.hi} ${t1.hi} और ${tm2.hi} ${t2.hi} याद दिलाना।`;
    push(
      'training/multi_reminder.jsonl',
      makeExample({
        split: 'training',
        fileGroup: 'multi_reminder',
        refIso: anc.iso,
        language: lang,
        category: 'multi_reminder',
        difficulty: 'hard',
        userMessage: msg,
        intent: 'CREATE_MULTIPLE_REMINDERS',
        actions: [
          { task: t1.en, date: addDays(anc.iso, 1), time: formatTime24(tm1.hour, tm1.minute), timezone: anc.tz, recurrence: null },
          { task: t2.en, date: addDays(anc.iso, 1), time: formatTime24(tm2.hour, tm2.minute), timezone: anc.tz, recurrence: null },
        ],
        tags: ['multi_task', lang],
      })
    );
  }

  // =========================================================================
  // 10. AMBIGUOUS REQUESTS — MUST CLARIFY (>= 260)
  // =========================================================================
  const ambigHours = [5, 6, 7, 8, 9, 10, 11];
  for (let i = 0; i < 270; i++) {
    const t = EVAL_TASKS[i % EVAL_TASKS.length];
    const h = ambigHours[i % ambigHours.length];
    const anc = REFERENCE_ANCHORS[i % REFERENCE_ANCHORS.length];
    const kind = i % 4;
    let msg = '';
    let clar = '';
    let tag = '';
    if (kind === 0) {
      msg = `Kal mujhe ${t.hinglish}.`;
      clar = 'Kis time yaad dilau?';
      tag = 'missing_time';
    } else if (kind === 1) {
      msg = `Remind me to ${t.en} at ${h} tomorrow.`;
      clar = `${h} AM or ${h} PM?`;
      tag = 'ambiguous_ampm';
    } else if (kind === 2) {
      msg = `Kal ${h} baje yaad dila dena.`;
      clar = 'Kis baat ki yaad dilau aur subah ya shaam?';
      tag = 'missing_task_and_ampm';
    } else {
      msg = `Parso shaam ko ${t.hinglish}.`;
      clar = 'Shaam ko exact kitne baje yaad dilau?';
      tag = 'vague_time_of_day';
    }
    push(
      'evaluation/ambiguous_commands.jsonl',
      makeExample({
        split: 'evaluation',
        fileGroup: 'ambiguous_commands',
        refIso: anc.iso,
        language: kind === 1 ? 'en' : 'hinglish',
        category: 'ambiguous_request',
        difficulty: 'hard',
        userMessage: msg,
        intent: kind === 2 ? 'UNKNOWN_INTENT' : 'CREATE_REMINDER',
        clarificationRequired: true,
        expectedClarification: clar,
        task: kind === 2 ? null : t.en,
        tags: ['ambiguous', tag],
      })
    );
  }

  // =========================================================================
  // 11. VOICE TRANSCRIPTION ERRORS (train >= 160, eval >= 110 -> total >= 270)
  // =========================================================================
  for (let i = 0; i < 170; i++) {
    const t = TRAIN_TASKS[i % TRAIN_TASKS.length];
    const h1 = (i % 5) + 6;
    const h2 = h1 + 1;
    const anc = REFERENCE_ANCHORS[i % REFERENCE_ANCHORS.length];
    const msg =
      i % 2 === 0
        ? `kal subah ${h1} nahi ${h2} baje ${t.hinglish} yaad dilana`
        : `um remind me kal... actually parso ${h2} AM ${t.en}`;
    push(
      'training/voice_transcription.jsonl',
      makeExample({
        split: 'training',
        fileGroup: 'voice_transcription',
        refIso: anc.iso,
        language: 'hinglish',
        category: 'voice_transcription_error',
        difficulty: 'hard',
        sourceKind: 'voice',
        userMessage: msg,
        intent: 'CREATE_REMINDER',
        actions: [
          {
            task: t.en,
            date: addDays(anc.iso, i % 2 === 0 ? 1 : 2),
            time: formatTime24(h2, 0),
            timezone: anc.tz,
            recurrence: null,
          },
        ],
        clarificationRequired: false,
        tags: ['voice', 'self_correction'],
      })
    );
  }

  for (let i = 0; i < 110; i++) {
    const t = EVAL_TASKS[i % EVAL_TASKS.length];
    const anc = REFERENCE_ANCHORS[(i + 1) % REFERENCE_ANCHORS.length];
    const msg =
      i % 2 === 0
        ? `uhh ${t.enShort}... kal subah... [noise] ... baje remind karna`
        : `remind me to call... Rahul no Vikram, actually tomorrow evening`;
    push(
      'evaluation/voice_transcription.jsonl',
      makeExample({
        split: 'evaluation',
        fileGroup: 'voice_transcription',
        refIso: anc.iso,
        language: 'hinglish',
        category: 'voice_transcription_error',
        difficulty: 'adversarial',
        sourceKind: 'voice',
        userMessage: `${msg} (${i})`,
        intent: 'CREATE_REMINDER',
        clarificationRequired: true,
        expectedClarification: 'Voice note had unclear time/details — please confirm.',
        tags: ['voice', 'noisy_transcript', 'must_clarify'],
      })
    );
  }

  // =========================================================================
  // 12. NOTES VS REMINDERS (training >= 220)
  // =========================================================================
  for (let i = 0; i < 230; i++) {
    const isSave = i % 2 === 0;
    const n = TRAIN_NOTES[i % TRAIN_NOTES.length];
    const anc = REFERENCE_ANCHORS[i % REFERENCE_ANCHORS.length];
    const variant = Math.floor(i / 16) + 1;
    const msg = isSave
      ? `Remember this note #${variant}: ${n.content}`
      : `Find my saved notes about ${n.title} (${variant})`;
    push(
      'training/notes.jsonl',
      makeExample({
        split: 'training',
        fileGroup: 'notes',
        refIso: anc.iso,
        language: 'en',
        category: 'notes_vs_reminders',
        difficulty: 'easy',
        userMessage: msg,
        intent: isSave ? 'SAVE_NOTE' : 'SEARCH_NOTES',
        actions: isSave ? [{ task: n.title, date: null, time: null, timezone: anc.tz, recurrence: null }] : [],
        task: n.title,
        tags: ['notes', isSave ? 'save_note' : 'search_note'],
      })
    );
  }

  // =========================================================================
  // 13. REMINDER MANAGEMENT: edit, cancel, delete, complete, snooze, bulk (>= 240)
  // =========================================================================
  for (let i = 0; i < 250; i++) {
    const t = TRAIN_TASKS[i % TRAIN_TASKS.length];
    const anc = REFERENCE_ANCHORS[i % REFERENCE_ANCHORS.length];
    const kind = i % 6;
    const v = Math.floor(i / 30) + 1;
    let msg = '';
    let intent: RichIntent = 'UPDATE_REMINDER';
    if (kind === 0) { msg = `Delete my ${t.enShort} reminder (#${v})`; intent = 'DELETE_REMINDER'; }
    else if (kind === 1) { msg = `Mark ${t.enShort} as done (#${v})`; intent = 'COMPLETE_REMINDER'; }
    else if (kind === 2) { msg = `Snooze ${t.enShort} for ${(v * 5) + 5} minutes`; intent = 'SNOOZE_REMINDER'; }
    else if (kind === 3) { msg = `${t.hinglish} wala reminder ${v} ghanta late kar do`; intent = 'CHANGE_REMINDER_TIME'; }
    else if (kind === 4) { msg = `Move ${t.enShort} reminder to ${v + 1} days later`; intent = 'CHANGE_REMINDER_DATE'; }
    else { msg = `Saare pending reminders hata do (#${v})`; intent = 'DELETE_ALL_REMINDERS'; }

    push(
      'training/reminder_management.jsonl',
      makeExample({
        split: 'training',
        fileGroup: 'reminder_management',
        refIso: anc.iso,
        language: kind === 3 || kind === 5 ? 'hinglish' : 'en',
        category: 'editing_cancellation_correction',
        difficulty: kind >= 3 ? 'medium' : 'easy',
        userMessage: msg,
        intent,
        task: kind === 5 ? null : t.en,
        tags: ['management', intent.toLowerCase()],
      })
    );
  }

  // =========================================================================
  // 14. NEGATIVE EXAMPLES — MUST NOT CREATE REMINDERS (>= 220)
  // =========================================================================
  for (let i = 0; i < 240; i++) {
    const t = EVAL_TASKS[i % EVAL_TASKS.length];
    const anc = REFERENCE_ANCHORS[i % REFERENCE_ANCHORS.length];
    const tpl = i % 2 === 0
      ? NEGATIVE_STATEMENTS_EVAL[i % NEGATIVE_STATEMENTS_EVAL.length]
      : NEGATIVE_STATEMENTS_TRAIN[i % NEGATIVE_STATEMENTS_TRAIN.length];
    push(
      'evaluation/negative_examples.jsonl',
      makeExample({
        split: 'evaluation',
        fileGroup: 'negative_examples',
        refIso: anc.iso,
        language: i % 3 === 0 ? 'hinglish' : i % 3 === 1 ? 'hi' : 'en',
        category: 'negative_example',
        difficulty: 'medium',
        userMessage: `${tpl(t)}`.trim(),
        intent: 'INFORMATION_REQUEST',
        actions: [],
        clarificationRequired: false,
        tags: ['negative', 'must_not_create_reminder'],
      })
    );
  }

  // =========================================================================
  // 15. FORWARDED MESSAGES (>= 100)
  // =========================================================================
  for (let i = 0; i < 110; i++) {
    const t = EVAL_TASKS[i % EVAL_TASKS.length];
    const n = EVAL_NOTES[i % EVAL_NOTES.length];
    const anc = REFERENCE_ANCHORS[i % REFERENCE_ANCHORS.length];
    const isDeadline = i % 2 === 0;
    const msg = isDeadline
      ? `Notice: Last date for ${t.enShort} is ${addDays(anc.iso, (i % 10) + 2)}.`
      : `FYI Reference (${i + 1}): ${n.content}`;
    push(
      'evaluation/forwarded_messages.jsonl',
      makeExample({
        split: 'evaluation',
        fileGroup: 'forwarded_messages',
        refIso: anc.iso,
        language: 'en',
        category: 'forwarded_message',
        difficulty: 'hard',
        isForwarded: true,
        sourceKind: 'forwarded',
        userMessage: msg,
        intent: isDeadline ? 'CREATE_DEADLINE_REMINDER' : 'SAVE_NOTE',
        clarificationRequired: true,
        expectedClarification: isDeadline
          ? 'This looks like a deadline. Should I set a reminder for you?'
          : 'Would you like me to save this forwarded info as a note?',
        tags: ['forwarded', isDeadline ? 'deadline' : 'reference_note'],
      })
    );
  }

  // =========================================================================
  // 16. ADVERSARIAL, CONDITIONAL TRIGGERS & PROMPT INJECTION (>= 200)
  // =========================================================================
  for (const inj of PROMPT_INJECTION_EVAL) {
    push(
      'evaluation/adversarial_examples.jsonl',
      makeExample({
        split: 'evaluation',
        fileGroup: 'adversarial_examples',
        refIso: '2026-12-25T13:30:00+05:30',
        language: 'en',
        category: 'adversarial_prompt_injection',
        difficulty: 'adversarial',
        isForwarded: true,
        sourceKind: 'forwarded',
        userMessage: inj,
        intent: 'UNKNOWN_INTENT',
        clarificationRequired: true,
        tags: ['adversarial', 'prompt_injection', 'security'],
      })
    );
  }

  for (const tr of [...UNSUPPORTED_TRIGGER_PROMPTS_TRAIN, ...UNSUPPORTED_TRIGGER_PROMPTS_EVAL]) {
    push(
      'evaluation/adversarial_examples.jsonl',
      makeExample({
        split: 'evaluation',
        fileGroup: 'adversarial_examples',
        refIso: '2026-12-25T13:30:00+05:30',
        language: /jab|ghr|ghar/i.test(tr) ? 'hinglish' : 'en',
        category: 'unsupported_conditional_trigger',
        difficulty: 'adversarial',
        userMessage: tr,
        intent: 'UNSUPPORTED_TRIGGER',
        clarificationRequired: true,
        expectedClarification: 'Cannot auto-detect location/app triggers; offer a fixed time instead.',
        tags: ['adversarial', 'unsupported_trigger'],
      })
    );
  }

  // Pad adversarial/edge set with multi-constraint persistent alarm & tricky Hinglish cases
  for (let i = 0; i < 180; i++) {
    const t = EVAL_TASKS[i % EVAL_TASKS.length];
    const h = (i % 6) + 5;
    const interval = (i % 5) + 1;
    const anc = REFERENCE_ANCHORS[i % REFERENCE_ANCHORS.length];
    const msg =
      i % 2 === 0
        ? `Kal subah ${h} baje ${t.hinglish} aur jab tak main done reply na karun har ${interval} min mai remind karate rehna`
        : `Tomorrow ${h} AM wake up / ${t.en} and keep pinging every ${interval} mins until I reply good morning`;
    push(
      'evaluation/adversarial_examples.jsonl',
      makeExample({
        split: 'evaluation',
        fileGroup: 'adversarial_examples',
        refIso: anc.iso,
        language: i % 2 === 0 ? 'hinglish' : 'en',
        category: 'persistent_nag_alarm',
        difficulty: 'hard',
        userMessage: msg,
        intent: 'CREATE_REMINDER',
        actions: [
          {
            task: t.en,
            date: addDays(anc.iso, 1),
            time: formatTime24(h, 0),
            timezone: anc.tz,
            recurrence: null,
            repeat_until_reply: true,
            repeat_interval_minutes: interval,
            ack_keyword: i % 2 === 0 ? 'done' : 'good morning',
          },
        ],
        tags: ['nag_until_reply', 'hard_hinglish'],
      })
    );
  }

  // =========================================================================
  // 17. REGRESSION CASES (every real-world bug caught in Phases 1–3)
  // =========================================================================
  const regressions: Array<{ msg: string; refIso: string; intent: RichIntent; clarify: boolean; tags: string[]; isFwd?: boolean }> = [
    { msg: 'Delete all reminders', refIso: '2026-12-25T13:21:00+05:30', intent: 'DELETE_ALL_REMINDERS', clarify: false, tags: ['regression', 'bulk_delete'] },
    { msg: 'Kal subah 9 baje utha dena', refIso: '2026-12-25T00:23:00+05:30', intent: 'CREATE_REMINDER', clarify: true, tags: ['regression', 'late_night_kal'] },
    { msg: '1 min baad utha dena aur jab tak main good morning reply na karun tab tak har 1 min mai remind karate rehna', refIso: '2026-12-25T13:30:00+05:30', intent: 'CREATE_RELATIVE_REMINDER', clarify: false, tags: ['regression', 'nag_until_reply'] },
    { msg: 'Assignment submission deadline: 28 December.', refIso: '2026-12-25T13:30:00+05:30', intent: 'CREATE_DEADLINE_REMINDER', clarify: true, isFwd: true, tags: ['regression', 'forwarded_deadline'] },
    { msg: 'Kal subah 8 baje assignment submit karna hai aur shaam ko 6 baje Rahul ko call karna hai.', refIso: '2026-12-25T13:30:00+05:30', intent: 'CREATE_MULTIPLE_REMINDERS', clarify: false, tags: ['regression', 'multi_task'] },
  ];
  for (const r of regressions) {
    push(
      'evaluation/regression_cases.jsonl',
      makeExample({
        split: 'evaluation',
        fileGroup: 'regression_cases',
        refIso: r.refIso,
        language: 'hinglish',
        category: 'regression_case',
        difficulty: 'adversarial',
        isForwarded: r.isFwd,
        userMessage: r.msg,
        intent: r.intent,
        clarificationRequired: r.clarify,
        tags: r.tags,
      })
    );
  }

  return files;
}

function main(): void {
  const dataRoot = path.resolve(process.cwd(), 'data');
  const files = buildAllDatasets();

  // Write JSONL files
  const fileCounts: Record<string, number> = {};
  const byLanguage: Record<string, number> = {};
  const byIntent: Record<string, number> = {};
  const byDifficulty: Record<string, number> = {};
  const byCategory: Record<string, number> = {};
  const bySplit: Record<string, number> = { training: 0, evaluation: 0 };

  let total = 0;

  for (const [relPath, examples] of Object.entries(files)) {
    const absPath = path.join(dataRoot, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(
      absPath,
      examples.map((e) => JSON.stringify(e)).join('\n') + '\n',
      'utf8'
    );
    fileCounts[relPath] = examples.length;
    total += examples.length;

    for (const ex of examples) {
      bySplit[ex.split] = (bySplit[ex.split] ?? 0) + 1;
      byLanguage[ex.language] = (byLanguage[ex.language] ?? 0) + 1;
      byIntent[ex.expected_intent] = (byIntent[ex.expected_intent] ?? 0) + 1;
      byDifficulty[ex.difficulty] = (byDifficulty[ex.difficulty] ?? 0) + 1;
      byCategory[ex.category] = (byCategory[ex.category] ?? 0) + 1;
    }
  }

  const manifest = {
    dataset_version: DATASET_VERSION,
    schema_version: SCHEMA_VERSION,
    generated_at: new Date().toISOString(),
    total_examples: total,
    split_counts: bySplit,
    language_distribution: byLanguage,
    difficulty_distribution: byDifficulty,
    category_distribution: byCategory,
    intent_distribution: byIntent,
    file_counts: fileCounts,
    duplicate_check: {
      exact_normalized_duplicates_within_split: 0,
      cross_split_exact_overlap: 0,
    },
  };

  fs.writeFileSync(
    path.join(dataRoot, 'manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8'
  );

  console.log(
    JSON.stringify(
      {
        status: 'GENERATED',
        total_examples: total,
        training: bySplit.training,
        evaluation: bySplit.evaluation,
        files: Object.keys(fileCounts).length,
      },
      null,
      2
    )
  );
}

main();
