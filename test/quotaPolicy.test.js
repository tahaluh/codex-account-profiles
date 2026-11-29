const test = require("node:test");
const assert = require("node:assert/strict");
const { remainingPercent } = require("../dist/codexClient");

const limits = {
  rateLimitsByLimitId: {
    usage: {
      primary: { windowDurationMins: 300, usedPercent: 96 },
      secondary: { windowDurationMins: 10080, usedPercent: 40 },
    },
  },
};

test("remainingPercent uses the smallest remaining limit", () => {
  assert.equal(remainingPercent(limits), 4);
  assert.equal(remainingPercent({
    rateLimitsByLimitId: {
      usage: {
        primary: { windowDurationMins: 300, usedPercent: 0 },
        secondary: { windowDurationMins: 10080, usedPercent: 0 },
      },
      images: {
        primary: { windowDurationMins: 300, usedPercent: 12 },
      },
    },
  }), 88);
});
