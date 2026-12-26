import { CalendarInvite } from './CalendarInvite';
import * as DocumentPicker from 'expo-document-picker';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { DateTimeField } from '@/components/DateTimeField';
import { Body, Button, Card, Chips, Field, H2, Label, Small } from '@/components/ui';
import { addDays, fmtWhen } from '@/lib/dates';
import { uid } from '@/lib/id';
import { meetingProvider, type Audience, type Item, type Kind } from '@/lib/partnerPrograms';
import { supabase } from '@/lib/supabase';
import { useNow } from '@/lib/useNow';
import { colors, space } from '@/theme';
import type { Panel } from './usePartner';

const gap = { gap: space(2) };
const tomorrow = () => {
  const d = addDays(new Date(), 1);
  d.setMinutes(0, 0, 0);
  return d;
};
export function Composer({ panel, targeted, lesson }: { panel: Panel; targeted: boolean; lesson: boolean }) {
  const { t } = useTranslation('partners');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [exercise, setExercise] = useState('');
  const [poll, setPoll] = useState('');
  const [url, setUrl] = useState('');
  const [at, setAt] = useState(tomorrow);
  const [audience, setAudience] = useState<Audience>(targeted ? 'family' : 'current');
  const [file, pick] = useState<DocumentPicker.DocumentPickerAsset>();
  const [err, error] = useState(false);
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  const now = useNow();
  const kind: Kind = lesson ? 'lesson' : targeted ? 'meeting' : 'workshop';
  const provider = meetingProvider(url.trim());
  const choices: Audience[] = panel.data.academy ? ['current', 'alumni', 'both'] : ['current'];
  const busy = panel.busy || sending;
  const valid = title.trim() && (lesson ? exercise.trim() && body.trim() : provider && at.getTime() > now);
  const choose = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: 'video/mp4',
        multiple: false,
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if ((asset.size ?? 0) > 52428800) throw new Error();
      pick(asset);
      error(false);
    } catch {
      error(true);
    }
  };
  // Reuse the same ID after an uncertain network response so retrying can't double-book.
  const pending = useRef<{ signature: string; id: string; uploaded: boolean } | undefined>(undefined);
  const post = async () => {
    if (!valid || lock.current || busy) return;
    lock.current = true;
    setSending(true);
    error(false);
    try {
      const signature = JSON.stringify([title, body, exercise, poll, audience, url, at, file?.uri]);
      if (pending.current?.signature !== signature) pending.current = { signature, id: uid(), uploaded: false };
      const request = pending.current;
      const video = file ? panel.org + '/' + request.id + '.mp4' : undefined;
      if (file && video && !request.uploaded) {
        if (!supabase || panel.demo) throw new Error();
        const bytes = await (await fetch(file.uri)).arrayBuffer();
        if (!bytes.byteLength || bytes.byteLength > 52428800) throw new Error();
        const result = await supabase.storage
          .from('academy-video')
          .upload(video, bytes, { contentType: 'video/mp4', upsert: false });
        if (result.error) throw result.error;
        request.uploaded = true;
      }
      if (
        await panel.send({
          op: 'publish',
          id: request.id,
          kind,
          title: title.trim(),
          body: body.trim(),
          exercise: exercise.trim(),
          audience,
          poll: panel.data.academy ? poll.trim() : '',
          video,
          at: lesson ? undefined : at.toISOString(),
          url: lesson ? undefined : url.trim(),
        })
      ) {
        setTitle('');
        setBody('');
        setExercise('');
        setUrl('');
        setPoll('');
        pick(undefined);
        pending.current = undefined;
      }
    } catch {
      error(true);
    } finally {
      lock.current = false;
      setSending(false);
    }
  };
  return (
    <Card style={gap}>
      <H2>{t('compose.' + kind)}</H2>
      {!targeted ? (
        <Chips
          options={choices}
          value={audience}
          disabled={busy}
          onChange={setAudience}
          labels={Object.fromEntries(choices.map((k) => [k, t('audience.' + k)]))}
        />
      ) : (
        <Small>{t('audience.family')}</Small>
      )}
      <Field label={t('name')} value={title} onChangeText={setTitle} maxLength={120} editable={!busy} />
      <Field
        label={t(lesson ? 'lessonBody' : 'details')}
        value={body}
        onChangeText={setBody}
        multiline
        maxLength={5000}
        editable={!busy}
      />
      {lesson ? (
        <>
          <Field
            label={t('exercise')}
            value={exercise}
            onChangeText={setExercise}
            multiline
            maxLength={600}
            editable={!busy}
          />
          {file ? (
            <Button
              kind="ghost"
              title={t('removeVideo', { name: file.name })}
              disabled={busy}
              onPress={() => pick(undefined)}
            />
          ) : (
            <Button
              kind="secondary"
              icon="videocam"
              title={t('addVideo')}
              disabled={busy || panel.demo}
              onPress={choose}
            />
          )}
        </>
      ) : (
        <>
          <DateTimeField value={at} onChange={setAt} minimumDate={new Date(now)} label={t('time')} />
          <Field
            label={t('link')}
            value={url}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setUrl}
            maxLength={2048}
            editable={!busy}
          />
          <Small>{provider ?? t('providers')}</Small>
        </>
      )}
      {panel.data.academy && !targeted ? (
        <Field label={t('poll')} value={poll} maxLength={240} editable={!busy} onChangeText={setPoll} />
      ) : null}
      <Small>{t('publishing')}</Small>
      {err ? <Small style={{ color: colors.coralDeep }}>{t('uploadError')}</Small> : null}
      <Button disabled={!valid || busy} title={t(lesson ? 'publish' : 'schedule')} onPress={post} />
    </Card>
  );
}

