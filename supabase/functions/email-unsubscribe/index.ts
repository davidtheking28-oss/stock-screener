import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { isUuid } from '../_shared/email_consent.ts';

const SB_URL = Deno.env.get('SUPABASE_URL') || '';
const SB_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const BACK = 'https://davidtheking28-oss.github.io/stock-screener/';

async function withdraw(token: string): Promise<boolean> {
  const now = new Date().toISOString();
  const r = await fetch(`${SB_URL}/rest/v1/screener_email_consent?unsub_token=eq.${token}`, {
    method: 'PATCH',
    headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify({ opted_in: false, withdrawn_at: now, updated_at: now }),
  });
  if (!r.ok) return false;
  return ((await r.json()) as unknown[]).length > 0;
}

Deno.serve(async (req: Request) => {
  const token = new URL(req.url).searchParams.get('t');
  const ok = isUuid(token) && await withdraw(token);
  if (req.method === 'POST') {
    return new Response(JSON.stringify({ ok }), { status: ok ? 200 : 400, headers: { 'Content-Type': 'application/json' } });
  }
  return new Response(null, { status: 302, headers: { Location: BACK + (ok ? '?unsub=ok' : '?unsub=error') } });
});
