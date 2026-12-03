// This script runs in the web page's context and extracts the token
(function() {
  try {
    const data = window._docs_flag_initialData || globalThis._docs_flag_initialData;
    if (!data) {
      console.error('[REVO injected] _docs_flag_initialData missing');
      return;
    }
    const token = data.info_params && data.info_params.token;
    const email = data['docs-hue'];
    if (!token) {
      console.error('[REVO injected] token missing in _docs_flag_initialData');
    }
    // Send the token back to the content script via custom event
    window.dispatchEvent(new CustomEvent('tokenExtracted', { detail: { token: token, email: email } }));
  } catch (e) {
    console.error('[REVO injected] failed to extract token', e);
  }
})();