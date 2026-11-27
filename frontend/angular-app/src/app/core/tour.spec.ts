import { beforeEach, describe, expect, it } from 'vitest';
import { Tour, TourService } from './tour';

const TOUR: Tour = {
  id: 'home',
  steps: [
    { target: 'a', title: 'A', text: 'first' },
    { target: 'b', title: 'B', text: 'second' },
  ],
};

describe('TourService', () => {
  beforeEach(() => localStorage.clear());

  it('offers a tour the first time only', () => {
    const tours = new TourService();
    tours.register(TOUR, true);
    expect(tours.offer()?.id).toBe('home');
    tours.decline();
    expect(tours.offer()).toBeNull();
    // A later visit (a new service reads what was stored) doesn't offer it again.
    const later = new TourService();
    later.register(TOUR, true);
    expect(later.offer()).toBeNull();
    expect(later.available()?.id).toBe('home');
  });

  it('walks through the steps and ends after the last', () => {
    const tours = new TourService();
    tours.register(TOUR, true);
    tours.start();
    expect(tours.offer()).toBeNull();
    expect(tours.active()?.index).toBe(0);
    tours.back();
    expect(tours.active()?.index).toBe(0);
    tours.next();
    expect(tours.active()?.index).toBe(1);
    tours.next();
    expect(tours.active()).toBeNull();
    // Finishing counts as seen: not offered again.
    const again = new TourService();
    again.register(TOUR, true);
    expect(again.offer()).toBeNull();
  });

  it('forgets a page\'s tour when the page closes', () => {
    const tours = new TourService();
    tours.register(TOUR, true);
    tours.start();
    tours.unregister('home');
    expect(tours.available()).toBeNull();
    expect(tours.active()).toBeNull();
  });

  it('does not offer tours to automated browsers', () => {
    const tours = new TourService();
    tours.register(TOUR, false);
    expect(tours.offer()).toBeNull();
    expect(tours.available()?.id).toBe('home');
  });
});
