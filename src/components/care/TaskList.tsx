import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { Body, Card, Pill, Row, Small } from '@/components/ui';
import { dayKey, fmtDay, relTime } from '@/lib/dates';
import { serverNowMs } from '@/lib/serverClock';
import { colors, space } from '@/theme';
import type { CareTask } from '@/types';
import { ChoicePressable } from '@/components/ChoicePressable';

/** Tasks a professional assigned. `canToggle` decides who may check a task off. */
export function TaskList({ tasks, assigneeName, doneByName, canToggle, onToggle, onDelete, plan, empty }: {
  plan?: (x: CareTask) => React.ReactNode;
  tasks: CareTask[];
  assigneeName: (t: CareTask) => string;
  doneByName: (t: CareTask) => string;
  canToggle: (t: CareTask) => boolean;
  onToggle: (t: CareTask) => void;
  onDelete?: (t: CareTask) => void;
  empty: string;
}) {
  const { t } = useTranslation('careTeam');
  const today = dayKey();
  // Deleting asks once: the first tap turns the trash icon into "Delete?".
  const [confirming, setConfirming] = useState<string | null>(null);
  const open = tasks.filter((x) => !x.doneAt).sort((a, b) => (a.dueDay ?? '9999').localeCompare(b.dueDay ?? '9999'));
  const done = tasks.filter((x) => x.doneAt).sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? ''));
  if (!tasks.length) return <Small style={{ textAlign: 'center', paddingVertical: space(4) }}>{empty}</Small>;

  const row = (x: CareTask) => {
    const overdue = !x.doneAt && x.dueDay && x.dueDay < today;
    const toggle = canToggle(x);
    return (
      <Card key={x.id} style={{ flexDirection: 'row', gap: space(3), alignItems: 'flex-start', borderColor: overdue ? colors.coral : colors.line }}>
        <ChoicePressable accessibilityRole="checkbox" accessibilityLabel={x.title} aria-checked={!!x.doneAt} aria-disabled={!toggle} disabled={!toggle} onPress={() => onToggle(x)} hitSlop={8}>
          <Ionicons name={x.doneAt ? 'checkmark-circle' : 'ellipse-outline'} size={26} color={x.doneAt ? colors.sage : toggle ? colors.bridge : colors.line} />
        </ChoicePressable>
        <View style={{ flex: 1, gap: 4 }}>
          <Body style={[{ fontWeight: '700' }, x.doneAt ? { color: colors.muted, textDecorationLine: 'line-through' } : null]}>{x.title}</Body>
          {x.detail ? <Small>{x.detail}</Small> : null}
          {toggle && !x.doneAt && plan?.(x)}
          <Row style={{ flexWrap: 'wrap', gap: 6 }}>
            <Pill text={assigneeName(x)} color={colors.bridge} icon="person" />
            {x.doneAt ? (
              <Small>{t('doneBy', { name: doneByName(x), when: relTime(x.doneAt, new Date(serverNowMs())) })}</Small>
            ) : x.dueDay ? (
              <Pill text={overdue ? t('overdue', { day: fmtDay(x.dueDay) }) : t('due', { day: fmtDay(x.dueDay) })} color={overdue ? colors.coral : colors.muted} icon="time" />
            ) : null}
          </Row>
        </View>
        {onDelete && !x.doneAt ? (
          confirming === x.id ? (
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <Pressable accessibilityRole="button" accessibilityLabel={t('common:actions.cancel')} onPress={() => setConfirming(null)} hitSlop={8}>
                <Text style={{ color: colors.muted, fontWeight: '700' }}>{t('common:actions.cancel')}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={t('common:actions.confirmDelete')} onPress={() => { setConfirming(null); onDelete(x); }} hitSlop={8}>
                <Text style={{ color: colors.coralDeep, fontWeight: '800' }}>{t('common:actions.confirmDelete')}</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable accessibilityRole="button" accessibilityLabel={t('common:actions.delete')} onPress={() => setConfirming(x.id)} hitSlop={8}>
              <Ionicons name="trash-outline" size={18} color={colors.muted} />
            </Pressable>
          )
        ) : null}
      </Card>
    );
  };

  return (
    <View style={{ gap: space(2.5) }}>
      {open.map(row)}
      {done.length ? <Small style={{ marginTop: space(2) }}>{t('completed', { count: done.length })}</Small> : null}
      {done.map(row)}
    </View>
  );
}
