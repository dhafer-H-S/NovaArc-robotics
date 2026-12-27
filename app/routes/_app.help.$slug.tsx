/**
 * _app.help.$slug.tsx — Individual help / docs pages
 * Route: /help/:slug
 */
import { json } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Link, useLoaderData } from '@remix-run/react';
import { classNames } from '~/utils/classNames';

// ── Content map ──────────────────────────────────────────────────────────────

type Section = {
  heading?: string;
  body: string[];
  code?: string;
  tip?: string;
};

type DocPage = {
  title: string;
  subtitle: string;
  icon: string;
  sections: Section[];
};

const DOCS: Record<string, DocPage> = {
  'getting-started': {
    title: 'What is NovaArc?',
    subtitle: 'An AI-powered dev environment that lets you build full-stack apps from a single prompt.',
    icon: 'i-ph:rocket-launch-bold',
    sections: [
      {
        heading: 'Overview',
        body: [
          'NovaArc combines a code editor, terminal, browser preview, and AI assistant into one seamless workspace. Just describe what you want to build and the AI generates, runs, and iterates on real code — right in your browser.',
          'Unlike traditional AI coding tools, NovaArc runs your code in a real Node.js environment (WebContainer) so you get live previews, package installs, and working databases — with zero setup.',
        ],
      },
      {
        heading: 'Key concepts',
        body: [
          '**Projects** — Every app you build lives in a project. Projects are isolated environments with their own file system, packages, and preview URL.',
          '**Tokens** — The AI uses tokens to think and generate code. Your plan comes with a monthly token quota. Tokens refill automatically each billing cycle.',
          '**Connectors (MCP)** — Connect external tools like GitHub, Figma, Notion, and more via the Model Context Protocol so the AI can read from and write to those services.',
        ],
      },
      {
        heading: 'Who is NovaArc for?',
        body: [
          'NovaArc is designed for developers, founders, and designers who want to build and ship faster. Whether you are prototyping a SaaS, building an internal tool, or exploring a new idea — NovaArc gets you from idea to working app in minutes.',
        ],
      },
    ],
  },

  'first-project': {
    title: 'Your first project',
    subtitle: 'Get from zero to a running app in under five minutes.',
    icon: 'i-ph:play-circle-bold',
    sections: [
      {
        heading: 'Step 1 — Start from the home screen',
        body: [
          'From the home dashboard, type what you want to build in the prompt box and click **Build now**. You can also click one of the quick-start pills (Figma, GitHub, Team template) to start from an existing source.',
        ],
      },
      {
        heading: 'Step 2 — Watch NovaArc build',
        body: [
          'The AI will scaffold files, install packages, and start a dev server — all in real time. You can see the live preview in the right panel and the file tree on the left.',
        ],
      },
      {
        heading: 'Step 3 — Iterate with prompts',
        body: [
          'Use the chat panel to refine your app. Tell the AI what to change — "add a dark mode toggle", "connect a Postgres database", "make the header sticky" — and it will edit the relevant files and show you the result immediately.',
        ],
      },
      {
        heading: 'Step 4 — Deploy',
        body: [
          'When you are happy with your project, deploy it directly from NovaArc. Connect your Netlify or other provider via Settings → Applications, then ask the AI to deploy or click the Deploy button in the toolbar.',
        ],
      },
      {
        tip: 'You can save a project at any point by clicking the save icon or pressing ⌘S. Projects auto-save as you work.',
        body: [],
      },
    ],
  },

  'editor': {
    title: 'Code editor guide',
    subtitle: 'Everything you need to know about the built-in code editor.',
    icon: 'i-ph:code-bold',
    sections: [
      {
        heading: 'Editor basics',
        body: [
          'The NovaArc editor is powered by CodeMirror with full syntax highlighting for TypeScript, JavaScript, JSX/TSX, CSS, HTML, JSON, Markdown, Python, and more.',
          'The file tree on the left shows all files in your project. Click a file to open it, right-click for options (rename, delete, duplicate).',
        ],
      },
      {
        heading: 'Terminal',
        body: [
          'Open the integrated terminal from the bottom panel or press ⌃`. You can run any Node.js command, install packages with npm/pnpm/yarn, and manage git — all inside the WebContainer sandbox.',
        ],
      },
      {
        heading: 'Preview',
        body: [
          'The live preview updates automatically as files change. Use the port dropdown to switch between multiple running servers. Open the preview in a new tab for a full-screen view.',
        ],
      },
      {
        heading: 'Diff view',
        body: [
          'When the AI makes changes, a diff view shows exactly what was added or removed. You can accept all changes, reject all, or cherry-pick individual files.',
        ],
      },
    ],
  },

  'shortcuts': {
    title: 'Keyboard shortcuts',
    subtitle: 'Move faster with these keyboard shortcuts.',
    icon: 'i-ph:keyboard-bold',
    sections: [
      {
        heading: 'Global',
        body: [
          '`⌘K` / `Ctrl K` — Open command palette',
          '`⌘/` / `Ctrl /` — Toggle comment',
          '`⌘S` / `Ctrl S` — Save file',
          '`⌘Z` / `Ctrl Z` — Undo',
          '`⌘⇧Z` / `Ctrl ⇧Z` — Redo',
        ],
      },
      {
        heading: 'Chat & AI',
        body: [
          '`Enter` — Send message',
          '`⇧Enter` — New line in message',
          '`⌘Enter` — Accept all AI changes',
          '`⌘⌫` — Stop AI generation',
        ],
      },
      {
        heading: 'Editor',
        body: [
          '`⌘D` / `Ctrl D` — Select next occurrence',
          '`⌘⇧P` / `Ctrl ⇧P` — Command palette',
          '`⌘P` / `Ctrl P` — Quick open file',
          '`⌘]` / `Ctrl ]` — Indent line',
          '`⌘[` / `Ctrl [` — Outdent line',
          '`⌃ `` ` — Toggle terminal',
        ],
      },
    ],
  },

  'tokens': {
    title: 'How tokens work',
    subtitle: 'Understand your token quota, usage, and what to do when you run out.',
    icon: 'i-ph:coin-bold',
    sections: [
      {
        heading: 'What are tokens?',
        body: [
          'Tokens are the currency the AI uses to read and generate text. Every prompt you send and every response the AI generates consumes tokens. One token is roughly 4 characters of text.',
          'Your plan includes a monthly token quota. When the quota resets each billing cycle, your usage counter goes back to zero.',
        ],
      },
      {
        heading: 'Checking your usage',
        body: [
          'Go to Settings → Subscription to see your current token usage, quota, and billing cycle. A progress bar shows how much of your monthly budget you have used.',
        ],
      },
      {
        heading: 'Running out of tokens',
        body: [
          'If you exhaust your monthly quota you will see a "token budget exceeded" message. You can either wait for the next refill date or upgrade your plan to get a larger quota immediately.',
        ],
      },
      {
        heading: 'Tips to use fewer tokens',
        body: [
          'Keep your prompts focused — instead of "build me a full SaaS", break it into smaller tasks.',
          'Avoid re-prompting the AI for things you can fix manually in the editor.',
          'Use the diff view to accept only what you need — the AI will not re-generate unchanged code.',
        ],
      },
    ],
  },

  'connectors': {
    title: 'Connectors (MCP)',
    subtitle: 'Connect external tools and services so the AI can read from and write to them.',
    icon: 'i-ph:plug-bold',
    sections: [
      {
        heading: 'What are connectors?',
        body: [
          'Connectors use the Model Context Protocol (MCP) to give the AI access to external tools — GitHub repos, Figma files, Notion pages, Supabase databases, and more.',
          'Once connected, you can reference these services naturally in your prompts: "pull my latest GitHub repo", "import that Figma frame", "read the users table from Supabase".',
        ],
      },
      {
        heading: 'Built-in connectors',
        body: [
          'NovaArc ships with built-in connectors for: **GitHub**, **Supabase**, **Netlify**, **Figma**, **Notion**, **Linear**, **Slack**, **Jira**, **Sentry**, and **Miro**.',
          'Enable them from Settings → Connectors. Click Connect next to the service you want to add.',
        ],
      },
      {
        heading: 'OAuth apps',
        body: [
          'Some connectors (GitHub, Figma, Notion) use OAuth. When you click Connect, you will be redirected to the service to authorise NovaArc. After approval you will be sent back to the Applications page with a "Connected" status.',
        ],
      },
      {
        heading: 'Custom MCP servers',
        body: [
          'You can also add any MCP-compatible server as a custom connector. Go to Settings → Connectors, click **Add custom**, and enter the server URL, transport type (SSE or WebSocket), and authentication details.',
        ],
      },
      {
        heading: 'Disconnecting',
        body: [
          'To remove a connector, go to Settings → Applications or Settings → Connectors and click Disconnect. This revokes NovaArc\'s access token. You can always reconnect later.',
        ],
      },
    ],
  },

  'projects': {
    title: 'Projects & sharing',
    subtitle: 'Manage, share, and collaborate on your NovaArc projects.',
    icon: 'i-ph:folders-bold',
    sections: [
      {
        heading: 'Project list',
        body: [
          'All your projects are listed on the Projects page (accessible from the sidebar). You can search, filter, and sort by last modified, name, or creation date.',
        ],
      },
      {
        heading: 'Sharing',
        body: [
          'Click the Share button in the toolbar to get a shareable link to your project\'s live preview. Anyone with the link can view the running app.',
          'For full collaboration — where teammates can edit code and chat with the AI — invite them from the project settings. Collaboration requires a Pro or Team plan.',
        ],
      },
      {
        heading: 'Forking',
        body: [
          'Fork any project to create an independent copy. This is useful for experimenting with changes without affecting the original, or for using a project as a starting template.',
        ],
      },
      {
        heading: 'Export & download',
        body: [
          'You can download the full source of any project as a ZIP file from the project menu (⋯ → Export). The archive includes all source files but not node_modules.',
        ],
      },
    ],
  },

  'troubleshooting': {
    title: 'Common issues',
    subtitle: 'Solutions to the most frequently encountered problems.',
    icon: 'i-ph:wrench-bold',
    sections: [
      {
        heading: 'Preview not loading',
        body: [
          '**Check the terminal** — If the dev server crashed, the preview will be blank. Open the terminal tab and look for error output. Often it is a missing package or a syntax error.',
          '**Wrong port** — If your app starts on a non-default port, use the port dropdown in the preview header to select the right one.',
          '**Restart server** — Run `npm run dev` (or the appropriate start command) in the terminal to restart the dev server.',
        ],
      },
      {
        heading: 'Token budget exceeded',
        body: [
          'You have hit your monthly token quota. Options: (1) wait until your quota resets on the next billing date, (2) upgrade your plan from Settings → Subscription for a larger quota.',
        ],
      },
      {
        heading: 'OAuth connection failed',
        body: [
          'If a Connect button redirects back with an error, try clearing your browser cookies for this site and reconnecting. If the issue persists, contact support.',
        ],
      },
      {
        heading: 'AI is generating wrong code',
        body: [
          'Try being more specific in your prompt. Include the framework, language, and exact behaviour you expect. You can also paste an error message directly into the chat to get a targeted fix.',
        ],
      },
      {
        heading: 'Still stuck?',
        body: [
          'Email us at **support@novaarc.app** and include your project URL and a description of the issue. We typically respond within one business day.',
        ],
      },
    ],
  },
};

