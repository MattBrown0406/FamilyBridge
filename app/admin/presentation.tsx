import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Body, Button, Card, Chips, Field, H2, Label, Row, Screen, Small } from '@/components/ui';
import { colors, space } from '@/theme';
import { Tools } from '@/components/support/Tools';
import { Preferences } from '@/components/support/Notifications';
import {
  pages,
  preview,
  type Entry,
  type Snapshot,
  type Panel,
  type L,
  type Settings,
} from '@/components/support/model';

// All identities and activity in this presentation are fictional. Never mount a live family or practice store here.
function example(l: L): Entry[] {
  const rows = [
    [
      'question',
      'Dana',
      l('What should we bring on visiting day?', '¿Qué llevamos el día de visita?'),
      l('Can we bring a family photo?', '¿Podemos llevar una foto familiar?'),
      'practice',
    ],
    [
      'lesson',
      'Lee',
      l('Our first week together', 'Nuestra primera semana'),
      l(
        'Choose a person for updates. Put one question on the family agenda.',
        'Elige una persona para novedades. Añade una pregunta a la agenda familiar.',
      ),
      'program',
    ],
    [
      'scenario',
      'Lee',
      l('Jordan asks for a hotel tonight.', 'Jordan pide un hotel esta noche.'),
      l(
        'A — Pay the hotel directly\nB — Offer a ride to a safe place\nC — Pause and call together',
        'A — Pagar al hotel\nB — Ofrecer transporte a un lugar seguro\nC — Hacer una pausa y llamar juntos',
      ),
      'shared',
    ],
    [
      'support',
      'Jordan',
      l('What helps me', 'Lo que me ayuda'),
      l(
        'Ask me before offering reminders. I prefer a text after work.',
        'Pregúntame antes de darme recordatorios. Prefiero mensajes después del trabajo.',
      ),
      'family',
    ],
    [
      'readiness',
      'Dana',
      l('Preparing for home', 'Preparación para volver'),
      l(
        'We have a ride. We need to talk about money and weekend support.',
        'Tenemos transporte. Falta hablar de dinero y apoyo los fines de semana.',
      ),
      'practice',
    ],
    [
      'packet',
      'Dana',
      l('Next steps', 'Próximos pasos'),
      l(
        'Keep our weekly Sunday check-in. We need help planning transportation.',
        'Mantener nuestra reunión de los domingos. Necesitamos ayuda con el transporte.',
      ),
      'practice',
    ],
    [
      'note',
      'Lee',
      l('Staff follow-up', 'Seguimiento del equipo'),
      l('Offer the next family workshop.', 'Ofrecer el próximo taller familiar.'),
      'staff',
    ],
  ];
  return rows.map(([kind, name, title, body, audience], i) => ({
    id: 'case-' + i,
    org: 'summit',
    name,
    mine: false,
    kind,
    title,
    body,
    audience,
    created: new Date().toISOString(),
    step: 0,
    replies: kind === 'scenario' ? [{ name: 'Riley', mine: false, message: 'B' }] : [],
  }));
}

