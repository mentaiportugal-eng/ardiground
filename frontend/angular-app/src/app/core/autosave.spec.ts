import { HttpErrorResponse } from '@angular/common/http';
import { Subject, Observable } from 'rxjs';
import { vi } from 'vitest';
import { Autosave } from './autosave';

describe('Autosave', () => {
  let requests: Subject<unknown>[];
  let autosave: Autosave;

  beforeEach(() => {
    vi.useFakeTimers();
    requests = [];
    autosave = new Autosave({
      delayMs: 500,
      save: (): Observable<unknown> => {
        const request = new Subject<unknown>();
        requests.push(request);
        return request;
      },
      isConflict: (error) => error instanceof HttpErrorResponse && error.status === 409,
      describeError: () => 'failed',
    });
  });

  afterEach(() => vi.useRealTimers());

  const succeed = (index: number) => {
    requests[index].next({});
    requests[index].complete();
  };

  it('debounces rapid edits into one save', () => {
    autosave.markDirty();
    vi.advanceTimersByTime(300);
    autosave.markDirty();
    vi.advanceTimersByTime(300);
    expect(requests.length).toBe(0);
    vi.advanceTimersByTime(200);
    expect(requests.length).toBe(1);
    expect(autosave.state()).toBe('saving');
    succeed(0);
    expect(autosave.state()).toBe('saved');
  });

  it('saves again after the in-flight request when edits arrive during it', () => {
    autosave.flush();
    autosave.markDirty();
    vi.advanceTimersByTime(500);
    expect(requests.length).toBe(1);
    succeed(0);
    expect(requests.length).toBe(2);
    expect(autosave.state()).toBe('saving');
    succeed(1);
    expect(autosave.state()).toBe('saved');
  });

  it('reports errors and keeps changes flagged as unsaved', () => {
    autosave.flush();
    requests[0].error(new HttpErrorResponse({ status: 500 }));
    expect(autosave.state()).toBe('error');
    expect(autosave.errorMessage()).toBe('failed');
    expect(autosave.hasUnsavedChanges).toBe(true);
  });

  it('stops saving after a revision conflict until reset', () => {
    autosave.flush();
    requests[0].error(new HttpErrorResponse({ status: 409 }));
    expect(autosave.state()).toBe('conflict');
    autosave.markDirty();
    vi.advanceTimersByTime(1000);
    expect(requests.length).toBe(1);
    autosave.reset();
    autosave.markDirty();
    vi.advanceTimersByTime(500);
    expect(requests.length).toBe(2);
  });

  it('flushes pending edits on dispose', () => {
    autosave.markDirty();
    autosave.dispose();
    expect(requests.length).toBe(1);
  });
});
