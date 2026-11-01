import i18n from '@/i18n';

/** Sign-in/sign-up/reset errors from the auth server, in the person's language. */
export function friendlyAuthError(message?: string | null): string {
  const m = (message ?? '').toLowerCase();
  if (m.includes('invalid login')) return i18n.t('auth:errors.invalidLogin');
  if (m.includes('email not confirmed')) return i18n.t('auth:errors.emailNotConfirmed');
  if (m.includes('already registered') || m.includes('already been registered') || m.includes('already exists')) return i18n.t('auth:errors.exists');
  // Leaked-password protection ("known to be weak and easy to guess") and the project's character rules.
  if (m.includes('known to be weak') || m.includes('easy to guess') || m.includes('pwned') || m.includes('breach')) return i18n.t('auth:errors.leakedPassword');
  if (m.includes('should contain') || m.includes('character of each')) return i18n.t('auth:errors.passwordRules');
  if (m.includes('different from the old password')) return i18n.t('auth:errors.samePassword');
  if (m.includes('password')) return i18n.t('auth:errors.weakPassword');
  if (m.includes('rate limit') || m.includes('too many') || m.includes('security purposes')) return i18n.t('auth:errors.tooMany');
  if (m.includes('email')) return i18n.t('auth:errors.badEmail');
  if (m.includes('fetch') || m.includes('network') || m.includes('timed out')) return i18n.t('auth:errors.network');
  return i18n.t('auth:errors.generic');
}

/** Returned by signUp when the account needs email confirmation (shown as a note, not an error). */
export const CONFIRM_EMAIL = 'confirm-email';

/**
 * True when the auth server says the signed-in user no longer exists (getUser's error after the account was deleted).
 * A network failure, a missing session or any other error is not proof of that.
 */
export function userGone(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; status?: unknown; message?: unknown };
  if (e.code === 'user_not_found') return true;
  return (e.status === 403 || e.status === 404) && typeof e.message === 'string' && /user .*(does not exist|not found)/i.test(e.message);
}

/**
 * True when there is no session left to ask with: none stored (auth-js removed it), or its refresh token is unknown to
 * the auth server (as after the account was deleted). Not proof the account is gone, only that this device is out.
 */
export function sessionLost(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { name?: unknown; code?: unknown; message?: unknown };
  if (e.name === 'AuthSessionMissingError' || e.code === 'refresh_token_not_found') return true;
  return typeof e.message === 'string' && /auth session missing|refresh token not found/i.test(e.message);
}
