import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, View } from 'react-native';
import { useAiConsent } from '@/components/AiConsent';
import { ConfirmButton } from '@/components/ConfirmButton';
import { DocSource } from '@/components/docs/DocSource';
import { Body, Button, Card, Chips, Field, H2, Label, Progress, Small } from '@/components/ui';
import {
  intervals,
  rateLabel,
  move,
  reports,
  validItem,
  type CarePlan,
  type Commitment,
  type Occurrence,
} from '@/lib/aftercareProgress';
import { fmtDayYear } from '@/lib/dates';
import type { DocFile } from '@/lib/docAi';
import { useFeature } from '@/lib/featureSwitches';
import { supabase } from '@/lib/supabase';
import { colors, space } from '@/theme';

const gap = { gap: space(2) };
const useCopy = () => useTranslation('partners', { keyPrefix: 'tracking' }).t;
type Action = Record<string, unknown>;
type Panel = { plan: CarePlan; send: (action: Action) => Promise<void>; busy: boolean };

type AftercareProps = { link: string; staff: boolean; barrierHelp?: React.ReactNode };

export function Aftercare({ link, staff, barrierHelp }: AftercareProps) {
  const enabled = useFeature('aftercare_progress');
  const t = useCopy();
  const [open, setOpen] = useState(false);
  useFocusEffect(useCallback(() => () => setOpen(false), []));
  if (!enabled) return null;
  return (
    <Card style={gap}>
      <H2>{t('title')}</H2>
      <Small>{t('private')}</Small>
      <Button kind="secondary" title={t(open ? 'close' : 'open')} onPress={() => setOpen(!open)} />
      {open && <Session link={link} staff={staff} barrierHelp={barrierHelp} />}
    </Card>
  );
}

// Only in mounted component state. Hide on failed revalidation, expiry, background,
// account/episode change or navigation. No query cache, offline writes or exports.
function Session({ link, staff, barrierHelp }: AftercareProps) {
  const t = useCopy();
  const [plan, set] = useState<CarePlan>();
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  const [unavailable, deny] = useState(false);
  // Android launches the camera/file picker in another activity. Only the
  // empty upload form can keep its session across that round trip.
  const picking = useRef(false);
  const generation = useRef(0);
  const lock = useRef(false);
  const expires = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refresh = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const request = useCallback(
    async function run(action: Action = { op: 'read' }) {
      const read = action.op === 'read';
      if (!read && lock.current) return;
      const seq = ++generation.current;
      clearTimeout(refresh.current);
      const start = Date.now();
      if (!read) {
        lock.current = true;
        wait(true);
      }
      try {
        if (!supabase) throw new Error();
        const response = await supabase.rpc('aftercare_progress', { p_link: link, p_action: action });
        if (seq !== generation.current) return;
        if (response.error) throw response.error;
        const value = response.data as CarePlan | null;
        const remaining = value ? value.ttl * 1000 - (Date.now() - start) : 0;
        clearTimeout(expires.current);
        fail(false);
        if (!value || staff !== (value.role === 'provider') || !(remaining > 0)) {
          set(undefined);
          deny(true);
          return;
        }
        deny(false);
        set(value);
        expires.current = setTimeout(() => {
          ++generation.current;
          lock.current = false;
          wait(false);
          set(undefined);
          deny(true);
        }, remaining);
        if (remaining > 5000) refresh.current = setTimeout(() => void run(), remaining - 5000);
      } catch {
        if (seq === generation.current) {
          set(undefined);
          fail(true);
        }
      } finally {
        if (seq === generation.current) {
          lock.current = false;
          wait(false);
        }
      }
    },
    [link, staff],
  );
  useEffect(() => {
    const close = () => {
      ++generation.current;
      clearTimeout(refresh.current);
      clearTimeout(expires.current);
      lock.current = false;
    };
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'background' && !picking.current) {
        close();
        wait(false);
        set(undefined);
        deny(true);
      }
    });
    void request();
    return () => {
      listener.remove();
      close();
    };
  }, [request]);
  if (!plan)
    return (
      <View style={gap}>
        <Small>{t(failed ? 'failed' : unavailable ? 'unavailable' : 'loading')}</Small>
        {(failed || unavailable) && <Button small title={t('refresh')} onPress={() => request()} />}
      </View>
    );
  const panel = { plan, send: (action: Action) => request({ ...action, episode: plan.episode }), busy };
  return (
    <View style={gap} key={plan.episode}>
      {plan.subject && <Label>{plan.subject}</Label>}
      <Small>{t('anchor', { date: fmtDayYear(plan.discharge), zone: plan.zone })}</Small>
      {plan.publish ? (
        <Review
          {...panel}
          link={link}
          onPicking={(v) => {
            picking.current = v;
          }}
        />
      ) : !plan.tasks.length ? (
        <Body>{t(plan.published ? 'noShares' : 'notPublished')}</Body>
      ) : (
        <Dashboard {...panel} barrierHelp={barrierHelp} />
      )}
      <Small>{t('notice')}</Small>
    </View>
  );
}

