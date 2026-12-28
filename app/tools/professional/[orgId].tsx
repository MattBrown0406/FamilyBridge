import { FamilyPlan } from '@/components/care/FamilyPlan';
import { CalendarInvite } from '@/components/partners/CalendarInvite';
import { Ionicons } from '@expo/vector-icons';
import { isLinkLive, serverNowMs } from '@/store/careMap';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { useUnsavedGuard } from '@/components/unsavedChanges';
import { useTabDrafts } from '@/lib/tabDrafts';
import { orgName } from '@/lib/orgName';
import { useTranslation } from 'react-i18next';
import { Switch, View } from 'react-native';
import { Segmented } from '@/components/care/Segmented';
import { ChatReleaseStatus } from '@/components/care/ChatRelease';
import { IntakeCard } from '@/components/intake/IntakeParts';
import { AuthorizationCards } from '@/components/reports/ReportParts';
import { SharingPreview } from '@/components/care/SharingPreview';
import { ScopeToggles } from '@/components/care/ScopeToggles';
import { RateProfessionals } from '@/components/directory/RateProfessionals';
import { licensedPractice } from '@/lib/chatRelease';
import { TaskList } from '@/components/care/TaskList';
import { Thread } from '@/components/care/Thread';
import { Avatar, Body, Button, Card, Chips, Field, H2, Intro, Label, Pill, Row, Screen, Section, Small, TextCol } from '@/components/ui';
import { uid } from '@/lib/id';
import { looksLikeCrisis } from '@/lib/coach';
import { fmtWhen, relTime } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { familyPendingHandoffs } from '@/lib/handoffs';
import { medianReplyHours } from '@/lib/signals';
import { useNow } from '@/lib/useNow';
import { useFamily } from '@/store/FamilyStore';
import { HandoffReview } from '@/components/care/HandoffReview';
import { useCare } from '@/store/useCare';
import { colors, space } from '@/theme';
import type { BoundaryCategory, CareTask, Scopes } from '@/types';

const TABS = ['messages', 'tasks', 'sessions', 'privacy'] as const;
type Tab = (typeof TABS)[number];
/** A 24-hour crisis session is a conversation, not an ongoing care relationship. */
const CRISIS_TABS: readonly Tab[] = ['messages', 'privacy'];

