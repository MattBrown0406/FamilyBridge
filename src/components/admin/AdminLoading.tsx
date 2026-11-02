import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator } from 'react-native';
import { Button, Card, Row, Small } from '@/components/ui';
import { colors, space } from '@/theme';

/** Leave a detail screen: back where it came from, or to the console when it was opened directly (a link, a reload). */
export function adminBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/admin');
}

/**
 * An admin read that hasn't come back: a spinner while it runs, its error with Try again once it failed. With `back`
 * (a detail screen, whose record may have been deleted) there is also a way out, so the screen is never a dead end.
 */
export function AdminLoading({ error, reload, back }: { error: string | null; reload: () => void; back?: boolean }) {
  const { t } = useTranslation('admin');
  return error ? (
    <Card tint={colors.coralSoft} style={{ gap: 8 }}>
      <Small style={{ color: colors.ink }}>{error}</Small>
      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
        <Button small kind="secondary" title={t('common:actions.tryAgain')} onPress={reload} />
        {back ? <Button small kind="secondary" icon="arrow-back" title={t('common:actions.back')} onPress={adminBack} /> : null}
      </Row>
    </Card>
  ) : (
    <ActivityIndicator color={colors.ink} style={{ marginTop: space(6) }} />
  );
}
