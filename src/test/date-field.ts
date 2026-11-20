import { fireEvent } from '@testing-library/react-native';

type Queries = {
  getByLabelText: (text: string | RegExp) => unknown;
  getByRole: (role: string, options?: { name?: string | RegExp }) => unknown;
};

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Opens the `DateField` labelled `label`, pages its calendar to `date`'s month and taps the day. */
export async function pickCalendarDate(ui: Queries, label: string, date: string): Promise<void> {
  await fireEvent.press(ui.getByLabelText(new RegExp(`^${escape(label)}: `)) as never);
  const [year, month, day] = date.split('-').map(Number);
  for (let i = 0; i < 240; i += 1) {
    const header = ui.getByRole('header', { name: /^[A-Z][a-z]+ [0-9]{4}$/ }) as { props: { children: string } };
    const [name, y] = header.props.children.split(' ');
    const diff = (year - Number(y)) * 12 + (month - 1 - MONTH_NAMES.indexOf(name));
    if (diff === 0) break;
    await fireEvent.press(ui.getByLabelText(diff > 0 ? 'Next month' : 'Previous month') as never);
  }
  await fireEvent.press(ui.getByLabelText(`${MONTH_NAMES[month - 1]} ${day}, ${year}`) as never);
}
