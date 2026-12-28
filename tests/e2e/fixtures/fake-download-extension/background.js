// Generic fake download-manager extension for Lenore's E2E handoff scenario.
// Claims browser downloads that are not marked "unclaimed":
//  - URLs containing "cancel-claim" are claimed the way a desktop download
//    manager extension does it: onCreated -> chrome.downloads.cancel() +
//    erase({ id }) on the synthetic download id;
//  - every other URL is claimed via suggest() from
//    chrome.downloads.onDeterminingFilename.
// The host dispatches onCreated/onDeterminingFilename for a paused http(s)
// download when an enabled extension declares the "downloads" permission.

function shouldIgnore(url, filename) {
  return (
    String(url || '').indexOf('unclaimed') !== -1 ||
    String(filename || '').indexOf('unclaimed') !== -1
  );
}

chrome.downloads.onCreated.addListener(function (item) {
  var url = String((item && item.url) || '');
  if (shouldIgnore(url, item && item.filename)) return;
  if (url.indexOf('cancel-claim') === -1) return;
  chrome.downloads.cancel(item.id);
  chrome.downloads.erase({ id: item.id });
});

chrome.downloads.onDeterminingFilename.addListener(function (item, suggest) {
  var url = String((item && item.url) || '');
  var filename = String((item && item.filename) || '');
  if (shouldIgnore(url, filename)) return;
  if (url.indexOf('cancel-claim') !== -1) return;
  var base = filename.split(/[\\/]/).pop() || 'download.bin';
  suggest({ filename: base, conflictAction: 'uniquify' });
});
