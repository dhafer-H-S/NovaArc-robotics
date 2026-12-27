import { useEffect, useMemo, useState } from 'react';
import { useRevalidator } from '@remix-run/react';
import { classNames } from '~/utils/classNames';
import type { InstructionsDoc } from '~/lib/robotics/types';
import styles from './terminal.module.scss';

/**
 * INSTRUCTIONS tab — a generated, checkable assembly checklist (tools & assumptions,
 * numbered phases, sub-steps with tool/part chips). Checkbox state is persisted to
 * spec_json.instructions. Our own original implementation.
 */
export default function RoboticsInstructions({
  roboticsId,
  instructions,
  generating,
}: {
  roboticsId: string;
  instructions: InstructionsDoc | null;
  generating?: boolean;
}) {
  const revalidator = useRevalidator();
  const [doc, setDoc] = useState<InstructionsDoc | null>(instructions);
  const [busy, setBusy] = useState(false);

  // Keep local state in sync when the loader revalidates with a freshly auto-generated doc.
  useEffect(() => {
    setDoc(instructions);
  }, [instructions]);

  const { done, total } = useMemo(() => {
    let d = 0;
    let t = 0;
    for (const p of doc?.phases ?? []) for (const s of p.steps) {
      t += 1;
      if (s.done) d += 1;
    }
    return { done: d, total: t };
  }, [doc]);

  const generate = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/robotics/${roboticsId}/instructions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'generate' }),
      });
      const data = (await res.json().catch(() => null)) as { instructions?: InstructionsDoc } | null;
      if (data?.instructions) setDoc(data.instructions);
    } finally {
      setBusy(false);
      revalidator.revalidate();
    }
  };

  const toggle = async (stepId: string, next: boolean) => {
    setDoc((prev) =>
      prev
        ? {
            ...prev,
            phases: prev.phases.map((p) => ({
              ...p,
              steps: p.steps.map((s) => (s.id === stepId ? { ...s, done: next } : s)),
            })),
          }
        : prev,
    );
    await fetch(`/api/robotics/${roboticsId}/instructions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'toggle', stepId, done: next }),
    }).catch(() => undefined);
  };

  if (!doc) {
    const working = busy || generating;
    return (
      <div className="h-full flex flex-col items-center justify-center text-center px-8" style={{ color: 'var(--rt-text-3)' }}>
        <div className="i-ph:file-text-bold w-10 h-10 mb-3" style={working ? { color: 'var(--rt-accent)' } : undefined} />
        <div className={classNames(styles.label, 'text-sm mb-1')} style={{ color: 'var(--rt-text-2)' }}>
          Build Instructions
        </div>
        {working ? (
          <div className="text-xs max-w-xs mb-4 flex items-center gap-1.5">
            <div className="i-ph:circle-notch-bold w-3.5 h-3.5 animate-spin" />
            Writing your step-by-step assembly checklist…
          </div>
        ) : (
          <>
            <p className="text-xs max-w-xs mb-4">
              A step-by-step assembly checklist is generated automatically from your parts and wiring.
            </p>
            <button className={styles.btnPrimary} onClick={generate} disabled={busy}>
              <div className="i-ph:sparkle-bold w-4 h-4" />
              Generate now
            </button>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="p-6 max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-2">
          <div className="i-ph:list-checks-bold w-5 h-5" style={{ color: 'var(--rt-accent)' }} />
          <span className={classNames(styles.label, 'text-sm')} style={{ color: 'var(--rt-text)' }}>
            Instructions
          </span>
          <span className="text-xs" style={{ color: 'var(--rt-text-3)' }}>
            {done}/{total} done
          </span>
        </div>
        <button className={styles.btnGhost} onClick={generate} disabled={busy}>
          {busy ? <div className="i-ph:circle-notch-bold w-4 h-4 animate-spin" /> : <div className="i-ph:arrows-clockwise-bold w-4 h-4" />}
          Regenerate
        </button>
      </div>

      {/* Tools & assumptions */}
      <div className={classNames(styles.card, 'p-5 mb-6')}>
        <div className="grid md:grid-cols-2 gap-6">
          <div>
            <div className={classNames(styles.label, 'text-xs mb-3 flex items-center gap-1.5')} style={{ color: 'var(--rt-text-3)' }}>
              <div className="i-ph:wrench-bold w-3.5 h-3.5" /> Tools
            </div>
            <ul className="space-y-1.5">
              {doc.tools.map((t, i) => (
                <li key={i} className="text-sm flex items-start gap-2" style={{ color: 'var(--rt-text-2)' }}>
                  <div className="i-ph:dot-outline-bold w-4 h-4 flex-shrink-0" style={{ color: 'var(--rt-accent)' }} />
                  {t}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <div className={classNames(styles.label, 'text-xs mb-3 flex items-center gap-1.5')} style={{ color: 'var(--rt-text-3)' }}>
              <div className="i-ph:info-bold w-3.5 h-3.5" /> Assumptions
            </div>
            <ul className="space-y-1.5">
              {doc.assumptions.map((a, i) => (
                <li key={i} className="text-sm flex items-start gap-2" style={{ color: 'var(--rt-text-2)' }}>
                  <span style={{ color: 'var(--rt-text-3)' }}>–</span>
                  {a}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {/* Phases */}
      <div className="space-y-4">
        {doc.phases.map((phase, pi) => {
          const pDone = phase.steps.filter((s) => s.done).length;
          return (
            <div key={pi} className={classNames(styles.card, 'p-5')}>
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold" style={{ color: 'var(--rt-text-3)' }}>
                    {pi + 1}.
                  </span>
                  <span className={classNames(styles.label, 'text-sm')} style={{ color: 'var(--rt-text)' }}>
                    {phase.title}
                  </span>
                </div>
                <span
                  className="text-[11px] px-2 py-0.5 rounded"
                  style={{
                    color: pDone === phase.steps.length ? 'var(--rt-accent)' : 'var(--rt-text-3)',
                    border: `1px solid ${pDone === phase.steps.length ? 'var(--rt-accent)' : 'var(--rt-border)'}`,
                  }}
                >
                  {pDone}/{phase.steps.length}
                </span>
              </div>
              <div className="space-y-3">
                {phase.steps.map((step, si) => (
                  <div key={step.id} className="flex items-start gap-3">
                    <button
                      onClick={() => toggle(step.id, !step.done)}
                      className="mt-0.5 flex-shrink-0 w-4 h-4 rounded flex items-center justify-center"
                      style={{
                        border: `1px solid ${step.done ? 'var(--rt-accent)' : 'var(--rt-border-strong)'}`,
                        background: step.done ? 'var(--rt-accent)' : 'transparent',
                      }}
                      aria-label={step.done ? 'Mark step incomplete' : 'Mark step complete'}
                    >
                      {step.done && <div className="i-ph:check-bold w-3 h-3" style={{ color: '#06210f' }} />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div
                        className="text-sm"
                        style={{ color: step.done ? 'var(--rt-text-3)' : 'var(--rt-text)', textDecoration: step.done ? 'line-through' : 'none' }}
                      >
                        <span style={{ color: 'var(--rt-text-3)' }}>
                          {pi + 1}.{si + 1}{' '}
                        </span>
                        {step.text}
                      </div>
                      {(step.tools?.length || step.parts?.length) && (
                        <div className="flex flex-wrap gap-1.5 mt-1.5">
                          {step.tools?.map((t, i) => (
                            <span key={`t${i}`} className={styles.chip} style={{ borderColor: '#a78bfa55', color: '#a78bfa' }}>
                              <div className="i-ph:wrench-bold w-3 h-3" />
                              {t}
                            </span>
                          ))}
                          {step.parts?.map((p, i) => (
                            <span key={`p${i}`} className={styles.chip} style={{ borderColor: '#22c55e55', color: '#22c55e' }}>
                              <div className="i-ph:cube-bold w-3 h-3" />
                              {p}
                            </span>
                          ))}
                        </div>
                      )}
                      {step.details && (
                        <div className="text-xs mt-1" style={{ color: 'var(--rt-text-3)' }}>
                          {step.details}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
