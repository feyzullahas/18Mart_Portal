// Vercel serves this script for a missing bundle from a previous release.
if (navigator.onLine && !document.querySelector('#root')?.hasChildNodes() &&
    !sessionStorage.getItem('portal_entry_retry')) {
  sessionStorage.setItem('portal_entry_retry', '1');
  location.reload();
}
