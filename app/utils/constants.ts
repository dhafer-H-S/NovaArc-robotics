export const WORK_DIR_NAME = 'project';
export const WORK_DIR = `/workspace/${WORK_DIR_NAME}`;
export const MODIFICATIONS_TAG_NAME = 'nova_arc_file_modifications';

export const CONTINUE_PROMPT =
  'Continue your prior response EXACTLY where you left off.\n\n' +
  'CRITICAL RULES \u2014 follow ALL of these without exception:\n' +
  '1. Your continuation MUST begin with the SAME `<novaArcArtifact id="..." title="...">` opening tag as the previous message, using the IDENTICAL id and title. This is required because the system parser resets between messages and will not recognise action tags that appear outside an artifact wrapper.\n' +
  '2. After the artifact open tag, immediately re-open the `<novaArcAction type="file" filePath="...">` you were writing (using the EXACT same filePath) and continue the file content from exactly the next character \u2014 do NOT repeat any content already sent.\n' +
  '3. ALL file content MUST remain inside novaArcAction tags. NEVER output raw source code, JSX, CSS, or JSON as plain chat text or inside markdown code fences.\n' +
  '4. Do NOT add explanations, summaries, recaps, or commentary anywhere in your response.\n' +
  '5. When the current file is complete, close it with `</novaArcAction>`, then emit the remaining actions (files / shell commands) as you normally would, and finally close `</novaArcArtifact>`.\n' +
  '6. Do NOT start a new artifact with a different id \u2014 reuse the original artifact id and title.';
