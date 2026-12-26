import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Platform, Share, Switch, View } from 'react-native';
import { openWhenReady, shareText } from '@/lib/openLater';
import { PrivateUpdates } from '@/components/PrivateUpdates';
import { useFeature } from '@/lib/featureSwitches';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Avatar, Body, Button, Card, Chips, Empty, Field, H2, Intro, Label, MultiChips, Pill, Row, Screen, Section, Sheet, Small, TextCol } from '@/components/ui';
import { addDays, dayKey, fmtDayYear, relTime } from '@/lib/dates';
import { audiencesFor, canRemoveDocument, fileSize, RELEASE_DEFAULT_DAYS, releaseState, visibleDocuments, visibleReleases, type ReleaseState } from '@/lib/documentRules';
import { currentRelease, licensedPractices } from '@/lib/chatRelease';
import { documentUrl, pickDocument, removeDocumentFile, uploadDocument, type PickedDocument, removeUnsavedUpload, canOpenDocument } from '@/lib/documents';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { withNewRow } from '@/lib/newRow';
import { canManageFamily } from '@/lib/scores';
import { isLinkLive } from '@/store/careMap';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import { DOC_CATEGORIES, RELEASE_INFO, type DocAudience, type DocCategory, type FamilyDocument, type InfoRelease, type ReleaseInfo } from '@/types';

const SOURCES = ['camera', 'library', 'files'] as const;
const SOURCE_ICON = { camera: 'camera', library: 'images', files: 'document-attach' } as const;
const TERMS = ['90', '180', '365', '730'] as const;
const STATE_COLOR: Record<ReleaseState, string> = { active: colors.sage, expired: colors.muted, revoked: colors.coral };
const OTHER = 'other';

/**
 * Documents: the papers a family keeps reaching for (a discharge plan, an insurance card, a court date), kept in one
 * private place, and releases of information signed in the app so a provider can talk with the family.
 */
