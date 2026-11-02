import type { TFunction } from 'i18next';
import type { Signal } from '@/lib/signals';
import { apptName } from '@/lib/labels';
import type { ApptKind } from '@/types';

/** A caseload signal as text, with substance names translated (the signal itself carries stable keys). */
export function signalText(t: TFunction, x: Signal): string {
  // A positive test with no substances recorded reads without the "(…)".
  if (x.key === 'positiveTest' && !x.params?.substances) return t('signals.positiveTestNoSubstances', x.params) as string;
  const params =
    x.key === 'positiveTest' && typeof x.params?.substances === 'string'
      ? { ...x.params, substances: x.params.substances.split(', ').map((k) => t(`tests:substances.${k}`, { defaultValue: k })).join(', ') }
      : x.key === 'missedAppointment' && typeof x.params?.kind === 'string'
        ? { ...x.params, title: apptName({ title: String(x.params.title ?? ''), kind: x.params.kind as ApptKind }, (k) => t(k) as string) }
        : x.params;
  return t(`signals.${x.key}`, params) as string;
}
