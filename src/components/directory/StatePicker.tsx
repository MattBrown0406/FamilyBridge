import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Button, Chips, Field, Small } from '@/components/ui';
import { US_STATES, type UsState } from '@/lib/directory';
import { space } from '@/theme';

/** A US state by its full name (directory:states.XX), narrowed by what's typed. optional: it can be left off. */
export function StatePicker({ value, onChange, optional = false }: { value: UsState | null; onChange: (s: UsState | null) => void; optional?: boolean }) {
  const { t } = useTranslation('directory');
  const [filter, setFilter] = useState('');
  const labels = Object.fromEntries(US_STATES.map((s) => [s, t(`states.${s}`)])) as Record<UsState, string>;
  const q = filter.trim().toLowerCase();
  const shown = q ? US_STATES.filter((s) => labels[s].toLowerCase().includes(q) || s.toLowerCase() === q) : US_STATES;
  // The chosen state stays a choice while the list is narrowed to others.
  const options = value && !shown.includes(value) ? [value, ...shown] : shown;
  return (
    <View style={{ gap: space(2) }}>
      <Field value={filter} onChangeText={setFilter} placeholder={t('state.filter')} accessibilityLabel={t('state.filter')} autoCorrect={false} />
      {options.length ? <Chips options={options} value={value} onChange={(s) => onChange(s)} labels={labels} /> : <Small>{t('state.none')}</Small>}
      {optional && value ? <Button small kind="ghost" title={t('state.leaveOff')} onPress={() => onChange(null)} style={{ alignSelf: 'flex-start' }} /> : null}
    </View>
  );
}
