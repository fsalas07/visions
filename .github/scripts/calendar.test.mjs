import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEvents } from '../../admin/import-events.js';

const source = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:1
DTSTART;TZID=America/New_York:20270112T140000
DTEND;TZID=America/New_York:20270112T150000
RRULE:FREQ=WEEKLY;COUNT=3
EXDATE;TZID=America/New_York:20270119T140000
SUMMARY:Club meeting
DESCRIPTION:private join link
END:VEVENT
BEGIN:VEVENT
UID:2
DTSTART:20270114T170000Z
DTEND:20270114T190000Z
SUMMARY:Arts fair
END:VEVENT
BEGIN:VEVENT
UID:3
DTSTART;VALUE=DATE:20270113
DTEND;VALUE=DATE:20270115
SUMMARY:Registration
END:VEVENT
BEGIN:VEVENT
UID:4
DTSTART:20270114T170000Z
SUMMARY:Private invite
CLASS:PRIVATE
END:VEVENT
END:VCALENDAR`;

test('parseEvents handles recurrence, EXDATE, UTC, all-day, and privacy stripping', () => {
  const { rows } = parseEvents(source, 'Arts', '2026-12-01');
  assert.deepEqual(rows.map(a => a.start), ['2027-01-12 14:00', '2027-01-26 14:00', '2027-01-14 12:00', '2027-01-13']);
  assert.equal(rows.at(-1).end, '2027-01-14');
  assert(!JSON.stringify(rows).includes('private join link'));
  assert.throws(() => parseEvents('invalid file', 'Arts', '2026-12-01'));
});

test('parseEvents rejects secondary high-frequency RRULE and cancellations', () => {
  const multiRule = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:5
DTSTART:20270112T140000Z
DTEND:20270112T150000Z
RRULE:FREQ=WEEKLY;COUNT=2
RRULE:FREQ=SECONDLY;COUNT=5
SUMMARY:Burst event
END:VEVENT
END:VCALENDAR`;
  const { rows, warnings } = parseEvents(multiRule, 'Clubs', '2026-12-01');
  assert.equal(rows.length, 0);
  assert(warnings.some(w => w.includes('high-frequency')));
  assert.throws(() => parseEvents('BEGIN:VCALENDAR\nMETHOD:CANCEL\nEND:VCALENDAR', 'Clubs', '2026-12-01'));
});

test('parseEvents caps summary/location length, uses h23 midnight, and checks dtend TZID', () => {
  const longTitle = 'A'.repeat(250);
  const longLocation = 'B'.repeat(260);
  const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:6
DTSTART:20270314T050000Z
DTEND:20270314T080000Z
SUMMARY:${longTitle}
LOCATION:${longLocation}
END:VEVENT
BEGIN:VEVENT
UID:7
DTSTART;TZID=America/New_York:20270112T100000
DTEND;TZID=America/Unknown:20270112T110000
SUMMARY:Bad end zone
END:VEVENT
END:VCALENDAR`;
  const { rows, warnings } = parseEvents(ics, 'News', '2026-12-01');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title.length, 180);
  assert.equal(rows[0].location.length, 200);
  assert.equal(rows[0].start, '2027-03-14 00:00');
  assert.equal(rows[0].end, '2027-03-14 04:00');
  assert(warnings.some(w => w.includes('No time zone definition for America/Unknown')));
});

test('parseEvents handles multi-VCALENDAR arrays and caps total imported events at 500', () => {
  const multi = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:a
DTSTART:20270110T170000Z
SUMMARY:First
END:VEVENT
END:VCALENDAR
BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:b
DTSTART:20270111T170000Z
SUMMARY:Second
END:VEVENT
END:VCALENDAR`;
  const parsed = parseEvents(multi, 'Sports', '2026-12-01');
  assert.deepEqual(parsed.rows.map(r => r.title), ['First', 'Second']);

  const daily = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:many
DTSTART:20270101T170000Z
RRULE:FREQ=DAILY;COUNT=600
SUMMARY:Daily standup
END:VEVENT
END:VCALENDAR`;
  const capped = parseEvents(daily, 'News', '2026-12-01');
  assert(capped.rows.length <= 500);
});
