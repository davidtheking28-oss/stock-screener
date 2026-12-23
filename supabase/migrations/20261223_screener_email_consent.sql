create table if not exists public.screener_email_consent (
  user_id uuid primary key references auth.users(id) on delete cascade,
  opted_in boolean not null default false,
  consented_at timestamptz,
  withdrawn_at timestamptz,
  method text,
  consent_text text,
  unsub_token uuid not null default gen_random_uuid() unique,
  updated_at timestamptz not null default now()
);

alter table public.screener_email_consent enable row level security;

create policy screener_email_consent_select on public.screener_email_consent
  for select to authenticated using (auth.uid() = user_id);
create policy screener_email_consent_insert on public.screener_email_consent
  for insert to authenticated with check (auth.uid() = user_id);
create policy screener_email_consent_update on public.screener_email_consent
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

create or replace function public.screener_email_consent_stamp() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.opted_in and (tg_op = 'INSERT' or not old.opted_in) then
    new.consented_at := now();
    new.withdrawn_at := null;
  elsif not new.opted_in and (tg_op = 'INSERT' or old.opted_in) then
    new.withdrawn_at := case when tg_op = 'INSERT' then null else now() end;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger screener_email_consent_stamp
  before insert or update on public.screener_email_consent
  for each row execute function public.screener_email_consent_stamp();
