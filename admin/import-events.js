import ICAL from './ical-2.2.1.js';

const eastern = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit',minute:'2-digit'
});
const localZones = ['America/New_York','US/Eastern','Eastern Standard Time','America/Detroit'];
function local(time, zone) {
  if (time.isDate) return time.toString();
  if (time.zone.tzid === 'floating') {
    if (zone && !localZones.includes(zone)) throw Error('No time zone definition for '+zone);
    return time.toString().slice(0,16).replace('T',' ');
  }
  return eastern.format(time.toJSDate());
}
const excluded = c => ['PRIVATE','CONFIDENTIAL'].includes(String(c.getFirstPropertyValue('class')).toUpperCase()) ||
  String(c.getFirstPropertyValue('status')).toUpperCase()==='CANCELLED';

// Keep only public display fields. Organizer, attendees, invitations, meeting
// passwords, attachments, raw UIDs and notes never enter the published file.
export function parseEvents(source, department, today) {
  const cal = new ICAL.Component(ICAL.parse(source.trim().replace(/^\uFEFF/,'')));
  if (cal.name!=='vcalendar' || String(cal.getFirstPropertyValue('method')).toUpperCase()==='CANCEL')
    throw Error('Choose an iCalendar export, not a cancellation.');
  const rows = [], warnings = new Set();
  const last = new Date(today);
  last.setUTCFullYear(last.getUTCFullYear()+1);
  const until = last.toISOString().slice(0,10);
  const components = cal.getAllSubcomponents('vevent');
  for (const c of components) {
    if (excluded(c)) { warnings.add('Skipped private or cancelled events.'); continue; }
    if (c.hasProperty('recurrence-id')) continue;
    try {
      const event = new ICAL.Event(c);
      const zone = c.getFirstProperty('dtstart')?.getParameter('tzid');
      const add = (item, start, end) => {
        if (excluded(item.component)) return;
        const title = item.summary?.trim();
        if (!title) { warnings.add('Skipped untitled events.'); return; }
        const from = local(start,zone);
        let to = local(end,zone);
        if (start.isDate && to > from) to = new Date(Date.parse(to)-86400000).toISOString().slice(0,10);
        if (to.slice(0,10)<today || from.slice(0,10)>until) return;
        if (to < from) throw Error('Invalid end time');
        rows.push({title, department, start:from, end:to, location:item.location || '', url:''});
      };
      if (!event.isRecurring()) add(event,event.startDate,event.endDate);
      else {
        const rule=c.getFirstPropertyValue('rrule');
        if (['SECONDLY','MINUTELY','HOURLY'].includes(rule?.freq)) throw Error('Unsupported high-frequency recurrence');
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
  return {rows,warnings:[...warnings]};
}
