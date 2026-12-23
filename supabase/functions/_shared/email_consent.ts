export type ConsentRow = { user_id: string; opted_in: boolean | null; unsub_token: string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID.test(v);
}

export function selectRecipients<U extends { id: string; email: string }>(
  users: U[],
  consents: ConsentRow[],
): (U & { token: string })[] {
  const byUser = new Map<string, string>();
  for (const c of consents) {
    if (c.opted_in === true && isUuid(c.unsub_token)) byUser.set(c.user_id, c.unsub_token);
  }
  const out: (U & { token: string })[] = [];
  for (const u of users) {
    const token = byUser.get(u.id);
    if (token) out.push({ ...u, token });
  }
  return out;
}

export function unsubscribeUrl(supabaseUrl: string, token: string): string {
  return `${supabaseUrl}/functions/v1/email-unsubscribe?t=${encodeURIComponent(token)}`;
}
