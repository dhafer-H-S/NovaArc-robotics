import { modificationsRegex } from '~/utils/diff';
import { Markdown } from './Markdown';
import { PlanAnswersRecap, parsePlanAnswers } from './PlanAnswersRecap';

interface UserMessageProps {
  content: string;
}

export function UserMessage({ content }: UserMessageProps) {
  const answers = parsePlanAnswers(content);
  if (answers) {
    return (
      <div className="overflow-hidden pt-[4px]">
        <PlanAnswersRecap pairs={answers} />
      </div>
    );
  }

  return (
    <div className="overflow-hidden pt-[4px]">
      <Markdown limitedMarkdown>{sanitizeUserMessage(content)}</Markdown>
    </div>
  );
}

function sanitizeUserMessage(content: string) {
  return content.replace(modificationsRegex, '').trim();
}
