/**
 * PromptLibraryModal — browse, select, create and delete saved prompts.
 */
import { useState, useEffect } from 'react';
import * as RadixDialog from '@radix-ui/react-dialog';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'react-toastify';
import { classNames } from '~/utils/classNames';
import { dialogBackdropVariants, dialogVariants, DialogTitle } from '~/components/ui/Dialog';

interface Prompt {
  id: string;
  title: string;
  content: string;
  created_at: string;
}

interface PromptLibraryModalProps {
  open: boolean;
  onClose: () => void;
  onSelect: (content: string) => void;
}

export function PromptLibraryModal({ open, onClose, onSelect }: PromptLibraryModalProps) {
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [showCreate, setShowCreate] = useState(false);

  const fetchPrompts = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/me/prompt-library');
      if (res.ok) {
        const data = await res.json() as { prompts: Prompt[] };
        setPrompts(data.prompts ?? []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) fetchPrompts();
  }, [open]);

  const handleCreate = async () => {
    const title = newTitle.trim();
    const content = newContent.trim();
    if (!title || !content) {
      toast.error('Title and content are required.');
      return;
    }
    setCreating(true);
    try {
      const res = await fetch('/api/me/prompt-library', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, content }),
      });
      if (!res.ok) {
        const err = await res.json() as { error?: string };
        toast.error(err.error ?? 'Failed to save prompt');
        return;
      }
      const created = await res.json() as Prompt;
      setPrompts((prev) => [created, ...prev]);
      setNewTitle('');
      setNewContent('');
      setShowCreate(false);
      toast.success('Prompt saved');
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/me/prompt-library/${id}`, { method: 'DELETE' });
    if (res.ok || res.status === 204) {
      setPrompts((prev) => prev.filter((p) => p.id !== id));
      toast.success('Prompt deleted');
    } else {
      toast.error('Failed to delete prompt');
    }
  };

  return (
    <RadixDialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay asChild>
          <motion.div
            className="fixed inset-0 z-[9998] bg-black/60 backdrop-blur-sm"
            initial="closed"
            animate={open ? 'open' : 'closed'}
            exit="closed"
            variants={dialogBackdropVariants}
          />
        </RadixDialog.Overlay>
        <RadixDialog.Content asChild>
          <motion.div
            className="fixed z-[9999] top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-lg bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-2xl shadow-2xl flex flex-col max-h-[80vh] outline-none"
            initial="closed"
            animate={open ? 'open' : 'closed'}
            exit="closed"
            variants={dialogVariants}
          >
            {/* Header */}
            <DialogTitle>
              <span>Prompt Library</span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowCreate((v) => !v)}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm bg-accent text-white hover:bg-accent/90 transition-colors"
                >
                  <div className="i-ph:plus shrink-0" />
                  New
                </button>
                <RadixDialog.Close className="flex items-center justify-center w-8 h-8 rounded-lg text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors">
                  <div className="i-ph:x" />
                </RadixDialog.Close>
              </div>
            </DialogTitle>

            {/* Create form */}
            <AnimatePresence>
              {showCreate && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.15 }}
                  className="overflow-hidden border-b border-novaArc-elements-borderColor"
                >
                  <div className="px-5 py-4 space-y-3">
                    <input
                      type="text"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="Prompt title…"
                      maxLength={200}
                      className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent/60"
                    />
                    <textarea
                      value={newContent}
                      onChange={(e) => setNewContent(e.target.value)}
                      placeholder="Prompt content…"
                      rows={4}
                      maxLength={10_000}
                      className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary resize-none focus:outline-none focus:border-accent/60"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        onClick={() => { setShowCreate(false); setNewTitle(''); setNewContent(''); }}
                        className="px-3 py-1.5 rounded-lg text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={handleCreate}
                        disabled={creating}
                        className="px-4 py-1.5 rounded-lg text-sm bg-accent text-white hover:bg-accent/90 transition-colors disabled:opacity-40"
                      >
                        {creating ? 'Saving…' : 'Save'}
                      </button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Prompt list */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2">
              {loading && (
                <p className="text-sm text-novaArc-elements-textSecondary">Loading…</p>
              )}
              {!loading && prompts.length === 0 && (
                <div className="flex flex-col items-center justify-center py-12 gap-3 text-novaArc-elements-textSecondary">
                  <div className="i-ph:book-open-text text-4xl opacity-30" />
                  <p className="text-sm">No prompts yet. Create one with the New button.</p>
                </div>
              )}
              {!loading && prompts.map((p) => (
                <div
                  key={p.id}
                  className="group flex items-start gap-3 px-3 py-3 rounded-xl border border-novaArc-elements-borderColor hover:border-accent/40 hover:bg-novaArc-elements-item-backgroundActive transition-colors cursor-pointer"
                  onClick={() => { onSelect(p.content); onClose(); }}
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-novaArc-elements-textPrimary truncate">{p.title}</p>
                    <p className="text-xs text-novaArc-elements-textSecondary mt-0.5 line-clamp-2">
                      {p.content}
                    </p>
                  </div>
                  <button
                    onClick={(e) => { e.stopPropagation(); handleDelete(p.id); }}
                    className="shrink-0 opacity-0 group-hover:opacity-100 flex items-center justify-center w-7 h-7 rounded-lg text-novaArc-elements-textSecondary hover:text-red-400 hover:bg-red-400/10 transition-all"
                    aria-label="Delete prompt"
                  >
                    <div className="i-ph:trash text-sm" />
                  </button>
                </div>
              ))}
            </div>
          </motion.div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
