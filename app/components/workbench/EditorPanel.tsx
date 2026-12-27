import { useStore } from '@nanostores/react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Extension } from '@codemirror/state';
import { yCollab } from 'y-codemirror.next';
import * as Y from 'yjs';
import { toast } from 'react-toastify';
import { Panel, PanelGroup, PanelResizeHandle, type ImperativePanelHandle } from 'react-resizable-panels';
import {
  CodeMirrorEditor,
  type EditorDocument,
  type EditorSettings,
  type OnChangeCallback as OnEditorChange,
  type OnSaveCallback as OnEditorSave,
  type OnScrollCallback as OnEditorScroll,
} from '~/components/editor/codemirror/CodeMirrorEditor';
import { IconButton } from '~/components/ui/IconButton';
import { PanelHeader } from '~/components/ui/PanelHeader';
import { PanelHeaderButton } from '~/components/ui/PanelHeaderButton';
import { CollabPresence } from '~/components/collab/CollabPresence';
import { createCollabProvider, collabConnectionStatus, type CollabProvider } from '~/lib/collab/collabProvider';
import { shortcutEventEmitter } from '~/lib/hooks';
import type { FileMap } from '~/lib/stores/files';
import { currentProjectId } from '~/lib/stores/project';
import { themeStore } from '~/lib/stores/theme';
import { workbenchStore } from '~/lib/stores/workbench';
import { classNames } from '~/utils/classNames';
import { WORK_DIR } from '~/utils/constants';
import { renderLogger } from '~/utils/logger';
import { isMobile } from '~/utils/mobile';
import { FileBreadcrumb } from './FileBreadcrumb';
import { FileTree } from './FileTree';
import { Terminal, type TerminalRef } from './terminal/Terminal';

interface EditorPanelProps {
  files?: FileMap;
  unsavedFiles?: Set<string>;
  editorDocument?: EditorDocument;
  selectedFile?: string | undefined;
  isStreaming?: boolean;
  onEditorChange?: OnEditorChange;
  onEditorScroll?: OnEditorScroll;
  onFileSelect?: (value?: string) => void;
  onFileSave?: OnEditorSave;
  onFileReset?: () => void;
}

const MAX_TERMINALS = 3;
const DEFAULT_TERMINAL_SIZE = 25;
const DEFAULT_EDITOR_SIZE = 100 - DEFAULT_TERMINAL_SIZE;

const editorSettings: EditorSettings = { tabSize: 2 };