type Draft = Commitment & { source?: string; checked?: boolean };
function Review({ plan, link, send, busy, onPicking }: Panel & { link: string; onPicking: (v: boolean) => void }) {
  const t = useCopy();
  const ai = useAiConsent();
  const [drafts, update] = useState<Draft[]>([]);
  const [reading, spin] = useState(false);
  const [failed, fail] = useState(false);
  const [allow, enable] = useState(false);
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const extract = async (files: DocFile[], text = '') => {
    if (!mounted.current || !supabase || running.current || !plan.ai || !allow) return;
    running.current = true;
    spin(true);
    fail(false);
    try {
      const r = await supabase.functions.invoke('aftercare-extract', {
        body: { link, episode: plan.episode, files: files.map(({ media_type, data }) => ({ media_type, data })), text },
      });
      if (r.error || !r.data?.items?.length) throw new Error();
      update(r.data.items.map((d: Draft) => ({ ...d, checked: false })));
    } catch {
      fail(true);
    } finally {
      running.current = false;
      spin(false);
    }
  };
  const start = plan.discharge;
  const duplicates = new Set(drafts.map((d) => d.label.trim() + '/' + d.first)).size !== drafts.length;
  const ready = drafts.length && !duplicates && drafts.every((d) => d.checked && validItem(d, start));
  return (
    <View style={gap}>
      <Body>{t('review')}</Body>
      {plan.ai && !drafts.length && (
        <>
          <Small>{t('consent')}</Small>
          {!allow ? (
            <Button title={t('authorize')} kind="secondary" onPress={async () => enable(await ai.request())} />
          ) : (
            <DocSource
              onPicking={onPicking}
              busy={reading}
              onFiles={(files) => extract(files)}
              onText={(text) => extract([], text)}
            />
          )}
          {failed && <Small style={{ color: colors.coralDeep }}>{t('extractFailed')}</Small>}
        </>
      )}
      {drafts.map((d, i) => {
        const edit = (change: Partial<Draft>) =>
          update((items) => items.map((v, j) => (j === i ? { ...v, checked: false, ...change } : v)));
        return (
          <Card key={i} tint={colors.bridgeSoft} style={gap}>
            <Label>{t('item', { n: i + 1 })}</Label>
            {d.source && <Small>{t('source', { phrase: d.source })}</Small>}
            <Field
              editable={!busy}
              label={t('action')}
              maxLength={120}
              value={d.label}
              onChangeText={(label) => edit({ label })}
            />
            <Chips
              disabled={busy}
              options={intervals.map(String)}
              value={String(d.interval)}
              labels={Object.fromEntries(intervals.map((n) => [n, t('repeat.' + n)]))}
              onChange={(n) => edit({ interval: +n, last: +n ? (d.last === d.first ? '' : d.last) : d.first })}
            />
            <Field
              editable={!busy}
              label={t('first')}
              value={d.first}
              maxLength={10}
              onChangeText={(first) => edit({ first, ...(!d.interval ? { last: first } : {}) })}
            />
            {!!d.interval && (
              <Field
                editable={!busy}
                label={t('last')}
                value={d.last}
                maxLength={10}
                onChangeText={(last) => edit({ last })}
              />
            )}
            <Field
              editable={!busy}
              label={t('target')}
              keyboardType="number-pad"
              value={String(d.target || '')}
              maxLength={1}
              onChangeText={(n) => edit({ target: /^[1-7]$/.test(n) ? +n : 0 })}
            />
            {!validItem(d, start) && <Small>{t('invalid', { end: fmtDayYear(move(start, 364)) })}</Small>}
            <Button
              small
              disabled={busy || !validItem(d, start)}
              kind={d.checked ? 'secondary' : 'primary'}
              title={t(d.checked ? 'checked' : 'approve')}
              onPress={() => edit({ checked: !d.checked })}
            />
            <Button
              small
              kind="ghost"
              disabled={busy}
              title={t('remove')}
              onPress={() => update(drafts.filter((_, j) => j !== i))}
            />
          </Card>
        );
      })}
      {duplicates && <Small>{t('duplicate')}</Small>}
      <Button
        small
        kind="secondary"
        disabled={busy || reading || drafts.length >= 16}
        title={t('add')}
        onPress={() => update([...drafts, { label: '', first: start, last: start, interval: 0, target: 1 }])}
      />
      {!!drafts.length && (
        <ConfirmButton
          kind="secondary"
          title={t('publish')}
          disabled={!ready || busy}
          message={t('confirmPublish')}
          onConfirm={() =>
            send({
              op: 'publish',
              reviewed: true,
              items: drafts.map(({ label, first, last, target, interval }) => ({
                label,
                first,
                last,
                target,
                interval,
              })),
            })
          }
        />
      )}
    </View>
  );
}

