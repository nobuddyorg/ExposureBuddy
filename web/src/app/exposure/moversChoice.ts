import type { DetectionDetail } from '../vision/effects/detectionDetail';

/** What happens to what moves between the shots: the classic ghosts, left out of the picture with its shadows, or its movement drawn as a blur along its path. */
export type MoversMode = 'classic' | 'remove' | 'blur';

export const MOVERS_MODES: readonly MoversMode[] = [
  'classic',
  'remove',
  'blur',
];

export const DETECTION_DETAILS_IN_ORDER: readonly DetectionDetail[] = [
  'fast',
  'thorough',
];

/** What happens to people who stand about while the others move: left as they are, or blurred a little or a lot. */
export type StandingPeople = 'keep' | 'soft' | 'strong';

export const STANDING_PEOPLE_IN_ORDER: readonly StandingPeople[] = [
  'keep',
  'soft',
  'strong',
];

/** How far each choice blurs them, as a share of the picture's long edge. */
export const STANDING_BLUR: Readonly<Record<StandingPeople, number>> = {
  keep: 0,
  soft: 0.015,
  strong: 0.04,
};

/** With Remove, what fills the ground no photo showed: its surroundings, or a learned model that invents it (the user's opt-in). */
export type UnseenFillChoice = 'surround' | 'learned';

/** The picker's choice: what to do, how hard the movers are searched for, what becomes of those who stand about, and what fills the unseen ground. */
export interface MoversChoice {
  readonly mode: MoversMode;
  readonly detail: DetectionDetail;
  readonly standing: StandingPeople;
  readonly fill: UnseenFillChoice;
}

/** What a burst is started with when it looks for movers: to remove them, or to blur them. */
export type BurstMovers =
  | {
      readonly look: 'remove';
      readonly detail: DetectionDetail;
      readonly fill: UnseenFillChoice;
    }
  | {
      readonly look: 'blur';
      readonly detail: DetectionDetail;
      /** How far people who stand about are blurred, as a share of the long edge; 0 leaves them. */
      readonly standingBlur: number;
    };

/** The movers a burst runs with, or nothing for the classic look. */
export function moversOf(choice: MoversChoice): BurstMovers | undefined {
  const { mode, detail } = choice;
  if (mode === 'classic') return undefined;
  if (mode === 'remove') return { look: mode, detail, fill: choice.fill };
  return { look: mode, detail, standingBlur: STANDING_BLUR[choice.standing] };
}

/** What the picker combines a burst with besides its size; the page keeps the last one used, so going back to change one setting keeps the others. */
export interface BurstSettings {
  readonly movers: MoversChoice;
}

export const DEFAULT_BURST_SETTINGS: BurstSettings = {
  movers: {
    mode: 'classic',
    detail: 'fast',
    standing: 'keep',
    fill: 'surround',
  },
};

/** How hard the single-photo mode looks for people until another detail is chosen. */
export const DEFAULT_SINGLE_DETAIL: DetectionDetail = 'thorough';
