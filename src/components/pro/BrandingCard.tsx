import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Image, Platform, Text, View } from 'react-native';
import { Body, Button, Card, Field, Label, Pill, Row, Section, Small } from '@/components/ui';
import { brandPalette, isHex, logoUrl, staleLogos } from '@/lib/brand';
import { friendlyError } from '@/lib/errors';
import { clip, LIMITS, limitTyped } from '@/lib/limits';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { usePro } from '@/store/ProStore';
import { pickWebImages } from '@/lib/webImagePick';
import { colors, radius, space } from '@/theme';
import { ChoicePressable } from '@/components/ChoicePressable';

const SWATCHES = ['#1F6F78', '#2B4C8C', '#3E6FB0', '#5B3E96', '#8E3B5E', '#B4432F', '#C97B1A', '#2E7D4F', '#37474F', '#0E5A8A'];

/** What families will see: the header, a button, a selected chip and a chat bubble. */
function Preview({ name, logo, primary }: { name: string; logo?: string; primary: string }) {
  const { t } = useTranslation('pro');
  const p = brandPalette(primary);
  return (
    <View style={{ borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg, padding: space(3), gap: space(2.5) }}>
      <Row style={{ gap: 8 }}>
        {logo ? <Image source={{ uri: logo }} style={{ width: 30, height: 30 }} resizeMode="contain" accessibilityLabel={name} /> : null}
        <View style={{ flexShrink: 1 }}>
          <Text numberOfLines={1} style={{ fontWeight: '800', fontSize: 16, color: p.primaryDeep }}>{name}</Text>
          <Text style={{ fontSize: 10, color: colors.muted, fontWeight: '600' }}>{t('common:poweredBy')}</Text>
        </View>
      </Row>
      <View style={{ backgroundColor: p.primaryDeep, borderRadius: 14, padding: space(3) }}>
        <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700', letterSpacing: 0.6 }}>{t('brand.previewHero')}</Text>
        <Text style={{ color: '#fff', fontSize: 26, fontWeight: '900' }}>94</Text>
      </View>
      <Row style={{ gap: 8, flexWrap: 'wrap' }}>
        <View style={{ backgroundColor: p.primary, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 }}>
          <Text style={{ color: '#fff', fontWeight: '700' }}>{t('brand.previewButton')}</Text>
        </View>
        <View style={{ backgroundColor: p.primarySoft, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 }}>
          <Text style={{ color: p.primaryDeep, fontWeight: '700' }}>{t('brand.previewChip')}</Text>
        </View>
      </Row>
      <View style={{ alignSelf: 'flex-end', backgroundColor: p.primary, borderRadius: 16, borderBottomRightRadius: 4, paddingHorizontal: 12, paddingVertical: 8, maxWidth: '80%' }}>
        <Text style={{ color: '#fff' }}>{t('brand.previewBubble')}</Text>
      </View>
    </View>
  );
}

/** The logo types the branding bucket takes. */
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

