var Revisions = []

var match = location.search.match(/docId=(.*)/)
var docId = match ? match[1] : null

if (!docId) {
  // docId is required on playback.html (`?docId=...`); silent on plain extension pages.
  if (location.protocol !== 'chrome-extension:') {
    console.error('[REVO data-getter] docId missing from location.search', location.search)
  }
} else {
  try {
    chrome.runtime.sendMessage({msg: 'get-last-revision', docId: docId}, function(response) {
      try {
        if (response && typeof response.seq === 'number') {
          Revisions[response.seq] = {timestamp: response.timestamp, content: response.rendered}
        } else {
          console.error('[REVO data-getter] invalid get-last-revision response', response)
        }
      } catch (e) {
        console.error('[REVO data-getter] error processing get-last-revision response', e, response)
      }
    })
  } catch (e) {
    console.error('[REVO data-getter] chrome.runtime.sendMessage failed', e)
  }
}