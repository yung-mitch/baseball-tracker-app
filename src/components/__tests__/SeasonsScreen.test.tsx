import { fireEvent, render, waitFor } from '@testing-library/react-native';

import SeasonsScreen from '@/app/(tabs)/settings/seasons';
import { confirmAction } from '@/lib/confirm';
import { useLeague } from '@/lib/league-context';
import type { SeasonRow } from '@/lib/seasons';
import {
  useArchiveSeason,
  useCreateSeason,
  useSeasons,
  useSetCurrentSeason,
} from '@/lib/seasons-api';
import { pickCalendarDate } from '@/test/date-field';
import { leagueContext, type PersonaName } from '@/test/personas';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/confirm', () => ({ confirmAction: jest.fn() }));
jest.mock('@/lib/seasons-api', () => ({
  useSeasons: jest.fn(),
  useCreateSeason: jest.fn(),
  useSetCurrentSeason: jest.fn(),
  useArchiveSeason: jest.fn(),
}));

const SEASONS: SeasonRow[] = [
  { id: 'cur', name: '2026 Season', startsOn: '2026-04-01', endsOn: '2026-08-31', isCurrent: true, archivedAt: null },
  { id: 'next', name: '2027 Season', startsOn: null, endsOn: null, isCurrent: false, archivedAt: null },
  { id: 'old', name: '2025 Season', startsOn: '2025-04-01', endsOn: null, isCurrent: false, archivedAt: '2025-10-01T00:00:00Z' },
];

const createSeason = jest.fn();
const setCurrent = jest.fn();
const archive = jest.fn();
const refetch = jest.fn();

