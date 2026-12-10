export function finishWork(steps) {
    let step;
    do { step = steps.next(); } while (!step.done);
    return step.value;
}

function yieldToBrowser() {
    return globalThis.scheduler?.yield?.() ?? new Promise((resolve) => setTimeout(resolve, 0));
}

// A slice limits uninterrupted DOM work, not the length of the job. The next turn resumes it.
export async function runWork(steps, signal) {
    try {
        await yieldToBrowser();
        let start = performance.now();
        while (!signal?.aborted) {
            const step = steps.next();
            if (step.done) return step.value;
            if (performance.now() - start < 4) continue;
            await yieldToBrowser();
            start = performance.now();
        }
    } finally {
        steps.return();
    }
}
