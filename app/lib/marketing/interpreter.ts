/**
 * Layer 1 — the Interpreter.
 *
 * Converts a free-form user request ("make content for my whole store",
 * "launch a summer sale", "I just added 5 products") into a structured,
 * validated EXECUTION PLAN. The plan's tasks map directly onto the existing
 * campaign -> job -> Durable Object dispatch pipeline, so no code change is
 * needed to support a new kind of request, only a new plan.
 *
 * The model is creative; the normalizer is the safety net. Every field the
 * model returns is clamped to a real capability (content type, format, scope,
 * video length, language) and the whole thing degrades to a deterministic plan
 * when the model output is unusable. The interpreter therefore ALWAYS yields a
 * valid, executable plan.
 */
import {
  type ContentType,
  type FormatSize,
  type ScopeKind,
  type Schedule,
  CONTENT_TYPES,
  FORMAT_SIZES,
  isContentType,
  isFormatSize,
  normalizeLanguage,
  normalizeDurationRange,
  DEFAULT_LANGUAGE,
} from './types';
import { chatComplete, resolveTextProviders } from '~/lib/.server/llm/providers';

/** Safety ceilings so a single request can never explode the worker pool. */
const MAX_TASKS = 12;
const MAX_ESTIMATED_ASSETS = 500;

export const PLAN_PRIORITIES = ['sequential', 'parallel'] as const;
export type PlanPriority = (typeof PLAN_PRIORITIES)[number];

/** Default format per content type when the model omits or invents one. */
const DEFAULT_FORMAT_BY_TYPE: Record<ContentType, FormatSize> = {
  poster: '1:1',
  video: '9:16',
  animated_post: '1:1',
  story: '9:16',
};

/** A single unit of work in an execution plan. Maps to one campaign expansion. */
export interface PlanTask {
  id: string;
  type: ContentType;
  scopeKind: ScopeKind;

  /** Category id or product id, resolved to a real entity (null for scope=all). */
  scopeRef: string | null;

  /** Human label for the UI ("All products", "Category: Wall Art", "Ali's Triumph"). */
  scopeLabel: string;
  format: FormatSize;
  language: string;
  videoMinSeconds: number | null;
  videoMaxSeconds: number | null;

  /** Creative direction layered on top of the per-product brief. */
  generationPrompt: string;

  /** Checkable conditions used by per-task QA and the supervisor. */
  successCriteria: string[];

  /** How often this task should regenerate (once | daily | weekly). */
  schedule: Schedule;
}

export interface ExecutionPlan {
  goal: string;
  tasks: PlanTask[];
  stopCondition: string;
  estimatedAssets: number;
  priority: PlanPriority;
  maxRetries: number;
}

/**
 * Explicit, user-chosen constraints from the structured composer (content type,
 * size, products, schedule, language, video length). Any field that is set is
 * authoritative and is forced onto every task; unset fields are left to the
 * free-form request / interpreter. This is what makes the structured controls
 * drive the same autonomous engine as a plain-language request.
 */
export interface PlanConstraints {
  contentType?: ContentType | null;
  formatSize?: FormatSize | null;
  scopeKind?: ScopeKind | null;

  /** Real category id or product id for category/single scope. */
  scopeRef?: string | null;
  schedule?: Schedule | null;
  language?: string | null;
  videoMinSeconds?: number | null;
  videoMaxSeconds?: number | null;
}

/** True when at least one constraint dimension is explicitly set. */
export function hasAnyConstraint(c: PlanConstraints | undefined | null): c is PlanConstraints {
  return (
    !!c &&
    (c.contentType != null ||
      c.formatSize != null ||
      c.scopeKind != null ||
      c.schedule != null ||
      (typeof c.language === 'string' && c.language.trim().length > 0) ||
      c.videoMinSeconds != null ||
      c.videoMaxSeconds != null)
  );
}

