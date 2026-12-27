# NovaArc Connect (browser extension)

Import an already–signed-in website session from **your own browser** into NovaArc,
so your browser agents can act as you **without ever handling your password** — and
without doing Google/Apple sign-in inside the remote browser (which Google and Apple
block for automated browsers).

Only the site's **session cookies** are sent. They're encrypted at rest by NovaArc and
can be disconnected any time from **Connected accounts** on the agent run page.

## Install (Chrome / Edge / Brave)

1. Go to `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode** (top-right).
3. Click **Load unpacked** and select this `browser-extension/` folder.

## Use

1. In NovaArc, open your browser agent → **Run** → **Connected accounts** → **+ Connect**.
   Copy the **pairing code** shown.
2. Open the site you want to connect (e.g. `linkedin.com`, `canva.com`) in your browser
   and **sign in there** — Google/Apple sign-in works fine in your own browser.
3. Click the **NovaArc Connect** toolbar icon, paste the pairing code, and click
   **Connect this site**.
4. Back in NovaArc, press **Refresh list** — the account now appears. Start a run and the
   agent is already signed in.

## What is stored

- ✅ The site's session cookies (encrypted with a key only the NovaArc agents worker holds).
- ❌ Never your password, and never your Google/Apple credentials.

The pairing code only lets the extension attach sessions to **your** NovaArc account, and
expires after 30 days.