// ── Loader ───────────────────────────────────────────────────────────────────

export async function loader({ params }: LoaderFunctionArgs) {
  const slug = params.slug ?? '';
  const page = DOCS[slug];
  if (!page) throw new Response('Not found', { status: 404 });
  return json({ page, slug });
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Render a body string with basic **bold**, `code` markup */
function RichText({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let i = 0;
  const re = /\*\*(.+?)\*\*|`(.+?)`/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > i) parts.push(text.slice(i, m.index));
    if (m[1]) parts.push(<strong key={m.index} className="font-semibold text-novaArc-elements-textPrimary">{m[1]}</strong>);
    if (m[2]) parts.push(<code key={m.index} className="font-mono text-[11px] bg-novaArc-elements-background-depth-3 px-1 py-0.5 rounded">{m[2]}</code>);
    i = m.index + m[0].length;
  }
  if (i < text.length) parts.push(text.slice(i));
  return <>{parts}</>;
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function HelpSlugPage() {
  const { page } = useLoaderData<typeof loader>();

  return (
    <article className="max-w-2xl mx-auto px-6 py-10">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-1.5 text-xs text-novaArc-elements-textSecondary mb-6">
        <Link to="/help" className="hover:text-novaArc-elements-textPrimary transition-colors">Help Center</Link>
        <span className="opacity-40">/</span>
        <span className="text-novaArc-elements-textPrimary">{page.title}</span>
      </nav>

      {/* Header */}
      <div className="flex items-start gap-4 mb-8">
        <div className={classNames('w-10 h-10 flex items-center justify-center rounded-xl bg-accent/10 text-accent flex-shrink-0', page.icon)}>
          <div className={classNames(page.icon, 'w-6 h-6')} />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-novaArc-elements-textPrimary leading-tight">{page.title}</h1>
          <p className="text-sm text-novaArc-elements-textSecondary mt-1">{page.subtitle}</p>
        </div>
      </div>

      {/* Sections */}
      <div className="flex flex-col gap-8">
        {page.sections.map((section, idx) => (
          <div key={idx}>
            {section.heading && (
              <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-3">
                {section.heading}
              </h2>
            )}

            {section.tip && (
              <div className="flex items-start gap-3 px-4 py-3 rounded-lg bg-accent/5 border border-accent/20 mb-3">
                <div className="i-ph:lightbulb-bold w-4 h-4 text-accent flex-shrink-0 mt-0.5" />
                <p className="text-sm text-novaArc-elements-textSecondary">
                  <RichText text={section.tip} />
                </p>
              </div>
            )}

            {section.body.length > 0 && (
              <ul className="flex flex-col gap-3">
                {section.body.map((line, li) => (
                  <li key={li} className="text-sm text-novaArc-elements-textSecondary leading-relaxed">
                    <RichText text={line} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>

      {/* Footer nav */}
      <div className="mt-10 pt-6 border-t border-novaArc-elements-borderColor flex items-center justify-between">
        <Link
          to="/help"
          className="flex items-center gap-1.5 text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
        >
          <div className="i-ph:arrow-left-bold w-3.5 h-3.5" />
          Back to Help Center
        </Link>
        <a
          href="mailto:support@novaarc.app"
          className="text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
        >
          Still need help? Contact support →
        </a>
      </div>
    </article>
  );
}