/** Compact store snapshot fed to the interpreter so it plans against real data. */
export interface StoreProfile {
  storeName: string | null;
  brandTone: string | null;
  defaultLanguage: string;
  productCount: number;
  categories: Array<{ id: string; title: string; productsCount: number }>;
  products: Array<{ id: string; title: string; productType: string | null; price: number | null }>;
}

// ── Small pure helpers ──────────────────────────────────────────────────────

function toNum(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;

  return Number.isFinite(n) ? n : null;
}

function clampInt(v: unknown, lo: number, hi: number, dflt: number): number {
  const n = toNum(v);

  if (n === null) {
    return dflt;
  }

  return Math.max(lo, Math.min(hi, Math.round(n)));
}

function parseJsonLoose(text: string): Record<string, any> | null {
  const match = text?.match(/\{[\s\S]*\}/);

  if (!match) {
    return null;
  }

  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

/**
 * Resolve a free-form name to a real catalogue entity. Tries, in order: exact
 * (case-insensitive) match, substring either direction, then best token
 * overlap. Returns null when nothing plausibly matches.
 */
function fuzzyFind<T extends { id: string; title: string }>(query: string, items: T[]): T | null {
  const q = query.toLowerCase().trim();

  if (!q) {
    return null;
  }

  for (const item of items) {
    if (item.title.toLowerCase() === q) {
      return item;
    }
  }

  for (const item of items) {
    const k = item.title.toLowerCase();

    if (k && (k.includes(q) || q.includes(k))) {
      return item;
    }
  }

  const qt = new Set(q.split(/\s+/).filter(Boolean));
  let best: { score: number; value: T } | null = null;

  for (const item of items) {
    const kt = item.title.toLowerCase().split(/\s+/).filter(Boolean);
    const overlap = kt.filter((t) => qt.has(t)).length;

    if (overlap > 0 && (!best || overlap > best.score)) {
      best = { score: overlap, value: item };
    }
  }

  return best?.value ?? null;
}

function resolveScope(
  rawKind: unknown,
  rawRef: unknown,
  profile: StoreProfile,
): { kind: ScopeKind; ref: string | null; label: string } {
  const kind = typeof rawKind === 'string' ? rawKind.toLowerCase() : 'all';
  const ref = typeof rawRef === 'string' ? rawRef.trim() : '';

  if (kind === 'category' && ref) {
    const match = fuzzyFind(ref, profile.categories);

    if (match) {
      return { kind: 'category', ref: match.id, label: `Category: ${match.title}` };
    }

    return { kind: 'all', ref: null, label: 'All products' };
  }

  if (kind === 'single' && ref) {
    const match = fuzzyFind(ref, profile.products);

    if (match) {
      return { kind: 'single', ref: match.id, label: match.title };
    }

    return { kind: 'all', ref: null, label: 'All products' };
  }

  return { kind: 'all', ref: null, label: 'All products' };
}

function defaultSuccessCriteria(type: ContentType, format: FormatSize, language: string): string[] {
  return [
    'features the real product, not a generic look-alike',
    `respects the ${format} aspect with no cropped subject`,
    `copy written natively in ${language}`,
  ];
}

/** Estimated number of assets a task will produce against the live catalogue. */
function estimateTaskAssets(task: PlanTask, profile: StoreProfile): number {
  if (task.scopeKind === 'single') {
    return 1;
  }

  if (task.scopeKind === 'category') {
    const cat = profile.categories.find((c) => c.id === task.scopeRef);

    return cat ? Math.max(1, cat.productsCount) : Math.max(1, profile.productCount);
  }

  return Math.max(1, profile.productCount);
}

function normalizeTask(raw: any, index: number, profile: StoreProfile): PlanTask | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const type: ContentType = isContentType(raw.type) ? raw.type : 'poster';
  const format: FormatSize = isFormatSize(raw.format) ? raw.format : DEFAULT_FORMAT_BY_TYPE[type];
  const scope = resolveScope(raw?.scope?.kind, raw?.scope?.ref, profile);
  const language = normalizeLanguage(typeof raw.language === 'string' ? raw.language : profile.defaultLanguage);

  let videoMinSeconds: number | null = null;
  let videoMaxSeconds: number | null = null;

  if (type === 'video') {
    const range = normalizeDurationRange(toNum(raw.video_min_seconds), toNum(raw.video_max_seconds));
    videoMinSeconds = range.min;
    videoMaxSeconds = range.max;
  }

  const generationPrompt = typeof raw.generation_prompt === 'string' ? raw.generation_prompt.trim().slice(0, 600) : '';

  const successCriteria = Array.isArray(raw.success_criteria)
    ? raw.success_criteria
        .filter((s: unknown) => typeof s === 'string' && s.trim())
        .map((s: string) => s.trim().slice(0, 160))
        .slice(0, 6)
    : [];

  return {
    id: `task_${index + 1}`,
    type,
    scopeKind: scope.kind,
    scopeRef: scope.ref,
    scopeLabel: scope.label,
    format,
    language,
    videoMinSeconds,
    videoMaxSeconds,
    generationPrompt,
    successCriteria: successCriteria.length ? successCriteria : defaultSuccessCriteria(type, format, language),
    schedule: 'once',
  };
}