function Dashboard(panel: Panel & Pick<AftercareProps, 'barrierHelp'>) {
  const { plan, busy, send } = panel;
  const t = useCopy();
  const [tab, select] = useState('progress');
  const [period, choose] = useState('all');
  const [index, page] = useState(0);
  const [past, previous] = useState(0);
  const self = plan.role === 'self';
  const options = self ? ['progress', 'check', 'sharing'] : ['progress'];
  const r = useMemo(() => reports(plan), [plan]);
  const week = r.weeks[Math.min(past, r.weeks.length - 1)];
  const milestone = r.milestones.find((p) => String(p.days) === period);
  const selected = period === 'week' ? week : milestone;
  const stats = selected ? r.summarize(selected) : r.current;
  const pages = Math.max(1, Math.ceil(r.due.length / 5));
  const offset = Math.min(pages - 1, index);
  const counts = (v: { done: number; missed: number; unknown: number }) =>
    t('counts', { done: v.done, missed: v.missed, unknown: v.unknown });
  return (
    <View style={gap}>
      {self && (
        <Chips
          options={options}
          value={tab}
          labels={Object.fromEntries(options.map((k) => [k, t(k)]))}
          onChange={select}
        />
      )}
      {self && tab !== 'sharing' && r.recent.length > 0 ? panel.barrierHelp : null}
      {tab === 'progress' && (
        <>
          {!!r.recent.length && (
            <Card style={gap} tint={colors.coralSoft}>
              <Label>{t('recent')}</Label>
              {r.recent.map((row) => (
                <Small key={row.task.id + row.due}>
                  {t('miss', { name: row.task.label, day: fmtDayYear(row.due), n: row.missed })}
                </Small>
              ))}
              <Small>{t('reach')}</Small>
            </Card>
          )}
          {r.declines.map((row) => (
            <Body key={row.task.id}>{t('decline', { name: row.task.label })}</Body>
          ))}
          {r.lessReporting && <Small>{t('lessReporting')}</Small>}
          {self && !!r.open.length && (
            <Button
              title={t('today', { n: r.open.length })}
              onPress={() => {
                page(0);
                select('check');
              }}
            />
          )}
          {!!r.gaps.length && <Small>{t('gaps', { n: r.gaps.length, day: fmtDayYear(r.gaps[0].due) })}</Small>}
          {r.next && <Body>{t('next', { name: r.next.task.label, day: fmtDayYear(r.next.due) })}</Body>}
          <H2>{t('reports')}</H2>
          <Chips
            value={period}
            options={['all', ...(week ? ['week'] : []), ...r.milestones.map((m) => String(m.days))]}
            labels={{
              all: t('all'),
              week: t('weekly'),
              ...Object.fromEntries(r.milestones.map((m) => [String(m.days), t('milestone', { n: m.days })])),
            }}
            onChange={(k) => {
              choose(k);
              previous(0);
            }}
          />
          {period === 'week' && week && (
            <>
              <Label>{t('week', { n: week.week })}</Label>
              <Pager offset={past} pages={r.weeks.length} set={previous} />
            </>
          )}
          {stats.period.end >= stats.period.start && (
            <Small>
              {fmtDayYear(stats.period.start)} – {fmtDayYear(stats.period.end)}
            </Small>
          )}
          <Card style={gap} tint={colors.bridgeSoft}>
            <H2>{stats.rate == null ? t('notEnough') : t('rate', { n: rateLabel(stats.rate) })}</H2>
            {stats.rate != null && <Progress value={stats.rate / 100} />}
            <Body>{counts(stats)}</Body>
            <Small>{t('coverage', { known: stats.known, due: stats.due })}</Small>
          </Card>
          <Small>{t('basis')}</Small>
          {plan.role !== 'family' && <Small>{t('milestones')}</Small>}
          {stats.byTask.map((row) => (
            <View key={row.task.id} style={gap}>
              <Schedule task={row.task} />
              <Body>{row.due ? counts(row) : t('notDue')}</Body>
              {row.rate !== null && <Small>{t('rate', { n: rateLabel(row.rate) })}</Small>}
            </View>
          ))}
        </>
      )}
      {tab === 'check' && (
        <>
          <Small>{t('checkHint')}</Small>
          {!r.due.length && <Small>{t('notDue')}</Small>}
          <Pager offset={offset} pages={pages} set={page} />
          {r.due.slice(offset * 5, offset * 5 + 5).map((row) => (
            <Check key={row.task.id + row.due + row.revision} row={row} send={send} busy={busy} />
          ))}
        </>
      )}
      {tab === 'sharing' && (
        <>
          <Small>{t('scope')}</Small>
          <ConfirmButton
            title={t('stop')}
            disabled={busy}
            message={t('stopConfirm')}
            onConfirm={() => send({ op: 'stop' })}
          />
          {!plan.people?.length && <Small>{t('none')}</Small>}
          {plan.people?.map((p) => (
            <Card style={gap} key={p.id}>
              <Label>
                {p.name} · {t(p.provider ? 'provider' : 'family')}
              </Label>
              <Small>{t('expires', { date: new Date(p.until).toLocaleString() })}</Small>
              {plan.tasks.map((task) => {
                const on = !!task.shared?.includes(p.id);
                return (
                  <View key={task.id} style={gap}>
                    <Schedule task={task} />
                    <Body>{t(on ? 'shared' : 'hidden')}</Body>
                    <ConfirmButton
                      key={String(on) + '/' + plan.sharingVersion}
                      kind="secondary"
                      disabled={busy}
                      title={t(on ? 'revoke' : 'share')}
                      message={t(on ? 'revokeConfirm' : 'shareConfirm', {
                        name: p.name,
                        label: task.label + ' · ' + fmtDayYear(task.first),
                      })}
                      onConfirm={() =>
                        send({ op: 'share', task: task.id, person: p.id, on: !on, sharingVersion: plan.sharingVersion })
                      }
                    />
                  </View>
                );
              })}
            </Card>
          ))}
        </>
      )}
    </View>
  );
}

