import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'react-toastify';
import { pendingAttachments } from '~/lib/stores/attachments';
import { classNames } from '~/utils/classNames';

interface PlusMenuProps {
  enhancingPrompt?: boolean;
  inputLength?: number;
  onOpenPromptLibrary?: () => void;
}

interface MenuItem {
  icon: string;
  label: string;
  comingSoon?: boolean;
  onClick?: () => void;
}

export function PlusMenu({ inputLength = 0, onOpenPromptLibrary }: PlusMenuProps) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const portalRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState<{ bottom: number; left: number } | null>(null);

  // Close on outside click — must also exclude the portal which lives in document.body
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      const insideButton = menuRef.current?.contains(target) || buttonRef.current?.contains(target);
      const insidePortal = portalRef.current?.contains(target);
      if (!insideButton && !insidePortal) {
        setOpen(false);
      }
    };

    if (open) {
      // Use capture so we see the event before React's bubbling
      document.addEventListener('mousedown', handler, true);
    }

    return () => document.removeEventListener('mousedown', handler, true);
  }, [open]);

  const openMenu = () => {
    if (buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect();
      setMenuPos({
        bottom: window.innerHeight - rect.top + 6,
        left: rect.left,
      });
    }
    setOpen((v) => !v);
  };

  const menuItems: MenuItem[] = [
    {
      icon: 'i-ph:paperclip',
      label: 'Attach file',
      onClick: () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '*/*';
        input.multiple = true;
        input.style.display = 'none';
        document.body.appendChild(input);

        input.addEventListener('change', () => {
          const files = Array.from(input.files ?? []);
          document.body.removeChild(input);
          if (files.length === 0) return;

          const MAX_SIZE = 20 * 1024 * 1024; // 20 MB (text/pdf/image)
          const MAX_VIDEO_SIZE = 50 * 1024 * 1024; // 50 MB (video)

          const IMAGE_EXTS = /\.(png|jpe?g|gif|webp|svg|bmp|ico|tiff?)$/i;
          const VIDEO_EXTS = /\.(mp4|mov|webm|m4v|avi|mkv)$/i;
          const PDF_EXTS = /\.pdf$/i;
          const TEXT_EXTS = /\.(txt|md|mdx|ts|tsx|js|jsx|mjs|cjs|json|json5|yaml|yml|toml|xml|html|htm|css|scss|sass|less|sh|bash|zsh|py|rb|go|rs|java|c|cpp|h|hpp|cs|php|swift|kt|sql|env|gitignore|prettierrc|eslintrc|editorconfig|lock|prisma|graphql|gql|vue|svelte|astro|tf|tfvars)$/i;

          for (const file of files) {
            const isImage = IMAGE_EXTS.test(file.name) || file.type.startsWith('image/');
            const isVideo = VIDEO_EXTS.test(file.name) || file.type.startsWith('video/');
            const isPdf = PDF_EXTS.test(file.name) || file.type === 'application/pdf';
            const isText = TEXT_EXTS.test(file.name) || file.type.startsWith('text/');

            const sizeCap = isVideo ? MAX_VIDEO_SIZE : MAX_SIZE;
            if (file.size > sizeCap) {
              toast.error(`${file.name} is too large (max ${isVideo ? '50' : '20'} MB)`);
              continue;
            }

            if (isImage) {
              const reader = new FileReader();
              reader.onload = () => {
                pendingAttachments.set([
                  ...pendingAttachments.get(),
                  {
                    name: file.name,
                    kind: 'image',
                    dataUrl: reader.result as string,
                    mimeType: file.type || 'image/png',
                    file,
                    previewUrl: URL.createObjectURL(file),
                  },
                ]);
                toast.success(`Attached ${file.name}`);
              };
              reader.onerror = () => toast.error(`Failed to read ${file.name}`);
              reader.readAsDataURL(file);
            } else if (isVideo) {
              pendingAttachments.set([
                ...pendingAttachments.get(),
                {
                  name: file.name,
                  kind: 'video',
                  mimeType: file.type || 'video/mp4',
                  file,
                  previewUrl: URL.createObjectURL(file),
                },
              ]);
              toast.success(`Attached ${file.name}`);
            } else if (isPdf) {
              const reader = new FileReader();
              reader.onload = () => {
                pendingAttachments.set([
                  ...pendingAttachments.get(),
                  { name: file.name, kind: 'pdf', dataUrl: reader.result as string, mimeType: 'application/pdf', file },
                ]);
                toast.success(`Attached ${file.name}`);
              };
              reader.onerror = () => toast.error(`Failed to read ${file.name}`);
              reader.readAsDataURL(file);
            } else if (isText || file.type === '' || file.type.startsWith('application/')) {
              const reader = new FileReader();
              reader.onload = () => {
                const text = reader.result as string;
                const nonPrintable = (text.match(/[\x00-\x08\x0e-\x1f\x7f-\x9f]/g) ?? []).length;
                if (text.length > 0 && nonPrintable / text.length > 0.1) {
                  toast.error(`${file.name} appears to be binary — use an image, video or PDF instead`);
                  return;
                }
                pendingAttachments.set([
                  ...pendingAttachments.get(),
                  { name: file.name, kind: 'text', content: text },
                ]);
                toast.success(`Attached ${file.name}`);
              };
              reader.onerror = () => toast.error(`Failed to read ${file.name}`);
              reader.readAsText(file);
            } else {
              toast.error(
                `${file.name} — unsupported format. Supported: text/code files (.txt, .md, .js, .ts, .py, .json, .css…), images (.png, .jpg, .gif, .webp), videos (.mp4, .mov, .webm) and PDFs. Word (.docx), Excel (.xlsx), PowerPoint (.pptx), ZIP and executables are not supported.`,
                { autoClose: 6000 },
              );
            }
          }
        });
        // Click FIRST (must be synchronous in user-gesture), then close menu
        input.click();
        setOpen(false);
      },
    },
    {
      icon: 'i-ph:figma-logo',
      label: 'Import from Figma',
      comingSoon: true,
    },
    {
      icon: 'i-ph:book-open-text',
      label: 'Open Prompt Library',
      onClick: () => {
        setOpen(false);
        onOpenPromptLibrary?.();
      },
    },
    {
      icon: 'i-ph:question',
      label: 'Search Help Center',
      comingSoon: true,
    },
    {
      icon: 'i-ph:plugs-connected',
      label: 'Connectors',
      comingSoon: true,
    },
  ];

  return (
    <div ref={menuRef} className="relative">
      <button
        ref={buttonRef}
        title="More options"
        onClick={openMenu}
        className={classNames(
          'flex items-center gap-1 px-2 py-1 rounded-md text-sm font-medium transition-colors',
          open
            ? 'bg-novaArc-elements-item-backgroundAccent text-novaArc-elements-item-contentAccent'
            : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive',
        )}
      >
        <div className="i-ph:plus-bold text-base" />
        <span className="text-xs">Add</span>
      </button>

      {open && menuPos && createPortal(
        <div
          ref={portalRef}
          style={{
            position: 'fixed',
            bottom: menuPos.bottom,
            left: menuPos.left,
            zIndex: 9999,
            minWidth: '228px',
            boxShadow: '0 8px 32px rgba(0,0,0,0.24)',
          }}
          className="bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor rounded-lg overflow-hidden py-1"
        >
          {menuItems.map((item) => (
            <button
              key={item.label}
              disabled={item.comingSoon}
              onClick={item.comingSoon ? undefined : item.onClick}
              className={classNames(
                'flex items-center gap-3 w-full px-3 py-2.5 text-sm text-left transition-colors',
                item.comingSoon
                  ? 'cursor-default text-novaArc-elements-textSecondary'
                  : 'text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive cursor-pointer',
              )}
            >
              <div className={classNames(item.icon, 'text-base flex-shrink-0 mt-0.5')} />
              <span className="flex-1 flex flex-col min-w-0">
                <span>{item.label}</span>
                {item.label === 'Attach file' && (
                  <span style={{ fontSize: '10px', color: 'rgba(140,140,160,0.85)', lineHeight: 1.3, marginTop: '1px' }}>
                    Text, code, images, videos &amp; PDFs · Max 20 MB (50 MB video)<br />
                    <span style={{ color: 'rgba(190,80,80,0.85)' }}>Not supported: .docx, .xlsx, .pptx, .zip, .exe</span>
                  </span>
                )}
              </span>
              {item.comingSoon && (
                <span style={{ fontSize: '9px', fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', background: 'rgba(120,120,140,0.2)', color: 'rgba(160,160,180,0.9)', padding: '2px 6px', borderRadius: '4px' }}>
                  Soon
                </span>
              )}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}

