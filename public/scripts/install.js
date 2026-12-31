(() => {
  const button = document.querySelector('#test-connection');
  const status = document.querySelector('#connection-status');
  if (!button || !status) return;

  const SERVICE_ORIGIN = 'https://www.disneyplus.com';
  const PING_TYPE = 'MIDNIGHT_SCENESYNC_PING';
  const READY_TYPE = 'MIDNIGHT_SCENESYNC_READY';
  const MAX_ATTEMPTS = 60;
  let probeWindow = null;
  let probeNonce = '';
  let probeTimer = null;
  let attempts = 0;

  function finish(message, state) {
    if (probeTimer !== null) window.clearInterval(probeTimer);
    probeTimer = null;
    probeWindow = null;
    probeNonce = '';
    attempts = 0;
    button.disabled = false;
    button.textContent = 'TEST CONNECTION ON DISNEY+ ↗';
    status.className = `connection-status${state ? ` is-${state}` : ''}`;
    status.textContent = message;
  }

  function onMessage(event) {
    if (!probeWindow || event.source !== probeWindow || event.origin !== SERVICE_ORIGIN) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    if (data.type !== READY_TYPE || data.nonce !== probeNonce) return;

    const version = typeof data.version === 'string' && /^\d+(?:\.\d+){1,2}$/.test(data.version)
      ? ` (v${data.version})`
      : '';
    finish(`Connected${version}. The companion replied from the Disney+ tab; it remains open.`, 'connected');
  }

  function sendPing() {
    if (!probeWindow) return;
    if (probeWindow.closed) {
      finish('The Disney+ tab was closed before the companion replied. You can retry or use SceneSync manually.', 'error');
      return;
    }
    if (attempts >= MAX_ATTEMPTS) {
      finish('No reply received. Check that the companion is installed and enabled for Disney+, then reload that tab—or continue with manual SceneSync.', 'error');
      return;
    }
    attempts += 1;
    try {
      probeWindow.postMessage({ type: PING_TYPE, nonce: probeNonce }, SERVICE_ORIGIN);
    } catch {
      finish('Could not contact the Disney+ tab. You can retry or use SceneSync manually.', 'error');
    }
  }

  button.addEventListener('click', () => {
    if (probeTimer !== null) window.clearInterval(probeTimer);
    probeTimer = null;
    probeWindow = null;

    let opened;
    try {
      opened = window.open(SERVICE_ORIGIN, '_blank');
    } catch {
      finish('Your browser could not open Disney+. Allow pop-ups for this page, or use SceneSync manually.', 'error');
      return;
    }
    if (!opened) {
      finish('Your browser blocked the Disney+ tab. Allow pop-ups for this page, then retry—or use SceneSync manually.', 'error');
      return;
    }

    probeWindow = opened;
    probeNonce = `mss-check-${window.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`}`;
    attempts = 0;
    button.disabled = true;
    button.textContent = 'WAITING FOR COMPANION…';
    status.className = 'connection-status is-checking';
    status.textContent = 'Waiting up to 30 seconds for a one-time reply from Disney+. The opened tab stays under your control.';
    probeTimer = window.setInterval(sendPing, 500);
    sendPing();
  });

  window.addEventListener('message', onMessage);
})();
