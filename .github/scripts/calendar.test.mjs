import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEvents } from '../../admin/import-events.js';
import { diffDepartmentEvents, findOverlaps } from '../../admin/calendar-editor.js';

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
BEGIN:VEVENT
UID:5
DTSTART:20270115T170000Z
SUMMARY:Confidential invite
CLASS:CONFIDENTIAL
END:VEVENT
BEGIN:VEVENT
UID:6
DTSTART:20270116T170000Z
SUMMARY:Cancelled invite
STATUS:CANCELLED
END:VEVENT
END:VCALENDAR`;

test('parseEvents handles recurrence, EXDATE, UTC, all-day, recurrence badge, and privacy stripping', () => {
  const { rows, warnings } = parseEvents(source, 'Arts', '2026-12-01');
  assert.deepEqual(rows.map(a => a.start), ['2027-01-12 14:00', '2027-01-26 14:00', '2027-01-14 12:00', '2027-01-13']);
  assert.equal(rows[0].recurrence, 'Weekly');
  assert.equal(rows[2].recurrence, undefined);
  assert.equal(rows.at(-1).end, '2027-01-14');
  assert(!JSON.stringify(rows).includes('private join link'));
  assert(!JSON.stringify(rows).includes('Confidential'));
  assert(!JSON.stringify(rows).includes('Cancelled'));
  assert(warnings.some(w => w.includes('private or cancelled')));
  assert.throws(() => parseEvents('invalid file', 'Arts', '2026-12-01'));
});

test('parseEvents handles RECURRENCE-ID override cleanly', () => {
  const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:series-1
DTSTART;TZID=America/New_York:20270202T140000
DTEND;TZID=America/New_York:20270202T150000
RRULE:FREQ=WEEKLY;COUNT=2
SUMMARY:Staff meeting
LOCATION:Room 101
END:VEVENT
BEGIN:VEVENT
UID:series-1
RECURRENCE-ID;TZID=America/New_York:20270209T140000
DTSTART;TZID=America/New_York:20270209T160000
DTEND;TZID=America/New_York:20270209T170000
SUMMARY:Staff meeting moved
LOCATION:Room 202
END:VEVENT
END:VCALENDAR`;
  const { rows } = parseEvents(ics, 'News', '2026-12-01');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].start, '2027-02-02 14:00');
  assert.equal(rows[1].start, '2027-02-09 16:00');
  assert.equal(rows[1].location, 'Room 202');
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
UID:many-1
DTSTART:20270101T170000Z
RRULE:FREQ=DAILY;COUNT=300
SUMMARY:Daily standup 1
END:VEVENT
BEGIN:VEVENT
UID:many-2
DTSTART:20270101T190000Z
RRULE:FREQ=DAILY;COUNT=300
SUMMARY:Daily standup 2
END:VEVENT
END:VCALENDAR`;
  const capped = parseEvents(daily, 'News', '2026-12-01');
  assert.equal(capped.rows.length, 500);
  assert(capped.warnings.some(w => w.includes('500')));
});

test('findOverlaps and diffDepartmentEvents report timed overlaps and replacement diffs accurately', () => {
  const a = { department: 'Arts', title: 'Meeting A', start: '2027-02-01 10:00', end: '2027-02-01 11:30', location: 'R1', url: '' };
  const b = { department: 'Arts', title: 'Meeting B', start: '2027-02-01 11:00', end: '2027-02-01 12:00', location: 'R2', url: '' };
  const c = { department: 'Arts', title: 'Back-to-back', start: '2027-02-01 12:00', end: '2027-02-01 13:00', location: 'R3', url: '' };
  const overlaps = findOverlaps([a, b, c]);
  assert(overlaps.has(a));
  assert(overlaps.has(b));
  assert(!overlaps.has(c));

  const other = { department: 'Sports', title: 'Game', start: '2027-02-01 10:00', end: '2027-02-01 12:00', location: 'Gym', url: '' };
  const diff = diffDepartmentEvents([a, b, other], 'Arts', [
    { ...a, location: 'R10' },
    c
  ]);
  assert.equal(diff.added.length, 1);
  assert.equal(diff.added[0].title, 'Back-to-back');
  assert.equal(diff.removed.length, 1);
  assert.equal(diff.removed[0].title, 'Meeting B');
  assert.equal(diff.changed.length, 1);
  assert.deepEqual(diff.changed[0].fields, ['location']);
});
