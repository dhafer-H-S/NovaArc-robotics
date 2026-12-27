/**
 * MarketplaceSubmitModal.tsx
 * Dialog for submitting a project to the NovaArc marketplace.
 */
import { AnimatePresence, motion } from 'framer-motion';
import { useState } from 'react';

interface Props {
  open: boolean;
  onClose: () => void;
  projectId: string | null;
}

const CATEGORIES = [
  { value: 'app', label: 'App' },
  { value: 'tool', label: 'Tool' },
  { value: 'template', label: 'Template' },
  { value: 'plugin', label: 'Plugin' },
  { value: 'other', label: 'Other' },
];

const INPUT_CLS =
  'w-full rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 px-3 py-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent/60 transition-colors';

const backdropVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1 },
};
const dialogVariants = {
  hidden: { opacity: 0, scale: 0.97, y: 8 },
  visible: { opacity: 1, scale: 1, y: 0, transition: { type: 'spring', stiffness: 400, damping: 30 } },
  exit: { opacity: 0, scale: 0.97, y: 8, transition: { duration: 0.15 } },
};

export function MarketplaceSubmitModal({ open, onClose, projectId }: Props) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('app');
  const [tags, setTags] = useState('');
  const [iconUrl, setIconUrl] = useState('');
  const [demoUrl, setDemoUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const reset = () => {
    setName('');
    setDescription('');
    setCategory('app');
    setTags('');
    setIconUrl('');
    setDemoUrl('');
    setError(null);
    setSubmitted(false);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) {
      setError('Could not determine project ID. Save your project first.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/marketplace`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
          category,
          tags: tags.trim(),
          icon_url: iconUrl.trim() || undefined,
          demo_url: demoUrl.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const data = await res.json<{ error?: string }>().catch(() => ({}));
        throw new Error((data as any).error ?? `Request failed (${res.status})`);
      }
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          variants={backdropVariants}
          initial="hidden"
          animate="visible"
          exit="hidden"
          transition={{ duration: 0.15 }}
        >
          {/* Backdrop */}
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            onClick={handleClose}
            aria-hidden="true"
          />

          {/* Dialog */}
          <motion.div
            className="relative z-10 w-full max-w-lg rounded-2xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 shadow-2xl"
            variants={dialogVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            role="dialog"
            aria-modal="true"
            aria-labelledby="marketplace-dialog-title"
          >
            <div className="px-6 py-5 border-b border-novaArc-elements-borderColor flex items-center justify-between">
              <h2 id="marketplace-dialog-title" className="text-base font-semibold text-novaArc-elements-textPrimary">
                Submit to Marketplace
              </h2>
              <button
                onClick={handleClose}
                className="text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
                aria-label="Close"
              >
                <div className="i-ph:x text-lg" />
              </button>
            </div>

            <div className="px-6 py-5">
              {submitted ? (
                <div className="text-center py-6 space-y-3">
                  <div className="text-4xl">🎉</div>
                  <p className="font-semibold text-novaArc-elements-textPrimary">Submission received!</p>
                  <p className="text-sm text-novaArc-elements-textSecondary">
                    Your app has been submitted for review. We'll notify you when it's approved.
                  </p>
                  <button
                    onClick={handleClose}
                    className="mt-2 px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors"
                  >
                    Done
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-4">
                  {error && (
                    <div className="px-3 py-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
                      {error}
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
                      App name *
                    </label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                      maxLength={100}
                      placeholder="My Awesome App"
                      className={INPUT_CLS}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
                      Description *
                    </label>
                    <textarea
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      required
                      maxLength={2000}
                      rows={3}
                      placeholder="What does your app do? Who is it for?"
                      className={`${INPUT_CLS} resize-y`}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
                        Category *
                      </label>
                      <select
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                        className={INPUT_CLS}
                      >
                        {CATEGORIES.map((c) => (
                          <option key={c.value} value={c.value}>{c.label}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
                        Tags (comma-separated)
                      </label>
                      <input
                        type="text"
                        value={tags}
                        onChange={(e) => setTags(e.target.value)}
                        maxLength={200}
                        placeholder="productivity, ai, open-source"
                        className={INPUT_CLS}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
                      Icon URL <span className="text-novaArc-elements-textSecondary font-normal">(optional)</span>
                    </label>
                    <input
                      type="url"
                      value={iconUrl}
                      onChange={(e) => setIconUrl(e.target.value)}
                      placeholder="https://example.com/icon.png"
                      className={INPUT_CLS}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
                      Demo URL <span className="text-novaArc-elements-textSecondary font-normal">(optional)</span>
                    </label>
                    <input
                      type="url"
                      value={demoUrl}
                      onChange={(e) => setDemoUrl(e.target.value)}
                      placeholder="https://my-app.example.com"
                      className={INPUT_CLS}
                    />
                  </div>

                  <div className="flex items-center gap-3 pt-1">
                    <button
                      type="submit"
                      disabled={submitting || !projectId}
                      className="flex-1 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors disabled:opacity-50"
                    >
                      {submitting ? 'Submitting…' : 'Submit for review'}
                    </button>
                    <button
                      type="button"
                      onClick={handleClose}
                      className="px-4 py-2 rounded-lg border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary text-sm hover:bg-novaArc-elements-background-depth-3 transition-colors"
                    >
                      Cancel
                    </button>
                  </div>

                  {!projectId && (
                    <p className="text-xs text-yellow-500">
                      Save your project first to enable marketplace submission.
                    </p>
                  )}
                </form>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
