import { matchTeamByName, sideIsNameOnly, sideLabel } from '@/lib/team-pick';

describe('matchTeamByName', () => {
  const teams = [
    { id: 't1', name: 'Tigers' },
    { id: 't2', name: 'Bears' },
  ];

  it('matches a typed name to an existing team, ignoring case and surrounding space', () => {
    expect(matchTeamByName(teams, 'tigers')?.id).toBe('t1');
    expect(matchTeamByName(teams, '  BEARS ')?.id).toBe('t2');
  });

  it('matches nothing for a new or empty name', () => {
    expect(matchTeamByName(teams, 'Hawks')).toBeNull();
    expect(matchTeamByName(teams, '   ')).toBeNull();
  });
});

describe('side helpers', () => {
  const teams = [
    { id: 'r', name: 'Rockets', kind: 'rostered' as const },
    { id: 'n', name: 'Tigers', kind: 'name_only' as const },
  ];

  it('treats a typed name and a name-only team as name-only', () => {
    expect(sideIsNameOnly({ teamId: null, name: 'Hawks' }, teams)).toBe(true);
    expect(sideIsNameOnly({ teamId: 'n', name: '' }, teams)).toBe(true);
    expect(sideIsNameOnly({ teamId: 'r', name: '' }, teams)).toBe(false);
  });

  it('labels a side with the team name or the trimmed typed name', () => {
    expect(sideLabel({ teamId: 'r', name: '' }, teams)).toBe('Rockets');
    expect(sideLabel({ teamId: null, name: ' Hawks ' }, teams)).toBe('Hawks');
    expect(sideLabel({ teamId: null, name: '' }, teams)).toBeNull();
  });
});
