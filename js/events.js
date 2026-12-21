(() => {
  const el = id => document.getElementById(id);
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/New_York' });
  const iso = d => d.toISOString().slice(0,10);
  const date = (d, options) => new Date(d).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
  const clocks = s => {
    const raw = String(s || '').trim().replace(' ', 'T');
    if (!raw) return '';
    const hasZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(raw);
    const d = new Date(hasZone ? raw : raw + 'Z');
    if (!Number.isFinite(d.getTime())) return '';
    return d.toLocaleTimeString('en-US',
      { timeZone: hasZone ? 'America/New_York' : 'UTC', hour: 'numeric', minute: '2-digit' });
  };
  const decode = value => {
    const safe = String(value || '').replaceAll('<', '&lt;');
    const doc = new DOMParser().parseFromString(safe, 'text/html');
    return doc.documentElement.textContent || '';
  };
  const cleanText = s => String(s ?? '')
    .replace(/[\r\n\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]+/g, ' ')
    .replace(/([\\;,])/g, '\\$1');
  const cleanToken = s => String(s ?? '').replace(/[\r\n\u0000-\u001F\u007F]+/g, '');
  const cleanFilename = s => String(s ?? 'event').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'event';
  const foldIcs = line => {
    const encoder = new TextEncoder();
    const out = [];
    let current = '', bytes = 0;
    for (const ch of line) {
      const size = encoder.encode(ch).length;
      const limit = out.length ? 74 : 75;
      if (bytes + size > limit) { out.push(current); current = ch; bytes = size; }
      else { current += ch; bytes += size; }
    }
    out.push(current);
    return out.join('\r\n ');
  };
  const safeHttpsUrl = value => {
    try {
      const u = new URL(String(value || '').trim());
      return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';
    } catch { return ''; }
  };
  const utcStamp = s => {
    const raw = String(s || '').trim().replace(' ', 'T');
    if (!raw) return '';
    const hasZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(raw);
    const d = new Date(hasZone ? raw : raw + 'Z');
    if (!Number.isFinite(d.getTime())) return '';
    return d.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  };
  const localStamp = s => {
    const m = String(s || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
    return m ? `${m[1]}${m[2]}${m[3]}T${m[4]}${m[5]}${m[6] || '00'}` : '';
  };
  const NY_VTIMEZONE = [
    'BEGIN:VTIMEZONE',
    'TZID:America/New_York',
    'BEGIN:DAYLIGHT',
    'TZOFFSETFROM:-0500',
    'TZOFFSETTO:-0400',
    'TZNAME:EDT',
    'DTSTART:19700308T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU',
    'END:DAYLIGHT',
    'BEGIN:STANDARD',
    'TZOFFSETFROM:-0400',
    'TZOFFSETTO:-0500',
    'TZNAME:EST',
    'DTSTART:19701101T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU',
    'END:STANDARD',
    'END:VTIMEZONE'
  ];
  let month = new Date(today.slice(0,7) + '-01');
  let events = [], selected = '', filterGroup = '', request, status;
  const cache = new Map();
  let departmentsPromise = null;
  function normalizeDeptList(list) {
    if (!Array.isArray(list)) return null;
    return list.filter(e => e && typeof e.start === 'string' && typeof e.title === 'string').map(e => ({
      title: e.title,
      department: e.department || '',
      venue: { venue: e.location || '' },
      url: safeHttpsUrl(e.url),
      id: 'dept-' + encodeURIComponent(e.title + '-' + e.start),
      all_day: e.start.length === 10,
      start_date: e.start,
      end_date: typeof e.end === 'string' && e.end ? e.end : e.start,
      recurrence: typeof e.recurrence === 'string' ? e.recurrence.slice(0, 120) : '',
      recurring: Boolean(e.recurring || e.recurrence)
    }));
  }
  function loadDepartments() {
    if (!departmentsPromise) {
      departmentsPromise = fetch('/assets/department-events.json', {cache:'no-cache',signal:AbortSignal.timeout(8000)})
        .then(async res => {
          if (!res.ok) throw Error();
          const payload = await res.json();
          const list = Array.isArray(payload) ? payload : JSON.parse(payload.schedule || '[]');
          const normalized = normalizeDeptList(list);
          if (!normalized) throw Error();
          return normalized;
        }).catch(() => {
          departmentsPromise = null;
          return null;
        });
    }
    return departmentsPromise;
  }
  const labelFor = e => e.department ? e.title : decode(e.title);
  const venueFor = e => e.department ? (e.venue?.venue || '') : decode(e.venue?.venue);
  const groupsFor = e => {
    const out = [];
    if (e.department) out.push(String(e.department).trim());
    if (Array.isArray(e.categories)) {
      for (const c of e.categories) {
        const name = decode(c?.name).trim();
        if (name) out.push(name);
      }
    }
    return [...new Set(out.filter(Boolean))];
  };
  const isRecurring = e => Boolean(e.recurring || e.is_recurring || e.recurrence);
  const signature = e => e.start_date.slice(0,16)+'|'+labelFor(e).trim().replace(/\s+/g,' ').toLowerCase();
  const covers = (e, d) => e.start_date.slice(0,10) <= d && e.end_date.slice(0,10) >= d;
  function buildVEvent(e) {
    const uid = cleanToken(e.id || 'event');
    const url = safeHttpsUrl(e.url);
    const vevent = [
      'BEGIN:VEVENT',
      'UID:' + uid + '@pccc.edu',
      'DTSTAMP:' + utcStamp(new Date().toISOString()),
      'SUMMARY:' + cleanText(labelFor(e)),
      'LOCATION:' + cleanText(venueFor(e))
    ];
    if (url) vevent.push('URL:' + cleanToken(url));
    let needsNyTz = false;
    if (e.all_day) {
      const startDay = String(e.start_date || '').slice(0, 10);
      const endDay = String(e.end_date || startDay).slice(0, 10);
      const endMs = Date.parse(endDay);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDay) || !Number.isFinite(endMs)) return null;
      vevent.push('DTSTART;VALUE=DATE:' + startDay.replaceAll('-', ''),
        'DTEND;VALUE=DATE:' + iso(new Date(endMs + 86400000)).replaceAll('-', ''));
    } else if (e.department) {
      const dtStart = localStamp(e.start_date);
      const dtEnd = localStamp(e.end_date);
      if (!dtStart) return null;
      needsNyTz = true;
      vevent.push('DTSTART;TZID=America/New_York:' + dtStart);
      if (dtEnd && dtEnd > dtStart) vevent.push('DTEND;TZID=America/New_York:' + dtEnd);
    } else {
      const dtStart = utcStamp(e.utc_start_date);
      const dtEnd = utcStamp(e.utc_end_date);
      if (dtStart) {
        vevent.push('DTSTART:' + dtStart);
        if (dtEnd && dtEnd > dtStart) vevent.push('DTEND:' + dtEnd);
      } else {
        const localStart = localStamp(e.start_date);
        const localEnd = localStamp(e.end_date);
        if (!localStart) return null;
        needsNyTz = true;
        vevent.push('DTSTART;TZID=America/New_York:' + localStart);
        if (localEnd && localEnd > localStart) vevent.push('DTEND;TZID=America/New_York:' + localEnd);
      }
    }
    vevent.push('END:VEVENT');
    return { lines: vevent, needsNyTz, uid };
  }
  function buildCalendar(eventList) {
    const vevents = [];
    let needsNyTz = false;
    for (const e of eventList) {
      const built = buildVEvent(e);
      if (!built) continue;
      if (built.needsNyTz) needsNyTz = true;
      vevents.push(...built.lines);
    }
    if (!vevents.length) return '';
    const header = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Panther Vision//PCCC//EN'];
    if (needsNyTz) header.push(...NY_VTIMEZONE);
    return [...header, ...vevents, 'END:VCALENDAR', ''].map(foldIcs).join('\r\n');
  }
  function downloadIcs(eventList, fileStem) {
    const ics = buildCalendar(eventList);
    if (!ics) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([ics], {type:'text/calendar'}));
    link.download = cleanFilename(fileStem) + '.ics';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }
  function saveEvent(e) {
    const uid = cleanToken(e.id || 'event');
    downloadIcs([e], 'pccc-' + uid);
  }
  function visibleEventsFor(dayList) {
    const upcoming = selected === 'upcoming';
    return dayList.filter(e => {
      const inRange = upcoming ? e.end_date.slice(0,10) >= today : !selected || covers(e, selected);
      if (!inRange) return false;
      if (!filterGroup) return true;
      return groupsFor(e).includes(filterGroup);
    });
  }
  function renderFilters() {
    const bar = el('event-filters');
    if (!bar) return;
    const groups = [...new Set(events.flatMap(groupsFor))].sort((a, b) => a.localeCompare(b));
    if (filterGroup && !groups.includes(filterGroup)) filterGroup = '';
    if (!groups.length) {
      bar.hidden = true;
      bar.replaceChildren();
      return;
    }
    bar.hidden = false;
    const chips = ['All', ...groups].map(label => {
      const value = label === 'All' ? '' : label;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'event-chip';
      chip.setAttribute('aria-pressed', String(filterGroup === value));
      chip.textContent = label;
      chip.onclick = () => { filterGroup = value; render(); };
      return chip;
    });
    bar.replaceChildren(...chips);
  }
  function render() {
    const name = date(month, {month:'long', year:'numeric'});
    el('month-name').textContent = name;
    renderFilters();
    const filteredEvents = filterGroup ? events.filter(e => groupsFor(e).includes(filterGroup)) : events;
    const grid = el('days');
    grid.innerHTML = ['S','M','T','W','T','F','S'].map(s => '<b>' + s + '</b>').join('');
    const d = new Date(month);
    while (d.getUTCMonth() === month.getUTCMonth()) {
      const day = iso(d);
      const count = filteredEvents.filter(e => covers(e, day)).length;
      const b = document.createElement('button');
      b.type = 'button';
      if (d.getUTCDate() === 1) b.style.gridColumnStart = 1 + d.getUTCDay();
      b.textContent = d.getUTCDate();
      b.classList.toggle('has-event', Boolean(count));
      if (day === today) b.setAttribute('aria-current','date');
      b.setAttribute('aria-pressed', selected === day);
      b.setAttribute('aria-label', date(day,{dateStyle:'long'}) + ', ' + count + ' events');
      b.onclick = () => { selected = selected === day ? '' : day; render(); grid.querySelectorAll('button')[Number(b.textContent)-1].focus(); };
      grid.append(b);
      d.setUTCDate(d.getUTCDate()+1);
    }
    const upcoming = selected === 'upcoming';
    el('agenda-title').textContent = upcoming ? 'Coming up this month' : selected ? date(selected,{dateStyle:'full'}) : name;
    const visible = visibleEventsFor(events);
    const dlVisible = el('download-visible');
    if (dlVisible) {
      dlVisible.disabled = !visible.length;
      dlVisible.onclick = () => downloadIcs(visible, 'pccc-events-' + iso(month).slice(0, 7));
    }
    const agenda = el('agenda');
    agenda.textContent = status || (visible.length ? '' : 'No events listed for these dates.');
    visible.forEach(e => {
      const multi = e.start_date.slice(0,10) !== e.end_date.slice(0,10);
      const endDay = multi ? date(e.end_date.slice(0,10),{month:'short',day:'numeric'}) + ' ' : '';
      const time = e.all_day ? (multi ? 'Through ' + endDay : 'All day') : clocks(e.start_date) +
        (e.end_date > e.start_date ? ' – ' + endDay + clocks(e.end_date) : '');
      const row = document.createElement('article');
      const timeEl = document.createElement('span');
      timeEl.textContent = date(e.start_date.slice(0,10), {weekday:'short',month:'short',day:'numeric'}) + (time ? '  ·  ' + time : '');
      const titleEl = document.createElement('h3');
      const safeUrl = safeHttpsUrl(e.url);
      if (safeUrl) {
        const a = document.createElement('a');
        a.href = safeUrl;
        a.textContent = labelFor(e);
        titleEl.append(a);
      } else {
        titleEl.textContent = labelFor(e);
      }
      if (isRecurring(e)) {
        const badge = document.createElement('span');
        badge.className = 'event-badge';
        badge.textContent = 'Recurring';
        if (typeof e.recurrence === 'string' && e.recurrence.trim()) badge.title = e.recurrence.trim();
        titleEl.append(' ', badge);
      }
      const metaEl = document.createElement('p');
      metaEl.textContent = [e.department, venueFor(e)].filter(Boolean).join(' · ');
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.textContent = 'Add to calendar ↓';
      addBtn.onclick = () => saveEvent(e);
      row.append(timeEl, titleEl, metaEl, addBtn);
      agenda.append(row);
    });
  }
  async function fetchFromEdgeProxy(key, last, signal) {
    try {
      const q = new URLSearchParams({ start_date: key, end_date: iso(last) });
      const res = await fetch('/api/events?' + q, { signal: AbortSignal.any ? AbortSignal.any([signal, AbortSignal.timeout(6000)]) : signal });
      if (!res.ok) return null;
      const data = await res.json();
      if (!Array.isArray(data?.events) || !Array.isArray(data.departments)) return null;
      const remote = data.events.filter(e => e && /^https:\/\/pccc\.edu\//.test(e.url) && typeof e.start_date === 'string' && typeof e.end_date === 'string' && e.start_date && e.end_date);
      const depts = normalizeDeptList(data.departments);
      if (remote.length !== data.events.length || depts.length !== data.departments.length) return null;
      return { remote, depts };
    } catch {
      return null;
    }
  }
  async function load() {
    request?.abort();
    const controller = request = new AbortController();
    const { signal } = request;
    const key = iso(month);
    selected = key.slice(0,7) === today.slice(0,7) ? 'upcoming' : '';
    events = cache.get(key) || [];
    status = cache.has(key) ? '' : 'Loading PCCC events…';
    render();
    if (!status) return;
    const last = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth()+1, 0));
    const timer = setTimeout(() => controller.abort('timeout'), 12000);
    let rows = [];
    let local = null;
    let warning = '';
    try {
      const proxied = await fetchFromEdgeProxy(key, last, signal);
      if (signal.aborted) throw signal.reason;
      if (proxied) {
        rows = proxied.remote;
        local = proxied.depts;
      } else {
        for (let page = 1; page <= 10; page++) {
          const query = new URLSearchParams({start_date:key, end_date:iso(last)+' 23:59:59', per_page:50, page});
          const res = await fetch('https://pccc.edu/wp-json/tribe/events/v1/events?' + query, {signal});
          if (!res.ok) throw Error();
          const data = await res.json();
          if (!Array.isArray(data?.events)) throw Error();
          rows.push(...data.events);
          if (page >= Math.min(Number(data.total_pages) || 1, 10)) break;
        }
        if (signal.aborted) throw signal.reason;
        rows = rows.filter(e => e && /^https:\/\/pccc\.edu\//.test(e.url) && typeof e.start_date === 'string' && typeof e.end_date === 'string' && e.start_date && e.end_date);
      }
    } catch {
      if (signal.aborted && signal.reason !== 'timeout') return;
      rows = [];
      warning = 'PCCC listings are unavailable. Check the PCCC calendar above. ';
    } finally { clearTimeout(timer); }
    if (!local) local = await loadDepartments();
    if (signal !== request.signal) return;
    const seen = new Set(rows.map(signature));
    for (const e of local || []) {
      if (e.end_date.slice(0,10) >= key && e.start_date.slice(0,10) <= iso(last) && !seen.has(signature(e))) {
        rows.push(e);
        seen.add(signature(e));
      }
    }
    events = rows.sort((a,b)=>a.start_date.localeCompare(b.start_date));
    status = warning + (local ? '' : 'Department listings are temporarily unavailable.');
    if (!status) cache.set(key,events);
    render();
  }
  el('month-back').onclick = () => { month.setUTCMonth(month.getUTCMonth()-1); load(); };
  el('month-forward').onclick = () => { month.setUTCMonth(month.getUTCMonth()+1); load(); };
  el('today').onclick = () => { month = new Date(today.slice(0,7)+'-01'); load(); selected = today; render(); };
  el('all-dates').onclick = () => { selected = ''; render(); };
  load();
})();
