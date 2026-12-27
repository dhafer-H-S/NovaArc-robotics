import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { json } from '@remix-run/cloudflare';
import { getAuthUser } from '~/lib/middleware/auth';
import { execute } from '~/lib/db/client';

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const body = (await request.json().catch(() => ({}))) as { lang?: string };
  const lang = body.lang === 'ar' ? 'ar' : 'en';
  const locale = lang === 'ar' ? 'ar' : 'en-US';

  // persist to DB for authenticated users
  const user = await getAuthUser(request, env, 'api-language');

  if (user) {
    await execute(env.DB, `UPDATE users SET locale = ?, updated_at = datetime('now') WHERE id = ?`, locale, user.id);
  }

  const cookie = [
    `na_lang=${lang}`,
    'Path=/',
    'SameSite=Lax',
    'Max-Age=31536000',
  ].join('; ');

  return json({ ok: true, lang }, { headers: { 'Set-Cookie': cookie } });
}
