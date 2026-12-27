export type VisualPlanTier = 'demo' | 'free' | 'pro' | 'teams' | 'enterprise';

export interface VisualPlanLimits {
  imagesPerMonth: number | null;
  videosPerMonth: number | null;
  uploadStorageBytes: number | null;
  imageQuality: 'basic' | 'standard' | 'premium' | 'maximum';
  videoQuality: 'none' | 'basic' | 'standard' | 'premium';
  maxImagesPerBuild: number;
  maxVideosPerBuild: number;
  // soft richness hint for planner prompt
  visualRichness: 'minimal' | 'moderate' | 'rich' | 'maximum';
}

const MB = 1024 * 1024;
const GB = 1024 * MB;

export const VISUAL_PLAN_LIMITS: Record<VisualPlanTier, VisualPlanLimits> = {
  demo: {
    imagesPerMonth: 3,
    videosPerMonth: 0,
    uploadStorageBytes: 100 * MB,
    imageQuality: 'basic',
    videoQuality: 'none',
    maxImagesPerBuild: 1,
    maxVideosPerBuild: 0,
    visualRichness: 'minimal',
  },
  free: {
    imagesPerMonth: 15,
    videosPerMonth: 1,
    uploadStorageBytes: 500 * MB,
    imageQuality: 'standard',
    videoQuality: 'basic',
    maxImagesPerBuild: 2,
    maxVideosPerBuild: 0,
    visualRichness: 'moderate',
  },
  pro: {
    imagesPerMonth: 100,
    videosPerMonth: 10,
    uploadStorageBytes: 10 * GB,
    imageQuality: 'premium',
    videoQuality: 'standard',
    maxImagesPerBuild: 3,
    maxVideosPerBuild: 1,
    visualRichness: 'rich',
  },
  teams: {
    imagesPerMonth: 500,
    videosPerMonth: 50,
    uploadStorageBytes: 100 * GB,
    imageQuality: 'premium',
    videoQuality: 'premium',
    maxImagesPerBuild: 4,
    maxVideosPerBuild: 1,
    visualRichness: 'rich',
  },
  enterprise: {
    imagesPerMonth: null,
    videosPerMonth: null,
    uploadStorageBytes: null,
    imageQuality: 'maximum',
    videoQuality: 'premium',
    maxImagesPerBuild: 6,
    maxVideosPerBuild: 2,
    visualRichness: 'maximum',
  },
};

function normalizePlanTier(tier: string): VisualPlanTier {
  if (tier === 'demo' || tier === 'free' || tier === 'pro' || tier === 'teams' || tier === 'enterprise') {
    return tier;
  }

  return 'free';
}

export function getVisualPlanLimits(planTier: string): VisualPlanLimits {
  return VISUAL_PLAN_LIMITS[normalizePlanTier(planTier)];
}

export function getPlannerRichnessInstruction(planTier: string): string {
  const limits = getVisualPlanLimits(planTier);

  switch (limits.visualRichness) {
    case 'minimal':
      return 'Prefer one essential hero visual only. Keep supporting sections gradient-first unless explicitly requested.';
    case 'moderate':
      return 'Provide a clear hero visual and at most one supporting section visual. Avoid overfilling with media.';
    case 'rich':
      return 'Build a visually rich layout with hero + supporting visual sections while preserving performance.';
    case 'maximum':
      return 'Build a premium, highly visual experience with cohesive visual storytelling across sections.';
    default:
      return 'Use balanced visual richness.';
  }
}
