import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Row, Section, Small } from '@/components/ui';
import { orgPaid } from '@/lib/chatRelease';
import { myListing, type ListingStatus } from '@/lib/directory';
import { useFamily } from '@/store/FamilyStore';
import { usePro } from '@/store/ProStore';
import { colors } from '@/theme';

/** The Practice tab's line about this person's own listing in "Find a professional", with the way to it. */
export function ListingSection() {
  const { t } = useTranslation('listing');
  const { mode } = useFamily();
  const { pro } = usePro();
  const live = mode === 'pro';
  const meId = pro?.meId;
  const paid = orgPaid(pro?.org);
  // The status as last read for this person (status null: no listing yet).
  const [status, setStatus] = useState<{ staffId: string; status: ListingStatus | null } | null>(null);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);
  useFocusEffect(
    useCallback(() => {
      if (!live || !meId) return;
      const mine = ++seq.current;
      myListing(meId).then(
        (l) => {
          if (mine !== seq.current) return;
          setFailed(false);
          setStatus({ staffId: meId, status: l?.status ?? null });
        },
        () => mine === seq.current && setFailed(true),
      );
      return () => {
        seq.current++;
      };
    }, [live, meId]),
  );
  const mine = status && status.staffId === meId ? status.status : undefined;
  const line = !live
    ? t('line.demo')
    : failed && mine === undefined
      ? t('line.failed')
      : mine === undefined
        ? t('loading')
        : !paid
          ? t('line.unpaid')
          : mine === null
            ? t('line.none')
            : t(`line.${mine}`);
  return (
    <Section title={t('sectionTitle')}>
      <Row style={{ alignItems: 'flex-start' }}>
        <Small style={{ flex: 1, color: colors.ink }}>{line}</Small>
        <Button small kind="secondary" icon="search" title={mine === null && paid ? t('line.setUp') : t('line.open')} onPress={() => router.push('/pro/listing')} />
      </Row>
    </Section>
  );
}
