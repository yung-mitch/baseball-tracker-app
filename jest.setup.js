// AsyncStorage has no native module under Jest; use the library's in-memory mock
// (https://react-native-async-storage.github.io/async-storage/docs/advanced/jest).
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

// The pinned in-game bars read the safe-area insets; the library ships a provider-free mock
// (https://appandflow.github.io/react-native-safe-area-context/testing).
jest.mock('react-native-safe-area-context', () =>
  jest.requireActual('react-native-safe-area-context/jest/mock').default
);
