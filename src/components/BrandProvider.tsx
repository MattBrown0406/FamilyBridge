import { useSegments } from 'expo-router';
import { createContext, useContext, useMemo, useRef, type ReactNode } from 'react';
import { brandFor, familyBrand, type Brand } from '@/lib/brand';
import { useFamily } from '@/store/FamilyStore';
import { usePro } from '@/store/ProStore';
import { applyBrandColors } from '@/theme';

const BrandContext = createContext<Brand | null>(null);

/** The white-label brand the signed-in family sees, or null for FamilyBridge's own look. */
export const useBrand = () => useContext(BrandContext);

// Only modes showing a real (or demo) family: 'pending' and 'noFamily' hold seed data, whose demo practice isn't theirs.
const FAMILY_MODES = new Set(['demo', 'synced']);
const PRO_MODES = new Set(['pro', 'proDemo']);
/**
 * Pages an emailed link or a payment return opens, which are in the middle of something when the account behind them
 * loads: the reset page has just used its link's one-time code (and taken it out of the address), the confirmation page
 * is confirming, the payment return is checking with Square. Redrawing every screen then would start them over, so
 * the stack keeps the key it had while one of them is in front, and takes the new one when the person moves on.
 */
const HELD_ROUTES = new Set(['reset-password', 'email-confirmed', 'billing-complete']);
/** The stack's key: the brand's, except while a held page is in front, which keeps the key it opened with. */
export const stackKey = (wanted: string, held: string | undefined, at: string | undefined): string => (held !== undefined && at !== undefined && HELD_ROUTES.has(at) ? held : wanted);

/**
 * Applies a connected practice's white label to the family app. Colors are swapped before the
 * children render, and the tree is keyed by the brand so every screen redraws in the new colors.
 */
export function BrandProvider({ children }: { children: (key: string) => ReactNode }) {
  const { state, mode } = useFamily();
  const { pro } = usePro();
  // Families see their practice's brand; a practice's own hub shows its own brand.
  const brand = FAMILY_MODES.has(mode) ? familyBrand(state.care) : PRO_MODES.has(mode) && pro ? brandFor(pro.org) : null;
  // The practice hub isn't remounted when branding changes (that would drop you out of the screen
  // you're on); its brand-aware parts read useBrand() and redraw themselves.
  const key = PRO_MODES.has(mode) ? 'pro' : brand ? `${brand.orgId}:${brand.primary}` : 'familybridge';
  const sig = brand ? `${brand.orgId}:${brand.primary}` : 'none';
  useMemo(() => applyBrandColors(brand), [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  // Not redrawn under a page that is using a one-time link (see HELD_ROUTES).
  const at = (useSegments() as string[])[0];
  const shown = useRef<string | undefined>(undefined);
  shown.current = stackKey(key, shown.current, at);
  return <BrandContext.Provider value={brand}>{children(shown.current)}</BrandContext.Provider>;
}