export default function Documents() {
  const { t } = useTranslation('documents');
  const { state, me, member, mode, save } = useFamily();
  const demo = mode !== 'synced';
  const privateUpdates = useFeature('clinical_updates');
  const manages = canManageFamily(me, state.members, mode === 'demo');
  const docs = visibleDocuments(state, me);
  const releases = visibleReleases(state, me);
  const today = dayKey();
  const [problem, setProblem] = useState<string | null>(null);
  // A document or release that wouldn't open, delete or share says so in its own card: the top of the screen may be
  // scrolled out of sight.
  const [onCard, setOnCard] = useState<{ id: string; text: string; ok?: boolean } | null>(null);

  /* ----- adding a document ----- */
  const audiences = audiencesFor(me);
  const [adding, setAdding] = useState(false);
  const [file, setFile] = useState<PickedDocument | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<DocCategory>('treatment');
  const [audience, setAudience] = useState<DocAudience>(audiences[0]);
  const [sharePro, setSharePro] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [sheetProblem, setSheetProblem] = useState<string | null>(null);
  // One row and one upload across tries: a save can land and lose its answer, and trying again must not add a second.
  const pending = useRef<{ id: string; path: string } | null>(null);
  // Holds off a second tap made before the re-render that disables the button (it would upload the file twice).
  const running = useRef(false);
  const picking = useRef(false);
  const hasPro = (state.care?.links ?? []).some((l) => isLinkLive(l) && l.kind !== 'crisis');
  const paying = licensedPractices(state);
  // Ongoing practices besides the paying ones are what "share with professionals" still decides for.
  const connectedOngoing = (state.care?.links ?? []).filter((l) => isLinkLive(l) && l.kind !== 'crisis').length;

  // A file that uploaded but whose save never went through: nothing points at it, so it goes (best effort; on a server
  // without the rule that allows this it stays, unseen, until the family is deleted).
  const dropUnsaved = () => {
    const slot = pending.current;
    pending.current = null;
    if (slot && !demo && state.familyId) void removeUnsavedUpload(slot.id, slot.path, state.familyId).catch(() => {});
  };

  const closeAdd = () => {
    if (busy) return;
    setAdding(false);
    setFile(null);
    setTitle('');
    setSheetProblem(null);
    setSharePro(false);
    dropUnsaved();
  };

  const choose = async (source: (typeof SOURCES)[number]) => {
    // One picker at a time: a second tap while the first is opening is refused by the phone, and must not leave
    // "that file type isn't supported" beside a file that was then picked.
    if (picking.current) return;
    picking.current = true;
    setSheetProblem(null);
    try {
      const picked = await pickDocument(source);
      if (!picked) return;
      setSheetProblem(null);
      setFile(picked);
      dropUnsaved();
      if (!title.trim()) setTitle(picked.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').slice(0, 120));
    } catch (e) {
      const code = e instanceof Error ? e.message : '';
      setSheetProblem(t(code === 'too-big' ? 'errors.tooBig' : code === 'camera-denied' ? 'errors.cameraDenied' : 'errors.unsupported'));
    } finally {
      picking.current = false;
    }
  };

  const addDocument = async () => {
    if (!file || !title.trim() || busy || running.current) return;
    running.current = true;
    setSheetProblem(null);
    setBusy('add');
    try {
      const familyId = state.familyId;
      let slot = pending.current;
      if (!slot) {
        const id = uid();
        // The demo uploads nothing: the file stays where it is on this phone.
        const path = demo || !familyId ? file.uri : await uploadDocument(familyId, id, file, () => true);
        if (!path) return setBusy(null);
        slot = pending.current = { id, path };
      }
      const row: FamilyDocument = { id: slot.id, uploadedBy: me.id, title: title.trim().slice(0, 120), category, path: slot.path, mime: file.mime, sizeBytes: file.sizeBytes, audience, sharePro: sharePro && audience !== 'mine', createdAt: new Date().toISOString() };
      const refused = await save((s) => ({ ...s, documents: withNewRow(s.documents, row, { first: true, keep: ['createdAt'] }) }));
      setBusy(null);
      if (refused) return setSheetProblem(friendlyError(refused));
      // Saved: the file has its row now, and closing must not remove it.
      pending.current = null;
      closeAdd();
      setAdding(false);
    } catch (e) {
      setBusy(null);
      setSheetProblem(friendlyError(e instanceof Error ? e.message : null, 'documents:errors.upload'));
    } finally {
      running.current = false;
    }
  };

  const openDocument = async (d: FamilyDocument) => {
    setProblem(null);
    setOnCard(null);
    // Nothing to open (a sample document in the demo): say so, without a window that opens and closes again.
    if (!canOpenDocument(d.path, demo)) return setOnCard({ id: d.id, text: t('errors.demoOpen') });
    setBusy(`open-${d.id}`);
    // Opened from the tap itself: on the web a window opened after the wait for the link would be blocked.
    const opened = await openWhenReady(documentUrl(d.path, { demo, familyId: state.familyId }));
    setBusy(null);
    if (!opened) setOnCard({ id: d.id, text: t(demo ? 'errors.demoOpen' : 'errors.open') });
  };

  const removeDocument = async (d: FamilyDocument) => {
    setProblem(null);
    setOnCard(null);
    try {
      // The file first: the storage rule lets it go only while its row is still there to say who may remove it.
      if (!demo && state.familyId) await removeDocumentFile(d.path, state.familyId);
      const refused = await save((s) => ({ ...s, documents: s.documents.filter((x) => x.id !== d.id) }));
      if (refused) setOnCard({ id: d.id, text: friendlyError(refused) });
    } catch (e) {
      setOnCard({ id: d.id, text: friendlyError(e instanceof Error ? e.message : null, 'documents:errors.remove') });
    }
  };

  const shareRelease = async (r: InfoRelease) => {
    setOnCard(null);
    const how = await shareText(releaseText(r), (message) => Share.share({ message }));
    if (how === 'copied') setOnCard({ id: r.id, text: t('release.copied'), ok: true });
    else if (how === 'failed' && Platform.OS === 'web') setOnCard({ id: r.id, text: t('common:errors.copyFailed') });
  };

  const changeAudience = (d: FamilyDocument, next: DocAudience) =>
    save((s) => ({ ...s, documents: s.documents.map((x) => (x.id === d.id ? { ...x, audience: next, sharePro: next === 'mine' ? false : x.sharePro } : x)) })).then((refused) => { if (refused) setProblem(friendlyError(refused)); });
  const changeSharePro = (d: FamilyDocument, on: boolean) =>
    save((s) => ({ ...s, documents: s.documents.map((x) => (x.id === d.id ? { ...x, sharePro: on } : x)) })).then((refused) => { if (refused) setProblem(friendlyError(refused)); });

  /* ----- signing a release ----- */
  const orgs = (state.care?.links ?? []).filter((l) => isLinkLive(l) && l.kind !== 'crisis')
    .map((l) => state.care?.orgs.find((o) => o.id === l.orgId)).filter((o): o is NonNullable<typeof o> => !!o);
  const others = state.members.filter((m) => m.id !== me.id && !m.left && m.status !== 'pending' && m.role !== 'professional');
  const [signing, setSigning] = useState(false);
  const [providerPick, setProviderPick] = useState<string>(orgs[0]?.id ?? OTHER);
  const [providerText, setProviderText] = useState('');
  const [recipients, setRecipients] = useState<string[]>([]);
  const [info, setInfo] = useState<ReleaseInfo[]>(['attendance', 'progress']);
  const [purpose, setPurpose] = useState('');
  const [term, setTerm] = useState<(typeof TERMS)[number]>(String(RELEASE_DEFAULT_DAYS) as '365');
  const [signedName, setSignedName] = useState('');
  const [agreed, setAgreed] = useState(false);
  const newRelease = useRef<string | null>(null);
  const org = orgs.find((o) => o.id === providerPick);
  const provider = org ? org.brandName || org.name : providerText.trim();
  const expiresOn = dayKey(addDays(new Date(), Number(term)));
  // Someone who has left the family since they were picked is no longer named.
  const named = recipients.filter((id) => others.some((m) => m.id === id));
  const canSign = !!provider && named.length > 0 && info.length > 0 && signedName.trim().length >= 2 && agreed;
  const namesOf = (ids: string[]) => ids.map((id) => member(id)?.name).filter(Boolean).join(', ');
  const infoText = (list: ReleaseInfo[]) => list.map((k) => t(`release.info.${k}`)).join('; ');

  const closeSign = () => {
    if (busy) return;
    setSigning(false);
    setSheetProblem(null);
    setSignedName('');
    setAgreed(false);
    newRelease.current = null;
  };

  const sign = async () => {
    if (!canSign || busy || running.current) return;
    // The first try was saved after all (its answer was lost, and the reload has since brought it back). A signed
    // release can't be edited, so nothing is sent: it stands as it was signed, and a changed form is told so.
    const landed = newRelease.current ? state.releases.find((r) => r.id === newRelease.current) : undefined;
    // (One since revoked is over: what is signed now is a new release, with its own id.)
    if (landed?.revokedAt) newRelease.current = null;
    else if (landed) {
      const set = (xs: string[]) => [...xs].sort().join('|');
      const unchanged = set(landed.recipients) === set(named) && set(landed.info) === set(info) && (landed.orgId ?? null) === (org?.id ?? null) && landed.provider === provider.slice(0, 160)
        && landed.expiresOn === expiresOn && landed.purpose === (purpose.trim() || t('release.purposeDefault')).slice(0, 300) && landed.signedName === signedName.trim().slice(0, 120);
      newRelease.current = null;
      setSigning(false);
      setSheetProblem(null);
      setSignedName('');
      setAgreed(false);
      setRecipients([]);
      if (!unchanged) setProblem(t('release.savedAsFirstSigned'));
      return;
    }
    running.current = true;
    setSheetProblem(null);
    setBusy('sign');
    const id = (newRelease.current ??= uid());
    const row: InfoRelease = {
      id, signerId: me.id, orgId: org?.id, provider: provider.slice(0, 160), recipients: named, recipientNames: namesOf(named).slice(0, 600), info,
      purpose: (purpose.trim() || t('release.purposeDefault')).slice(0, 300), expiresOn, signedName: signedName.trim().slice(0, 120), signedAt: new Date().toISOString(), formVersion: 1,
    };
    const refused = await save((s) => ({ ...s, releases: withNewRow(s.releases, row, { first: true, keep: ['signedAt'] }) }));
    running.current = false;
    setBusy(null);
    if (refused) return setSheetProblem(friendlyError(refused));
    newRelease.current = null;
    setSigning(false);
    setSignedName('');
    setAgreed(false);
    setRecipients([]);
  };

  const revoke = (r: InfoRelease) =>
    save((s) => ({ ...s, releases: s.releases.map((x) => (x.id === r.id && !x.revokedAt ? { ...x, revokedAt: new Date().toISOString() } : x)) })).then((refused) => { if (refused) setProblem(friendlyError(refused)); });

  /** The release as plain text, to hand to a provider who isn't in the app. */
  const releaseText = (r: InfoRelease) => [
    t('release.text.heading'),
    '',
    t('release.text.body', { signer: r.signedName, provider: r.provider, recipients: r.recipientNames, info: infoText(r.info), purpose: r.purpose, expires: fmtDayYear(r.expiresOn) }),
    '',
    t('release.text.rights'),
    '',
    t('release.text.signed', { name: r.signedName, date: fmtDayYear(dayKey(new Date(r.signedAt))) }),
    r.revokedAt ? t('release.text.revoked', { date: fmtDayYear(dayKey(new Date(r.revokedAt))) }) : '',
    t('release.text.id', { id: r.id }),
  ].filter((line, i, all) => line !== '' || all[i - 1] !== '').join('\n');

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="folder-open" color={colors.bridge}>{t('intro')}</Intro>
      {problem ? <Card tint={colors.coralSoft}><Body>{problem}</Body></Card> : null}

      <Section title={t('docs.title')} action={<Button small kind="ghost" icon="add" title={t('docs.add')} onPress={() => { setAudience(audiences[0]); setAdding(true); }} />}>
        {docs.length ? docs.map((d) => {
          const mine = d.uploadedBy === me.id;
          return (
            <Card key={d.id} style={{ gap: space(2) }}>
              <Row wrap style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <TextCol row>
                  <Ionicons name={d.mime === 'application/pdf' ? 'document-text' : 'image'} size={22} color={colors.bridge} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <H2 style={{ fontSize: 16 }}>{d.title}</H2>
                    <Small>{t('docs.meta', { name: member(d.uploadedBy)?.name ?? t('docs.someone'), when: relTime(d.createdAt), size: fileSize(d.sizeBytes) })}</Small>
                  </View>
                </TextCol>
                <Pill text={t(`category.${d.category}`)} color={colors.plum} />
              </Row>
              {mine ? (
                <>
                  <Label>{t('docs.whoSees')}</Label>
                  <Chips options={audiences} value={d.audience} onChange={(a) => changeAudience(d, a)} labels={{ family: t('audience.family'), helpers: t('audience.helpers'), mine: t('audience.mine') }} />
                  {hasPro && d.audience !== 'mine' && paying.length < connectedOngoing ? (
                    <Row>
                      <Small style={{ flex: 1, color: colors.ink }}>{t(paying.length ? 'docs.shareProOthers' : 'docs.sharePro')}</Small>
                      <Switch value={d.sharePro} onValueChange={(v) => changeSharePro(d, v)} accessibilityLabel={t('docs.sharePro')} />
                    </Row>
                  ) : null}
                </>
              ) : (
                <Small style={{ color: colors.ink }}>{t(`audienceNote.${d.audience}`)}{d.sharePro ? ` ${t('docs.sharedPro')}` : ''}</Small>
              )}
              <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                <Button small kind="secondary" icon="open-outline" title={busy === `open-${d.id}` ? t('common:actions.oneMoment') : t('docs.open')} disabled={!!busy} onPress={() => openDocument(d)} />
                {canRemoveDocument(d, me, manages) ? <ConfirmButton title={t('common:actions.delete')} message={t('docs.deleteConfirm')} icon="trash-outline" onConfirm={() => removeDocument(d)} /> : null}
              </Row>
              {/* A practice that pays for the family sees family documents, and private ones under their owner's release. */}
              {(() => {
                const sees = paying.filter((p) => d.audience !== 'mine' || currentRelease(state.chatReleases, d.uploadedBy, p.orgId)?.answer === 'signed').map((p) => p.name);
                // Only its uploader ever sees a private document here, so "you signed".
                return sees.length ? <Small>{t(d.audience === 'mine' ? 'docs.payingSeesMineYours' : 'docs.payingSees', { practice: sees.join(', ') })}</Small> : null;
              })()}
              {onCard?.id === d.id ? <Small style={{ color: onCard.ok ? colors.sageDeep : colors.coralDeep }}>{onCard.text}</Small> : null}
            </Card>
          );
        }) : <Empty icon="folder-open-outline" title={t('docs.emptyTitle')} body={t('docs.emptyBody')} />}
        <Small>{t('docs.privacy')}</Small>
      </Section>

      <Section title={t('release.title')} action={<Button small kind="ghost" icon="create" title={t('release.new')} onPress={() => { setProviderPick(orgs[0]?.id ?? OTHER); setSigning(true); }} />}>
        <Small style={{ color: colors.ink }}>{t('release.about')}</Small>
        {releases.map((r) => {
          const st = releaseState(r, today);
          return (
            <Card key={r.id} style={{ gap: space(2) }}>
              <Row wrap style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <TextCol row>
                  <Avatar member={member(r.signerId)} size={28} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <H2 style={{ fontSize: 16 }}>{r.provider}</H2>
                    <Small>{t('release.signedBy', { name: r.signedName, date: fmtDayYear(dayKey(new Date(r.signedAt))) })}</Small>
                  </View>
                </TextCol>
                <Pill text={t(`release.state.${st}`)} color={STATE_COLOR[st]} />
              </Row>
              <Small style={{ color: colors.ink }}>{t('release.mayTalkWith', { names: r.recipientNames })}</Small>
              <Small style={{ color: colors.ink }}>{t('release.about2', { info: infoText(r.info) })}</Small>
              <Small>{t(st === 'revoked' ? 'release.revokedOn' : st === 'expired' ? 'release.endedOn' : 'release.endsOn', { date: fmtDayYear(st === 'revoked' && r.revokedAt ? dayKey(new Date(r.revokedAt)) : r.expiresOn) })}</Small>
              <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                <Button small kind="secondary" icon="share-outline" title={t('release.share')} onPress={() => shareRelease(r)} />
                {r.signerId === me.id && st === 'active' ? <ConfirmButton title={t('release.revoke')} message={t('release.revokeConfirm')} confirmTitle={t('release.revoke')} icon="close-circle-outline" onConfirm={() => revoke(r)} /> : null}
              </Row>
              {privateUpdates && mode === 'synced' && st === 'active' && r.orgId && r.signerId !== me.id &&
                r.recipients.includes(me.id) && state.care?.links.some(l => l.orgId === r.orgId && l.kind === 'ongoing' && isLinkLive(l)) ?
                <PrivateUpdates key={me.id + '/' + r.id} release={r} /> : null}
              {onCard?.id === r.id ? <Small style={{ color: onCard.ok ? colors.sageDeep : colors.coralDeep }}>{onCard.text}</Small> : null}
            </Card>
          );
        })}
        <Small>{t('release.notLegal')}</Small>
      </Section>

      <Sheet visible={adding} onClose={closeAdd} title={t('docs.add')}>
        <Row style={{ flexWrap: 'wrap', gap: 8 }}>
          {SOURCES.map((src) => <Button key={src} small kind="secondary" icon={SOURCE_ICON[src]} title={t(`source.${src}`)} disabled={!!busy} onPress={() => choose(src)} />)}
        </Row>
        <Small>{t('docs.types')}</Small>
        {file ? (
          <>
            <Card tint={colors.bridgeSoft}>
              <Row>
                <Ionicons name={file.mime === 'application/pdf' ? 'document-text' : 'image'} size={20} color={colors.bridge} />
                <Small style={{ flex: 1, color: colors.ink }} numberOfLines={1}>{file.name} · {fileSize(file.sizeBytes)}</Small>
              </Row>
            </Card>
            <Field label={t('docs.name')} value={title} onChangeText={(v) => setTitle(v.slice(0, 120))} placeholder={t('docs.namePlaceholder')} />
            <Label>{t('docs.kind')}</Label>
            <Chips options={DOC_CATEGORIES} value={category} onChange={setCategory} labels={Object.fromEntries(DOC_CATEGORIES.map((c) => [c, t(`category.${c}`)]))} />
            <Label>{t('docs.whoSees')}</Label>
            <Chips options={audiences} value={audience} onChange={setAudience} labels={{ family: t('audience.family'), helpers: t('audience.helpers'), mine: t('audience.mine') }} />
            <Small>{t(`audienceNote.${audience}`)}</Small>
            {(() => {
              // A practice that pays for the family: it sees family documents, and this person's private ones once they signed.
              const sees = paying.filter((p) => audience !== 'mine' || (me && currentRelease(state.chatReleases, me.id, p.orgId)?.answer === 'signed')).map((p) => p.name);
              return sees.length ? <Small>{t(audience === 'mine' ? 'docs.payingSeesMineYours' : 'docs.payingSees', { practice: sees.join(', ') })}</Small> : null;
            })()}
            {hasPro && audience !== 'mine' && paying.length < connectedOngoing ? (
              <Row>
                <Body style={{ flex: 1 }}>{t(paying.length ? 'docs.shareProOthers' : 'docs.sharePro')}</Body>
                <Switch value={sharePro} onValueChange={setSharePro} accessibilityLabel={t('docs.sharePro')} />
              </Row>
            ) : null}
          </>
        ) : null}
        {sheetProblem ? <Small style={{ color: colors.coralDeep }}>{sheetProblem}</Small> : null}
        {busy === 'add' ? <ActivityIndicator color={colors.bridge} /> : null}
        <Button title={busy === 'add' ? t('docs.saving') : t('common:actions.save')} disabled={!file || !title.trim() || !!busy} onPress={addDocument} />
      </Sheet>

      <Sheet visible={signing} onClose={closeSign} title={t('release.new')}>
        <Small style={{ color: colors.ink }}>{t('release.formIntro')}</Small>
        <Label>{t('release.provider')}</Label>
        {orgs.length ? (
          <Chips options={[...orgs.map((o) => o.id), OTHER]} value={providerPick} onChange={setProviderPick}
            labels={{ ...Object.fromEntries(orgs.map((o) => [o.id, o.brandName || o.name])), [OTHER]: t('release.otherProvider') }} />
        ) : null}
        {!org ? <Field value={providerText} onChangeText={(v) => setProviderText(v.slice(0, 160))} placeholder={t('release.providerPlaceholder')} accessibilityLabel={t('release.provider')} /> : <Small>{t('release.providerInApp', { name: provider })}</Small>}
        <Label>{t('release.recipients')}</Label>
        {others.length ? (
          <MultiChips options={others.map((m) => m.id)} values={named} onToggle={(id) => setRecipients((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]))} labels={Object.fromEntries(others.map((m) => [m.id, m.name]))} />
        ) : <Small>{t('release.nobody')}</Small>}
        <Label>{t('release.what')}</Label>
        <MultiChips options={RELEASE_INFO} values={info} onToggle={(k) => setInfo((x) => (x.includes(k) ? x.filter((y) => y !== k) : [...x, k]))} labels={Object.fromEntries(RELEASE_INFO.map((k) => [k, t(`release.info.${k}`)]))} />
        <Field label={t('release.purpose')} value={purpose} onChangeText={(v) => setPurpose(v.slice(0, 300))} placeholder={t('release.purposeDefault')} />
        <Label>{t('release.term')}</Label>
        <Chips options={TERMS} value={term} onChange={setTerm} labels={Object.fromEntries(TERMS.map((d) => [d, t(`release.terms.${d}`)]))} />
        <Card tint={colors.bridgeSoft} style={{ gap: space(2) }}>
          <Body>{t('release.text.body', { signer: signedName.trim() || me.name, provider: provider || '…', recipients: namesOf(named) || '…', info: info.length ? infoText(info) : '…', purpose: purpose.trim() || t('release.purposeDefault'), expires: fmtDayYear(expiresOn) })}</Body>
          <Small style={{ color: colors.ink }}>{t('release.text.rights')}</Small>
        </Card>
        <Field label={t('release.signHere')} value={signedName} onChangeText={(v) => setSignedName(v.slice(0, 120))} placeholder={me.name} autoCapitalize="words" autoCorrect={false} />
        <Row>
          <Body style={{ flex: 1 }}>{t('release.agree')}</Body>
          <Switch value={agreed} onValueChange={setAgreed} accessibilityLabel={t('release.agree')} />
        </Row>
        {sheetProblem ? <Small style={{ color: colors.coralDeep }}>{sheetProblem}</Small> : null}
        <Button icon="create" title={busy === 'sign' ? t('common:actions.oneMoment') : t('release.sign')} disabled={!canSign || !!busy} onPress={sign} />
        <Small>{t('release.notLegal')}</Small>
      </Sheet>
    </Screen>
  );
}
