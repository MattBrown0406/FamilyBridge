import { useState, useEffect, useRef, useCallback } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { View, Text, TextInput, StyleSheet, TouchableOpacity, AppState } from 'react-native';
import { supabase } from '@/lib/supabase';
import { colors } from '@/theme';
import { askCoach } from '@/lib/coach';
import { readPendingConnect } from '@/lib/pendingConnect';
import {
  questions,
  options,
  values,
  intro,
  readiness,
  accountability,
  profile,
  outcomes,
  intervals,
  dueDay,
  type Facts,
} from '@/lib/intervention';
type Codes = Record<string, string>;
type Outcome = keyof typeof outcomes;
type Personal = { goal: string; obstacle: string; support: string; worked: string; confidence: number; at: string };
type Person = {
  id: string;
  name: string;
  joined: boolean;
  notes: Personal[];
  draft?: string;
  shared?: boolean;
  reply?: string;
};
type Entry = { id: string; kind: string; value: string; at: string; tasks: Codes; checks: Codes; program: Codes };
type Summary = {
  checks: Codes;
  safety: boolean;
  credibility: boolean;
  alignment: boolean;
  unknown: boolean;
  event?: Outcome;
};
type Room = {
  mode: 'guided' | 'member' | 'self';
  me?: string;
  leader: string;
  needIntake?: boolean;
  rev: number;
  answers?: Facts;
  transfer?: { at: string; summary: Summary };
  checks: Codes;
  safety: string;
  credibility: string;
  name?: string;
  program: Codes;
  team: Person[];
  started: string;
  ended?: string;
  history: Entry[];
};
type Brief = {
  id: string;
  family: string;
  start: string;
  ended?: string;
  summary?: Summary;
  checks: Codes;
  safety: string;
  credibility: string;
  event?: Outcome;
  tasks?: Codes;
  review?: string;
  waiting: boolean;
  program: Codes;
};
type Save = (action: string, fields?: Facts) => Promise<boolean>;
const s = StyleSheet.create({
  card: {
    gap: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: '#A3BFB6',
    backgroundColor: '#F7FCFA',
    borderRadius: 16,
  },
  h: { fontSize: 17, lineHeight: 24, fontWeight: '700', color: '#11453F' },
  body: { fontSize: 15, lineHeight: 21, color: colors.ink },
  warn: { fontSize: 15, fontWeight: '600', color: '#89320C' },
  btn: { minHeight: 44, borderRadius: 12, padding: 10, backgroundColor: '#E2F1EC', justifyContent: 'center' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  input: {
    padding: 10,
    minHeight: 48,
    borderWidth: 1,
    borderColor: '#7B9A91',
    backgroundColor: 'white',
    borderRadius: 10,
    color: colors.ink,
    fontSize: 16,
  },
});
const date = (s: string) => new Date(s).toLocaleDateString();
function Action({
  title,
  click,
  on = false,
  disabled = false,
}: {
  title: string;
  click: () => void;
  on?: boolean;
  disabled?: boolean;
}) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      aria-selected={on}
      aria-disabled={disabled}
      disabled={disabled}
      style={[s.btn, on && { backgroundColor: '#155949' }, disabled && { opacity: 0.6 }]}
      onPress={click}
    >
      <Text style={[s.body, { fontWeight: '600' }, on && { color: '#FFFFFF' }]}>{title}</Text>
    </TouchableOpacity>
  );
}
function Pick({ choices, value, change }: { choices: Codes; value?: string; change: (v: string) => void }) {
  return (
    <View style={s.row}>
      {Object.entries(choices).map(([k, title]) => (
        <Action key={k} title={title} click={() => change(k)} on={k === value} />
      ))}
    </View>
  );
}
function Field({
  label,
  value,
  set,
  max = 250,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
  max?: number;
}) {
  return (
    <>
      <Text style={s.body}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        multiline
        maxLength={max}
        style={s.input}
        value={value}
        onChangeText={set}
        autoCorrect={false}
      />
    </>
  );
}
function useAccess<T>(link?: string, org?: string) {
  const [data, set] = useState<T>(),
    [busy, wait] = useState(false),
    [failed, fail] = useState(false);
  const lock = useRef(false),
    generation = useRef(0);
  const send = useCallback(
    async (action: string, fields: Facts = {}) => {
      if (!supabase || lock.current) return false;
      const seq = ++generation.current;
      lock.current = true;
      wait(true);
      fail(false);
      try {
        if (!link && !org && (await readPendingConnect())) {
          if (seq === generation.current) set(undefined);
          return false;
        }
        const { data, error } = await supabase.rpc('preparation_room', {
          p_link: link ?? null,
          p_action: action,
          p_input: org ? { org } : fields,
        });
        if (error || (!data && action !== 'read')) throw Error();
        if (seq !== generation.current) return false;
        set(data ?? undefined);
        return !!data;
      } catch {
        if (seq === generation.current) {
          set(undefined);
          fail(true);
        }
        return false;
      } finally {
        if (seq === generation.current) {
          wait(false);
          lock.current = false;
        }
      }
    },
    [org, link],
  );
  useFocusEffect(
    useCallback(() => {
      function clear() {
        generation.current++;
        set(undefined);
        lock.current = false;
        wait(false);
      }
      function load() {
        void send(org ? 'brief' : 'read');
      }
      load();
      const sub = AppState.addEventListener('change', (st) => (st === 'active' ? load() : clear()));
      const timer = setInterval(
        () => {
          if (AppState.currentState === 'active') {
            load();
          }
        },
        org ? 3600000 : 900000,
      );
      return () => {
        clearInterval(timer);
        sub.remove();
        clear();
      };
    }, [org, send]),
  );
  return { data, send, busy, failed };
}
function Intake({ save }: { save: Save }) {
  const [answers, fill] = useState<Codes>({}),
    [step, move] = useState(0);
  const q = questions[step],
    complete = questions.every(([k]) => !!answers[k]);
  const advice = profile(answers);
  return (
    <>
      <Text style={s.body}>{intro}</Text>
      <Text style={s.body}>
        One response per family. Only you can see these answers here. You can skip any item. Submit once when ready.
        Unsaved responses stay on this screen only.
      </Text>
      {q ? (
        <>
          <Text style={s.h}>
            {step + 1} of {questions.length} · {q[1]}
          </Text>
          <Pick
            value={answers[q[0]]}
            choices={Object.fromEntries(values.map((v, i) => [v, options[i]]))}
            change={(v) => {
              fill({ ...answers, [q[0]]: v });
              move(step + 1);
            }}
          />
          {step > 0 && <Action title="Back" click={() => move(step - 1)} />}
        </>
      ) : (
        <>
          {questions.map(([k, , label], i) => (
            <Action key={k} title={label + ' · ' + options[values.indexOf(answers[k])]} click={() => move(i)} />
          ))}
          <Action
            title="Submit once and see my plan"
            disabled={!complete}
            click={() => save('baseline', { answers })}
          />
        </>
      )}
      {(advice.safety || advice.credibility || advice.divided) && <Text style={s.warn}>{advice.advice}</Text>}
    </>
  );
}
function PersonalPlan({ person }: { person: Person }) {
  const [current, previous] = person.notes;
  if (!current)
    return (
      <Text style={s.body}>
        {person.name} · No observations available. Ask what would be helpful without assuming a need.
      </Text>
    );
  const lower = previous && current.confidence < previous.confidence;
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.h}>
        {person.name} · {date(current.at)}
      </Text>
      <Text style={s.body}>
        Goal · {current.goal}
        {'\n'}Obstacle · {current.obstacle || 'Unknown'}
        {'\n'}Preferred support · {current.support || 'Ask privately'}
        {'\n'}What helped · {current.worked || 'Not recorded'}
      </Text>
      <Text style={s.body}>
        Confidence · {current.confidence}/5{previous ? ' (previously ' + previous.confidence + '/5)' : ''}
      </Text>
      <Text style={s.body}>
        {lower || current.confidence <= 2
          ? 'Ask what changed and offer to practice one smaller step together.'
          : current.worked
            ? 'Ask which part of that success could be repeated this week.'
            : 'Agree on a small action and check back about what helped.'}{' '}
        {current.support ? 'Confirm the specific support requested before offering it.' : ''}
      </Text>
      {person.notes.slice(1).map((n) => (
        <Text key={n.at} style={s.body}>
          {date(n.at)} · {n.goal} · {n.confidence}/5 · {n.obstacle} · {n.support} · {n.worked}
        </Text>
      ))}
    </View>
  );
}
function Notebook({ person, leader, save, self }: { person: Person; leader: string; save: Save; self: boolean }) {
  const [draft, write] = useState(person.draft ?? ''),
    [share, allow] = useState(false),
    [info, edit] = useState<Codes>({}),
    [confidence, choose] = useState(''),
    [remove, confirm] = useState(false);
  const fields = {
    goal: 'What do you want to work on?',
    obstacle: 'What makes this hard?',
    support: 'How would you like to be supported?',
    worked: 'What helped since last time?',
  };
  return (
    <>
      <Text style={s.h}>My private preparation</Text>
      <Field
        label="Letter, rehearsal, limits, travel plans or a private question. Include only what you choose."
        max={4000}
        value={draft}
        set={write}
      />
      <Action
        title="Save privately and stop sharing this draft"
        click={() => save('draft', { value: draft, share: false })}
      />
      {!self && (
        <Action
          title={'Share this draft only with ' + leader}
          click={() => save('draft', { value: draft, share: true })}
        />
      )}
      <Text style={s.body}>
        {person.shared ? 'Saved draft shared with ' + leader : 'Saved drafts are private.'} Editing a saved draft
        replaces its reply.
      </Text>
      {person.reply && <Text style={s.body}>Private reply · {person.reply}</Text>}
      <Text style={s.h}>My support this week</Text>
      {Object.entries(fields).map(([k, label]) => (
        <Field key={k} label={label} value={info[k] ?? ''} set={(v) => edit({ ...info, [k]: v })} />
      ))}
      <Text style={s.body}>Confidence in following through · 1 low to 5 high</Text>
      <Pick choices={{ 1: '1', 2: '2', 3: '3', 4: '4', 5: '5' }} value={confidence} change={choose} />
      {!self && (
        <Action
          title={'Include this update in ' + leader + '’s private report'}
          on={share}
          click={() => allow(!share)}
        />
      )}
      <Action
        disabled={!info.goal?.trim() || !confidence}
        title={share ? 'Save and share this update' : 'Save only for me'}
        click={async () => {
          if (await save('note', { obstacle: '', support: '', worked: '', ...info, value: confidence, share })) {
            edit({});
            allow(false);
            choose('');
          }
        }}
      />
      <Action
        title={
          remove ? 'Confirm deletion of draft, reply and all my updates' : 'Withdraw and delete my private entries'
        }
        click={async () => {
          if (!remove) return confirm(true);
          if (await save('withdraw')) {
            write('');
            confirm(false);
          }
        }}
      />
      {remove && <Action title="Cancel" click={() => confirm(false)} />}
      <PersonalPlan person={person} />
    </>
  );
}
function Participant({ p, save }: { p: Person; save: Save }) {
  const [reply, type] = useState(''),
    [ask, confirm] = useState(false);
  if (!p.joined)
    return <Action title={'Invite ' + p.name + ' privately'} click={() => save('invite', { member: p.id })} />;
  return (
    <View style={s.card}>
      <Text style={s.h}>{p.name} · invited</Text>
      {p.shared && (
        <>
          <Text style={s.body}>{p.draft}</Text>
          <Text style={s.body}>{p.reply}</Text>
          <Field label="Private coaching reply" max={1200} value={reply} set={type} />
          <Action
            disabled={!reply.trim()}
            title="Save reply for this participant"
            click={() => save('reply', { member: p.id, value: reply })}
          />
        </>
      )}
      <Action
        title={ask ? 'Confirm removal and erase their entries' : 'Remove participant'}
        click={() => (ask ? save('remove', { member: p.id }) : confirm(true))}
      />
    </View>
  );
}

