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
const {rows} = parseEvents(source,'Arts','2026-12-01');
assert.deepEqual(rows.map(a=>a.start),['2027-01-12 14:00','2027-01-26 14:00','2027-01-14 12:00','2027-01-13']);
assert.equal(rows.at(-1).end,'2027-01-14');
assert(!JSON.stringify(rows).includes('private join link'));
assert.throws(()=>parseEvents('invalid file','Arts','2026-12-01'));
