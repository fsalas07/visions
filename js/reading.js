// Apply preferences before the masthead paints. Storage is optional.
(() => {
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const key = 'pv-reading';
  let prefs = {};
  try { prefs = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
  const themes = ['Light', 'System', 'Dark'];
  const sizes = ['Small', 'Standard', 'Large', 'Extra large'];
  if (!themes.includes(prefs.theme)) prefs.theme = 'Light';
  if (!sizes.includes(prefs.size)) prefs.size = 'Standard';
  function apply() {
    root.dataset.theme = prefs.theme === 'Dark' || (prefs.theme === 'System' && system.matches) ? 'dark' : 'light';
    root.dataset.size = prefs.size;
  }
  apply();
  system.addEventListener('change', apply);
  document.addEventListener('DOMContentLoaded', () => {
    const button = document.createElement('button');
    button.className = 'reading-button';
    button.type = 'button';
    button.setAttribute('aria-label', 'Reading settings');
    button.setAttribute('aria-haspopup', 'dialog');
    button.title = 'Reading settings';
    button.innerHTML = 'A<small>a</small>';
    const phone = matchMedia('(max-width: 767.98px)');
    const place = () => document.querySelector(phone.matches ? '#nav-inner' : '#header-socials').prepend(button);
    place();
    phone.addEventListener('change', place);
    const dialog = document.createElement('dialog');
    dialog.className = 'reading-dialog';
    dialog.setAttribute('aria-labelledby', 'reading-title');
    const choices = (key, label, options) => `<fieldset><legend>${label}</legend>${options.map(text =>
      `<button type="button" data-key="${key}" aria-pressed="${prefs[key] === text}">${text}</button>`).join('')}</fieldset>`;
    dialog.innerHTML = `<h2 id="reading-title">Reading settings</h2>
      ${choices('theme', 'Appearance', themes)}
      ${choices('size', 'Article text', sizes)}
      <p class="reading-sample">The student voice of Passaic County Community College.</p>
      <form method="dialog"><button>Done</button></form>`;
    document.body.append(dialog);
    button.onclick = () => dialog.showModal();
    dialog.onclick = event => {
      const keyName = event.target.dataset.key;
      if (!keyName) return;
      prefs[keyName] = event.target.textContent;
      for (const b of event.target.parentElement.querySelectorAll('button')) b.setAttribute('aria-pressed', b === event.target);
      apply();
      try { localStorage.setItem(key, JSON.stringify(prefs)); } catch {}
    };
  });
})();
