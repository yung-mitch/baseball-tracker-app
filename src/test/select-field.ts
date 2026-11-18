import { fireEvent } from '@testing-library/react-native';

type Queries = { getByLabelText: (text: string | RegExp) => unknown };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Opens the `SelectField` labelled `label` and picks the option announced as `option`. */
export async function choose(ui: Queries, label: string, option: string): Promise<void> {
  await fireEvent.press(ui.getByLabelText(new RegExp(`^${escape(label)}: `)) as never);
  await fireEvent.press(ui.getByLabelText(option) as never);
}

/** Opens the `SelectField` labelled `label` so its options can be inspected. */
export async function openSelect(ui: Queries, label: string): Promise<void> {
  await fireEvent.press(ui.getByLabelText(new RegExp(`^${escape(label)}: `)) as never);
}