export default function ProfessionalDetail() {
  const { t } = useTranslation('careTeam');
  const { orgId, tab: initialTab } = useLocalSearchParams<{ orgId: string; tab?: string }>();
  const { member, me, state, mode } = useFamily();
  const urgentIds = useRef(new Map<string, string>());
  const { care, canDecide, sendMessage, sendUrgent, toggleTask, canToggleTask, setScopes, setLinkAi, disconnect } = useCare();
  const [chosenTab, setTab] = useState<Tab>(initialTab === 'tasks' ? 'tasks' : 'messages');
  const [confirmOff, setConfirmOff] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Sharing switches: what's showing while changes are saved, one request at a time (a second tap can't undo the first).
  const [draftScopes, setDraftScopes] = useState<Scopes | null>(null);
  const [sendingScopes, setSendingScopes] = useState(false);
  const baseScopes = useRef<Scopes | null>(null);
  const savingScopes = useRef(false);
  // The AI switch while its save is on its way (what it's going to; null when nothing is saving).
  const [savingAi, setSavingAi] = useState<boolean | null>(null);
  // A disconnect on its way: a second tap is ignored, so revoke_link runs once and the screen goes back once (a second
  // back would pop Our Professionals too). The ref also holds off a tap made before the re-render.
  const [disconnecting, setDisconnecting] = useState(false);
  // What's typed stays through a look at another tab, and leaving asks first.
  const { draft, dirty } = useTabDrafts();
  const leaving = useRef(false);
  const now = useNow();
  // An SOS session that just ran out stays on screen (read-only), so nothing typed is lost.
  const link = care.links.find((l) => l.orgId === orgId && (isLinkLive(l, now) || (l.kind === 'crisis' && l.status === 'active')));
  const expired = !!link && !isLinkLive(link, now);
  // With the link gone there is nothing to go back to the text for.
  useUnsavedGuard((dirty || !!draftScopes) && !disconnecting && !!link);
  // An SOS session has no tasks tab: a link to them opens its messages.
  const tab = link?.kind === 'crisis' && !CRISIS_TABS.includes(chosenTab) ? 'messages' : chosenTab;
  const org = care.orgs.find((o) => o.id === orgId);
  const shownName = orgName(org);
  // This practice pays for the family (its plan includes our Family Plus): sharing is locked on, personal items by release.
  const licensed = !!licensedPractice(state, orgId);
  const staffName = (id?: string) => care.staff.find((s) => s.id === id)?.name ?? shownName;
  const messages = care.messages.filter((m) => m.orgId === orgId);
  const tasks = care.tasks.filter((x) => x.orgId === orgId);
  const sessions = care.sessions.filter((s) => s.orgId === orgId).sort((a, b) => b.at.localeCompare(a.at));
  const access = care.access.filter((a) => a.orgId === orgId);
  const reply = medianReplyHours(messages);
  const myOpen = tasks.filter((x) => !x.doneAt && canToggleTask(x)).length;

  const changeScopes = (next: Scopes) => {
    if (!link || savingScopes.current) return;
    if (!draftScopes) baseScopes.current = link.scopes;
    setDraftScopes(next);
    setErr(null);
  };
  const applyScopes = async () => {
    if (!link || !draftScopes || savingScopes.current || !canDecide || expired || licensed) return;
    if (Object.keys(link.scopes).some((k) => link.scopes[k as keyof Scopes] !== baseScopes.current?.[k as keyof Scopes])) {
      setDraftScopes(null);
      return setErr(t('preview.changed'));
    }
    savingScopes.current = true;
    setSendingScopes(true);
    try {
      const e = await setScopes(link.id, draftScopes);
      if (!e) setDraftScopes(null);
      setErr(e);
    } catch { setErr(friendlyError(null)); }
    finally { savingScopes.current = false; setSendingScopes(false); }
  };

  const changeAi = async (allowed: boolean) => {
    if (!link) return;
    setSavingAi(allowed);
    setErr(null);
    try {
      setErr(await setLinkAi(link.id, allowed));
    } catch (x) {
      setErr(friendlyError(x instanceof Error ? x.message : null));
    } finally {
      setSavingAi(null);
    }
  };

  if (!link || !org) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('title') }} />
        <Intro icon="unlink">{t('notConnected')}</Intro>
        {/* The person in recovery can still take back an authorization they signed for this practice, and see the reports
            made under it (shown only to them, and only when there is something). */}
        {orgId ? <AuthorizationCards orgId={orgId} ended /> : null}
        {/* Care that ended can still be reviewed (the server decides who may). */}
        {orgId ? <RateProfessionals orgId={orgId} /> : null}
        <Button title={t('common:actions.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/tools/professionals'))} />
      </Screen>
    );
  }

  return (
    <Screen endKey={tab === 'messages' ? `${link.id}:messages` : undefined} followKey={tab === 'messages' ? messages.length : undefined}>
      <Stack.Screen options={{ title: shownName }} />
      {familyPendingHandoffs(care.handoffs, care.links).filter((h) => h.kind === 'invite' && h.toOrgId === org.id).map((h) => (
        <HandoffReview key={h.id} h={h} />
      ))}
      <Card style={{ gap: space(2) }}>
        <Row wrap style={{ justifyContent: 'space-between' }}>
          <TextCol>
            <H2>{shownName}</H2>
            <Small>
              {t(`kinds.${org.kind}`)}
              {link.leadStaffId ? ` · ${t('leadBy', { name: staffName(link.leadStaffId) })}` : ''}
            </Small>
          </TextCol>
          {/* An SOS session that ran out stays on screen read-only: it isn't connected any more. */}
          {expired ? <Pill text={t('sessionEnded')} color={colors.muted} icon="time" /> : <Pill text={t('connected')} color={colors.sage} icon="link" />}
        </Row>
        {link.kind === 'crisis' ? null : <Small>{reply === null ? t('replyUnknown') : t('replyTime', { hours: Math.max(1, Math.round(reply)) })}</Small>}
      </Card>

      {link.kind === 'crisis' ? (
        <Card tint={colors.plumSoft} style={{ gap: 4 }}>
          <Row>
            <Ionicons name="time" size={18} color={colors.plum} />
            <Body style={{ flex: 1, fontWeight: '800' }}>
              {expired ? t('crisisEnded') : t('crisisBanner', { count: Math.max(1, Math.ceil((new Date(link.expiresAt ?? 0).getTime() - serverNowMs(now)) / 3600e3)) })}
            </Body>
          </Row>
          <Small style={{ color: colors.ink }}>{expired ? t('crisisEndedBody') : t('crisisBannerBody')}</Small>
          {!expired ? <Small style={{ color: colors.ink }}>{t(me.role === 'recovery' ? 'crisisFamilySees' : 'crisisPrivate')}</Small> : null}
        </Card>
      ) : null}

      {/* This helper's intake for the practice, and (for the person in recovery) report authorizations it asked for. */}
      <IntakeCard orgId={orgId} />
      <AuthorizationCards orgId={orgId} />

      <Segmented options={link.kind === 'crisis' ? CRISIS_TABS : TABS} value={tab} onChange={setTab} labels={{ messages: t('tabs.messages'), tasks: t('tabs.tasks'), sessions: t('tabs.sessions'), privacy: t('tabs.privacy') }} badges={{ tasks: myOpen }} />

      {tab === 'messages' ? (
        <Thread
          messages={messages}
          mineIs="family"
          draft={draft(`messages:${orgId}`)}
          nameOf={(m) => (m.senderStaffId ? staffName(m.senderStaffId) : m.senderMemberId === me.id ? t('common:you') : member(m.senderMemberId ?? '')?.name ?? '')}
          // Words of danger go as urgent: the practice is alerted at once, and it stays private from the person in recovery.
          onSend={(text) => {
            if (!looksLikeCrisis(text)) return sendMessage(org.id, text);
            // One id across retries, so a send that landed and timed out isn't a second alert.
            const id = urgentIds.current.get(text) ?? uid();
            urgentIds.current.set(text, id);
            return sendUrgent(org.id, text, id).then((ok) => {
              if (!ok) return 'refused' as const;
              urgentIds.current.delete(text);
              return 'saved' as const;
            }, () => 'refused' as const);
          }}
          composerNote={link.kind === 'crisis' ? null : me.role === 'recovery' ? t('crisisFamilySees') : `${t('threadAudience')} ${t('threadPrivateHow')}`}
          placeholder={t('messagePlaceholder', { name: shownName })}
          empty={link.kind === 'crisis' ? t('crisisEmpty') : t('noMessages')}
          disabled={expired}
          // A crisis line takes a family's quoted threat (the server skips the filter for it).
          unfiltered={!!org.isCrisisLine}
        />
      ) : null}

      {tab === 'tasks' ? (
        <>
        {mode==='synced'&&link.kind==='ongoing' && link.scopes.plan && !expired && <FamilyPlan key={link.id+me.id} link={link.id} manager={canDecide}/>}
        <TaskList
          tasks={tasks}
          assigneeName={(x) => (x.assignedMemberId ? (x.assignedMemberId === me.id ? t('common:you') : member(x.assignedMemberId)?.name ?? '') : t('wholeFamily'))}
          doneByName={(x) => member(x.doneByMemberId ?? '')?.name ?? ''}
          canToggle={canToggleTask}
          onToggle={toggleTask}
          plan={link.kind==='ongoing' && link.scopes.plan && !expired
            ? task=><TaskPlan key={task.id+me.id} task={task}/> : undefined}
          empty={t('noTasks')}
        /></>
      ) : null}

      {tab === 'sessions' ? (
        <View style={{ gap: space(3) }}>
          {sessions.length === 0 ? <Small style={{ textAlign: 'center' }}>{t('noSessions')}</Small> : null}
          {sessions.map((s) => (
            <Card key={s.id} style={{ gap: 6 }}>
              <Row wrap style={{ justifyContent: 'space-between' }}>
                <TextCol>
                  <Body style={{ fontWeight: '700' }}>{fmtWhen(s.at)}</Body>
                </TextCol>
                <Pill text={t(`sessionStatus.${s.status}`)} color={s.status === 'attended' ? colors.sage : s.status === 'missed' ? colors.coral : colors.bridge} />
              </Row>
              {s.status === 'upcoming' && new Date(s.at).getTime() > Date.now() ? <CalendarInvite id={s.id} at={s.at} /> : null}
              <Small>{t('with', { name: staffName(s.staffId) })}</Small>
              {s.summary ? (
                <View style={{ backgroundColor: colors.bg, borderRadius: 10, padding: space(3) }}>
                  <Label>{t('recap')}</Label>
                  <Body style={{ marginTop: 4 }}>{s.summary}</Body>
                </View>
              ) : null}
            </Card>
          ))}
          {/* Reviews of the people who worked with this family (the server decides who may review, and when). */}
          <RateProfessionals orgId={orgId} />
        </View>
      ) : null}

      {tab === 'privacy' && licensed ? (
        <View style={{ gap: space(4) }}>
          {/* The practice pays for this family: the areas are locked on and each person's own things go by their release. */}
          <Card style={{ gap: space(2) }}>
            <Row style={{ alignItems: 'flex-start' }}>
              <Ionicons name="lock-closed" size={18} color={colors.bridge} style={{ marginTop: 2 }} />
              <View style={{ flex: 1, gap: 4 }}>
                <Body style={{ fontWeight: '700' }}>{t('release.lockedTitle', { practice: shownName })}</Body>
                <Small>{t('release.lockedBody', { practice: shownName })}</Small>
              </View>
            </Row>
          </Card>
          <SharingPreview orgId={orgId} name={shownName} paid value={link.scopes} since={link.connectedAt ?? link.createdAt} />
          <ChatReleaseStatus orgId={orgId} />
        </View>
      ) : null}

      {tab === 'privacy' ? (
        <View style={{ gap: space(4) }}>
          {licensed ? null : (<>
          <Card style={{ gap: space(3) }}>
            <H2>{t('whatTheySee', { name: shownName })}</H2>
            {!canDecide ? <Small>{t('onlyParentsChange')}</Small> : null}
            <ScopeToggles value={draftScopes ?? link.scopes} disabled={!canDecide || expired || sendingScopes} onChange={changeScopes} />
            {!expired ? <SharingPreview orgId={orgId} name={shownName} value={draftScopes ?? link.scopes} crisis={link.kind === 'crisis'} /> : null}
            {canDecide && !expired && draftScopes ? <>
              <Small>{t('preview.pending')}</Small>
              <Button title={t('preview.save')} disabled={sendingScopes} onPress={applyScopes} />
              <Button title={t('common:actions.cancel')} disabled={sendingScopes} kind="ghost" onPress={() => { setDraftScopes(null); setErr(null); }} />
            </> : null}
            {/* Here, where the switch that snapped back is: at the bottom of the tab it's off screen. */}
            {err && !confirmOff ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
            <Small>{t('connect.alwaysShared')}</Small>
          </Card>

          <Card style={{ gap: space(2) }}>
            <Row style={{ alignItems: 'flex-start' }}>
              <Ionicons name="sparkles" size={18} color={savingAi ?? link.aiAllowed ? colors.plum : colors.muted} style={{ marginTop: 2 }} />
              <View style={{ flex: 1 }}>
                <Body style={{ fontWeight: '700' }}>{t('aiPermission.title')}</Body>
                <Small>{t('aiPermission.body', { name: shownName })}</Small>
              </View>
              <Switch accessibilityLabel={t('aiPermission.title')} value={savingAi ?? !!link.aiAllowed} disabled={!canDecide || expired || savingAi !== null} onValueChange={changeAi} />
            </Row>
          </Card>
          </>)}

          <Card tint={colors.plumSoft} style={{ gap: space(2) }}>
            <Row>
              <Ionicons name="sparkles" size={18} color={colors.plum} />
              <H2 style={{ fontSize: 15, flex: 1 }}>{t('guidanceTitle')}</H2>
            </Row>
            <Small style={{ color: colors.ink }}>{link.guidance ? t('guidanceIntro', { name: shownName }) : t('guidanceNone', { name: shownName })}</Small>
            {link.guidance ? <Body style={{ fontStyle: 'italic' }}>“{link.guidance}”</Body> : null}
          </Card>

          <Section title={t('accessTitle')}>
            <Small>{t('accessIntro')}</Small>
            {access.length === 0 ? <Small>{t('accessNone')}</Small> : null}
            {access.slice(0, 15).map((a) => (
              <Row key={a.id}>
                <Avatar member={{ id: a.id, name: staffName(a.staffId), role: 'professional', relation: '', color: colors.bridge }} size={26} />
                <Small style={{ flex: 1, color: colors.ink }}>{t(`access.${a.action}`, { name: staffName(a.staffId), defaultValue: t('access.viewed', { name: staffName(a.staffId) }) })}</Small>
                <Small>{relTime(a.at, new Date(serverNowMs()))}</Small>
              </Row>
            ))}
          </Section>

          {canDecide ? (
            confirmOff ? (
              <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
                <Body>{t('disconnectConfirm', { name: shownName })}</Body>
                <Row style={{ gap: 8, flexWrap: 'wrap' }}>
                  <Button kind="danger" icon="unlink" title={disconnecting ? t('common:actions.oneMoment') : t('disconnect')} disabled={disconnecting} onPress={async () => {
                    if (leaving.current) return;
                    leaving.current = true;
                    setDisconnecting(true);
                    let left = false;
                    try {
                      const e = await disconnect(link.id);
                      if (e) setErr(e);
                      else {
                        left = true;
                        if (router.canGoBack()) router.back();
                        else router.replace('/tools/professionals');
                      }
                    } catch (x) {
                      setErr(friendlyError(x instanceof Error ? x.message : null));
                    } finally {
                      // Disconnected: the screen is on its way back and takes no more taps. Otherwise it can be tried again.
                      if (!left) {
                        leaving.current = false;
                        setDisconnecting(false);
                      }
                    }
                  }} />
                  <Button kind="ghost" title={t('common:actions.cancel')} disabled={disconnecting} onPress={() => setConfirmOff(false)} />
                </Row>
              </Card>
            ) : (
              <Button kind="ghost" icon="unlink" title={t('disconnect')} onPress={() => setConfirmOff(true)} />
            )
          ) : null}
          {err && confirmOff ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
        </View>
      ) : null}
    </Screen>
  );
}

// These are family-authored records. Assigning or checking off a task cannot
// create a goal, agree to a boundary, or complete a family member's work.
const boundaryCategories: readonly BoundaryCategory[] = ['money', 'home', 'substances', 'communication', 'safety', 'treatment'];
function TaskPlan({ task }: { task: CareTask }) {
  const { t } = useTranslation('pro');
  const { me, save } = useFamily();
  const [kind, choose] = useState<'goal'|'boundary'>();
  const [category, setCategory] = useState<BoundaryCategory>('communication');
  const [first, write] = useState(''), [second, respond] = useState('');
  const [busy, wait] = useState(false), [problem, fail] = useState(''), [saved, done] = useState(false);
  const pending = useRef(false), id = useRef('');
  function start(value:'goal'|'boundary') {
    choose(value);
    setCategory('communication');
    write(value==='goal' ? task.title : '');
    respond('');
    fail('');
    id.current=uid();
  }
  async function submit() {
    if(pending.current || !kind || !first.trim() || !second.trim()) return;
    pending.current=true; wait(true); fail('');
    const key=id.current;
    try {
      const refused=await save(s=>{
        const live=s.care?.links.some(l=>l.orgId===task.orgId && l.familyId===task.familyId && l.kind==='ongoing' && l.scopes.plan && isLinkLive(l));
        const current=s.care?.tasks.find(x=>x.id===task.id && x.orgId===task.orgId && x.familyId===task.familyId && !x.doneAt);
        if(!live || !current || current.assignedMemberId!==task.assignedMemberId || (s.familyId && s.familyId!==task.familyId)) throw Error('Task unavailable');
        if(kind==='goal'){
          if(s.goals.some(g=>g.id===key))return s;
          return {...s,goals:[...s.goals,{id:key,title:first.trim(),why:'',ownerId:'family',steps:[{text:second.trim(),done:false}]}]};
        }
        if(s.boundaries.some(b=>b.id===key))return s;
        return {...s,boundaries:[...s.boundaries,{id:key,ownerId:me.id,category,
          ifText:first.trim(),thenText:second.trim(),agreements:{[me.id]:'agree' as const},log:[]}]};
      });
      if(refused) fail(friendlyError(refused));
      else done(true);
    } catch {fail(friendlyError(null));}
    finally {pending.current=false;wait(false);}
  }
  if(saved)return <Small>{t('starter.plan.saved')}</Small>;
  if(!kind)return <Row style={{flexWrap:'wrap',gap:space(2)}}>
    <Button small kind="secondary" title={t('starter.plan.startGoal')} onPress={()=>start('goal')}/>
    <Button small kind="secondary" title={t('starter.plan.startBoundary')} onPress={()=>start('boundary')}/>
  </Row>;
  return <View style={{gap:space(2)}}>
    <Small>{t('starter.plan.disclosure')}</Small>
    {kind === 'boundary' && <>
      <Label>{t('boundaries:category')}</Label>
      <Chips options={boundaryCategories} value={category} disabled={busy} onChange={setCategory}
        labels={Object.fromEntries(boundaryCategories.map(c => [c, t(`boundaries:categories.${c}`)]))} />
    </>}
    <Field label={t(kind==='goal'?'starter.plan.goalTitle':'starter.plan.ifLabel')} value={first} editable={!busy} onChangeText={write}/>
    <Field label={t(kind==='goal'?'starter.plan.step':'starter.plan.thenLabel')} value={second} editable={!busy} onChangeText={respond}/>
    {!!problem&&<Small style={{color:colors.coralDeep}}>{problem}</Small>}
    <Button small title={t(kind==='goal'?'starter.plan.saveGoal':'starter.plan.saveBoundary')} disabled={busy||!first.trim()||!second.trim()} onPress={()=>void submit()}/>
    <Button small title={t('starter.plan.cancel')} kind="ghost" disabled={busy} onPress={()=>choose(undefined)}/>
  </View>;
}
