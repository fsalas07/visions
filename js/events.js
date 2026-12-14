(() => {
  const el = id => document.getElementById(id);
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/New_York' });
  const iso = d => d.toISOString().slice(0,10);
  const date = (d, options) => new Date(d).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
  const clocks = s => new Date(s.replace(' ', 'T') + 'Z').toLocaleTimeString('en-US',
    { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' });
  const decode = value => {
    const t = document.createElement('textarea');
    t.innerHTML = String(value || '').replaceAll('<', '&lt;');
    return t.value;
  };
  let month = new Date(today.slice(0,7) + '-01');
  let events = [], selected = '', request, status;
  const cache = new Map();
  const departments = fetch('/assets/department-events.json', {cache:'no-cache',signal:AbortSignal.timeout(8000)})
    .then(async res => {
      if (!res.ok) throw Error();
      return JSON.parse((await res.json()).schedule || '[]').map(e => ({
        title:e.title, department:e.department, venue:{venue:e.location}, url:/^https:\/\//.test(e.url) ? e.url : '',
        id:'dept-'+encodeURIComponent(e.title+'-'+e.start), all_day:e.start.length===10,
        start_date:e.start, end_date:e.end || e.start
      }));
    }).catch(()=>null);
  const labelFor = e => e.department ? e.title : decode(e.title);
  const venueFor = e => e.department ? e.venue.venue : decode(e.venue?.venue);
  const signature = e => e.start_date.slice(0,16)+'|'+labelFor(e).trim().replace(/\s+/g,' ').toLowerCase();
  const covers = (e, d) => e.start_date.slice(0,10) <= d && e.end_date.slice(0,10) >= d;
  function saveEvent(e) {
    const stamp = s => s.replace(/[-:]/g, '').replace(' ', 'T') + 'Z';
    const clean = s => String(s).replace(/([\\;,])/g, '\\$1').replace(/[\r\n]+/g, ' ');
    const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Panther Vision//PCCC//EN','BEGIN:VEVENT',
      'UID:' + e.id + '@pccc.edu','DTSTAMP:' + stamp(new Date().toISOString().slice(0,19)),
      'SUMMARY:' + clean(labelFor(e)), 'LOCATION:' + clean(venueFor(e))];
    if (e.url) lines.push('URL:' + clean(e.url));
    if (e.all_day) {
      lines.push('DTSTART;VALUE=DATE:' + e.start_date.slice(0,10).replaceAll('-', ''),
        'DTEND;VALUE=DATE:' + iso(new Date(Date.parse(e.end_date.slice(0,10)) + 86400000)).replaceAll('-', ''));
    } else if (e.department) {
      lines.push('DTSTART;TZID=America/New_York:' + stamp(e.start_date).slice(0,-1)+'00');
      if (e.end_date>e.start_date) lines.push('DTEND;TZID=America/New_York:' + stamp(e.end_date).slice(0,-1)+'00');
    } else {
      lines.push('DTSTART:' + stamp(e.utc_start_date));
      if (e.utc_end_date > e.utc_start_date) lines.push('DTEND:' + stamp(e.utc_end_date));
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([[...lines,'END:VEVENT','END:VCALENDAR',''].join('\r\n')], {type:'text/calendar'}));
    link.download = 'pccc-' + e.id + '.ics';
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
      row.innerHTML = '<span></span><h3><a></a></h3><p></p><button>Add to calendar ↓</button>';
      row.querySelector('span').textContent = date(e.start_date.slice(0,10), {weekday:'short',month:'short',day:'numeric'}) + '  ·  ' + time;
      const a = row.querySelector('a');
      if (e.url) a.href = e.url;
      a.textContent = labelFor(e);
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
      for (let page = 1; ; page++) {
        const query = new URLSearchParams({start_date:key, end_date:iso(last)+' 23:59:59', per_page:50, page});
        const res = await fetch('https://pccc.edu/wp-json/tribe/events/v1/events?' + query, {signal});
        if (!res.ok) throw Error();
        const data = await res.json();
        rows.push(...data.events);
        if (page >= (data.total_pages || 1)) break;
      }
      if (signal.aborted) return;
      rows = rows.filter(e => /^https:\/\/pccc\.edu\//.test(e.url) && e.start_date && e.end_date);

    } catch {
      if (signal.aborted && signal.reason !== 'timeout') return;
      rows = [];
      warning = 'PCCC listings are unavailable. Check the PCCC calendar above. ';
    } finally { clearTimeout(timer); }
    const local = await departments;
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
