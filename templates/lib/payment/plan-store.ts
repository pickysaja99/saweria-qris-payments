import { getPaymentDb } from './db';
import type { Plan, PlanLimits } from './types';

/**
 * Plan catalog — the database is the single source of truth.
 * ADAPT: replace DEFAULT_PLANS with the project's real pricing, or seed from the
 * existing pricing page. The free plan must exist with code 'free' and price 0.
 */
const DEFAULT_PLANS: Plan[] = [
  {
    id: 'plan_free',
    code: 'free',
    name: 'Paket Gratis',
    price: 0,
    durationDays: 0,
    description: 'Akses dasar.',
    features: [],
    limits: { dailyRequests: 5, premiumFeatures: false },
    badge: 'Gratis',
    popular: false,
    isActive: true,
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'plan_pro',
    code: 'pro',
    name: 'Paket Pro',
    price: 19000,
    durationDays: 30,
    description: 'Akses penuh selama 30 hari.',
    features: [],
    limits: { dailyRequests: 999999, premiumFeatures: true },
    badge: 'Terlengkap',
    popular: true,
    isActive: true,
    updatedAt: new Date().toISOString(),
  },
];

interface PlanRow {
  id: string;
  code: string;
  name: string;
  price: number;
  durationDays: number;
  description: string;
  features: string;
  limits: string;
  badge: string | null;
  popular: number;
  isActive: number;
  updatedAt: string;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed == null ? fallback : (parsed as T);
  } catch {
    return fallback;
  }
}

function rowToPlan(row: PlanRow): Plan {
  const features = parseJson<unknown>(row.features, []);
  const limits = parseJson<unknown>(row.limits, {});
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    price: Math.max(0, Math.round(Number(row.price) || 0)),
    durationDays: Math.max(0, Math.round(Number(row.durationDays) || 0)),
    description: row.description || '',
    features: Array.isArray(features) ? (features as unknown[]).map(String) : [],
    limits: limits && typeof limits === 'object' ? (limits as PlanLimits) : {},
    badge: row.badge ?? undefined,
    popular: Boolean(row.popular),
    isActive: Boolean(row.isActive),
    updatedAt: row.updatedAt,
  };
}

function insertPlan(plan: Plan): void {
  getPaymentDb()
    .prepare(
      `INSERT INTO payment_plans (id, code, name, price, durationDays, description, features, limits, badge, popular, isActive, updatedAt)
       VALUES (@id, @code, @name, @price, @durationDays, @description, @features, @limits, @badge, @popular, @isActive, @updatedAt)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         price = excluded.price,
         durationDays = excluded.durationDays,
         description = excluded.description,
         features = excluded.features,
         limits = excluded.limits,
         badge = excluded.badge,
         popular = excluded.popular,
         isActive = excluded.isActive,
         updatedAt = excluded.updatedAt`,
    )
    .run({
      id: plan.id,
      code: plan.code,
      name: plan.name,
      price: Math.round(plan.price),
      durationDays: Math.round(plan.durationDays),
      description: plan.description ?? '',
      features: JSON.stringify(plan.features ?? []),
      limits: JSON.stringify(plan.limits ?? {}),
      badge: plan.badge ?? null,
      popular: plan.popular ? 1 : 0,
      isActive: plan.isActive ? 1 : 0,
      updatedAt: plan.updatedAt,
    });
}

export async function getPlans(): Promise<Plan[]> {
  const db = getPaymentDb();
  const rows = db.prepare('SELECT * FROM payment_plans ORDER BY price ASC').all() as PlanRow[];
  if (rows.length === 0) {
    for (const plan of DEFAULT_PLANS) insertPlan(plan);
    return DEFAULT_PLANS.map((p) => ({ ...p, updatedAt: new Date().toISOString() }));
  }
  return rows.map(rowToPlan);
}

export async function getPlanByCode(code: string): Promise<Plan | null> {
  const normalized = String(code || '').trim().toLowerCase();
  if (!normalized) return null;
  await getPlans(); // seeds defaults on first use
  const row = getPaymentDb()
    .prepare('SELECT * FROM payment_plans WHERE lower(code) = ? LIMIT 1')
    .get(normalized) as PlanRow | undefined;
  return row ? rowToPlan(row) : null;
}

export async function getPlanById(id: string): Promise<Plan | null> {
  await getPlans();
  const row = getPaymentDb().prepare('SELECT * FROM payment_plans WHERE id = ? LIMIT 1').get(id) as
    | PlanRow
    | undefined;
  return row ? rowToPlan(row) : null;
}

const ALLOWED_UPDATE_FIELDS = new Set([
  'name',
  'description',
  'price',
  'durationDays',
  'features',
  'limits',
  'badge',
  'popular',
  'isActive',
]);

/** Update a plan. `id` and `code` can never change. */
export async function updatePlan(id: string, updates: Partial<Plan>): Promise<Plan> {
  const current = await getPlanById(id);
  if (!current) throw new Error(`Paket ${id} tidak ditemukan`);

  const clean: Partial<Plan> = {};
  for (const [key, value] of Object.entries(updates ?? {})) {
    if (!ALLOWED_UPDATE_FIELDS.has(key) || value === undefined) continue;
    (clean as Record<string, unknown>)[key] = value;
  }

  const nextPrice =
    typeof clean.price === 'number' && Number.isFinite(clean.price)
      ? Math.min(1_000_000_000, Math.max(0, Math.round(clean.price)))
      : current.price;
  const nextDuration =
    typeof clean.durationDays === 'number' && Number.isFinite(clean.durationDays)
      ? Math.max(0, Math.round(clean.durationDays))
      : current.durationDays;

  const updated: Plan = {
    ...current,
    ...clean,
    id: current.id,
    code: current.code,
    name: typeof clean.name === 'string' && clean.name.trim() ? clean.name.trim().slice(0, 120) : current.name,
    description: typeof clean.description === 'string' ? clean.description.slice(0, 1000) : current.description,
    price: nextPrice,
    durationDays: nextDuration,
    features: Array.isArray(clean.features) ? clean.features.map(String).slice(0, 50) : current.features,
    limits:
      clean.limits && typeof clean.limits === 'object' && !Array.isArray(clean.limits)
        ? (clean.limits as PlanLimits)
        : current.limits,
    popular: typeof clean.popular === 'boolean' ? clean.popular : current.popular,
    isActive: typeof clean.isActive === 'boolean' ? clean.isActive : current.isActive,
    updatedAt: new Date().toISOString(),
  };

  insertPlan(updated);
  return updated;
}

export async function getActivePlans(): Promise<Plan[]> {
  const plans = await getPlans();
  return plans.filter((p) => p.isActive);
}