export function Activity({ panel, item, staff }: { panel: Panel; item: Item; staff: boolean }) {
  const { t } = useTranslation('partners');
  const [failed, fail] = useState(false);
  const now = useNow();
  const { busy, send } = panel;
  const { id, at, url } = item;
  const provider = url && meetingProvider(url);
  const open = async (video: boolean) => {
    fail(false);
    try {
      if (video && item.video && supabase) {
        const { data } = await supabase.storage.from('academy-video').createSignedUrl(item.video, 900);
        if (!data?.signedUrl) throw new Error();
        await Linking.openURL(data.signedUrl);
      } else if (!video && url && provider) await Linking.openURL(url);
    } catch {
      fail(true);
    }
  };
  const votes = ['yes', 'unsure', 'no'];
  return (
    <Card style={gap}>
      <Label>
        {t('kind.' + item.kind)} · {t('audience.' + item.audience)}
      </Label>
      <H2>{item.title}</H2>
      {item.body ? <Body>{item.body}</Body> : null}
      {at ? <Body>{fmtWhen(at)}</Body> : null}
      {item.video ? <Button title={t('watch')} icon="play" onPress={() => open(true)} /> : null}
      {item.exercise ? (
        <>
          <Label>{t('exercise')}</Label>
          <Body>{item.exercise}</Body>
        </>
      ) : null}
      {at && provider ? (
        <>
          {!staff && new Date(at).getTime() > now ? (
            <Button
              kind="secondary"
              title={t(item.going ? 'withdraw' : 'rsvp')}
              disabled={busy}
              onPress={() => send({ op: 'rsvp', id, on: !item.going })}
            />
          ) : null}
          <CalendarInvite id={id} at={at} url={url} />
          <Small>{t('external')}</Small>
          <Button title={t('join', { provider })} icon="videocam" onPress={() => open(false)} />
        </>
      ) : null}
      {failed ? <Small>{t('openError')}</Small> : null}
      {item.poll ? (
        <View style={gap}>
          <Label>{t('vote')}</Label>
          <Body>{item.poll}</Body>
          <Small>{t('pollPrivacy')}</Small>
          {!staff && !item.vote
            ? votes.map((key, i) => (
                <Button
                  small
                  kind="secondary"
                  key={key}
                  title={t(key)}
                  disabled={busy}
                  onPress={() => send({ op: 'vote', id, vote: i + 1 })}
                />
              ))
            : null}
          {item.vote ? <Small>{t('yourVote', { choice: t(votes[item.vote - 1]) })}</Small> : null}
          {item.votes ? <Body>{votes.map((key, i) => t(key) + ' ' + item.votes![i]).join(' · ')}</Body> : null}
        </View>
      ) : null}
      {staff ? (
        <>
          <Small>{t(item.kind === 'lesson' ? 'completions' : 'attending', { n: item.responses ?? 0 })}</Small>
          <ConfirmButton
            disabled={busy}
            title={t(item.kind === 'lesson' ? 'archive' : 'cancel')}
            message={t('removeConfirm')}
            onConfirm={() => send({ op: 'archive', id })}
          />
        </>
      ) : item.kind === 'lesson' ? (
        <Button
          kind={item.done ? 'success' : 'primary'}
          title={t(item.done ? 'done' : 'finish')}
          disabled={busy || item.done}
          onPress={() => send({ op: 'complete', id })}
        />
      ) : null}
    </Card>
  );
}
