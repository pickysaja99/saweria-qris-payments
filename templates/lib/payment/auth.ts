import type { PaymentSession } from './types';

/**
 * ADAPT: this is the ONLY auth file you need to change.
 *
 * Return the logged-in user from the project's existing session layer:
 * - userId: stable unique id (DB user id), NOT username/email
 * - name / email: for display and as the Saweria donor contact
 * - isAdmin: from the server-side role/admin check; never from request data
 * Return null when there is no valid session.
 *
 * Example (Next.js App Router) — replace the commented body with your project's
 * real session helper:
 *
 *   import { cookies } from 'next/headers';
 *   import { verifySession, SESSION_COOKIE } from '@/lib/auth/session';
 *   import { isUserAdmin, getUsers } from '@/lib/auth/user-store';
 *
 *   const token = (await cookies()).get(SESSION_COOKIE)?.value;
 *   const session = await verifySession(token);
 *   if (!session) return null;
 *   const users = await getUsers();
 *   const user = users.find((u) => u.id === session.sub);
 *   return {
 *     userId: session.sub,
 *     name: user?.name || session.name || session.username || '',
 *     email: user?.email || '',
 *     isAdmin: session.sub === 'env-admin' || isUserAdmin(user),
 *   };
 */
export async function getPaymentSession(_request: Request): Promise<PaymentSession | null> {
  throw new Error(
    'ADAPT auth.ts: implement getPaymentSession() with the project auth layer before using payment routes.',
  );
}
