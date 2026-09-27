import type { TFunction } from 'i18next';
import type { Signal } from '@/lib/signals';

/** A caseload signal as text, with substance names translated (the signal itself carries stable keys). */
export function signalText(t: TFunction, x: Signal): string {
  const params =
    x.key === 'positiveTest' && typeof x.params?.substances === 'string'
      ? { ...x.params, substances: x.params.substances.split(', ').map((k) => t(`tests:substances.${k}`, { defaultValue: k })).join(', ') }
      : x.params;
  return t(`signals.${x.key}`, params) as string;
}
