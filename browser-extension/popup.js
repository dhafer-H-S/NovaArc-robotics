/* NovaArc Connect — captures the current site's session cookies and sends them
 * to NovaArc so a browser agent can act as the signed-in user. The password is
 * never read; only session cookies, which NovaArc encrypts at rest. */

const NOVA_BASE = 'https://novaarc.dev';

const tokenInput = document.getElementById('token');
const domainEl = document.getElementById('domain');
const connectBtn = document.getElementById('connect');
const statusEl = document.getElementById('status');

let currentDomain = '';

/** Reduce a hostname to its registrable domain (eTLD+1, simple heuristic). */
function registrableDomain(host) {
  host = String(host || '')
    .replace(/^www\./i, '')
    .toLowerCase();
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return host;
  const twoLabelTlds = new Set(['co.uk', 'com.au', 'co.jp', 'co.in', 'com.br', 'co.nz', 'com.mx']);
  const lastTwo = parts.slice(-2).join('.');
  if (twoLabelTlds.has(lastTwo)) return parts.slice(-3).join('.');
  return lastTwo;
}

function mapSameSite(s) {
  switch (s) {
    case 'no_restriction':
      return 'None';
    case 'lax':
      return 'Lax';
    case 'strict':
      return 'Strict';
    default:
      return undefined;
  }
}

function setStatus(msg, kind) {
  statusEl.textContent = msg;
  statusEl.className = 'status' + (kind ? ' ' + kind : '');
}

async function init() {
  const stored = await chrome.storage.local.get('novaToken');
  if (stored.novaToken) tokenInput.value = stored.novaToken;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const host = new URL(tab.url).hostname;
    currentDomain = registrableDomain(host);
  } catch {
    currentDomain = '';
  }
  domainEl.textContent = currentDomain || 'unsupported page';
  connectBtn.disabled = !currentDomain;
}

tokenInput.addEventListener('change', () => {
  chrome.storage.local.set({ novaToken: tokenInput.value.trim() });
});

connectBtn.addEventListener('click', async () => {
  const token = tokenInput.value.trim();
  if (!token) return setStatus('Paste your pairing code first.', 'err');
  if (!currentDomain) return setStatus('Open a normal website tab first.', 'err');

  connectBtn.disabled = true;
  setStatus('Reading session…');

  try {
    await chrome.storage.local.set({ novaToken: token });

    const raw = await chrome.cookies.getAll({ domain: currentDomain });
    const cookies = raw.map((c) => {
      const out = {
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path,
        httpOnly: c.httpOnly,
        secure: c.secure,
      };
      if (c.expirationDate) out.expires = Math.floor(c.expirationDate);
      const ss = mapSameSite(c.sameSite);
      if (ss) out.sameSite = ss;
      return out;
    });

    if (!cookies.length) {
      connectBtn.disabled = false;
      return setStatus('No session found. Make sure you are signed in on this site.', 'err');
    }

    setStatus(`Sending ${cookies.length} cookies…`);

    const res = await fetch(`${NOVA_BASE}/api/agents/sessions/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-nova-connect': token },
      body: JSON.stringify({ domain: currentDomain, label: currentDomain, cookies }),
    });

    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) {
      setStatus(`Connected ${currentDomain} ✓ Your agents can now use this account.`, 'ok');
    } else {
      setStatus(data.error || `Failed (${res.status}).`, 'err');
    }
  } catch (e) {
    setStatus('Error: ' + (e && e.message ? e.message : 'unknown'), 'err');
  } finally {
    connectBtn.disabled = false;
  }
});

init();
