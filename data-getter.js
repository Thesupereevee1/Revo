var Revisions = []

var match = location.search.match(/docId=(.*)/)
var docId = match ? match[1] : null

if (docId) {
  chrome.runtime.sendMessage({msg: 'get-last-revision', docId: docId}, function(response) {
    if (response && typeof response.seq === 'number') {
      Revisions[response.seq] = {timestamp: response.timestamp, content: response.rendered}
    }
  })
}