export const EditorPanel = memo(
  ({
    files,
    unsavedFiles,
    editorDocument,
    selectedFile,
    isStreaming,
    onFileSelect,
    onEditorChange,
    onEditorScroll,
    onFileSave,
    onFileReset,
  }: EditorPanelProps) => {
    renderLogger.trace('EditorPanel');

    const theme = useStore(themeStore);
    const showTerminal = useStore(workbenchStore.showTerminal);
    const projectId = useStore(currentProjectId);
    const collabStatus = useStore(collabConnectionStatus);

    // ── Collaborative editing (Yjs) ────────────────────────────────────────
    const yjsDocRef = useRef<Y.Doc | null>(null);
    const collabProviderRef = useRef<CollabProvider | null>(null);
    const [collabExtension, setCollabExtension] = useState<Extension | null>(null);
    const [awareness, setAwareness] = useState<import('y-protocols/awareness').Awareness | null>(null);
    const [selfClientId, setSelfClientId] = useState(0);

    useEffect(() => {
      if (!projectId) return;

      // Fetch current user for presence name
      let destroyed = false;

      async function setup() {
        const meRes = await fetch('/api/auth/me').catch(() => null);
        if (destroyed || !meRes?.ok) return;
        const me = await meRes.json<{ id: number; displayName: string }>().catch(() => null);
        if (destroyed || !me) return;

        const ydoc = new Y.Doc();
        yjsDocRef.current = ydoc;

        const provider = createCollabProvider(ydoc, projectId!, {
          name: me.displayName ?? `User ${me.id}`,
          color: '#7c3aed',
          userId: me.id,
        });
        collabProviderRef.current = provider;

        setSelfClientId(ydoc.clientID);
        setAwareness(provider.awareness);

        // Create a per-file Y.Text and yCollab extension
        // The extension re-uses the Y.Text keyed by the currently open file path
        const buildExtension = (filePath: string): Extension => {
          const yText = ydoc.getText(filePath);
          return yCollab(yText, provider.awareness);
        };

        // Store builder on doc ref so we can call it when file changes
        (ydoc as Y.Doc & { buildExtension?: (p: string) => Extension }).buildExtension = buildExtension;

        setCollabExtension(null); // will be set when a file is opened
      }

      setup();

      return () => {
        destroyed = true;
        collabProviderRef.current?.destroy();
        collabProviderRef.current = null;
        yjsDocRef.current?.destroy();
        yjsDocRef.current = null;
        setCollabExtension(null);
        setAwareness(null);
      };
    }, [projectId]);

    // Rebuild the collab extension when the active file changes
    useEffect(() => {
      const ydoc = yjsDocRef.current as (Y.Doc & { buildExtension?: (p: string) => Extension }) | null;
      if (!ydoc?.buildExtension || !editorDocument?.filePath || editorDocument.isBinary) {
        setCollabExtension(null);
        return;
      }
      setCollabExtension(ydoc.buildExtension(editorDocument.filePath));
    }, [editorDocument?.filePath]);
    // ── End collaborative editing ──────────────────────────────────────────

    const terminalRefs = useRef<Array<TerminalRef | null>>([]);
    const terminalPanelRef = useRef<ImperativePanelHandle>(null);
    const terminalToggledByShortcut = useRef(false);

    const [activeTerminal, setActiveTerminal] = useState(0);
    const [terminalCount, setTerminalCount] = useState(1);

    // ── Drag-and-drop file upload ──────────────────────────────────────────
    const [isDragOver, setIsDragOver] = useState(false);
    const dragCounter = useRef(0);

    const handleDragEnter = useCallback((e: React.DragEvent) => {
      e.preventDefault();
      dragCounter.current += 1;
      if (e.dataTransfer.types.includes('Files')) setIsDragOver(true);
    }, []);

    const handleDragLeave = useCallback(() => {
      dragCounter.current -= 1;
      if (dragCounter.current === 0) setIsDragOver(false);
    }, []);

    const handleDragOver = useCallback((e: React.DragEvent) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }, []);

    const handleDrop = useCallback(async (e: React.DragEvent) => {
      e.preventDefault();
      dragCounter.current = 0;
      setIsDragOver(false);

      const projectId = currentProjectId.get();
      const droppedFiles = Array.from(e.dataTransfer.files);
      if (droppedFiles.length === 0) return;

      const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/svg+xml', 'image/webp', 'image/ico'];

      for (const file of droppedFiles) {
        const isImage = IMAGE_TYPES.includes(file.type);
        const destPath = isImage
          ? `${WORK_DIR}/public/${file.name}`
          : `${WORK_DIR}/${file.name}`;

        try {
          if (isImage) {
            // Store binary as base64 in the files map; write raw to container
            const buf = await file.arrayBuffer();
            const b64 = btoa(String.fromCharCode(...new Uint8Array(buf)));
            workbenchStore.files.setKey(destPath, { type: 'file', content: b64, isBinary: true });

            if (projectId) {
              await fetch(`/api/container/${projectId}/file?path=${encodeURIComponent(destPath)}`, {
                method: 'PUT',
                headers: { 'Content-Type': file.type },
                body: buf,
              });
            }
          } else {
            const content = await file.text();
            workbenchStore.files.setKey(destPath, { type: 'file', content, isBinary: false });

            if (projectId) {
              await fetch(`/api/container/${projectId}/file?path=${encodeURIComponent(destPath)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'text/plain; charset=utf-8' },
                body: content,
              });
            }
          }

          workbenchStore.setSelectedFile(destPath);
          toast.success(`Uploaded ${file.name}`);
        } catch {
          toast.error(`Failed to upload ${file.name}`);
        }
      }
    }, []);
    // ── End drag-and-drop ──────────────────────────────────────────────────

    const activeFileSegments = useMemo(() => {
      if (!editorDocument) {
        return undefined;
      }

      return editorDocument.filePath.split('/');
    }, [editorDocument]);

    const activeFileUnsaved = useMemo(() => {
      return editorDocument !== undefined && unsavedFiles?.has(editorDocument.filePath);
    }, [editorDocument, unsavedFiles]);

    useEffect(() => {
      const unsubscribeFromEventEmitter = shortcutEventEmitter.on('toggleTerminal', () => {
        terminalToggledByShortcut.current = true;
      });

      const unsubscribeFromThemeStore = themeStore.subscribe(() => {
        for (const ref of Object.values(terminalRefs.current)) {
          ref?.reloadStyles();
        }
      });

      return () => {
        unsubscribeFromEventEmitter();
        unsubscribeFromThemeStore();
      };
    }, []);

    useEffect(() => {
      const { current: terminal } = terminalPanelRef;

      if (!terminal) {
        return;
      }

      const isCollapsed = terminal.isCollapsed();

      if (!showTerminal && !isCollapsed) {
        terminal.collapse();
      } else if (showTerminal && isCollapsed) {
        terminal.resize(DEFAULT_TERMINAL_SIZE);
      }

      terminalToggledByShortcut.current = false;
    }, [showTerminal]);

    const addTerminal = () => {
      if (terminalCount < MAX_TERMINALS) {
        setTerminalCount(terminalCount + 1);
        setActiveTerminal(terminalCount);
      }
    };

    return (
      <div
        className="relative h-full"
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        {/* ── Drop overlay ── */}
        {isDragOver && (
          <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-novaArc-elements-background-depth-2/90 backdrop-blur-sm border-2 border-dashed border-novaArc-elements-item-contentAccent rounded-lg pointer-events-none">
            <div className="i-ph:upload-simple text-5xl text-novaArc-elements-item-contentAccent" />
            <p className="text-sm font-medium text-novaArc-elements-item-contentAccent">Drop files to upload</p>
            <p className="text-xs text-novaArc-elements-textSecondary">Images → public/, code files → project root</p>
          </div>
        )}
      <PanelGroup direction="vertical">
        <Panel defaultSize={showTerminal ? DEFAULT_EDITOR_SIZE : 100} minSize={20}>
          <PanelGroup direction="horizontal">
            <Panel defaultSize={20} minSize={10} collapsible>
              <div className="flex min-h-0 flex-col border-r border-novaArc-elements-borderColor h-full">
                <PanelHeader>
                  <div className="i-ph:tree-structure-duotone shrink-0" />
                  Files
                </PanelHeader>
                <FileTree
                  className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden"
                  files={files}
                  hideRoot
                  unsavedFiles={unsavedFiles}
                  rootFolder={WORK_DIR}
                  selectedFile={selectedFile}
                  onFileSelect={onFileSelect}
                />
              </div>
            </Panel>
            <PanelResizeHandle />
            <Panel className="flex flex-col" defaultSize={80} minSize={20}>
              <PanelHeader className="overflow-x-auto">
                {activeFileSegments?.length && (
                  <div className="flex items-center flex-1 text-sm">
                    <FileBreadcrumb pathSegments={activeFileSegments} files={files} onFileSelect={onFileSelect} />
                    {awareness && (
                      <CollabPresence awareness={awareness} selfClientId={selfClientId} />
                    )}
                    {/* Collab connection status pill */}
                    {projectId && (
                      <span
                        className={classNames(
                          'ml-2 shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium transition-colors',
                          collabStatus === 'connected'
                            ? 'bg-green-500/15 text-green-400'
                            : collabStatus === 'connecting'
                              ? 'bg-yellow-500/15 text-yellow-400'
                              : 'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary',
                        )}
                      >
                        <span
                          className={classNames(
                            'w-1.5 h-1.5 rounded-full',
                            collabStatus === 'connected'
                              ? 'bg-green-400'
                              : collabStatus === 'connecting'
                                ? 'bg-yellow-400 animate-pulse'
                                : 'bg-novaArc-elements-textSecondary',
                          )}
                        />
                        {collabStatus === 'connected' ? 'Live' : collabStatus === 'connecting' ? 'Connecting…' : 'Offline'}
                      </span>
                    )}
                    {activeFileUnsaved && (
                      <div className="flex gap-1 ml-auto -mr-1.5">
                        <PanelHeaderButton onClick={onFileSave}>
                          <div className="i-ph:floppy-disk-duotone" />
                          Save
                        </PanelHeaderButton>
                        <PanelHeaderButton onClick={onFileReset}>
                          <div className="i-ph:clock-counter-clockwise-duotone" />
                          Reset
                        </PanelHeaderButton>
                      </div>
                    )}
                  </div>
                )}
              </PanelHeader>
              <div className="h-full flex-1 overflow-hidden">
                <CodeMirrorEditor
                  theme={theme}
                  editable={!isStreaming && editorDocument !== undefined}
                  settings={editorSettings}
                  doc={editorDocument}
                  autoFocusOnDocumentChange={!isMobile()}
                  onScroll={onEditorScroll}
                  onChange={onEditorChange}
                  onSave={onFileSave}
                  collabExtension={collabExtension}
                />
              </div>
            </Panel>
          </PanelGroup>
        </Panel>
        <PanelResizeHandle />
        <Panel
          ref={terminalPanelRef}
          defaultSize={showTerminal ? DEFAULT_TERMINAL_SIZE : 0}
          minSize={10}
          collapsible
          onExpand={() => {
            if (!terminalToggledByShortcut.current) {
              workbenchStore.toggleTerminal(true);
            }
          }}
          onCollapse={() => {
            if (!terminalToggledByShortcut.current) {
              workbenchStore.toggleTerminal(false);
            }
          }}
        >
          <div className="h-full">
            <div className="bg-novaArc-elements-terminals-background h-full flex flex-col">
              <div className="flex items-center bg-novaArc-elements-background-depth-2 border-y border-novaArc-elements-borderColor gap-1.5 min-h-[34px] p-2">
                {Array.from({ length: terminalCount }, (_, index) => {
                  const isActive = activeTerminal === index;

                  return (
                    <button
                      key={index}
                      className={classNames(
                        'flex items-center text-sm cursor-pointer gap-1.5 px-3 py-2 h-full whitespace-nowrap rounded-full',
                        {
                          'bg-novaArc-elements-terminals-buttonBackground text-novaArc-elements-textPrimary': isActive,
                          'bg-novaArc-elements-background-depth-2 text-novaArc-elements-textSecondary hover:bg-novaArc-elements-terminals-buttonBackground':
                            !isActive,
                        },
                      )}
                      onClick={() => setActiveTerminal(index)}
                    >
                      <div className="i-ph:terminal-window-duotone text-lg" />
                      Terminal {terminalCount > 1 && index + 1}
                    </button>
                  );
                })}
                {terminalCount < MAX_TERMINALS && <IconButton icon="i-ph:plus" size="md" onClick={addTerminal} />}
                <IconButton
                  className="ml-auto"
                  icon="i-ph:caret-down"
                  title="Close"
                  size="md"
                  onClick={() => workbenchStore.toggleTerminal(false)}
                />
              </div>
              {Array.from({ length: terminalCount }, (_, index) => {
                const isActive = activeTerminal === index;

                return (
                  <Terminal
                    key={index}
                    className={classNames('h-full overflow-hidden', {
                      hidden: !isActive,
                    })}
                    ref={(ref) => {
                      terminalRefs.current.push(ref);
                    }}
                    onTerminalReady={(terminal) => workbenchStore.attachTerminal(terminal)}
                    onTerminalResize={(cols, rows) => workbenchStore.onTerminalResize(cols, rows)}
                    theme={theme}
                  />
                );
              })}
            </div>
          </div>
        </Panel>
      </PanelGroup>
      </div>
    );
  },
);
