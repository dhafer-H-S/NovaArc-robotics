import { useEffect, useRef, useState } from 'react';

let mermaidLoaded: Promise<typeof import('mermaid').default> | null = null;

/** Load + initialize mermaid once (browser only). */
function loadMermaid() {
  if (!mermaidLoaded) {
    mermaidLoaded = import('mermaid').then((m) => {
      m.default.initialize({
        startOnLoad: false,
        theme: 'dark',
        securityLevel: 'strict',
        flowchart: { curve: 'basis', htmlLabels: true },
      });
      return m.default;
    });
  }
  return mermaidLoaded;
}

let seq = 0;

/** Renders a Mermaid diagram from source text. Browser-only; safe to lazy-load. */
export function MermaidDiagram({ code, title }: { code: string; title?: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const idRef = useRef(`mmd-${++seq}`);

  useEffect(() => {
    let alive = true;
    setError(null);
    setSvg(null);
    loadMermaid()
      .then(async (mermaid) => {
        const trimmed = code.trim();
        // Validate FIRST so a malformed diagram never renders mermaid's "Syntax
        // error" bomb graphic — parse with suppressErrors returns false instead.
        const valid = await mermaid.parse(trimmed, { suppressErrors: true });
        if (!valid) {
          if (alive) setError('invalid');
          return;
        }
        // Fresh id per attempt so mermaid never collides with a prior render node.
        const res = await mermaid.render(`${idRef.current}-${++seq}`, trimmed);
        if (alive) setSvg(res.svg);
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : 'Could not render diagram.');
      });
    return () => {
      alive = false;
    };
  }, [code]);

  if (error) {
    return (
      <div className="rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-3">
        <div className="flex items-center gap-1.5 text-xs text-novaArc-elements-textTertiary">
          <div className="i-ph:chart-line-bold w-3.5 h-3.5" />
          {title || 'Diagram'} — couldn’t be rendered
        </div>
        <details className="mt-1.5">
          <summary className="text-[11px] text-novaArc-elements-textTertiary cursor-pointer">View source</summary>
          <pre className="mt-1 text-[11px] text-novaArc-elements-textSecondary overflow-x-auto whitespace-pre-wrap">{code}</pre>
        </details>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-novaArc-elements-borderColor bg-white p-3 overflow-x-auto">
      {title && <div className="text-xs text-gray-500 mb-2 font-medium">{title}</div>}
      {svg ? (
        <div dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        <div className="flex items-center gap-2 text-xs text-gray-500 py-4 justify-center">
          <div className="i-ph:circle-notch-bold w-4 h-4 animate-spin" />
          Rendering diagram…
        </div>
      )}
    </div>
  );
}

export default MermaidDiagram;
