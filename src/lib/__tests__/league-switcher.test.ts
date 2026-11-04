import { leagueRoleLabel } from '@/lib/league-switcher';

describe('leagueRoleLabel', () => {
  it('names the role, and the original owner first', () => {
    expect(leagueRoleLabel({ role: 'owner', isOriginalOwner: true })).toBe('Original owner');
    expect(leagueRoleLabel({ role: 'owner', isOriginalOwner: false })).toBe('Owner');
    expect(leagueRoleLabel({ role: 'scorer', isOriginalOwner: false })).toBe('Scorer');
    expect(leagueRoleLabel({ role: 'viewer', isOriginalOwner: false })).toBe('Viewer');
  });

  it('says Super admin for a league reached without a membership row', () => {
    expect(leagueRoleLabel({ role: null, isOriginalOwner: false })).toBe('Super admin');
  });
});
