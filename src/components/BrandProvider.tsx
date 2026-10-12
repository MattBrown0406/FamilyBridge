import { createContext, useContext, useMemo, type ReactNode } from 'react';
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
  return <BrandContext.Provider value={brand}>{children(key)}</BrandContext.Provider>;
}
