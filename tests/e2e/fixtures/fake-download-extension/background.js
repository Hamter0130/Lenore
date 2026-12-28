// Generic fake download-manager extension for Lenore's E2E handoff scenario.
// Claims every browser download whose URL or filename does not contain
// "unclaimed" by calling suggest() from chrome.downloads.onDeterminingFilename.
// The host dispatches onCreated/onDeterminingFilename for a paused http(s)
// download when an enabled extension declares the "downloads" permission.

chrome.downloads.onDeterminingFilename.addListener(function (item, suggest) {
  var url = String((item && item.url) || '');
  var filename = String((item && item.filename) || '');
  if (url.indexOf('unclaimed') !== -1 || filename.indexOf('unclaimed') !== -1) {
    return;
  }
  var base = filename.split(/[\\/]/).pop() || 'download.bin';
  suggest({ filename: base, conflictAction: 'uniquify' });
});
