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
  let events = [], selected = '', request, status;
  const cache = new Map();
  let departmentsPromise = null;
  function loadDepartments() {
    if (!departmentsPromise) {
      departmentsPromise = fetch('/assets/department-events.json', {cache:'no-cache',signal:AbortSignal.timeout(8000)})
        .then(async res => {
          if (!res.ok) throw Error();
          const payload = await res.json();
          const list = Array.isArray(payload) ? payload : JSON.parse(payload.schedule || '[]');
          if (!Array.isArray(list)) throw Error();
          return list.filter(e => e && typeof e.start === 'string' && typeof e.title === 'string').map(e => ({
            title:e.title, department:e.department, venue:{venue:e.location || ''}, url:safeHttpsUrl(e.url),
            id:'dept-'+encodeURIComponent(e.title+'-'+e.start), all_day:e.start.length===10,
            start_date:e.start, end_date:typeof e.end === 'string' && e.end ? e.end : e.start
          }));
        }).catch(() => {
          departmentsPromise = null;
          return null;
        });
    }
    return departmentsPromise;
  }
  const labelFor = e => e.department ? e.title : decode(e.title);
  const venueFor = e => e.department ? e.venue.venue : decode(e.venue?.venue);
  const signature = e => e.start_date.slice(0,16)+'|'+labelFor(e).trim().replace(/\s+/g,' ').toLowerCase();
  const covers = (e, d) => e.start_date.slice(0,10) <= d && e.end_date.slice(0,10) >= d;
  function saveEvent(e) {
    const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Panther Vision//PCCC//EN'];
    const uid = cleanToken(e.id || 'event');
    const url = safeHttpsUrl(e.url);
    const body = [
      'BEGIN:VEVENT',
      'UID:' + uid + '@pccc.edu',
      'DTSTAMP:' + utcStamp(new Date().toISOString()),
      'SUMMARY:' + cleanText(labelFor(e)),
      'LOCATION:' + cleanText(venueFor(e))
    ];
    if (url) body.push('URL:' + cleanToken(url));
    if (e.all_day) {
      const startDay = String(e.start_date || '').slice(0, 10);
      const endDay = String(e.end_date || startDay).slice(0, 10);
      const endMs = Date.parse(endDay);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDay) || !Number.isFinite(endMs)) return;
      body.push('DTSTART;VALUE=DATE:' + startDay.replaceAll('-', ''),
        'DTEND;VALUE=DATE:' + iso(new Date(endMs + 86400000)).replaceAll('-', ''));
    } else if (e.department) {
      const dtStart = localStamp(e.start_date);
      const dtEnd = localStamp(e.end_date);
      if (!dtStart) return;
      lines.push(...NY_VTIMEZONE);
      body.push('DTSTART;TZID=America/New_York:' + dtStart);
      if (dtEnd && dtEnd > dtStart) body.push('DTEND;TZID=America/New_York:' + dtEnd);
    } else {
      const dtStart = utcStamp(e.utc_start_date);
      const dtEnd = utcStamp(e.utc_end_date);
      if (dtStart) {
        body.push('DTSTART:' + dtStart);
        if (dtEnd && dtEnd > dtStart) body.push('DTEND:' + dtEnd);
      } else {
        const localStart = localStamp(e.start_date);
        const localEnd = localStamp(e.end_date);
        if (!localStart) return;
        lines.push(...NY_VTIMEZONE);
        body.push('DTSTART;TZID=America/New_York:' + localStart);
        if (localEnd && localEnd > localStart) body.push('DTEND;TZID=America/New_York:' + localEnd);
      }
    }
    const ics = [...lines, ...body, 'END:VEVENT', 'END:VCALENDAR', ''].map(foldIcs).join('\r\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([ics], {type:'text/calendar'}));
    link.download = 'pccc-' + cleanFilename(uid) + '.ics';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }
  function render() {
    const name = date(month, {month:'long', year:'numeric'});
    el('month-name').textContent = name;
    const grid = el('days');
    grid.innerHTML = ['S','M','T','W','T','F','S'].map(s => '<b>' + s + '</b>').join('');
    const d = new Date(month);
    while (d.getUTCMonth() === month.getUTCMonth()) {
      const day = iso(d);
      const count = events.filter(e => covers(e, day)).length;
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
    const visible = events.filter(e => upcoming ? e.end_date.slice(0,10) >= today : !selected || covers(e, selected));
    const agenda = el('agenda');
    agenda.textContent = status || (visible.length ? '' : 'No events listed for these dates.');
    visible.forEach(e => {
      const multi = e.start_date.slice(0,10) !== e.end_date.slice(0,10);
      const endDay = multi ? date(e.end_date.slice(0,10),{month:'short',day:'numeric'}) + ' ' : '';
      const time = e.all_day ? (multi ? 'Through ' + endDay : 'All day') : clocks(e.start_date) +
        (e.end_date > e.start_date ? ' – ' + endDay + clocks(e.end_date) : '');
      const row = document.createElement('article');
      row.innerHTML = '<span></span><h3></h3><p></p><button type="button">Add to calendar ↓</button>';
      row.querySelector('span').textContent = date(e.start_date.slice(0,10), {weekday:'short',month:'short',day:'numeric'}) + (time ? '  ·  ' + time : '');
      const titleEl = row.querySelector('h3');
      const safeUrl = safeHttpsUrl(e.url);
      if (safeUrl) {
        const a = document.createElement('a');
        a.href = safeUrl;
        a.textContent = labelFor(e);
        titleEl.append(a);
      } else {
        titleEl.textContent = labelFor(e);
      }
      row.querySelector('p').textContent = [e.department, venueFor(e)].filter(Boolean).join(' · ');
      row.querySelector('button').onclick = () => saveEvent(e);
      agenda.append(row);
    });
  }
  async function load() {
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    const key = iso(month);
    selected = key.slice(0,7) === today.slice(0,7) ? 'upcoming' : '';
    events = cache.get(key) || [];
    status = cache.has(key) ? '' : 'Loading PCCC events…';
    render();
    if (!status) return;
    const last = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth()+1, 0));
    const timer = setTimeout(() => request.abort('timeout'), 12000);
    let rows = [];
    let warning = '';
    try {
      for (let page = 1; page <= 10; page++) {
        const query = new URLSearchParams({start_date:key, end_date:iso(last)+' 23:59:59', per_page:50, page});
        const res = await fetch('https://pccc.edu/wp-json/tribe/events/v1/events?' + query, {signal});
        if (!res.ok) throw Error();
        const data = await res.json();
        if (!Array.isArray(data?.events)) throw Error();
        rows.push(...data.events);
        if (page >= Math.min(Number(data.total_pages) || 1, 10)) break;
      }
      if (signal.aborted) return;
      rows = rows.filter(e => e && /^https:\/\/pccc\.edu\//.test(e.url) && typeof e.start_date === 'string' && typeof e.end_date === 'string' && e.start_date && e.end_date);

    } catch {
      if (signal.aborted && signal.reason !== 'timeout') return;
      rows = [];
      warning = 'PCCC listings are unavailable. Check the PCCC calendar above. ';
    } finally { clearTimeout(timer); }
    const local = await loadDepartments();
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
