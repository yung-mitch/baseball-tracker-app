import { SelectField, TextField } from '@/components/ui';
import {
  OTHER_TIMEZONE,
  resolveTimezone,
  TIMEZONE_CHOICES,
  TIMEZONE_LABELS,
} from '@/lib/league-onboarding';

export const DEFAULT_TIMEZONE_LABEL: string = TIMEZONE_CHOICES[0].label;
export const TIMEZONE_PROBLEM = 'Enter a timezone, for example America/Chicago.';

export type TimezoneChoice = { label: string; other: string };

/** The IANA zone for a choice, or null when the text for "Other" is empty. */
export const zoneOf = (choice: TimezoneChoice): string | null =>
  resolveTimezone(choice.label, choice.other);

/** Timezone chips with a free-text field for "Other". Shared by the league forms. */
export function TimezoneField({
  value,
  onChange,
  onSubmit,
}: {
  value: TimezoneChoice;
  onChange: (next: TimezoneChoice) => void;
  onSubmit?: () => void;
}) {
  return (
    <>
      <SelectField
        label="Timezone"
        options={TIMEZONE_LABELS}
        value={value.label}
        onChange={(next) => onChange({ ...value, label: next ?? DEFAULT_TIMEZONE_LABEL })}
        allowClear={false}
      />
      {value.label === OTHER_TIMEZONE ? (
        <TextField
          label="Timezone name"
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="Europe/London"
          value={value.other}
          onChangeText={(other) => onChange({ ...value, other })}
          onSubmitEditing={onSubmit}
        />
      ) : null}
    </>
  );
}