function dedupeTasks(tasks: PlanTask[]): PlanTask[] {
  const seen = new Set<string>();
  const out: PlanTask[] = [];

  for (const t of tasks) {
    const key = `${t.type}|${t.format}|${t.scopeKind}|${t.scopeRef ?? ''}|${t.language.toLowerCase()}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    out.push(t);
  }

  return out;
}

/**
 * Deterministic plan used whenever the model is unavailable or its output is
 * unusable: a square poster for every product in the store.
 */
export function fallbackPlan(profile: StoreProfile, rawRequest: string): ExecutionPlan {
  const language = profile.defaultLanguage || DEFAULT_LANGUAGE;
  const estimatedAssets = Math.min(Math.max(1, profile.productCount), MAX_ESTIMATED_ASSETS);

  const task: PlanTask = {
    id: 'task_1',
    type: 'poster',
    scopeKind: 'all',
    scopeRef: null,
    scopeLabel: 'All products',
    format: '1:1',
    language,
    videoMinSeconds: null,
    videoMaxSeconds: null,
    generationPrompt: '',
    successCriteria: defaultSuccessCriteria('poster', '1:1', language),
    schedule: 'once',
  };

  return {
    goal: `Fulfil request: ${rawRequest.trim().slice(0, 200) || 'generate content for the store'}`,
    tasks: [task],
    stopCondition: `A 1:1 poster generated for each of the ${estimatedAssets} products and saved to the vault.`,
    estimatedAssets,
    priority: 'parallel',
    maxRetries: 3,
  };
}

/** Resolve a scope from explicit ids (from the structured composer), not titles. */
function resolveScopeById(
  kind: ScopeKind,
  ref: string | null,
  profile: StoreProfile,
): { kind: ScopeKind; ref: string | null; label: string } {
  if (kind === 'category' && ref) {
    const cat = profile.categories.find((c) => c.id === ref);

    if (cat) {
      return { kind: 'category', ref: cat.id, label: `Category: ${cat.title}` };
    }

    return { kind: 'all', ref: null, label: 'All products' };
  }

  if (kind === 'single' && ref) {
    const prod = profile.products.find((p) => p.id === ref);

    if (prod) {
      return { kind: 'single', ref: prod.id, label: prod.title };
    }

    return { kind: 'all', ref: null, label: 'All products' };
  }

  return { kind: 'all', ref: null, label: 'All products' };
}

/**
 * Force the user's explicit constraints onto every task of a plan. Pure and
 * deterministic. Each set field overrides; unset fields are left untouched. Used
 * to make the structured composer authoritative over a free-form plan (e.g. the
 * user typed "a poster and a video" but chose size 9:16 → both become 9:16).
 */
export function applyConstraints(
  plan: ExecutionPlan,
  constraints: PlanConstraints | undefined | null,
  profile: StoreProfile,
): ExecutionPlan {
  if (!hasAnyConstraint(constraints)) {
    return plan;
  }

  const scope =
    constraints.scopeKind != null
      ? resolveScopeById(constraints.scopeKind, constraints.scopeRef ?? null, profile)
      : null;
  const language =
    typeof constraints.language === 'string' && constraints.language.trim()
      ? normalizeLanguage(constraints.language)
      : null;

  const tasks = plan.tasks.map((t) => {
    const type = constraints.contentType ?? t.type;
    const format = constraints.formatSize ?? t.format;
    const next: PlanTask = {
      ...t,
      type,
      format,
      language: language ?? t.language,
      schedule: constraints.schedule ?? t.schedule,
    };

    if (scope) {
      next.scopeKind = scope.kind;
      next.scopeRef = scope.ref;
      next.scopeLabel = scope.label;
    }

    if (type === 'video') {
      const range = normalizeDurationRange(
        constraints.videoMinSeconds ?? t.videoMinSeconds,
        constraints.videoMaxSeconds ?? t.videoMaxSeconds,
      );
      next.videoMinSeconds = range.min;
      next.videoMaxSeconds = range.max;
    } else {
      next.videoMinSeconds = null;
      next.videoMaxSeconds = null;
    }

    return next;
  });

  const deduped = dedupeTasks(tasks)
    .slice(0, MAX_TASKS)
    .map((t, i) => ({ ...t, id: `task_${i + 1}` }));
  const estimatedAssets = Math.min(
    deduped.reduce((sum, t) => sum + estimateTaskAssets(t, profile), 0),
    MAX_ESTIMATED_ASSETS,
  );

  return { ...plan, tasks: deduped, estimatedAssets };
}

/**
 * Build a plan directly from explicit structured choices, with no free-form
 * request. One task covering exactly what the user selected. Defaults fill any
 * dimension the user left on "Auto".
 */
export function buildConstrainedPlan(
  constraints: PlanConstraints,
  profile: StoreProfile,
  rawRequest: string,
): ExecutionPlan {
  const type: ContentType = constraints.contentType ?? 'poster';
  const format: FormatSize = constraints.formatSize ?? DEFAULT_FORMAT_BY_TYPE[type];
  const scope = resolveScopeById(constraints.scopeKind ?? 'all', constraints.scopeRef ?? null, profile);
  const language =
    typeof constraints.language === 'string' && constraints.language.trim()
      ? normalizeLanguage(constraints.language)
      : profile.defaultLanguage || DEFAULT_LANGUAGE;
  const schedule: Schedule = constraints.schedule ?? 'once';

  let videoMinSeconds: number | null = null;
  let videoMaxSeconds: number | null = null;

  if (type === 'video') {
    const range = normalizeDurationRange(constraints.videoMinSeconds, constraints.videoMaxSeconds);
    videoMinSeconds = range.min;
    videoMaxSeconds = range.max;
  }

  const task: PlanTask = {
    id: 'task_1',
    type,
    scopeKind: scope.kind,
    scopeRef: scope.ref,
    scopeLabel: scope.label,
    format,
    language,
    videoMinSeconds,
    videoMaxSeconds,
    generationPrompt: rawRequest.trim().slice(0, 600),
    successCriteria: defaultSuccessCriteria(type, format, language),
    schedule,
  };

  const estimatedAssets = Math.min(estimateTaskAssets(task, profile), MAX_ESTIMATED_ASSETS);
  const scheduleNote = schedule === 'once' ? '' : ` on a ${schedule} schedule`;
  const durationNote = type === 'video' ? ` (${videoMaxSeconds}s)` : '';

  return {
    goal: rawRequest.trim()
      ? `Fulfil request: ${rawRequest.trim().slice(0, 200)}`
      : `Create ${type}${durationNote} content for ${scope.label} in ${language}${scheduleNote}`,
    tasks: [task],
    stopCondition: `${estimatedAssets} ${type}(s) generated for ${scope.label} and saved to the vault${scheduleNote}.`,
    estimatedAssets,
    priority: 'parallel',
    maxRetries: 3,
  };
}

/**
 * Clamp a raw (possibly model-authored) plan object to real capabilities. Pure
 * and deterministic so it can be unit-tested exhaustively. Always returns a
 * valid, executable plan — falling back when nothing usable survives.
 */
export function normalizePlan(raw: unknown, profile: StoreProfile, rawRequest: string): ExecutionPlan {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const rawTasks = Array.isArray(obj.tasks) ? obj.tasks : [];

  let tasks = rawTasks
    .slice(0, MAX_TASKS * 2)
    .map((t: any, i: number) => normalizeTask(t, i, profile))
    .filter((t: PlanTask | null): t is PlanTask => t !== null);

  tasks = dedupeTasks(tasks)
    .slice(0, MAX_TASKS)
    .map((t, i) => ({ ...t, id: `task_${i + 1}` }));

  if (tasks.length === 0) {
    return fallbackPlan(profile, rawRequest);
  }

  const priority: PlanPriority = obj.priority === 'sequential' ? 'sequential' : 'parallel';
  const maxRetries = clampInt(obj.max_retries, 1, 5, 3);
  const estimatedAssets = Math.min(
    tasks.reduce((sum, t) => sum + estimateTaskAssets(t, profile), 0),
    MAX_ESTIMATED_ASSETS,
  );

  const goal =
    typeof obj.goal === 'string' && obj.goal.trim()
      ? obj.goal.trim().slice(0, 300)
      : `Fulfil request: ${rawRequest.trim().slice(0, 200)}`;

  const stopCondition =
    typeof obj.stop_condition === 'string' && obj.stop_condition.trim()
      ? obj.stop_condition.trim().slice(0, 300)
      : `All ${estimatedAssets} planned assets generated and saved to the vault, or partial completion after ${maxRetries} retries per asset.`;

  return { goal, tasks, stopCondition, estimatedAssets, priority, maxRetries };
}

/** Compact catalogue/brand context the interpreter plans against. */
function buildSystemPrompt(profile: StoreProfile, constraints?: PlanConstraints | null): string {
  const cats =
    profile.categories
      .slice(0, 40)
      .map((c) => `${c.title} (${c.productsCount})`)
      .join(', ') || 'none';
  const sampleProducts =
    profile.products
      .slice(0, 25)
      .map((p) => p.title)
      .join('; ') || 'none';

  const lines = [
    'You are the planning brain of an autonomous marketing content factory.',
    "Convert the user's free-form request into a precise EXECUTION PLAN that downstream workers run unattended.",
    '',
    'CAPABILITIES (never invent others):',
    `- content types: ${CONTENT_TYPES.join(', ')}`,
    `- formats: ${FORMAT_SIZES.join(', ')} (1:1 square, 9:16 vertical/story, 16:9 landscape, 4:5 portrait, a4 print)`,
    '- scope: all (every product), category (one category), single (one product)',
    '- video length: any 2-180 seconds (set video_min_seconds/video_max_seconds; equal values mean an exact length)',
    '- language: any language or dialect',
    '',
    `STORE: ${profile.storeName ?? 'Unknown'} — ${profile.productCount} products, default language ${profile.defaultLanguage}, brand tone ${profile.brandTone ?? 'n/a'}.`,
    `CATEGORIES: ${cats}`,
    `SAMPLE PRODUCTS: ${sampleProducts}`,
    '',
    'Return ONLY minified JSON: {goal, priority, max_retries, stop_condition, tasks:[{type, format, scope:{kind, ref}, language, video_min_seconds, video_max_seconds, generation_prompt, success_criteria}]}.',
    'Rules:',
    '- priority is "sequential" or "parallel"; max_retries is an integer 1-5.',
    '- scope.kind="category": set scope.ref to the EXACT category title from CATEGORIES.',
    '- scope.kind="single": set scope.ref to the EXACT product title (from SAMPLE PRODUCTS or named in the request).',
    '- scope.kind="all": scope.ref is null.',
    '- Set video_min_seconds/video_max_seconds only for type="video"; otherwise null.',
    '- language defaults to the store default unless the user asks for another.',
    '- success_criteria: 2-4 short, checkable statements (e.g. "shows the real product", "headline in French", "9:16 aspect", "subject not cropped").',
    '- Keep tasks minimal: one task per distinct (type, format, scope, language). Never exceed 12 tasks.',
    '- If the request means "everything", prefer ONE scope=all task per requested content type rather than one task per product.',
  ];

  /**
   * Explicit structured choices are non-negotiable — instruct the model to honor
   * them on every task (the normalizer enforces this regardless).
   */
  if (hasAnyConstraint(constraints)) {
    const hard: string[] = [];

    if (constraints.contentType) {
      hard.push(`- EVERY task MUST be content type "${constraints.contentType}".`);
    }

    if (constraints.formatSize) {
      hard.push(`- EVERY task MUST use format "${constraints.formatSize}".`);
    }

    if (constraints.scopeKind) {
      hard.push(
        `- EVERY task MUST target scope "${constraints.scopeKind}" (the user already chose the exact products).`,
      );
    }

    if (typeof constraints.language === 'string' && constraints.language.trim()) {
      hard.push(`- ALL copy MUST be written in "${constraints.language.trim()}".`);
    }

    if (constraints.videoMinSeconds != null || constraints.videoMaxSeconds != null) {
      hard.push(
        `- Videos MUST run ${constraints.videoMinSeconds ?? constraints.videoMaxSeconds}-${constraints.videoMaxSeconds ?? constraints.videoMinSeconds}s.`,
      );
    }

    if (hard.length) {
      lines.push('', 'HARD CONSTRAINTS (the user explicitly chose these — they are non-negotiable):', ...hard);
    }
  }

  return lines.join('\n');
}

/**
 * Interpret a request into an execution plan. Three paths, all returning a valid
 * plan:
 *   - structured only (no free-form text): build the plan deterministically from
 *     the explicit constraints.
 *   - free-form text (+ optional constraints): ask the model, normalize, then
 *     force the constraints onto every task.
 *   - nothing usable / no key: deterministic fallback (or constrained plan).
 * Never throws.
 */
export async function interpretRequest(
  env: Env,
  rawRequest: string,
  profile: StoreProfile,
  constraints?: PlanConstraints | null,
): Promise<{ plan: ExecutionPlan; source: 'llm' | 'fallback' | 'constraints' }> {
  const request = (rawRequest ?? '').trim();

  // no free-form text → plan straight from the structured choices
  if (!request) {
    if (hasAnyConstraint(constraints)) {
      return { plan: buildConstrainedPlan(constraints, profile, ''), source: 'constraints' };
    }

    return { plan: fallbackPlan(profile, 'generate content for the store'), source: 'fallback' };
  }

  if (resolveTextProviders(env).length === 0) {
    const base = hasAnyConstraint(constraints)
      ? buildConstrainedPlan(constraints, profile, request)
      : fallbackPlan(profile, request);

    return { plan: base, source: hasAnyConstraint(constraints) ? 'constraints' : 'fallback' };
  }

  const result = await chatComplete(env, {
    tier: 'reasoning',
    system: buildSystemPrompt(profile, constraints),
    user: request,
    temperature: 0.2,
    maxTokens: 1500,
    jsonMode: true,
  });

  const parsed = result ? parseJsonLoose(result.content) : null;

  if (!parsed) {
    const base = fallbackPlan(profile, request);

    return { plan: applyConstraints(base, constraints, profile), source: 'fallback' };
  }

  const normalized = normalizePlan(parsed, profile, request);

  return { plan: applyConstraints(normalized, constraints, profile), source: 'llm' };
}
