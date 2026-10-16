import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';

import { emptyDraft, type DraftSlot } from '@/lib/lineup';

export type Side = 'home' | 'away';

type NewGameDraft = {
  homeTeamId: string | null;
  awayTeamId: string | null;
  homeLineup: DraftSlot[];
  awayLineup: DraftSlot[];
};

type NewGameStore = NewGameDraft & {
  setHomeTeamId: (id: string | null) => void;
  setAwayTeamId: (id: string | null) => void;
  setLineup: (side: Side, slots: DraftSlot[]) => void;
  reset: () => void;
};

function initialDraft(): NewGameDraft {
  return {
    homeTeamId: null,
    awayTeamId: null,
    homeLineup: emptyDraft(),
    awayLineup: emptyDraft(),
  };
}

const NewGameContext = createContext<NewGameStore | null>(null);

/**
 * In-memory draft for the new game flow. It lives in the modal's layout, so it
 * survives moving between the four steps and is discarded when the modal closes.
 */
export function NewGameProvider({ children }: PropsWithChildren) {
  const [draft, setDraft] = useState<NewGameDraft>(initialDraft);

  const setHomeTeamId = useCallback((id: string | null) => {
    // A lineup belongs to one roster, so changing the team clears it.
    setDraft((d) => (d.homeTeamId === id ? d : { ...d, homeTeamId: id, homeLineup: emptyDraft() }));
  }, []);
  const setAwayTeamId = useCallback((id: string | null) => {
    setDraft((d) => (d.awayTeamId === id ? d : { ...d, awayTeamId: id, awayLineup: emptyDraft() }));
  }, []);
  const setLineup = useCallback((side: Side, slots: DraftSlot[]) => {
    setDraft((d) => (side === 'home' ? { ...d, homeLineup: slots } : { ...d, awayLineup: slots }));
  }, []);
  const reset = useCallback(() => setDraft(initialDraft()), []);

  const value = useMemo(
    () => ({ ...draft, setHomeTeamId, setAwayTeamId, setLineup, reset }),
    [draft, setHomeTeamId, setAwayTeamId, setLineup, reset]
  );

  return <NewGameContext.Provider value={value}>{children}</NewGameContext.Provider>;
}

export function useNewGame(): NewGameStore {
  const store = useContext(NewGameContext);
  if (!store) throw new Error('useNewGame must be used inside the new game flow.');
  return store;
}