export default function Presentation() {
  const { i18n } = useTranslation();
  const l: L = (a, b) => (i18n.language.startsWith('es') ? b : a);
  const [revision, reset] = useState(0);
  return (
    <>
      <Stack.Screen options={{ title: l('Rivera family · Demo', 'Familia Rivera · Demo') }} />
      <Walkthrough key={revision} l={l} reset={() => reset((n) => n + 1)} />
    </>
  );
}
function Walkthrough({ l, reset }: { l: L; reset: () => void }) {
  const [role, switchTo] = useState('Dana'),
    [page, select] = useState('home');
  const [cards, store] = useState(() => example(l));
  const [settings, setSettings] = useState<Record<string, Settings>>({});
  const [messages, post] = useState([
    l('Jordan · Could we plan a ride home together?', 'Jordan · ¿Podemos planear el viaje a casa?'),
  ]);
  const [draft, write] = useState('');
  const staff = role === 'Lee';
  const names: Record<string, string> = { ...pages(l), chat: l('Family chat', 'Chat familiar') };
  const data: Snapshot = {
    self: role,
    owner: staff,
    academy: true,
    live: true,
    plus: true,
    labs: false,
    alerts: [],
    lessons: [],
    prefs: settings[role],
    links: [
      {
        id: 'summit',
        name: 'Summit Treatment Center',
        family: 'rivera',
        familyName: 'Rivera',
        live: true,
        academy: true,
        primary: true,
        lead: 'Lee',
      },
    ],
    people: (staff ? ['Lee', 'Alex'] : ['Dana', 'Riley'])
      .filter((name) => name !== role)
      .map((name) => ({ id: name, name })),
    cards: cards
      .filter(
        (c) =>
          c.name === role ||
          c.audience === 'program' ||
          c.audience === 'shared' ||
          (staff ? ['staff', 'practice'].includes(c.audience) : c.audience === 'family' || c.subject === role),
      )
      .map((c) => ({
        ...c,
        mine: c.name === role,
        replies:
          c.kind === 'scenario' && !staff && !c.replies?.some((r) => r.name === role)
            ? []
            : c.replies?.map((r) => ({ ...r, mine: r.name === role })),
      })),
  };
  const panel: Panel = {
    l,
    busy: false,
    data,
    practice: staff,
    select,
    demo: true,
    presenting: true,
    family: 'rivera',
    send: async (cmd) => {
      if (cmd.op === 'prefs' || cmd.op === 'inherit') {
        const prefs = preview(data, cmd).prefs;
        setSettings((all) => ({ ...all, [role]: prefs! }));
        return true;
      }
      if (cmd.op === 'reply') {
        store((old) =>
          old.map((c) =>
            c.id !== cmd.id
              ? c
              : {
                  ...c,
                  replies: [
                    ...(c.replies ?? []).filter((r) => r.name !== role),
                    { name: role, mine: true, message: cmd.body! },
                  ],
                },
          ),
        );
        return true;
      }
      const next = preview({ ...data, cards }, cmd);
      store(
        next.cards.map((c) =>
          c.name
            ? c
            : {
                ...c,
                name: role,
                audience:
                  c.kind === 'lesson'
                    ? 'program'
                    : c.kind === 'note' || c.kind === 'coverage'
                      ? 'staff'
                      : staff
                        ? 'shared'
                        : c.kind === 'relief'
                          ? 'selected'
                          : c.org
                            ? 'practice'
                            : cmd.share === 'yes' || ['trial', 'scenario', 'win', 'coordination'].includes(c.kind)
                              ? 'family'
                              : 'private',
              },
        ),
      );
      return true;
    },
  };
  const choices = staff
    ? [
        'chat',
        'question',
        'lesson',
        'scenario',
        'readiness',
        'note',
        'coverage',
        'packet',
        'suggest',
        'coordination',
        'celebrate',
        'prefs',
      ]
    : [
        'chat',
        'question',
        'lesson',
        'scenario',
        'road',
        'readiness',
        'packet',
        'coordination',
        'relief',
        'support',
        'trial',
        'repair',
        'date',
        'win',
        'prefs',
      ];
  return (
    <Screen key={role + page}>
      <Card tint={colors.bridgeSoft} style={{ gap: space(2) }}>
        <Label>{l('FICTIONAL FAMILY · NO LIVE MESSAGES', 'FAMILIA FICTICIA · SIN ENVÍOS REALES')}</Label>
        <H2>{staff ? 'Summit Treatment Center' : l('The Rivera family', 'Familia Rivera')}</H2>
        <Chips
          options={['Dana', 'Jordan', 'Lee']}
          value={role}
          labels={{
            Dana: l('Dana · Parent', 'Dana · Madre'),
            Jordan: l('Jordan · Recovery', 'Jordan · Recuperación'),
            Lee: l('Lee · Provider', 'Lee · Profesional'),
          }}
          onChange={(v) => {
            switchTo(v);
            write('');
            select('home');
          }}
        />
        {page === 'home' ? (
          <Body>
            {l(
              'Start with Dana’s question. Switch to Lee to respond, then return to Dana. Try a decision together before Jordan comes home.',
              'Empieza con la pregunta de Dana. Cambia a Lee para responder y vuelve a Dana. Practiquen una decisión antes del regreso de Jordan.',
            )}
          </Body>
        ) : (
          <Button kind="ghost" small title={l('Back to tour', 'Volver al recorrido')} onPress={() => select('home')} />
        )}
        <Row wrap>
          <Button small kind="secondary" icon="refresh" title={l('Reset demo', 'Reiniciar demo')} onPress={reset} />
          <Button small kind="ghost" title={l('Exit demo', 'Salir de demo')} onPress={() => router.replace('/admin')} />
        </Row>
      </Card>
      <Small>
        {l(
          'Use sample details only. Changes stay here until reset or exit. All chat participants in this example consented to sharing.',
          'Usa datos ficticios. Los cambios duran hasta salir o reiniciar. Todos aceptaron compartir el chat de ejemplo.',
        )}
      </Small>
      {page === 'home' ? (
        choices.map((k) => <Button key={k} kind="secondary" title={names[k]} onPress={() => select(k)} />)
      ) : (
        <>
          <H2>{names[page]}</H2>
          {page === 'prefs' ? (
            <Preferences {...panel} />
          ) : page === 'chat' ? (
            <Card style={{ gap: space(2) }}>
              {messages.map((m, i) => (
                <Body key={i}>{m}</Body>
              ))}
              <Field
                label={l('Practice a reply', 'Practicar una respuesta')}
                value={draft}
                onChangeText={write}
                maxLength={500}
              />
              <Button
                disabled={!draft.trim()}
                title={l('Send in demo', 'Enviar en demo')}
                onPress={() => {
                  post([...messages, role + ' · ' + draft.trim()]);
                  write('');
                }}
              />
            </Card>
          ) : (
            <Tools {...panel} page={page} />
          )}
        </>
      )}
    </Screen>
  );
}
