/** Public legal pages (also entered in App Store Connect). */
export const PRIVACY_URL = 'https://familybridgeapp.com/privacy';
export const TERMS_URL = 'https://familybridgeapp.com/terms';

export const DATA_SAFETY_URL = `${PRIVACY_URL}#data-safety`;
export const DATA_SAFETY_ES_URL = `${PRIVACY_URL}#data-safety-es`;

/** Select the disclosure matching the current UI language. */
export function dataSafetyUrl(language?: string | null): string {
  return /^es(?:[-_]|$)/i.test(language?.trim() ?? '')
    ? DATA_SAFETY_ES_URL
    : DATA_SAFETY_URL;
}
