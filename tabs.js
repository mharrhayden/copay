const tabs = [...document.querySelectorAll('.page-tabs [role="tab"]')];
const settings = document.querySelector('#revenue-settings');
const settingsAnchors = {
  'net-sales-tab': document.querySelector('#net-sales-run'),
  'revenue-tab': document.querySelector('#revenue-patient'),
};
function activate(index) {
  tabs.forEach((tab, position) => {
    tab.setAttribute('aria-selected', String(position === index));
    tab.tabIndex = position === index ? 0 : -1;
    document.querySelector(`#${tab.getAttribute('aria-controls')}`).hidden = position !== index;
  });
  settingsAnchors[tabs[index].id]?.after(settings);
}
tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => activate(index));
  tab.addEventListener('keydown', event => {
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : null;
    if (next !== null) { event.preventDefault(); activate(next); tabs[next].focus(); }
  });
});
