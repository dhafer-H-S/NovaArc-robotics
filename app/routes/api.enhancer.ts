import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import { streamText } from '~/lib/.server/llm/stream-text';
import { stripIndents } from '~/utils/stripIndent';
import { normalizeBuildMode, getBuildModeMeta, type BuildMode } from '~/lib/build-modes';

export async function action(args: ActionFunctionArgs) {
  return enhancerAction(args);
}

/**
 * Per-build-mode guidance so the enhanced brief is shaped for the right output
 * type. Mobile is WEB-in-a-phone-frame (no Expo/React Native).
 */
const MODE_GUIDANCE: Record<BuildMode, string> = {
  auto: 'Infer the most fitting output type (website, mobile web app, dashboard, etc.) from the idea.',
  website:
    'Output is a multi-section responsive WEBSITE. Specify the sections in order (hero, features, social proof, pricing/FAQ, CTA, footer as relevant), the nav, and the key copy/headlines.',
  mobile:
    'Output is a MOBILE-FIRST web app shown in a phone frame (NOT Expo/React Native). Specify the screens (3-5), the bottom tab bar / nav, per-screen content, and touch interactions. Navigation is state-based, not URL routing.',
  design:
    'Output is a DESIGN SYSTEM / style guide. Specify the aesthetic direction, color roles, type scale, and the components to showcase.',
  slides: 'Output is a PRESENTATION DECK. Specify the slide list (6-12) with each slide’s purpose and key points.',
  dataviz: 'Output is a DATA DASHBOARD. Specify the KPIs, the chart types, the dataset shape, and the filters/table.',
  spreadsheet:
    'Output is a SPREADSHEET-style app. Specify the columns, sample rows, formulas/aggregations, and interactions.',
  animation:
    'Output is an ANIMATION-heavy experience. Specify the scenes/sequence, motion style, timing, and triggers.',
  video:
    'Output is a VIDEO (Remotion) composition. Specify the scenes, duration, narration/captions, and visual style.',
  game3d: 'Output is a 3D GAME/experience. Specify the objective, controls, scene, mechanics, and win/lose conditions.',
  document: 'Output is a long-form DOCUMENT. Specify the sections/outline, tone, and any tables/figures.',
};

async function enhancerAction({ context, request }: ActionFunctionArgs) {
  const { message, buildMode: rawBuildMode } = await request.json<{
    message: string;
    buildMode?: string | null;
  }>();

  const buildMode = normalizeBuildMode(rawBuildMode ?? null);
  const modeMeta = getBuildModeMeta(buildMode);
  const modeLine =
    buildMode !== 'auto' && modeMeta
      ? `The user selected the "${modeMeta.label}" build mode. ${MODE_GUIDANCE[buildMode]}`
      : MODE_GUIDANCE.auto;

  // respect the user's UI language so the enhanced brief comes back in the same language
  const cookies = request.headers.get('cookie') ?? '';
  const isArabic = /(?:^|;\s*)na_lang=ar/.test(cookies);
  const languageLine = isArabic
    ? 'LANGUAGE: The user interface is set to Arabic. You MUST write the ENTIRE enhanced brief in Arabic (Modern Standard Arabic). Every sentence, heading, label, and example must be in Arabic. Do not use English at all — not even partially.'
    : '';

  try {
    const result = await streamText(
      [
        {
          role: 'user',
          content: stripIndents`
          You are an expert product brief writer for an AI app/website builder. A user typed a short or vague idea. Your job is to rewrite it into a COMPLETE, specific, build-ready prompt so that when the builder reads it, it produces exactly what the user pictured — with nothing important left unsaid.

          ${modeLine}

          ${languageLine ? languageLine + '\n\n          ' : ''}Take the user's idea in <original_prompt> and expand it into a detailed brief. Infer sensible specifics the user clearly implied but didn't spell out. Cover, in natural prose (not a rigid form), whatever is relevant:
          - PURPOSE & AUDIENCE: what it's for and who uses it.
          - STRUCTURE: the exact pages/sections/screens in order, and the navigation between them.
          - CONTENT: concrete, realistic content for each part — real headlines, labels, example data, copy — never "lorem ipsum" or "[placeholder]".
          - CORE FEATURES & INTERACTIONS: every behavior the user wants (buttons, forms, toggles, filters, state changes) described precisely, including any special interaction they mentioned.
          - VISUAL DESIGN: a clear aesthetic direction (style, mood, color feel, typography vibe, spacing) and that it must be responsive and polished.
          - ANIMATION/MOTION: if the idea benefits from it (or the user asked), specify tasteful animations and transitions.
          - EDGE CASES & QUALITY BAR: empty states, success/error states, and that it must run and render fully with no errors.

          RULES:
          - PRESERVE the user's original intent, named entities (product/brand names), tone, and any explicit feature/content details — never contradict or drop them. If they named a product/brand/feature, keep it.
          - Be specific and decisive: make reasonable choices instead of asking questions or offering options.
          - Keep it focused and buildable in one pass — rich but not bloated (aim for a few tight paragraphs or a short structured brief). Do not over-engineer beyond the idea.
          - Do NOT include code, file names, or technical implementation details. Describe WHAT to build and HOW it should look/behave, not how it is implemented.
          - STRIP any specific technology, framework, library, SDK, database, API, or service names — EVEN IF the user mentioned them (e.g. React Native, Expo, MediaPipe, TensorFlow, Supabase, Firebase, PostgreSQL, RevenueCat, Stripe). Translate them into the capability they provide instead: e.g. "MediaPipe pose estimation" → "real-time on-device body/pose tracking via the camera"; "Supabase/PostgreSQL" → "user accounts and saved data"; "RevenueCat/Stripe" → "a premium subscription with a paywall". The builder chooses the implementation — your brief must stay implementation-agnostic.
          - Write in second person as an instruction to the builder ("Build a …").

          IMPORTANT: Respond with ONLY the rewritten prompt text — no preamble, no explanation, no markdown headers, no quotes around it.

          <original_prompt>
            ${message}
          </original_prompt>
        `,
        },
      ],
      context.cloudflare.env,
    );

    // v5 text stream carries only assistant text deltas — return it as text/plain
    return result.toTextStreamResponse();
  } catch (error) {
    console.log(error);

    throw new Response(null, {
      status: 500,
      statusText: 'Internal Server Error',
    });
  }
}
