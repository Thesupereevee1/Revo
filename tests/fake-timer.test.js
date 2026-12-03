describe('fake timer test', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('should mock Date.now', () => {
    jest.setSystemTime(new Date('2030-01-01T00:00:00Z'));
    expect(Date.now()).toBe(new Date('2030-01-01T00:00:00Z').getTime());
  });

  it('timeSince future', () => {
    jest.setSystemTime(new Date('2029-12-31T22:00:00Z'));
    const futureDate = new Date('2029-12-31T23:00:00Z');
    const { timeSince } = require('../src/helpers');
    console.log('timeSince result:', timeSince(futureDate));
  });
});
