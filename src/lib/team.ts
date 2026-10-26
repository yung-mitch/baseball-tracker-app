/**
 * Pure helpers for team details and coaching staff: the colour palette, form checks (the same
 * rules the database enforces in 20261025000500_team_details_checks.sql), badge text colour,
 * default abbreviations, and friendly error text.
 */
import { adminErrorMessage, NOT_ALLOWED_MESSAGE, NOT_FOUND_MESSAGE } from '@/lib/league-settings';

export const MAX_TEAM_NAME_LENGTH = 60;
export const MAX_SHORT_NAME_LENGTH = 8;
export const MAX_ABBREVIATION_LENGTH = 4;
export const MAX_STAFF_NAME_LENGTH = 80;
export const MAX_STAFF_TITLE_LENGTH = 60;
export const MAX_STAFF_EMAIL_LENGTH = 254;
export const MAX_STAFF_PHONE_LENGTH = 30;

/**
 * Twelve team colours. Each has at least 3:1 contrast against both the light (#FFFFFF) and the
 * dark (#000000) background, so a badge stands out in either theme.
 */
export const TEAM_PALETTE = [
  { name: 'Red', hex: '#D32F2F' },
  { name: 'Crimson', hex: '#C2185B' },
  { name: 'Orange', hex: '#E8590C' },
  { name: 'Gold', hex: '#B8860B' },
  { name: 'Green', hex: '#2E7D32' },
  { name: 'Teal', hex: '#00897B' },
  { name: 'Sky', hex: '#0288D1' },
  { name: 'Blue', hex: '#1F6FEB' },
  { name: 'Royal', hex: '#3F51B5' },
  { name: 'Purple', hex: '#8E44AD' },
  { name: 'Brown', hex: '#8D6E63' },
  { name: 'Slate', hex: '#607D8B' },
] as const;

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;
const ABBREVIATION = /^[A-Z0-9]{1,4}$/;
// The same shapes as the team_staff CHECKs.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^[0-9+(). -]{1,30}$/;

/** True for a `#RRGGBB` colour (either case). */
export function isHexColor(value: string): boolean {
  return HEX_COLOR.test(value);
}

/** WCAG 2.x relative luminance of a `#RRGGBB` colour, 0 (black) to 1 (white). */
export function relativeLuminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** WCAG 2.x contrast ratio between two `#RRGGBB` colours, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Black or white text for a badge of this colour: whichever has the higher WCAG contrast ratio.
 * The better of the two is always at least 4.58:1, so the text meets 4.5:1 on any colour.
 * Anything that is not `#RRGGBB` counts as white (black text).
 */
export function badgeTextColor(hex: string): '#000000' | '#FFFFFF' {
  if (!isHexColor(hex)) return '#000000';
  return contrastRatio(hex, '#000000') >= contrastRatio(hex, '#FFFFFF') ? '#000000' : '#FFFFFF';
}

/**
 * The abbreviation a team shows when it has none: the first letters, up to 3, uppercased. One
 * word gives its first three letters ("Hawks" → "HAW"); several give their initials ("Blue
 * Jays" → "BJ"). Only letters and digits count.
 */
export function defaultAbbreviation(name: string): string {
  const words = name
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((w) => w.length > 0);
  if (words.length === 0) return '';
  const letters = words.length === 1 ? words[0].slice(0, 3) : words.map((w) => w[0]).join('').slice(0, 3);
  return letters.toUpperCase();
}

/** How a team looks: its name, abbreviation and colours (what a badge and a scoreboard show). */
export type TeamLook = {
  name: string;
  abbreviation: string | null;
  primaryColor: string | null;
  secondaryColor: string | null;
};

/** A `TeamLook` from an embedded `teams` row. */
export function teamLook(row: {
  name: string;
  abbreviation: string | null;
  primary_color: string | null;
  secondary_color: string | null;
}): TeamLook {
  return {
    name: row.name,
    abbreviation: row.abbreviation,
    primaryColor: row.primary_color,
    secondaryColor: row.secondary_color,
  };
}

export type TeamInput = {
  name: string;
  shortName: string;
  abbreviation: string;
  primaryColor: string;
  secondaryColor: string;
};

/** The `teams` columns a valid form saves: trimmed, blanks as null, abbreviation and colours uppercased. */
export type TeamValues = {
  name: string;
  short_name: string | null;
  abbreviation: string | null;
  primary_color: string | null;
  secondary_color: string | null;
};

export type TeamInputErrors = Partial<Record<keyof TeamInput, string>>;

export const TEAM_NAME_MESSAGE = `Enter a team name of 1 to ${MAX_TEAM_NAME_LENGTH} characters.`;
export const SHORT_NAME_MESSAGE = `Use ${MAX_SHORT_NAME_LENGTH} characters or fewer.`;
export const ABBREVIATION_MESSAGE = `Use 1 to ${MAX_ABBREVIATION_LENGTH} letters or digits, or leave it blank.`;
export const COLOR_MESSAGE = 'Use a colour like #1F6FEB, or leave it blank.';

