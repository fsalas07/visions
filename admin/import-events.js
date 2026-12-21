import ICAL from './ical-2.2.1.js';

const MAX_TITLE = 180;
const MAX_LOCATION = 200;
const FREQ_LABELS = { DAILY: 'Daily', WEEKLY: 'Weekly', MONTHLY: 'Monthly', YEARLY: 'Yearly' };
const FREQ_UNITS = { DAILY: 'days', WEEKLY: 'weeks', MONTHLY: 'months', YEARLY: 'years' };
const eastern = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'America/New_York', hourCycle:'h23', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit'
});
const localZones = ['America/New_York','US/Eastern','Eastern Standard Time','America/Detroit'];
function local(time, zone) {
  if (!time) throw Error('Missing event date');
  if (time.isDate) return time.toString();
  if (time.zone.tzid === 'floating') {
    if (zone && !localZones.includes(zone)) throw Error('No time zone definition for '+zone);
    return time.toString().slice(0,16).replace('T',' ');
  }
  return eastern.format(time.toJSDate());
}
const excluded = c => ['PRIVATE','CONFIDENTIAL'].includes(String(c.getFirstPropertyValue('class') ?? '').trim().toUpperCase()) ||
  String(c.getFirstPropertyValue('status') ?? '').trim().toUpperCase()==='CANCELLED';

function formatRecurrence(component) {
  const props = component.getAllProperties('rrule');
  if (!props.length) return component.hasProperty('rdate') ? 'Repeats' : '';
  const rule = props[0].getFirstValue();
  const base = FREQ_LABELS[rule?.freq];
  if (!base) return 'Repeats';
  const count = Number(rule.interval);
  const label = count > 1 && FREQ_UNITS[rule.freq] ? `Every ${Math.floor(count)} ${FREQ_UNITS[rule.freq]}` : base;
  const suffix = props.length > 1 ? ' (multiple rules)' : '';
  return (label + suffix).slice(0, 80);
}

// Keep only public display fields. Organizer, attendees, invitations, meeting
// passwords, attachments, raw UIDs and notes never enter the published file.
export function parseEvents(source, department, today) {
  const parsed = ICAL.parse(String(source ?? '').trim().replace(/^\uFEFF/,''));
  const rawCalendars = Array.isArray(parsed) && typeof parsed[0] !== 'string' ? parsed : [parsed];
  const calendars = rawCalendars.map(item => new ICAL.Component(item)).filter(cal => cal.name === 'vcalendar');
  if (!calendars.length) throw Error('Choose an iCalendar export, not a cancellation.');
  for (const cal of calendars) {
    if (String(cal.getFirstPropertyValue('method') ?? '').trim().toUpperCase()==='CANCEL')
      throw Error('Choose an iCalendar export, not a cancellation.');
  }
  const rows = [], warnings = new Set();
  const last = new Date(today);
  if (!Number.isFinite(last.getTime())) throw Error('Invalid reference date.');
  last.setUTCFullYear(last.getUTCFullYear()+1);
  const until = last.toISOString().slice(0,10);
  for (const cal of calendars) {
    const components = cal.getAllSubcomponents('vevent');
    for (const c of components) {
      if (excluded(c)) { warnings.add('Skipped private or cancelled events.'); continue; }
      if (c.hasProperty('recurrence-id')) continue;
      try {
        const event = new ICAL.Event(c);
        const startZone = c.getFirstProperty('dtstart')?.getParameter('tzid');
        const endZone = c.getFirstProperty('dtend')?.getParameter('tzid') || startZone;
        const recurrence = event.isRecurring() ? formatRecurrence(c) : '';
        const add = (item, start, end) => {
          if (excluded(item.component)) return;
          const rawTitle = typeof item.summary === 'string' ? item.summary.trim() : '';
          if (!rawTitle) { warnings.add('Skipped untitled events.'); return; }
          if (rawTitle.length > MAX_TITLE) warnings.add('Long titles were shortened to 180 characters.');
          const rawLocation = typeof item.location === 'string' ? item.location.trim() : '';
          if (rawLocation.length > MAX_LOCATION) warnings.add('Long locations were shortened to 200 characters.');
          const itemStartZone = item.component.getFirstProperty('dtstart')?.getParameter('tzid') || startZone;
          const itemEndZone = item.component.getFirstProperty('dtend')?.getParameter('tzid') || (item.component.hasProperty('dtend') ? undefined : itemStartZone) || endZone;
          const from = local(start, itemStartZone);
          let to = local(end, itemEndZone);
          if (start.isDate && to > from) {
            const parsedEnd = Date.parse(to);
            if (!Number.isFinite(parsedEnd)) throw Error('Invalid end date');
            to = new Date(parsedEnd-86400000).toISOString().slice(0,10);
          }
          if (to.slice(0,10)<today || from.slice(0,10)>until) return;
          if (to < from) throw Error('Invalid end time');
          const row = {
            title: rawTitle.slice(0, MAX_TITLE),
            department,
            start: from,
            end: to,
            location: rawLocation.slice(0, MAX_LOCATION),
            url: ''
          };
          if (recurrence) row.recurrence = recurrence;
          rows.push(row);
        };
        if (!event.isRecurring()) add(event,event.startDate,event.endDate);
        else {
          for (const prop of c.getAllProperties('rrule')) {
            const rule = prop.getFirstValue();
            if (['SECONDLY','MINUTELY','HOURLY'].includes(rule?.freq)) throw Error('Unsupported high-frequency recurrence');
          }
          const it=event.iterator();
          for (let i=0; i<5000; i++) {
            const time=it.next();
            if (!time || time.toString().slice(0,10)>until || rows.length>=500) break;
            const o=event.getOccurrenceDetails(time);
            add(o.item,o.startDate,o.endDate);
            if (i===4999) warnings.add('Recurrence limit reached. Check event dates.');
          }
        }
        if (rows.length>=500) { warnings.add('Import limited to 500 events.'); break; }
      } catch (error) { warnings.add('Skipped an event. '+error.message); }
    }
    if (rows.length>=500) break;
  }
  return {rows,warnings:[...warnings]};
}
