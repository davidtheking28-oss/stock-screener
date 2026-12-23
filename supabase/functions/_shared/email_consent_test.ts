import { selectRecipients, unsubscribeUrl, isUuid } from './email_consent.ts';

const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '22222222-2222-4222-8222-222222222222';
const users = [
  { id: 'a', email: 'a@example.com' },
  { id: 'b', email: 'b@example.com' },
  { id: 'c', email: 'c@example.com' },
];

function assert(c: boolean, m: string) { if (!c) throw new Error(m); }

Deno.test('a user with no consent row gets nothing', () => {
  assert(selectRecipients(users, []).length === 0, 'no rows must mean no recipients');
});

Deno.test('opted_in false, null or missing is never mailed', () => {
  const r = selectRecipients(users, [
    { user_id: 'a', opted_in: false, unsub_token: T1 },
    { user_id: 'b', opted_in: null, unsub_token: T2 },
  ]);
  assert(r.length === 0, 'only an explicit true counts');
});

Deno.test('only the consenting user is mailed, with that user own token', () => {
  const r = selectRecipients(users, [
    { user_id: 'a', opted_in: true, unsub_token: T1 },
    { user_id: 'b', opted_in: false, unsub_token: T2 },
  ]);
  assert(r.length === 1 && r[0].id === 'a' && r[0].token === T1, 'wrong recipient set');
});

Deno.test('consent without a valid token cannot be mailed (no unsubscribe link possible)', () => {
  const r = selectRecipients(users, [{ user_id: 'a', opted_in: true, unsub_token: 'nope' }]);
  assert(r.length === 0, 'a mail without a working unsubscribe link must not go out');
});

Deno.test('a consent row for a user that no longer exists is ignored', () => {
  const r = selectRecipients(users, [{ user_id: 'zzz', opted_in: true, unsub_token: T1 }]);
  assert(r.length === 0, 'unknown user');
});

Deno.test('unsubscribe url carries the token and tokens are validated', () => {
  assert(unsubscribeUrl('https://x.supabase.co', T1) === `https://x.supabase.co/functions/v1/email-unsubscribe?t=${T1}`, 'url');
  assert(isUuid(T1) && !isUuid("1' or '1'='1") && !isUuid(null), 'uuid check');
});

Deno.test('daily-scan mails only through selectRecipients and every message carries unsubscribe', async () => {
  const src = await Deno.readTextFile(new URL('../daily-scan/index.ts', import.meta.url));
  assert(src.includes('selectRecipients(allUsers'), 'sendEmails must filter recipients by consent');
  assert(!src.includes('screenerUserIds'), 'a screener footprint must not be treated as consent');
  assert(src.includes("'List-Unsubscribe'") && src.includes('unsubscribeUrl(SB_URL, u.token)'), 'unsubscribe header and link required');
});
