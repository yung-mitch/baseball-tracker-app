import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';

import { emptyDraft, type DraftSlot } from '@/lib/lineup';
import type { SideChoice } from '@/lib/team-pick';

export type Side = 'home' | 'away';

/** The default and the bounds of the "Batters" stepper for a name-only side (`prepare_name_only_lineup`). */
export const DEFAULT_BATTERS = 9;
export const MIN_BATTERS = 1;
export const MAX_BATTERS = 30;

type NewGameDraft = {
  /** An existing team; null when the side is a typed name (or not chosen yet). */
  homeTeamId: string | null;
  awayTeamId: string | null;
  /** A typed name for a side with no existing team, as typed. Empty when a team is chosen. */
  homeName: string;
  awayName: string;
  /** Batters for a name-only side. */
  homeSlots: number;
  awaySlots: number;
  /** The batting order of a rostered side. */
  homeLineup: DraftSlot[];
  awayLineup: DraftSlot[];
  /** The game an attempt already created and could not finish; a retry resumes it. */
  gameId: string | null;
};

type NewGameStore = NewGameDraft & {
  /** Choose an existing team for a side (clears its typed name); null clears the team. */
  setTeamId: (side: Side, id: string | null) => void;
  /** Type a name for a side (clears its team). */
  setName: (side: Side, name: string) => void;
  setSlots: (side: Side, slots: number) => void;
  setLineup: (side: Side, slots: DraftSlot[]) => void;
  setGameId: (id: string | null) => void;
  reset: () => void;
};

function initialDraft(): NewGameDraft {
  return {
    homeTeamId: null,
    awayTeamId: null,
    homeName: '',
    awayName: '',
    homeSlots: DEFAULT_BATTERS,
    awaySlots: DEFAULT_BATTERS,
    homeLineup: emptyDraft(),
    awayLineup: emptyDraft(),
    gameId: null,
  };
}

/** One side of the draft, as the picker's `SideChoice`. */
export function choiceOf(draft: NewGameDraft, side: Side): SideChoice {
  return side === 'home'
    ? { teamId: draft.homeTeamId, name: draft.homeName }
    : { teamId: draft.awayTeamId, name: draft.awayName };
}

const NewGameContext = createContext<NewGameStore | null>(null);

/**
 * In-memory draft for the new game flow. It lives in the modal's layout, so it
 * survives moving between the four steps and is discarded when the modal closes.
 * `initial` seeds the draft (tests).
 */
export function NewGameProvider({ children, initial }: PropsWithChildren<{ initial?: Partial<NewGameDraft> }>) {
  const [draft, setDraft] = useState<NewGameDraft>(() => ({ ...initialDraft(), ...initial }));

  const setTeamId = useCallback((side: Side, id: string | null) => {
    // A lineup belongs to one roster, so changing the team clears it (and the batters go back to the default).
    setDraft((d) => {
      const same = (side === 'home' ? d.homeTeamId : d.awayTeamId) === id;
      const named = (side === 'home' ? d.homeName : d.awayName) !== '';
      if (same && !named) return d;
      return side === 'home'
        ? { ...d, gameId: null, homeTeamId: id, homeName: '', homeLineup: emptyDraft(), homeSlots: DEFAULT_BATTERS }
        : { ...d, gameId: null, awayTeamId: id, awayName: '', awayLineup: emptyDraft(), awaySlots: DEFAULT_BATTERS };
    });
  }, []);
  const setName = useCallback((side: Side, name: string) => {
    setDraft((d) =>
      side === 'home'
        ? { ...d, gameId: null, homeTeamId: null, homeName: name, homeLineup: emptyDraft() }
        : { ...d, gameId: null, awayTeamId: null, awayName: name, awayLineup: emptyDraft() }
    );
  }, []);
  const setSlots = useCallback((side: Side, slots: number) => {
    const n = Math.min(MAX_BATTERS, Math.max(MIN_BATTERS, Math.round(slots)));
    setDraft((d) => (side === 'home' ? { ...d, homeSlots: n } : { ...d, awaySlots: n }));
  }, []);
  const setLineup = useCallback((side: Side, slots: DraftSlot[]) => {
    setDraft((d) => (side === 'home' ? { ...d, homeLineup: slots } : { ...d, awayLineup: slots }));
  }, []);
  const setGameId = useCallback((gameId: string | null) => setDraft((d) => ({ ...d, gameId })), []);
  const reset = useCallback(() => setDraft(initialDraft()), []);

  const value = useMemo(
    () => ({ ...draft, setTeamId, setName, setSlots, setLineup, setGameId, reset }),
    [draft, setTeamId, setName, setSlots, setLineup, setGameId, reset]
  );

  return <NewGameContext.Provider value={value}>{children}</NewGameContext.Provider>;
}

export function useNewGame(): NewGameStore {
  const store = useContext(NewGameContext);
  if (!store) throw new Error('useNewGame must be used inside the new game flow.');
  return store;
}