function Pager({ offset, pages, set }: { offset: number; pages: number; set: (n: number) => void }) {
  const t = useCopy();
  return pages < 2 ? null : (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      <Button
        small
        kind="secondary"
        disabled={offset >= pages - 1}
        title={t('older')}
        onPress={() => set(offset + 1)}
      />
      <Button small kind="secondary" disabled={!offset} title={t('newer')} onPress={() => set(offset - 1)} />
    </View>
  );
}

function Schedule({ task }: { task: Commitment }) {
  const t = useCopy();
  return (
    <View>
      <Label>{task.label}</Label>
      <Small>
        {task.target} × {t('repeat.' + task.interval)} · {fmtDayYear(task.first)}
        {task.interval ? ' – ' + fmtDayYear(task.last) : ''}
      </Small>
    </View>
  );
}

function Check({ row, send, busy }: Pick<Panel, 'send' | 'busy'> & { row: Occurrence }) {
  const t = useCopy();
  const [done, complete] = useState(row.done);
  const [missed, miss] = useState(row.missed);
  const target = row.task.target;
  const options = (max: number) => Array.from({ length: max + 1 }, (_, i) => String(i));
  const disabled = busy || (done === row.done && missed === row.missed);
  const save = () =>
    send({
      op: 'record',
      task: row.task.id,
      due: row.due,
      revision: row.revision,
      done,
      missed,
      confirmed: missed > 0,
    });
  return (
    <Card style={gap} tint={colors.bridgeSoft}>
      <Label>
        {row.task.label} · {fmtDayYear(row.due)}
      </Label>
      <Small>{t('done')}</Small>
      <Chips
        options={options(target)}
        value={String(done)}
        disabled={busy}
        onChange={(n) => {
          complete(+n);
          miss(Math.min(missed, target - +n));
        }}
      />
      <Small>{t('missed')}</Small>
      <Chips options={options(target - done)} value={String(missed)} disabled={busy} onChange={(n) => miss(+n)} />
      <Body>{t('unknown', { n: target - done - missed })}</Body>
      {missed ? (
        <ConfirmButton
          key={done + '/' + missed}
          title={t('save')}
          disabled={disabled}
          kind="secondary"
          message={t('confirmMiss', { n: missed })}
          onConfirm={save}
        />
      ) : (
        <Button small title={t('save')} disabled={disabled} onPress={save} />
      )}
    </Card>
  );
}
