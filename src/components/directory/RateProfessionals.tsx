import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ChoicePressable } from '@/components/ChoicePressable';
import { StatePicker } from '@/components/directory/StatePicker';
import { Body, Button, Card, Field, H2, Row, Small } from '@/components/ui';
import { useBusy } from '@/components/useBusy';
import { reviewable, saveReview, type Reviewable, type UsState } from '@/lib/directory';
import { friendlyError } from '@/lib/errors';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

export const REVIEW_MAX = 1000;

/** 1 to 5 stars, each a radio (Space picks one on the web). */
export function Stars({ value, onChange, size = 28 }: { value: number; onChange?: (n: number) => void; size?: number }) {
  const { t } = useTranslation('directory');
  if (!onChange) {
    return (
      <View accessible accessibilityLabel={t('rate.starsA11y', { count: value })} style={{ flexDirection: 'row', gap: 2 }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Ionicons key={n} name={n <= value ? 'star' : 'star-outline'} size={size} color={colors.sunrise} />
        ))}
      </View>
    );
  }
  return (
    <View role="radiogroup" style={{ flexDirection: 'row', gap: 4 }}>
      {[1, 2, 3, 4, 5].map((n) => (
        <ChoicePressable key={n} accessibilityRole="radio" aria-checked={n === value} accessibilityLabel={t('rate.starsA11y', { count: n })} onPress={() => onChange(n)} hitSlop={4}>
          <Ionicons name={n <= value ? 'star' : 'star-outline'} size={size} color={colors.sunrise} />
        </ChoicePressable>
      ))}
    </View>
  );
}

/**
 * "Rate the professionals you work with": the people the server says someone in this family may review now (a helper,
 * connected two weeks or once care ended). orgId: only this practice's; skipOrgIds: leave these practices out (their
 * own page shows them). Nothing at all when there is no one to review.
 */
export function RateProfessionals({ orgId, skipOrgIds = [] }: { orgId?: string; skipOrgIds?: string[] }) {
  const { t } = useTranslation('directory');
  const { state, mode } = useFamily();
  const familyId = state.familyId;
  const live = mode === 'synced' && !!familyId;
  const [rows, setRows] = useState<Reviewable[]>([]);
  const latest = useRef(0);
  const load = async () => {
    if (!live || !familyId) return;
    const n = ++latest.current;
    try {
      const r = await reviewable(familyId);
      if (n === latest.current) setRows(r);
    } catch {
      // Reviews are extra: a failed read shows nothing rather than an error on someone's care page.
    }
  };
  useEffect(() => {
    if (!live) setRows([]);
    else void load();
  }, [live, familyId]); // eslint-disable-line react-hooks/exhaustive-deps

  const mine = rows.filter((r) => (orgId ? r.orgId === orgId : !skipOrgIds.includes(r.orgId)));
  if (!live || mine.length === 0) return null;
  return (
    <Card style={{ gap: space(3) }}>
      <Row>
        <Ionicons name="star" size={18} color={colors.sunrise} />
        <H2 style={{ flex: 1, fontSize: 16 }}>{t('rate.title')}</H2>
      </Row>
      <Small>{t('rate.intro')}</Small>
      {mine.map((r) => (
        <ReviewRow key={r.staffId} row={r} familyId={familyId!} showPractice={!orgId} onSaved={load} />
      ))}
    </Card>
  );
}

function ReviewRow({ row, familyId, showPractice, onSaved }: { row: Reviewable; familyId: string; showPractice: boolean; onSaved: () => Promise<void> }) {
  const { t } = useTranslation('directory');
  const [editing, setEditing] = useState(!row.reviewId);
  const [rating, setRating] = useState(row.rating ?? 0);
  const [body, setBody] = useState(row.body ?? '');
  // An edit keeps the state the review was saved with.
  const [usState, setUsState] = useState<UsState | null>((row.state as UsState | null) ?? null);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const { busy, guard } = useBusy();

  const save = () =>
    guard(async () => {
      setErr(null);
      setSaved(false);
      if (rating < 1 || rating > 5) {
        setErr(t('rate.pickStars'));
        return;
      }
      try {
        await saveReview(familyId, row.staffId, rating, body.trim().slice(0, REVIEW_MAX), usState);
        setSaved(true);
        setEditing(false);
        await onSaved();
      } catch (e) {
        setErr(e instanceof Error ? e.message : friendlyError(null));
      }
    });

  return (
    <View style={{ gap: space(2), paddingTop: space(2), borderTopWidth: 1, borderTopColor: colors.line }}>
      <View>
        <Body style={{ fontWeight: '700' }}>{row.staffName}</Body>
        <Small>{[row.staffTitle, showPractice ? row.orgName : ''].filter(Boolean).join(' · ')}</Small>
      </View>
      {editing ? (
        <>
          <Stars value={rating} onChange={setRating} />
          <Field
            label={t('rate.bodyLabel')}
            value={body}
            onChangeText={(v) => setBody(v.slice(0, REVIEW_MAX))}
            maxLength={REVIEW_MAX}
            multiline
            editable={!busy}
            placeholder={t('rate.bodyPlaceholder')}
          />
          <Small>{t('rate.count', { count: body.length, max: REVIEW_MAX })}</Small>
          <Small style={{ fontWeight: '700', color: colors.ink }}>{t('rate.stateLabel')}</Small>
          <Small>{t('rate.stateWhy')}</Small>
          <StatePicker value={usState} onChange={setUsState} optional />
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            <Button small icon="star" title={busy ? t('common:actions.oneMoment') : t('rate.save')} disabled={busy || rating < 1} onPress={save} />
            {row.reviewId ? <Button small kind="ghost" title={t('common:actions.cancel')} disabled={busy} onPress={() => { setEditing(false); setRating(row.rating ?? 0); setBody(row.body ?? ''); setUsState((row.state as UsState | null) ?? null); setErr(null); }} /> : null}
          </Row>
        </>
      ) : (
        <>
          <Small style={{ color: colors.ink, fontWeight: '700' }}>{t('rate.yours')}</Small>
          <Stars value={row.rating ?? rating} size={18} />
          {row.body ? <Body>{row.body}</Body> : null}
          {saved ? <Small style={{ color: colors.sageDeep }}>{t('rate.saved')}</Small> : null}
          <Button small kind="secondary" icon="create" title={t('rate.edit')} onPress={() => { setEditing(true); setSaved(false); setRating(row.rating ?? rating); setBody(row.body ?? body); }} style={{ alignSelf: 'flex-start' }} />
        </>
      )}
      {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
    </View>
  );
}
