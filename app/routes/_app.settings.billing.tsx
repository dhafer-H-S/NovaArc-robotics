import { redirect } from '@remix-run/cloudflare';
export const loader = () => redirect('/settings/subscription');
