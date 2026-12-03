import { cookies } from 'next/headers';
import { ADMIN_COOKIE, isAdminSession } from './auth';

/** Pages: is this request from a logged-in admin (session cookie)? */
export async function hasAdminSession(): Promise<boolean> {
  return isAdminSession((await cookies()).get(ADMIN_COOKIE)?.value);
}
