import type {
  ActionType,
  NovaArcAction,
  NovaArcActionData,
  CheckAction,
  CheckName,
  FileAction,
  ShellAction,
} from '~/types/actions';
import type { NovaArcArtifactData } from '~/types/artifact';
import { createScopedLogger } from '~/utils/logger';
import { unreachable } from '~/utils/unreachable';

const ARTIFACT_TAG_OPENS = ['<novaArcArtifact'] as const;
const ARTIFACT_TAG_CLOSES = ['</novaArcArtifact>'] as const;
const ARTIFACT_ACTION_TAG_OPENS = ['<novaArcAction'] as const;
const ARTIFACT_ACTION_TAG_CLOSES = ['</novaArcAction>'] as const;

/** Max tag-open length — bounds the partial-match scan. */
const MAX_ARTIFACT_TAG_OPEN_LEN = Math.max(...ARTIFACT_TAG_OPENS.map((t) => t.length));
const MAX_ACTION_TAG_OPEN_LEN = Math.max(...ARTIFACT_ACTION_TAG_OPENS.map((t) => t.length));

/**
 * Finds the earliest occurrence of any tag in `tags` starting from `from`.
 * Returns [index, tagLength], or [-1, 0] when none are found.
 */
function findEarliestTag(input: string, tags: readonly string[], from: number): [number, number] {
  let bestIndex = -1;
  let bestLen = 0;

  for (const tag of tags) {
    const idx = input.indexOf(tag, from);

    if (idx !== -1 && (bestIndex === -1 || idx < bestIndex)) {
      bestIndex = idx;
      bestLen = tag.length;
    }
  }

  return [bestIndex, bestLen];
}

/**
 * Strip stray markdown code fences from a file body.
 *
 * Models sometimes wrap the contents of a generated file in a markdown code
 * fence (e.g. ```css … ``` or ```tsx … ```). When that leaks into the written
 * file it breaks the compiler/parser (a literal ```css line inside a .css file
 * is a syntax error → Vite never compiles → dev server never binds → 503).
 *
 * We defensively remove:
 *  - a leading fence line: optional whitespace, 3+ backticks/tildes, optional
 *    language tag, to end of line.
 *  - a matching trailing fence line.
 * Both leading AND trailing must be present (a balanced wrapper) before we strip,
 * so we never corrupt files that legitimately contain a single fence (e.g. a
 * markdown/README file or a template literal holding fenced text).
 */
function stripWrappingCodeFence(content: string): string {
  const leading = /^[ \t]*(`{3,}|~{3,})[^\n]*\n/;
  const trailing = /\n[ \t]*(`{3,}|~{3,})[ \t]*\n?$/;

  if (leading.test(content) && trailing.test(content)) {
    return content.replace(leading, '').replace(trailing, '');
  }

  return content;
}

/**
 * Strip leaked artifact/action TAGS from a file body.
 *
 * When the model emits a malformed stream — e.g. a nested or duplicate
 * `<novaArcAction type="file" …>` for the SAME file, or forgets a close tag —
 * the opening tag of the next action can get concatenated INTO the current
 * file's content. A literal `<novaArcAction …>` line inside a .jsx/.ts/.css
 * file is a fatal syntax error (esbuild: 'Expected identifier but found "<"')
 * → Vite never compiles → blank screen / 500.
 *
 * Defense: if a stray artifact/action tag appears in the body, cut the content
 * at the first such tag. Everything from that tag onward is stream framing, not
 * real file content. (The legitimate enclosing action tags are already stripped
 * by the parser before this runs — these are only ones that leaked into the body.)
 */
const LEAKED_TAG_RE =
  /<\/?(?:novaArcAction|novaArcArtifact)\b[^>]*>/i;

function stripLeakedArtifactTags(content: string): string {
  const match = LEAKED_TAG_RE.exec(content);
  if (!match) {
    return content;
  }
  // Cut at the leaked tag and trim trailing whitespace left behind.
  return content.slice(0, match.index).replace(/\s+$/, '');
}

const logger = createScopedLogger('MessageParser');

export interface ArtifactCallbackData extends NovaArcArtifactData {
  messageId: string;
}

export interface ActionCallbackData {
  artifactId: string;
  messageId: string;
  actionId: string;
  action: NovaArcAction;
}

export type ArtifactCallback = (data: ArtifactCallbackData) => void;
export type ActionCallback = (data: ActionCallbackData) => void;