/** Checks the team form. Name 1–60, short name up to 8, abbreviation 1–4 of A–Z/0–9, colours `#RRGGBB`; blanks are null. */
export function validateTeamInput(
  input: TeamInput
): { values: TeamValues; errors?: undefined } | { errors: TeamInputErrors; values?: undefined } {
  const errors: TeamInputErrors = {};
  const name = input.name.trim();
  if (name.length < 1 || name.length > MAX_TEAM_NAME_LENGTH) errors.name = TEAM_NAME_MESSAGE;

  const shortName = input.shortName.trim();
  if (shortName.length > MAX_SHORT_NAME_LENGTH) errors.shortName = SHORT_NAME_MESSAGE;

  const abbreviation = input.abbreviation.trim().toUpperCase();
  if (abbreviation && !ABBREVIATION.test(abbreviation)) errors.abbreviation = ABBREVIATION_MESSAGE;

  const color = (value: string, field: 'primaryColor' | 'secondaryColor') => {
    const v = value.trim();
    if (v && !isHexColor(v)) errors[field] = COLOR_MESSAGE;
    return v ? v.toUpperCase() : null;
  };
  const primary = color(input.primaryColor, 'primaryColor');
  const secondary = color(input.secondaryColor, 'secondaryColor');

  if (Object.keys(errors).length > 0) return { errors };
  return {
    values: {
      name,
      short_name: shortName || null,
      abbreviation: abbreviation || null,
      primary_color: primary,
      secondary_color: secondary,
    },
  };
}

export type StaffInput = { name: string; title: string; email?: string; phone?: string };
export type StaffValues = {
  name: string;
  title: string | null;
  email: string | null;
  phone: string | null;
};
export type StaffInputErrors = Partial<Record<keyof StaffInput, string>>;

export const STAFF_NAME_MESSAGE = `Enter a name of 1 to ${MAX_STAFF_NAME_LENGTH} characters.`;
export const STAFF_TITLE_MESSAGE = `Use ${MAX_STAFF_TITLE_LENGTH} characters or fewer.`;
export const STAFF_EMAIL_MESSAGE = 'Enter a valid email, or leave it blank.';
export const STAFF_PHONE_MESSAGE = `Use digits, spaces and + ( ) . - only, up to ${MAX_STAFF_PHONE_LENGTH} characters, or leave it blank.`;

/** Checks a coaching staff member: name 1–80; title up to 60, email and phone optional. Blanks are null. */
export function validateStaffInput(
  input: StaffInput
): { values: StaffValues; errors?: undefined } | { errors: StaffInputErrors; values?: undefined } {
  const errors: StaffInputErrors = {};
  const name = input.name.trim();
  if (name.length < 1 || name.length > MAX_STAFF_NAME_LENGTH) errors.name = STAFF_NAME_MESSAGE;

  const title = input.title.trim();
  if (title.length > MAX_STAFF_TITLE_LENGTH) errors.title = STAFF_TITLE_MESSAGE;

  const email = (input.email ?? '').trim();
  if (email && (email.length > MAX_STAFF_EMAIL_LENGTH || !EMAIL.test(email))) {
    errors.email = STAFF_EMAIL_MESSAGE;
  }

  const phone = (input.phone ?? '').trim();
  if (phone && (!PHONE.test(phone) || !/[0-9]/.test(phone))) errors.phone = STAFF_PHONE_MESSAGE;

  if (Object.keys(errors).length > 0) return { errors };
  return { values: { name, title: title || null, email: email || null, phone: phone || null } };
}

export const INVALID_DETAILS_MESSAGE = "Those details aren't valid.";

type ErrorLike = { code?: unknown; message?: unknown } | null | undefined;

const CHECK_MESSAGES: [constraint: string, message: string][] = [
  ['teams_name_length', TEAM_NAME_MESSAGE],
  ['teams_short_name_length', `Short names can be at most ${MAX_SHORT_NAME_LENGTH} characters.`],
  ['teams_abbreviation', `Abbreviations are 1 to ${MAX_ABBREVIATION_LENGTH} letters or digits.`],
  ['teams_primary_color', 'Team colours must look like #1F6FEB.'],
  ['teams_secondary_color', 'Team colours must look like #1F6FEB.'],
  ['team_staff_name_length', STAFF_NAME_MESSAGE],
  ['team_staff_title_length', `Titles can be at most ${MAX_STAFF_TITLE_LENGTH} characters.`],
  ['team_staff_email_format', STAFF_EMAIL_MESSAGE],
  ['team_staff_phone_format', STAFF_PHONE_MESSAGE],
];

/**
 * Friendly text for a failed team or staff save. A `23514` gets the message of the CHECK that
 * refused (named in the database message); `42501` the usual permission text; other database
 * codes (a network failure's `''` included) a general line. No raw database text is shown; an
 * error without a code shows its message only when it is a `FriendlyError` (the hooks' own
 * checks), as `adminErrorMessage` does.
 */
export function teamErrorMessage(error: unknown, fallback = 'Could not save the team.'): string {
  const e = error as ErrorLike;
  const code = e && typeof e.code === 'string' ? e.code : null;
  const message = e && typeof e.message === 'string' ? e.message : '';
  if (code === '23514') {
    return CHECK_MESSAGES.find(([name]) => message.includes(name))?.[1] ?? INVALID_DETAILS_MESSAGE;
  }
  if (code === '42501') return NOT_ALLOWED_MESSAGE;
  if (code === 'P0002') return NOT_FOUND_MESSAGE;
  if (code === '22023' || code === '22001') return INVALID_DETAILS_MESSAGE;
  if (code !== null) return fallback;
  return adminErrorMessage(error, fallback);
}
