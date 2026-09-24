import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { familyBrand, type Brand } from '@/lib/brand';
import { useFamily } from '@/store/FamilyStore';
import { applyBrandColors } from '@/theme';

const BrandContext = createContext<Brand | null>(null);

/** The white-label brand the signed-in family sees, or null for FamilyBridge's own look. */
export const useBrand = () => useContext(BrandContext);

const FAMILY_MODES = new Set(['demo', 'synced', 'pending', 'noFamily']);

/**
 * Applies a connected practice's white label to the family app. Colors are swapped before the
 * children render, and the tree is keyed by the brand so every screen redraws in the new colors.
 */
export function BrandProvider({ children }: { children: (key: string) => ReactNode }) {
  const { state, mode } = useFamily();
  const brand = FAMILY_MODES.has(mode) ? familyBrand(state.care) : null;
  const key = brand ? `${brand.orgId}:${brand.primary}` : 'familybridge';
  useMemo(() => applyBrandColors(brand), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return <BrandContext.Provider value={brand}>{children(key)}</BrandContext.Provider>;
}
