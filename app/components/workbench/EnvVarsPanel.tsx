/**
 * EnvVarsPanel — project environment variables editor
 *
 * Lets the owner view, add, edit, and delete KEY=VALUE pairs.
 * Saved vars are written to the container's .env file automatically.
 */
import { useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { useStore } from '@nanostores/react';
import { currentProjectId } from '~/lib/stores/project';
import { classNames } from '~/utils/classNames';

interface EnvVar {
  key: string;
  value: string;
}

export function EnvVarsPanel() {
  const projectId = useStore(currentProjectId);
  const [vars, setVars] = useState<EnvVar[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showValues, setShowValues] = useState(false);

  // New-var form
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const newKeyRef = useRef<HTMLInputElement>(null);

  // Load vars
  useEffect(() => {
    if (!projectId) return;
    setLoading(true);
    fetch(`/api/projects/${projectId}/env-vars`)
      .then((r) => r.json<{ vars: EnvVar[] }>())
      .then((d) => setVars(d.vars ?? []))
      .catch(() => { /* silently ignore if container not ready */ })
      .finally(() => setLoading(false));
  }, [projectId]);

  const handleAdd = async () => {
    const key = newKey.trim().toUpperCase();
    if (!key) return;
    if (!/^[A-Z0-9_]+$/.test(key)) {
      toast.error('Key must be letters, numbers, or underscores');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/env-vars`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, value: newValue }),
      });
      if (!res.ok) throw new Error(await res.text());
      setVars((prev) => {
        const filtered = prev.filter((v) => v.key !== key);
        return [...filtered, { key, value: newValue }].sort((a, b) => a.key.localeCompare(b.key));
      });
      setNewKey('');
      setNewValue('');
      newKeyRef.current?.focus();
      toast.success(`Saved ${key}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to save');
    }
    setSaving(false);
  };

  const handleDelete = async (key: string) => {
    setSaving(true);
    try {
      await fetch(`/api/projects/${projectId}/env-vars`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key }),
      });
      setVars((prev) => prev.filter((v) => v.key !== key));
      toast.success(`Deleted ${key}`);
    } catch {
      toast.error('Failed to delete');
    }
    setSaving(false);
  };

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-novaArc-elements-borderColor">
        <div className="flex items-center gap-2">
          <div className="i-ph:key text-novaArc-elements-textSecondary" />
          <span className="text-sm font-medium text-novaArc-elements-textPrimary">Environment Variables</span>
        </div>
        <button
          onClick={() => setShowValues((v) => !v)}
          className="text-xs text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
          title={showValues ? 'Hide values' : 'Show values'}
        >
          <div className={classNames('text-base', showValues ? 'i-ph:eye-slash' : 'i-ph:eye')} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {loading ? (
          <div className="flex items-center justify-center py-8">
            <div className="i-svg-spinners:90-ring-with-bg text-novaArc-elements-loader-progress text-2xl" />
          </div>
        ) : vars.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <div className="i-ph:key text-3xl text-novaArc-elements-textSecondary mb-3" />
            <p className="text-sm text-novaArc-elements-textSecondary">No environment variables yet</p>
            <p className="text-xs text-novaArc-elements-textTertiary mt-1">
              Variables are injected as .env in your project
            </p>
          </div>
        ) : (
          vars.map(({ key, value }) => (
            <div
              key={key}
              className="flex items-center gap-2 px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-3 group"
            >
              <div className="flex-1 min-w-0">
                <p className="text-xs font-mono font-semibold text-novaArc-elements-textPrimary truncate">{key}</p>
                <p className="text-xs font-mono text-novaArc-elements-textSecondary truncate mt-0.5">
                  {showValues ? value || <span className="italic opacity-50">empty</span> : '•'.repeat(Math.min(16, value.length || 4))}
                </p>
              </div>
              <button
                onClick={() => handleDelete(key)}
                disabled={saving}
                className="opacity-0 group-hover:opacity-100 text-novaArc-elements-textSecondary hover:text-red-400 transition-all"
                title="Delete"
              >
                <div className="i-ph:trash text-base" />
              </button>
            </div>
          ))
        )}
      </div>

      {/* Add new var form */}
      <div className="border-t border-novaArc-elements-borderColor p-3 space-y-2">
        <p className="text-xs text-novaArc-elements-textSecondary font-medium">Add / update variable</p>
        <div className="flex gap-2">
          <input
            ref={newKeyRef}
            value={newKey}
            onChange={(e) => setNewKey(e.target.value.toUpperCase())}
            onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
            placeholder="KEY"
            className="flex-1 min-w-0 px-2 py-1.5 text-xs font-mono rounded-md border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-novaArc-elements-textPrimary placeholder-novaArc-elements-textTertiary focus:outline-none focus:border-novaArc-elements-item-contentAccent"
          />
          <input
            value={newValue}
            onChange={(e) => setNewValue(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
            placeholder="value"
            type={showValues ? 'text' : 'password'}
            className="flex-1 min-w-0 px-2 py-1.5 text-xs font-mono rounded-md border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-novaArc-elements-textPrimary placeholder-novaArc-elements-textTertiary focus:outline-none focus:border-novaArc-elements-item-contentAccent"
          />
        </div>
        <button
          onClick={handleAdd}
          disabled={saving || !newKey.trim()}
          className="w-full py-1.5 rounded-md text-xs font-semibold bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text hover:opacity-90 disabled:opacity-40 transition-opacity"
        >
          {saving ? 'Saving…' : 'Save Variable'}
        </button>
      </div>
    </div>
  );
}
