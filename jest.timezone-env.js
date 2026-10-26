// A Jest test environment that runs one test file with the process time zone set to
// `testEnvironmentOptions.timeZone`, given in the file's docblock:
//
//   /**
//    * @jest-environment ./jest.timezone-env.js
//    * @jest-environment-options {"timeZone": "Asia/Tokyo"}
//    */
//
// It proves that code which takes an explicit time zone does not depend on the device's zone.
// Setting `process.env.TZ` inside a test file has no effect, because Jest gives each file its own
// copy of `process.env`; here it is set on the worker process itself (Node then resets the zone
// that Date and Intl use), and put back when the file is done, so later files in the same worker
// run in the usual zone.
const ReactNativeEnv = require('@react-native/jest-preset/jest/react-native-env.js');

module.exports = class TimeZoneEnv extends ReactNativeEnv {
  constructor(config, context) {
    super(config, context);
    this.timeZone = config.projectConfig.testEnvironmentOptions.timeZone;
  }

  async setup() {
    await super.setup();
    this.previousTz = process.env.TZ;
    // The zone in effect now, by name: deleting TZ again would not switch Node back to it.
    this.previousZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (this.timeZone) process.env.TZ = this.timeZone;
  }

  async teardown() {
    if (this.timeZone) {
      process.env.TZ = this.previousTz ?? this.previousZone;
      if (this.previousTz === undefined) delete process.env.TZ;
    }
    await super.teardown();
  }
};
