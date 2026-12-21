// Keep the shortcut clear of Decap's editor and media picker.
function showDashboardTools() {
  const route = location.hash.split('?')[0];
  const tools = document.getElementById('dashboard-tools');
  if (tools) tools.hidden = !/^(#\/?|#\/collections\/[^/]+\/?|)$/.test(route);
}
window.addEventListener('hashchange', showDashboardTools);
showDashboardTools();