function as(persona: PersonaName) {
  (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
}

beforeEach(() => {
  jest.clearAllMocks();
  (useSeasons as jest.Mock).mockReturnValue({
    data: SEASONS,
    isPending: false,
    isError: false,
    error: null,
    refetch,
  });
  createSeason.mockResolvedValue(undefined);
  setCurrent.mockResolvedValue(undefined);
  archive.mockResolvedValue(undefined);
  (useCreateSeason as jest.Mock).mockReturnValue({ mutateAsync: createSeason, isPending: false });
  (useSetCurrentSeason as jest.Mock).mockReturnValue({ mutateAsync: setCurrent, isPending: false });
  (useArchiveSeason as jest.Mock).mockReturnValue({ mutateAsync: archive, isPending: false });
  // Confirm whatever is asked, unless a test says otherwise.
  (confirmAction as jest.Mock).mockImplementation((_options: unknown, onConfirm: () => void) => onConfirm());
  as('owner');
});

describe.each(['viewer', 'scorer'] as const)('as %s', (persona) => {
  it('shows the list with status chips and no actions', async () => {
    as(persona);
    const ui = await render(<SeasonsScreen />);

    expect(ui.getByText('2026 Season')).toBeTruthy();
    expect(ui.getByText('2027 Season')).toBeTruthy();
    expect(ui.getByText('2025 Season')).toBeTruthy();
    expect(ui.getByText('Current')).toBeTruthy();
    expect(ui.getByText('Archived')).toBeTruthy();
    expect(ui.getByText('2026-04-01 to 2026-08-31')).toBeTruthy();
    expect(ui.queryByText('New season')).toBeNull();
    expect(ui.queryByText('Make current')).toBeNull();
    expect(ui.queryByText('Archive')).toBeNull();
    expect(ui.queryByText('Unarchive')).toBeNull();
    expect(ui.getByText('Only owners can change seasons.')).toBeTruthy();
  });
});

describe.each(['owner', 'originalOwner'] as const)('as %s', (persona) => {
  it('offers New season, and Make current / Archive / Unarchive where they apply', async () => {
    as(persona);
    const ui = await render(<SeasonsScreen />);

    expect(ui.getByLabelText('New season')).toBeTruthy();
    // The current season can be neither made current nor archived.
    expect(ui.queryByLabelText('Make 2026 Season current')).toBeNull();
    expect(ui.queryByLabelText('Archive 2026 Season')).toBeNull();
    // A live season can be made current or archived.
    expect(ui.getByLabelText('Make 2027 Season current')).toBeTruthy();
    expect(ui.getByLabelText('Archive 2027 Season')).toBeTruthy();
    // An archived season can only be unarchived.
    expect(ui.queryByLabelText('Make 2025 Season current')).toBeNull();
    expect(ui.getByLabelText('Unarchive 2025 Season')).toBeTruthy();
    expect(ui.getAllByText('Make current')).toHaveLength(1);
    expect(ui.getAllByText('Archive')).toHaveLength(1);
  });
});

describe('Make current', () => {
  it('confirms, then calls the mutation', async () => {
    const ui = await render(<SeasonsScreen />);

    await fireEvent.press(ui.getByLabelText('Make 2027 Season current'));

    expect(confirmAction).toHaveBeenCalledWith(
      {
        title: 'Change the current season',
        message: 'Make 2027 Season the current season? Rosters and new games will use it.',
        confirmLabel: 'Make current',
      },
      expect.any(Function)
    );
    await waitFor(() => expect(setCurrent).toHaveBeenCalledWith('next'));
  });

  it('does nothing when the confirm is cancelled', async () => {
    (confirmAction as jest.Mock).mockImplementation(() => undefined);
    const ui = await render(<SeasonsScreen />);

    await fireEvent.press(ui.getByLabelText('Make 2027 Season current'));

    expect(confirmAction).toHaveBeenCalled();
    expect(setCurrent).not.toHaveBeenCalled();
  });

  it('explains a refusal for an archived season', async () => {
    setCurrent.mockRejectedValue({ code: '55000', message: 'raw' });
    const ui = await render(<SeasonsScreen />);

    await fireEvent.press(ui.getByLabelText('Make 2027 Season current'));

    expect(await ui.findByText("An archived season can't be made current. Unarchive it first.")).toBeTruthy();
  });
});

describe('Archive', () => {
  it('archives and unarchives without a confirm', async () => {
    const ui = await render(<SeasonsScreen />);

    await fireEvent.press(ui.getByLabelText('Archive 2027 Season'));
    await waitFor(() => expect(archive).toHaveBeenCalledWith({ seasonId: 'next', archived: true }));
    await fireEvent.press(ui.getByLabelText('Unarchive 2025 Season'));
    await waitFor(() => expect(archive).toHaveBeenCalledWith({ seasonId: 'old', archived: false }));
    expect(confirmAction).not.toHaveBeenCalled();
  });

  it('explains why the current season cannot be archived', async () => {
    archive.mockRejectedValue({ code: '55000', message: 'raw' });
    const ui = await render(<SeasonsScreen />);

    await fireEvent.press(ui.getByLabelText('Archive 2027 Season'));

    expect(
      await ui.findByText("The current season can't be archived. Make another season current first.")
    ).toBeTruthy();
  });
});

describe('New season', () => {
  it('validates, then creates the season and closes the form', async () => {
    const ui = await render(<SeasonsScreen />);

    await fireEvent.press(ui.getByLabelText('New season'));
    await fireEvent.changeText(ui.getByLabelText('Season name'), '2028 Season');
    await pickCalendarDate(ui, 'Starts on', '2028-08-01');
    expect(ui.getByLabelText('Starts on: Tue, Aug 1, 2028')).toBeTruthy();
    // The end date's calendar opens on the start date's month.
    await fireEvent.press(ui.getByLabelText('Ends on: none chosen'));
    expect(ui.getByRole('header', { name: 'August 2028' })).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Ends on: none chosen'));
    await pickCalendarDate(ui, 'Ends on', '2028-04-01');
    await fireEvent.press(ui.getByLabelText('Create season'));

    expect(ui.getByText("The end date can't be before the start date.")).toBeTruthy();
    expect(createSeason).not.toHaveBeenCalled();

    await pickCalendarDate(ui, 'Ends on', '2028-09-30');
    await fireEvent.press(ui.getByLabelText('Create season'));

    await waitFor(() =>
      expect(createSeason).toHaveBeenCalledWith({
        name: '2028 Season',
        startsOn: '2028-08-01',
        endsOn: '2028-09-30',
      })
    );
    await waitFor(() => expect(ui.queryByLabelText('Season name')).toBeNull());
  });

  it('cancels without creating', async () => {
    const ui = await render(<SeasonsScreen />);

    await fireEvent.press(ui.getByLabelText('New season'));
    await fireEvent.press(ui.getByLabelText('Cancel'));

    expect(ui.queryByLabelText('Season name')).toBeNull();
    expect(createSeason).not.toHaveBeenCalled();
  });
});

describe('loading and errors', () => {
  it('shows a loading state', async () => {
    (useSeasons as jest.Mock).mockReturnValue({ isPending: true, isError: false, refetch });
    const ui = await render(<SeasonsScreen />);
    expect(ui.getByLabelText('Loading')).toBeTruthy();
  });

  it('shows a load error with a retry', async () => {
    (useSeasons as jest.Mock).mockReturnValue({
      isPending: false,
      isError: true,
      error: { code: '', message: 'TypeError: Network request failed' },
      refetch,
    });
    const ui = await render(<SeasonsScreen />);

    expect(ui.getByText('Could not load the seasons.')).toBeTruthy();
    expect(ui.queryByText(/Network request failed/)).toBeNull();
    await fireEvent.press(ui.getByLabelText('Try again'));
    expect(refetch).toHaveBeenCalled();
  });
});
