export type ActionType = 'file' | 'shell' | 'check';

export type CheckName = 'typecheck' | 'lint' | 'build';

export interface BaseAction {
  content: string;
}

export interface FileAction extends BaseAction {
  type: 'file';
  filePath: string;
}

export interface ShellAction extends BaseAction {
  type: 'shell';
}

export interface CheckAction extends BaseAction {
  type: 'check';
  checkName: CheckName;
  command: string;
}

export type NovaArcAction = FileAction | ShellAction | CheckAction;

export type NovaArcActionData = NovaArcAction | BaseAction;