export interface ParserCallbacks {
  onArtifactOpen?: ArtifactCallback;
  onArtifactClose?: ArtifactCallback;
  onActionOpen?: ActionCallback;
  onActionClose?: ActionCallback;
  /** Fired when the AI emits <detect_db_need/> — signals the project needs a database. */
  onDbNeedDetected?: () => void;
  /** Fired when the AI emits <nova_test_credentials ... /> after implementing auth. */
  onTestCredentials?: (data: { email: string; password: string; name?: string }) => void;
  /** Fired (plan mode) when the AI emits a <plan_questions>…</plan_questions> block. Raw inner JSON. */
  onPlanQuestions?: (rawJson: string) => void;
  /** Fired (plan mode) when the AI emits a <plan_summary>…</plan_summary> block. Raw inner markdown. */
  onPlanSummary?: (markdown: string) => void;
  /** Fired (robotics mode) when the AI emits <roboticsPhase name="..." status="..."></roboticsPhase>. */
  onRoboticsPhase?: (attrs: { name: string; status: string }) => void;
  /** Fired (robotics mode) on a <roboticsSpec>…</roboticsSpec> block. Raw inner JSON. */
  onRoboticsSpec?: (rawJson: string) => void;
  /** Fired (robotics mode) on a <roboticsComponents>…</roboticsComponents> block. Raw inner JSON. */
  onRoboticsComponents?: (rawJson: string) => void;
  /** Fired (robotics mode) on a <roboticsWiring>…</roboticsWiring> block. Raw inner JSON. */
  onRoboticsWiring?: (rawJson: string) => void;
}

interface ElementFactoryProps {
  messageId: string;
}

type ElementFactory = (props: ElementFactoryProps) => string;

export interface StreamingMessageParserOptions {
  callbacks?: ParserCallbacks;
  artifactElement?: ElementFactory;
}

interface MessageState {
  position: number;
  insideArtifact: boolean;
  insideAction: boolean;
  currentArtifact?: NovaArcArtifactData;
  currentAction: NovaArcActionData;
  actionId: number;
}

export class StreamingMessageParser {
  #messages = new Map<string, MessageState>();

  constructor(private _options: StreamingMessageParserOptions = {}) {}

