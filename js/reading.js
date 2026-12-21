// Apply preferences before the masthead paints. Storage is optional.
(() => {
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const key = 'pv-reading';
  const savedKey = 'pv_saved_articles';
  const maxSaved = 50;
  let prefs = {};
  try { prefs = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
  const themes = ['Light', 'System', 'Dark'];
  const sizes = ['Small', 'Standard', 'Large', 'Extra large'];
  if (!themes.includes(prefs.theme)) prefs.theme = 'Light';
  if (!sizes.includes(prefs.size)) prefs.size = 'Standard';

  function decodeBounded(value, maxPasses = 3) {
    let cur = String(value ?? '');
    for (let i = 0; i < maxPasses; i++) {
      let next;
      try { next = decodeURIComponent(cur); } catch { return null; }
      if (next === cur) return cur;
      cur = next;
    }
    return cur.includes('%') ? null : cur;
  }

  function safeSavedPath(value) {
    const raw = String(value ?? '').trim();
    if (!raw || !raw.startsWith('/') || raw.startsWith('//') || /[\u0000-\u001F\u007F\\]/.test(raw)) return '';
    const pathOnly = raw.split(/[?#]/)[0];
    const decoded = decodeBounded(pathOnly);
    if (decoded === null || decoded.startsWith('//') || decoded.includes('\\') || /(^|\/)\.\.(\/|$)/.test(pathOnly) || /(^|\/)\.\.(\/|$)/.test(decoded)) return '';
    try {
      const parsed = new URL(raw, location.origin);
      const normDecoded = decodeBounded(parsed.pathname);
      if (parsed.origin !== location.origin || normDecoded === null || normDecoded.includes('\\') || /(^|\/)\.\.(\/|$)/.test(normDecoded)) return '';
      if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) return '';
      return parsed.pathname;
    } catch {
      return '';
    }
  }

  function readSaved() {
    try {
      const raw = JSON.parse(localStorage.getItem(savedKey));
      if (!Array.isArray(raw)) return [];
      const seen = new Set();
      const valid = [];
      for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const url = safeSavedPath(item.url);
        const title = String(item.title || '').trim().slice(0, 220);
        if (!url || !title || seen.has(url)) continue;
        seen.add(url);
        valid.push({
          url,
          title,
          section: String(item.section || '').trim().slice(0, 60),
          author: String(item.author || '').trim().slice(0, 120),
          savedAt: Number.isFinite(Number(item.savedAt)) ? Number(item.savedAt) : 0
        });
        if (valid.length >= maxSaved) break;
      }
      return valid;
    } catch {
      return [];
    }
  }

  function writeSaved(items) {
    try {
      localStorage.setItem(savedKey, JSON.stringify(items.slice(0, maxSaved)));
      return true;
    } catch {
      return false;
    }
  }

  function isSaved(url) {
    const clean = safeSavedPath(url);
    return Boolean(clean) && readSaved().some(item => item.url === clean);
  }

  function removeSaved(url) {
    const clean = safeSavedPath(url);
    if (!clean) return readSaved();
    const next = readSaved().filter(item => item.url !== clean);
    writeSaved(next);
    return next;
  }

  function toggleSaved(meta) {
    const url = safeSavedPath(meta?.url);
    const title = String(meta?.title || '').trim().slice(0, 220);
    if (!url || !title) return false;
    const current = readSaved();
    if (current.some(item => item.url === url)) {
      if (!writeSaved(current.filter(item => item.url !== url))) return null;
      return false;
    }
    const next = [{
      url,
      title,
      section: String(meta.section || '').trim().slice(0, 60),
      author: String(meta.author || '').trim().slice(0, 120),
      savedAt: Date.now()
    }, ...current].slice(0, maxSaved);
    return writeSaved(next) ? true : null;
  }

  function clearSaved() {
    writeSaved([]);
  }

  function apply() {
    root.dataset.theme = prefs.theme === 'Dark' || (prefs.theme === 'System' && system.matches) ? 'dark' : 'light';
    root.dataset.size = prefs.size;
  }
  apply();
  system.addEventListener('change', apply);

  let renderSavedList = () => {};

  function currentArticleMeta() {
    const container = document.getElementById('article-container');
    if (!container || container.hasAttribute('data-static')) return null;
    const headline = document.getElementById('article-headline');
    if (!headline || !headline.textContent.trim()) return null;
    const copyBtn = container.querySelector('.copy-link');
    let candidateUrl = location.pathname;
    if (copyBtn?.dataset.url) {
      try {
        const parsed = new URL(copyBtn.dataset.url, location.origin);
        if (parsed.origin === location.origin) candidateUrl = parsed.pathname;
      } catch {}
    }
    const url = safeSavedPath(candidateUrl);
    if (!url) return null;
    const section = container.querySelector('.section-tag')?.textContent?.trim() || '';
    const author = container.querySelector('.article-author a')?.textContent?.trim()
      || container.querySelector('#author-name')?.textContent?.trim() || '';
    return { url, title: headline.textContent.trim(), section, author };
  }

  function syncSaveButtons() {
    document.querySelectorAll('.save-story').forEach(btn => {
      const saved = isSaved(btn.dataset.url);
      btn.setAttribute('aria-pressed', String(saved));
      btn.textContent = saved ? 'Saved' : 'Save';
    });
  }

  function enhanceShare() {
    const share = document.querySelector('#article-container .article-share');
    if (!share || share.querySelector('.save-story')) return;
    const meta = currentArticleMeta();
    if (!meta) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'save-story';
    btn.dataset.url = meta.url;
    btn.dataset.title = meta.title;
    btn.dataset.section = meta.section;
    btn.dataset.author = meta.author;
    const status = document.createElement('span');
    status.className = 'save-status screen-reader-only';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    btn.addEventListener('click', () => {
      const saved = toggleSaved({
        url: btn.dataset.url,
        title: btn.dataset.title,
        section: btn.dataset.section,
        author: btn.dataset.author
      });
      syncSaveButtons();
      renderSavedList();
      status.textContent = saved === null ? 'Unable to save changes in this browser.' : saved ? 'Saved for later' : 'Removed from saved stories';
    });
    share.append(btn, status);
    syncSaveButtons();
  }

  window.PVReadingList = {
    safeSavedPath,
    getAll: readSaved,
    isSaved,
    toggle: toggleSaved,
    remove: removeSaved,
    clear: clearSaved,
    syncButtons: syncSaveButtons,
    enhanceShare
  };

  document.addEventListener('DOMContentLoaded', () => {
    const button = document.createElement('button');
    button.className = 'reading-button';
    button.type = 'button';
    button.setAttribute('aria-label', 'Reading settings and saved stories');
    button.setAttribute('aria-haspopup', 'dialog');
    button.title = 'Reading settings';
    const small = document.createElement('small');
    small.textContent = 'a';
    button.replaceChildren('A', small);
    const phone = matchMedia('(max-width: 767.98px)');
    const place = () => {
      const target = document.querySelector(phone.matches ? '#nav-inner' : '#header-socials');
      if (target) target.prepend(button);
    };
    place();
    phone.addEventListener('change', place);

    const dialog = document.createElement('dialog');
    dialog.className = 'reading-dialog';
    dialog.setAttribute('aria-labelledby', 'reading-title');

    const title = document.createElement('h2');
    title.id = 'reading-title';
    title.textContent = 'Reading settings';

    const buildFieldset = (prefKey, label, options) => {
      const fs = document.createElement('fieldset');
      const legend = document.createElement('legend');
      legend.textContent = label;
      fs.append(legend);
      options.forEach(text => {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.key = prefKey;
        b.setAttribute('aria-pressed', String(prefs[prefKey] === text));
        b.textContent = text;
        fs.append(b);
      });
      return fs;
    };

    const sample = document.createElement('p');
    sample.className = 'reading-sample';
    sample.textContent = 'The student voice of Passaic County Community College.';

    const savedSection = document.createElement('section');
    savedSection.className = 'saved-stories';
    savedSection.setAttribute('aria-labelledby', 'saved-title');
    const savedHeader = document.createElement('div');
    savedHeader.className = 'saved-stories-header';
    const savedHeading = document.createElement('h3');
    savedHeading.id = 'saved-title';
    savedHeading.textContent = 'Saved stories';
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'saved-clear';
    clearBtn.textContent = 'Clear saved';
    savedHeader.append(savedHeading, clearBtn);
    const savedBody = document.createElement('div');
    savedBody.className = 'saved-stories-body';
    savedSection.append(savedHeader, savedBody);

    renderSavedList = () => {
      const items = readSaved();
      clearBtn.hidden = !items.length;
      savedHeading.textContent = items.length ? `Saved stories (${items.length})` : 'Saved stories';
      if (!items.length) {
        const empty = document.createElement('p');
        empty.className = 'saved-empty';
        empty.textContent = 'No saved stories yet. Use Save on any article to read it later.';
        savedBody.replaceChildren(empty);
        return;
      }
      const list = document.createElement('ul');
      list.className = 'saved-list';
      for (const item of items) {
        const li = document.createElement('li');
        const link = document.createElement('a');
        link.href = item.url;
        link.textContent = item.title;
        const meta = [item.section, item.author].filter(Boolean).join(' · ');
        const info = document.createElement('div');
        info.className = 'saved-item-info';
        info.append(link);
        if (meta) {
          const smallMeta = document.createElement('span');
          smallMeta.className = 'saved-item-meta';
          smallMeta.textContent = meta;
          info.append(smallMeta);
        }
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'saved-remove';
        rm.setAttribute('aria-label', `Remove saved story: ${item.title}`);
        rm.textContent = 'Remove';
        rm.addEventListener('click', () => {
          removeSaved(item.url);
          syncSaveButtons();
          renderSavedList();
        });
        li.append(info, rm);
        list.append(li);
      }
      savedBody.replaceChildren(list);
    };

    clearBtn.addEventListener('click', () => {
      clearSaved();
      syncSaveButtons();
      renderSavedList();
    });

    const form = document.createElement('form');
    form.method = 'dialog';
    const done = document.createElement('button');
    done.textContent = 'Done';
    form.append(done);

    dialog.append(
      title,
      buildFieldset('theme', 'Appearance', themes),
      buildFieldset('size', 'Article text', sizes),
      sample,
      savedSection,
      form
    );
    document.body.append(dialog);

    button.onclick = () => {
      renderSavedList();
      dialog.showModal();
    };
    dialog.onclick = event => {
      if (event.target === dialog) { dialog.close(); return; }
      const btn = event.target.closest('button[data-key]');
      if (!btn) return;
      const keyName = btn.dataset.key;
      prefs[keyName] = btn.textContent;
      for (const b of btn.parentElement.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === btn));
      apply();
      try { localStorage.setItem(key, JSON.stringify(prefs)); } catch {}
    };

    enhanceShare();
  });
})();
