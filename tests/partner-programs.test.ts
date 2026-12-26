import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stageDates, meetingProvider, primaryEligible, showMetric } from '../src/lib/partnerPrograms';
import { calendarDetails, invitation } from '../src/lib/programCalendar';

test('discharge takes local calendar days across leap day and DST', () => {
  assert.deepEqual(
    stageDates('2028-03-01').map((s) => s.date),
    ['2028-02-23', '2028-03-01', '2028-03-31', '2028-04-30', '2028-05-30'],
  );
  assert.equal(primaryEligible('outpatient'), true);
  assert.equal(primaryEligible('treatment_center'), true);
  assert.equal(primaryEligible('interventionist'), false);
  assert.equal(primaryEligible('therapist'), false);
});

test('calendar times are absolute and the invite includes only a generic title and approved link', () => {
  const event = {
    id: 'demo',
    at: '2026-11-01T01:30:00-07:00',
    url: 'https://us02web.zoom.us/j/123?pwd=' + 'x'.repeat(100),
  };
  const text = invitation(event, 'Appointment', new Date('2026-10-01T00:00:00Z'));
  assert.match(text, /DTSTART:20261101T083000Z\r\nDTEND:20261101T093000Z/);
  assert.ok(text.split('\r\n').every((line) => Buffer.byteLength(line) <= 75));
  assert.ok(text.replaceAll('\r\n ', '').includes('URL:' + event.url));
  assert.match(text, /CLASS:PRIVATE\r\nSUMMARY:Appointment/);
  assert.doesNotMatch(text, /ATTENDEE/);
  assert.throws(() => calendarDetails({ ...event, at: 'unknown' }, 'Appointment'));
  assert.equal(calendarDetails({ ...event, url: 'https://unknown.org/j/abc' }, 'Appointment').notes, undefined);
});

test('meeting links accept the three supported services', () => {
  assert.equal(meetingProvider('https://us02web.zoom.us/j/123'), 'Zoom');
  assert.equal(meetingProvider('https://meet.google.com/abc-defg-hij'), 'Google Meet');
  assert.equal(meetingProvider('https://teams.microsoft.com/l/meetup-join/19%3ameeting'), 'Microsoft Teams');
  assert.equal(meetingProvider('https://teams.live.com/meet/123'), 'Microsoft Teams');
  for (const value of [
    'http://zoom.us/j/1',
    'https://zoom.us.bad.example/j/1',
    'https://meet.google.com/',
    'https://teams.microsoft.com/path\nextra',
  ]) {
    assert.equal(meetingProvider(value), null);
  }
});

test('outcomes hide small groups independently for each metric', () => {
  assert.equal(showMetric({ practice_day30: { n: 9, value: 70 } }, 'day30', 'practice'), '—');
  assert.equal(showMetric({ peers_day30: { n: 29, value: 70 } }, 'day30', 'peers'), '—');
  assert.equal(showMetric({ practice_day30: { n: 10, value: 70 } }, 'day30', 'practice'), '70% (n=10)');
  assert.equal(showMetric({ peers_agreement: { n: 30, value: 4.2 } }, 'agreement', 'peers'), '4.2/5 (n=30)');
});
