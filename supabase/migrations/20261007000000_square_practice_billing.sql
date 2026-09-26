-- How practices pay: Solo monthly/quarterly can be an App Store subscription (RevenueCat webhook); every plan
-- can be paid on the web through Square (auto-renewing). These tables are server-only: RLS is on with no policies, so only the service role (edge functions) can use them.

-- One Square subscription per practice.
create table if not exists public.practice_billing (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  source text not null check (source in ('apple', 'square')),
  apple_user_id uuid,
  square_customer_id text,
  square_card_id text,
  square_subscription_id text,
  -- active: renewing · canceling: runs to the end of the paid period · past_due: a renewal failed ·
  -- canceled: ended · manual: paid, but Square couldn't set up renewal (an admin follows up)
  status text not null default 'active' check (status in ('active', 'canceling', 'past_due', 'canceled', 'manual')),
  plan text check (plan in ('solo', 'practice', 'organization')),
  period text check (period in ('monthly', 'quarterly', 'annual')),
  last_payment_at timestamptz,
  note text,
  updated_at timestamptz not null default now()
);
alter table public.practice_billing enable row level security;

-- Each hosted checkout an owner starts. Finalized once Square confirms the first payment.
create table if not exists public.practice_checkouts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  plan text not null check (plan in ('solo', 'practice', 'organization')),
  period text not null check (period in ('monthly', 'quarterly', 'annual')),
  amount_cents integer not null check (amount_cents > 0),
  square_order_id text unique,
  square_payment_link_id text,
  status text not null default 'pending' check (status in ('pending', 'paid')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists practice_checkouts_org on public.practice_checkouts (org_id, created_at desc);
alter table public.practice_checkouts enable row level security;

-- Square catalog subscription-plan variations, one per plan × billing period (created on first use).
create table if not exists public.square_plan_variations (
  plan text not null check (plan in ('solo', 'practice', 'organization')),
  period text not null check (period in ('monthly', 'quarterly', 'annual')),
  amount_cents integer not null,
  variation_id text not null,
  primary key (plan, period)
);
alter table public.square_plan_variations enable row level security;