const count = (x: Codes, v = 'confirmed') => Object.values(x).filter((k) => k === v).length;
const label = (e: string) => outcomes[e as Outcome][0];
function SystemReport({ r, save }: { r: Room; save: Save }) {
  const [period, set] = useState(dueDay(r.started) || 7);
  const reviews = r.history.filter((x) => x.kind === 'review');
  const age = dueDay(r.started),
    latest = Number(reviews[0]?.value ?? 0);
  const closed = reviews.find((x) => Number(x.value) === period);
  const end = closed ? Date.parse(closed.at) : Math.min(Date.now(), Date.parse(r.started) + 86400000 * period);
  const observed = r.history.filter((x) => x.kind === 'outcome' && Date.parse(x.at) <= end);
  const last = closed ?? observed[0];
  const present = end >= Date.now() - 1000 && !closed;
  const c = present ? r.checks : last?.checks,
    p = present ? r.program : last?.program;
  return (
    <>
      <Text style={s.h}>Family system first · since {date(r.started)}</Text>
      <Pick
        choices={Object.fromEntries(intervals.map((d) => [d, d + ' days']))}
        change={(v) => set(Number(v))}
        value={String(period)}
      />
      <Text style={s.body}>
        {closed
          ? 'Reviewed ' + date(closed.at)
          : present
            ? 'In progress'
            : 'No saved review. Showing last recorded outcome snapshot.'}
      </Text>
      <Text style={s.body}>
        {c ? count(c) + '/9 preparation items confirmed · ' + count(c, 'na') + ' N/A' : 'Preparation unknown'}
        {'\n'}
        {p
          ? count(p, 'yes') + ' program commitments confirmed · ' + count(p, 'no') + ' gaps'
          : 'Program follow-through unknown'}
      </Text>
      {c && (
        <Text style={s.body}>
          Needs review ·{' '}
          {Object.entries(readiness)
            .filter(([k]) => !['confirmed', 'na'].includes(c[k]))
            .map(([, v]) => v)
            .join(', ') || 'None marked'}
        </Text>
      )}
      {p && (
        <Text style={s.body}>
          Program gaps · {accountability.filter((_, i) => p[i] === 'no').join(', ') || 'None recorded'}
        </Text>
      )}
      {observed.map((e) => (
        <Text style={s.body} key={e.id}>
          {date(e.at)} · {label(e.value)}
        </Text>
      ))}
      {age > latest && (
        <Action title={'Save current review for day ' + age} click={() => save('review', { value: String(age) })} />
      )}
      <Text style={s.h}>Individual support</Text>
      <Text style={s.body}>
        Only personal updates available to you through this date. A missing entry says nothing about progress.
      </Text>
      {r.team
        .filter((m) => m.joined)
        .map((m) => (
          <PersonalPlan key={m.id} person={{ ...m, notes: m.notes.filter((n) => Date.parse(n.at) <= end) }} />
        ))}
    </>
  );
}
function CoachPrompt({ assessment }: { assessment: ReturnType<typeof profile> }) {
  const [answer, show] = useState(''),
    [pending, wait] = useState(false);
  async function ask() {
    if (pending) return;
    wait(true);
    const context = [
      'Independent family seeking help',
      assessment.credibility
        ? 'Boundary credibility is a priority. Recommend professional intervention support.'
        : '',
      assessment.divided ? 'Repeated conflicting responses. Recommend professional help.' : '',
      assessment.incomplete ? 'Some safety or follow-through information is missing.' : '',
      ...assessment.concerns.map((q) => q[2]),
    ].filter(Boolean);
    try {
      const response = await askCoach(
        [
          {
            from: 'me',
            text: 'Help me prepare two questions to ask a professional interventionist about the concerns identified. Do not provide a DIY plan or assess whether an intervention is safe.',
          },
        ],
        context.join('. '),
      );
      show(response);
    } catch {
      show(
        'Coach unavailable. Check your connection, AI permissions and question allowance. The guidance above still applies.',
      );
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <Text style={s.body}>
        Optional AI coaching sends concern topics and a request for questions to the coach. Your drafts and
        individual updates stay here.
      </Text>
      <Action
        disabled={pending}
        title={pending ? 'Asking…' : 'Share topics with AI and prepare questions'}
        click={ask}
      />
      {!!answer && <Text style={s.body}>{answer}</Text>}
    </>
  );
}
function Planning({ r, save }: { r: Room; save: Save }) {
  const [page, choose] = useState('ready'),
    [choice, pick] = useState(''),
    [name, type] = useState(''),
    [stop, confirm] = useState(false);
  const transfer = r.transfer?.summary,
    guided = r.mode === 'guided';
  const a = profile({
    ...r.answers,
    ...(guided && !transfer?.unknown && transfer
      ? { limitTrust: 'never', limitKept: 'never', limitFear: 'never' }
      : {}),
    ...(r.safety === 'concern' || transfer?.safety ? { urgent: true } : {}),
    ...(r.credibility === 'concern' || transfer?.credibility ? { limitTrust: 'repeated' } : {}),
    ...(transfer?.alignment ? { limitSplit: 'repeated' } : {}),
  });
  const me = r.team.find((x) => x.id === r.me);
  const ev = r.history.find((x) => x.kind === 'outcome');
  const tab = r.ended && ['ready', 'people', 'mine'].includes(page) ? 'path' : page;
  return (
    <>
      {!r.ended && (
        <>
          <Text style={s.h}>{guided ? 'Guide this family' : 'Your family’s next step'}</Text>
          <Text style={a.safety || a.credibility || a.divided ? s.warn : s.body}>
            {guided
              ? a.safety
                ? 'Review safety privately with qualified support before a joint meeting.'
                : a.credibility
                  ? 'Prioritize professional facilitation. Rehearse a limit each person can safely maintain and ask what happened the last two times it was tested.'
                  : a.divided
                    ? 'Resolve conflicting commitments privately before convening the family.'
                    : 'Confirm safety and boundary credibility directly. Identify who needs individual preparation.'
              : a.advice}
          </Text>
          {a.safety && a.credibility && (
            <Text style={s.warn}>
              Boundary credibility is also a concern. Involve a professional interventionist before proceeding.
            </Text>
          )}
          {r.transfer && (
            <Text style={s.body}>
              ReferralFit snapshot · {date(r.transfer.at)} ·{' '}
              {transfer?.event ? label(transfer.event) : 'No outcome recorded'}
              {transfer?.unknown ? ' · incomplete assessment information' : ''}. Review before confirming locally.
            </Text>
          )}
        </>
      )}
      <Pick
        choices={{
          ...(!r.ended
            ? { ready: 'Readiness', people: 'Participants', ...(!guided ? { mine: 'My preparation' } : {}) }
            : {}),
          path: 'Outcomes',
          program: 'Program',
          report: 'Reports',
        }}
        value={tab}
        change={choose}
      />
      {tab === 'mine' && me && <Notebook person={me} leader={r.leader} save={save} self />}
      {tab === 'people' && (
        <>
          <Text style={s.body}>
            Choose trusted helpers after confirming their roles. They see their own work and your replies only. No
            notifications or family feed entries are created. Ask them privately to open Today.
          </Text>
          {r.team
            .filter((m) => m.id !== r.me)
            .map((p) => (
              <Participant key={p.id} p={p} save={save} />
            ))}
          <Action
            title={
              stop
                ? 'End now and erase all private drafts, replies and personal updates'
                : 'End preparation and continue ongoing support'
            }
            click={() => (stop ? save('close') : confirm(true))}
          />
          {stop && <Action title="Cancel" click={() => confirm(false)} />}
        </>
      )}
      {tab === 'ready' && (
        <>
          {a.concerns.map(([k, , topic, tip]) => (
            <Text key={k} style={s.body}>
              {topic} · {tip}
            </Text>
          ))}
          {!guided && !a.safety && <CoachPrompt key={a.priority} assessment={a} />}
          {['safety', 'credibility'].map((k) => (
            <View key={k}>
              <Text style={s.h}>{k === 'safety' ? 'Safety concerns' : 'Difficulty holding limits'}</Text>
              <Pick
                value={k === 'safety' ? r.safety : r.credibility}
                choices={{ unknown: 'Unsure', concern: 'Concern', reviewed: 'Reviewed' }}
                change={(value) => save('signal', { key: k, value })}
              />
            </View>
          ))}
          <Text style={s.body}>
            {count(r.checks)}/9 confirmed. Current reviews do not clear intake warnings or establish safety.
          </Text>
          {Object.entries(readiness).map(([key, title]) => (
            <View key={key}>
              <Text style={s.body}>
                {title}
                {transfer?.checks[key] ? ' · ReferralFit ' + transfer.checks[key] : ''}
              </Text>
              <Pick
                choices={{ review: 'Review', confirmed: 'Confirmed', na: 'N/A' }}
                value={r.checks[key] ?? 'review'}
                change={(value) => save('check', { key, value })}
              />
            </View>
          ))}
        </>
      )}
      {tab === 'path' && (
        <>
          <Text style={s.body}>Confirm what happened to start a new checklist. No messages will be sent.</Text>
          <Pick
            choices={Object.fromEntries(Object.keys(outcomes).map((k) => [k, label(k)]))}
            value={choice}
            change={pick}
          />
          {choice && (
            <Action
              title={'Confirm · ' + label(choice)}
              click={async () => {
                if (await save('outcome', { value: choice })) pick('');
              }}
            />
          )}
          {ev && (
            <>
              <Text style={s.h}>
                {label(ev.value)} · {date(ev.at)}
              </Text>
              {outcomes[ev.value as Outcome].slice(1).map((title, i) => (
                <Action
                  key={i}
                  title={title}
                  on={ev.tasks[i] === 'done'}
                  click={() =>
                    save('task', {
                      key: String(i),
                      value: ev.tasks[i] === 'done' ? 'open' : 'done',
                      eventId: ev.id,
                    })
                  }
                />
              ))}
            </>
          )}
          {r.history
            .filter((e) => e.kind === 'outcome' && e.id !== ev?.id)
            .map((e) => (
              <Text key={e.id} style={s.body}>
                {date(e.at)} · {label(e.value)} · {count(e.tasks, 'done')}/3 complete
              </Text>
            ))}
        </>
      )}
      {tab === 'program' && (
        <>
          <Text style={s.h}>{r.name || 'Current program'}</Text>
          <Field
            label="New program name · changing this starts an empty checklist"
            value={name}
            set={type}
            max={100}
          />
          <Action
            title="Start program checklist"
            disabled={!name.trim()}
            click={async () => {
              if (await save('name', { value: name })) type('');
            }}
          />
          {accountability.map((title, i) => (
            <View key={i}>
              <Text style={s.body}>{title}</Text>
              <Pick
                value={r.program[i] ?? 'unknown'}
                choices={{ yes: 'Yes', no: 'No', unknown: 'Unknown', na: 'N/A' }}
                change={(value) => save('program', { key: String(i), value })}
              />
            </View>
          ))}
        </>
      )}
      {tab === 'report' && <SystemReport r={r} save={save} />}
    </>
  );
}
export function Preparation({ link }: { link?: string }) {
  const { data: r, send, busy, failed } = useAccess<Room>(link);
  const [expanded, toggle] = useState<boolean>();
  const open = expanded ?? !!r?.needIntake;
  if (!r) return failed ? <Action title="Private tools unavailable · retry" click={() => send('read')} /> : null;
  const save: Save = async (a, fields) => {
    const ok = await send(a, { ...fields, rev: r.rev });
    if (ok && a === 'baseline') toggle(true);
    return ok;
  };
  const me = r.team?.find((m) => m.id === r.me);
  return (
    <View style={s.card} pointerEvents={busy ? 'none' : 'auto'}>
      <Action
        title={
          open
            ? 'Hide private workspace'
            : r.needIntake
              ? 'Welcome · complete your family support assessment'
              : r.ended
                ? 'Ongoing support and reviews'
                : r.mode === 'member'
                  ? 'Private invitation from ' + r.leader
                  : 'Private intervention preparation'
        }
        click={() => toggle(!open)}
      />
      {busy && <Text style={s.body}>Checking…</Text>}
      {open &&
        (r.needIntake ? (
          <Intake save={save} />
        ) : !r.started ? (
          <>
            <Text style={s.body}>
              Your private workspace keeps drafts separate from family chat and the shared care plan. Invite helpers
              individually after setup.
            </Text>
            <Action title="Start private preparation" click={() => save('create')} />
          </>
        ) : r.mode === 'member' ? (
          me && <Notebook person={me} leader={r.leader} save={save} self={false} />
        ) : (
          <Planning r={r} save={save} />
        ))}
      {open && r.started && <Action title="Refresh saved information" click={() => send('read')} />}
    </View>
  );
}
export function PracticeBrief({ org }: { org: string }) {
  const { data, send } = useAccess<{ rows: Brief[] }>(undefined, org);
  const [all, show] = useState(false);
  if (!data?.rows.length) return null;
  const queue = data.rows
    .map((x) => {
      const milestone = dueDay(x.start);
      const tasks = [
        !x.ended && (x.safety === 'concern' || x.summary?.safety) && 'Review safety privately',
        !x.ended && (x.credibility === 'concern' || x.summary?.credibility) && 'Review credibility',
        x.waiting && 'Respond privately',
        x.event && outcomes[x.event].slice(1).find((_, i) => x.tasks?.[i] !== 'done'),
        Object.values(x.program).includes('no') && 'Review program follow-through',
        milestone > Number(x.review ?? 0) && 'Day ' + milestone + ' review',
        !x.ended && Object.entries(readiness).find(([k]) => !['confirmed', 'na'].includes(x.checks[k]))?.[1],
      ];
      return {
        id: x.id,
        family: x.family,
        rank: tasks.findIndex(Boolean),
        title: tasks.filter(Boolean).slice(0, 2).join(' · '),
      };
    })
    .filter((x) => x.rank >= 0)
    .sort((a, b) => a.rank - b.rank);
  return (
    <View style={s.card}>
      <Text style={s.h}>Morning brief · {new Date().toLocaleDateString()}</Text>
      <Text style={s.body}>{queue.length} private plans need review</Text>
      {queue.slice(0, all ? queue.length : 3).map((x) => (
        <Action
          key={x.id}
          title={x.family + ' · ' + x.title}
          click={() => router.push({ pathname: '/pro/family/[id]', params: { id: x.id, tab: 'tasks' } })}
        />
      ))}
      {queue.length > 3 && <Action title={all ? 'Show fewer' : 'Show all'} click={() => show(!all)} />}
      <Action title="Refresh brief" click={() => send('brief')} />
    </View>
  );
}
