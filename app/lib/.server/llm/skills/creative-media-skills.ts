/**
 * Creative Media Skills — professional image/video direction distilled from
 * best-in-class generative-media playbooks (Higgsfield-style product photoshoot
 * modes, Marketing Studio ad-video styles, and virality/retention thinking).
 *
 * IMPORTANT: This is pure KNOW-HOW, not an external API. It runs entirely on
 * NovaArc's own media providers (fal.ai / Cloudflare AI / OpenRouter). It turns
 * a plain asset description into an agency-grade generation prompt by adding the
 * right composition, lighting, lens, and styling cues for the asset's purpose —
 * the same craft a professional product/marketing shoot would apply.
 */

/**
 * The Marketing Studio / ad-video styles, exposed as SKILL TEXT the video build
 * mode can lean on. (Used by build-modes.ts video skill — not the image pipeline.)
 * These describe HOW to direct a branded ad/UGC promo so it converts.
 */
export const MARKETING_VIDEO_STYLES = `
AD / MARKETING VIDEO STYLES (pick the one that fits the brief — direct the scenes accordingly):
- ugc: casual authentic creator-to-camera feel, handheld energy, relatable, natural light.
- how_to / explainer: step-by-step demonstration, clear captions, calm pacing.
- unboxing: anticipation → reveal → reaction, tight product close-ups.
- product_showcase: polished beauty shots, slow push-ins, premium lighting, hero angles.
- product_review: presenter giving an honest opinion with on-screen highlights.
- tv_spot: broadcast-grade commercial, bold hero moments, punchy edit, strong CTA.
VIRALITY / RETENTION CRAFT (apply to every promo):
- Open with a 1–2s HOOK that creates curiosity or shows the payoff immediately.
- Keep cuts tight; never let a beat linger without motion or new information.
- Build a clear arc: hook → value/feature beats → emotional peak → CTA.
- End on a strong, single call-to-action.
`.trim();

/**
 * Consistent-identity (Soul-style) guidance: when the same subject/person/product
 * must appear across multiple shots, keep them visually consistent.
 */
export const CONSISTENT_IDENTITY_RULE = `
CONSISTENT SUBJECT IDENTITY: when the same person, character, mascot, or product appears in
multiple generated assets, describe their fixed identifying features (hair, build, outfit, colorway,
distinctive shapes) IDENTICALLY in every prompt so they stay recognizably the same across shots.
`.trim();
