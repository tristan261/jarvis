// Pont entre la page Jarvis et l'extension : relaie les commandes de la page vers Chrome, et les réponses.
(() => {
  const VERSION = chrome.runtime.getManifest().version;
  const hello = () => window.postMessage({ source: 'jarvis-ext', type: 'hello', version: VERSION }, '*');
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'jarvis-page') return;
    const { id, cmd, args } = e.data;
    if (cmd === 'ping') { hello(); return; }
    try {
      chrome.runtime.sendMessage({ cmd, args }, (res) => {
        const err = chrome.runtime.lastError;
        window.postMessage({ source: 'jarvis-ext', type: 'reply', id, ok: !err && res && res.ok, result: res && res.result, error: err ? err.message : res && res.error }, '*');
      });
    } catch (err) {
      // L'extension a été rechargée : il faut recharger la page
      window.postMessage({ source: 'jarvis-ext', type: 'reply', id, ok: false, error: 'extension rechargée : rechargez la page Jarvis' }, '*');
    }
  });
  hello();
  document.addEventListener('DOMContentLoaded', hello);
})();