export function BrandingCard() {
  const { t } = useTranslation('pro');
  const { mode } = useFamily();
  const { pro, update, refresh } = usePro();
  const org = pro?.org;
  const [name, setName] = useState(org?.brandName ?? org?.name ?? '');
  const [logoPath, setLogoPath] = useState(org?.brandLogoPath);
  const [primary, setPrimary] = useState(isHex(org?.brandPrimary) ? org!.brandPrimary! : '#1F6F78');
  const [hex, setHex] = useState(primary);
  const [busy, setBusy] = useState<'logo' | 'save' | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Logos uploaded here and not saved yet, and the logo this card knows is saved (its mount value, then each path it
  // saved). A save only goes through while the row still holds that logo, and then deletes the ones it replaced.
  const uploaded = useRef<string[]>([]);
  const base = useRef<string | null>(org?.brandLogoPath ?? null);
  // Logos a save may have replaced though it was never confirmed (its update can land and its answer still be lost):
  // the next confirmed save deletes them too, and never the one it leaves in use.
  const maybeReplaced = useRef<string[]>([]);
  if (!org) return null;
  const live = mode === 'pro';
  const adjusted = brandPalette(primary).primary !== primary.toUpperCase();

  const pickColor = (c: string) => {
    setPrimary(c);
    setHex(c);
    setMsg(null);
  };

  const pickLogo = async () => {
    setMsg(null);
    let a: { uri: string; mimeType?: string | null } | null = null;
    if (Platform.OS === 'web') {
      // On the web, through the file picker (the image picker never settles on a non-image), with the logo types the
      // branding bucket takes; another type says so instead of nothing happening.
      try {
        a = (await pickWebImages(LOGO_TYPES, false))[0] ?? null;
      } catch {
        return setMsg({ ok: false, text: t('common:errors.imageOnly') });
      }
    } else {
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85, allowsEditing: true, aspect: [1, 1] }).catch(() => null);
      a = r && !r.canceled ? r.assets[0] : null;
    }
    if (!a) return;
    if (!live || !supabase) return setLogoPath(a.uri);
    setBusy('logo');
    try {
      const type = a.mimeType === 'image/png' ? 'image/png' : a.mimeType === 'image/webp' ? 'image/webp' : 'image/jpeg';
      const body = await (await fetch(a.uri)).arrayBuffer();
      if (body.byteLength > 2_000_000) {
        setMsg({ ok: false, text: t('brand.logoTooBig') });
        return;
      }
      const path = `${org.id}/logo-${Date.now()}.${type.split('/')[1]}`;
      const { error } = await supabase.storage.from('branding').upload(path, body, { contentType: type, upsert: false });
      if (error) throw error;
      uploaded.current.push(path);
      setLogoPath(path);
    } catch (e) {
      setMsg({ ok: false, text: friendlyError(e instanceof Error ? e.message : null, 'pro:brand.failed') });
    } finally {
      setBusy(null);
    }
  };

  type Row = { brand_name: string | null; brand_logo_path: string | null; brand_primary: string | null };

  /** The saved row as it is now, or null when it can't be read. */
  const readRow = async (): Promise<Row | null> => {
    if (!supabase) return null;
    const { data } = await supabase
      .from('organizations')
      .select('brand_name, brand_logo_path, brand_primary')
      .eq('id', org.id)
      .maybeSingle()
      .then((r) => r, () => ({ data: null }));
    return (data as Row | null) ?? null;
  };

  const save = async () => {
    const patch = { brandName: clip(name.trim(), LIMITS.brandName) || undefined, brandLogoPath: logoPath, brandPrimary: primary.toUpperCase() };
    setBusy('save');
    setMsg(null);
    // The logos picked so far, taken now: one picked while this save is on its way is not this save's to delete.
    const picks = uploaded.current.splice(0);
    // Not saved (or not known to be): the picks stay this card's to clean up on a later save.
    let written = false;
    let kept = false;
    const keepPicks = () => {
      if (written || kept) return;
      kept = true;
      uploaded.current.unshift(...picks);
    };
    let was = base.current;
    try {
      if (live && supabase) {
        const sb = supabase;
        const next = patch.brandLogoPath ?? null;
        // Compare-and-set on the logo this card knows is saved: if another device or owner changed it meanwhile,
        // nothing is written over it and nothing is deleted.
        const write = async (expect: string | null) => {
          const q = sb
            .from('organizations')
            .update({ brand_name: patch.brandName ?? null, brand_logo_path: next, brand_primary: patch.brandPrimary })
            .eq('id', org.id);
          const { data, error } = await (expect ? q.eq('brand_logo_path', expect) : q.is('brand_logo_path', null)).select('brand_logo_path');
          if (error) throw error;
          return (data as { brand_logo_path: string | null }[] | null)?.[0] ?? null;
        };
        let row = await write(was);
        if (!row) {
          let fresh = await readRow();
          const now = fresh?.brand_logo_path ?? null;
          // The row holds a logo only this card uploaded: an earlier save of this card's landed though its answer was
          // lost. Go on from it, as this card's own save, rather than calling it a change made elsewhere.
          if (now && now !== was && picks.includes(now)) {
            maybeReplaced.current.push(...(was ? [was] : []));
            base.current = now;
            was = now;
            row = await write(was);
            if (!row) fresh = await readRow();
          }
          if (!row) {
            keepPicks();
            if (fresh) reseed(fresh);
            await refresh().catch(() => {});
            setMsg({ ok: false, text: t('brand.changedElsewhere') });
            return;
          }
        }
        // Replaced or removed logos would stay public at their URL: delete the one this save replaced, the picks
        // taken above and any an unconfirmed save may have replaced, never the logo the row now holds. Best-effort
        // and not awaited, so a failed delete never undoes or holds up the save. Owners may delete in their
        // practice's folder (branding_delete).
        const inUse = row.brand_logo_path;
        written = true;
        base.current = inUse;
        const stale = staleLogos(org.id, inUse, was, ...picks, ...maybeReplaced.current.splice(0));
        if (stale.length) void sb.storage.from('branding').remove(stale).then(() => undefined, () => undefined);
        // The row came back from the update, so the branding is saved: a failed ProStore read must not say otherwise.
        await refresh().catch(() => {});
      } else {
        update((s) => ({ ...s, org: { ...s.org, ...patch } }));
      }
      setMsg({ ok: true, text: t('brand.savedLive') });
    } catch (e) {
      keepPicks();
      // The update may have landed with its answer lost: the logo it would have replaced goes on a later save.
      if (!written && was) maybeReplaced.current.push(was);
      setMsg({ ok: false, text: friendlyError(e instanceof Error ? e.message : null, 'pro:brand.failed') });
    } finally {
      setBusy(null);
    }
  };

  /**
   * Start again from what is saved now, after a save found the branding changed elsewhere. If the row can't be read the
   * card stays as it is (its next save misses again and reads again), and the "changed elsewhere" message still shows.
   */
  const reseed = (fresh: Row) => {
    base.current = fresh.brand_logo_path ?? null;
    setName(fresh.brand_name ?? org.name);
    setLogoPath(fresh.brand_logo_path ?? undefined);
    const c = isHex(fresh.brand_primary) ? fresh.brand_primary.toUpperCase() : '#1F6F78';
    setPrimary(c);
    setHex(c);
  };

  return (
    <Section title={t('brand.title')}>
      <Card style={{ gap: space(3) }}>
        <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <Body style={{ flex: 1 }}>{t('brand.body')}</Body>
        </Row>
        <Pill text={t('brand.included')} color={colors.sage} icon="checkmark-circle" />

        <Preview name={name.trim() || org.name} logo={logoUrl(logoPath)} primary={primary} />

        <Field label={t('brand.name')} value={name} onChangeText={(v) => setName(limitTyped(name, v, LIMITS.brandName))} placeholder={org.name} />

        <Label>{t('brand.logo')}</Label>
        <Row style={{ gap: 8, flexWrap: 'wrap' }}>
          {busy === 'logo' ? <ActivityIndicator color={colors.bridge} /> : <Button small kind="secondary" icon="image" title={logoPath ? t('brand.changeLogo') : t('brand.addLogo')} disabled={busy !== null} onPress={pickLogo} />}
          {logoPath ? <Button small kind="ghost" icon="trash-outline" title={t('brand.removeLogo')} disabled={busy !== null} onPress={() => setLogoPath(undefined)} /> : null}
        </Row>
        <Small>{t('brand.logoHint')}</Small>

        <Label>{t('brand.color')}</Label>
        <Row style={{ flexWrap: 'wrap', gap: 10 }}>
          {SWATCHES.map((c) => (
            <ChoicePressable key={c} accessibilityRole="radio" aria-checked={c === primary.toUpperCase()} accessibilityLabel={c} onPress={() => pickColor(c)}
              style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: c, alignItems: 'center', justifyContent: 'center', borderWidth: c === primary.toUpperCase() ? 3 : 0, borderColor: colors.ink }}>
              {c === primary.toUpperCase() ? <Ionicons name="checkmark" size={16} color="#fff" /> : null}
            </ChoicePressable>
          ))}
        </Row>
        <Field
          label={t('brand.hex')}
          value={hex}
          autoCapitalize="characters"
          autoCorrect={false}
          onChangeText={(v) => {
            const x = v.startsWith('#') ? v : `#${v}`;
            setHex(x.slice(0, 7));
            if (isHex(x)) setPrimary(x.toUpperCase());
          }}
          placeholder="#1F6F78"
        />
        {adjusted ? <Small>{t('brand.adjusted', { color: brandPalette(primary).primary })}</Small> : null}

        {msg ? <Small style={{ color: msg.ok ? colors.sageDeep : colors.coralDeep }}>{msg.text}</Small> : null}
        <Button title={t('brand.save')} icon="color-palette" disabled={busy !== null} onPress={save} />
      </Card>
    </Section>
  );
}
