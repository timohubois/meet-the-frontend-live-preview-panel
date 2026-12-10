import assert from 'node:assert/strict';
import test from 'node:test';
import { runWork } from '../src/preview/work.js';

test('cancellation before the scheduled turn does not start preview work', async () => {
    const controller = new AbortController();
    function* work() { assert.fail('Canceled work must not start.'); }
    const result = runWork(work(), controller.signal);
    controller.abort();
    assert.equal(await result, undefined);
});

test('canceling an in-progress comparison closes it without resuming stale work', async () => {
    const controller = new AbortController();
    let closed = false;
    function* work() {
        try {
            controller.abort();
            yield;
            assert.fail('A superseded comparison must not resume.');
        } finally { closed = true; }
    }
    assert.equal(await runWork(work(), controller.signal), undefined);
    assert.equal(closed, true);
});
