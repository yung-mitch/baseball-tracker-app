# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v57.0.0/ before writing any code.

# Keep the handbook current

`docs/handbook/` is the human-readable explanation of this project: architecture, tech stack, decision log, data model, permissions and testing. Update the pages a change affects **in the same change**. A change isn't finished until its handbook pages are.

- The "Keeping it current" table in `docs/handbook/README.md` says which page each kind of change touches.
- New migrations and `public` DB functions and views must appear in `docs/handbook/data-model.md`. `src/lib/__tests__/handbook.test.ts` fails otherwise.
- Record any choice someone could reasonably question later as a new entry in `docs/handbook/decisions.md`.
- Every task brief and review checks the handbook pages its change affects.
