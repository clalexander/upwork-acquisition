import type { PauseLevel } from '../workflows/runner.ts';
import { button, type Block } from './kit.ts';

/** Pause and resume, for what is paused now (FR-050). Home and the message about the stack of suggested jobs both have them. */
export const PAUSE_BUTTONS: Record<PauseLevel, Block[]> = {
  none: [button('pause_suggestions', 'Pause suggestions', 'suggestions'), button('pause_everything', 'Pause everything', 'all')],
  suggestions: [button('resume_suggestions', 'Resume suggestions', 'suggestions', 'primary'), button('pause_everything', 'Pause everything', 'all')],
  everything: [button('resume_everything', 'Resume everything', 'all', 'primary'), button('resume_all_but_suggestions', 'Resume all but suggestions', 'monitor')],
  partly: [button('resume_everything', 'Resume everything', 'all', 'primary'), button('resume_all_but_suggestions', 'Resume all but suggestions', 'monitor')],
};
