-- Fix: inside the subqueries, a bare `id` resolved to family_links.id / org_staff.id instead of
-- organizations.id, so families could never read the practices they're connected to.
drop policy if exists org_read on public.organizations;
create policy org_read on public.organizations for select using (
  public.is_org_staff(organizations.id)
  or exists (select 1 from public.family_links l where l.org_id = organizations.id and public.is_family_member(l.family_id))
  or exists (select 1 from public.org_staff s where s.org_id = organizations.id and s.user_id = auth.uid()));
