import { Ionicons } from '@expo/vector-icons';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { AdminLoading as Loading } from '@/components/admin/AdminLoading';
import { useAdminQuery } from '@/components/admin/useAdmin';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Body, Button, Card, Empty, Field, H2, Pill, Row, Section, Small } from '@/components/ui';
import { useBusy } from '@/components/useBusy';
import { dayKey, fmtDayYear, relTime } from '@/lib/dates';
import { allReviews, hideReview, listingsToReview, reviewListing, type ListingStatus, type ProListing } from '@/lib/directory';
import { limitTyped } from '@/lib/limits';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

type AdminListing = ProListing & { staffName: string; orgName: string; orgKind?: string };
const STATUS_COLOR: Record<ListingStatus, string> = { pending: colors.sunrise, approved: colors.sage, rejected: colors.coral, paused: colors.muted };
const ORDER: Record<ListingStatus, number> = { pending: 0, rejected: 1, approved: 2, paused: 3 };
const day = (iso: string) => fmtDayYear(dayKey(new Date(iso)));
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The admin's "Directory": every listing to check (licenses with the state board) and approve, and reviews to moderate. */
export function DirectoryAdmin() {
  const { t } = useTranslation('listing');
  const { mode } = useFamily();
  const demo = mode === 'adminDemo';
  const listings = useAdminQuery(() => (demo ? Promise.resolve(null) : listingsToReview()), [demo]);
  const reviews = useAdminQuery(() => (demo ? Promise.resolve(null) : allReviews()), [demo]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ id: string; ok: boolean; text: string } | null>(null);
  const { busy, guard } = useBusy();
  const act = (id: string, fn: () => Promise<void>, done: string, reload: () => Promise<void> | void) =>
    guard(async () => {
      setMsg(null);
      try {
        await fn();
        setMsg({ id, ok: true, text: done });
        setNotes(({ [id]: _, ...rest }) => rest);
      } catch (e) {
        setMsg({ id, ok: false, text: errText(e) });
      }
      await reload();
    });

  if (demo) {
    return (
      <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
        <Body style={{ fontWeight: '800' }}>{t('admin.demoTitle')}</Body>
        <Small style={{ color: colors.ink }}>{t('admin.demoBody')}</Small>
      </Card>
    );
  }
  const names = new Map((listings.data ?? []).map((l) => [l.staffId, `${l.staffName} · ${l.orgName}`]));
  const note = (id: string) => (
    <Field label={t('admin.note')} value={notes[id] ?? ''} onChangeText={(v) => setNotes((x) => ({ ...x, [id]: limitTyped(x[id] ?? '', v, 500) }))} placeholder={t('admin.notePlaceholder')} multiline />
  );
  const feedback = (id: string) => (msg?.id === id ? <Small style={{ color: msg.ok ? colors.sageDeep : colors.coralDeep }}>{msg.text}</Small> : null);

  return (
    <View style={{ gap: space(2.5) }}>
      <Section title={t('admin.listingsTitle')}>
        <Small>{t('admin.listingsIntro')}</Small>
        {!listings.data ? (
          <Loading error={listings.error} reload={listings.reload} />
        ) : !listings.data.length ? (
          <Empty icon="search-outline" title={t('admin.noListings')} body={t('admin.noListingsBody')} />
        ) : (
          [...listings.data]
            .sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.updatedAt.localeCompare(a.updatedAt))
            .map((l) => (
              <ListingCard key={l.id} l={l}>
                {note(l.id)}
                <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                  {l.status !== 'approved' && l.status !== 'paused' ? (
                    <Button small kind="success" icon="checkmark" title={t('admin.approve')} disabled={busy} onPress={() => act(l.id, () => reviewListing(l.id, true, (notes[l.id] ?? '').trim(), l.updatedAt), t('admin.approved'), listings.reload)} />
                  ) : null}
                  {l.status !== 'rejected' ? (
                    <ConfirmButton kind="danger" icon="close" title={t('admin.turnDown')} message={t('admin.turnDownConfirm', { name: l.staffName })} disabled={busy} onConfirm={() => act(l.id, () => reviewListing(l.id, false, (notes[l.id] ?? '').trim(), l.updatedAt), t('admin.turnedDown'), listings.reload)} />
                  ) : null}
                </Row>
                {feedback(l.id)}
              </ListingCard>
            ))
        )}
      </Section>

      <Section title={t('admin.reviewsTitle')}>
        <Card tint={colors.sunriseSoft} style={{ flexDirection: 'row', gap: space(2), alignItems: 'flex-start' }}>
          <Ionicons name="information-circle" size={16} color={colors.sunrise} style={{ marginTop: 2 }} />
          <Small style={{ flex: 1, color: colors.ink }}>{t('admin.hideRule')}</Small>
        </Card>
        {!reviews.data ? (
          <Loading error={reviews.error} reload={reviews.reload} />
        ) : !reviews.data.length ? (
          <Small>{t('admin.noReviews')}</Small>
        ) : (
          reviews.data.map((r) => (
            <Card key={r.id} style={{ gap: space(2), borderColor: r.hidden ? colors.coral : colors.line }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Body style={{ fontWeight: '800', flex: 1 }}>{(r.staffName ? [r.staffName, r.orgName].filter(Boolean).join(' · ') : names.get(r.staffId)) ?? t('admin.unknownPro')}</Body>
                <Small>{relTime(r.createdAt)}</Small>
              </Row>
              <Row style={{ flexWrap: 'wrap', gap: 6 }}>
                <Pill text={t('reviews.stars', { count: r.rating })} color={colors.sunrise} icon="star" />
                <Pill text={r.state ? t('reviews.byState', { name: r.displayName, state: r.state }) : r.displayName} color={colors.bridge} icon="person" />
                {r.hidden ? <Pill text={t('reviews.hidden')} color={colors.coral} icon="eye-off" /> : null}
                {r.reports ? <Pill text={t('admin.reported', { count: r.reports })} color={colors.coral} icon="flag" /> : null}
              </Row>
              {r.body ? <Body>{r.body}</Body> : null}
              {r.reply ? <Small style={{ color: colors.ink }}>{t('admin.reply', { reply: r.reply })}</Small> : null}
              {note(r.id)}
              {r.hidden ? (
                <Button small kind="secondary" icon="eye" title={t('admin.unhide')} disabled={busy} onPress={() => act(r.id, () => hideReview(r.id, false, (notes[r.id] ?? '').trim()), t('admin.unhidden'), reviews.reload)} />
              ) : (
                <ConfirmButton kind="danger" icon="eye-off" title={t('admin.hide')} message={t('admin.hideConfirm')} disabled={busy} onConfirm={() => act(r.id, () => hideReview(r.id, true, (notes[r.id] ?? '').trim()), t('admin.hiddenDone'), reviews.reload)} />
              )}
              {feedback(r.id)}
            </Card>
          ))
        )}
      </Section>
    </View>
  );
}