  parse(messageId: string, input: string) {
    let state = this.#messages.get(messageId);

    if (!state) {
      state = {
        position: 0,
        insideAction: false,
        insideArtifact: false,
        currentAction: { content: '' },
        actionId: 0,
      };

      this.#messages.set(messageId, state);
    }

    let output = '';
    let i = state.position;
    let earlyBreak = false;

    while (i < input.length) {
      if (state.insideArtifact) {
        const currentArtifact = state.currentArtifact;

        if (currentArtifact === undefined) {
          unreachable('Artifact not initialized');
        }

        if (state.insideAction) {
          const [closeIndex, closeLen] = findEarliestTag(input, ARTIFACT_ACTION_TAG_CLOSES, i);

          const currentAction = state.currentAction;

          if (closeIndex !== -1) {
            currentAction.content += input.slice(i, closeIndex);

            let content = currentAction.content.trim();

            if ('type' in currentAction && currentAction.type === 'file') {
              // Defensively strip a markdown code fence that the model may have
              // wrapped the file body in (```css … ```). Left in place it breaks
              // the compiler and the dev server never starts.
              content = stripWrappingCodeFence(content);
              // Also cut any leaked artifact/action tag that bled into the body
              // from a malformed/duplicate action (e.g. a stray
              // <novaArcAction type="file" …> line) — a fatal syntax error.
              content = stripLeakedArtifactTags(content);
              content += '\n';
            }

            currentAction.content = content;

            this._options.callbacks?.onActionClose?.({
              artifactId: currentArtifact.id,
              messageId,

              /**
               * We decrement the id because it's been incremented already
               * when `onActionOpen` was emitted to make sure the ids are
               * the same.
               */
              actionId: String(state.actionId - 1),

              action: currentAction as NovaArcAction,
            });

            state.insideAction = false;
            state.currentAction = { content: '' };

            i = closeIndex + closeLen;
          } else {
            break;
          }
        } else {
          const [actionOpenIndex] = findEarliestTag(input, ARTIFACT_ACTION_TAG_OPENS, i);
          const [artifactCloseIndex, artifactCloseLen] = findEarliestTag(input, ARTIFACT_TAG_CLOSES, i);

          if (actionOpenIndex !== -1 && (artifactCloseIndex === -1 || actionOpenIndex < artifactCloseIndex)) {
            const actionEndIndex = input.indexOf('>', actionOpenIndex);

            if (actionEndIndex !== -1) {
              state.insideAction = true;

              state.currentAction = this.#parseActionTag(input, actionOpenIndex, actionEndIndex);

              this._options.callbacks?.onActionOpen?.({
                artifactId: currentArtifact.id,
                messageId,
                actionId: String(state.actionId++),
                action: state.currentAction as NovaArcAction,
              });

              i = actionEndIndex + 1;
            } else {
              break;
            }
          } else if (artifactCloseIndex !== -1) {
            this._options.callbacks?.onArtifactClose?.({ messageId, ...currentArtifact });

            state.insideArtifact = false;
            state.currentArtifact = undefined;

            i = artifactCloseIndex + artifactCloseLen;
          } else {
            break;
          }
        }
      } else if (input[i] === '<' && input[i + 1] !== '/') {
        // Plan-mode content blocks — consumed into clickable UI cards, never emitted
        // to the visible message. Both carry a closing tag, so we wait (earlyBreak)
        // until the full block has streamed in before firing the callback once.
        const PLAN_Q_OPEN = '<plan_questions>';
        const PLAN_Q_CLOSE = '</plan_questions>';
        const PLAN_S_OPEN = '<plan_summary>';
        const PLAN_S_CLOSE = '</plan_summary>';

        if (input.startsWith(PLAN_Q_OPEN, i) || input.startsWith(PLAN_S_OPEN, i)) {
          const isQ = input.startsWith(PLAN_Q_OPEN, i);
          const openTag = isQ ? PLAN_Q_OPEN : PLAN_S_OPEN;
          const closeTag = isQ ? PLAN_Q_CLOSE : PLAN_S_CLOSE;
          const closeIdx = input.indexOf(closeTag, i + openTag.length);

          if (closeIdx !== -1) {
            const inner = input.slice(i + openTag.length, closeIdx);

            if (isQ) {
              this._options.callbacks?.onPlanQuestions?.(inner);
            } else {
              this._options.callbacks?.onPlanSummary?.(inner);
            }

            i = closeIdx + closeTag.length;
          } else {
            // Block open but not yet closed — wait for more streaming data.
            earlyBreak = true;
          }
        } else if (
          PLAN_Q_OPEN.startsWith(input.slice(i, i + PLAN_Q_OPEN.length)) ||
          PLAN_S_OPEN.startsWith(input.slice(i, i + PLAN_S_OPEN.length))
        ) {
          // Partial plan-tag prefix received — pause until more data disambiguates.
          earlyBreak = true;
        } else if (input.startsWith('<robotics', i)) {
          // Robotics structured blocks — consumed by workspace panels, hidden from the
          // chat bubble. Each is a paired tag; wait until it fully streams in.
          const ROBO_TAGS = [
            { open: '<roboticsPhase', close: '</roboticsPhase>', kind: 'phase' },
            { open: '<roboticsSpec>', close: '</roboticsSpec>', kind: 'spec' },
            { open: '<roboticsComponents>', close: '</roboticsComponents>', kind: 'components' },
            { open: '<roboticsWiring>', close: '</roboticsWiring>', kind: 'wiring' },
          ] as const;
          const match = ROBO_TAGS.find((t) => input.startsWith(t.open, i));

          if (match) {
            const closeIdx = input.indexOf(match.close, i + match.open.length);

            if (closeIdx !== -1) {
              // The phase tag has attributes before its '>' ; others open immediately.
              const openEnd = input.indexOf('>', i) + 1;
              const inner = input.slice(openEnd, closeIdx);

              if (match.kind === 'phase') {
                const header = input.slice(i, openEnd);
                const name = /name="([^"]*)"/.exec(header)?.[1] ?? '';
                const status = /status="([^"]*)"/.exec(header)?.[1] ?? '';
                this._options.callbacks?.onRoboticsPhase?.({ name, status });
              } else if (match.kind === 'spec') {
                this._options.callbacks?.onRoboticsSpec?.(inner);
              } else if (match.kind === 'components') {
                this._options.callbacks?.onRoboticsComponents?.(inner);
              } else {
                this._options.callbacks?.onRoboticsWiring?.(inner);
              }

              i = closeIdx + match.close.length;
            } else {
              earlyBreak = true;
            }
          } else {
            // Ambiguous partial "<robotics…" prefix — pause for more data.
            earlyBreak = true;
          }
        } else {
        // Check for self-closing signal tags first
        const DB_TAG = '<detect_db_need';

        if (input.startsWith(DB_TAG, i)) {
          // Full tag present — find the closing >
          const closeIdx = input.indexOf('>', i);

          if (closeIdx !== -1) {
            this._options.callbacks?.onDbNeedDetected?.();
            i = closeIdx + 1;
          } else {
            // Tag open but no closing > yet — wait for more streaming data
            earlyBreak = true;
          }
        } else if (DB_TAG.startsWith(input.slice(i, i + DB_TAG.length))) {
          // Partial prefix received — pause until more data arrives
          earlyBreak = true;
        } else {
          // Check for <nova_test_credentials ... /> tag
          const CREDS_TAG = '<nova_test_credentials';

          if (input.startsWith(CREDS_TAG, i)) {
            const closeIdx = input.indexOf('>', i);

            if (closeIdx !== -1) {
              const tagStr = input.slice(i, closeIdx + 1);
              const email = this.#extractAttribute(tagStr, 'email') as string | undefined;
              const password = this.#extractAttribute(tagStr, 'password') as string | undefined;
              const name = this.#extractAttribute(tagStr, 'name') as string | undefined;

              if (email && password) {
                this._options.callbacks?.onTestCredentials?.({ email, password, name });
              }

              i = closeIdx + 1;
            } else {
              earlyBreak = true;
            }
          } else if (CREDS_TAG.startsWith(input.slice(i, i + CREDS_TAG.length))) {
            earlyBreak = true;
          } else {
        let j = i;
        let potentialTag = '';
        let matchedTagOpen: string | undefined;

        while (j < input.length && potentialTag.length < MAX_ARTIFACT_TAG_OPEN_LEN) {
          potentialTag += input[j];

          matchedTagOpen = ARTIFACT_TAG_OPENS.find((t) => t === potentialTag);

          if (matchedTagOpen) {
            const nextChar = input[j + 1];

            if (nextChar && nextChar !== '>' && nextChar !== ' ') {
              output += input.slice(i, j + 1);
              i = j + 1;
              matchedTagOpen = undefined;
              break;
            }

            const openTagEnd = input.indexOf('>', j);

            if (openTagEnd !== -1) {
              const artifactTag = input.slice(i, openTagEnd + 1);

              const artifactTitle = this.#extractAttribute(artifactTag, 'title') as string;
              const artifactId = this.#extractAttribute(artifactTag, 'id') as string;

              if (!artifactTitle) {
                logger.warn('Artifact title missing');
              }

              if (!artifactId) {
                logger.warn('Artifact id missing');
              }

              state.insideArtifact = true;

              const currentArtifact = {
                id: artifactId,
                title: artifactTitle,
              } satisfies NovaArcArtifactData;

              state.currentArtifact = currentArtifact;

              this._options.callbacks?.onArtifactOpen?.({ messageId, ...currentArtifact });

              const artifactFactory = this._options.artifactElement ?? createArtifactElement;

              output += artifactFactory({ messageId });

              i = openTagEnd + 1;
            } else {
              earlyBreak = true;
            }

            break;
          } else if (!ARTIFACT_TAG_OPENS.some((t) => t.startsWith(potentialTag))) {
            output += input.slice(i, j + 1);
            i = j + 1;
            break;
          }

          j++;
        }

        if (j === input.length && ARTIFACT_TAG_OPENS.some((t) => t.startsWith(potentialTag))) {
          break;
        }
        } // end else (non-detect_db_need)
        } // end else (non-nova_test_credentials)
        } // end else (non-plan-block)
      } else {
        output += input[i];
        i++;
      }

      if (earlyBreak) {
        break;
      }
    }

    state.position = i;

    return output;
  }

  reset() {
    this.#messages.clear();
  }

  #parseActionTag(input: string, actionOpenIndex: number, actionEndIndex: number) {
    const actionTag = input.slice(actionOpenIndex, actionEndIndex + 1);

    const actionType = this.#extractAttribute(actionTag, 'type') as ActionType;

    const actionAttributes = {
      type: actionType,
      content: '',
    };

    if (actionType === 'file') {
      const filePath = this.#extractAttribute(actionTag, 'filePath') as string;

      if (!filePath) {
        logger.debug('File path not specified');
      }

      (actionAttributes as FileAction).filePath = filePath;
    } else if (actionType === 'check') {
      const command = this.#extractAttribute(actionTag, 'command') as string | undefined;
      const checkName = (this.#extractAttribute(actionTag, 'checkName') as CheckName | undefined) ?? 'build';

      (actionAttributes as CheckAction).checkName = checkName;
      (actionAttributes as CheckAction).command = command ?? '';

      if (command) {
        actionAttributes.content = command;
      }
    } else if (actionType !== 'shell') {
      logger.warn(`Unknown action type '${actionType}'`);
    }

    return actionAttributes as FileAction | ShellAction | CheckAction;
  }

  #extractAttribute(tag: string, attributeName: string): string | undefined {
    const match = tag.match(new RegExp(`${attributeName}="([^"]*)"`, 'i'));
    return match ? match[1] : undefined;
  }
}

const createArtifactElement: ElementFactory = (props) => {
  const elementProps = [
    'class="__novaArcArtifact__"',
    ...Object.entries(props).map(([key, value]) => {
      return `data-${camelToDashCase(key)}=${JSON.stringify(value)}`;
    }),
  ];

  return `<div ${elementProps.join(' ')}></div>`;
};

function camelToDashCase(input: string) {
  return input.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
}
