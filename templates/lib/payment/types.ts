export type PlanCode = string; // e.g. 'free' | 'basic' | 'pro' | 'pro_annual'

export interface PlanLimits {
  [key: string]: number | boolean;
}

export interface Plan {
  id: string;
  code: PlanCode;
  name: string;
  price: number; // integer rupiah
  durationDays: number; // 0 = lifetime / free
  description: string;
  features: string[];
  limits: PlanLimits;
  badge?: string;
  popular?: boolean;
  isActive: boolean;
  updatedAt: string;
}

export type TransactionStatus = 'pending' | 'paid' | 'expired' | 'failed' | 'cancelled';

export interface Transaction {
  id: string; // internal id: trx_...
  transactionId: string; // Saweria donation id
  userId: string;
  userName: string;
  userEmail: string;
  planId: string;
  planCode: PlanCode;
  planName: string;
  originalAmount: number; // base price charged for this order (rupiah)
  finalAmount: number; // exact amount encoded in the QR (includes Saweria's 3-digit suffix)
  qrString: string;
  qrImagePath?: string;
  status: TransactionStatus;
  createdAt: string; // ISO 8601 UTC
  expiresAt: string; // ISO 8601 UTC
  paidAt?: string;
  activatedAt?: string;
  failureReason?: string;
  metadata?: Record<string, unknown>;
}

export type SubscriptionStatus = 'active' | 'expired' | 'cancelled';

export interface Subscription {
  id: string;
  userId: string;
  planId: string;
  planCode: PlanCode;
  status: SubscriptionStatus;
  startDate: string;
  endDate: string | null;
  lastTransactionId: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserSubscriptionSummary {
  subscription: Subscription;
  plan: Plan;
  isPro: boolean;
  isBasic: boolean;
  isFree: boolean;
  isExpired: boolean;
  daysRemaining: number;
  limits: PlanLimits;
}

export interface PaymentSession {
  userId: string; // stable unique user id
  name: string;
  email: string;
  isAdmin: boolean;
}