function ListingCard({ l, children }: { l: AdminListing; children: ReactNode }) {
  const { t } = useTranslation('listing');
  const yes = (b: boolean) => (b ? t('admin.yes') : t('admin.no'));
  const line = (label: string, value: string) => (
    <Small style={{ color: colors.ink }}>
      {t('admin.field', { label, value: value || t('admin.none') })}
    </Small>
  );
  return (
    <Card style={{ gap: space(1.5), borderColor: l.status === 'pending' ? colors.sunrise : colors.line }}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <View style={{ flex: 1, gap: 2 }}>
          <H2 style={{ fontSize: 16 }}>{l.staffName || t('admin.unknownPro')}</H2>
          <Small>{l.orgKind ? `${l.orgName} · ${t(`careTeam:kinds.${l.orgKind}`, { defaultValue: l.orgKind })}` : l.orgName}</Small>
        </View>
        <Pill text={t(`admin.status.${l.status}`)} color={STATUS_COLOR[l.status]} />
      </Row>
      {line(t('admin.roles'), l.roles.map((r) => t(`roles.${r}`)).join(', '))}
      {line(t('admin.credentials'), l.credentials)}
      {line(t('admin.license'), l.licenseNumber ?? '')}
      {line(t('admin.licensedStates'), l.licensedStates.join(', '))}
      {line(t('admin.servesStates'), l.servesStates.join(', '))}
      {line(t('admin.telehealth'), yes(l.telehealth))}
      {line(t('admin.inPerson'), yes(l.inPerson))}
      {line(t('admin.city'), l.city ?? '')}
      {line(t('admin.languages'), l.languages.map((x) => t(`languages.${x}`)).join(', '))}
      {line(t('admin.insurance'), yes(l.insurance))}
      {line(t('admin.feeNote'), l.feeNote ?? '')}
      {line(t('admin.bio'), l.bio)}
      {/* Every save requires the confirmation and stamps it: on a listing waiting for review, its last save is when. */}
      <Small style={{ color: colors.sageDeep }}>{t('admin.noKickbacks', { day: day(l.noKickbacksAt ?? l.updatedAt) })}</Small>
      {l.reviewNote ? <Small style={{ color: colors.ink }}>{t('admin.lastNote', { note: l.reviewNote })}</Small> : null}
      {children}
    </Card>
  );
}
